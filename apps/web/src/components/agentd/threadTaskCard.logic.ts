import type {
  AgentdProgressEvent,
  AgentdTask,
  AgentdTaskChanges,
  AgentdTaskRow,
} from "@t3tools/contracts/agentd";
import type { LibraosCloudRoute } from "@t3tools/contracts/libraosGateway";
import type { AgentdHandoffOffer } from "@t3tools/shared/agentdHandoffOffer";
import {
  isFailedCheck,
  isUntrustedProblem,
  threadTaskEnded,
  threadTaskRefusedStart,
  threadTaskWait,
  waitsForParentTask,
} from "@t3tools/shared/agentdThreadTask";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { isFinishedAgentdTask } from "./backgroundTasks.logic";
import type { Placement } from "./cloudRouting.logic";

// The task card a thread shows for each task it handed to a worker: where it runs and why, what it
// is doing, and the one-click fix for a fallback or a start that failed.

export type ThreadTaskPhase =
  | "starting"
  | "not-started"
  | "running"
  | "waiting"
  | "stopped"
  | "ended";

type Row = Pick<
  AgentdTaskRow,
  | "state"
  | "workerState"
  | "workerRunning"
  | "runsOn"
  | "cloudState"
  | "a2aState"
  | "placement"
  | "routeReason"
>;
type Details = Pick<
  AgentdTask,
  | "parked"
  | "note"
  | "startProblem"
  | "startProblemCode"
  | "budgetState"
  | "waitingFor"
  | "workerTool"
  | "created"
  | "verdict"
  | "workedOn"
>;

/** The row of a task Engine no longer lists, from its own record. */
export function statusFromTask(task: AgentdTask): AgentdTaskRow {
  return {
    id: task.id,
    title: task.title,
    state: task.state,
    workerState: task.workerState,
    workerRunning: task.workerRunning ?? false,
    workerTool: task.workerTool,
    workerName: null,
    workerCwd: task.startFolder ?? null,
    runsOn: task.runsOn,
    project: task.project,
    issue: null,
    started: task.started,
    branch: task.branch,
    updated: task.updated,
    cloudState: task.cloud?.state ?? null,
    a2aState: task.a2aState ?? null,
    cloudUsd: task.cloud?.totalUsd ?? null,
    ...(task.placement === undefined ? {} : { placement: task.placement }),
    ...(task.routeReason === undefined ? {} : { routeReason: task.routeReason }),
  };
}

/** How long an offered task may wait for its worker before the card says it didn't start. */
const START_GRACE_MS = 2 * 60 * 1000;

/**
 * not-started: offered here with no worker after the grace, or at once when Engine says why it
 * didn't start. stopped: offered again after a worker claimed it, left changes or failed its check,
 * so Retry would drop its work. waiting: a worker waits for a person.
 */
export function threadTaskPhase(
  row: Row | null,
  details: Details | null,
  nowMs: number = Number.NaN,
  approvalPending = false,
): ThreadTaskPhase {
  if (row === null) return "starting";
  if (isFinishedAgentdTask(row.state) || threadTaskEnded(row)) return "ended";
  if (threadTaskWait(row, details, approvalPending) !== null) return "waiting";
  if (row.runsOn !== "cloud" && row.state === "offered" && !row.workerRunning) {
    if (details?.workedOn === true || isFailedCheck(details?.verdict?.check)) return "stopped";
    const waited = nowMs - Date.parse(details?.created ?? "");
    return details?.parked !== undefined ||
      details?.startProblem !== undefined ||
      row.workerState === "gone" ||
      waited > START_GRACE_MS
      ? "not-started"
      : "starting";
  }
  return "running";
}

/** Why a task didn't start, in Engine's words: an older Engine has them only in the task's note. */
export function threadTaskStartProblem(
  details: Pick<AgentdTask, "parked" | "startProblem" | "note" | "queueBlock"> | null,
): string | null {
  return details?.parked ?? details?.startProblem ?? details?.note ?? details?.queueBlock ?? null;
}

/**
 * A start that failed here, for the Background tasks row: refused with a reason, or the card's own
 * not-started. Not one the row already explains (parked, for someone else), nor one stopped at its
 * budget or whose worker Engine still looks for.
 */
export function isFailedStart(
  row: Row,
  details: Details & Pick<AgentdTask, "queuePickup">,
): boolean {
  return (
    threadTaskRefusedStart(row, details) ||
    (threadTaskPhase(row, details) === "not-started" &&
      details.parked === undefined &&
      details.queuePickup === undefined &&
      details.budgetState !== "stopped" &&
      row.workerState !== "suspect")
  );
}

/** A stopped task's failing check, its first line; null when its worker stopped with none failed. */
export function threadTaskFailedCheck(check: string | null | undefined): string | null {
  if (check == null || !isFailedCheck(check)) return null;
  return (check.split(/\r?\n/, 1)[0] ?? check).trim();
}

/** Where the task runs and why: Engine's offer answer first, then the task as Engine lists it. */
export function threadTaskPlacement(
  offer: AgentdHandoffOffer,
  row: Pick<AgentdTaskRow, "placement" | "routeReason" | "runsOn"> | null,
  route: Pick<LibraosCloudRoute, "funding"> | null,
): Placement | null {
  const placement =
    offer.placement ??
    row?.placement ??
    (row?.runsOn === "cloud" ? "cloud" : row?.runsOn === "local" ? "local" : undefined);
  if (placement === undefined) return null;
  if (placement === "cloud") return { placement, reason: null, funding: route?.funding ?? null };
  const reason = offer.routeReason ?? row?.routeReason ?? null;
  // Not connected on GitHub, it simply runs here: Settings → Workers is where to connect it.
  if (reason === "github_not_ready") return { placement, reason: null, funding: null };
  return { placement, reason: (reason as Placement["reason"]) ?? null, funding: null };
}

export type ThreadTaskFix =
  | { readonly kind: "upgrade"; readonly url: string }
  | { readonly kind: "buy-credits"; readonly url: string | null }
  | { readonly kind: "overage"; readonly url: string }
  | { readonly kind: "set-up-cloud" }
  | { readonly kind: "trust-folder" }
  | { readonly kind: "install-agent" }
  | { readonly kind: "retry" }
  | { readonly kind: "recheck" }
  | { readonly kind: "pull" };

export interface ThreadTaskFixInput {
  readonly phase: ThreadTaskPhase;
  readonly reason: string | null;
  /** A team member: the team's admin buys and raises, so no money buttons. */
  readonly member: boolean;
  readonly offer: AgentdHandoffOffer;
  readonly route: Pick<LibraosCloudRoute, "upgradeUrl" | "creditsUrl" | "overageUrl"> | null;
  /** Why a local start failed, as Engine wrote it. */
  readonly startProblem: string | null;
  /** Engine's code for that, when it sent one. */
  readonly startProblemCode?: string | undefined;
  /** Why the card's own Retry failed. */
  readonly retryError?: string | null;
  /** The task's check command, which a stopped task can run again. */
  readonly check?: string | null;
  /** The worker's branch, which a stopped task can bring into this checkout. */
  readonly branch?: string | null;
}

const NO_AGENT = /not (?:found|installed)|no such file|command not found|ENOENT/i;

/**
 * The buttons a card offers: the fallback's fix (section D of cloud-first routing), then Trust
 * and start or Retry for a task that never started, or Re-run check and Pull to local for one that stopped.
 */
export function threadTaskFixes(input: ThreadTaskFixInput): ThreadTaskFix[] {
  const { offer, route } = input;
  const fixes: ThreadTaskFix[] = [];
  const upgradeUrl = input.member ? undefined : (offer.upgradeUrl ?? route?.upgradeUrl);
  const creditsUrl = input.member ? undefined : (offer.creditsUrl ?? route?.creditsUrl);
  const overageUrl = input.member ? undefined : (offer.overageUrl ?? route?.overageUrl);
  switch (input.reason) {
    case "allowance_exhausted":
    case "plan_limit_reached":
      if (upgradeUrl) fixes.push({ kind: "upgrade", url: upgradeUrl });
      if (!input.member) fixes.push({ kind: "buy-credits", url: creditsUrl ?? null });
      if (overageUrl) fixes.push({ kind: "overage", url: overageUrl });
      break;
    case "no_credit":
    case "insufficient_credit":
      if (!input.member) fixes.push({ kind: "buy-credits", url: creditsUrl ?? null });
      break;
    case "not_signed_in":
      fixes.push({ kind: "set-up-cloud" });
      break;
  }
  if (input.phase === "not-started") {
    // Trust starts the task itself: no Retry beside it.
    if (
      isUntrustedProblem(input.startProblem, input.startProblemCode) ||
      isUntrustedProblem(input.retryError)
    )
      fixes.push({ kind: "trust-folder" });
    else if (!waitsForParentTask(input.startProblemCode)) {
      if (
        input.startProblemCode === undefined &&
        input.startProblem !== null &&
        NO_AGENT.test(input.startProblem)
      )
        fixes.push({ kind: "install-agent" });
      fixes.push({ kind: "retry" });
    }
  }
  if (input.phase === "stopped") {
    if (input.check) fixes.push({ kind: "recheck" });
    if (input.branch) fixes.push({ kind: "pull" });
  }
  return fixes;
}

/** A member's reason in the admin's words: their own share, or the team's pool. */
export function memberLimitKind(reason: string | null): "member_limit" | "team_pool" | null {
  if (reason === "member_limit") return "member_limit";
  return reason === "allowance_exhausted" ||
    reason === "plan_limit_reached" ||
    reason === "no_credit" ||
    reason === "insufficient_credit"
    ? "team_pool"
    : null;
}

/** "Name (email)", either alone, or null when Console named no admin. */
export function adminLabel(
  name: string | null | undefined,
  email: string | null | undefined,
): string | null {
  if (name && email) return `${name} (${email})`;
  return name || email || null;
}

/** Engine's phase of a run in words, or null for a phase this app does not know yet. */
export function progressPhaseLabel(phase: string, resolve: MessageResolver = m): string | null {
  switch (phase) {
    case "setup":
      return resolve(msg("Setting up"));
    case "agent":
      return resolve(msg("Working"));
    case "check":
      return resolve(msg("Running check"));
    case "fix":
      return resolve(msg("Fixing check failures"));
    case "push":
      return resolve(msg("Pushing"));
    case "done":
      return resolve(msg("Finishing"));
    default:
      return null;
  }
}

/** One step as the card shows it: "Running check · go test ./...", or the text alone. */
export function progressLine(event: AgentdProgressEvent, resolve: MessageResolver = m): string {
  const phase = progressPhaseLabel(event.phase, resolve);
  return phase === null ? event.text : `${phase} · ${event.text}`;
}

/** The newest of the steps the card holds, by Engine's sequence number. */
export function latestProgress(
  ...events: ReadonlyArray<AgentdProgressEvent | null | undefined>
): AgentdProgressEvent | null {
  return events.reduce<AgentdProgressEvent | null>(
    (latest, event) =>
      event != null && (latest === null || event.seq > latest.seq) ? event : latest,
    null,
  );
}

/**
 * The line under a running task's state, from Engine's latest step: none once the task ended,
 * and none from an Engine that summarises no steps, so the card stays as it was.
 */
export function threadTaskProgressLine(
  phase: ThreadTaskPhase,
  latest: AgentdProgressEvent | null,
  resolve: MessageResolver = m,
): string | null {
  return phase === "ended" || latest === null ? null : progressLine(latest, resolve);
}

/** A finished task's changes, when Engine counted any. */
export function threadTaskChanges(
  phase: ThreadTaskPhase,
  task: Pick<AgentdTask, "changes"> | null,
): AgentdTaskChanges | null {
  const changes = task?.changes;
  return phase === "ended" && changes !== undefined && changes.files > 0 ? changes : null;
}
