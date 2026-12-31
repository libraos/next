import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type {
  AgentdApproval,
  AgentdHandoffListJsonRow,
  AgentdTask,
  AgentdTaskRow,
} from "@t3tools/contracts/agentd";
import { AgentdCommandError, AgentdHandoffShowJson } from "@t3tools/contracts/agentd";
import {
  CommandId,
  EventId,
  MessageId,
  ProjectId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilities } from "../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import { engineRefusedStart } from "./__fixtures__/engineRefusedStart.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import { agentdTask, agentdTaskRow } from "./agentdJson.ts";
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

/** What Engine answers to `approval list`, null when it can't be read, and how often it was asked. */
interface Asked {
  current: ReadonlyArray<string> | null;
  reads: number;
  taskReads: number;
  /** Runs before Engine answers. */
  beforeApprovals?: Effect.Effect<void>;
  beforeTask?: (id: string) => Effect.Effect<void>;
}

const approvalFor = (handoff: string): AgentdApproval => ({
  id: `ap-${handoff}`,
  text: "Push the branch?",
  requester: null,
  action: "tool_permission",
  handoff,
  project: null,
  ref: null,
  requiredRole: "owner",
  created: null,
});

const layerFor = (
  listed: { current: ReadonlyArray<AgentdTaskRow> },
  engineRecord: EngineRecord = { rows: [], created: {} },
  details: {
    current: Partial<AgentdTask>;
    byId?: Readonly<Record<string, Partial<AgentdTask> | null>>;
  } = { current: {} },
  onState: (stateDir: string) => Effect.Effect<void, never, FileSystem.FileSystem> = () =>
    Effect.void,
  asked: Asked = { current: [], reads: 0, taskReads: 0 },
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
        approvals: Effect.suspend(() => {
          asked.reads++;
          return Effect.andThen(
            asked.beforeApprovals ?? Effect.void,
            Effect.suspend(() =>
              asked.current === null
                ? Effect.fail(new AgentdCommandError({ message: "busy", notSetUp: false }))
                : Effect.succeed(asked.current.map(approvalFor)),
            ),
          );
        }),
        task: ({ id }) =>
          Effect.suspend(() => {
            asked.taskReads++;
            if (details.byId?.[id] === null)
              return Effect.fail(new AgentdCommandError({ message: "busy", notSetUp: false }));
            return Effect.succeed({
              ...task(listed.current.find((entry) => entry.id === TASK)?.state ?? "done"),
              ...details.current,
              ...details.byId?.[id],
              id,
              created: engineRecord.created[id] ?? null,
            });
          }).pipe(Effect.tap(() => asked.beforeTask?.(id) ?? Effect.void)),
      }),
    ),
    Layer.provide(Layer.mock(ProcessRunner.ProcessRunner)({})),
    Layer.provide(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agentd-thread-tasks-" })).pipe(
        Layer.tap((context) => onState(Context.get(context, ServerConfig.ServerConfig).stateDir)),
      ),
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

it.effect(
  "tells the thread once that Claude Code's missing trust kept its task from starting",
  () => {
    const local = { runsOn: "local", cloudState: null, workerRunning: false } as const;
    const waiting = [row("offered", local)];
    const listed = { current: waiting as ReadonlyArray<AgentdTaskRow> };
    const refusal = {
      verdict: null,
      startProblem: "dispatch readiness: Claude Code does not trust /work/new-repo",
    };
    const details: { current: Partial<AgentdTask> } = {
      current: { ...refusal, startRetries: true },
    };
    return Effect.gen(function* () {
      yield* setup;
      const tasks = yield* ThreadTasks.ThreadTasks;
      yield* tasks.handle(yield* offered);
      yield* tasks.check;
      assert.equal((yield* endMessages).length, 0, "Engine is still trying by itself");

      details.current = refusal;
      yield* tasks.check;
      yield* tasks.check;
      const [message, ...more] = yield* endMessages;
      assert.equal(more.length, 0);
      assert.include(message!.text, "did not start");
      assert.include(message!.text, "Trust and start");
      assert.notInclude(message!.text, "/work/new-repo");
      assert.equal(message!.createdBy, "agent");
      assert.include(message!.notification?.summary, "Needs you");
      assert.notInclude(message!.notification?.detail, TASK);

      // Started after the trust, then refused once more: that is news again.
      listed.current = [row("claimed", { ...local, workerRunning: true })];
      yield* tasks.check;
      assert.equal((yield* endMessages).length, 1);
      yield* TestClock.adjust("1 minute");
      listed.current = waiting;
      yield* tasks.check;
      assert.equal((yield* endMessages).length, 2);
    }).pipe(Effect.provide(layerFor(listed, undefined, details)));
  },
);

const refusedHere = () => ({
  listed: {
    current: [
      row("offered", { runsOn: "local", cloudState: null, workerRunning: false }),
    ] as ReadonlyArray<AgentdTaskRow>,
  },
  details: {
    current: {
      verdict: null,
      startProblem: "dispatch readiness: Claude Code does not trust /work/new-repo",
    } as Partial<AgentdTask>,
  },
});
const waitsNoted = Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
  Effect.map(
    projections.getThread(threadId),
    ({ agentdRefusedTasks }) =>
      agentdRefusedTasks?.map(({ id, untrusted }) => [id, untrusted]) ?? [],
  ),
);

it.effect("keeps the thread waiting on the person until its refused task starts", () => {
  const { listed, details } = refusedHere();
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    assert.deepEqual(yield* waitsNoted, [[TASK, true]]);
    listed.current = [row("claimed", { runsOn: "local", workerRunning: true })];
    yield* tasks.check;
    assert.deepEqual(yield* waitsNoted, []);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

const reasonsNoted = Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
  Effect.map(
    projections.getThread(threadId),
    ({ agentdTaskWaits }) => agentdTaskWaits?.map(({ id, reason }) => [id, reason]) ?? [],
  ),
);
const claimedHere = (extra: Partial<AgentdTaskRow> = {}) =>
  row("claimed", { runsOn: "local", cloudState: null, a2aState: "working", ...extra });

it.effect("marks the thread while a started task waits for the person, and starts no turn", () => {
  const listed = { current: [claimedHere()] as ReadonlyArray<AgentdTaskRow> };
  const details: { current: Partial<AgentdTask> } = { current: {} };
  const asked: Asked = { current: [], reads: 0, taskReads: 0 };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.check;
    assert.equal(asked.reads, 0, "no approvals are read while no thread waits on a task");
    yield* tasks.handle(yield* offered);
    const turns = (yield* records).runs.length;
    const passes = Effect.fnUntraced(function* (
      extra: Partial<AgentdTaskRow>,
      noted: Array<Array<string>>,
      pending: ReadonlyArray<string> | null = [],
    ) {
      listed.current = [claimedHere(extra)];
      asked.current = pending;
      yield* tasks.check;
      assert.deepEqual(yield* reasonsNoted, noted);
    });

    for (const extra of [
      { workerState: "blocked", workerRunning: false, a2aState: "input-required" },
      { workerState: "waiting_answer", workerRunning: false },
      { a2aState: "input-required" },
    ]) {
      yield* passes(extra, [[TASK, "worker"]]);
      yield* passes({}, []);
    }

    const asks = { a2aState: "auth-required" };
    yield* passes(asks, [[TASK, "approval"]], [TASK]);
    yield* passes(asks, [[TASK, "approval"]], null);
    yield* passes({}, []);
    // An approval no thread offered the task of.
    yield* passes({}, [], ["hof-0000000001"]);
    assert.equal(asked.taskReads, 0, "a running task is not read on its own");

    details.current = { budgetState: "budget_exceeded" };
    const paused = { ...asks, workerRunning: false };
    yield* passes(paused, [[TASK, "budget"]]);
    yield* passes(paused, [[TASK, "budget"]]);
    assert.equal(asked.taskReads, 1, "a spent budget is read once, not at each poll");
    yield* passes({}, []);

    // Engine's list says no more of a worker stopped at its minutes than that none runs, and first
    // ends the worker, then records why.
    details.current = { a2aState: "working" };
    const stopped = { workerRunning: false };
    yield* passes(stopped, []);
    details.current = { a2aState: "working", budgetState: "stopped" };
    yield* passes(stopped, [[TASK, "budget"]]);
    const { taskReads } = asked;
    yield* passes(stopped, [[TASK, "budget"]]);
    assert.equal(asked.taskReads, taskReads, "nor is this budget read at each poll");
    details.current = { ...details.current, takenOver: true };
    yield* passes({ ...stopped, updated: "2026-12-28T02:00:00.000Z" }, []);

    yield* passes({ workerState: "blocked" }, [[TASK, "worker"]]);
    assert.equal((yield* records).runs.length, turns);
    assert.equal((yield* endMessages).length, 0);

    listed.current = [row("done", { runsOn: "local", workerState: "blocked" })];
    asked.current = [TASK];
    yield* tasks.check;
    assert.deepEqual(yield* reasonsNoted, []);
    const { reads } = asked;
    yield* tasks.check;
    assert.equal(asked.reads, reads);
  }).pipe(Effect.provide(layerFor(listed, undefined, details, undefined, asked)));
});

// Engine can take a minute to list approvals; its note of the end wakes the provider meanwhile.
it.effect("gives one turn for an end while Engine is slow to list approvals", () => {
  const listed = { current: [claimedHere()] as ReadonlyArray<AgentdTaskRow> };
  const asked: Asked = { current: [], reads: 0, taskReads: 0 };
  return Effect.gen(function* () {
    yield* setup;
    const reading = yield* Deferred.make<void>();
    asked.beforeApprovals = Deferred.succeed(reading, undefined).pipe(Effect.andThen(Effect.never));
    const tasks = yield* ThreadTasks.ThreadTasks;
    const wakes = yield* ThreadTaskWakes.ThreadTaskWakes;
    yield* tasks.handle(yield* offered);
    yield* Effect.forkScoped(tasks.check);
    yield* Deferred.await(reading);

    listed.current = [row("done", { runsOn: "local" })];
    // The test clock stands still, so a wake held up by that read would never return.
    assert.isTrue(yield* wakes.absorbs(threadId), "the wake adds no turn of its own");
    assert.equal((yield* endMessages).length, 1);
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1);
  }).pipe(Effect.scoped, Effect.provide(layerFor(listed, undefined, undefined, undefined, asked)));
});

it.effect.each([{ listedEnd: true }, { listedEnd: false }])(
  "gives one turn for an end while Engine is slow to show another task ($listedEnd)",
  ({ listedEnd }) => {
    const OTHER = "hof-0000000002";
    const listed = { current: [claimedHere()] as ReadonlyArray<AgentdTaskRow> };
    const asked: Asked = { current: [], reads: 0, taskReads: 0 };
    return Effect.gen(function* () {
      yield* setup;
      const reading = yield* Deferred.make<void>();
      asked.beforeTask = (id) =>
        id === OTHER
          ? Deferred.succeed(reading, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void;
      const tasks = yield* ThreadTasks.ThreadTasks;
      const wakes = yield* ThreadTaskWakes.ThreadTaskWakes;
      yield* tasks.handle(yield* offered);
      yield* tasks.link({ id: OTHER, threadId });
      yield* Effect.forkScoped(tasks.check);
      yield* Deferred.await(reading);

      listed.current = listedEnd ? [row("done", { runsOn: "local" })] : [];
      // The test clock stands still, so a wake held up by that read would never return.
      assert.isTrue(yield* wakes.absorbs(threadId), "the wake adds no turn of its own");
      assert.equal((yield* endMessages).length, 1);
      assert.isTrue(yield* wakes.absorbs(threadId));
      assert.equal((yield* endMessages).length, 1);
    }).pipe(
      Effect.scoped,
      Effect.provide(layerFor(listed, undefined, undefined, undefined, asked)),
    );
  },
);

it.effect("keeps a worker's question once newer tasks push its task off Engine's list", () => {
  const listed = {
    current: [claimedHere({ a2aState: "input-required" })] as ReadonlyArray<AgentdTaskRow>,
  };
  const details: { current: Partial<AgentdTask> } = { current: {} };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    assert.deepEqual(yield* reasonsNoted, [[TASK, "worker"]]);
    listed.current = [];
    const unlisted = { state: "claimed", runsOn: "local" } as const;
    details.current = { ...unlisted, a2aState: "input-required" };
    yield* tasks.check;
    assert.deepEqual(yield* reasonsNoted, [[TASK, "worker"]]);
    details.current = { ...unlisted, a2aState: "working" };
    yield* tasks.check;
    assert.deepEqual(yield* reasonsNoted, []);
    details.current = { ...unlisted, a2aState: "working", budgetState: "stopped" };
    yield* tasks.check;
    assert.deepEqual(yield* reasonsNoted, [[TASK, "budget"]]);
    assert.equal((yield* endMessages).length, 0);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("says approval only while Engine lists one", () => {
  const listed = {
    current: [claimedHere({ a2aState: "auth-required" })] as ReadonlyArray<AgentdTaskRow>,
  };
  const details: { current: Partial<AgentdTask> } = { current: { a2aState: "auth-required" } };
  const asked: Asked = { current: null, reads: 0, taskReads: 0 };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    const passes = Effect.fnUntraced(function* (
      pending: ReadonlyArray<string> | null,
      noted: Array<Array<string>>,
    ) {
      asked.current = pending;
      yield* tasks.check;
      assert.deepEqual(yield* reasonsNoted, noted);
    });
    // A failed read is not an empty one, and no approval is made up from it.
    yield* passes(null, []);
    yield* passes([], [[TASK, "person"]]);
    yield* passes([TASK], [[TASK, "approval"]]);
    yield* passes(null, [[TASK, "approval"]]);
    yield* passes([], [[TASK, "person"]]);
    // Answered between the two reads: the row is behind the task's own record.
    yield* passes([TASK], [[TASK, "approval"]]);
    details.current = { a2aState: "working" };
    yield* passes([], []);
    assert.equal((yield* endMessages).length, 0);
  }).pipe(Effect.provide(layerFor(listed, undefined, details, undefined, asked)));
});

it.effect("stores a first wait although a new link passes the cap while it is read", () => {
  const paused = claimedHere({ a2aState: "auth-required", workerRunning: false });
  const listed = { current: [paused] as ReadonlyArray<AgentdTaskRow> };
  const details = { current: { budgetState: "budget_exceeded" } as Partial<AgentdTask> };
  const asked: Asked = { current: [], reads: 0, taskReads: 0 };
  const at = "2026-12-28T01:00:00.000Z";
  const links = Array.from({ length: 500 }, (_, index) => ({
    threadId,
    id: index === 0 ? TASK : `hof-${String(index).padStart(10, "0")}`,
    source: "dialog",
    at,
  }));
  listed.current = [paused, ...links.slice(1).map(({ id }) => ({ ...claimedHere(), id }))];
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    let added = false;
    asked.beforeTask = (id) =>
      Effect.suspend(() => {
        if (id !== TASK || added) return Effect.void;
        added = true;
        return tasks.link({ id: "hof-ffffffffff", threadId });
      });
    yield* tasks.check;
    assert.isTrue(added);
    assert.deepEqual(yield* reasonsNoted, [[TASK, "budget"]]);
  }).pipe(
    Effect.provide(
      layerFor(
        listed,
        undefined,
        details,
        (stateDir) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            yield* fs.makeDirectory(stateDir, { recursive: true });
            yield* fs.writeFileString(
              `${stateDir}/agentd-thread-tasks.json`,
              JSON.stringify({ links }),
            );
          }).pipe(Effect.orDie),
        asked,
      ),
    ),
  );
});

it.effect(
  "keeps the wait's time while it lasts, and corrects a mark left from before a restart",
  () => {
    const listed = {
      current: [claimedHere({ workerState: "blocked" })] as ReadonlyArray<AgentdTaskRow>,
    };
    return Effect.gen(function* () {
      yield* setup;
      const tasks = yield* ThreadTasks.ThreadTasks;
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      const mark = {
        id: TASK,
        untrusted: false,
        at: "2026-12-28T01:00:00.000Z",
        reason: "worker" as const,
      };
      // The mark is stored in the thread; the link that led to it is gone.
      yield* orchestrator.noteRefusedTasks({ threadId, tasks: [mark] });
      const noted = Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
        Effect.map(projections.getThread(threadId), (thread) => thread.agentdTaskWaits),
      );
      yield* tasks.check;
      assert.deepEqual(yield* noted, [mark]);
      const stored = yield* Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
        projections.getThread(threadId),
      );
      assert.deepEqual(
        stored.agentdRefusedTasks,
        [],
        "an older client words every task it finds there as not started",
      );
      listed.current = [claimedHere()];
      yield* tasks.check;
      assert.deepEqual(yield* noted, []);
      assert.equal((yield* endMessages).length, 0);
    }).pipe(Effect.provide(layerFor(listed)));
  },
);

it.effect("reads Engine's refused starts as the card does, with its code or only its park", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const details: { current: Partial<AgentdTask> } = { current: {} };
  const engine = (code: "folder_not_trusted" | "codex_not_approved", older: boolean) => {
    const { row, show } = engineRefusedStart(TASK, code, { older });
    listed.current = [{ ...agentdTaskRow(row), updated: `${code}-${older}` }];
    details.current = agentdTask(show, null);
  };
  return Effect.gen(function* () {
    engine("folder_not_trusted", true);
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    for (const older of [true, false]) {
      engine("folder_not_trusted", older);
      yield* tasks.check;
      assert.deepEqual(yield* waitsNoted, [[TASK, true]]);
      engine("codex_not_approved", older);
      yield* tasks.check;
      assert.deepEqual(yield* waitsNoted, [[TASK, false]]);
    }
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("shows a refused task as needing the person wherever threads are read anew", () => {
  const { listed } = refusedHere();
  return Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      commandId: CommandId.make("create:waiting"),
      threadId,
      projectId: ProjectId.make("project:task-card"),
      title: "README",
      modelSelection,
      runtimeMode: "approval-required",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      createdBy: "user",
      creationSource: "web",
    });
    const waits = Effect.gen(function* () {
      const shell = yield* projections.getThreadShell(threadId);
      const listedShell = (yield* projections.getShellSnapshot()).threads.find(
        ({ id }) => id === threadId,
      );
      // What the notifier of a phone reads when Next starts.
      const aware = (yield* projections.getAgentAwarenessSnapshot(undefined, {
        completedAfter: "2030-01-01T00:00:00.000Z",
      })).threads.find(({ id }) => id === threadId);
      return [shell, listedShell, aware].map(
        (thread) => thread?.pendingBackgroundTasks?.some((task) => task.needsUserAction) ?? false,
      );
    });
    assert.deepEqual(yield* waits, [false, false, false]);
    yield* orchestrator.noteRefusedTasks({
      threadId,
      tasks: [{ id: TASK, untrusted: true, at: "2026-12-28T01:00:00.000Z" }],
    });
    assert.deepEqual(yield* waits, [true, true, true]);
    yield* orchestrator.noteRefusedTasks({ threadId, tasks: [] });
    assert.deepEqual(yield* waits, [false, false, false]);
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("keeps a link file it cannot read aside instead of saving over it", () => {
  let state = "";
  const { listed, details } = refusedHere();
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    const files = (yield* fs.readDirectory(state)).filter((name) =>
      name.startsWith("agentd-thread-tasks.json"),
    );
    const aside = files.filter((name) => name.includes(".unreadable-"));
    assert.lengthOf(aside, 1);
    assert.equal(yield* fs.readFileString(`${state}/${aside[0]}`), '{"links":[{"id":"hof-old');
    assert.include(yield* fs.readFileString(`${state}/agentd-thread-tasks.json`), TASK);
  }).pipe(
    Effect.provide(
      Layer.merge(
        layerFor(listed, undefined, details, (stateDir) =>
          Effect.gen(function* () {
            state = stateDir;
            const fs = yield* FileSystem.FileSystem;
            yield* fs.writeFileString(
              `${stateDir}/agentd-thread-tasks.json`,
              '{"links":[{"id":"hof-old',
            );
          }).pipe(Effect.orDie),
        ),
        NodeServices.layer,
      ),
    ),
  );
});

it.effect("tells a refusal later when the thread could not take the turn at first", () => {
  const { listed, details } = refusedHere();
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* tasks.handle(yield* offered);
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive"),
      threadId,
    });
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 0);
    yield* orchestrator.dispatch({
      type: "thread.unarchive",
      commandId: CommandId.make("unarchive"),
      threadId,
    });
    yield* TestClock.adjust("1 minute");
    yield* tasks.check;
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("takes back a refusal still queued once its task has started", () => {
  const { listed, details } = refusedHere();
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    const refusalRun = Effect.map(records, ({ runs, messages }) => {
      const message = messages.find((entry) => entry.text.includes("did not start"));
      return runs.find((run) => run.userMessageId === message?.id)?.status;
    });
    assert.equal(yield* refusalRun, "queued");
    listed.current = [row("claimed", { runsOn: "local", workerRunning: true })];
    yield* tasks.check;
    assert.equal(yield* refusalRun, "cancelled");
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("tells a refusal again when archiving the thread cancelled its queued turn", () => {
  const { listed, details } = refusedHere();
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    const turns = Effect.map(records, ({ runs, messages }) => {
      const ids = new Set(
        messages.filter(({ text }) => text.includes("did not start")).map(({ id }) => id),
      );
      return runs.filter((run) => ids.has(run.userMessageId)).map(({ status }) => status);
    });
    assert.deepEqual(yield* turns, ["queued"]);
    yield* TestClock.adjust("1 minute");
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive"),
      threadId,
    });
    yield* tasks.check;
    assert.deepEqual(yield* turns, ["cancelled"]);
    yield* orchestrator.dispatch({
      type: "thread.unarchive",
      commandId: CommandId.make("unarchive"),
      threadId,
    });
    yield* TestClock.adjust("1 minute");
    yield* tasks.check;
    yield* tasks.check;
    assert.deepEqual(yield* turns, ["cancelled", "queued"]);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("tells a refusal that came again between two reads, by Engine's time", () => {
  const { listed, details } = refusedHere();
  const at = (startProblemAt: string) => {
    details.current = { ...details.current, startProblemAt };
    listed.current = [{ ...listed.current[0]!, updated: startProblemAt }];
  };
  return Effect.gen(function* () {
    at("2026-12-28T01:00:00Z");
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* offered);
    yield* tasks.check;
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 1);
    at("2026-12-28T01:00:09Z");
    yield* tasks.check;
    assert.equal((yield* endMessages).length, 2);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("clears a mark whose link is gone, by reading the task it names", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const { details } = refusedHere();
  details.current = { ...details.current, state: "offered", runsOn: "local" };
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.noteRefusedTasks({
      threadId,
      tasks: [{ id: TASK, untrusted: true, at: "2026-12-28T01:00:00.000Z" }],
    });
    yield* tasks.check;
    assert.deepEqual(yield* waitsNoted, [[TASK, true]], "still refused");
    details.current = { state: "claimed", runsOn: "local" };
    yield* tasks.check;
    assert.deepEqual(yield* waitsNoted, []);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
});

it.effect("clears a mark however many older tasks Engine no longer lists", () => {
  const { listed, details } = refusedHere();
  return Effect.gen(function* () {
    yield* setup;
    const tasks = yield* ThreadTasks.ThreadTasks;
    const refusal = details.current;
    details.current = { state: "claimed", runsOn: "local" };
    for (let index = 0; index < 8; index++)
      yield* tasks.link({ id: `hof-000000000${index}`, threadId });
    yield* tasks.handle(yield* offered);
    details.current = refusal;
    yield* tasks.check;
    assert.deepEqual(yield* waitsNoted, [[TASK, true]]);
    listed.current = [];
    details.current = { state: "claimed", runsOn: "local" };
    yield* tasks.check;
    assert.deepEqual(yield* waitsNoted, []);
  }).pipe(Effect.provide(layerFor(listed, undefined, details)));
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
    assert.deepEqual(yield* outcomeNotices, [], "its card is its outcome");

    // Time and folder also fit a hand-off from a terminal there: no proof for a mark.
    listed.current = [claimedHere({ workerState: "blocked" })];
    yield* tasks.check;
    assert.deepEqual(yield* reasonsNoted, []);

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
  let reads = 0;
  const engineRecord = {
    get rows() {
      reads++;
      return [];
    },
    created: {},
    reads: () => reads,
  };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(
      yield* commandItem("first", OFFER_COMMAND, {
        status: "failed",
        exitCode: 1,
        output: "error: joining this ledger: session expired; join again",
      }),
    );
    yield* tasks.handle(yield* commandItem("second", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const atEnd = yield* outcomeNotices;
    assert.equal(atEnd.length, 2);
    assert.include(atEnd[0]!, "refused the hand-off: joining this ledger: session expired");
    assert.include(atEnd[1]!, "Don't ask again yet");

    yield* tasks.handle(
      yield* commandItem("second", OFFER_COMMAND, { status: "completed", output: "[killed]" }),
    );
    yield* tasks.check;
    assert.equal((yield* outcomeNotices).length, 2, "a later kill adds nothing new");
    yield* TestClock.adjust("31 minutes");
    yield* tasks.check;
    const after = yield* outcomeNotices;
    assert.equal(after.length, 3, "only the lost attempt hears that no answer came");
    assert.include(after[2]!, "No answer arrived");
    yield* TestClock.adjust("2 hours");
    yield* tasks.check;
    assert.equal((yield* outcomeNotices).length, 3);
    assert.equal(engineRecord.reads(), 3, "at the turn's end, then once for the time that passed");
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
        // As Engine's CLI prints it.
        output: `network ok, signal 0\n${JSON.stringify(offerAnswer, null, 1)}`,
      }),
    );
    assert.include((yield* outcomeNotices)[1]!, "answer to the earlier hand-off arrived");
    assert.deepEqual(
      (yield* cardsOf(threadId)).map((card) => card.id),
      [TASK],
    );
  }).pipe(Effect.provide(layerFor(listed)));
});

it.effect("names a task the lost hand-off may have made, but never takes it for its own", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = { rows: [] as AgentdHandoffListJsonRow[], created: { [TASK]: IN_TURN } };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* commandItem("first", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    // Engine lists it late, and by a `cli` session that can be anyone's.
    engineRecord.rows.push(engineRow(TASK, dir, { from: "cli-1", origin: { tool: "cli", dir } }));
    yield* TestClock.adjust("1 minute");
    yield* tasks.check;
    yield* TestClock.adjust("1 hour");
    yield* tasks.check;
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 2);
    assert.include(notices[1]!, "still not known");
    assert.include(notices[1]!, "“Add a line to the README”");
    assert.include(notices[1]!, "Don't ask again yet");
    assert.deepEqual(yield* cardsOf(threadId), []);
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

it.effect("says a lost hand-off is not known when Engine can't be read either", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  const engineRecord = {
    get rows(): ReadonlyArray<AgentdHandoffListJsonRow> {
      throw new Error("no Engine");
    },
    created: {},
  };
  return Effect.gen(function* () {
    const { dir } = yield* checkout;
    yield* startThread(threadId, dir);
    const tasks = yield* ThreadTasks.ThreadTasks;
    yield* tasks.handle(yield* turn(threadId, "running"));
    yield* tasks.handle(yield* commandItem("first", OFFER_COMMAND, { status: "interrupted" }));
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.equal((yield* outcomeNotices).length, 1);
    yield* TestClock.adjust("31 minutes");
    yield* tasks.check;
    assert.include((yield* outcomeNotices)[1]!, "could not be read");
  }).pipe(Effect.provide(layerFor(listed, engineRecord)));
});

// The service's own event stream, as the server starts it: no test calls `handle` here.
it.effect("follows the orchestrator's events once started", () => {
  const listed = { current: [] as ReadonlyArray<AgentdTaskRow> };
  return Effect.gen(function* () {
    yield* setup;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const events = yield* EventSink.EventSinkV2;
    const tasks = yield* ThreadTasks.ThreadTasks;
    const from = yield* events.latestSequence();
    yield* tasks.start();
    const item = yield* commandItem("first", OFFER_COMMAND, { status: "interrupted" });
    yield* events.write({ events: [item] });
    yield* orchestrator.dispatch({
      type: "run.interrupt",
      commandId: CommandId.make("interrupt:streamed"),
      threadId,
      runId: item.runId,
    });
    const notice = yield* orchestrator.streamDomainEventsFrom(from).pipe(
      Stream.filter(
        (event) =>
          event.type === "turn-item.updated" &&
          event.payload.type === "system_notice" &&
          event.payload.title === "Task hand-off",
      ),
      Stream.runHead,
    );
    assert.isTrue(Option.isSome(notice));
    assert.include((yield* outcomeNotices)[0]!, "not known yet");
  }).pipe(Effect.scoped, Effect.provide(layerFor(listed)));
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
        content: [{ type: "text", text: "error: budget exceeds the account's cap" }],
      }),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1);
    assert.include(notices[0]!, "refused the hand-off: budget exceeds the account's cap");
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

it.effect("links each task of a command that ran two offers, and says when one was refused", () => {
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
        output: `${JSON.stringify({ ...offerAnswer, handoff: "hof-c357b80b85" }, null, 1)}\nerror: budget: over the account's cap`,
      }),
    );
    yield* tasks.handle(yield* turn(threadId, "completed"));
    assert.deepEqual(
      (yield* cardsOf(threadId)).map((card) => card.id).toSorted(),
      [TASK, SECOND, "hof-c357b80b85"].toSorted(),
    );
    const notices = yield* outcomeNotices;
    assert.equal(notices.length, 1, "the second command's other offer was refused");
    assert.include(notices[0]!, "refused the hand-off: budget: over the account's cap");
  }).pipe(Effect.provide(layerFor(listed)));
});

const PLAN = "hof-90000000f0";
const PLAN_TASKS = ["hof-90000000a1", "hof-90000000b2"] as const;
const decodeShow = Schema.decodeUnknownSync(Schema.fromJsonString(AgentdHandoffShowJson));
type PlanShows = Record<string, Record<string, unknown>>;
/** Engine's list and its `handoff show` for a plan of two tasks, read as the bridge reads them. */
const planned = (
  states: readonly [string, string],
  rootState = "claimed",
  change: (shows: PlanShows) => void = () => {},
) => {
  const local = { runsOn: "local", cloudState: null, cloudUsd: null } as const;
  const cost = {
    inference: { items: PLAN_TASKS.map((job, index) => ({ job, usd: 0.104 * (index + 1) })) },
    total: { usd: 0.312, estimate: true },
  };
  const shows: PlanShows = {
    [PLAN]: {
      state: rootState,
      body: { goal: "Two features", state: "plan of 2 tasks, offered at once" },
      children: PLAN_TASKS,
    },
    ...Object.fromEntries(
      PLAN_TASKS.map((id, index) => [
        id,
        {
          state: states[index]!,
          plan_root: PLAN,
          worker_tool: "claude",
          worker_running: states[index] === "claimed",
          worker_branch: `agentd/${id}`,
          verdict: { verdict: "verified", check: "passed: npm test" },
        },
      ]),
    ),
  };
  change(shows);
  return {
    listed: [
      row(rootState, { ...local, id: PLAN, workerRunning: false }),
      ...PLAN_TASKS.map((id, index) =>
        row(states[index]!, { ...local, id, branch: `agentd/${id}` }),
      ),
    ] as ReadonlyArray<AgentdTaskRow>,
    byId: Object.fromEntries(
      Object.entries(shows).map(([id, show]) => [
        id,
        agentdTask(decodeShow(JSON.stringify({ id, title: "", cost, ...show })), null),
      ]),
    ) as Record<string, Partial<AgentdTask> | null>,
  };
};
const agentMessages = Effect.map(records, ({ messages }) =>
  messages.filter((message) => message.createdBy === "agent"),
);
/** What the thread was told. */
const toldTexts = Effect.map(agentMessages, (messages) => messages.map(({ text }) => text));
const planTest = (
  name: string,
  run: (world: {
    readonly tasks: ThreadTasks.ThreadTasks["Service"];
    readonly set: (next: ReturnType<typeof planned>) => void;
    readonly asked: Asked;
  }) => Effect.Effect<
    void,
    | Effect.Error<typeof agentMessages>
    | Effect.Error<ReturnType<Orchestrator.OrchestratorV2["Service"]["dispatch"]>>,
    | Orchestrator.OrchestratorV2
    | ProjectionStore.ProjectionStoreV2
    | ThreadTaskWakes.ThreadTaskWakes
  >,
  linked: ReadonlyArray<string> = [PLAN, ...PLAN_TASKS],
) => {
  const start = planned(["claimed", "claimed"]);
  const listed = { current: start.listed };
  const details = { current: {}, byId: start.byId };
  const asked: Asked = { current: [], reads: 0, taskReads: 0 };
  it.effect(name, () =>
    Effect.gen(function* () {
      yield* setup;
      const tasks = yield* ThreadTasks.ThreadTasks;
      for (const id of linked) yield* tasks.link({ id, threadId });
      yield* tasks.check;
      assert.equal((yield* agentMessages).length, 0);
      yield* run({
        tasks,
        asked,
        set: (next) => {
          listed.current = next.listed;
          details.byId = next.byId;
        },
      });
    }).pipe(Effect.provide(layerFor(listed, undefined, details, undefined, asked))),
  );
};

for (const [name, first] of [
  ["first", ["done", "claimed"]],
  ["second", ["claimed", "done"]],
] as const)
  planTest(
    `reports a plan in one turn when the last has ended, with its ${name} task done first`,
    ({ tasks, set }) =>
      Effect.gen(function* () {
        set(planned(first));
        yield* tasks.check;
        assert.equal((yield* agentMessages).length, 0, "the other task still works");

        set(planned(["done", "done"]));
        yield* tasks.check;
        const [message, ...more] = yield* agentMessages;
        assert.equal(more.length, 0);
        assert.include(message!.text, `${PLAN_TASKS[0]} (state done`);
        assert.include(message!.text, "cost US$0.10");
        assert.include(message!.text, "cost US$0.21");
        // Engine's total: the rounded rows add up to less.
        assert.include(message!.text, "(2 tasks, cost US$0.31)");
        assert.include(message!.text, `\`handoff_done\` id=${PLAN}`);

        set(planned(["done", "done"], "done"));
        yield* tasks.check;
        assert.equal((yield* agentMessages).length, 1, "the root's own end is no news");
      }),
  );

planTest("reports a task that did not finish at once, and the plan when the rest has", (world) =>
  Effect.gen(function* () {
    world.set(planned(["cancelled", "claimed"]));
    yield* world.tasks.check;
    const [message, ...more] = yield* agentMessages;
    assert.equal(more.length, 0);
    assert.include(message!.text, "state cancelled");
    assert.include(message!.text, "One task has not ended");
    assert.notInclude(message!.text, "handoff_done");

    world.set(planned(["cancelled", "done"]));
    yield* world.tasks.check;
    yield* world.tasks.check;
    const all = yield* agentMessages;
    assert.equal(all.length, 2);
    for (const id of PLAN_TASKS) assert.include(all[1]!.text, id);
    assert.include(all[1]!.text, `\`handoff_done\` id=${PLAN}`);
  }),
);

planTest("reports a done task whose check failed at once", ({ tasks, set }) =>
  Effect.gen(function* () {
    set(
      planned(["done", "claimed"], "claimed", (shows) => {
        shows[PLAN_TASKS[0]]!.verdict = { verdict: "act", check: "failed: npm test: exit 1" };
      }),
    );
    yield* tasks.check;
    const [message, ...more] = yield* agentMessages;
    assert.equal(more.length, 0);
    assert.include(message!.text, "check failed");
    assert.include(message!.text, "One task has not ended");
  }),
);

planTest("reports a plan once when separate reads each find a task ended", ({ tasks, set }) =>
  Effect.gen(function* () {
    const wakes = yield* ThreadTaskWakes.ThreadTaskWakes;
    // Engine's list left the tasks out, so each is read, and ended, on its own.
    const next = planned(["done", "done"]);
    set({ ...next, listed: next.listed.slice(0, 1) });
    yield* Effect.all([tasks.check, wakes.absorbs(threadId)], { concurrency: 2 });
    yield* tasks.check;
    const [message, ...more] = yield* agentMessages;
    assert.equal(more.length, 0);
    for (const id of PLAN_TASKS) assert.include(message!.text, `${id} (state done`);
  }),
);

planTest("reports an ended task when the only other one waits for the person", ({ tasks, set }) =>
  Effect.gen(function* () {
    set(
      planned(["done", "claimed"], "claimed", (shows) => {
        shows[PLAN_TASKS[1]]!.budget_state = "budget_exceeded";
      }),
    );
    yield* tasks.check;
    const [message, ...more] = yield* agentMessages;
    assert.equal(more.length, 0);
    assert.include(message!.text, "One task has not ended");
  }),
);

// Then each end is told as any other task's, and nothing asks the agent to close the plan.
const eachOnItsOwn = (first: ReturnType<typeof planned>, last: ReturnType<typeof planned>) =>
  Effect.fnUntraced(function* ({ tasks, set }: Parameters<Parameters<typeof planTest>[1]>[0]) {
    set(first);
    yield* tasks.check;
    set(last);
    yield* tasks.check;
    const messages = yield* agentMessages;
    assert.isAtLeast(messages.length, 1);
    for (const { text } of messages) {
      assert.include(text, "has ended (state done");
      assert.notInclude(text, "handoff_done");
    }
  });

for (const [name, change] of [
  ["names none of its tasks", (shows) => delete shows[PLAN]!.children],
  [
    "names one task in a shape not known here",
    (shows) => void (shows[PLAN]!.children = [PLAN_TASKS[0], { id: PLAN_TASKS[1] }]),
  ],
  ["does not confirm one task", (shows) => delete shows[PLAN_TASKS[1]]!.plan_root],
] satisfies ReadonlyArray<readonly [string, (shows: PlanShows) => void]>)
  planTest(
    `closes no plan when Engine's answer ${name}`,
    eachOnItsOwn(
      planned(["done", "claimed"], "claimed", change),
      planned(["done", "done"], "claimed", change),
    ),
  );

planTest(
  "closes no plan whose root this thread does not have",
  eachOnItsOwn(planned(["done", "claimed"]), planned(["done", "done"])),
  PLAN_TASKS,
);

planTest(
  "closes no plan with a task this thread does not have",
  eachOnItsOwn(planned(["done", "claimed"]), planned(["done", "done"])),
  [PLAN, PLAN_TASKS[0]],
);

planTest("counts a handoff offered after the plan's root as no task of it", ({ tasks, set }) =>
  Effect.gen(function* () {
    const fix = "hof-90000000c3";
    const withFix = (state: string) => {
      const next = planned(["done", "done"], "claimed", (shows) => {
        shows[PLAN]!.children = [...PLAN_TASKS, fix];
        shows[fix] = { state, worker_running: state === "claimed" };
      });
      return { ...next, listed: [...next.listed, row(state, { id: fix, runsOn: "local" })] };
    };
    yield* tasks.link({ id: fix, threadId });
    set(withFix("claimed"));
    yield* tasks.check;
    const [message, ...more] = yield* agentMessages;
    assert.equal(more.length, 0);
    assert.include(message!.text, `\`handoff_done\` id=${PLAN}`);
    assert.notInclude(message!.text, fix);

    set(withFix("done"));
    yield* tasks.check;
    const all = yield* agentMessages;
    assert.equal(all.length, 2);
    assert.include(all[1]!.text, `task ${fix} `);
  }),
);

for (const [name, lost] of [
  ["the plan", PLAN],
  ["the last task", PLAN_TASKS[1]],
] as const)
  planTest(`tells of an end held for the plan's report when ${name} can't be read`, (world) =>
    Effect.gen(function* () {
      world.set(planned(["done", "claimed"]));
      yield* world.tasks.check;
      assert.equal((yield* agentMessages).length, 0);
      const next = planned(["done", "done"]);
      world.set({ ...next, byId: { ...next.byId, [lost]: null } });
      yield* world.tasks.check;
      const messages = yield* agentMessages;
      assert.equal(messages.length, 2);
      for (const id of PLAN_TASKS) assert.isTrue(messages.some(({ text }) => text.includes(id)));
      for (const { text } of messages) assert.notInclude(text, "handoff_done");
    }),
  );

const engineNotStarted = engineRefusedStart(PLAN_TASKS[1], "codex_not_approved").show.not_started;
const withoutPlan = (shows: PlanShows) => delete shows[PLAN_TASKS[1]]!.plan_root;

planTest("tells of a held end when the last task's answer lacks its plan", ({ tasks, set }) =>
  Effect.gen(function* () {
    set(planned(["done", "claimed"]));
    yield* tasks.check;
    assert.equal((yield* toldTexts).length, 0);
    set(planned(["done", "done"], "claimed", withoutPlan));
    yield* tasks.check;
    yield* tasks.check;
    const texts = yield* toldTexts;
    assert.equal(texts.length, 2);
    for (const id of PLAN_TASKS)
      assert.equal(texts.filter((text) => text.includes(`task ${id} `)).length, 1);
  }),
);

planTest("keeps a held end when another task of the thread can't be read", ({ tasks, set }) =>
  Effect.gen(function* () {
    const other = "hof-90000000d4";
    yield* tasks.link({ id: other, threadId });
    const next = (states: readonly [string, string]) => {
      const plan = planned(states);
      return {
        listed: [...plan.listed, row("done", { id: other, runsOn: "local" })],
        byId: { ...plan.byId, [other]: null },
      };
    };
    set({ ...next(["done", "claimed"]), listed: planned(["done", "claimed"]).listed });
    yield* tasks.check;
    set(next(["done", "claimed"]));
    yield* tasks.check;
    const [alone, ...none] = yield* toldTexts;
    assert.equal(none.length, 0);
    assert.include(alone!, `task ${other} `);

    set(next(["done", "done"]));
    yield* tasks.check;
    yield* tasks.check;
    const texts = yield* toldTexts;
    assert.equal(texts.length, 2);
    const report = texts.find((text) => text !== alone);
    for (const id of PLAN_TASKS) assert.include(report!, `${id} (state done`);
  }),
);

planTest("tells of both ends when the last is found while the first is decided", (world) =>
  Effect.gen(function* () {
    const { tasks, set, asked } = world;
    const wakes = yield* ThreadTaskWakes.ThreadTaskWakes;
    const reading = yield* Deferred.make<void>();
    const answer = yield* Deferred.make<void>();
    asked.beforeTask = (id) =>
      id === PLAN_TASKS[1]
        ? Deferred.succeed(reading, undefined).pipe(Effect.andThen(Deferred.await(answer)))
        : Effect.void;
    set(planned(["done", "claimed"]));
    const first = yield* Effect.forkChild(wakes.absorbs(threadId));
    yield* Deferred.await(reading);
    delete asked.beforeTask;
    const next = planned(["done", "done"]);
    set({ ...next, byId: { ...next.byId, [PLAN_TASKS[1]]: null } });
    const second = yield* Effect.forkChild(tasks.check);
    // Long enough for the poll to find the end while the wake's pass still waits.
    for (let turn = 0; turn < 500; turn++) yield* Effect.yieldNow;
    yield* Deferred.succeed(answer, undefined);
    yield* Fiber.join(first);
    yield* Fiber.join(second);
    yield* tasks.check;
    const texts = yield* toldTexts;
    assert.equal(texts.length, 2);
    for (const id of PLAN_TASKS)
      assert.equal(texts.filter((text) => text.includes(`task ${id} `)).length, 1);
  }),
);

planTest("marks what it told alone after one failed read in the plan's report", (world) =>
  Effect.gen(function* () {
    const next = planned(["done", "done"]);
    world.set({ ...next, byId: { ...next.byId, [PLAN]: null } });
    // Read after the first task was told: only the first read of the plan fails.
    world.asked.beforeTask = (id) =>
      Effect.sync(() => {
        if (id === PLAN_TASKS[1]) world.set(next);
      });
    yield* world.tasks.check;
    yield* world.tasks.check;
    const texts = yield* toldTexts;
    assert.equal(texts.length, 2);
    assert.isTrue(texts.some((text) => text.includes(`task ${PLAN_TASKS[0]} `)));
    const report = texts.find((text) => text.includes(`\`handoff_done\` id=${PLAN}`))!;
    assert.include(report, `agentd/${PLAN_TASKS[0]}, already reported, cost US$0.10)`);
    assert.include(report, `agentd/${PLAN_TASKS[1]}, cost US$0.21)`);
  }),
);

planTest("marks no task as reported whose turn was held back", ({ tasks, set }) =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    yield* orchestrator.dispatch({
      type: "thread.archive",
      commandId: CommandId.make("archive"),
      threadId,
    });
    set(planned(["cancelled", "claimed"]));
    yield* tasks.check;
    yield* orchestrator.dispatch({
      type: "thread.unarchive",
      commandId: CommandId.make("unarchive"),
      threadId,
    });
    assert.equal((yield* toldTexts).length, 0);
    set(planned(["cancelled", "done"]));
    yield* tasks.check;
    const [text, ...more] = yield* toldTexts;
    assert.equal(more.length, 0);
    assert.include(text!, `${PLAN_TASKS[0]} (state cancelled`);
    assert.notInclude(text!, "already reported");
  }),
);

planTest("closes no plan while a task that had stopped runs again", ({ tasks, set }) =>
  Effect.gen(function* () {
    set(planned(["cancelled", "claimed"]));
    yield* tasks.check;
    assert.equal((yield* toldTexts).length, 1);
    set(planned(["claimed", "done"]));
    yield* tasks.check;
    yield* tasks.check;
    assert.equal((yield* toldTexts).length, 1);
    set(planned(["done", "done"]));
    yield* tasks.check;
    yield* tasks.check;
    const texts = yield* toldTexts;
    assert.equal(texts.length, 2);
    assert.equal(texts.filter((text) => text.includes(`\`handoff_done\` id=${PLAN}`)).length, 1);
  }),
);

planTest("holds an end while the other task is queued or runs", ({ tasks, set, asked }) =>
  Effect.gen(function* () {
    for (const state of ["blocked", "offered", "claimed"] as const) {
      set(planned(["done", state]));
      yield* tasks.check;
      yield* tasks.check;
      assert.equal((yield* toldTexts).length, 0, state);
    }
    const read: string[] = [];
    asked.beforeTask = (id) => Effect.sync(() => void read.push(id));
    yield* tasks.check;
    assert.notInclude(read, PLAN_TASKS[0], "a running task needs no look at the plan");
    set(planned(["done", "done"]));
    yield* tasks.check;
    assert.equal((yield* toldTexts).length, 1);
  }),
);

for (const [name, state, stop] of [
  ["runs out of budget", "claimed", { worker_running: false, budget_state: "budget_exceeded" }],
  ["is refused at start", "offered", { not_started: engineNotStarted }],
] as const)
  planTest(`tells of a held end when the other task then ${name}`, ({ tasks, set }) =>
    Effect.gen(function* () {
      set(planned(["done", "claimed"]));
      yield* tasks.check;
      assert.equal((yield* toldTexts).length, 0);
      const next = planned(["done", state], "claimed", (shows) => {
        Object.assign(shows[PLAN_TASKS[1]]!, stop);
      });
      set({
        ...next,
        listed: next.listed.map((entry) =>
          entry.id === PLAN_TASKS[1] ? { ...entry, workerRunning: false } : entry,
        ),
      });
      yield* tasks.check;
      yield* tasks.check;
      const reports = () =>
        Effect.map(toldTexts, (texts) => texts.filter((text) => text.includes(`plan ${PLAN}`)));
      const [report, ...more] = yield* reports();
      assert.equal(more.length, 0);
      assert.include(report!, `${PLAN_TASKS[0]} (state done`);
      assert.include(report!, "One task has not ended");

      set(planned(["done", "done"]));
      yield* tasks.check;
      const all = yield* reports();
      assert.equal(all.length, 2);
      assert.include(all[1]!, `\`handoff_done\` id=${PLAN}`);
    }),
  );
