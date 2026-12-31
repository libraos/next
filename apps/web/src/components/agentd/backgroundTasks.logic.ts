import type {
  AgentdApproval,
  AgentdTask,
  AgentdTaskRow,
  AgentdTaskVerdict,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RepositoryIdentity } from "@t3tools/contracts/environment";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2RefusedTask,
} from "@t3tools/contracts/orchestrationV2";
import {
  refusedTaskWaitKind,
  refusedTaskWaitKindOf,
  type RefusedTaskWaitKind,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { msg, plural, part } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { randomUUID } from "../../lib/utils";
import { budgetDollarLimit, budgetMinutes } from "./startTask.logic";

function comparablePath(path: string): string {
  const slashed = path.replaceAll("\\", "/").replace(/\/+$/u, "");
  // Windows paths compare without case; a drive letter or a UNC prefix marks one.
  return /^([A-Za-z]:|\/\/)/u.test(slashed) ? slashed.toLowerCase() : slashed;
}

/**
 * Whether a task belongs to a project: its checkout is the project's folder or inside it,
 * else (no checkout reported) its agentd project names the project's repository.
 */
export function agentdTaskBelongsToProject(
  task: Pick<AgentdTaskRow, "workerCwd" | "project">,
  workspaceRoot: string | null,
  repository: string | null,
): boolean {
  if (task.workerCwd && workspaceRoot) {
    const cwd = comparablePath(task.workerCwd);
    const root = comparablePath(workspaceRoot);
    return cwd === root || cwd.startsWith(`${root}/`);
  }
  return repository !== null && task.project?.toLowerCase() === repository;
}

/**
 * A git checkout in the environment whose origin is the cloud task's GitHub repository, where its
 * branch can be fetched and compared; null when none is, such as a folder workspace without git.
 */
export function cloudReviewCheckout(
  projects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly workspaceRoot: string;
    readonly repositoryIdentity?: RepositoryIdentity | null | undefined;
    readonly archivedAt?: string | null | undefined;
  }>,
  environmentId: EnvironmentId,
  repository: string | null,
): string | null {
  if (repository === null) return null;
  const wanted = `github.com/${repository.toLowerCase()}`;
  const match = projects.find((project) => {
    const identity = project.repositoryIdentity;
    if (project.environmentId !== environmentId || !identity || project.archivedAt) return false;
    // The origin decides, as for the cloud offer: a fork's identity may name its upstream.
    return (identity.origin?.canonicalKey ?? identity.canonicalKey).toLowerCase() === wanted;
  });
  return match?.workspaceRoot ?? null;
}

declare module "@tanstack/react-router" {
  interface HistoryState {
    agentdTaskReveal?: string;
  }
}

const TASK_ANCHOR_PREFIX = "agentd-task-";

/** The location hash and element id that name one task's card in Background tasks. */
export function agentdTaskAnchor(id: string): string {
  return `${TASK_ANCHOR_PREFIX}${id}`;
}

/** Navigation to a task's card; a fresh reveal opens it again when the hash is already there. */
export function agentdTaskLink(id: string) {
  return { hash: agentdTaskAnchor(id), state: { agentdTaskReveal: randomUUID() } };
}

export function agentdTaskIdFromHash(hash: string): string | null {
  const anchor = hash.replace(/^#/, "");
  return anchor.startsWith(TASK_ANCHOR_PREFIX) && anchor.length > TASK_ANCHOR_PREFIX.length
    ? anchor.slice(TASK_ANCHOR_PREFIX.length)
    : null;
}

/** A wait as a thread's summary names it: the newest of its kind, by time and without its id. */
export interface RefusedWait {
  readonly kind: RefusedTaskWaitKind;
  readonly at: string;
}

export function refusedWaits(
  tasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>,
): ReadonlyArray<RefusedWait> {
  return tasks.flatMap((task) => {
    const kind = refusedTaskWaitKindOf(task);
    return kind !== undefined && task.needsUserActionAt !== undefined
      ? [{ kind, at: task.needsUserActionAt }]
      : [];
  });
}

/** The newest wait; missing trust goes first among equals. */
export function newestWait<Wait extends RefusedWait>(waits: ReadonlyArray<Wait>): Wait | undefined {
  return waits.toSorted(
    (left, right) =>
      right.at.localeCompare(left.at) ||
      Number(right.kind === "trust") - Number(left.kind === "trust"),
  )[0];
}

/** The tasks that wait for the person, for one kind of wait or (undefined) any. */
export function waitingTasks(
  tasks: ReadonlyArray<OrchestrationV2RefusedTask> | undefined,
  kind?: RefusedTaskWaitKind,
): ReadonlyArray<RefusedWait & { readonly id: string }> {
  return (tasks ?? [])
    .map((task) => ({ id: task.id, at: task.at, kind: refusedTaskWaitKind(task) }))
    .filter((task) => kind === undefined || task.kind === kind);
}

export function workerName(tool: string | null): string | null {
  switch (tool) {
    case "claude":
      return "Claude Code";
    case "codex":
      return "Codex";
    case "opencode":
      return "opencode";
    case "pi":
      return "Pi";
    default:
      return tool;
  }
}

export function isFinishedAgentdTask(state: string): boolean {
  return state === "done" || state === "delivered" || state === "cancelled" || state === "declined";
}

export function isQueuedAgentdTask(
  row: Pick<AgentdTaskRow, "state" | "workerRunning" | "workerState" | "runsOn" | "a2aState">,
): boolean {
  return (
    row.state === "offered" &&
    !row.workerRunning &&
    row.runsOn !== "cloud" &&
    !row.workerState &&
    (row.a2aState == null || row.a2aState === "submitted")
  );
}

function needsPerson(
  { a2aState, workerState }: Pick<AgentdTaskRow, "a2aState" | "workerState">,
  budgetState: string | null | undefined,
): boolean {
  return (
    a2aState === "auth-required" ||
    a2aState === "input-required" ||
    a2aState === "failed" ||
    workerState === "blocked" ||
    workerState === "waiting_answer" ||
    budgetState === "budget_exceeded"
  );
}

function isWaitingAgentdTask(
  row: Pick<AgentdTaskRow, "state" | "workerState" | "runsOn" | "a2aState">,
  budgetState?: string | null,
): boolean {
  return (
    row.runsOn !== "cloud" &&
    (needsPerson(row, budgetState) ||
      budgetState === "stopped" ||
      row.workerState === "stopped" ||
      row.workerState === "gone" ||
      row.state === "held" ||
      row.state === "checkpoint" ||
      row.state === "blocked")
  );
}

/** The pending approvals agentd holds for a task: those whose handoff is the task's id. */
export function agentdTaskApprovals<Approval extends Pick<AgentdApproval, "handoff">>(
  approvals: ReadonlyArray<Approval>,
  id: string,
): Approval[] {
  return approvals.filter((approval) => approval.handoff === id);
}

/** The ids of those tasks that wait on a pending approval: a worker panel's Needs approval. */
export function agentdTasksNeedingApproval(
  tasks: ReadonlyArray<Pick<AgentdTaskRow, "id">>,
  approvals: ReadonlyArray<Pick<AgentdApproval, "handoff">>,
): Set<string> {
  const asked = new Set(approvals.map((approval) => approval.handoff));
  return new Set(tasks.filter((task) => asked.has(task.id)).map((task) => task.id));
}

export type AgentdTaskSection = "running" | "queued" | "waiting" | "finished";

/** The Background tasks section a task is listed under; a pending approval needs a person. */
export function agentdTaskSection(
  status: Pick<
    AgentdTaskRow,
    "id" | "state" | "workerState" | "workerRunning" | "runsOn" | "a2aState"
  >,
  details: Pick<AgentdTask, "parked" | "budgetState"> | null,
  approvals: ReadonlyArray<Pick<AgentdApproval, "handoff">>,
): AgentdTaskSection {
  if (isFinishedAgentdTask(status.state)) return "finished";
  if (
    details?.parked ||
    isWaitingAgentdTask(status, details?.budgetState) ||
    (status.runsOn !== "cloud" && agentdTaskApprovals(approvals, status.id).length > 0)
  ) {
    return "waiting";
  }
  return isQueuedAgentdTask(status) ? "queued" : "running";
}

export function queuedAgentdTaskReason(
  worker: string | null,
  pickup?: AgentdTask["queuePickup"],
  resolve: MessageResolver = m,
): string {
  if (pickup === "recipient") return resolve(msg("Waiting for the recipient to pick up this task"));
  if (pickup === "remote") return resolve(msg("Waiting for a remote worker"));
  return worker === null
    ? resolve(msg("Won't start on its own: no agent chosen"))
    : resolve(msg`Waiting for a ${{ worker }} worker`);
}

export function queueBlockLabel(reason: string, resolve: MessageResolver): string {
  const details = reason.slice(reason.indexOf(":") + 1).trim();
  if (reason.startsWith("spec before code:")) {
    return resolve(msg`Needs a specification: ${{ details }}`);
  }
  if (reason.startsWith("project concurrency limit:")) {
    return resolve(msg`Reached the project’s concurrent task limit: ${{ details }}`);
  }
  if (reason.startsWith("person concurrency limit:")) {
    return resolve(msg`Reached the person’s concurrent task limit: ${{ details }}`);
  }
  return reason;
}

export function queuedAgentdTaskWait(
  created: string | null,
  now: number,
  resolve: MessageResolver = m,
): { label: string | null; long: boolean } {
  const elapsed = now - Date.parse(created ?? "");
  if (!Number.isFinite(elapsed)) return { label: null, long: false };
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const long = elapsed > day;
  if (elapsed >= day) {
    return {
      label: resolve(
        msg`Queued for ${plural({ count: Math.floor(elapsed / day) }, { one: part`${{ count: Math.floor(elapsed / day) }} day`, other: part`${{ count: Math.floor(elapsed / day) }} days` })}`,
      ),
      long,
    };
  }
  if (elapsed >= hour) {
    return {
      label: resolve(
        msg`Queued for ${plural({ count: Math.floor(elapsed / hour) }, { one: part`${{ count: Math.floor(elapsed / hour) }} hour`, other: part`${{ count: Math.floor(elapsed / hour) }} hours` })}`,
      ),
      long,
    };
  }
  if (elapsed >= minute) {
    return {
      label: resolve(
        msg`Queued for ${plural({ count: Math.floor(elapsed / minute) }, { one: part`${{ count: Math.floor(elapsed / minute) }} minute`, other: part`${{ count: Math.floor(elapsed / minute) }} minutes` })}`,
      ),
      long,
    };
  }
  return { label: resolve(msg("Queued for less than a minute")), long };
}

export function runningAgentdTaskLabel(
  row: Pick<AgentdTaskRow, "state" | "workerState" | "workerRunning" | "a2aState">,
  budgetState: string | null,
  resolve: MessageResolver = m,
): string {
  const { state, workerState, workerRunning } = row;
  if (needsPerson(row, budgetState)) {
    return resolve(msg("Waiting for a person"));
  }
  if (workerState === "gone") return resolve(msg("Worker exited"));
  if (workerState === "stopped" || budgetState === "stopped") return resolve(msg("Worker stopped"));
  if (workerRunning) return resolve(msg({ context: "status of background work" })`Running`);
  // Engine missed the worker once and looks again; nobody is asked anything yet.
  if (workerState === "suspect") return resolve(msg("Checking the worker…"));
  if (state === "blocked") return resolve(msg("Waiting for other tasks"));
  if (state === "offered") return resolve(msg({ context: "status of background work" })`Queued`);
  if (state === "held" || state === "checkpoint")
    return resolve(msg({ context: "status of background work" })`On hold`);
  return resolve(msg({ context: "status of background work" })`Assigned`);
}

/** A check result Engine words as failed or timed out. */
export function isFailedCheck(check: string | null | undefined): boolean {
  return /^(?:failed|timed[_ ]out)(?=:|\s|$)/.test(check ?? "");
}

function isFailedAgentdTask(
  state: string,
  verdict: Pick<AgentdTaskVerdict, "check"> | null,
): boolean {
  return state === "declined" || isFailedCheck(verdict?.check);
}

/** An unfinished task whose worker exited or whose check failed: its check can be run again. */
export function isStuckAgentdTask(
  task: Pick<AgentdTask, "state" | "workerState" | "verdict" | "runsOn">,
): boolean {
  return (
    task.runsOn !== "cloud" &&
    !isFinishedAgentdTask(task.state) &&
    (task.workerState === "gone" || isFailedAgentdTask(task.state, task.verdict))
  );
}

export function finishedAgentdTaskLabel(
  state: string,
  verdict: Pick<AgentdTaskVerdict, "verdict" | "check"> | null,
  resolve: MessageResolver = m,
  /** A plan's root: its tasks have the checks, it runs none. */
  plan = false,
): string {
  if (state === "cancelled") return resolve(msg({ context: "result of background work" })`Stopped`);
  if (isFailedAgentdTask(state, verdict)) {
    return resolve(msg({ context: "result of background work" })`Failed`);
  }
  if (plan) return resolve(msg({ context: "result of background work" })`Finished`);
  if (verdict?.verdict === "verified") {
    return resolve(msg({ context: "result of background work" })`Verified`);
  }
  if (verdict === null) return resolve(msg("Result unavailable"));
  return resolve(msg({ context: "result of background work" })`Needs work`);
}

/**
 * What a finished task's check means for the person reading the card: unverified, or failed with
 * what failed. Engine's `next` is instructions for the agent waiting on the task, so the UI never
 * shows it. A passed check, or a task that ended without finishing, has no line.
 */
export function finishedAgentdTaskCheck(
  state: string,
  verdict: Pick<AgentdTaskVerdict, "verdict" | "check"> | null,
  resolve: MessageResolver = m,
): { readonly failed: boolean; readonly text: string; readonly failing: string | null } | null {
  if (verdict === null || verdict.verdict === "verified") return null;
  if (state !== "done" && state !== "delivered") return null;
  const check = verdict.check?.trim() ?? "";
  if (check === "" || /^no (?:check ran|run on record)/u.test(check)) {
    return { failed: false, text: resolve(msg("Not verified: no check ran")), failing: null };
  }
  if (!isFailedAgentdTask(state, verdict)) return null;
  const failing = /; failing: (.+?)(?:; revert test:|$)/su.exec(check)?.[1]?.trim();
  return { failed: true, text: resolve(msg("Check failed")), failing: failing || null };
}

const BUDGET_WARNING = 0.85;

export type AgentdTaskBudgetTone = "progress" | "warning" | "success" | "failure";

/**
 * How much of its budget a task has used: the larger of time and money, capped at all of it. It is
 * not how much of the work is done. A finished task fills the bar in its result's tone; a task
 * without a budget has none.
 */
export function agentdTaskBudgetUse(input: {
  readonly budget: string | null;
  readonly elapsedMs: number;
  readonly costUsd: number | null;
  readonly finished: boolean;
  readonly state: string;
  readonly verdict: Pick<AgentdTaskVerdict, "verdict" | "check"> | null;
  readonly budgetState: string | null;
}): { readonly fraction: number; readonly tone: AgentdTaskBudgetTone } | null {
  const minutes = budgetMinutes(input.budget);
  const dollars = budgetDollarLimit(input.budget);
  if (!minutes && !dollars) return null;
  if (input.finished) {
    const tone =
      input.state === "cancelled"
        ? "warning"
        : isFailedAgentdTask(input.state, input.verdict)
          ? "failure"
          : input.verdict?.verdict === "verified"
            ? "success"
            : "warning";
    return { fraction: 1, tone };
  }
  const fraction = Math.min(
    1,
    Math.max(
      minutes ? input.elapsedMs / (minutes * 60_000) : 0,
      dollars && input.costUsd !== null ? input.costUsd / dollars : 0,
    ),
  );
  const stopped = input.budgetState === "stopped" || input.budgetState === "budget_exceeded";
  return { fraction, tone: stopped || fraction >= BUDGET_WARNING ? "warning" : "progress" };
}

/** The agentd tasks a session command waits on or reads, e.g. `agentd handoff wait hof-…`. */
export function handoffIdsInCommand(command: string | undefined): readonly string[] {
  return [...new Set(command?.match(/\bhof-[0-9a-f]{6,}\b/gu) ?? [])];
}
