import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  groupThreadListSections,
  nextLocalDayStart,
  orderMachines,
  planSidebarGroupingSync,
  resolveSidebarGrouping,
  type DateSection,
  type SidebarGrouping,
  sidebarGroupingChosenAt,
  type StatusSection,
  type ThreadListSectionId,
  threadListSectionKey,
} from "@t3tools/client-runtime/state/thread-list-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SidebarThreadSortOrder } from "@t3tools/contracts/settings";
import { msg, useGT, type Msg } from "gt-react";
import { useState } from "react";

import {
  getClientSettings,
  isClientSettingsHydrated,
  persistClientSettingsUpdate,
  subscribeClientSettings,
  subscribeClientSettingsHydration,
  useClientSettings,
} from "../../hooks/useSettings";
import { useDeadlinePassed } from "../../hooks/useDeadline";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../sidebarProjectGrouping";
import { sidebarTabForProject } from "../../sidebarTabStore";
import { useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useUiStateStore } from "../../uiStateStore";

export const SIDEBAR_GROUPING_LABELS: Record<SidebarGrouping, string | Msg> = {
  project: msg({ context: "group the sidebar by" })`Project`,
  machine: msg({ context: "group the sidebar by" })`Machine`,
  status: msg({ context: "group the sidebar by" })`Status`,
  date: msg({ context: "group the sidebar by" })`Date`,
};

export const STATUS_SECTION_LABELS: Record<StatusSection, string | Msg> = {
  attention: msg("Needs you"),
  blocked: msg("Blocked"),
  working: msg("Working"),
  active: msg("Active"),
};

export const DATE_SECTION_LABELS: Record<DateSection, string | Msg> = {
  today: msg({ context: "sidebar date section" })`Today`,
  yesterday: msg({ context: "sidebar date section" })`Yesterday`,
  week: msg({ context: "sidebar date section" })`Previous 7 days`,
  month: msg({ context: "sidebar date section" })`Previous 30 days`,
  older: msg({ context: "sidebar date section" })`Older`,
};

export function useSidebarGrouping(machineCount: number): SidebarGrouping {
  return resolveSidebarGrouping(
    useClientSettings((settings) => settings.sidebarGroupBy),
    machineCount,
  );
}

/** How many machines the person sees projects of; `codeOnly` leaves out those with only chats. */
export function useListedMachineCount(codeOnly = false): number {
  const projects = useProjects();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const excluded = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  return new Set(
    projects.flatMap((project) =>
      excluded.includes(project.environmentId) ||
      (codeOnly &&
        sidebarTabForProject(project, configs.get(project.environmentId)?.scratchWorkspaceRoot) !==
          "code")
        ? []
        : [project.environmentId],
    ),
  ).size;
}

/** A time in the current local day, read again when the day ends. */
export function useLocalDay(): number {
  const [day, setDay] = useState(() => Date.now());
  const end = nextLocalDayStart(day);
  // Read inside the updater, as in useNowAfter, so the compiler cannot cache the clock.
  if (useDeadlinePassed(end)) setDay(() => Math.max(Date.now(), end));
  return day;
}

/** The time to store with a choice made now. */
export function sidebarGroupingSetAt(): string {
  return sidebarGroupingChosenAt(getClientSettings().sidebarGroupBySetAt, Date.now());
}

/** Saves the choice here; the sync below takes it to the person's other devices. "" is the default. */
export function chooseSidebarGrouping(grouping: SidebarGrouping | ""): void {
  void persistClientSettingsUpdate((settings) => ({
    ...settings,
    sidebarGroupBy: grouping,
    sidebarGroupBySetAt: sidebarGroupingChosenAt(settings.sidebarGroupBySetAt, Date.now()),
  }));
}

// A server that predates the setting, or refuses it, is asked once per choice.
const pushedSetAt = new Map<EnvironmentId, string>();
let adoptingSetAt = "";

function syncSidebarGrouping(): void {
  if (!isClientSettingsHydrated()) return;
  const { sidebarGroupBy, sidebarGroupBySetAt } = getClientSettings();
  const { adopt, push } = planSidebarGroupingSync(
    { value: sidebarGroupBy, setAt: sidebarGroupBySetAt },
    appAtomRegistry.get(environmentServerConfigsAtom),
  );
  if (adopt !== null) {
    if (adopt.setAt <= adoptingSetAt) return;
    adoptingSetAt = adopt.setAt;
    void persistClientSettingsUpdate((settings) =>
      settings.sidebarGroupBySetAt >= adopt.setAt
        ? settings
        : { ...settings, sidebarGroupBy: adopt.value, sidebarGroupBySetAt: adopt.setAt },
    ).catch(() => {
      if (adoptingSetAt === adopt.setAt) adoptingSetAt = "";
    });
    return;
  }
  for (const environmentId of push) {
    if (
      pushedSetAt.get(environmentId) === sidebarGroupBySetAt ||
      !readEnvironmentScope(environmentId, AuthSettingsWriteScope)
    ) {
      continue;
    }
    pushedSetAt.set(environmentId, sidebarGroupBySetAt);
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.updateSettings,
      {
        environmentId,
        input: {
          patch: {
            sharedSidebarGroupBy: sidebarGroupBy,
            sharedSidebarGroupBySetAt: sidebarGroupBySetAt,
          },
        },
      },
      { reportFailure: false },
    );
  }
}

export function startSidebarGroupingSync(): () => void {
  const unsubscribes = [
    appAtomRegistry.subscribe(environmentServerConfigsAtom, syncSidebarGrouping),
    subscribeClientSettings(syncSidebarGrouping),
    subscribeClientSettingsHydration(syncSidebarGrouping),
  ];
  syncSidebarGrouping();
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}

/** One machine's part of a project, or the project itself when it is on that machine alone. */
function projectOnMachine(
  group: SidebarProjectSnapshot,
  machineId: EnvironmentId,
  primaryEnvironmentId: EnvironmentId | null,
): SidebarProjectSnapshot | null {
  const memberProjects = group.memberProjects.filter((m) => m.environmentId === machineId);
  const representative: SidebarProjectGroupMember | undefined =
    memberProjects.find((m) => m.id === group.id) ?? memberProjects[0];
  if (representative === undefined) return null;
  if (memberProjects.length === group.memberProjects.length) return group;
  const isLocal = machineId === primaryEnvironmentId;
  const label = representative.environmentLabel;
  return {
    ...group,
    ...representative,
    machineId,
    groupedProjectCount: memberProjects.length,
    environmentPresence: isLocal ? "local-only" : "remote-only",
    memberProjects,
    memberProjectRefs: group.memberProjectRefs.filter((ref) => ref.environmentId === machineId),
    remoteEnvironmentLabels: isLocal || label === null ? [] : [label],
    archived: memberProjects.every((m) => m.archivedAt != null),
  };
}

/** Every machine's own projects, machine by machine; a project on two machines is listed under each. */
export function projectsByMachine(
  groups: readonly SidebarProjectSnapshot[],
  machineIds: readonly EnvironmentId[],
  primaryEnvironmentId: EnvironmentId | null,
): SidebarProjectSnapshot[] {
  return machineIds.flatMap((machineId) =>
    groups.flatMap((group) => projectOnMachine(group, machineId, primaryEnvironmentId) ?? []),
  );
}

/** A machine's own name, marked when it is the one the person is on. */
export function useMachineName(): (label: string, isLocal: boolean) => string {
  const gt = useGT();
  return (label, isLocal) => (isLocal ? gt`${{ machine: label }} (this computer)` : label);
}

/** The names of the machines a project is on, this computer first. */
export function useProjectMachineNames(primaryEnvironmentId: EnvironmentId | null) {
  const gt = useGT();
  const machineName = useMachineName();
  return (group: SidebarProjectSnapshot): string => {
    const names = new Set<string>();
    for (const local of [true, false]) {
      for (const member of group.memberProjects) {
        if ((member.environmentId === primaryEnvironmentId) !== local) continue;
        names.add(
          member.environmentLabel === null
            ? local
              ? gt`This computer`
              : gt`Remote machine`
            : machineName(member.environmentLabel, local),
        );
      }
    }
    return [...names].join(", ");
  };
}

/** The machines that hold the listed projects, this computer first. */
export function listedMachines(
  environmentIds: Iterable<EnvironmentId>,
  labels: ReadonlyMap<EnvironmentId, string>,
  primaryEnvironmentId: EnvironmentId | null,
) {
  return orderMachines(
    [...new Set(environmentIds)].map((environmentId) => ({
      environmentId,
      label: labels.get(environmentId) ?? environmentId,
    })),
    primaryEnvironmentId,
  );
}

interface SidebarFolder {
  readonly group: SidebarProjectSnapshot;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
}

/** What the sidebar draws in place of its active threads, top to bottom. */
export type SidebarListEntry<TFolder extends SidebarFolder = SidebarFolder> =
  | {
      readonly kind: "section";
      readonly id: ThreadListSectionId;
      readonly key: string;
      readonly count: number;
      readonly collapsed: boolean;
    }
  | { readonly kind: "folder"; readonly folder: TFolder; readonly sectionKey?: string }
  | {
      readonly kind: "thread";
      readonly thread: EnvironmentThreadShell;
      readonly sectionKey: string;
    };

/** Project folders and active threads under section headings; null while neither applies. */
export function sidebarListEntries<TFolder extends SidebarFolder>(input: {
  readonly grouping: SidebarGrouping;
  readonly folders: readonly TFolder[] | null;
  readonly threads: readonly EnvironmentThreadShell[];
  readonly machineIds: readonly EnvironmentId[];
  readonly sortOrder: SidebarThreadSortOrder;
  readonly now: number;
  readonly expandedByKey: Readonly<Record<string, boolean>>;
  /** Stays listed in a closed section. */
  readonly isRouteThread: (thread: EnvironmentThreadShell) => boolean;
}): SidebarListEntry<TFolder>[] | null {
  const { grouping, folders, machineIds } = input;
  if (grouping === "project") {
    return folders?.map((folder) => ({ kind: "folder", folder })) ?? null;
  }
  const sections =
    folders === null
      ? groupThreadListSections(input.threads, { ...input, grouping }).map((section) => ({
          ...section,
          folders: null,
        }))
      : machineIds.flatMap((environmentId) => {
          const own = folders.filter((folder) => folder.group.environmentId === environmentId);
          const id: ThreadListSectionId = { kind: "machine", environmentId };
          const threads = own.flatMap((folder) => [...folder.threads, ...folder.hiddenThreads]);
          return own.length === 0
            ? []
            : [{ id, key: threadListSectionKey(id), threads, folders: own }];
        });
  return sections.flatMap(({ id, key, threads, folders: own }): SidebarListEntry<TFolder>[] => {
    const collapsed = input.expandedByKey[key] === false;
    const rows = collapsed ? threads.filter(input.isRouteThread) : threads;
    return [
      { kind: "section", id, key, count: threads.length, collapsed },
      ...(own !== null && !collapsed
        ? own.map((folder) => ({ kind: "folder" as const, folder, sectionKey: key }))
        : rows.map((thread) => ({ kind: "thread" as const, thread, sectionKey: key }))),
    ];
  });
}

export function sidebarListEntryThreads(
  entries: readonly SidebarListEntry[],
): EnvironmentThreadShell[] {
  return entries.flatMap((entry) =>
    entry.kind === "section" ? [] : entry.kind === "folder" ? entry.folder.threads : [entry.thread],
  );
}
