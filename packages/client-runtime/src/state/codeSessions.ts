import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { isOlderSettledThreadShell } from "@t3tools/contracts/orchestrationV2";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { EnvironmentThreadShell } from "./models.ts";
import type { OlderSettledShelfEnvironment } from "./olderSettledThreads.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

export const inboxSections = ["attention", "blocked", "working", "active"] as const;
export type SessionSection = (typeof inboxSections)[number] | "snoozed" | "settled";

export function sessionSection(thread: EnvironmentThreadShell, now: string): SessionSection {
  // Settled wins over a snooze: the server's older settled counts include snoozed threads.
  if (thread.settledOverride === "settled") return "settled";
  if (effectiveSnoozed(thread, { now })) return "snoozed";
  switch (resolveThreadListStatus(thread)) {
    case "approval":
    case "input":
    case "action":
    case "request":
      return "attention";
    case "failed":
    case "limited":
      return "blocked";
    case "working":
    case "preparing":
    // Only a thread at work reads as its machine's connection.
    case "connecting":
    case "reconnecting":
    case "offline":
      return "working";
    case "waiting":
      // An idle runtime's turn is over, unless work the agent waits on holds its completion.
      return thread.runtime?.status === "idle" &&
        !backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])
        ? "active"
        : "working";
    default:
      return "active";
  }
}

type Member = { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
export function sessionProjectKey(member: Member) {
  return `${member.environmentId}:${member.projectId}`;
}

// One pass over visible rows for the entire tree. Pages already mounted by search
// or another shelf are part of the server's older count, even outside this view.
export function sessionSummary(
  threads: readonly EnvironmentThreadShell[],
  environments: ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>,
  now: string,
) {
  const counts = new Map<string, number>();
  for (const [environmentId, { older }] of environments) {
    if (!older) continue;
    for (const [projectId, count] of older.counts) {
      counts.set(sessionProjectKey({ environmentId, projectId }), count);
    }
  }
  let attention = 0;
  for (const thread of threads) {
    const section = sessionSection(thread, now);
    if (section === "attention") attention++;
    if (section !== "settled") continue;
    const older = environments.get(thread.environmentId)?.older;
    if (older && isOlderSettledThreadShell(thread.source, older.beforeMs)) continue;
    const key = sessionProjectKey(thread);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    attention,
    settledCount: (refs: readonly Member[]) =>
      refs.reduce((sum, ref) => sum + (counts.get(sessionProjectKey(ref)) ?? 0), 0),
  };
}

export function sessionTime(thread: EnvironmentThreadShell) {
  return (thread.settledOverride === "settled" ? thread.settledAt : null) ?? thread.updatedAt;
}
