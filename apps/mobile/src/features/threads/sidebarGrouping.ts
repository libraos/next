import { useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createSidebarGroupingSync,
  localDayOf,
  resolveSidebarGrouping,
  sidebarGroupingChosenAt,
  threadListMachineIds,
  type SidebarGrouping,
  type ThreadListSections,
} from "@t3tools/client-runtime/state/thread-list-grouping";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useMemo } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";

const NO_KEYS: ReadonlySet<string> = new Set();

/** The saved choice, or the default for this many machines. */
export function useSidebarGrouping(machineCount: number): SidebarGrouping {
  const preferences = useAtomValue(mobilePreferencesAtom);
  return resolveSidebarGrouping(
    AsyncResult.isSuccess(preferences) ? (preferences.value.sidebarGroupBy ?? "") : "",
    machineCount,
  );
}

/** How the thread list is grouped, and its sections; null sections list projects or threads. */
export function useThreadListSections(input: {
  readonly projects: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  readonly threads: ReadonlyArray<{ readonly environmentId: EnvironmentId }>;
  readonly environmentId: EnvironmentId | null;
  readonly labels: ReadonlyMap<EnvironmentId, string>;
  readonly now: string;
}): { readonly grouping: SidebarGrouping; readonly sections: ThreadListSections | null } {
  const { projects, threads, environmentId, labels } = input;
  const preferences = useAtomValue(mobilePreferencesAtom);
  const collapsed = AsyncResult.isSuccess(preferences)
    ? preferences.value.threadListCollapsedProjectFolders
    : undefined;
  const collapsedKeys = useMemo(
    () => (collapsed === undefined ? NO_KEYS : new Set(collapsed)),
    [collapsed],
  );
  const machineKey = threadListMachineIds({ projects, threads, environmentId, labels }).join("\n");
  const machineIds = useMemo(
    () => (machineKey === "" ? [] : (machineKey.split("\n") as EnvironmentId[])),
    [machineKey],
  );
  const grouping = useSidebarGrouping(machineIds.length);
  const day = localDayOf(input.now);
  const sections = useMemo(
    () => (grouping === "project" ? null : { grouping, machineIds, collapsedKeys, day }),
    [grouping, machineIds, collapsedKeys, day],
  );
  return { grouping, sections };
}

export function chooseSidebarGrouping(grouping: SidebarGrouping): void {
  void runAtomCommand(appAtomRegistry, saveMobilePreferences, {
    transform: (current) => ({
      sidebarGroupBy: grouping,
      sidebarGroupBySetAt: sidebarGroupingChosenAt(current.sidebarGroupBySetAt ?? "", Date.now()),
    }),
  });
}

/** The newest choice on any of the person's devices applies here, and one made here goes to them. */
export function installSidebarGroupingSync(): () => void {
  const sync = createSidebarGroupingSync({
    read: () => {
      const preferences = appAtomRegistry.get(mobilePreferencesAtom);
      return AsyncResult.isSuccess(preferences)
        ? {
            value: preferences.value.sidebarGroupBy ?? "",
            setAt: preferences.value.sidebarGroupBySetAt ?? "",
          }
        : null;
    },
    servers: () => appAtomRegistry.get(environmentServerConfigsAtom),
    adopt: async (choice) => {
      const result = await runAtomCommand(appAtomRegistry, saveMobilePreferences, {
        transform: (current) =>
          (current.sidebarGroupBySetAt ?? "") >= choice.setAt
            ? {}
            : { sidebarGroupBy: choice.value, sidebarGroupBySetAt: choice.setAt },
      });
      if (!AsyncResult.isSuccess(result)) throw new Error("The grouping choice was not saved.");
    },
    canWrite: (environmentId) => readEnvironmentScope(environmentId, AuthSettingsWriteScope),
    push: (environmentId, choice) =>
      void runAtomCommand(
        appAtomRegistry,
        serverEnvironment.updateSettings,
        {
          environmentId,
          input: {
            patch: {
              sharedSidebarGroupBy: choice.value,
              sharedSidebarGroupBySetAt: choice.setAt,
            },
          },
        },
        { reportFailure: false },
      ),
  });
  const unsubscribes = [
    appAtomRegistry.subscribe(environmentServerConfigsAtom, sync, { immediate: true }),
    appAtomRegistry.subscribe(mobilePreferencesAtom, sync),
  ];
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
