import {
  AgentdCommandError,
  type AgentdError,
  type AgentdHandoffListJsonRow,
  type AgentdLinkThreadTaskInput,
  type AgentdPullTaskBranchInput,
  type AgentdPullTaskBranchResult,
  type AgentdTask,
  type AgentdTaskRow,
} from "@t3tools/contracts/agentd";
import { CommandId, MessageId, type RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import {
  isFailedCheck,
  isUntrustedProblem,
  threadPlanEndPrompt,
  type ThreadTaskEnd,
  threadTaskBudgetSpent,
  threadTaskEnded,
  threadTaskEndPrompt,
  threadTaskRefusedPrompt,
  threadTaskWait,
} from "@t3tools/shared/agentdThreadTask";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { agentdHandoffFromToolItem } from "@t3tools/shared/toolOutput";
import { threadTaskWaits } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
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
import { makeThreadPlans, type PlanInThread, type ThreadPlans } from "./threadPlans.ts";
import { ThreadTaskWakes } from "./threadTaskWakes.ts";
import {
  answeredMessage,
  clipped,
  foundMessage,
  type OfferAttempt,
  offerAttempt,
  OUTCOME_TITLE,
  refusedMessage,
  unknownMessage,
  unresolvedMessage,
} from "./offerOutcome.ts";
import { failedPaths, patchChanges, workStart } from "./uploadedResult.ts";
import { writeResult } from "./writeResult.ts";

// The tasks each thread offered (by its agent's handoff_offer or by Hand to a worker there), so the
// thread shows their cards and starts a turn with the result when one ends. Engine stays the
// authority on each task; this keeps only which thread asked and whether its end was reported.

const Link = Schema.Struct({
  threadId: Schema.String,
  id: Schema.String,
  source: Schema.Literals(["agent", "dialog"]),
  /** An offer's own answer named it. Without one, an agent's link is a guess by time and folder. */
  receipt: Schema.optionalKey(Schema.Boolean),
  at: Schema.String,
  ended: Schema.optionalKey(Schema.Boolean),
  /** Its worker was refused at start; gone once one starts. */
  refusal: Schema.optionalKey(
    Schema.Struct({
      /** Names the turn that tells it, shared by the tasks that turn is about. */
      key: Schema.String,
      at: Schema.String,
      untrusted: Schema.Boolean,
      /** When Engine recorded it: another time is another refusal. */
      since: Schema.optionalKey(Schema.String),
      /** That turn is stored in the thread, or nobody follows the thread. */
      told: Schema.Boolean,
    }),
  ),
  /** It waits for the person after its start: marks the thread, and starts no turn. */
  wait: Schema.optionalKey(
    Schema.Struct({
      reason: Schema.Literals(["worker", "budget", "approval", "person"]),
      at: Schema.String,
    }),
  ),
});
type Link = typeof Link.Type;
type Refusal = NonNullable<Link["refusal"]>;
type Wait = NonNullable<Link["wait"]>;
const Store = Schema.fromJsonString(Schema.Struct({ links: Schema.Array(Link) }));
const decodeLinks = Schema.decodeUnknownEffect(Store);
const encodeLinks = Schema.encodeEffect(Store);

const MAX_LINKS = 500;
const KEEP_ENDED_MS = 14 * 24 * 60 * 60 * 1000;
const POLL_INTERVAL = Duration.seconds(15);
const MAX_UNLISTED_READS = 5;
/** Reads of a task with no worker running, while Engine may still be recording why it stopped it. */
const MAX_STOP_READS = 8;
// Tasks that hold a thread waiting on the person are read sooner than the rest.
const MAX_UNLISTED_WAITING_READS = 20;
const UNKNOWN_TASK = /\b(?:unknown|no such|no) handoff\b|\bhandoff \S+ not found\b/i;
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
// Engine is read again for a hand-off whose answer was lost this long after its turn, then no more.
const LOST_OFFER_READS_MS = [1, 2, 4, 8, 16, 30].map((minutes) => minutes * 60 * 1000);
const MAX_NAMED_TASKS = 3;
// A refusal the thread could not be told yet (archived, held by a hook) is tried again ever later.
const RETELL_MS = { first: 15_000, last: 10 * 60 * 1000 };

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

/** The row of a task Engine's list left out, from its own record. */
const unlistedRow = (id: string, task: AgentdTask): AgentdTaskRow => ({
  id,
  title: task.title,
  state: task.state,
  workerState: task.workerState,
  workerRunning: task.workerRunning ?? false,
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
  a2aState: task.a2aState ?? null,
  cloudUsd: task.cloud?.totalUsd ?? null,
});

/** Offered to this machine with no worker: it may have been refused at start. */
const waitsHere = (row: AgentdTaskRow) =>
  row.state === "offered" && row.runsOn === "local" && !row.workerRunning;

/** A task's end not told yet, and what Engine answered of it, null when the read failed. */
interface TaskEnd {
  readonly entry: Link;
  readonly row: AgentdTaskRow;
  readonly details: AgentdTask | null;
}

/** Engine refused to start it here and does not try again by itself. */
const refusedAtStart = (task: AgentdTask) =>
  task.state === "offered" &&
  task.startProblem !== undefined &&
  task.startRetries !== true &&
  task.workedOn !== true &&
  !threadTaskBudgetSpent(task);

type WaitDetails = Pick<
  AgentdTask,
  "startProblem" | "startProblemCode" | "budgetState" | "takenOver" | "a2aState"
>;

/**
 * Engine's list does not say what stopped it: "auth-required" is a spent dollar cap or an approval,
 * and a worker stopped at its minutes reads as "working" with none running.
 */
const waitUnexplained = (row: AgentdTaskRow) =>
  row.a2aState === "auth-required" ||
  (row.state === "claimed" &&
    row.runsOn === "local" &&
    !row.workerRunning &&
    row.a2aState !== "input-required" &&
    // Engine clears the question of a worker it stops.
    row.workerState !== "waiting_answer");

const linkKey = (entry: Link) => `${entry.threadId}\n${entry.id}`;

/** This thread surely handed the task off, so the task's waits may mark it. */
const isBacked = (link: Pick<Link, "source" | "receipt">) =>
  link.receipt === true || link.source === "dialog";

const waitsForPerson = (link: Link) =>
  !link.ended && (link.refusal !== undefined || link.wait !== undefined);

/**
 * Links kept: the newest up to the cap, ended ones only for two weeks. One whose task waits for the
 * person stays past the cap, as its thread waits with it, and so does a reserved one.
 */
export function prunedLinks(
  links: ReadonlyArray<Link>,
  now: number,
  reserved: ReadonlySet<string> = new Set(),
): Link[] {
  const kept = links.filter((link) => !link.ended || now - Date.parse(link.at) < KEEP_ENDED_MS);
  let over = kept.length - MAX_LINKS;
  return kept.filter((link) => {
    if (over <= 0 || waitsForPerson(link) || reserved.has(linkKey(link))) return true;
    over--;
    return false;
  });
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

const BY_RECEIPT = { source: "agent", receipt: true } as const;

const commandError = (message: string) => new AgentdCommandError({ message, notSetUp: false });

const make = Effect.gen(function* () {
  const bridge = yield* AgentdBridge;
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const runner = yield* ProcessRunner.ProcessRunner;
  const scope = yield* Scope.Scope;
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
  // A file that is there but does not read is kept aside: saving over it would lose its links.
  const setAside = Effect.fnUntraced(function* (cause: unknown) {
    const aside = `${storePath}.unreadable-${DateTime.toEpochMillis(yield* DateTime.now)}`;
    yield* Effect.logWarning("thread task links not read", { cause, aside });
    return yield* fs.rename(storePath, aside).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.logWarning("thread task links not kept aside", { error }).pipe(Effect.as(false)),
      ),
    );
  });
  let savable = true;
  let links: Link[] = yield* fs.readFileString(storePath).pipe(
    Effect.flatMap(decodeLinks),
    Effect.map((stored) => [...stored.links]),
    Effect.catch((error) =>
      error._tag === "PlatformError" && error.reason._tag === "NotFound"
        ? Effect.succeed([])
        : setAside(error).pipe(
            Effect.map((kept) => {
              savable = kept;
              return [];
            }),
          ),
    ),
  );
  const lock = yield* Semaphore.make(1);
  const save = Effect.suspend(() => (savable ? encodeLinks({ links }) : Effect.succeed(null))).pipe(
    Effect.flatMap((contents) =>
      contents === null
        ? Effect.void
        : writeFileStringAtomically({ filePath: storePath, contents }),
    ),
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, pathService),
    Effect.catchCause((cause) => Effect.logWarning("thread task links not saved", { cause })),
  );
  // Links whose first wait is being read: the cap must not take one before its wait is stored.
  const underReview = new Set<string>();
  const hasOpen = () => links.some((link) => !link.ended);

  const record = (input: AgentdLinkThreadTaskInput, by: Pick<Link, "source" | "receipt">) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const known = links.find(
          (link) => link.id === input.id && link.threadId === input.threadId,
        );
        if (known !== undefined) {
          // Its receipt came after the guess.
          if (isBacked(by) && !isBacked(known)) {
            links = links.map((link) => (link === known ? { ...link, receipt: true } : link));
            yield* save;
          }
          return false;
        }
        const now = yield* DateTime.now;
        links = prunedLinks(
          [...links, { ...input, ...by, at: DateTime.formatIso(now) }],
          DateTime.toEpochMillis(now),
          underReview,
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
      if (thread.deletedAt !== null || !(yield* record(input, { source: "dialog" }))) return;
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
    if (offer !== undefined) yield* record({ threadId: event.threadId, id: offer.id }, BY_RECEIPT);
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

  const turnPlace = Effect.fn("ThreadTasks.turnPlace")(function* (
    seen: Pick<SeenRun, "threadId" | "runId">,
  ) {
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

  /** Tasks Engine lists from this folder, made since then, that no thread has. */
  const recordedOffers = Effect.fn("ThreadTasks.recordedOffers")(function* (
    dir: string,
    from: number,
    keep: (row: AgentdHandoffListJsonRow) => boolean,
  ) {
    const linked = new Set(links.map((entry) => entry.id));
    const rows = (yield* bridge.recentHandoffs).filter(
      (row) => !linked.has(row.id) && keep(row) && (epochMillis(row.updated) ?? from) >= from,
    );
    const here = yield* Effect.filter(rows, (row) => {
      const origin = row.origin?.dir ?? row.worker_cwd;
      return origin == null ? Effect.succeed(false) : sameDirectory(origin, dir);
    });
    return yield* Effect.forEach(here, (row) =>
      bridge.task({ id: row.id }).pipe(
        Effect.option,
        Effect.map((task) => ({
          id: row.id,
          title: Option.getOrNull(task)?.title ?? row.title ?? row.id,
          created: epochMillis(Option.getOrNull(task)?.created),
        })),
      ),
    );
  });

  /** Links what Engine's record ties to this turn alone, and says how many tasks that was. */
  const linkCreated = Effect.fn("ThreadTasks.linkCreated")(function* (seen: SeenRun) {
    const place = yield* turnPlace(seen);
    if (place?.tool === undefined || place.subagent || seen.end === null) return 0;
    const { dir, tool } = place;
    const from = seen.start - TURN_SLACK_MS;
    const to = seen.end + TURN_SLACK_MS;
    const made = (yield* recordedOffers(dir, from, (row) => offeredByTool(row, tool))).filter(
      ({ created }) => created !== null && created >= from && created <= to,
    );
    if (made.length === 0) return 0;
    // With two threads at work in one folder, Engine's record cannot tell whose offer it was.
    for (const other of seenRuns.values()) {
      if (other.threadId === seen.threadId || other.start > to || (other.end ?? to) < from)
        continue;
      const otherPlace = yield* turnPlace(other).pipe(Effect.orElseSucceed(() => undefined));
      if (otherPlace === undefined || otherPlace.subagent) continue;
      if (yield* sameDirectory(otherPlace.dir, dir)) return 0;
    }
    let count = 0;
    for (const { id } of made) {
      if (!(yield* record({ threadId: seen.threadId, id }, { source: "agent" }))) continue;
      yield* noteCard(seen.threadId, seen.runId, id);
      count++;
    }
    return count;
  });

  const linkTurnOffers = Effect.fn("ThreadTasks.linkTurnOffers")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    if (event.type !== "run.created" && event.type !== "run.updated") return;
    const ended = noteRun(event.payload, DateTime.toEpochMillis(yield* DateTime.now));
    if (ended === undefined) return;
    // Receipts first, so Engine's record is searched only for what none of them names.
    yield* settleAttempts(ended.runId);
    // Engine is not set up everywhere; a failed read is no news then.
    const linked = yield* linkCreated(ended).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("turn offers not read", { cause }).pipe(Effect.as(0)),
      ),
    );
    yield* tellLost(ended.runId, linked);
  });

  // Each hand-off attempt a turn made, by its item, while its outcome is open. It leaves once every
  // hand-off in it has an answer, at the last of LOST_OFFER_READS_MS, or with its thread.
  interface Attempt {
    readonly threadId: ThreadId;
    readonly runId: RunId;
    readonly itemId: string;
    readonly startedAt: number;
    readonly attempt: OfferAttempt;
    /** Set at the turn's end without an answer. */
    readonly lost?: {
      readonly since: number;
      readonly reads: number;
      /** The thread was told the outcome is not known; not when Engine's record settled it. */
      readonly told: boolean;
      /** The thread was told of tasks it may have made, or has its card: nothing more to look for. */
      readonly named: boolean;
    };
  }
  const attempts = new Map<string, Attempt>();

  // The cache forgets runs that ended long ago; a receipt that late reads the stored run instead.
  const runEnded = Effect.fn("ThreadTasks.runEnded")(function* (threadId: ThreadId, runId: RunId) {
    const seen = seenRuns.get(runId);
    if (seen !== undefined) return seen.end !== null;
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], { runIds: [runId] });
    const run = runs.find((candidate) => candidate.id === runId);
    return run !== undefined && ENDED_RUN.has(run.status);
  });

  const noteOutcome = (entry: Attempt, kind: string, message: string) =>
    engine.noteRunSystemNotice({
      threadId: entry.threadId,
      runId: entry.runId,
      signal: `agentd-offer-outcome:${entry.itemId}:${kind}`,
      title: OUTCOME_TITLE,
      message,
    });

  /** Shows what Engine answered: each task's card and each refusal. */
  const showAnswers = Effect.fn("ThreadTasks.showAnswers")(function* (entry: Attempt) {
    const { attempt } = entry;
    if (attempt.missing === 0) attempts.delete(entry.itemId);
    for (const id of attempt.ids)
      if ((yield* record({ threadId: entry.threadId, id }, BY_RECEIPT)) && !attempt.card)
        yield* noteCard(entry.threadId, entry.runId, id);
    for (const [index, reason] of attempt.refusals.entries())
      yield* noteOutcome(entry, `refused:${index}`, refusedMessage(reason));
    if (entry.lost?.told && attempt.missing === 0 && attempt.ids.length > 0)
      yield* noteOutcome(entry, "answered", answeredMessage);
  });

  const settleAttempts = (runId: RunId) =>
    Effect.forEach(
      [...attempts.values()].filter((entry) => entry.runId === runId),
      showAnswers,
      { discard: true },
    );

  /** Tasks a turn's lost hand-offs may have made; undefined when Engine could not be read. */
  const possibleTasks = Effect.fn("ThreadTasks.possibleTasks")(
    function* (entries: ReadonlyArray<Attempt>) {
      const [first] = entries;
      const place = first === undefined ? undefined : yield* turnPlace(first);
      if (place === undefined) return [];
      const from = Math.min(...entries.map((entry) => entry.startedAt)) - TURN_SLACK_MS;
      return yield* recordedOffers(place.dir, from, () => true);
    },
    Effect.catchCause((cause) =>
      Effect.logDebug("lost hand-off not looked up", { cause }).pipe(Effect.as(undefined)),
    ),
  );
  type PossibleTasks = Effect.Success<ReturnType<typeof possibleTasks>>;

  const titlesFor = (entry: Attempt, tasks: PossibleTasks) =>
    (tasks ?? [])
      .filter(({ created }) => created !== null && created >= entry.startedAt - TURN_SLACK_MS)
      .slice(0, MAX_NAMED_TASKS)
      .map(({ id, title }) => clipped(title) || id);

  const tellUnknown = Effect.fn("ThreadTasks.tellUnknown")(function* (
    entries: ReadonlyArray<Attempt>,
  ) {
    if (entries.length === 0) return;
    const tasks = yield* possibleTasks(entries);
    const since = DateTime.toEpochMillis(yield* DateTime.now);
    for (const entry of entries) {
      const titles = titlesFor(entry, tasks);
      const lost = { since, reads: 0, told: true, named: titles.length > 0 };
      attempts.set(entry.itemId, { ...entry, lost });
      yield* noteOutcome(entry, "unknown", unknownMessage(entry.attempt.said, titles));
    }
  });

  // Engine's record can stand in for the receipts only when it accounts for every lost one.
  const tellLost = Effect.fn("ThreadTasks.tellLost")(function* (runId: RunId, linked: number) {
    const open = [...attempts.values()].filter((entry) => entry.runId === runId);
    if (linked === 0 || linked < open.reduce((sum, { attempt }) => sum + attempt.missing, 0))
      return yield* tellUnknown(open);
    const since = DateTime.toEpochMillis(yield* DateTime.now);
    for (const entry of open)
      attempts.set(entry.itemId, { ...entry, lost: { since, reads: 0, told: false, named: true } });
  });

  const noteAttempt = Effect.fn("ThreadTasks.noteAttempt")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    if (event.type === "thread.deleted") {
      for (const entry of attempts.values())
        if (entry.threadId === event.threadId) attempts.delete(entry.itemId);
      threadPlans.forget(event.threadId);
      return;
    }
    if (event.type !== "turn-item.updated") return;
    const item = event.payload;
    const before = attempts.get(item.id);
    // A provider can report a background command's end outside its turn.
    const runId = item.runId ?? before?.runId;
    if (runId == null) return;
    const attempt = offerAttempt(item);
    if (attempt === undefined) {
      attempts.delete(item.id);
      return;
    }
    const entry: Attempt = {
      threadId: event.threadId,
      runId,
      itemId: item.id,
      startedAt: DateTime.toEpochMillis(item.startedAt ?? item.updatedAt),
      attempt,
      ...(before?.lost === undefined ? {} : { lost: before.lost }),
    };
    attempts.set(item.id, entry);
    // A card or notice goes on a settled turn; a running one keeps its attempts until it ends.
    if (!(yield* runEnded(entry.threadId, runId))) return;
    yield* showAnswers(entry);
    if (attempt.missing > 0 && entry.lost === undefined) yield* tellUnknown([entry]);
  });

  // Reads Engine again, ever later, for a hand-off whose answer was lost: a task that shows up is
  // named as one it may have made, never linked, since only the call's own answer names its task.
  const watchLost = Effect.fn("ThreadTasks.watchLost")(function* () {
    if (attempts.size === 0) return;
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const readsDue = (since: number) =>
      LOST_OFFER_READS_MS.filter((after) => now - since >= after).length;
    const due = [...attempts.values()].filter(
      ({ lost }) => lost !== undefined && readsDue(lost.since) > lost.reads,
    );
    for (const runId of new Set(due.map((entry) => entry.runId))) {
      const entries = due.filter((entry) => entry.runId === runId);
      const tasks = yield* possibleTasks(entries.filter((entry) => !entry.lost?.named));
      for (const entry of entries) {
        // Its answer arrived while Engine was read.
        if (entry.lost === undefined || attempts.get(entry.itemId) !== entry) continue;
        const { lost } = entry;
        const reads = readsDue(lost.since);
        const last = reads === LOST_OFFER_READS_MS.length;
        const titles = lost.named ? [] : titlesFor(entry, tasks);
        const named = lost.named || titles.length > 0;
        if (last) attempts.delete(entry.itemId);
        else attempts.set(entry.itemId, { ...entry, lost: { ...lost, reads, named } });
        if (titles.length > 0) yield* noteOutcome(entry, "found", foundMessage(titles));
        else if (last && !named)
          yield* noteOutcome(entry, "unresolved", unresolvedMessage(tasks !== undefined));
      }
    }
  });

  /** Starts a turn in the thread with what happened to its tasks, unless nobody follows it there. */
  const tellThread = Effect.fn("ThreadTasks.tellThread")(function* (
    threadId: ThreadId,
    key: string,
    compose: Effect.Effect<{
      readonly text: string;
      readonly summary: string;
      /** What the person reads, when it isn't the agent's own note. */
      readonly detail?: string;
    }>,
  ) {
    const { thread, run } = yield* latestRun(threadId);
    if (thread.deletedAt !== null || thread.lineage.relationshipToParent === "subagent")
      return "unfollowed" as const;
    if (thread.archivedAt !== null) return "held" as const;
    const { text, summary, detail = text } = yield* compose;
    const command = {
      type: "message.dispatch",
      commandId: CommandId.make(`command:${key}`),
      threadId,
      messageId: MessageId.make(`message:${key}`),
      text,
      notification: {
        source: { kind: "system" },
        outcome: "updated",
        summary,
        detail,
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
      return "held" as const;
    }
    yield* engine.dispatch(command);
    return "queued" as const;
  });

  const endOf = (
    id: string,
    details: AgentdTask | null,
    row: AgentdTaskRow | undefined,
  ): ThreadTaskEnd => ({
    id,
    state: details?.state ?? row?.state ?? "unknown",
    runsOn: details?.runsOn ?? row?.runsOn ?? "local",
    verdict: details?.verdict?.verdict ?? null,
    check: details?.verdict?.check ?? null,
    branch: details?.branch ?? row?.branch ?? null,
    costUsd: details?.cloud?.totalUsd ?? details?.costUsd ?? row?.cloudUsd ?? null,
  });

  const readTask = (id: string) =>
    bridge.task({ id }).pipe(Effect.option, Effect.map(Option.getOrNull));

  const continueThread = (entry: Link, row: AgentdTaskRow, details: AgentdTask | null) =>
    tellThread(
      ThreadId.make(entry.threadId),
      `agentd-task-end:${entry.id}:${entry.threadId}`,
      Effect.succeed({
        text: threadTaskEndPrompt(endOf(entry.id, details, row)),
        summary: endedSummary(details?.title || row.title, entry.id),
      }),
    );

  const threadPlans = makeThreadPlans<TaskEnd>(
    (threadId) =>
      new Set(
        links.flatMap((link) => (link.threadId === threadId && !link.ended ? [link.id] : [])),
      ),
  );

  const readPlan = Effect.fn("ThreadTasks.readPlan")(function* (threadId: string, planId: string) {
    const root = yield* readTask(planId);
    // Before the reads: a task that ends during them is looked at again by the pass that marks it.
    const mine = new Map(
      links.flatMap((link) => (link.threadId === threadId ? [[link.id, link] as const] : [])),
    );
    const read = yield* Effect.forEach(
      root?.planTasks ?? [],
      (id) => readTask(id).pipe(Effect.map((task) => ({ id, task, link: mine.get(id) }))),
      { concurrency: 2 },
    );
    // A handoff offered after a plan's root, such as a fix, is no task of the plan.
    const tasks = read.flatMap(({ id, task, link }) =>
      task?.planId === planId && link !== undefined ? [{ id, task, link }] : [],
    );
    // Its link stays ended when a task whose worker stopped is started again.
    const over = ({ id, task, link }: (typeof tasks)[number]) =>
      link.ended === true && threadTaskEnded(unlistedRow(id, task));
    return {
      ids: new Set(tasks.map(({ id }) => id)),
      // A task that is missing must not read as an ended plan.
      complete: mine.has(planId) && tasks.length > 0 && tasks.length === root?.planTaskCount,
      costUsd: root?.planCostUsd ?? null,
      ended: tasks.filter(over),
      open: tasks.filter((entry) => !over(entry)),
    };
  });

  /**
   * Tells the thread of a plan's ends, the held ones and `latest`: together when the last has ended,
   * or at once when one did not finish or no other task works. Else they are held, and looked at
   * again on each pass. While Engine's answers don't name all the plan's tasks, or this thread lacks
   * one, each end is told as any other task's and nothing asks the agent to close the plan.
   */
  const tellPlan = Effect.fn("ThreadTasks.tellPlan")(function* (
    { plans }: ThreadPlans<TaskEnd>,
    threadId: string,
    planId: string,
    latest: TaskEnd | null,
  ) {
    const plan = yield* readPlan(threadId, planId);
    const before = plans.get(planId);
    const told = before?.told ?? new Set<string>();
    const reported = before?.reported ?? new Set<string>();
    const ends = [...(before?.held ?? []), ...(latest === null ? [] : [latest])].filter(
      ({ entry }) => !told.has(entry.id),
    );
    const last = ends.at(-1);
    if (last === undefined) return;
    const keep = (held: ReadonlyArray<TaskEnd>, tellNow: ReadonlyArray<string>) =>
      plans.set(planId, {
        tasks: new Set([...(before?.tasks ?? []), ...plan.ids]),
        whole: plan.complete || before?.whole === true,
        held,
        told: new Set([...told, ...tellNow]),
        reported,
      });
    const noteReported =
      (ids: ReadonlyArray<string>) => (outcome: "queued" | "held" | "unfollowed") =>
        Effect.sync(() => {
          const now = plans.get(planId);
          if (outcome === "queued" && now !== undefined)
            plans.set(planId, { ...now, reported: new Set([...now.reported, ...ids]) });
        });
    if (!plan.complete || ends.some(({ entry }) => !plan.ids.has(entry.id))) {
      keep(
        [],
        ends.map(({ entry }) => entry.id),
      );
      yield* Effect.forEach(
        ends,
        ({ entry, row, details }) =>
          continueThread(entry, row, details).pipe(Effect.tap(noteReported([entry.id]))),
        { discard: true },
      );
      return;
    }
    const working = plan.open.some(
      ({ id, task, link }) =>
        !waitsForPerson(link) &&
        !refusedAtStart(task) &&
        threadTaskWait(unlistedRow(id, task), task, false) === null,
    );
    const toTell = new Set(ends.map(({ entry }) => entry.id));
    const finished = plan.ended.every(
      ({ id, task }) =>
        !toTell.has(id) ||
        ((task.state === "done" || task.state === "delivered") &&
          !isFailedCheck(task.verdict?.check)),
    );
    if (finished && working) {
      keep(ends, []);
      return;
    }
    keep(
      [],
      plan.ended.map(({ id }) => id),
    );
    yield* tellThread(
      ThreadId.make(threadId),
      `agentd-task-end:${last.entry.id}:${threadId}`,
      Effect.succeed({
        text: threadPlanEndPrompt({
          id: planId,
          open: plan.open.length,
          costUsd: plan.costUsd,
          ended: plan.ended.map(({ id, task }) => ({
            ...endOf(id, task, undefined),
            reported: reported.has(id),
          })),
        }),
        summary:
          plan.open.length === 0
            ? "The tasks you handed off have ended"
            : endedSummary(last.details?.title || last.row.title, last.entry.id),
      }),
    ).pipe(Effect.tap(noteReported(plan.ended.map(({ id }) => id))));
  });

  const tellEnd = Effect.fn("ThreadTasks.tellEnd")(function* (
    thread: ThreadPlans<TaskEnd>,
    entry: Link,
    row: AgentdTaskRow,
    details: AgentdTask | null,
  ) {
    // The agent closes a plan's root itself, in the turn that reported its tasks.
    const tasks = new Set(details?.planTasks);
    if (links.some((link) => link.threadId === entry.threadId && tasks.has(link.id))) return;
    // An answer can lack the plan; another task's end may have shown it.
    const planId =
      details?.planId ?? [...thread.plans].find(([, plan]) => plan.tasks.has(entry.id))?.[0];
    yield* planId === undefined
      ? continueThread(entry, row, details)
      : tellPlan(thread, entry.threadId, planId, { entry, row, details });
  });

  /** Looks at held ends again: the task they wait for can stop without an end, or lose its link. */
  const reviewHeld = Effect.fn("ThreadTasks.reviewHeld")(function* (
    rows: ReadonlyMap<string, AgentdTaskRow>,
  ) {
    // Engine's list shows a running worker: no need to read the plan while there is one.
    const runs = ({ threadId, id }: Link, plan: PlanInThread<TaskEnd>, thread: string) => {
      const row = rows.get(id);
      return (
        threadId === thread &&
        plan.tasks.has(id) &&
        row?.workerRunning === true &&
        !threadTaskEnded(row) &&
        threadTaskWait(row, null, false) === null
      );
    };
    for (const threadId of threadPlans.ids()) {
      const thread = threadPlans.use(threadId);
      yield* Effect.forEach(
        thread.plans,
        ([planId, plan]) =>
          plan.held.length === 0 || links.some((link) => runs(link, plan, threadId))
            ? Effect.void
            : tellPlan(thread, threadId, planId, null).pipe(
                thread.telling.withPermits(1),
                Effect.catchCause((cause) =>
                  Effect.logWarning("held task ends not told", { planId, cause }),
                ),
              ),
        { discard: true },
        // Also lets go of a plan whose links are gone since.
      ).pipe(Effect.ensuring(Effect.sync(() => threadPlans.letGo(threadId))));
    }
  });

  const setRefusals = (changes: ReadonlyMap<string, Refusal | undefined>) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        links = links.map((entry) => {
          if (!changes.has(linkKey(entry))) return entry;
          const { refusal: _, ...rest } = entry;
          const refusal = changes.get(linkKey(entry));
          return refusal === undefined ? rest : { ...rest, refusal };
        });
        return save;
      }),
    );

  // Each names one turn for good, also for two made in the same millisecond.
  let refusalKeys = 0;
  const refusalKey = (now: number, untrusted: boolean) =>
    `${now}-${refusalKeys++}:${untrusted ? "trust" : "start"}`;

  const refusalMessageId = (threadId: string, key: string) =>
    MessageId.make(`message:agentd-task-refused:${key}:${threadId}`);

  /** Takes back a refusal's turn that still waits behind another one; false once it has begun. */
  const withdrawRefusal = Effect.fn("ThreadTasks.withdrawRefusal")(function* (
    threadId: ThreadId,
    key: string,
  ) {
    const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
      runStatuses: ["queued"],
    });
    const messageId = refusalMessageId(threadId, key);
    const run = runs.find((entry) => entry.userMessageId === messageId);
    if (run === undefined) return false;
    yield* engine.dispatch({
      type: "queued-run.cancel",
      commandId: CommandId.make(`command:agentd-task-refused-withdrawn:${key}:${threadId}`),
      threadId,
      runId: run.id,
    });
    return true;
  });

  // Told tasks are read again only when Engine changed them.
  const readAt = new Map<string, string | null>();
  const retell = new Map<string, { readonly at: number; readonly delay: number }>();

  // Archiving a thread cancels its queued turns, the one that tells a refusal too. That one is
  // told again once the thread is back; one the person took out of the queue is not.
  const reopenArchived = Effect.fn("ThreadTasks.reopenArchived")(function* (
    threadId: string,
    at?: DateTime.Utc | null,
  ) {
    const told = links.filter(
      (entry) => entry.threadId === threadId && !entry.ended && entry.refusal?.told === true,
    );
    if (told.length === 0) return;
    const archivedAt = at ?? (yield* projections.getThread(ThreadId.make(threadId))).archivedAt;
    if (archivedAt === null) return;
    const { runs } = yield* projections.getThreadRecords(ThreadId.make(threadId), ["runs"], {
      runStatuses: ["cancelled"],
    });
    const cancelled = new Set(
      runs
        .filter(
          ({ completedAt }) =>
            completedAt !== null &&
            DateTime.toEpochMillis(completedAt) === DateTime.toEpochMillis(archivedAt),
        )
        .map((run) => run.userMessageId),
    );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const keys = new Map<string, string>();
    const changes = new Map<string, Refusal>();
    for (const entry of told) {
      const refusal = entry.refusal!;
      if (!cancelled.has(refusalMessageId(threadId, refusal.key))) continue;
      const key = keys.get(refusal.key) ?? refusalKey(now, refusal.untrusted);
      keys.set(refusal.key, key);
      changes.set(linkKey(entry), { ...refusal, key, told: false });
    }
    if (changes.size > 0) yield* setRefusals(changes);
  });

  const noteArchive = Effect.fn("ThreadTasks.noteArchive")(function* (
    event: OrchestrationV2DomainEvent,
  ) {
    if (event.type === "thread.archived")
      yield* reopenArchived(event.threadId, event.payload.archivedAt);
    if (event.type === "thread.unarchived")
      for (const key of retell.keys())
        if (key.startsWith(`${event.threadId}\n`)) retell.delete(key);
  });

  /** Records which open tasks were refused at start; answers the ones Engine just said so of. */
  const readRefusals = Effect.fn("ThreadTasks.readRefusals")(function* (
    rows: ReadonlyMap<string, AgentdTaskRow>,
    /** Gets the task records this reads. */
    details: Map<string, WaitDetails>,
  ) {
    const open = links.filter((entry) => !entry.ended && rows.has(entry.id));
    const now = yield* DateTime.now;
    // One turn tells all that this pass finds refused for the same reason.
    const newKeys = new Map<string, string>();
    const newKey = (threadId: string, untrusted: boolean) => {
      const group = `${threadId}\n${untrusted}`;
      const key = newKeys.get(group) ?? refusalKey(DateTime.toEpochMillis(now), untrusted);
      newKeys.set(group, key);
      return key;
    };
    const changes = new Map<string, Refusal | undefined>();
    const refusedNow = new Set<string>();
    const read = yield* Effect.forEach(
      open.filter((entry) => {
        const row = rows.get(entry.id)!;
        return (
          waitsHere(row) &&
          (entry.refusal?.told !== true ||
            row.updated === null ||
            readAt.get(linkKey(entry)) !== row.updated)
        );
      }),
      (entry) =>
        bridge.task({ id: entry.id }).pipe(
          Effect.option,
          Effect.map((task) => ({ entry, task: Option.getOrNull(task) })),
        ),
      { concurrency: 2 },
    );
    for (const entry of open)
      if (entry.refusal !== undefined && !waitsHere(rows.get(entry.id)!))
        changes.set(linkKey(entry), undefined);
    const sinceRead = new Map<string, Refusal>();
    for (const { entry, task } of read) {
      if (task === null) continue;
      details.set(entry.id, task);
      readAt.set(linkKey(entry), rows.get(entry.id)!.updated);
      if (!refusedAtStart(task)) {
        if (entry.refusal !== undefined) changes.set(linkKey(entry), undefined);
        continue;
      }
      refusedNow.add(linkKey(entry));
      const untrusted = isUntrustedProblem(task.startProblem, task.startProblemCode);
      const since = task.startProblemAt;
      const { refusal } = entry;
      // Started and refused again between two reads: only Engine's time tells it from the first.
      const again = refusal?.since !== undefined && since !== undefined && refusal.since !== since;
      if (refusal?.untrusted === untrusted && !again) {
        if (refusal.since === undefined && since !== undefined)
          sinceRead.set(linkKey(entry), { ...refusal, since });
        continue;
      }
      changes.set(linkKey(entry), {
        key: newKey(entry.threadId, untrusted),
        at: DateTime.formatIso(now),
        untrusted,
        ...(since === undefined ? {} : { since }),
        told: false,
      });
    }
    // A turn that still waits is about what no longer holds: it goes, and the rest is told anew.
    for (const entry of open) {
      const { refusal } = entry;
      // Looked for also when not marked told: Next can have closed between the two.
      if (refusal === undefined || !changes.has(linkKey(entry))) continue;
      const withdrawn = yield* withdrawRefusal(ThreadId.make(entry.threadId), refusal.key).pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("refused task's turn not withdrawn", { cause }).pipe(Effect.as(false)),
        ),
      );
      if (!withdrawn) continue;
      for (const other of open)
        if (
          other.threadId === entry.threadId &&
          other.refusal?.key === refusal.key &&
          !changes.has(linkKey(other))
        )
          changes.set(linkKey(other), {
            ...other.refusal,
            key: newKey(entry.threadId, refusal.untrusted),
            told: false,
          });
    }
    for (const [key, refusal] of sinceRead) if (!changes.has(key)) changes.set(key, refusal);
    if (changes.size > 0) yield* setRefusals(changes);
    return refusedNow;
  });

  // What the last pass read of Engine, for the waits read after it.
  interface Reading {
    readonly rows: ReadonlyMap<string, AgentdTaskRow>;
    readonly details: ReadonlyMap<string, WaitDetails>;
  }
  let latest: Reading | null = null;

  // A task whose wait the list leaves open, with no pending approval, is read once for which it is,
  // and again only after the list showed it changed.
  const authRead = new Map<
    string,
    {
      readonly seen: string;
      readonly reads: number;
      readonly agrees: boolean;
      readonly details: WaitDetails;
    }
  >();
  const mayWait = (entry: Link) => !entry.ended && (isBacked(entry) || entry.wait !== undefined);

  /** Records which open tasks wait for the person other than by a refused start. */
  const readWaits = Effect.fn("ThreadTasks.readWaits")(
    function* () {
      const open = links.filter(mayWait);
      if (latest === null || open.length === 0) return;
      for (const entry of open) underReview.add(linkKey(entry));
      // The tasks with a pending approval; null when Engine did not say.
      const asked = yield* bridge.approvals.pipe(
        Effect.map((approvals) => new Set(approvals.flatMap(({ handoff }) => handoff ?? []))),
        Effect.catchCause((cause) =>
          Effect.logDebug("pending approvals not read", { cause }).pipe(Effect.as(null)),
        ),
      );
      // Approvals Engine could not list this time stay as they were.
      const asks = ({ id, wait }: Link) =>
        asked === null ? wait?.reason === "approval" : asked.has(id);
      const reading = latest;
      const unexplained = new Map<string, string>();
      for (const entry of links.filter(mayWait)) {
        const { id, refusal } = entry;
        const row = reading.rows.get(id);
        if (
          row !== undefined &&
          waitUnexplained(row) &&
          refusal === undefined &&
          !asks(entry) &&
          !reading.details.has(id) &&
          !waitsHere(row) &&
          !threadTaskEnded(row)
        )
          // A pause at the budget leaves Engine's time of change as it was, but ends the worker.
          unexplained.set(id, `${row.state}\n${row.updated}\n${row.workerRunning}`);
      }
      for (const id of authRead.keys()) if (!unexplained.has(id)) authRead.delete(id);
      yield* Effect.forEach(
        [...unexplained].filter(([id, seen]) => {
          const read = authRead.get(id);
          return read?.seen !== seen || !read.agrees;
        }),
        ([id, seen]) =>
          bridge.task({ id }).pipe(
            Effect.option,
            Effect.map((task) => {
              if (Option.isNone(task)) return;
              const { a2aState } = task.value;
              const before = authRead.get(id);
              const reads = before?.seen === seen ? before.reads + 1 : 1;
              // Engine ends a worker before it records why, and the list never shows that record.
              const agrees =
                threadTaskBudgetSpent(task.value) ||
                (reading.rows.get(id)?.a2aState === "auth-required"
                  ? a2aState === undefined || a2aState === "auth-required"
                  : reads >= MAX_STOP_READS);
              authRead.set(id, { seen, reads, agrees, details: task.value });
            }),
          ),
        { concurrency: 2, discard: true },
      );
      const reasonOf = (entry: Link): Wait["reason"] | undefined => {
        const { id, refusal, wait } = entry;
        const row = reading.rows.get(id);
        if (!isBacked(entry) || refusal !== undefined) return undefined;
        if (row !== undefined && threadTaskEnded(row)) return undefined;
        const known = reading.details.get(id) ?? authRead.get(id)?.details ?? null;
        if (asks(entry))
          return row === undefined ? "approval" : (threadTaskWait(row, known, true) ?? undefined);
        // Its approval was answered.
        const before = asked !== null && wait?.reason === "approval" ? undefined : wait?.reason;
        // Not read this time: without its details a refused start looks like a waiting worker, and a
        // spent budget like any other wait.
        if (row === undefined || (known === null && (waitsHere(row) || waitUnexplained(row))))
          return before;
        // The task's own record is newer than the list's row.
        const a2aState =
          row.a2aState === "auth-required" ? (known?.a2aState ?? row.a2aState) : row.a2aState;
        const reason = threadTaskWait({ ...row, a2aState }, known, false) ?? undefined;
        // It may be an approval Engine could not list just now.
        return reason === "person" && asked === null ? before : reason;
      };
      const noted = yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const now = yield* DateTime.now;
          let changed = false;
          const next = links.map((entry) => {
            if (entry.ended) return entry;
            const reason = reasonOf(entry);
            if (reason === entry.wait?.reason) return entry;
            changed = true;
            const { wait: _, ...rest } = entry;
            return reason === undefined
              ? rest
              : { ...rest, wait: { reason, at: DateTime.formatIso(now) } };
          });
          underReview.clear();
          const kept = prunedLinks(next, DateTime.toEpochMillis(now));
          if (!changed && kept.length === links.length) return false;
          links = kept;
          yield* save;
          return true;
        }),
      );
      if (noted) yield* noteRefusals();
    },
    Effect.ensuring(Effect.sync(() => underReview.clear())),
  );

  /**
   * Keeps the thread itself waiting on the person while a task it handed off does. One at a time, as
   * ends and waits are read apart: the last one always writes the links as they are.
   */
  const noting = yield* Semaphore.make(1);
  const noteRefusals = Effect.fn("ThreadTasks.noteRefusals")(function* () {
    const waiting = Map.groupBy(links.filter(waitsForPerson), (entry) => entry.threadId);
    // Marked threads too: a wait can have ended, or its link gone, while Next was closed.
    const marked = yield* projections.listThreadsWithRefusedTasks.pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("waiting threads not read", { cause }).pipe(Effect.as([])),
      ),
    );
    for (const threadId of new Set([...waiting.keys(), ...marked])) {
      const tasks = (waiting.get(threadId) ?? []).flatMap(({ id, refusal, wait }) =>
        refusal !== undefined
          ? [{ id, untrusted: refusal.untrusted, at: refusal.at }]
          : wait !== undefined
            ? [{ id, untrusted: false, at: wait.at, reason: wait.reason }]
            : [],
      );
      yield* engine
        .noteRefusedTasks({ threadId: ThreadId.make(threadId), tasks })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logDebug("waiting tasks not noted on the thread", { threadId, cause }),
          ),
        );
    }
  }, noting.withPermits(1));

  // A mark whose link is gone (the cap, a lost file) is linked again, so its task is read and the
  // mark goes when that task starts or ends.
  const relinkMarked = Effect.fn("ThreadTasks.relinkMarked")(function* () {
    const known = new Set(links.map(linkKey));
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const lost: Link[] = [];
    for (const threadId of yield* projections.listThreadsWithRefusedTasks) {
      const waits = threadTaskWaits(yield* projections.getThread(threadId));
      for (const { id, untrusted, at, reason } of waits) {
        const entry: Link = {
          threadId,
          id,
          source: "agent",
          at,
          ...(reason === undefined
            ? { refusal: { key: refusalKey(now, untrusted), at, untrusted, told: true } }
            : { receipt: true, wait: { reason, at } }),
        };
        if (!known.has(linkKey(entry))) lost.push(entry);
      }
    }
    if (lost.length === 0) return;
    yield* lock.withPermits(1)(
      Effect.suspend(() => {
        // A wake's pass can have linked them meanwhile.
        const linked = new Set(links.map(linkKey));
        const added = lost.filter((entry) => !linked.has(linkKey(entry)));
        links = prunedLinks([...added, ...links], now, underReview);
        return save;
      }),
    );
  });

  // A worker refused at start (an untrusted folder) leaves the task offered with nobody told: the
  // thread gets one turn that says so, and waits on the person until the task starts.
  const tellRefused = Effect.fn("ThreadTasks.tellRefused")(function* (
    rows: ReadonlyMap<string, AgentdTaskRow>,
    details: Map<string, WaitDetails>,
  ) {
    const refusedNow = yield* readRefusals(rows, details);
    // Archived while the event was missed, by a restart in between.
    for (const threadId of new Set(
      links.filter((entry) => entry.refusal?.told === true).map((entry) => entry.threadId),
    ))
      yield* reopenArchived(threadId).pipe(
        Effect.catchCause((cause) =>
          Effect.logDebug("archived thread's refusal not read", { threadId, cause }),
        ),
      );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const groups = Map.groupBy(
      links.filter(
        (entry) => !entry.ended && entry.refusal?.told === false && refusedNow.has(linkKey(entry)),
      ),
      ({ threadId, refusal }) => `${threadId}\n${refusal!.key}\n${refusal!.untrusted}`,
    );
    for (const [groupKey, group] of groups) {
      const again = retell.get(groupKey);
      if (again !== undefined && now < again.at) continue;
      const { threadId } = group[0]!;
      const refusal = group[0]!.refusal!;
      const { key, untrusted } = refusal;
      const outcome = yield* tellThread(
        ThreadId.make(threadId),
        `agentd-task-refused:${key}:${threadId}`,
        Effect.succeed({
          text: threadTaskRefusedPrompt({ ids: group.map(({ id }) => id), untrusted }),
          summary: untrusted
            ? "Needs you: allow Claude Code to work in this project"
            : "Needs you: a task did not start",
          detail: untrusted
            ? "Choose Trust and start on the task’s card in the web or desktop app."
            : "Open Details on the task’s card in the web or desktop app to see what it needs.",
        }),
      ).pipe(
        Effect.catchTags({
          // Its receipt refuses this key for good and stored no turn: the next try takes a new one.
          OrchestratorCommandPreviouslyRejectedError: () => Effect.succeed("rejected" as const),
        }),
        Effect.catchCause((cause) =>
          Effect.logWarning("refused task not reported", {
            ids: group.map(({ id }) => id),
            cause,
          }).pipe(Effect.as("held" as const)),
        ),
      );
      const told = outcome === "queued" || outcome === "unfollowed";
      const nextKey = outcome === "rejected" ? refusalKey(now, untrusted) : key;
      retell.delete(groupKey);
      if (!told) {
        const delay = Math.min((again?.delay ?? RETELL_MS.first / 2) * 2, RETELL_MS.last);
        retell.set(`${threadId}\n${nextKey}\n${untrusted}`, { at: now + delay, delay });
      }
      if (!told && outcome !== "rejected") continue;
      // This key's turn is spent: a task it named no more is told by one of its own.
      const left = told ? refusalKey(now, untrusted) : nextKey;
      const named = new Set(group.map(linkKey));
      yield* setRefusals(
        new Map(
          links.flatMap((entry) =>
            entry.threadId === threadId && entry.refusal?.key === key && !entry.refusal.told
              ? [
                  [
                    linkKey(entry),
                    named.has(linkKey(entry))
                      ? { ...entry.refusal, told, key: nextKey }
                      : { ...entry.refusal, key: left },
                  ],
                ]
              : [],
          ),
        ),
      );
    }
  });

  /** Marks these ended and answers the ones no other pass had marked: each end is reported once. */
  const markEnded = (
    ended: ReadonlyArray<Link>,
    onMarked: (marked: ReadonlySet<string>) => void = () => {},
  ) =>
    lock.withPermits(1)(
      Effect.suspend(() => {
        const keys = new Set(ended.map(linkKey));
        const marked = new Set(
          links.filter((entry) => !entry.ended && keys.has(linkKey(entry))).map(linkKey),
        );
        if (marked.size === 0) return Effect.succeed(marked);
        links = links.map((entry) =>
          marked.has(linkKey(entry)) ? { ...entry, ended: true } : entry,
        );
        onMarked(marked);
        return save.pipe(Effect.as(marked));
      }),
    );

  // When each thread last had a task end reported, for the provider wake Engine's note starts.
  const endedAt = new Map<string, number>();

  const reportEnds = Effect.fn("ThreadTasks.reportEnds")(function* (
    ended: ReadonlyArray<{
      readonly entry: Link;
      readonly row: AgentdTaskRow;
      readonly thread: ThreadPlans<TaskEnd>;
    }>,
  ) {
    yield* noteRefusals();
    yield* Effect.forEach(
      ended,
      ({ entry, row, thread }) =>
        readTask(entry.id).pipe(
          Effect.flatMap((details) => tellEnd(thread, entry, row, details)),
          thread.telling.withPermits(1),
          Effect.catchCause((cause) =>
            Effect.logWarning("thread task continuation failed", { id: entry.id, cause }),
          ),
        ),
      { discard: true },
    );
  }, Effect.interruptible);

  const endTasks = Effect.fn("ThreadTasks.endTasks")(function* (
    ended: ReadonlyArray<{ readonly entry: Link; readonly row: AgentdTaskRow }>,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    // Marked first: a failed turn start is not retried into a second report. Once marked, a turn is
    // owed: a wake that stops waiting for this pass must not take the turn along.
    let owed: Parameters<typeof reportEnds>[0] = [];
    const report = yield* markEnded(
      ended.map(({ entry }) => entry),
      // With the mark: a wake that finds the end taken by another pass reads the time next.
      // The plan's state too: its report can already list an end that is only told later.
      (marked) => {
        for (const { entry } of ended) endedAt.set(entry.threadId, now);
        owed = ended
          .filter(({ entry }) => marked.has(linkKey(entry)))
          .map((end) => ({ ...end, thread: threadPlans.use(end.entry.threadId) }));
      },
    ).pipe(
      Effect.flatMap(() =>
        reportEnds(owed).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              for (const { entry } of owed) threadPlans.letGo(entry.threadId);
            }),
          ),
          Effect.forkIn(scope),
        ),
      ),
      Effect.uninterruptible,
    );
    yield* Fiber.join(report);
  });

  /** Ends the open links whose task these rows show as ended. */
  const endFrom = (rows: ReadonlyArray<AgentdTaskRow>) => {
    const byId = new Map(rows.filter(threadTaskEnded).map((row) => [row.id, row]));
    const ended = links.flatMap((entry) => {
      const row = entry.ended ? undefined : byId.get(entry.id);
      return row === undefined ? [] : [{ entry, row }];
    });
    return ended.length === 0 ? Effect.void : endTasks(ended);
  };

  /** Reads tasks Engine's list left out. Each that ended is reported at once, not after the others. */
  const readUnlisted = (ids: ReadonlyArray<string>) =>
    Effect.forEach(
      ids,
      (id) =>
        bridge.task({ id }).pipe(
          Effect.map((task) => ({ task, row: unlistedRow(id, task) })),
          // Engine has no such task any more: nothing is left to wait for or to report.
          Effect.tapError((error) =>
            error._tag === "AgentdCommandError" && UNKNOWN_TASK.test(error.message)
              ? markEnded(links.filter((entry) => entry.id === id))
              : Effect.void,
          ),
          Effect.tap(({ row }) => endFrom([row])),
          Effect.option,
        ),
      { concurrency: 2 },
    ).pipe(Effect.map((read) => read.flatMap((row) => Option.toArray(row))));

  // A task Engine no longer lists is read on its own, a few per pass, the longest unread first.
  const unlistedReads = new Map<string, number>();
  let unlistedPass = 0;
  const unlisted = Effect.fn("ThreadTasks.unlisted")(function* (ids: ReadonlyArray<string>) {
    const pass = ++unlistedPass;
    const waiting = new Set(links.filter(waitsForPerson).map((entry) => entry.id));
    const missing = new Set(ids);
    for (const id of unlistedReads.keys()) if (!missing.has(id)) unlistedReads.delete(id);
    const longestUnread = ids.toSorted(
      (a, b) => (unlistedReads.get(a) ?? 0) - (unlistedReads.get(b) ?? 0),
    );
    const due = [
      ...longestUnread.filter((id) => waiting.has(id)).slice(0, MAX_UNLISTED_WAITING_READS),
      ...longestUnread.filter((id) => !waiting.has(id)).slice(0, MAX_UNLISTED_READS),
    ];
    for (const id of due) unlistedReads.set(id, pass);
    return yield* readUnlisted(due);
  });

  const missingFrom = (listed: ReadonlyArray<AgentdTaskRow>, open: ReadonlyArray<Link>) => {
    const listedIds = new Set(listed.map((row) => row.id));
    return [...new Set(open.map((entry) => entry.id))].filter((id) => !listedIds.has(id));
  };

  const settle = Effect.fn("ThreadTasks.settle")(function* (listed: ReadonlyArray<AgentdTaskRow>) {
    const missing = missingFrom(
      listed,
      links.filter((entry) => !entry.ended),
    );
    const read = missing.length === 0 ? [] : yield* unlisted(missing);
    const byId = new Map([...listed, ...read.map(({ row }) => row)].map((row) => [row.id, row]));
    const details = new Map<string, WaitDetails>(read.map(({ row, task }) => [row.id, task]));
    latest = { rows: byId, details };
    yield* tellRefused(byId, details);
    // After a refusal's turn is queued, so the wait shows once it has said what to do.
    yield* noteRefusals();
    yield* reviewHeld(byId);
  });

  // Engine's list alone, and the ends it shows. The poll and a wake can both be here, as each end is
  // marked once: neither waits for what the other reads of single tasks.
  const readListed = Effect.gen(function* () {
    yield* relinkMarked().pipe(
      Effect.catchCause((cause) => Effect.logDebug("waiting threads not linked", { cause })),
    );
    if (!hasOpen()) return null;
    const listed = Option.getOrElse(
      yield* bridge.subscribeTasks.pipe(Stream.take(1), Stream.runHead),
      () => [],
    );
    yield* endFrom(listed);
    return listed;
  });

  // Engine's list is read only while a thread waits on a task, and also with no client open: the
  // thread is to go on by itself. Engine's watchdog keeps cloud jobs' states current.
  const checking = yield* Semaphore.make(1);
  const checkEnds = Effect.gen(function* () {
    const listed = yield* readListed;
    // A wait written before a restart is cleared also when no task is open any more.
    if (listed === null) {
      latest = null;
      yield* noteRefusals();
      return yield* reviewHeld(new Map());
    }
    yield* settle(listed);
  }).pipe(
    checking.withPermits(1),
    Effect.catchCause((cause) => Effect.logDebug("thread task check failed", { cause })),
    Effect.withSpan("ThreadTasks.checkEnds"),
  );
  const checkTasks = watchLost().pipe(
    Effect.catchCause((cause) => Effect.logWarning("lost hand-offs not checked", { cause })),
    Effect.andThen(checkEnds),
  );
  // Apart from the ends: Engine can take a minute to list approvals, and neither a wake nor the next
  // poll waits for that. While one read is still out, another is not started.
  const reviewing = yield* Semaphore.make(1);
  const checkWaits = readWaits().pipe(
    Effect.catchCause((cause) => Effect.logDebug("thread task waits not read", { cause })),
    reviewing.withPermitsIfAvailable(1),
    Effect.asVoid,
  );
  const check: ThreadTasks["Service"]["check"] = checkTasks.pipe(
    Effect.andThen(checkWaits),
    Effect.withSpan("ThreadTasks.check"),
  );

  const endedLately = (threadId: ThreadId) =>
    DateTime.now.pipe(
      Effect.map(
        (now) =>
          DateTime.toEpochMillis(now) - (endedAt.get(threadId) ?? -Infinity) < ABSORB_WAKE_MS,
      ),
    );

  /** Reads whether a task of this thread ended, and of single tasks only its own, the newest first. */
  const readThreadEnds = Effect.fn("ThreadTasks.readThreadEnds")(function* (threadId: ThreadId) {
    const listed = yield* readListed;
    if (listed === null || (yield* endedLately(threadId))) return;
    const open = links.filter((entry) => entry.threadId === threadId && !entry.ended);
    yield* Effect.forEach(
      missingFrom(listed, open).toReversed().slice(0, MAX_UNLISTED_WAITING_READS),
      (id) =>
        readUnlisted([id]).pipe(
          Effect.andThen(endedLately(threadId)),
          // The first end answers the wake: failing stops the other reads.
          Effect.flatMap((ended) => (ended ? Effect.fail("ended" as const) : Effect.void)),
        ),
      { concurrency: 2, discard: true },
    ).pipe(Effect.ignore);
  });

  // A wake with no background work of its own, in a thread whose task just ended, is Engine's note
  // of that end: the thread's turn with the result is the one it gets. The note can come before
  // the poll reads the end, so a thread still waiting on a task reads Engine now.
  const absorbsWake = Effect.fn("ThreadTasks.absorbsWake")(function* (threadId: ThreadId) {
    if (yield* endedLately(threadId)) return true;
    if (!links.some((link) => link.threadId === threadId && !link.ended)) return false;
    // Also when the time is up: another pass can have found the end and be starting its turn.
    yield* readThreadEnds(threadId).pipe(
      Effect.timeoutOption(ABSORB_READ_TIMEOUT),
      Effect.catchCause((cause) => Effect.logDebug("thread task ends not read", { cause })),
    );
    return yield* endedLately(threadId);
  });
  const wakes = yield* Effect.serviceOption(ThreadTaskWakes);
  if (Option.isSome(wakes)) yield* wakes.value.answer(absorbsWake);

  const watch: Effect.Effect<never> = Effect.sleep(POLL_INTERVAL).pipe(
    Effect.andThen(checkTasks.pipe(Effect.withSpan("ThreadTasks.poll"))),
    Effect.andThen(Effect.forkIn(checkWaits, scope)),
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

  // Refused before anything is written: a folder with untracked or ignored files where the job adds
  // a file, or such a file where it adds a folder.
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

  // An uploaded job's own commits go onto the working tree as uncommitted changes: a 3-way apply
  // into a scratch index holding the working tree, then onto the files only when all of it applied
  // (writeResult). HEAD, the branch and the index stay.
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
        if (!changed.ok) return conflict([]);
        const changes = patchChanges(changed.stdout);
        // A file the job adds that is here already, untracked or ignored, is refused, not replaced.
        const blocked = yield* blockedPaths(
          cwd,
          changes.filter((change) => change.before === null).map((change) => change.path),
          new Set(changes.filter((change) => change.after === null).map((change) => change.path)),
        );
        if (blocked.length > 0) return conflict(blocked);
        const written = yield* writeResult({
          fs,
          path: pathService,
          git: (args, options) => git(cwd, args, options),
          cwd,
          changes,
          stage: dir,
          env: scratch,
        });
        if (written.outcome === "left")
          return yield* commandError(
            `Applying the task's changes failed partway. These files were left as they are now: ${written.left.join(", ")}. Check this checkout's changes before going on.`,
          );
        if (written.outcome === "conflict") return conflict(written.conflicts);
        return { outcome: "applied", branch } as const;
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
      Effect.andThen(noteAttempt(event)),
      Effect.andThen(noteArchive(event)),
      Effect.catchCause((cause) => Effect.logWarning("thread task link failed", { cause })),
      Effect.andThen(
        linkTurnOffers(event).pipe(
          Effect.catchCause((cause) => Effect.logWarning("turn offers not settled", { cause })),
        ),
      ),
    );

  return { start, handle, check, link, pullBranch } satisfies ThreadTasks["Service"];
});

export const layer = Layer.effect(ThreadTasks, make);
