// A LibraOS Engine task offered from a thread, as the thread follows it: whether it has ended, and
// the fixed message that starts the thread's next turn when it does.

const FINISHED_STATES = new Set(["done", "delivered", "cancelled", "declined"]);
// A cloud job past these runs no more; Engine's own state follows at its next sync.
const CLOUD_FINAL_STATES = new Set([
  "completed",
  "failed",
  "failed_verification",
  "budget_exceeded",
  "cancelled",
  "settlement_conflict",
  "expired",
]);

export interface ThreadTaskStatus {
  readonly state: string;
  readonly workerState: string | null;
  readonly workerRunning: boolean;
  readonly runsOn: string;
  readonly cloudState?: string | null | undefined;
}

/**
 * The task has stopped working for the thread: it finished, its cloud job ended, or its local worker
 * exited or was stopped without finishing. Waiting for a person is not an end: its card asks. Nor is
 * a worker gone before it claimed the task (an untrusted folder): its card offers Retry.
 */
export function threadTaskEnded(task: ThreadTaskStatus): boolean {
  if (FINISHED_STATES.has(task.state)) return true;
  if (task.runsOn === "cloud") {
    return task.cloudState != null && CLOUD_FINAL_STATES.has(task.cloudState);
  }
  if (task.workerRunning) return false;
  return (
    task.workerState === "stopped" || (task.workerState === "gone" && task.state !== "offered")
  );
}

export interface ThreadTaskWaitDetails {
  readonly startProblem?: string | undefined;
  readonly startProblemCode?: string | undefined;
  readonly budgetState?: string | null | undefined;
  readonly takenOver?: boolean | undefined;
}

/**
 * Engine stopped its worker at the budget and starts it again once that is raised: "stopped" at a
 * minutes budget, "budget_exceeded" at a dollar cap. A stopped one a session took over has no worker
 * to resume.
 */
export function threadTaskBudgetSpent(details: ThreadTaskWaitDetails | null): boolean {
  return (
    details?.budgetState === "budget_exceeded" ||
    (details?.budgetState === "stopped" && details.takenOver !== true)
  );
}

/**
 * Engine refused to start it here and says why. It lists such a task as "blocked" and
 * "input-required" too, but no worker is there to answer. Only while offered, as the details can be
 * older than the row.
 */
export function threadTaskRefusedStart(
  task: Pick<ThreadTaskStatus, "state" | "workerRunning" | "runsOn">,
  details: ThreadTaskWaitDetails | null,
): boolean {
  return (
    task.runsOn !== "cloud" &&
    task.state === "offered" &&
    !task.workerRunning &&
    (details?.startProblemCode !== undefined || isUntrustedProblem(details?.startProblem))
  );
}

/** What a started task waits on a person for; `person` when Engine says no more than that. */
export type ThreadTaskWait = "budget" | "approval" | "worker" | "person";

/**
 * What a task that hasn't ended waits on a person for: more budget, an approval, or an answer to
 * its worker. Null while it waits for nobody, and for a refused start, which is told apart. The
 * task's card and the server's mark on the thread both go by this.
 */
export function threadTaskWait(
  task: ThreadTaskStatus & { readonly a2aState?: string | null | undefined },
  details: ThreadTaskWaitDetails | null,
  /** Engine lists a pending approval for it; its "auth-required" alone is no proof of one. */
  approvalPending: boolean,
): ThreadTaskWait | null {
  if (threadTaskEnded(task)) return null;
  const refusedStart = threadTaskRefusedStart(task, details);
  if (approvalPending && !refusedStart) return "approval";
  // Details read before the budget was raised can still say "stopped" while the worker runs again.
  if (threadTaskBudgetSpent(details) && !(details?.budgetState === "stopped" && task.workerRunning))
    return "budget";
  if (refusedStart) return null;
  if (task.a2aState === "auth-required") return "person";
  return task.workerState === "blocked" ||
    task.workerState === "waiting_answer" ||
    task.a2aState === "input-required"
    ? "worker"
    : null;
}

/** Engine's words for a check that ran and did not pass. */
export function isFailedCheck(check: string | null | undefined): boolean {
  return /^(?:failed|timed[_ ]out)(?=:|\s|$)/.test(check ?? "");
}

export interface ThreadTaskEnd {
  readonly id: string;
  readonly state: string;
  readonly runsOn: string;
  readonly verdict: string | null;
  /** The check's result, such as "passed" or "failed: …"; only its first word is sent. */
  readonly check: string | null;
  readonly branch: string | null;
  readonly costUsd: number | null;
}

export interface PlanTaskEnd extends ThreadTaskEnd {
  /** An earlier turn in this thread reported it. */
  readonly reported?: boolean;
}

const BRANCH = /^[\w./-]{1,200}$/;
const WORD = /^[a-z_]{1,40}/i;

const word = (value: string | null) => (value === null ? null : (WORD.exec(value)?.[0] ?? null));

/** The message below without what the task cost, for a team member, who sees no amounts. */
export const withoutThreadTaskCost = (prompt: string): string =>
  prompt.replaceAll(/, cost US\$\d+\.\d{2}(?=\))/g, "");

/** As `withoutThreadTaskCost` finds it: last in its brackets. */
const costFact = (usd: number | null): string[] =>
  usd === null || !Number.isFinite(usd) ? [] : [`cost US$${usd.toFixed(2)}`];

function endFacts(task: PlanTaskEnd): string {
  const verdict = word(task.verdict);
  const check = word(task.check);
  return [
    `state ${word(task.state) ?? "unknown"}`,
    task.runsOn === "cloud" ? "ran on a Cloud Worker" : "ran on this machine",
    ...(verdict === null ? [] : [`verdict ${verdict}`]),
    ...(check === null ? [] : [`check ${check}`]),
    ...(task.branch !== null && BRANCH.test(task.branch) ? [`branch ${task.branch}`] : []),
    ...(task.reported === true ? ["already reported"] : []),
    ...costFact(task.costUsd),
  ].join(", ");
}

/**
 * The turn's message. Only Engine's fixed words, the branch name and numbers go in: free text a
 * worker wrote could carry names from files and would reach the before-send hooks, so the agent
 * reads the rest itself with `handoff_show`.
 */
export function threadTaskEndPrompt(task: ThreadTaskEnd): string {
  return `The LibraOS Engine task ${task.id} you handed off from this thread has ended (${endFacts(task)}). Read it with \`handoff_show\`, then tell the user in a few plain lines what changed, whether its check passed, and what they can do next: Pull to local, Continue or Open pull request on the task's card, or ask you to fix what its check found. Reply in the language of the user's messages in this thread, not this note's. Show no task ids, branch names, commits or git commands, and give no git or push advice, unless the user asks for them. Only if it is the last of several tasks you handed off together, end with one table of them all, which may name branches: task, branch, check and own estimated cost, with a total row. Start no new task unless the user asks for one or agreed to one that waited for this.`;
}

/** The turn's message for a plan's tasks: one report with a table, not one turn for each task. */
export function threadPlanEndPrompt(plan: {
  readonly id: string;
  readonly ended: ReadonlyArray<PlanTaskEnd>;
  /** Tasks of the plan that have not ended. */
  readonly open: number;
  /** Engine's total for the whole plan, null when it has none. */
  readonly costUsd: number | null;
}): string {
  const { id, ended, open, costUsd } = plan;
  const count = ended.length + open;
  const facts = [`${count} ${count === 1 ? "task" : "tasks"}`, ...costFact(costUsd)].join(", ");
  const next =
    open === 0
      ? `Close the plan with \`handoff_done\` id=${id}; start no validator and deliver nothing.`
      : `${open === 1 ? "One task has" : `${open} tasks have`} not ended: say so, and leave the plan open.`;
  const known = ended.some(({ reported }) => reported === true)
    ? " You told the user of the tasks marked already reported in an earlier turn: keep them in the table, and present only the others as news."
    : "";
  return `LibraOS Engine tasks of the plan ${id} (${facts}) you handed off from this thread have ended:
${ended.map((task) => `- ${task.id} (${endFacts(task)})`).join("\n")}
${next} Read a task with \`handoff_show\` only when its check did not pass. Then answer the user with one table: each task by the name your plan gave it, its branch, its check's result and its estimated cost, then a row with the plan's total. Take the amounts from above, the total too, and add up none; "not known" where none is given.${known} The amounts are Engine's estimates so far: the last request can be priced a minute later, so call none final. Below it, one or two plain lines on what needs fixing, if anything, and what they can do next: Pull to local, Continue or Open pull request on each task's card. Reply in the language of the user's messages in this thread, not this note's. Show no task ids outside branch names, and give no git or push advice, unless the user asks for them. Start no new task unless the user asks for one.`;
}

const UNTRUSTED_CODE = "folder_not_trusted";
// An Engine from before its reason code (libraos/core#2262) says it only in words.
const UNTRUSTED =
  /\bClaude Code (?:does not|doesn['’]t|has not|hasn['’]t) trust(?:ed)?\b|\bworkspace not trusted\b|\bnot trusted for Claude Code\b|\b(?:folder_not_trusted|claude_untrusted)\b/i;

/**
 * Claude Code won't work in the folder until the person trusts it; no other kind of trust. Engine's
 * code decides when it sent one, its words only without.
 */
export function isUntrustedProblem(
  problem: string | null | undefined,
  code?: string | null,
): boolean {
  if (code != null) return code === UNTRUSTED_CODE;
  return problem != null && UNTRUSTED.test(problem);
}

/** It waits for the task it follows, so starting it again is refused until that one is dealt with. */
export function waitsForParentTask(code: string | null | undefined): boolean {
  return code === "parent_not_started" || code === "parent_closed";
}

/**
 * The turn's message when tasks this thread handed off were refused at start. As with an end, only
 * fixed words go in: Engine's reason can name folders, and the card's details show it.
 */
export function threadTaskRefusedPrompt(task: {
  readonly ids: ReadonlyArray<string>;
  readonly untrusted: boolean;
}): string {
  const one = task.ids.length === 1;
  const [subject, them, card] = one
    ? [`task ${task.ids[0]}`, "it", "the task's card"]
    : [`tasks ${task.ids.join(", ")}`, "them", "each task's own card"];
  const trust = `choose Trust and start on ${card} in the web or desktop app. That starts the task on that card${one ? "" : "; another may start by itself afterwards, and one whose card still waits needs its own Trust and start"}`;
  const [why, action] = task.untrusted
    ? [
        "Claude Code has not been allowed to work in this project's folder yet",
        "as for `folder_not_trusted`, unless its `parked` or `worker_note` now gives a different reason",
      ]
    : [
        "the worker could not be started",
        `open Details on ${card} in the web or desktop app to see what it needs`,
      ];
  return `The LibraOS Engine ${subject} you handed off from this thread did not start: ${why}. This note can be out of date, so before you write, read ${one ? "it" : "each of them"} with \`handoff_show\` and go by what that says now${one ? "" : ", task by task"}:
- Still offered with no worker running: no work has been done on it. Say that it has not started, correcting anything you said before, and what the user has to do. Take that from the reason it gives now, its \`not_started\`, which can differ from the one above: for \`folder_not_trusted\`, ${trust}; for any other \`reason_code\`, what its \`message\` says, not Trust and start. Without a \`not_started\`: ${action}. You cannot do this for them.
- A worker is running: say only that the work has started.
- Cancelled or expired: say that it will not run, and ask for nothing on its card.
- Done or failed: say how it ended.
- It could not be read: say that you could not check whether it has started since, and that, if it has not, its card says what it needs.
Write one or two plain lines${one ? "" : ", and tell tasks in different states apart by what they are for"}. Do not hand the same work off again. Hand off a follow-up that builds on ${them} only once ${one ? "it has" : "the task it builds on has"} ended with a branch: a start, or the user's trust, is not enough. Reply in the language of the user's messages in this thread, not this note's. Show no task ids, folder paths or commands.`;
}
