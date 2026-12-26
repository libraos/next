# Run on always opens in a new thread

With one machine, a new thread's **Run on** showed nothing, so nothing said that a cloud workspace or another computer could run it. It now always opens, with **Cloud workspaces…** (the Machines page) and, in the desktop app, **Add SSH connection…** (the add dialog, on SSH) under **Other machines**. A started thread is unchanged. Cloud Workers stay in Hand to a worker: they are tasks, not machines. **Cloud** and the machines a project is added to on send are in [2061-run-on-cloud.md](2061-run-on-cloud.md).

Ours: `apps/web/src/components/agentd/runOnEntries.ts` and its browser test.

## Upstream files changed

- `apps/web/src/components/BranchToolbar.tsx`: ask for the entries on a draft, show Run on when there are any, and list them in the merged menu. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/BranchToolbarEnvironmentSelector.tsx`: the entries' menu, as [2071-cloud-label.md](2071-cloud-label.md) shapes it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ConnectionsSettings.tsx`: open the add dialog on SSH when the menu asked for it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/AddEnvironmentDialog.tsx`: `initialMode` picks Remote link or SSH. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/AddEnvironmentDialog.browser.test.tsx`: the dialog opens on SSH.
- `apps/web/src/i18n/translations/*.json`: the two entries. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
