import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type AgentdHandoffListJsonRow,
  type AgentdTask,
  type AgentdTaskRow,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import * as ThreadTasks from "./ThreadTasks.ts";
import * as ThreadTaskWakes from "./threadTaskWakes.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for task links"),
} as ProviderAdapter.ProviderAdapter["Service"];

const threadId = ThreadId.make("thread:task-card");
const TASK = "hof-c357b80b83";

const row = (state: string, extra: Partial<AgentdTaskRow> = {}): AgentdTaskRow => ({
  id: TASK,
  title: "Add a line to the README",
  state,
  workerState: null,
  workerRunning: state === "claimed",
  workerTool: "claude",
  workerName: null,
  workerCwd: null,
  runsOn: "cloud",
  project: null,
  issue: null,
  started: null,
  branch: `agentd/${TASK}`,
  updated: null,
  cloudState: state === "done" ? "completed" : "running",
  a2aState: null,
  cloudUsd: 0.11,
  ...extra,
});

const task = (state: string): AgentdTask => ({
  id: TASK,
  title: "Add a line to the README",
  goal: "Add a line to the README",
  state,
  workerState: null,
  workerTool: "claude",
  runsOn: "cloud",
  accept: [],
  check: null,
  verdict: { verdict: "verified", check: "passed", delivery: null, next: null },
  costUsd: 0.11,
  costEstimate: false,
  budget: "60m,$5",
  budgetState: null,
  branch: `agentd/${TASK}`,
  note: null,
  project: null,
  hasLog: false,
  started: null,
  created: null,
  queuedSince: null,
  startFolder: null,
  updated: null,
});

// Engine's list of handoffs with their origins, and when `handoff show` says each was made.
interface EngineRecord {
  readonly rows: ReadonlyArray<AgentdHandoffListJsonRow>;
  readonly created: Readonly<Record<string, string>>;
}

const layerFor = (
  listed: { current: ReadonlyArray<AgentdTaskRow> },
  engineRecord: EngineRecord = { rows: [], created: {} },
) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerBase = Layer.mergeAll(
    layerDatabase,
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase), Layer.provide(NodeCrypto.layerDigest)),
    EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
    ProjectStore.layer.pipe(Layer.provide(layerDatabase)),
    ProviderReplayHarness.layerWithRegistry(
      { name: "thread-tasks" },
      ProviderAdapterRegistry.layerFromAdapters([adapter]),
      { databaseLayer: layerDatabase, runEffectWorker: false },
    ),
  );
  return ThreadTasks.layer.pipe(
    Layer.provide(
      Layer.mock(AgentdBridge)({
        subscribeTasks: Stream.suspend(() => Stream.succeed(listed.current)),
        recentHandoffs: Effect.sync(() => engineRecord.rows),
        task: ({ id }) =>
          Effect.succeed({
            ...task(listed.current.find((entry) => entry.id === TASK)?.state ?? "done"),
            id,
            created: engineRecord.created[id] ?? null,
          }),
      }),
    ),
    Layer.provide(Layer.mock(ProcessRunner.ProcessRunner)({})),
    Layer.provide(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agentd-thread-tasks-" })),
    ),
    Layer.provide(NodeServices.layer),
    Layer.provideMerge(ThreadTaskWakes.layer),
    Layer.provideMerge(layerBase),
  );
};

const startThread = (id: ThreadId, worktreePath: string | null) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make(`create:${id}`),
      threadId: id,
      projectId: ProjectId.make("project:task-card"),
      title: "README",
      modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath,
      createdBy: "user",
      creationSource: "web",
    });
    yield* orchestrator.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(`message:${id}`),
      threadId: id,
      messageId: MessageId.make(`message:user:${id}`),
      text: "Add a line to the README",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "user",
      creationSource: "web",
    });
  });

const setup = startThread(threadId, null);

const recordsOf = (id: ThreadId) =>
  Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
    projections.getThreadRecords(id, ["runs", "turnItems", "messages"]),
  );
const records = recordsOf(threadId);

const toolItem = (toolName: string, output: unknown, input: unknown = { where: "auto" }) =>
  Effect.gen(function* () {
    const { runs } = yield* records;
    const run = runs[0]!;
    const now = yield* DateTime.now;
    return {
      id: EventId.make(`event:${toolName}`),
      type: "turn-item.updated",
      threadId,
      runId: run.id,
      occurredAt: now,
      payload: {
        id: TurnItemId.make(`item:${toolName}`),
        threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 1,
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        status: "completed",
        type: "dynamic_tool",
        toolName,
        input,
        output,
      },
    } satisfies OrchestrationV2DomainEvent;
  });

const offered = toolItem("mcp__agentd__handoff_offer", [
  { type: "text", text: JSON.stringify({ handoff: TASK, state: "offered" }) },
]);

const endMessages = Effect.map(records, ({ messages }) =>
  messages.filter((message) => message.text.includes(`task ${TASK}`)),
);

it.effect("shows Hand to a worker's task as a card on the thread's latest run", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.link({ id: TASK, threadId });
    yield* tasks.link({ id: TASK, threadId });
    const cards = (yield* records).turnItems.filter(
      (item) => item.type === "system_notice" && item.agentdHandoff === TASK,
    );
    assert.equal(cards.length, 1);
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("continues the thread once when the task its agent offered ends", () => {
  const listed = { current: [row("claimed")] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 0, "a running task does not continue the thread");

    listed.current = [row("done")];
    yield* tasks.check;
    yield* tasks.check;
    const ended = yield* endMessages;
    assert.equal(ended.length, 1);
    const message = ended[0]!;
    assert.include(message.text, "verdict verified");
    assert.include(message.text, `branch agentd/${TASK}`);
    assert.include(message.text, "in the language of the user's messages in this thread");
    assert.include(message.text, "Show no task ids, branch names, commits or git commands");
    assert.equal(message.createdBy, "agent");
    assert.equal(message.notification?.summary, "Task “Add a line to the README” ended");
  }).pipe(Effect.provide(layerFor(listed)));
});

// Engine also types its note of the end into the Claude session that offered it, which starts a
// provider wake; the thread's own turn with the result is the one it gets.
it.effect("gives a linked task's end exactly one turn, with Engine's note absorbed", () => {
  const listed = { current: [row("claimed")] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    const wakes = yield* ThreadTaskWakes.ThreadTaskWakes;
    yield* tasks.handle(yield* offered);
    assert.isFalse(yield* wakes.absorbs(threadId), "no wake is absorbed while the task runs");

    // The note can arrive before the poll reads the end: the wake reads Engine itself.
    listed.current = [row("done")];
    assert.isTrue(yield* wakes.absorbs(threadId));
    assert.equal((yield* endMessages).length, 1);
    yield* tasks.check;
    assert.isTrue(yield* wakes.absorbs(threadId), "a later frame of the same wake too");
    assert.equal((yield* endMessages).length, 1);
    assert.isFalse(yield* wakes.absorbs(ThreadId.make("thread:other")));
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("reads a task Engine no longer lists and continues when it has ended", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1);
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("reports a Retry's end when the first local worker exited before claiming", () => {
  const local = { runsOn: "local", cloudState: null, workerRunning: false } as const;
  const listed = {
    current: [row("offered", { ...local, workerState: "gone" })] as ReadonlyArray<AgentdTaskRow>,
  };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 0, "a task that never started has not ended");

    listed.current = [row("claimed", { ...local, workerRunning: true })];
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 0);

    listed.current = [row("done", local)];
    yield* tasks.check;
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1);
  }).pipe(Effect.provide(layerFor(listed)));
});

// A Codex Code Mode turn: the offer is one line of an `exec` script, and Engine's answer is in the
// script's printed output (Codex 0.169, as the app-server reports the item).
const CODE_MODE_SCRIPT = `const r=await tools.mcp__agentd__tools_more({call:"handoff_offer",arguments:{to:"any",where:"auto",worker:"claude",goal:"Append a line to README.md"}});text(r)`;
const execOutput = (printed: string) => [
  { type: "inputText", text: "Script completed\nWall time 0.3 seconds\nOutput:\n" },
  { type: "inputText", text: printed },
];
const offerAnswer = {
  handoff: TASK,
  state: "offered",
  placement: "local",
  route_reason: "needs_local",
  route_setting: "auto",
};

const TURN_START = "2026-12-04T16:32:30Z";
const TURN_END = "2026-12-04T16:32:50Z";
const IN_TURN = "2026-12-04T16:32:45+00:00";

const turn = (id: ThreadId, status: "running" | "completed") =>
  Effect.gen(function* () {
    const run = (yield* recordsOf(id)).runs[0]!;
    return {
      id: EventId.make(`event:${id}:${status}`),
      type: "run.updated",
      threadId: id,
      runId: run.id,
      occurredAt: DateTime.makeUnsafe(status === "running" ? TURN_START : TURN_END),
      payload: {
        ...run,
        status,
        startedAt: DateTime.makeUnsafe(TURN_START),
        completedAt: status === "running" ? null : DateTime.makeUnsafe(TURN_END),
      },
    } satisfies OrchestrationV2DomainEvent;
  });

const engineRow = (
  id: string,
  dir: string,
  extra: Partial<AgentdHandoffListJsonRow> = {},
): AgentdHandoffListJsonRow => ({
  id,
  state: "offered",
  from: "codex-3f9a1c2b",
  origin: { tool: "codex", dir },
  updated: "2026-12-04T16:32:46+00:00",
  ...extra,
});

// The thread's folder, as `<root>/vs/repo`.
const checkout = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "agentd-turn-offers-" });
  const dir = path.join(root, "vs", "repo");
  yield* fs.makeDirectory(dir, { recursive: true });
  return { root, dir, fs, path };
}).pipe(Effect.provide(NodeServices.layer));

const cardsOf = (id: ThreadId) =>
  Effect.map(recordsOf(id), ({ turnItems }) =>
    turnItems.flatMap((item) =>
      item.type === "system_notice" && item.agentdHandoff !== undefined
        ? [{ id: item.agentdHandoff, runId: item.runId }]
        : [],
    ),
  );

it.effect("links a Code Mode turn's offer by Engine's record when no tool call shows it", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: { [TASK]: IN_TURN } };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    engineRecord.rows.push(engineRow(TASK, dir));
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    // The script printed Engine's answer as prose, so the item alone names no offer.
    yield* tasks.handle(
      yield* toolItem("exec", execOutput(`Offered ${TASK}.`), { code: CODE_MODE_SCRIPT }),
    );
    yield* tasks.handle(yield* turn(threadId, "running"));
    assert.deepEqual(yield* cardsOf(threadId), [], "nothing is linked while the turn runs");

    yield* tasks.handle(yield* turn(threadId, "completed"));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const run = (yield* records).runs[0]!;
    assert.deepEqual(yield* cardsOf(threadId), [{ id: TASK, runId: run.id }]);

    listed.current = [row("done")];
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1, "the linked task's end continues the thread");
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("takes a Code Mode offer from the exec output at once, without a second card", () => {
  const listed = { current: [row("claimed")] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: { [TASK]: IN_TURN } };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    engineRecord.rows.push(engineRow(TASK, dir));
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    const printed = JSON.stringify({
      content: [{ type: "text", text: JSON.stringify(offerAnswer) }],
      isError: false,
    });
    yield* tasks.handle(yield* toolItem("exec", execOutput(printed), { code: CODE_MODE_SCRIPT }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    // The exec item itself is the card; Engine's record finds the task linked already.
    assert.deepEqual(yield* cardsOf(threadId), []);

    listed.current = [row("done")];
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1);
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("links nothing for a turn that made no handoff", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = {
    rows: [] as AgentdHandoffListJsonRow[],
    created: {
      "hof-0000000001": "2026-12-04T16:20:00+00:00",
      "hof-0000000002": IN_TURN,
      "hof-0000000003": IN_TURN,
      "hof-0000000004": IN_TURN,
    },
  };
  return Effect.gen(function* () {
    const { root, dir, fs, path } = yield* checkout;
    const elsewhere = path.join(root, "other");
    yield* fs.makeDirectory(elsewhere);
    engineRecord.rows.push(
      // Made before the turn, though claimed during it.
      engineRow("hof-0000000001", dir),
      // Made in the turn by a Claude chat, by a session in another folder, and with no origin.
      engineRow("hof-0000000002", dir, { from: "claude-77aa", origin: { tool: "claude", dir } }),
      engineRow("hof-0000000003", elsewhere),
      engineRow("hof-0000000004", dir, { from: null, origin: null }),
    );
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.deepEqual(yield* cardsOf(threadId), []);
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("links no thread when two threads worked in the folder at once", () => {
  const other = ThreadId.make("thread:task-card-2");
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: { [TASK]: IN_TURN } };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    engineRecord.rows.push(engineRow(TASK, dir));
    yield* startThread(threadId, dir);
    yield* startThread(other, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(other, "running"));
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    yield* tasks.handle(yield* turn(other, "completed"));
    assert.deepEqual(yield* cardsOf(threadId), []);
    assert.deepEqual(yield* cardsOf(other), []);
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("links when Engine names the thread's folder with other letter case", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: { [TASK]: IN_TURN } };
  return Effect.gen(function* () {
    const { root, dir, fs, path } = yield* checkout;
    // A case-insensitive disk (macOS) already reads `VS` as `vs`; elsewhere a link stands in.
    const upper = path.join(root, "VS");
    if (!(yield* fs.exists(upper))) yield* fs.symlink(path.join(root, "vs"), upper);
    engineRecord.rows.push(engineRow(TASK, path.join(upper, "repo")));
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.deepEqual(
      (yield* cardsOf(threadId)).map((card) => card.id),
      [TASK],
    );
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

const commandItem = (
  key: string,
  input: string,
  fields: {
    status: "completed" | "failed" | "interrupted" | "running";
    output?: string;
    exitCode?: number;
  },
) =>
  Effect.gen(function* () {
    const { runs } = yield* records;
    const run = runs[0]!;
    const now = yield* DateTime.now;
    return {
      id: EventId.make(`event:${key}`),
      type: "turn-item.updated",
      threadId,
      runId: run.id,
      occurredAt: now,
      payload: {
        id: TurnItemId.make(`item:${key}`),
        threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: key === "first" ? 1 : 2,
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        type: "command_execution",
        input,
        ...fields,
      },
    } satisfies OrchestrationV2DomainEvent;
  });

const OFFER_COMMAND = `agentd handoff offer --to any --where auto --budget '60m,$20' --goal 'Continue the job'`;

const outcomeNotices = Effect.map(records, ({ turnItems }) =>
  turnItems.flatMap((item) =>
    item.type === "system_notice" && item.title === "Task hand-off" ? [item.message] : [],
  ),
);

// libraos/next#615: the turn ended first, then the background submission was killed with no receipt.
it.effect("says a hand-off whose answer was lost after the turn ended is not known yet", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: {} };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* commandItem("first", OFFER_COMMAND, {
        status: "failed",
        exitCode: 1,
        output: "error: session expired; join again",
      }),
    );
    yield* tasks.handle(yield* commandItem("second", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const atEnd = yield* outcomeNotices;
    // A CLI's `error:` line is not proof Engine refused: both stay unknown.
    assert.equal(atEnd.length, 2);
    assert.include(atEnd[0]!, "not known yet");
    assert.include(atEnd[1]!, "Don't ask again yet");

    yield* tasks.handle(
      yield* commandItem("second", OFFER_COMMAND, { status: "completed", output: "[killed]" }),
    );
    yield* tasks.check;
    assert.equal((yield* outcomeNotices).length, 2, "a later kill adds nothing new");
    yield* TestClock.adjust("31 minutes");
    yield* tasks.check;
    const after = yield* outcomeNotices;
    assert.equal(after.length, 4, "each lost attempt hears that no answer came");
    assert.include(after[3]!, "No answer arrived");
    assert.deepEqual(yield* cardsOf(threadId), []);
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("shows the task card when the receipt arrives after the turn ended", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* commandItem("first", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.equal((yield* outcomeNotices).length, 1);

    // A shell offer: Engine names it a `cli` session, so only its own receipt ties it to the thread.
    yield* tasks.handle(
      yield* commandItem("first", OFFER_COMMAND, {
        status: "completed",
        exitCode: 0,
        output: `network ok, signal 0\n${JSON.stringify(offerAnswer)}`,
      }),
    );
    assert.deepEqual(
      (yield* cardsOf(threadId)).map((card) => card.id),
      [TASK],
    );
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("never takes another task with the same goal for a lost hand-off", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: { [TASK]: IN_TURN } };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* commandItem("first", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    // Another offer with the same goal, which Engine accepted, is not this one's.
    engineRecord.rows.push(engineRow(TASK, dir, { from: "cli-1", goal: "Continue the job" }));
    yield* tasks.check;
    assert.deepEqual(yield* cardsOf(threadId), []);
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("takes only Engine's own answer as a receipt", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    // A continuation logs the earlier task's id and the word network, then fails with no answer.
    yield* tasks.handle(
      yield* commandItem("first", `${OFFER_COMMAND} --parent hof-0000000001`, {
        status: "completed",
        exitCode: 1,
        output: "continuing hof-0000000001 over the network\nerror: context canceled",
      }),
    );
    // A search for the command is no hand-off.
    yield* tasks.handle(
      yield* commandItem("second", `grep "look for agentd handoff offer" history.log`, {
        status: "completed",
        exitCode: 0,
        output: "",
      }),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.include(notices[0]!, "not known yet");
    assert.deepEqual(yield* cardsOf(threadId), []);
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("keeps a transport failure unknown rather than call it Engine's refusal", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* commandItem("first", OFFER_COMMAND, {
        status: "completed",
        exitCode: 1,
        output: "error: read tcp: connection reset by peer",
      }),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.notInclude(notices[0]!, "refused");
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("reports a later lost hand-off although an earlier one in the turn made its task", () => {
  const listed = { current: [row("claimed")] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* offered);
    yield* tasks.handle(yield* commandItem("second", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.include(notices[0]!, "not known yet");
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("adds no outcome note when the turn's hand-off came back with its task", () => {
  const listed = { current: [row("claimed")] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.deepEqual(yield* outcomeNotices, []);
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("gives Engine's reason when its offer tool answered with an error", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* toolItem("mcp__agentd__handoff_offer", {
        isError: true,
        content: [{ type: "text", text: "budget exceeds the account's cap" }],
      }),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.include(notices[0]!, "refused the hand-off: budget exceeds the account's cap");
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("keeps an offer tool's timeout error unknown rather than call it a refusal", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* toolItem("mcp__agentd__handoff_offer", {
        isError: true,
        content: [{ type: "text", text: "MCP error -32001: Request timed out" }],
      }),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.include(notices[0]!, "not known yet");
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("takes loading the offer tool through tools_more for no hand-off", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* toolItem(
        "mcp__agentd__tools_more",
        { content: [{ type: "text", text: "{}" }] },
        {
          names: ["handoff_offer", "handoff_show"],
        },
      ),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.deepEqual(yield* outcomeNotices, []);
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("links a receipt that arrives after the ended run left the cache", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const run = (yield* records).runs[0]!;
    // The run ended while this service never saw it end, as after the cache dropped it.
    yield* orchestrator.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make("interrupt:late-receipt"),
      threadId,
      runId: run.id,
    });
    yield* tasks.handle(
      yield* commandItem("first", OFFER_COMMAND, {
        status: "completed",
        exitCode: 0,
        output: JSON.stringify(offerAnswer),
      }),
    );
    assert.deepEqual(
      (yield* cardsOf(threadId)).map((card) => card.id),
      [TASK],
    );
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("takes a quoted agentd path for the offer command", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* commandItem(
        "first",
        `"/opt/my tools/agentd" handoff offer --goal 'Continue the job'`,
        {
          status: "interrupted",
        },
      ),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.include(notices[0]!, "not known yet");
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("gives Engine's reason when its shell or tools_more offer was refused", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* commandItem("first", `${OFFER_COMMAND} --json`, {
        status: "completed",
        exitCode: 1,
        output: JSON.stringify({
          error: { code: "project_required", message: "name the job's repository with --project" },
        }),
      }),
    );
    yield* tasks.handle(
      yield* toolItem(
        "mcp__agentd__tools_more",
        { isError: true, content: [{ type: "text", text: "budget exceeds the account's cap" }] },
        { call: "handoff_offer", arguments: { goal: "Continue the job" } },
      ),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 2);
    assert.include(notices[0]!, "refused the hand-off: name the job's repository with --project");
    assert.include(notices[1]!, "refused the hand-off: budget exceeds the account's cap");
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect(
  "links each task of a command that ran two offers, and says when one has no answer",
  () => {
    const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
    const SECOND = "hof-c357b80b84";
    return Effect.gen(function* () {
      const { dir } = yield* checkout;
      yield* startThread(threadId, dir);
      const tasks = yield* ThreadTasks.ThreadTasks;
      yield* tasks.handle(yield* turn(threadId, "running"));
      yield* tasks.handle(
        yield* commandItem("first", `${OFFER_COMMAND} && ${OFFER_COMMAND}`, {
          status: "completed",
          exitCode: 0,
          output: `${JSON.stringify(offerAnswer)}\n${JSON.stringify({ ...offerAnswer, handoff: SECOND })}`,
        }),
      );
      yield* tasks.handle(
        yield* commandItem("second", `${OFFER_COMMAND}; ${OFFER_COMMAND}`, {
          status: "completed",
          exitCode: 1,
          output: JSON.stringify({ ...offerAnswer, handoff: "hof-c357b80b85" }),
        }),
      );
      yield* tasks.handle(yield* turn(threadId, "completed"));
      assert.deepEqual(
        (yield* cardsOf(threadId)).map((card) => card.id).toSorted(),
        [TASK, SECOND, "hof-c357b80b85"].toSorted(),
      );
      const notices = yield* outcomeNotices;
      assert.equal(notices.length, 1, "the second command's other offer has no answer");
      assert.include(notices[0]!, "not known yet");
    }).pipe(Effect.provide(layerFor(listed)));
  },
);
