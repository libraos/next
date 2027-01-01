import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createSidebarGroupingSync,
  sidebarGroupingChosenAt,
  type SidebarGrouping,
} from "@t3tools/client-runtime/state/thread-list-grouping";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";

import { preferencesAtom, readPreferences, savePreferences } from "../../state/preferences.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { readEnvironmentScope, serverEnvironment } from "../../state/server.ts";
import { environmentServerConfigsAtom } from "../../state/threadList.ts";

export function chooseSidebarGrouping(grouping: SidebarGrouping): void {
  void savePreferences({
    sidebarGroupBy: grouping,
    sidebarGroupBySetAt: sidebarGroupingChosenAt(readPreferences().sidebarGroupBySetAt, Date.now()),
  });
}

/** The newest choice on any of the person's devices applies here, and one made here goes to them. */
export function installSidebarGroupingSync(): () => void {
  const sync = createSidebarGroupingSync({
    read: () => {
      const { sidebarGroupBy, sidebarGroupBySetAt } = readPreferences();
      return { value: sidebarGroupBy, setAt: sidebarGroupBySetAt };
    },
    servers: () => appAtomRegistry.get(environmentServerConfigsAtom),
    adopt: async (choice) => {
      if (readPreferences().sidebarGroupBySetAt >= choice.setAt) return;
      await savePreferences({ sidebarGroupBy: choice.value, sidebarGroupBySetAt: choice.setAt });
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
  sync();
  const unsubscribes = [
    appAtomRegistry.subscribe(environmentServerConfigsAtom, sync),
    appAtomRegistry.subscribe(preferencesAtom, sync),
  ];
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
