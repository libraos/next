import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { isOlderSettledThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentThreadShell } from "./models.ts";
import type { OlderSettledShelfEnvironment } from "./olderSettledThreads.ts";
import { effectiveSnoozed } from "./threadSettled.ts";
import { resolveThreadListStatus } from "./threadStatus.ts";

export const sessionSections = [
  "attention",
  "blocked",
  "working",
  "active",
  "snoozed",
  "settled",
] as const;
export type SessionSection = (typeof sessionSections)[number];

export function sessionSection(thread: EnvironmentThreadShell, now: string): SessionSection {
  if (effectiveSnoozed(thread, { now })) return "snoozed";
  if (thread.settledOverride === "settled") return "settled";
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
      return "working";
    case "waiting":
      // Also covers an idle runtime, whose turn is over.
      return thread.runtime?.status === "idle" ? "active" : "working";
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

export function sessionWorkspace(thread: EnvironmentThreadShell) {
  return thread.worktreePath ?? thread.branch ?? "";
}

export function sessionTime(thread: EnvironmentThreadShell) {
  return (thread.settledOverride === "settled" ? thread.settledAt : null) ?? thread.updatedAt;
}

export function sessionMatches(
  thread: EnvironmentThreadShell,
  filter: {
    readonly agent: string;
    readonly workspace: string;
    readonly section: string;
    readonly query: string;
    readonly projectName: string;
    readonly now: string;
    readonly serverMatch: boolean;
  },
) {
  if (filter.agent && thread.providerInstanceId !== filter.agent) return false;
  if (filter.workspace && sessionWorkspace(thread) !== filter.workspace) return false;
  if (filter.section && sessionSection(thread, filter.now) !== filter.section) return false;
  const query = filter.query.trim().toLowerCase();
  return (
    !query ||
    filter.serverMatch ||
    [
      thread.title,
      thread.branch,
      thread.worktreePath,
      thread.providerInstanceId,
      filter.projectName,
      thread.source.latestVisibleMessage?.text,
    ].some((value) => value?.toLowerCase().includes(query))
  );
}
