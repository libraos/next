// oxlint-disable effecttsgo/global-date -- Sections follow the local calendar and run in React render.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings, SidebarThreadSortOrder } from "@t3tools/contracts/settings";

import { inboxSections, sessionSection, sortByNewestSession } from "./codeSessions.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import { getThreadSortTimestamp } from "./threadSort.ts";

export const sidebarGroupings = ["project", "machine", "status", "date"] as const;
export type SidebarGrouping = (typeof sidebarGroupings)[number];

export const dateSections = ["today", "yesterday", "week", "month", "older"] as const;
export type DateSection = (typeof dateSections)[number];

export type StatusSection = (typeof inboxSections)[number];

export type ThreadListSectionId =
  | { readonly kind: "machine"; readonly environmentId: EnvironmentId }
  | { readonly kind: "status"; readonly section: StatusSection }
  | { readonly kind: "date"; readonly section: DateSection };

export function isSidebarGrouping(value: unknown): value is SidebarGrouping {
  return sidebarGroupings.some((grouping) => grouping === value);
}

/** No choice, or one a newer client made that this one does not know, follows the machine count. */
export function resolveSidebarGrouping(stored: string, machineCount: number): SidebarGrouping {
  if (isSidebarGrouping(stored)) return stored;
  return machineCount > 1 ? "machine" : "project";
}

export interface StoredSidebarGrouping {
  readonly value: string;
  /** ISO time of the choice, "" before any. */
  readonly setAt: string;
}

/**
 * Servers carry the choice between a person's devices: the newest one wins. `adopt` is a newer
 * choice to save on this device; `push` lists the servers that hold an older one than this device.
 */
export function planSidebarGroupingSync(
  local: StoredSidebarGrouping,
  servers: Iterable<
    readonly [
      EnvironmentId,
      {
        readonly settings: Pick<
          ServerSettings,
          "sharedSidebarGroupBy" | "sharedSidebarGroupBySetAt"
        >;
      },
    ]
  >,
): { readonly adopt: StoredSidebarGrouping | null; readonly push: readonly EnvironmentId[] } {
  const entries = [...servers];
  let newest = local;
  for (const [, { settings }] of entries) {
    if (settings.sharedSidebarGroupBySetAt > newest.setAt) {
      newest = {
        value: settings.sharedSidebarGroupBy,
        setAt: settings.sharedSidebarGroupBySetAt,
      };
    }
  }
  return newest === local
    ? {
        adopt: null,
        push: entries.flatMap(([id, { settings }]) =>
          settings.sharedSidebarGroupBySetAt < local.setAt ? [id] : [],
        ),
      }
    : { adopt: newest, push: [] };
}

/** Never older than the last choice, so one made on a device whose clock runs ahead cannot return. */
export function sidebarGroupingChosenAt(lastSetAt: string, now: number): string {
  const last = Date.parse(lastSetAt);
  return new Date(Number.isNaN(last) ? now : Math.max(now, last + 1)).toISOString();
}

/** This computer first, then the others by name. */
export function orderMachines<T extends { readonly environmentId: EnvironmentId; label: string }>(
  machines: readonly T[],
  localEnvironmentId: EnvironmentId | null,
): T[] {
  return [...machines].sort(
    (a, b) =>
      Number(b.environmentId === localEnvironmentId) -
        Number(a.environmentId === localEnvironmentId) ||
      a.label.localeCompare(b.label) ||
      a.environmentId.localeCompare(b.environmentId),
  );
}

export function threadListSectionKey(id: ThreadListSectionId): string {
  return `${id.kind}:${id.kind === "machine" ? id.environmentId : id.section}`;
}

/** Midnight `days` before the local day of `now`; the calendar, not 24-hour steps, so DST holds. */
function localDayStart(now: number, days: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() - days);
  return day.getTime();
}

export function nextLocalDayStart(now: number): number {
  return localDayStart(now, -1);
}

function dateSectionResolver(now: number): (time: number) => DateSection {
  const today = localDayStart(now, 0);
  const yesterday = localDayStart(now, 1);
  const week = localDayStart(now, 7);
  const month = localDayStart(now, 30);
  return (time) =>
    time >= today
      ? "today"
      : time >= yesterday
        ? "yesterday"
        : time >= week
          ? "week"
          : time >= month
            ? "month"
            : "older";
}

// Hermes, which runs the mobile clients, may lack Map.groupBy.
function groupBy<T, K>(items: readonly T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [item]);
    else group.push(item);
  }
  return groups;
}

export interface ThreadListSectionGroup {
  readonly id: ThreadListSectionId;
  readonly key: string;
  readonly threads: readonly EnvironmentThreadShell[];
}

/**
 * The unpinned, unparked threads of a list in sections; an empty section is left out.
 * Machines keep the order the threads came in, Status and Date list the newest first.
 */
export function groupThreadListSections(
  threads: readonly EnvironmentThreadShell[],
  input: {
    readonly grouping: Exclude<SidebarGrouping, "project">;
    /** In list order. A thread on any other machine is left out. */
    readonly machineIds: readonly EnvironmentId[];
    readonly sortOrder: SidebarThreadSortOrder;
    readonly now: number;
  },
): ThreadListSectionGroup[] {
  const sections = ((): Array<{
    id: ThreadListSectionId;
    threads: readonly EnvironmentThreadShell[];
  }> => {
    switch (input.grouping) {
      case "machine": {
        const byMachine = groupBy(threads, (thread) => thread.environmentId);
        return input.machineIds.map((environmentId) => ({
          id: { kind: "machine", environmentId },
          threads: byMachine.get(environmentId) ?? [],
        }));
      }
      case "status": {
        const now = new Date(input.now).toISOString();
        const byStatus = groupBy(threads, (thread): StatusSection => {
          const section = sessionSection(thread, now);
          // The list already parked what is settled or snoozed; one it still shows has just come back.
          return section === "settled" || section === "snoozed" ? "active" : section;
        });
        return inboxSections.map((section) => ({
          id: { kind: "status", section },
          threads: sortByNewestSession(byStatus.get(section) ?? []),
        }));
      }
      case "date": {
        const sectionAt = dateSectionResolver(input.now);
        const timed = threads
          .map((thread) => ({ thread, time: getThreadSortTimestamp(thread, input.sortOrder) }))
          .sort((a, b) => b.time - a.time);
        const byDate = groupBy(timed, ({ time }) => sectionAt(time));
        return dateSections.map((section) => ({
          id: { kind: "date", section },
          threads: (byDate.get(section) ?? []).map(({ thread }) => thread),
        }));
      }
    }
  })();
  return sections.flatMap((section) =>
    section.threads.length === 0 ? [] : [{ ...section, key: threadListSectionKey(section.id) }],
  );
}
