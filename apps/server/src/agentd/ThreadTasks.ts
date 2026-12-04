import {
  AgentdCommandError,
  type AgentdError,
  CommandId,
  MessageId,
  ThreadId,
  type AgentdLinkThreadTaskInput,
  type AgentdPullTaskBranchInput,
  type AgentdPullTaskBranchResult,
  type AgentdTaskRow,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import { threadTaskEnded, threadTaskEndPrompt } from "@t3tools/shared/agentdThreadTask";
import { agentdHandoffFromToolItem } from "@t3tools/shared/toolOutput";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import * as AgentdPlugins from "./AgentdPlugins.ts";
import * as BeforeSendGate from "./beforeSendGate.ts";

// The tasks each thread offered (by its agent's handoff_offer or by Hand to a worker there), so the
// thread shows their cards and starts a turn with the result when one ends. Engine stays the
// authority on each task; this keeps only which thread asked and whether its end was reported.

const Link = Schema.Struct({
  threadId: Schema.String,
  id: Schema.String,
  source: Schema.Literals(["agent", "dialog"]),
  at: Schema.String,
  ended: Schema.optionalKey(Schema.Boolean),
});
type Link = typeof Link.Type;
const Store = Schema.fromJsonString(Schema.Struct({ links: Schema.Array(Link) }));
const decodeLinks = Schema.decodeUnknownEffect(Store);
const encodeLinks = Schema.encodeEffect(Store);

const MAX_LINKS = 500;
const KEEP_ENDED_MS = 14 * 24 * 60 * 60 * 1000;
const POLL_INTERVAL = Duration.seconds(15);
const MAX_UNLISTED_READS = 5;
const BRANCH = /^(?!-)[\w./-]{1,200}$/;
const CARD_TITLE = "Task handed to a worker";

export class ThreadTasks extends Context.Service<
  ThreadTasks,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Links the task an agent's handoff_offer names to its thread. */
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** One pass: reads Engine and starts a turn in each thread whose task ended. */
    readonly check: Effect.Effect<void>;
    readonly link: (input: AgentdLinkThreadTaskInput) => Effect.Effect<void>;
    readonly pullBranch: (
      input: AgentdPullTaskBranchInput,
    ) => Effect.Effect<AgentdPullTaskBranchResult, AgentdError>;
  }
>()("t3/agentd/ThreadTasks") {}

/** Links kept: the newest first up to the cap, ended ones only for two weeks. */
export function prunedLinks(links: ReadonlyArray<Link>, now: number): Link[] {
  return links
    .filter((link) => !link.ended || now - Date.parse(link.at) < KEEP_ENDED_MS)
    .slice(-MAX_LINKS);
}

const nulSeparated = (text: string) => text.split("\0").filter((path) => path !== "");

/** Whether a path the branch adds is, or is inside, or holds an ignored file or folder here. */
export function replacesIgnored(added: ReadonlyArray<string>, ignored: ReadonlyArray<string>) {
  const entries = ignored.map((entry) => entry.replace(/\/$/, ""));
  return added.some((path) =>
    entries.some(
      (entry) => path === entry || path.startsWith(`${entry}/`) || entry.startsWith(`${path}/`),
    ),
  );
}

const commandError = (message: string) => new AgentdCommandError({ message, notSetUp: false });

const make = Effect.gen(function* () {
  const bridge = yield* AgentdBridge;
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const runner = yield* ProcessRunner.ProcessRunner;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const beforeSendContext = Option.match(
    yield* Effect.serviceOption(AgentdPlugins.AgentdPluginsService),
    {
      onNone: () => Context.empty(),
      onSome: (plugins) => Context.make(AgentdPlugins.AgentdPluginsService, plugins),
    },
  );
  const beforeSendReads = BeforeSendGate.gateReads(engine, () => Effect.succeed(false));

  const storePath = pathService.join(config.stateDir, "agentd-thread-tasks.json");
  let links: Link[] = yield* fs.readFileString(storePath).pipe(
    Effect.flatMap(decodeLinks),
    Effect.map((stored) => [...stored.links]),
    Effect.orElseSucceed(() => []),
  );
  const lock = yield* Semaphore.make(1);
  const save = fs.makeDirectory(config.stateDir, { recursive: true }).pipe(
    Effect.andThen(Effect.suspend(() => encodeLinks({ links }))),
    Effect.flatMap((text) => fs.writeFileString(storePath, text)),
    Effect.catchCause((cause) => Effect.logWarning("thread task links not saved", { cause })),
  );
  const hasOpen = () => links.some((link) => !link.ended);

  const record = (input: AgentdLinkThreadTaskInput, source: Link["source"]) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        if (links.some((link) => link.id === input.id && link.threadId === input.threadId))
          return false;
        const now = yield* DateTime.now;
        links = prunedLinks(
          [...links, { ...input, source, at: DateTime.formatIso(now) }],
          DateTime.toEpochMillis(now),
        );
        yield* save;
        return true;
      }),
    );

  const latestRun = (threadId: ThreadId) =>
    projections.getThreadRecords(threadId, ["runs"]).pipe(
      Effect.map(({ thread, runs }) => ({
        thread,
        run: runs.reduce<(typeof runs)[number] | undefined>(
          (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
          undefined,
        ),
      })),
    );

  // Hand to a worker in a thread has no tool call there: a notice on the thread's latest run is
  // its card. A thread with no run yet shows the task in Background tasks only.
  const link: ThreadTasks["Service"]["link"] = Effect.fn("ThreadTasks.link")(
    function* (input) {
      const threadId = ThreadId.make(input.threadId);
      // Only a thread that exists here hears about a task.
      const { thread, run } = yield* latestRun(threadId);
      if (thread.deletedAt !== null || !(yield* record(input, "dialog"))) return;
      if (run === undefined) return;
      yield* engine.noteRunSystemNotice({
        threadId,
        runId: run.id,
        signal: `agentd-task:${input.id}`,
        title: CARD_TITLE,
        message: `LibraOS Engine task ${input.id}`,
        agentdHandoff: input.id,
      });
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) => Effect.logWarning("thread task link failed", { cause })),
      ),
  );

  const linkOffered = Effect.fn("ThreadTasks.linkOffered")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    if (event.type !== "turn-item.updated") return;
    const item = event.payload;
    if (item.type !== "dynamic_tool" || item.status !== "completed") return;
    const offer = agentdHandoffFromToolItem(item);
    if (offer !== undefined) yield* record({ threadId: event.threadId, id: offer.id }, "agent");
  });

  const continueThread = Effect.fn("ThreadTasks.continueThread")(function* (
    entry: Link,
    row: AgentdTaskRow,
  ) {
    const threadId = ThreadId.make(entry.threadId);
    const { thread, run } = yield* latestRun(threadId);
    if (
      thread.archivedAt !== null ||
      thread.deletedAt !== null ||
      thread.lineage.relationshipToParent === "subagent"
    )
      return;
    const task = yield* bridge.task({ id: entry.id }).pipe(Effect.option);
    const details = Option.getOrNull(task);
    const text = threadTaskEndPrompt({
      id: entry.id,
      state: details?.state ?? row.state,
      runsOn: details?.runsOn ?? row.runsOn,
      verdict: details?.verdict?.verdict ?? null,
      check: details?.verdict?.check ?? null,
      branch: details?.branch ?? row.branch,
      costUsd: details?.cloud?.totalUsd ?? details?.costUsd ?? row.cloudUsd ?? null,
    });
    const command = {
      type: "message.dispatch",
      commandId: CommandId.make(`command:agentd-task-end:${entry.id}:${entry.threadId}`),
      threadId,
      messageId: MessageId.make(`message:agentd-task-end:${entry.id}:${entry.threadId}`),
      text,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary: `Task ${entry.id} ended`,
        detail: text,
      },
      attachments: [],
      ...(run === undefined ? {} : { modelSelection: run.modelSelection }),
      // After the thread's current turn, if one runs; at once when it is idle.
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    } as const;
    const gate = yield* BeforeSendGate.checkDispatch(command, beforeSendReads).pipe(
      Effect.provide(beforeSendContext),
      Effect.result,
    );
    if (gate._tag === "Failure") {
      yield* Effect.logWarning("thread task continuation held by a before-send hook", {
        threadId,
        reason: gate.failure.message,
      });
      return;
    }
    yield* engine.dispatch(command);
  });

  const markEnded = (ended: ReadonlyArray<Link>) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        const keys = new Set(ended.map((entry) => `${entry.threadId}\n${entry.id}`));
        links = links.map((entry) =>
          keys.has(`${entry.threadId}\n${entry.id}`) ? { ...entry, ended: true } : entry,
        );
        return save;
      }),
    );

  // A task Engine no longer lists is read on its own, a few per pass.
  const unlisted = Effect.fn("ThreadTasks.unlisted")(function* (ids: ReadonlyArray<string>) {
    const read = yield* Effect.forEach(
      ids.slice(0, MAX_UNLISTED_READS),
      (id) =>
        bridge.task({ id }).pipe(
          Effect.map((task): AgentdTaskRow => ({
            id,
            title: task.title,
            state: task.state,
            workerState: task.workerState,
            workerRunning: false,
            workerTool: task.workerTool,
            workerName: null,
            workerCwd: null,
            runsOn: task.runsOn,
            project: task.project,
            issue: null,
            started: task.started,
            branch: task.branch,
            updated: task.updated,
            cloudState: task.cloud?.state ?? null,
            a2aState: null,
            cloudUsd: task.cloud?.totalUsd ?? null,
          })),
          Effect.option,
        ),
      { concurrency: 2 },
    );
    return read.flatMap((row) => Option.toArray(row));
  });

  const settle = Effect.fn("ThreadTasks.settle")(function* (listed: ReadonlyArray<AgentdTaskRow>) {
    const open = links.filter((entry) => !entry.ended);
    const listedIds = new Set(listed.map((row) => row.id));
    const missing = [...new Set(open.map((entry) => entry.id))].filter((id) => !listedIds.has(id));
    const rows = [...listed, ...(missing.length === 0 ? [] : yield* unlisted(missing))];
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ended = open.flatMap((entry) => {
      const row = byId.get(entry.id);
      return row !== undefined && threadTaskEnded(row) ? [{ entry, row }] : [];
    });
    if (ended.length === 0) return;
    // Marked first: a failed turn start is not retried into a second report.
    yield* markEnded(ended.map(({ entry }) => entry));
    yield* Effect.forEach(
      ended,
      ({ entry, row }) =>
        continueThread(entry, row).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("thread task continuation failed", { id: entry.id, cause }),
          ),
        ),
      { discard: true },
    );
  });

  // Engine's list is read only while a thread waits on a task, and also with no client open: the
  // thread is to go on by itself. Engine's watchdog keeps cloud jobs' states current.
  const check: ThreadTasks["Service"]["check"] = Effect.gen(function* () {
    if (!hasOpen()) return;
    const listed = yield* bridge.subscribeTasks.pipe(Stream.take(1), Stream.runHead);
    yield* settle(Option.getOrElse(listed, () => []));
  }).pipe(
    Effect.catchCause((cause) => Effect.logDebug("thread task check failed", { cause })),
    Effect.withSpan("ThreadTasks.check"),
  );

  const watch: Effect.Effect<never> = Effect.sleep(POLL_INTERVAL).pipe(
    Effect.andThen(check),
    Effect.forever,
  );

  const start: ThreadTasks["Service"]["start"] = Effect.fn("ThreadTasks.start")(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, handle).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("thread task event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(watch);
  });

  const git = (cwd: string, args: ReadonlyArray<string>, timeout = Duration.seconds(30)) =>
    runner.run({ command: "git", args, cwd, timeout }).pipe(
      Effect.map((output) => ({ ok: output.code === 0, stdout: output.stdout })),
      Effect.orElseSucceed(() => ({ ok: false, stdout: "" })),
    );

  const pullBranch: ThreadTasks["Service"]["pullBranch"] = Effect.fn("ThreadTasks.pullBranch")(
    function* (input) {
      const task = yield* bridge.task({ id: input.id });
      const branch = task.branch;
      if (branch === null || !BRANCH.test(branch)) return { outcome: "no-branch", branch: null };
      // A Code project can open a subfolder; ls-files lists only below its cwd, the merge covers all.
      const top = yield* git(input.cwd, ["rev-parse", "--show-toplevel"]);
      const cwd = top.stdout.replace(/\r?\n$/, "");
      if (!top.ok || cwd === "") return yield* commandError("This folder is not a Git checkout.");
      const status = yield* git(cwd, ["status", "--porcelain"]);
      if (!status.ok) return yield* commandError("This folder is not a Git checkout.");
      const dirty = status.stdout.trim() !== "";
      if (dirty && !input.overUncommitted) return { outcome: "uncommitted", branch };
      // A cloud task's branch is on GitHub; a local one is a branch of this repository already.
      const local =
        task.runsOn !== "cloud" &&
        (yield* git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).ok;
      if (!local) {
        const fetched = yield* git(cwd, ["fetch", "origin", branch], Duration.minutes(2));
        if (!fetched.ok)
          return yield* commandError(`The branch ${branch} could not be fetched from origin.`);
      }
      const ref = local ? `refs/heads/${branch}` : "FETCH_HEAD";
      if ((yield* git(cwd, ["merge-base", "--is-ancestor", ref, "HEAD"])).ok)
        return { outcome: "current", branch };
      // status --porcelain lists no ignored files, and a merge replaces one the branch starts
      // tracking (a local config); Git 2.34's merge-ort does so even with --no-overwrite-ignore.
      const added = yield* git(cwd, [
        "diff",
        "--name-only",
        "--no-renames",
        "--diff-filter=A",
        "-z",
        "HEAD",
        ref,
      ]);
      const ignored = yield* git(cwd, [
        "ls-files",
        "-z",
        "--others",
        "--ignored",
        "--exclude-standard",
        "--directory",
      ]);
      if (
        !added.ok ||
        !ignored.ok ||
        replacesIgnored(nulSeparated(added.stdout), nulSeparated(ignored.stdout))
      )
        return { outcome: "conflict", branch };
      if ((yield* git(cwd, ["merge", "--ff-only", "--no-overwrite-ignore", ref])).ok)
        return { outcome: "merged", branch };
      // Over uncommitted work only a fast-forward: undoing a merge could not give those changes back.
      if (dirty) return { outcome: "conflict", branch };
      const merge = ["merge", "--no-edit", "--no-overwrite-ignore", ref];
      if ((yield* git(cwd, merge, Duration.minutes(1))).ok) return { outcome: "merged", branch };
      yield* git(cwd, ["merge", "--abort"]);
      return { outcome: "conflict", branch };
    },
  );

  const handle: ThreadTasks["Service"]["handle"] = (event) =>
    linkOffered(event).pipe(
      Effect.catchCause((cause) => Effect.logWarning("thread task link failed", { cause })),
    );

  return { start, handle, check, link, pullBranch } satisfies ThreadTasks["Service"];
});

export const layer = Layer.effect(ThreadTasks, make);
