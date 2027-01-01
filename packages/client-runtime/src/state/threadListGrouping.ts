// oxlint-disable effecttsgo/global-date -- Sections follow the local calendar and run in React render.
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettings, SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-i18n";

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

export const SIDEBAR_GROUPING_LABELS: Record<SidebarGrouping, string | Msg> = {
  project: msg({ context: "group the sidebar by" })`Project`,
  machine: msg({ context: "group the sidebar by" })`Machine`,
  status: msg({ context: "group the sidebar by" })`Status`,
  date: msg({ context: "group the sidebar by" })`Date`,
};

const STATUS_SECTION_LABELS: Record<StatusSection, string | Msg> = {
  attention: msg("Needs you"),
  blocked: msg("Blocked"),
  working: msg("Working"),
  active: msg("Active"),
};

const DATE_SECTION_LABELS: Record<DateSection, string | Msg> = {
  today: msg({ context: "sidebar date section" })`Today`,
  yesterday: msg({ context: "sidebar date section" })`Yesterday`,
  week: msg({ context: "sidebar date section" })`Previous 7 days`,
  month: msg({ context: "sidebar date section" })`Previous 30 days`,
  older: msg({ context: "sidebar date section" })`Older`,
};

/** A status or date section's heading; a machine's is its own name. */
export function threadListSectionLabel(
  id: Exclude<ThreadListSectionId, { readonly kind: "machine" }>,
): string | Msg {
  return id.kind === "status" ? STATUS_SECTION_LABELS[id.section] : DATE_SECTION_LABELS[id.section];
}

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

/** Keeps one client's choice and its servers' in step. Call the result when either changes. */
export function createSidebarGroupingSync(client: {
  /** Null until the saved choice has loaded. */
  readonly read: () => StoredSidebarGrouping | null;
  readonly servers: () => Parameters<typeof planSidebarGroupingSync>[1];
  /** Saves a newer choice, unless the saved one is newer by then. */
  readonly adopt: (choice: StoredSidebarGrouping) => Promise<unknown>;
  readonly canWrite: (environmentId: EnvironmentId) => boolean;
  readonly push: (environmentId: EnvironmentId, choice: StoredSidebarGrouping) => void;
}): () => void {
  // A server that predates the setting, or refuses it, is asked once per choice.
  const pushedSetAt = new Map<EnvironmentId, string>();
  let adoptingSetAt = "";
  return () => {
    const local = client.read();
    if (local === null) return;
    const { adopt, push } = planSidebarGroupingSync(local, client.servers());
    if (adopt !== null) {
      if (adopt.setAt <= adoptingSetAt) return;
      adoptingSetAt = adopt.setAt;
      void client.adopt(adopt).catch(() => {
        if (adoptingSetAt === adopt.setAt) adoptingSetAt = "";
      });
      return;
    }
    for (const environmentId of push) {
      if (pushedSetAt.get(environmentId) === local.setAt || !client.canWrite(environmentId)) {
        continue;
      }
      pushedSetAt.set(environmentId, local.setAt);
      client.push(environmentId, local);
    }
  };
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

/** How a phone's thread list is sectioned; null while it lists plain projects or threads. */
export interface ThreadListSections {
  readonly grouping: Exclude<SidebarGrouping, "project">;
  readonly machineIds: readonly EnvironmentId[];
  readonly collapsedKeys: ReadonlySet<string>;
  /** A time in the local day the date sections count from. */
  readonly day: number;
}

/** The machines of the listed projects and threads by name; a phone is none of them. */
export function threadListMachineIds(input: {
  readonly projects: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  readonly threads: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  readonly environmentId: EnvironmentId | null;
  readonly labels: ReadonlyMap<EnvironmentId, string>;
}): EnvironmentId[] {
  const ids = new Set<EnvironmentId>();
  for (const { environmentId } of input.projects) ids.add(environmentId);
  for (const { environmentId } of input.threads) ids.add(environmentId);
  return orderMachines(
    [...ids]
      .filter((id) => input.environmentId === null || id === input.environmentId)
      .map((environmentId) => ({
        environmentId,
        label: input.labels.get(environmentId) ?? environmentId,
      })),
    null,
  ).map(({ environmentId }) => environmentId);
}

/** The start of the local day, which stays the same value until the day changes. */
export function localDayOf(now: string): number {
  return localDayStart(Date.parse(now), 0);
}
