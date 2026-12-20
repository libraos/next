# Run on Cloud: the workspace reads Cloud; Run on shaped like Claude's (libraos/core#2071)

A Cloud workspace connected as a machine named itself by its sandbox hostname (`tpl-35a3`) in Run on (beside **Cloud**), the composer chip, the sidebar, the machine footer, the reconnect banner and the right panel. The desktop app now records which saved environment each workspace is, in this app's local storage, when Engine says so: a connect (`workspaceConnect.ts`), a status read on the Machines page or before a Cloud run, and once per session for each of this computer's workspaces (`AgentdWorkspaceRoutesCleanup.tsx`). A Disconnect or a status without a registration forgets it. Nothing is guessed from a hostname. Every view of the environments reads the catalog through `labelledCatalogValueAtom` (`cloudMachines.ts`), which names the workspace Run on uses **Cloud** (the last used, else the only one, else the one named `cloud`) and any other workspace by its name. Images rebuilt after core#2072 already report Cloud themselves; this covers the ones that don't. The Machines page alone keeps the workspace name and the reported host name. The phone has no Engine to ask, so it shows what the workspace's server reports.

Run on for a new thread is now **Cloud**, **Local** (this computer, named in a browser), Auto when it applies, and **Other machines ›**: the other machines with the project, those it can be cloned to (with today's reasons when it can't), Add to another machine, **Cloud workspaces…** and **Add SSH connection…**. Cloud's own machine is listed only as Cloud: with the project and connected, choosing Cloud selects it; otherwise Cloud's steps wake it and bring the project. A started thread keeps the plain list. There is no **Branch ›**: the strip's branch picker sits beside Run on and Cloud follows it.

Ours: `apps/web/src/components/agentd/{cloudMachines.ts,cloudMachines.logic.ts,RunOnMenu.tsx}` and their tests; `runOnEntries.ts`, `cloudRun.ts`, `cloudRun.logic.ts`, `workspaceConnect.ts`, `AgentdWorkspaceMachine.tsx`, `AgentdWorkspaceRoutesCleanup.tsx`, `MachinesPage.tsx`.

## Upstream files changed

- `apps/web/src/state/presentation.ts`: presentations and summaries read the catalog with Cloud workspaces named.
- `apps/web/src/components/BranchToolbarEnvironmentSelector.tsx`: a new thread with Run on entries gets `RunOnMenu`; otherwise upstream's select, unchanged.
- `apps/web/src/components/BranchToolbar.tsx`: the narrow strip's menu shows `RunOnChoices` for a new thread, the entries know the draft's machine, and `onAddToMachine` takes no machine.
- `apps/web/src/i18n/translations/*.json`: the new copy.
