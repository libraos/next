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

const BRANCH = /^[\w./-]{1,200}$/;
const WORD = /^[a-z_]{1,40}/i;

const word = (value: string | null) => (value === null ? null : (WORD.exec(value)?.[0] ?? null));

/** The message below without what the task cost, for a team member, who sees no amounts. */
export const withoutThreadTaskCost = (prompt: string): string =>
  prompt.replace(/, cost US\$\d+\.\d{2}(?=\))/, "");

/**
 * The turn's message. Only Engine's fixed words, the branch name and numbers go in: free text a
 * worker wrote could carry names from files and would reach the before-send hooks, so the agent
 * reads the rest itself with `handoff_show`.
 */
export function threadTaskEndPrompt(task: ThreadTaskEnd): string {
  const verdict = word(task.verdict);
  const check = word(task.check);
  const facts = [
    `state ${word(task.state) ?? "unknown"}`,
    task.runsOn === "cloud" ? "ran on a Cloud Worker" : "ran on this machine",
    ...(verdict === null ? [] : [`verdict ${verdict}`]),
    ...(check === null ? [] : [`check ${check}`]),
    ...(task.branch !== null && BRANCH.test(task.branch) ? [`branch ${task.branch}`] : []),
    ...(task.costUsd === null || !Number.isFinite(task.costUsd)
      ? []
      : [`cost US$${task.costUsd.toFixed(2)}`]),
  ];
  return `The LibraOS Engine task ${task.id} you handed off from this thread has ended (${facts.join(", ")}). Read it with \`handoff_show\`, then tell the user in a few plain lines what changed, whether its check passed, and what they can do next: Pull to local, Continue or Open pull request on the task's card, or ask you to fix what its check found. Reply in the language of the user's messages in this thread, not this note's. Show no task ids, branch names, commits or git commands, and give no git or push advice, unless the user asks for them. Start no new task unless the user asks for one.`;
}
