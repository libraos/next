import {
  AGENTD_MAX_WORKERS_LIMIT,
  type AgentdCloudSetup,
  type AgentdDoctorCheck,
  type AgentdRunTasksOn,
  type AgentdStatus,
  type AgentdTaskRow,
  type AgentdWorkerTool,
} from "@t3tools/contracts";
import { parseCompletionStatus } from "@t3tools/shared/orchestrationV2AutoContinuation";

import type { taskBranchProblem } from "./startTask.logic";

/** What the sidebar indicator says; `unknown` until agentd first answers, so nothing spins. */
export type AgentdIndicatorState = "unknown" | "not-installed" | "not-set-up" | "attention" | "on";

/** agentd's own answer, kept while a later read is slow or fails. */
export function agentdIndicatorState(
  status: Pick<AgentdStatus, "setUp" | "ok"> | null,
  failureTag: string | null,
): AgentdIndicatorState {
  if (status !== null) {
    if (!status.setUp) return "not-set-up";
    return status.ok ? "on" : "attention";
  }
  if (failureTag === "AgentdNotFoundError") return "not-installed";
  return failureTag === null ? "unknown" : "attention";
}

/** The doctor check that says whether a worker tool can reach a model: its login, or opencode's gateway. */
const WORKER_SIGN_IN_CHECK = {
  claude: "claude-login",
  codex: "codex-login",
  opencode: "opencode-worker",
  pi: "pi",
  antigravity: "antigravity-gateway",
} as const satisfies Record<AgentdWorkerTool, string>;

const SIGN_IN_CHECKS = new Set<string>(Object.values(WORKER_SIGN_IN_CHECK));

// The checks `agentd connect <tool>` writes right again (agentd's connectFixes, internal/agentd/doctor.go).
const CONNECT_FIXES = new Map<string, AgentdWorkerTool>([
  ["claude-mcp", "claude"],
  ["claude-hooks", "claude"],
  ["claude-approval", "claude"],
  ["codex-mcp", "codex"],
  ["codex-approval", "codex"],
  ["opencode-mcp", "opencode"],
  ["pi-mcp", "pi"],
]);

/** The tool whose `connect` fixes this check, or null when connect does not fix it. */
export function connectFixFor(checkId: string): AgentdWorkerTool | null {
  return CONNECT_FIXES.get(checkId) ?? null;
}

// What this machine's Engine needs to place a task anywhere: it runs `workspace new` or submits the
// cloud job itself. Its worker tools, sign-ins, limits and worktrees serve only local workers.
const ENGINE_CHECKS = new Set(["binary", "config", "ledger", "ledger-format"]);

/**
 * Whether a check stops a worker on this machine. A worker's login and connect checks are its own:
 * only those of the worker that would run count. Sign-ins are judged apart, as `sign-in`.
 */
function blocksLocalWorker(check: AgentdDoctorCheck, worker: AgentdWorkerTool | null): boolean {
  if (check.status !== "fail" || SIGN_IN_CHECKS.has(check.id)) return false;
  const owner = connectFixFor(check.id);
  // Engine gives managed Pi runs their own MCP config; the interactive registration is separate.
  return owner === null || (owner === worker && check.id !== "pi-mcp");
}

/**
 * The failing check the machine's status line names: one that stops the default worker first;
 * else one only another worker (or interactive Pi) needs, with `needed` false so it is not
 * worded as the reason workers cannot start.
 */
export function machineFailingCheck(
  status: Pick<AgentdStatus, "checks" | "defaultWorker">,
): { readonly check: AgentdDoctorCheck; readonly needed: boolean } | null {
  const worker = status.defaultWorker ?? null;
  const signIn = worker === null ? null : WORKER_SIGN_IN_CHECK[worker];
  const needed = status.checks.find(
    (check) => blocksLocalWorker(check, worker) || (check.status === "fail" && check.id === signIn),
  );
  if (needed) return { check: needed, needed: true };
  const other = status.checks.find((check) => check.status === "fail");
  return other ? { check: other, needed: false } : null;
}

// Engine gives this no code of its own: check `git` also fails when git is missing, and only the
// start of its text (checkGit, internal/agentd/doctor.go) tells the two apart.
const NO_GIT_IDENTITY = /^git has no user\.(?:name|email)\b/;

/** The one check that fails is Git's missing name or email: workers commit with them, chats don't. */
export function onlyGitIdentityMissing(checks: ReadonlyArray<AgentdDoctorCheck>): boolean {
  const [check, another] = checks.filter((candidate) => candidate.status === "fail");
  return another === undefined && check?.id === "git" && NO_GIT_IDENTITY.test(check.detail ?? "");
}

// No code for this either: how Engine's text starts when the thing was never there (checkClient,
// checkGit and checkWatchdogService, internal/agentd). A tool that is there but broken starts with
// its path, and a stopped service with its name. A Mac without Apple's command line tools has a
// stub for Git, which Engine reports as a Git with no name.
const NOT_SET_UP = new Map([
  ["claude", /^not found\b/],
  ["codex", /^not found\b/],
  ["git", /^git not found\b/],
  ["watchdog", /^no (?:LaunchAgent|task) /],
]);

/**
 * Checks fail, and each only because something background workers need was never set up here: a
 * coding tool, Git, or the service that starts them. Chats need none of it.
 */
export function onlyToolsNotSetUp(checks: ReadonlyArray<AgentdDoctorCheck>): boolean {
  const failing = checks.filter((check) => check.status === "fail");
  return (
    failing.length > 0 &&
    failing.every((check) => {
      const detail = check.detail ?? "";
      return (
        NOT_SET_UP.get(check.id)?.test(detail) === true ||
        (check.id === "git" && NO_GIT_IDENTITY.test(detail))
      );
    })
  );
}

/**
 * Where a task would run: a worker on this machine, Cloud Workers, a workspace's own Engine, or a
 * worker this machine's Engine starts on a person's SSH host (from this checkout).
 */
export type TaskPlacementKind = "local" | "cloud" | "workspace" | "ssh";

/** What a background worker needs before it starts, in the order they are checked. */
export type WorkerPrerequisite = "engine" | "sign-in" | "repository";

/**
 * "Background workers" readiness: the engine set up and healthy, the worker signed in, and the
 * project a git repository. Missing agentd Skills only warn. `check` is agentd's own, with its fix.
 */
export type WorkerReadiness =
  | { readonly kind: "unknown" }
  | { readonly kind: "ready"; readonly missingSkills: ReadonlyArray<string> }
  | {
      readonly kind: "setup-required";
      readonly missing: WorkerPrerequisite;
      readonly engine?: "not-installed" | "not-set-up";
      readonly worker?: AgentdWorkerTool | null;
      readonly check?: AgentdDoctorCheck;
    }
  /** Only on a Cloud workspace: its workers can't commit yet, and its chats work without it. */
  | { readonly kind: "setup-required"; readonly missing: "git-identity" }
  | {
      readonly kind: "setup-failed";
      readonly missing: "engine";
      readonly check?: AgentdDoctorCheck;
    };

export function workerReadiness(input: {
  readonly engine: AgentdIndicatorState;
  readonly status: Pick<AgentdStatus, "checks" | "defaultWorker" | "missingSkills"> | null;
  /** The worker a task would run; the default worker when the person chose none. */
  readonly worker?: AgentdWorkerTool | null;
  /**
   * Cloud Workers, a workspace and an SSH host run their own worker with their own model access,
   * so this machine's worker tools (their sign-in and registration) do not apply. Local by default.
   */
  readonly placement?: TaskPlacementKind;
  /** This machine is a Cloud workspace, which has no Git identity until a checkout sets one. */
  readonly onCloud?: boolean;
  /** Undefined with no project open; null while its git status is unknown. */
  readonly isRepo: boolean | null | undefined;
}): WorkerReadiness {
  const { engine, status } = input;
  const local = (input.placement ?? "local") === "local";
  if (engine === "unknown") return { kind: "unknown" };
  if (engine === "not-installed" || engine === "not-set-up")
    return { kind: "setup-required", missing: "engine", engine };
  if (status === null) return { kind: "setup-failed", missing: "engine" };
  const worker = input.worker ?? status.defaultWorker ?? null;
  const failing = status.checks.find((check) =>
    local
      ? blocksLocalWorker(check, worker)
      : check.status === "fail" && ENGINE_CHECKS.has(check.id),
  );
  if (failing && input.onCloud === true && onlyGitIdentityMissing(status.checks))
    return { kind: "setup-required", missing: "git-identity" };
  if (failing) return { kind: "setup-failed", missing: "engine", check: failing };
  if (local) {
    if (worker === null) return { kind: "setup-required", missing: "sign-in", worker };
    // An agentd without the check cannot say; it refuses the worker itself if it cannot sign in.
    const signIn = status.checks.find((check) => check.id === WORKER_SIGN_IN_CHECK[worker]);
    if (signIn !== undefined && signIn.status !== "pass")
      return { kind: "setup-required", missing: "sign-in", worker, check: signIn };
  }
  // A workspace's worker runs in the workspace's own checkout, whatever this folder is.
  const isRepo = input.placement === "workspace" ? true : input.isRepo;
  if (isRepo === false) return { kind: "setup-required", missing: "repository" };
  if (isRepo === null) return { kind: "unknown" };
  const skillsApply = local && worker === (status.defaultWorker ?? null);
  return { kind: "ready", missingSkills: skillsApply ? (status.missingSkills ?? []) : [] };
}

/** A worker on this machine, a team node or the cloud is working on this project now. */
export function projectHasRunningWorker(
  rows: ReadonlyArray<AgentdTaskRow>,
  belongs: (row: AgentdTaskRow) => boolean,
): boolean {
  return rows.some(
    (row) =>
      (row.workerRunning || (row.runsOn !== "local" && row.state === "claimed")) && belongs(row),
  );
}

export const OFFER_AFTER_MS = 5 * 60_000;

/** The turn has run for five minutes, or the person sent a message while it ran. */
export function workerOfferSignal(input: {
  readonly running: boolean;
  readonly startedAtMs: number | null;
  readonly nowMs: number;
  readonly sentWhileRunning: boolean;
}): boolean {
  if (!input.running) return false;
  if (input.sentWhileRunning) return true;
  return input.startedAtMs !== null && input.nowMs - input.startedAtMs >= OFFER_AFTER_MS;
}

/**
 * Whether a Code thread offers "Hand this to a worker", and where the worker would run. A local
 * worker needs a named branch (on main agentd gives it a new branch in its own worktree); on a
 * detached head the offer names Cloud Workers if the account is linked, else it does not show.
 */
export function workerOffer(input: {
  readonly suggestWorkers: boolean;
  readonly dismissedInThread: boolean;
  readonly signal: boolean;
  readonly codeThread: boolean;
  readonly agentdSetUp: boolean;
  /** Null until the checkout's git status is known. */
  readonly branch: ReturnType<typeof taskBranchProblem> | null | undefined;
  readonly workerRunning: boolean;
  readonly cloudLinked: boolean;
}): AgentdRunTasksOn | "local-or-cloud" | null {
  if (!input.suggestWorkers || input.dismissedInThread || !input.signal) return null;
  if (!input.codeThread || !input.agentdSetUp || input.workerRunning) return null;
  if (input.branch === undefined || input.branch === "not-repo") return null;
  if (input.branch === "detached") return input.cloudLinked ? "cloud" : null;
  if (input.branch === "protected" && input.cloudLinked) return "local-or-cloud";
  return "local";
}

/**
 * The "Try a worker" card: while agentd is healthy, in a Code thread in a git project, until the
 * person hides it for this run or chooses Never show again for the environment.
 */
export function showFirstTaskCard(input: {
  readonly neverShowAgain: boolean;
  readonly hiddenThisSession: boolean;
  readonly codeThread: boolean;
  readonly agentdOn: boolean;
  readonly isRepo: boolean | undefined;
}): boolean {
  if (input.neverShowAgain || input.hiddenThisSession) return false;
  return input.codeThread && input.agentdOn && input.isRepo === true;
}

/** The budget Hand to a worker fills when agentd has no estimate, from Settings → Workers. */
export function parseDefaultBudget(budget: string): { minutes: number; dollars: number } | null {
  const match = /^(\d{1,4})m,\$(\d{1,4}(?:\.\d{1,2})?)$/.exec(budget);
  if (!match) return null;
  return { minutes: Number(match[1]), dollars: Number(match[2]) };
}

/**
 * Whether to offer linking the LibraOS account: only when this agentd has Cloud Workers and no
 * account key yet. Null until agentd answers, so a linked account never sees the step.
 */
export function offerAccountLink(
  account: Pick<AgentdCloudSetup, "supported" | "problem" | "unreachable"> | null | undefined,
): boolean | null {
  if (account === null || account === undefined || account.unreachable === true) return null;
  return account.supported && account.problem === "setup";
}

const GIB = 1024 ** 3;

/**
 * LibraOS Engine's default local worker limit: half the performance cores (all cores / 3 where
 * they are not told apart), at most one per 16 GB of memory, never below 4. A machine sold as
 * 32 GB reports a little less, hence the 2 GiB.
 */
export function suggestedMaxWorkers(hardware: {
  readonly cpuCount: number;
  readonly performanceCores?: number | undefined;
  readonly memoryBytes?: number | undefined;
}): number {
  const byCores =
    hardware.performanceCores !== undefined && hardware.performanceCores > 0
      ? Math.floor(hardware.performanceCores / 2)
      : Math.floor(Math.max(hardware.cpuCount, 1) / 3);
  const byMemory =
    hardware.memoryBytes !== undefined && hardware.memoryBytes > 0
      ? Math.floor((hardware.memoryBytes + 2 * GIB) / (16 * GIB))
      : byCores;
  return Math.min(AGENTD_MAX_WORKERS_LIMIT, Math.max(4, Math.min(byCores, byMemory)));
}

/** A typed local worker limit, or null when it is not a whole number agentd takes. */
export function parseMaxWorkers(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const max = Number(trimmed);
  return max >= 1 && max <= AGENTD_MAX_WORKERS_LIMIT ? max : null;
}

/**
 * The offer under a finished turn whose status line says work is left: hand it to a worker here
 * or in Cloud Workers, or keep it in the chat. Only the thread's latest turn, once it is idle.
 */
export function remainingWorkOffer(input: {
  /** The turn's final assistant message as stored, status line included. */
  readonly finalMessage: string;
  readonly latestTurn: boolean;
  readonly turnRunning: boolean;
  readonly awaitingUser: boolean;
  readonly suggestWorkers: boolean;
  readonly agentdSetUp: boolean;
  readonly canStartTask: boolean;
  readonly hasWorkingDirectory: boolean;
  readonly dismissed: boolean;
  readonly cloudLinked: boolean;
}): { readonly remaining: string; readonly cloud: boolean } | null {
  if (!input.latestTurn || input.turnRunning || input.awaitingUser || input.dismissed) return null;
  if (!input.suggestWorkers || !input.agentdSetUp || !input.canStartTask) return null;
  if (!input.hasWorkingDirectory) return null;
  const status = parseCompletionStatus(input.finalMessage);
  if (status?.type !== "remaining") return null;
  return { remaining: status.detail, cloud: input.cloudLinked };
}
