// oxlint-disable-next-line effecttsgo/node-builtin-import -- A sync digest keeps the ref a plain function.
import * as NodeCrypto from "node:crypto";

import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
} from "@t3tools/contracts/orchestrationV2";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import { lines, record, text } from "./agentdWorkspaces.ts";
import { findEngine } from "./enginePath.ts";

// Inside a LibraOS Cloud workspace, a thread's running turn holds the workspace in use, so the
// gateway's idle save waits for it (libraos/core#2061). The gateway sees only its own sessions;
// a turn reached over the Console relay is invisible to it otherwise.

/** Only a LibraOS Cloud workspace has its own gateway identity here. */
const IDENTITY_FILE = "/run/libraos/identity";
/** The gateway keeps a hold 15 minutes unless renewed. */
const RENEW_EVERY = Duration.minutes(5);

const ENGINE_TIMEOUT = Duration.seconds(30);
const SHUTDOWN_END_TIMEOUT = Duration.seconds(5);

// Preparing its worktree, starting the provider, or running: the turn is under way.
const TURN_RUNNING: ReadonlySet<OrchestrationV2Run["status"]> = new Set([
  "preparing",
  "starting",
  "running",
]);

// An approval or a question waits for the person; a tool call or an auth refresh does not.
const ASKS_PERSON: ReadonlySet<OrchestrationV2RuntimeRequest["kind"]> = new Set([
  "command",
  "file-read",
  "file-change",
  "permission",
  "mcp-elicitation",
  "user_input",
]);

const REF = /^[A-Za-z0-9:._-]{1,64}$/;
const HOLD_ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,127}$/;
const NOT_IN_WORKSPACE_EXIT = 3;

/** The gateway takes a ref of up to 64 of `[A-Za-z0-9:._-]`; a thread id that won't fit is hashed. */
export function holdRef(threadId: string): string {
  const plain = `thread:${threadId}`;
  if (REF.test(plain)) return plain;
  return `thread:${NodeCrypto.createHash("sha256").update(threadId).digest("hex").slice(0, 40)}`;
}

export type EngineOutput = { readonly stdout: string; readonly code: number | null };
/** Runs LibraOS Engine with these arguments. */
export type EngineCommand = (
  argv: ReadonlyArray<string>,
) => Effect.Effect<EngineOutput, ProcessRunner.ProcessRunError>;

type Answer =
  | { readonly ok: true; readonly hold: string | null }
  | { readonly ok: false; readonly code: string; readonly message: string };

/** Engine's `workspace hold … --json` answer: `{"hold":…}`, `{"ended":…}` or `{"error":…}`. */
function holdAnswer(output: EngineOutput): Answer {
  const said = lines(output.stdout).at(-1) ?? null;
  const error = record(said?.error);
  if (output.code === 0 && error === null) {
    const hold = said?.hold;
    return { ok: true, hold: typeof hold === "string" && HOLD_ID.test(hold) ? hold : null };
  }
  return {
    ok: false,
    code:
      text(error?.code) ??
      (output.code === NOT_IN_WORKSPACE_EXIT ? "not_in_workspace" : "no_answer"),
    message: text(error?.message) ?? `LibraOS Engine exited with ${output.code ?? "no code"}.`,
  };
}

interface ThreadHold {
  /** The thread's runs whose turn is under way. */
  readonly runs: Set<string>;
  /** Its requests waiting for the person. */
  readonly asks: Set<string>;
  wanted: boolean;
  hold: string | null;
  renewer: Fiber.Fiber<void> | null;
}

/**
 * Holds the workspace for each thread whose turn runs and isn't waiting for the person. Engine's
 * answers never reach the turn: a failure is logged once per thread.
 */
export const makeTurnHolds = Effect.fn("WorkspaceTurnHolds.makeTurnHolds")(function* (
  engine: EngineCommand,
) {
  const threads = new Map<ThreadId, ThreadHold>();
  const logged = new Set<ThreadId>();
  let stopping = false;
  const lock = yield* KeyedLock.make<ThreadId>();
  const syncs = yield* FiberSet.make<void, never>();
  const renewers = yield* FiberSet.make<void, never>();

  const call = (argv: ReadonlyArray<string>) =>
    engine(argv).pipe(
      Effect.map(holdAnswer),
      Effect.catchCause((cause) =>
        Effect.succeed<Answer>({
          ok: false,
          code: "no_answer",
          message: Cause.pretty(cause).split("\n", 1)[0] ?? "LibraOS Engine did not answer.",
        }),
      ),
    );

  const failed = (threadId: ThreadId, step: string, answer: Extract<Answer, { ok: false }>) =>
    Effect.suspend(() => {
      if (logged.has(threadId)) return Effect.void;
      logged.add(threadId);
      return Effect.logWarning("LibraOS Cloud workspace hold failed; the turn goes on", {
        threadId,
        step,
        code: answer.code,
        message: answer.message,
      });
    });

  const startHold = Effect.fnUntraced(function* (threadId: ThreadId, thread: ThreadHold) {
    const answer = yield* call([
      "workspace",
      "hold",
      "start",
      "--ref",
      holdRef(threadId),
      "--json",
    ]);
    if (!answer.ok) return yield* failed(threadId, "start", answer);
    if (answer.hold === null) {
      return yield* failed(threadId, "start", {
        ok: false,
        code: "unreadable",
        message: "LibraOS Engine named no hold.",
      });
    }
    thread.hold = answer.hold;
  });

  const endHold = Effect.fnUntraced(function* (threadId: ThreadId, hold: string) {
    const answer = yield* call(["workspace", "hold", "end", hold, "--json"]);
    if (!answer.ok) yield* failed(threadId, "end", answer);
  });

  const wantedOf = (thread: ThreadHold) =>
    !stopping && thread.runs.size > 0 && thread.asks.size === 0;
  const idle = (thread: ThreadHold) => thread.runs.size === 0 && thread.asks.size === 0;

  // A hold the gateway no longer knows, or one never made, is started again; start is idempotent
  // per ref.
  const renew = (threadId: ThreadId) =>
    lock.withLock(
      threadId,
      Effect.gen(function* () {
        const thread = threads.get(threadId);
        if (thread === undefined || !wantedOf(thread)) return;
        if (thread.hold !== null) {
          const answer = yield* call(["workspace", "hold", "renew", thread.hold, "--json"]);
          if (answer.ok) return;
          thread.hold = null;
        }
        yield* startHold(threadId, thread);
      }),
    );

  // Reads the thread's state when it runs, so changes that queued it collapse into one.
  const sync = (threadId: ThreadId) =>
    lock.withLock(
      threadId,
      Effect.gen(function* () {
        const thread = threads.get(threadId);
        if (thread === undefined) return;
        if (wantedOf(thread)) {
          if (thread.hold === null) yield* startHold(threadId, thread);
          if (thread.renewer === null) {
            thread.renewer = yield* FiberSet.run(
              renewers,
              Effect.forever(Effect.sleep(RENEW_EVERY).pipe(Effect.andThen(renew(threadId)))),
            );
          }
          return;
        }
        const { renewer } = thread;
        thread.renewer = null;
        if (renewer !== null) yield* Fiber.interrupt(renewer);
        // Cleared only once ended, so a shutdown that cuts this short ends it again.
        if (thread.hold !== null) {
          yield* endHold(threadId, thread.hold);
          thread.hold = null;
        }
        if (idle(thread) && threads.get(threadId) === thread) threads.delete(threadId);
      }),
    );

  const note = (event: OrchestrationV2DomainEvent): boolean => {
    let thread = threads.get(event.threadId);
    switch (event.type) {
      case "run.created":
      case "run.updated": {
        const running = TURN_RUNNING.has(event.payload.status);
        if (thread === undefined && !running) return false;
        thread ??= { runs: new Set(), asks: new Set(), wanted: false, hold: null, renewer: null };
        if (running) thread.runs.add(event.payload.id);
        else thread.runs.delete(event.payload.id);
        // A request left open by a turn that ended doesn't keep the next one from holding.
        if (thread.runs.size === 0) thread.asks.clear();
        break;
      }
      case "runtime-request.updated": {
        if (thread === undefined || !ASKS_PERSON.has(event.payload.kind)) return false;
        if (event.payload.status === "pending") thread.asks.add(event.payload.id);
        else thread.asks.delete(event.payload.id);
        break;
      }
      // The agent waits in its run for the secret the person enters.
      case "turn-item.updated": {
        if (thread === undefined || event.payload.type !== "secret_request") return false;
        if (event.payload.status === "waiting") thread.asks.add(event.payload.id);
        else thread.asks.delete(event.payload.id);
        break;
      }
      default:
        return false;
    }
    threads.set(event.threadId, thread);
    const wanted = wantedOf(thread);
    // An idle thread is synced too, so its entry goes.
    if (wanted === thread.wanted && !idle(thread)) return false;
    thread.wanted = wanted;
    return true;
  };

  const handle = (event: OrchestrationV2DomainEvent): Effect.Effect<void> =>
    Effect.suspend(() =>
      stopping || !note(event) ? Effect.void : FiberSet.run(syncs, sync(event.threadId)),
    ).pipe(Effect.asVoid);

  /** Ends every hold, for the server's shutdown; Engine gets a few seconds each. */
  const endAll = Effect.gen(function* () {
    stopping = true;
    yield* FiberSet.clear(syncs);
    yield* FiberSet.clear(renewers);
    const held = [...threads].flatMap(([threadId, thread]) =>
      thread.hold === null ? [] : [{ threadId, hold: thread.hold }],
    );
    threads.clear();
    yield* Effect.forEach(
      held,
      ({ threadId, hold }) =>
        endHold(threadId, hold).pipe(Effect.timeout(SHUTDOWN_END_TIMEOUT), Effect.ignore),
      { concurrency: "unbounded", discard: true },
    );
  });
  yield* Effect.addFinalizer(() => endAll);

  return {
    handle,
    /** Waits for the hold changes events have started so far. */
    settled: FiberSet.awaitEmpty(syncs),
  };
});

/** LibraOS Engine's path when this server runs inside a LibraOS Cloud workspace, else null. */
export const workspaceEngine = Effect.fn("WorkspaceTurnHolds.workspaceEngine")(function* (
  identityFile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const inside = yield* fs.exists(identityFile).pipe(Effect.orElseSucceed(() => false));
  if (!inside) return null;
  return yield* findEngine(yield* HostProcess.Environment);
});

export class WorkspaceTurnHolds extends Context.Service<
  WorkspaceTurnHolds,
  { readonly start: () => Effect.Effect<void, never, Scope.Scope> }
>()("t3/agentd/WorkspaceTurnHolds") {}

export const make = Effect.fn("WorkspaceTurnHolds.make")(function* (identityFile: string) {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;

  const start = Effect.fn("WorkspaceTurnHolds.start")(function* () {
    const binary = yield* workspaceEngine(identityFile).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
    );
    // Elsewhere nothing is watched and nothing runs.
    if (binary === null) return;
    yield* Effect.logInfo("inside a LibraOS Cloud workspace: a running turn holds it", { binary });
    const holds = yield* makeTurnHolds((argv) =>
      runner.run({
        command: binary,
        args: argv,
        timeout: ENGINE_TIMEOUT,
        timeoutBehavior: "timedOutResult",
        maxOutputBytes: 64 * 1024,
      }),
    );
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, holds.handle).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("workspace turn hold event stream failed", { cause }),
        ),
      ),
    );
  });

  return WorkspaceTurnHolds.of({ start });
});

export const layer = Layer.effect(WorkspaceTurnHolds, make(IDENTITY_FILE));
