import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  type EngineOutput,
  holdRef,
  makeTurnHolds,
  make as makeWorkspaceTurnHolds,
  workspaceEngine,
} from "./WorkspaceTurnHolds.ts";

const THREAD = ThreadId.make("thread-a");
const at = DateTime.makeUnsafe("2026-12-18T10:00:00Z");
const instanceId = ProviderInstanceId.make("codex");

const runEvent = (
  status: OrchestrationV2Run["status"],
  threadId = THREAD,
  runId = "run-1",
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:${threadId}:${runId}:${status}`),
  type: "run.updated",
  threadId,
  runId: RunId.make(runId),
  occurredAt: at,
  payload: {
    id: RunId.make(runId),
    threadId,
    ordinal: 1,
    providerInstanceId: instanceId,
    modelSelection: { instanceId, model: "gpt-5.1-codex" },
    providerThreadId: null,
    userMessageId: MessageId.make(`message:${runId}`),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: at,
    startedAt: at,
    completedAt: null,
    checkpointId: null,
    contextHandoffId: null,
  },
});

const requestEvent = (
  kind: OrchestrationV2RuntimeRequest["kind"],
  status: OrchestrationV2RuntimeRequest["status"],
): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:request:${kind}:${status}`),
  type: "runtime-request.updated",
  threadId: THREAD,
  occurredAt: at,
  payload: {
    id: RuntimeRequestId.make(`request:${kind}`),
    nodeId: NodeId.make("node:root"),
    providerTurnId: null,
    nativeRequestRef: null,
    kind,
    status,
    responseCapability: { type: "message" },
    createdAt: at,
    resolvedAt: status === "pending" ? null : at,
  },
});

const secretEvent = (status: "waiting" | "completed"): OrchestrationV2DomainEvent => ({
  id: EventId.make(`event:secret:${status}`),
  type: "turn-item.updated",
  threadId: THREAD,
  occurredAt: at,
  payload: {
    id: TurnItemId.make("item:secret"),
    threadId: THREAD,
    runId: RunId.make("run-1"),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 1,
    status,
    title: "API key",
    startedAt: at,
    completedAt: status === "waiting" ? null : at,
    updatedAt: at,
    type: "secret_request",
    label: "API key",
    reason: "To call the API",
    secretStatus: status === "waiting" ? "pending" : "saved",
  },
});

const json = (value: unknown, code = 0): EngineOutput => ({
  stdout: `${JSON.stringify(value)}\n`,
  code,
});

/** A fake LibraOS Engine: answers `workspace hold …` as the contract says, and records each call. */
const fakeEngine = (answer?: (argv: ReadonlyArray<string>) => EngineOutput | "die") => {
  const calls: Array<string> = [];
  let holds = 0;
  const engine = (argv: ReadonlyArray<string>) =>
    Effect.suspend(() => {
      calls.push(argv.join(" "));
      const given = answer?.(argv);
      if (given === "die") return Effect.die(new Error("spawn failed"));
      if (given !== undefined) return Effect.succeed(given);
      const [, , step, target] = argv;
      if (step === "start") return Effect.succeed(json({ hold: `hld-${++holds}` }));
      if (step === "renew") return Effect.succeed(json({ hold: target }));
      return Effect.succeed(json({ ended: target }));
    });
  return { engine, calls };
};

const START = `workspace hold start --ref thread:${THREAD} --json`;

describe("makeTurnHolds", () => {
  it.effect("holds while the turn runs, renews it, and ends it while the person is asked", () =>
    Effect.gen(function* () {
      const { engine, calls } = fakeEngine();
      const holds = yield* makeTurnHolds(engine);
      const send = (event: OrchestrationV2DomainEvent) =>
        holds.handle(event).pipe(Effect.andThen(holds.settled));

      yield* send(runEvent("starting"));
      yield* send(runEvent("running"));
      assert.deepStrictEqual(calls, [START]);

      yield* TestClock.adjust("5 minutes");
      yield* TestClock.adjust("5 minutes");
      assert.deepStrictEqual(calls.slice(1), [
        "workspace hold renew hld-1 --json",
        "workspace hold renew hld-1 --json",
      ]);

      // An approval waits for the person: no hold, and nothing renewed meanwhile.
      yield* send(requestEvent("command", "pending"));
      yield* TestClock.adjust("15 minutes");
      // A tool call the agent answers itself is no wait.
      yield* send(requestEvent("dynamic_tool_call", "pending"));
      assert.deepStrictEqual(calls.slice(3), ["workspace hold end hld-1 --json"]);

      yield* send(requestEvent("command", "resolved"));
      assert.deepStrictEqual(calls.slice(4), [START]);
      yield* TestClock.adjust("5 minutes");
      assert.deepStrictEqual(calls.slice(5), ["workspace hold renew hld-2 --json"]);

      // A question, and a secret the agent waits for, the same.
      yield* send(requestEvent("user_input", "pending"));
      yield* send(requestEvent("user_input", "resolved"));
      yield* send(secretEvent("waiting"));
      yield* send(secretEvent("completed"));
      assert.deepStrictEqual(calls.slice(6), [
        "workspace hold end hld-2 --json",
        START,
        "workspace hold end hld-3 --json",
        START,
      ]);

      yield* send(runEvent("completed"));
      assert.deepStrictEqual(calls.slice(10), ["workspace hold end hld-4 --json"]);
      yield* TestClock.adjust("30 minutes");
      assert.strictEqual(calls.length, 11);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["failed", "interrupted", "cancelled", "waiting"] as const)(
    "ends the hold when the turn ends %s",
    (status) =>
      Effect.gen(function* () {
        const { engine, calls } = fakeEngine();
        const holds = yield* makeTurnHolds(engine);
        yield* holds.handle(runEvent("running"));
        yield* holds.handle(runEvent(status));
        yield* holds.settled;
        assert.deepStrictEqual(calls, [START, "workspace hold end hld-1 --json"]);
        yield* TestClock.adjust("10 minutes");
        assert.strictEqual(calls.length, 2);
      }).pipe(Effect.scoped),
  );

  it.effect("ends every hold when the server shuts down", () =>
    Effect.gen(function* () {
      const { engine, calls } = fakeEngine();
      const scope = yield* Scope.make();
      const holds = yield* makeTurnHolds(engine).pipe(Scope.provide(scope));
      yield* holds.handle(runEvent("running"));
      yield* holds.handle(runEvent("running", ThreadId.make("thread-b"), "run-2"));
      yield* holds.settled;
      yield* Scope.close(scope, Exit.void);
      assert.sameMembers(calls.slice(2), [
        "workspace hold end hld-1 --json",
        "workspace hold end hld-2 --json",
      ]);
    }),
  );

  it.effect("logs Engine's refusals once a thread, and the turn never hears of them", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const capture = Logger.make((options) => {
        if (options.logLevel === "Warn") warnings.push(JSON.stringify(options.message));
      });
      const refused = json({ error: { code: "not_in_workspace", message: "no identity" } }, 3);
      const { engine, calls } = fakeEngine((argv) =>
        argv[2] === "start" && argv[4] === holdRef("thread-dies") ? "die" : refused,
      );
      yield* Effect.gen(function* () {
        const holds = yield* makeTurnHolds(engine);
        yield* holds.handle(runEvent("running"));
        yield* holds.settled;
        yield* TestClock.adjust("5 minutes");
        yield* TestClock.adjust("5 minutes");
        yield* holds.handle(runEvent("completed"));
        yield* holds.handle(runEvent("running", ThreadId.make("thread-dies"), "run-2"));
        yield* holds.settled;
      }).pipe(Effect.scoped, Effect.provide(Logger.layer([capture])));
      // Each renewal asks again for a hold that never started.
      assert.deepStrictEqual(calls, [
        START,
        START,
        START,
        `workspace hold start --ref thread:thread-dies --json`,
      ]);
      assert.strictEqual(warnings.length, 2);
      assert.include(warnings[0], "not_in_workspace");
      assert.include(warnings[1], "spawn failed");
    }),
  );
});

describe("holdRef", () => {
  it("keeps a thread id the gateway takes, and hashes any other", () => {
    assert.strictEqual(
      holdRef("3f2a9c4e-1b7d-4e8a-9c3f-0a1b2c3d4e5f"),
      "thread:3f2a9c4e-1b7d-4e8a-9c3f-0a1b2c3d4e5f",
    );
    const long = holdRef(`thread:delegated-task:${"x".repeat(80)}`);
    assert.match(long, /^thread:[0-9a-f]{40}$/);
    assert.match(holdRef("a thread/with spaces"), /^thread:[0-9a-f]{40}$/);
  });
});

/** A workspace's identity file, if `inside`, and an Engine for AGENTD_BIN. */
const layout = Effect.fn(function* (inside: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "turn-holds-" });
  const identity = path.join(dir, "identity");
  const binary = path.join(dir, "libraos-engine");
  yield* fs.writeFileString(binary, "#!/bin/sh\n");
  yield* fs.chmod(binary, 0o755);
  if (inside) yield* fs.writeFileString(identity, "cgwi-test\n");
  return { identity, binary };
});

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("WorkspaceTurnHolds", () => {
  it.effect("finds no workspace without its identity, with an Engine on hand all the same", () =>
    Effect.gen(function* () {
      const outside = yield* layout(false);
      const inside = yield* layout(true);
      const engineFor = (files: typeof outside) =>
        workspaceEngine(files.identity).pipe(
          Effect.provideService(HostProcess.Environment, { AGENTD_BIN: files.binary }),
        );
      assert.isNull(yield* engineFor(outside));
      assert.strictEqual(yield* engineFor(inside), inside.binary);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("inside a workspace, holds a running turn with the server's Engine", () =>
    Effect.gen(function* () {
      const files = yield* layout(true);
      const spawned: Array<string> = [];
      const started = yield* Deferred.make<void>();
      const service = yield* makeWorkspaceTurnHolds(files.identity).pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, {
          run: (input: ProcessRunner.ProcessRunInput) =>
            Effect.sync(() => {
              spawned.push([input.command, ...input.args].join(" "));
            }).pipe(
              Effect.andThen(Deferred.succeed(started, undefined)),
              Effect.as({ stdout: json({ hold: "hld-1" }).stdout, stderr: "", code: 0 }),
            ),
        } as unknown as ProcessRunner.ProcessRunner["Service"]),
        Effect.provideService(Orchestrator.OrchestratorV2, {
          streamDomainEvents: Stream.make(runEvent("running")),
        } as unknown as Orchestrator.OrchestratorV2["Service"]),
      );
      yield* service
        .start()
        .pipe(Effect.provideService(HostProcess.Environment, { AGENTD_BIN: files.binary }));
      yield* Deferred.await(started);
      assert.deepStrictEqual(spawned, [`${files.binary} ${START}`]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
