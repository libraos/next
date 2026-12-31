import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { isOlderSettledThreadShell } from "@t3tools/contracts/orchestrationV2";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import type { OlderSettledShelfEnvironment } from "./olderSettledThreads.ts";
import { filterVisibleThreadListThreads } from "./threadList.ts";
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

/** The Inbox's sections, newest first. Settled and snoozed threads are left out before the sort. */
export function inboxThreads(threads: readonly EnvironmentThreadShell[], now: string) {
  const bySection = Map.groupBy(threads, (thread) => sessionSection(thread, now));
  return inboxSections.map((section) => ({
    section,
    threads: sortByNewestSession(bySection.get(section) ?? []),
  }));
}

export function sortByNewestSession(threads: readonly EnvironmentThreadShell[]) {
  return threads
    .map((thread) => ({ thread, time: Date.parse(sessionTime(thread)) }))
    .sort((a, b) => b.time - a.time)
    .map(({ thread }) => thread);
}

type DelegableThread = Pick<EnvironmentThreadShell, "delegatedFrom" | "environmentId" | "id">;

const shellKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  threadKey({ environmentId: thread.environmentId, threadId: thread.id });

function delegatedParents<T extends DelegableThread>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
): ReadonlyMap<string, { readonly child: T; readonly parent: T }> {
  const parents = new Map<string, { child: T; parent: T }>();
  if (delegatedUnderParent.size === 0) return parents;
  const byKey = new Map(threads.map((thread) => [shellKey(thread), thread]));
  for (const key of delegatedUnderParent) {
    const child = byKey.get(key);
    const parent = child?.delegatedFrom ? byKey.get(threadKey(child.delegatedFrom)) : undefined;
    if (child && parent) parents.set(key, { child, parent });
  }
  return parents;
}

/**
 * `delegatedUnderParent` for one view: a task whose parent the view leaves out (another project,
 * machine or tab) keeps its own row, since nothing in that view leads to it.
 */
export function delegatedUnderShownParent<T extends DelegableThread>(
  threads: readonly T[],
  delegatedUnderParent: ReadonlySet<string>,
  isParentShown: (parent: T, child: T) => boolean,
): ReadonlySet<string> {
  const shown = new Set<string>();
  for (const [key, { child, parent }] of delegatedParents(threads, delegatedUnderParent)) {
    if (isParentShown(parent, child)) shown.add(key);
  }
  return shown;
}

type Member = { readonly environmentId: EnvironmentId; readonly projectId: ProjectId };
export function sessionProjectKey(member: Member) {
  return `${member.environmentId}:${member.projectId}`;
}

// One pass over the rows for the entire tree. Pages already mounted by search
// or another shelf are part of the server's older count, even outside this view.
export function sessionSummary(
  threads: readonly EnvironmentThreadShell[],
  environments: ReadonlyMap<EnvironmentId, OlderSettledShelfEnvironment>,
  now: string,
  view: {
    readonly projectKeys?: ReadonlySet<string>;
    readonly delegatedUnderParent?: ReadonlySet<string>;
  } = {},
) {
  const { projectKeys, delegatedUnderParent = new Set<string>() } = view;
  const parents = delegatedParents(threads, delegatedUnderParent);
  const counts = new Map<string, number>();
  for (const [environmentId, { older }] of environments) {
    if (!older) continue;
    for (const [projectId, count] of older.counts) {
      counts.set(sessionProjectKey({ environmentId, projectId }), count);
    }
  }
  // A task under a parent in the Inbox still has a row on its own project's Settled page when the
  // parent belongs to another project.
  const underParent: Array<{ readonly project: string; readonly parentProject: string }> = [];
  let attention = 0;
  for (const thread of filterVisibleThreadListThreads(threads, {
    scopedProjectKeys: projectKeys,
  })) {
    const section = sessionSection(thread, now);
    const parent = parents.get(shellKey(thread))?.parent;
    const parentProject = parent && sessionProjectKey(parent);
    if (parentProject !== undefined && (projectKeys?.has(parentProject) ?? true)) {
      if (section === "settled") {
        underParent.push({ project: sessionProjectKey(thread), parentProject });
      }
      continue;
    }
    if (section === "attention") attention++;
    if (section !== "settled") continue;
    const older = environments.get(thread.environmentId)?.older;
    if (older && isOlderSettledThreadShell(thread.source, older.beforeMs)) continue;
    const key = sessionProjectKey(thread);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    attention,
    settledCount: (refs: readonly Member[]) => {
      const keys = new Set(refs.map(sessionProjectKey));
      let count = underParent.filter(
        ({ project, parentProject }) => keys.has(project) && !keys.has(parentProject),
      ).length;
      for (const key of keys) count += counts.get(key) ?? 0;
      return count;
    },
  };
}

export function sessionTime(thread: EnvironmentThreadShell) {
  return (thread.settledOverride === "settled" ? thread.settledAt : null) ?? thread.updatedAt;
}
