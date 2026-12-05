import {
  AgentdCommandError,
  type AgentdError,
  CommandId,
  MessageId,
  type RunId,
  ThreadId,
  type AgentdHandoffListJsonRow,
  type AgentdLinkThreadTaskInput,
  type AgentdPullTaskBranchInput,
  type AgentdPullTaskBranchResult,
  type AgentdTaskRow,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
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
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { forkParked } from "../serverActivation.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import * as AgentdPlugins from "./AgentdPlugins.ts";
import * as BeforeSendGate from "./beforeSendGate.ts";
import { ThreadTaskWakes } from "./threadTaskWakes.ts";
import { failedPaths, patchChanges, workStart } from "./uploadedResult.ts";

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
// A patch `git apply` takes back whatever the person's diff configuration says.
const PATCH = [
  "--binary",
  "--full-index",
  "--no-renames",
  "--no-color",
  "--no-ext-diff",
  "--no-textconv",
  "--no-relative",
  "--submodule=short",
  "--src-prefix=a/",
  "--dst-prefix=b/",
];
type PatchChange = ReturnType<typeof patchChanges>[number];
type Here = "none" | "blocked" | "emptyFolder" | "other" | { readonly blob: string };
const CARD_TITLE = "Task handed to a worker";
const ROW_TITLE_MAX = 80;
// Engine's tool for each provider whose chat reaches Engine through its MCP.
const ENGINE_TOOLS: Readonly<Record<string, string>> = {
  claudeAgent: "claude",
  codex: "codex",
  opencode: "opencode",
  pi: "pi",
};
const ENDED_RUN = new Set(["completed", "interrupted", "failed", "cancelled"]);
// Engine stamps whole seconds.
const TURN_SLACK_MS = 2_000;
const MAX_SEEN_RUNS = 200;
const KEEP_SEEN_RUN_MS = 60 * 60 * 1000;
// Engine pushes its note of an end within seconds; a wake this long after the thread's turn is not it.
const ABSORB_WAKE_MS = 5 * 60 * 1000;
const ABSORB_READ_TIMEOUT = Duration.seconds(10);

interface SeenRun {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly start: number;
  readonly end: number | null;
}

const epochMillis = (value: string | null | undefined) => {
  const millis = value == null ? Number.NaN : Date.parse(value);
  return Number.isNaN(millis) ? null : millis;
};

// Engine names a session after its tool (`codex-…`), and lists the tool it joined with.
const offeredByTool = (row: AgentdHandoffListJsonRow, tool: string) =>
  (row.origin?.tool ?? row.from?.split("-")[0]) === tool;

export class ThreadTasks extends Context.Service<
  ThreadTasks,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Links a thread's offered tasks: by the offer's tool call, else at the turn's end by Engine's record. */
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** One pass: reads Engine and starts a turn in each thread whose task ended. */
    readonly check: Effect.Effect<void>;
    readonly link: (input: AgentdLinkThreadTaskInput) => Effect.Effect<void>;
    readonly pullBranch: (
      input: AgentdPullTaskBranchInput,
    ) => Effect.Effect<AgentdPullTaskBranchResult, AgentdError>;
  }
>()("t3/agentd/ThreadTasks") {}

/** The continuation row: the task's title, its first line clipped, else its id. */
export function endedSummary(title: string | null | undefined, id: string): string {
  const line = title?.trim().split(/\r?\n/, 1)[0]?.trim() ?? "";
  if (line === "") return `Task ${id} ended`;
  const name = line.length > ROW_TITLE_MAX ? `${line.slice(0, ROW_TITLE_MAX - 1)}…` : line;
  return `Task “${name}” ended`;
}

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
  const projects = yield* ProjectStore.ProjectStoreV2;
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

  const noteCard = (threadId: ThreadId, runId: RunId, id: string) =>
    engine.noteRunSystemNotice({
      threadId,
      runId,
      signal: `agentd-task:${id}`,
      title: CARD_TITLE,
      message: `LibraOS Engine task ${id}`,
      agentdHandoff: id,
    });

  // Hand to a worker in a thread has no tool call there: a notice on the thread's latest run is
  // its card. A thread with no run yet shows the task in Background tasks only.
  const link: ThreadTasks["Service"]["link"] = Effect.fn("ThreadTasks.link")(
    function* (input) {
      const threadId = ThreadId.make(input.threadId);
      // Only a thread that exists here hears about a task.
      const { thread, run } = yield* latestRun(threadId);
      if (thread.deletedAt !== null || !(yield* record(input, "dialog"))) return;
      if (run === undefined) return;
      yield* noteCard(threadId, run.id, input.id);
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

  // A turn's offer need not be a tool call Next can read (Codex Code Mode runs it inside a
  // script), so at a turn's end Engine's own record is read: a handoff it made in that time, from
  // the thread's folder, by a chat session of the thread's provider, that no thread has yet.
  const seenRuns = new Map<RunId, SeenRun>();

  const noteRun = (run: OrchestrationV2Run, now: number): SeenRun | undefined => {
    if (run.startedAt === null) return undefined;
    const before = seenRuns.get(run.id);
    const ended = ENDED_RUN.has(run.status);
    const seen: SeenRun = {
      threadId: run.threadId,
      runId: run.id,
      start: DateTime.toEpochMillis(run.startedAt),
      end: ended
        ? run.completedAt === null
          ? now
          : DateTime.toEpochMillis(run.completedAt)
        : null,
    };
    seenRuns.set(run.id, seen);
    for (const [id, entry] of seenRuns) {
      if (
        seenRuns.size <= MAX_SEEN_RUNS &&
        (entry.end === null || now - entry.end < KEEP_SEEN_RUN_MS)
      )
        continue;
      if (id !== run.id) seenRuns.delete(id);
    }
    return ended && (before === undefined || before.end === null) ? seen : undefined;
  };

  const turnPlace = Effect.fn("ThreadTasks.turnPlace")(function* (seen: SeenRun) {
    const { thread, runs, providerThreads } = yield* projections.getThreadRecords(seen.threadId, [
      "runs",
      "providerThreads",
    ]);
    const run = runs.find((entry) => entry.id === seen.runId);
    const driver = providerThreads.find((entry) => entry.id === run?.providerThreadId)?.driver;
    const root =
      thread.worktreePath ??
      Option.getOrUndefined(yield* projects.get(thread.projectId))?.workspaceRoot;
    if (thread.deletedAt !== null || root === undefined) return undefined;
    return {
      dir: root,
      tool: driver === undefined ? undefined : ENGINE_TOOLS[driver],
      // Works for its parent, which reports its tasks; it takes no turn when one ends.
      subagent: thread.lineage.relationshipToParent === "subagent",
    };
  });

  // macOS folders are case-insensitive, and a path can pass through a link: the same folder is
  // the same device and inode.
  const sameDirectory = (left: string, right: string) =>
    pathService.resolve(left) === pathService.resolve(right)
      ? Effect.succeed(true)
      : Effect.all([fs.stat(left), fs.stat(right)]).pipe(
          Effect.map(
            ([a, b]) =>
              a.type === "Directory" &&
              a.dev === b.dev &&
              Option.isSome(a.ino) &&
              Option.isSome(b.ino) &&
              a.ino.value === b.ino.value,
          ),
          Effect.orElseSucceed(() => false),
        );

  const linkCreated = Effect.fn("ThreadTasks.linkCreated")(function* (seen: SeenRun) {
    const place = yield* turnPlace(seen);
    if (place?.tool === undefined || place.subagent || seen.end === null) return;
    const { dir, tool } = place;
    const from = seen.start - TURN_SLACK_MS;
    const to = seen.end + TURN_SLACK_MS;
    const linked = new Set(links.map((entry) => entry.id));
    const rows = (yield* bridge.recentHandoffs).filter(
      (row) =>
        !linked.has(row.id) && offeredByTool(row, tool) && (epochMillis(row.updated) ?? to) >= from,
    );
    const here = yield* Effect.filter(rows, (row) => {
      const origin = row.origin?.dir ?? row.worker_cwd;
      return origin == null ? Effect.succeed(false) : sameDirectory(origin, dir);
    });
    if (here.length === 0) return;
    // With two threads at work in one folder, Engine's record cannot tell whose offer it was.
    for (const other of seenRuns.values()) {
      if (other.threadId === seen.threadId || other.start > to || (other.end ?? to) < from)
        continue;
      const otherPlace = yield* turnPlace(other).pipe(Effect.orElseSucceed(() => undefined));
      if (otherPlace === undefined || otherPlace.subagent) continue;
      if (yield* sameDirectory(otherPlace.dir, dir)) return;
    }
    for (const row of here) {
      const task = Option.getOrNull(yield* bridge.task({ id: row.id }).pipe(Effect.option));
      const created = epochMillis(task?.created);
      if (created === null || created < from || created > to) continue;
      if (yield* record({ threadId: seen.threadId, id: row.id }, "agent"))
        yield* noteCard(seen.threadId, seen.runId, row.id);
    }
  });

  const linkTurnOffers = Effect.fn("ThreadTasks.linkTurnOffers")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    if (event.type !== "run.created" && event.type !== "run.updated") return;
    const ended = noteRun(event.payload, DateTime.toEpochMillis(yield* DateTime.now));
    if (ended !== undefined) yield* linkCreated(ended);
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
        summary: endedSummary(details?.title || row.title, entry.id),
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

  // When each thread last had a task end reported, for the provider wake Engine's note starts.
  const endedAt = new Map<string, number>();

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
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const { entry } of ended) endedAt.set(entry.threadId, now);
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
  // One pass at a time: the poll and a wake's read never report one end twice.
  const checking = yield* Semaphore.make(1);
  const check: ThreadTasks["Service"]["check"] = Effect.gen(function* () {
    if (!hasOpen()) return;
    const listed = yield* bridge.subscribeTasks.pipe(Stream.take(1), Stream.runHead);
    yield* settle(Option.getOrElse(listed, () => []));
  }).pipe(
    checking.withPermits(1),
    Effect.catchCause((cause) => Effect.logDebug("thread task check failed", { cause })),
    Effect.withSpan("ThreadTasks.check"),
  );

  const endedLately = (threadId: ThreadId) =>
    DateTime.now.pipe(
      Effect.map(
        (now) =>
          DateTime.toEpochMillis(now) - (endedAt.get(threadId) ?? -Infinity) < ABSORB_WAKE_MS,
      ),
    );

  // A wake with no background work of its own, in a thread whose task just ended, is Engine's note
  // of that end: the thread's turn with the result is the one it gets. The note can come before
  // the poll reads the end, so a thread still waiting on a task reads Engine now.
  const absorbsWake = Effect.fn("ThreadTasks.absorbsWake")(
    function* (threadId: ThreadId) {
      if (yield* endedLately(threadId)) return true;
      if (!links.some((link) => link.threadId === threadId && !link.ended)) return false;
      yield* check;
      return yield* endedLately(threadId);
    },
    Effect.timeoutOrElse({ duration: ABSORB_READ_TIMEOUT, orElse: () => Effect.succeed(false) }),
  );
  const wakes = yield* Effect.serviceOption(ThreadTaskWakes);
  if (Option.isSome(wakes)) yield* wakes.value.answer(absorbsWake);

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

  const git = (
    cwd: string,
    args: ReadonlyArray<string>,
    options: {
      readonly timeout?: Duration.Duration;
      readonly env?: NodeJS.ProcessEnv;
      readonly stdin?: string;
    } = {},
  ) =>
    runner
      .run({
        command: "git",
        args,
        cwd,
        timeout: options.timeout ?? Duration.seconds(30),
        ...(options.env === undefined ? {} : { env: options.env }),
        ...(options.stdin === undefined ? {} : { stdin: options.stdin }),
      })
      .pipe(
        Effect.map((output) => ({
          ok: output.code === 0,
          code: output.code,
          stdout: output.stdout,
          stderr: output.stderr,
        })),
        Effect.orElseSucceed(() => ({ ok: false, code: null, stdout: "", stderr: "" })),
      );

  // status --porcelain lists no ignored files, and a merge or checkout replaces one the branch
  // starts tracking (a local config); Git 2.34's merge-ort does so even with --no-overwrite-ignore.
  const replacesIgnoredHere = Effect.fn("ThreadTasks.replacesIgnoredHere")(function* (
    cwd: string,
    ref: string,
  ) {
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
    return (
      !added.ok ||
      !ignored.ok ||
      replacesIgnored(nulSeparated(added.stdout), nulSeparated(ignored.stdout))
    );
  });

  const pathType = (cwd: string, path: string) =>
    fs.lstat(pathService.join(cwd, path)).pipe(
      Effect.map((info) => info.type),
      Effect.orElseSucceed(() => null),
    );

  // `git apply` checks only that a file it adds isn't here already, and removes files before it
  // writes any: a folder with untracked or ignored files where the job adds a file, or such a file
  // where it adds a folder, would fail it halfway with the person's edited files removed.
  const blockedPaths = Effect.fn("ThreadTasks.blockedPaths")(function* (
    cwd: string,
    added: ReadonlyArray<string>,
    deleted: ReadonlySet<string>,
  ) {
    const blocked = new Set<string>();
    const seen = new Set<string>();
    for (const path of added) {
      const parts = path.split("/");
      for (let depth = 1; depth <= parts.length; depth++) {
        const at = parts.slice(0, depth).join("/");
        const last = depth === parts.length;
        if (seen.has(at)) continue;
        seen.add(at);
        const type = yield* pathType(cwd, at);
        if (type === null) break;
        if (type !== "Directory") {
          if (last || !deleted.has(at)) blocked.add(at);
          break;
        }
        if (!last) continue;
        const inside = yield* git(cwd, [
          "ls-files",
          "--others",
          "--directory",
          "-z",
          "--",
          `:(literal)${at}/`,
        ]);
        if (!inside.ok || inside.stdout !== "") blocked.add(at);
      }
    }
    return [...blocked];
  });

  // What each path holds now, read without following a link on the way to it: `blocked` when a
  // link or a file is on the way, where `git apply` writes nothing; a file as the blob id Git gives
  // it, and with keep, its contents stored in Git to be put back.
  const pathsHere = Effect.fn("ThreadTasks.pathsHere")(function* (
    cwd: string,
    paths: ReadonlyArray<string>,
    keep = false,
  ) {
    const here = new Map<string, Here>();
    const files: string[] = [];
    for (const path of paths) {
      const parts = path.split("/");
      let way: Here | undefined;
      for (let depth = 1; depth < parts.length && way === undefined; depth++) {
        const type = yield* pathType(cwd, parts.slice(0, depth).join("/"));
        if (type === null) way = "none";
        else if (type !== "Directory") way = "blocked";
      }
      const type = way === undefined ? yield* pathType(cwd, path) : null;
      if (type === "File" && !path.includes("\n")) files.push(path);
      else if (type === "Directory") {
        const folder = yield* fs.readDirectory(pathService.join(cwd, path)).pipe(
          Effect.map((entries): Here => (entries.length === 0 ? "emptyFolder" : "other")),
          Effect.orElseSucceed((): Here => "other"),
        );
        here.set(path, folder);
      } else here.set(path, way ?? (type === null ? "none" : "other"));
    }
    if (files.length === 0) return here;
    const hashed = yield* git(cwd, ["hash-object", ...(keep ? ["-w"] : []), "--stdin-paths"], {
      stdin: `${files.join("\n")}\n`,
      timeout: Duration.minutes(1),
    });
    const blobs = hashed.ok ? hashed.stdout.split("\n") : [];
    files.forEach((path, index) => {
      const blob = blobs[index]?.trim() ?? "";
      here.set(path, blob === "" ? "other" : { blob });
    });
    return here;
  });

  // `git apply` removes every file it changes before it writes any, and can stop partway (a file
  // another program holds, a full disk). What it wrote goes back to what was kept just before, and
  // only that: a file holding neither that nor the task's version is someone's edit since, and
  // stays. Returns the paths left as they are.
  const undoApply = Effect.fn("ThreadTasks.undoApply")(function* (
    cwd: string,
    hereTree: string,
    changes: ReadonlyArray<PatchChange>,
    kept: ReadonlyMap<string, Here>,
    env: NodeJS.ProcessEnv,
  ) {
    const left: string[] = [];
    const files = changes.filter((change) => !change.submodule);
    const added = files.filter((change) => change.before === null);
    const addedHere = yield* pathsHere(
      cwd,
      added.map((change) => change.path),
    );
    for (const change of added) {
      const here = addedHere.get(change.path);
      if (here === "none" || here === "blocked") continue;
      if (typeof here === "object" && here.blob === change.after) {
        const removed = yield* fs.remove(pathService.join(cwd, change.path)).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        if (removed) continue;
      }
      left.push(change.path);
    }
    const existing = files.filter((change) => change.before !== null);
    const existingHere = yield* pathsHere(
      cwd,
      existing.map((change) => change.path),
    );
    const putBack: string[] = [];
    // Files edited since the snapshot go back as they were just before the write.
    const edited: string[] = [];
    for (const change of existing) {
      const here = existingHere.get(change.path);
      const blob = typeof here === "object" ? here.blob : undefined;
      const keptHere = kept.get(change.path);
      const before = typeof keptHere === "object" ? keptHere.blob : change.before;
      if (blob === before && blob !== change.after) continue;
      // An empty folder where the file was held the job's files, removed above.
      if (here === "none" || here === "emptyFolder" || blob === change.after) {
        putBack.push(change.path);
        if (before !== change.before) edited.push(`${change.mode} ${before}\t${change.path}`);
      } else left.push(change.path);
    }
    if (putBack.length === 0) return left;
    if (
      !(yield* git(cwd, ["read-tree", hereTree], { env })).ok ||
      (edited.length > 0 &&
        !(yield* git(cwd, ["update-index", "-z", "--index-info"], {
          env,
          stdin: `${edited.join("\0")}\0`,
        })).ok)
    )
      return [...left, ...putBack];
    const written = yield* git(cwd, ["checkout-index", "-f", "-z", "--stdin"], {
      env,
      stdin: putBack.join("\0"),
      timeout: Duration.minutes(1),
    });
    return written.ok ? left : [...left, ...putBack];
  });

  // An uploaded job's own commits go onto the working tree as uncommitted changes: a 3-way apply
  // into a scratch index holding the working tree, then onto the files only when all of it applied.
  // HEAD, the branch and the index stay; `git apply` changes no file unless every one applies, and
  // a write that fails partway is undone.
  const applyUploaded = Effect.fn("ThreadTasks.applyUploaded")(function* (
    cwd: string,
    branch: string,
    recorded: string | undefined,
  ) {
    const ref = `refs/heads/${branch}`;
    if ((yield* git(cwd, ["merge-base", "--is-ancestor", ref, "HEAD"])).ok)
      return { outcome: "current", branch } as const;
    const start = yield* workStart((args) => git(cwd, args), ref, recorded);
    if (start === null) return { outcome: "conflict", branch } as const;
    // The working tree's tracked files as a commit, without touching it; nothing when it is clean.
    const snapshot = yield* git(cwd, ["stash", "create"]);
    if (!snapshot.ok)
      return yield* commandError(
        "This checkout's changes could not be read. Finish or abort a merge in progress first.",
      );
    const here = yield* git(cwd, [
      "rev-parse",
      "--verify",
      `${snapshot.stdout.trim() || "HEAD"}^{tree}`,
    ]);
    const hereTree = here.stdout.trim();
    if (!here.ok || hereTree === "") return yield* commandError("This checkout has no commit yet.");
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const dir = yield* fs
          .makeTempDirectoryScoped({ prefix: "agentd-apply-" })
          .pipe(
            Effect.mapError(() => commandError("No temporary folder to apply the changes in.")),
          );
        const scratch = { GIT_INDEX_FILE: pathService.join(dir, "index"), LC_ALL: "C" };
        const jobPatch = pathService.join(dir, "job.patch");
        const filesPatch = pathService.join(dir, "files.patch");
        const conflict = (conflicts: ReadonlyArray<string>) =>
          ({ outcome: "conflict", branch, conflicts }) as const;
        if (!(yield* git(cwd, ["diff", ...PATCH, `--output=${jobPatch}`, start.commit, ref])).ok)
          return conflict([]);
        const size = yield* fs.stat(jobPatch).pipe(
          Effect.map((info) => Number(info.size)),
          Effect.orElseSucceed(() => 0),
        );
        // Applied before: the job's new files are untracked here, so only undoing it tells.
        if (
          size === 0 ||
          (yield* git(cwd, ["apply", "-R", "--check", "--whitespace=nowarn", jobPatch])).ok
        )
          return { outcome: "current", branch } as const;
        if (!(yield* git(cwd, ["read-tree", hereTree], { env: scratch })).ok) return conflict([]);
        const intoScratch = (args: ReadonlyArray<string>) =>
          git(cwd, ["apply", "--cached", "--whitespace=nowarn", ...args, jobPatch], {
            env: scratch,
            timeout: Duration.minutes(1),
          });
        let merged = yield* intoScratch(["--3way"]);
        // An older Git has no 3-way apply into an index alone; a plain one is all or nothing too.
        if (!merged.ok && /cannot be used together|incompatible/.test(merged.stderr))
          merged = yield* intoScratch([]);
        if (!merged.ok) {
          const conflicted = yield* git(cwd, ["ls-files", "-u", "-z"], { env: scratch });
          const created = yield* git(cwd, [
            "diff",
            "--name-only",
            "--no-renames",
            "--diff-filter=A",
            "-z",
            start.commit,
            ref,
          ]);
          const stages = nulSeparated(conflicted.stdout).map((entry) =>
            entry.slice(entry.indexOf("\t") + 1),
          );
          return conflict([
            ...new Set([
              ...stages.filter((path) => path !== ""),
              ...failedPaths(merged.stderr, nulSeparated(created.stdout)),
            ]),
          ]);
        }
        const result = yield* git(cwd, ["write-tree"], { env: scratch });
        const resultTree = result.stdout.trim();
        if (!result.ok || resultTree === "") return conflict([]);
        if (resultTree === hereTree) return { outcome: "current", branch } as const;
        const changed = yield* git(cwd, [
          "diff",
          "--raw",
          "--no-abbrev",
          "--no-renames",
          "-z",
          hereTree,
          resultTree,
        ]);
        if (
          !changed.ok ||
          !(yield* git(cwd, ["diff", ...PATCH, `--output=${filesPatch}`, hereTree, resultTree])).ok
        )
          return conflict([]);
        const changes = patchChanges(changed.stdout);
        // A file the job adds that is here already, untracked or ignored, is refused, not replaced.
        const blocked = yield* blockedPaths(
          cwd,
          changes.filter((change) => change.before === null).map((change) => change.path),
          new Set(changes.filter((change) => change.after === null).map((change) => change.path)),
        );
        if (blocked.length > 0) return conflict(blocked);
        const ontoFiles = (args: ReadonlyArray<string>) =>
          git(cwd, ["apply", "--whitespace=nowarn", ...args, filesPatch], {
            env: { LC_ALL: "C" },
            timeout: Duration.minutes(1),
          });
        // A file edited since the snapshot fails the check, and nothing is written.
        const checked = yield* ontoFiles(["--check"]);
        if (!checked.ok) return conflict(failedPaths(checked.stderr, []));
        const kept = yield* pathsHere(
          cwd,
          changes
            .filter((change) => change.before !== null && !change.submodule)
            .map((change) => change.path),
          true,
        );
        const applied = yield* ontoFiles([]);
        if (applied.ok) return { outcome: "applied", branch } as const;
        const left = yield* undoApply(cwd, hereTree, changes, kept, scratch);
        if (left.length > 0)
          return yield* commandError(
            `Applying the task's changes failed partway. These files were left as they are now: ${left.join(", ")}. Check this checkout's changes before going on.`,
          );
        return conflict(failedPaths(applied.stderr, []));
      }),
    );
  });

  const checkoutBranch = Effect.fn("ThreadTasks.checkoutBranch")(function* (
    cwd: string,
    branch: string,
    dirty: boolean,
  ) {
    const ref = `refs/heads/${branch}`;
    const current = yield* git(cwd, ["symbolic-ref", "--quiet", "HEAD"]);
    if (current.ok && current.stdout.trim() === ref) return { outcome: "current", branch } as const;
    if (dirty) return { outcome: "uncommitted", branch } as const;
    if (yield* replacesIgnoredHere(cwd, ref)) return { outcome: "conflict", branch } as const;
    const switched = yield* git(cwd, ["checkout", "--no-overwrite-ignore", branch, "--"], {
      timeout: Duration.minutes(1),
    });
    if (!switched.ok) return yield* commandError(`The branch ${branch} could not be checked out.`);
    return { outcome: "checked-out", branch } as const;
  });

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
      const localRef = `refs/heads/${branch}`;
      const hasLocal = (yield* git(cwd, ["rev-parse", "--verify", "--quiet", localRef])).ok;
      if (input.checkout === true) {
        if (!hasLocal) return yield* commandError(`The branch ${branch} isn't in this checkout.`);
        return yield* checkoutBranch(cwd, branch, dirty);
      }
      // An uploaded job's branch is only in the checkout it went up from; an older Engine names no
      // result location, and its branch is then one origin doesn't have.
      const inCheckout =
        task.resultLocation === "checkout" ||
        (task.runsOn === "cloud" &&
          task.resultLocation === undefined &&
          hasLocal &&
          (yield* git(cwd, ["ls-remote", "--exit-code", "origin", localRef], {
            timeout: Duration.minutes(1),
            env: { GIT_TERMINAL_PROMPT: "0" },
          })).code === 2);
      if (inCheckout) {
        if (!hasLocal)
          return yield* commandError(
            `The branch ${branch} isn't in this checkout. LibraOS Engine brings an uploaded task's result into the checkout it was uploaded from.`,
          );
        return yield* applyUploaded(cwd, branch, task.uploadedCommit);
      }
      if (dirty && !input.overUncommitted) return { outcome: "uncommitted", branch };
      // A cloud task's branch is on GitHub; a local one is a branch of this repository already.
      const local = task.runsOn !== "cloud" && hasLocal;
      if (!local) {
        const fetched = yield* git(cwd, ["fetch", "origin", branch], {
          timeout: Duration.minutes(2),
        });
        if (!fetched.ok)
          return yield* commandError(`The branch ${branch} could not be fetched from origin.`);
      }
      const ref = local ? localRef : "FETCH_HEAD";
      if ((yield* git(cwd, ["merge-base", "--is-ancestor", ref, "HEAD"])).ok)
        return { outcome: "current", branch };
      if (yield* replacesIgnoredHere(cwd, ref)) return { outcome: "conflict", branch };
      if ((yield* git(cwd, ["merge", "--ff-only", "--no-overwrite-ignore", ref])).ok)
        return { outcome: "merged", branch };
      // Over uncommitted work only a fast-forward: undoing a merge could not give those changes back.
      if (dirty) return { outcome: "conflict", branch };
      const merge = ["merge", "--no-edit", "--no-overwrite-ignore", ref];
      if ((yield* git(cwd, merge, { timeout: Duration.minutes(1) })).ok)
        return { outcome: "merged", branch };
      yield* git(cwd, ["merge", "--abort"]);
      return { outcome: "conflict", branch };
    },
  );

  const handle: ThreadTasks["Service"]["handle"] = (event) =>
    linkOffered(event).pipe(
      Effect.catchCause((cause) => Effect.logWarning("thread task link failed", { cause })),
      // Engine is not set up everywhere; a failed read is no news then.
      Effect.andThen(
        linkTurnOffers(event).pipe(
          Effect.catchCause((cause) => Effect.logDebug("turn offers not read", { cause })),
        ),
      ),
    );

  return { start, handle, check, link, pullBranch } satisfies ThreadTasks["Service"];
});

export const layer = Layer.effect(ThreadTasks, make);
