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
  type AgentdTask,
  type AgentdTaskRow,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { CodexProviderCapabilitiesV2 } from "../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as EffectOutbox from "../orchestration-v2/EffectOutbox.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProviderAdapterRegistry from "../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import * as ThreadTasks from "./ThreadTasks.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed for task links"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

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

const layerFor = (listed: { current: ReadonlyArray<AgentdTaskRow> }) => {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerBase = Layer.mergeAll(
    layerDatabase,
    ProjectionStore.layer.pipe(Layer.provide(layerDatabase), Layer.provide(NodeCrypto.layerDigest)),
    EffectOutbox.layer.pipe(Layer.provide(layerDatabase)),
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
        task: () =>
          Effect.succeed(task(listed.current.find((entry) => entry.id === TASK)?.state ?? "done")),
      }),
    ),
    Layer.provide(Layer.mock(ProcessRunner.ProcessRunner)({})),
    Layer.provide(
      Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agentd-thread-tasks-" })),
    ),
    Layer.provide(NodeServices.layer),
    Layer.provideMerge(layerBase),
  );
};

const setup = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  yield* orchestrator.dispatch({
    type: "thread.create",
    commandId: CommandId.make("create-task-card"),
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
  yield* orchestrator.dispatch({
    type: "message.dispatch",
    commandId: CommandId.make("user-message"),
    threadId,
    messageId: MessageId.make("message:user"),
    text: "Add a line to the README",
    attachments: [],
    dispatchMode: { type: "start_immediately" },
    createdBy: "user",
    creationSource: "web",
  });
});

const records = Effect.flatMap(ProjectionStore.ProjectionStoreV2, (projections) =>
  projections.getThreadRecords(threadId, ["runs", "turnItems", "messages"]),
);

const offered = Effect.gen(function* () {
  const { runs } = yield* records;
  const run = runs[0]!;
  const now = yield* DateTime.now;
  return {
    id: EventId.make("event:offer"),
    type: "turn-item.updated",
    threadId,
    runId: run.id,
    occurredAt: now,
    payload: {
      id: TurnItemId.make("item:offer"),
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
      toolName: "mcp__agentd__handoff_offer",
      input: { where: "auto" },
      output: [{ type: "text", text: JSON.stringify({ handoff: TASK, state: "offered" }) }],
    },
  } satisfies OrchestrationV2DomainEvent;
});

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
    assert.equal(message.createdBy, "agent");
    assert.equal(message.notification?.summary, `Task ${TASK} ended`);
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
