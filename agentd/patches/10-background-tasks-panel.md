# Background tasks panel registration

- `apps/web/src/rightPanelStore.ts` — register the thread-scoped singleton without changing the storage version. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/closedViewStore.ts` — recognize the singleton when reading migrated closed tabs. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/reopenClosedView.ts` — reopen the tab through the singleton store path. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/reopenClosedView.test.ts` — cover opening once, closing, restoring saved history, reopening, and reloading at the store boundary.
- `apps/web/src/components/RightPanelTabs.tsx` — add the tab label and icon and offer it in both launchers without a shortcut. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/RightPanelTabs.browser.test.tsx` — exercise both launcher entries and opening the placeholder by clicking the add menu. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/RightPanelSurfaceContent.tsx` — route Background tasks to the thread-scoped placeholder. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/agentd/BackgroundTasksPane.tsx` — add the new placeholder with translated empty-state copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/useRightPanelActions.ts` — export the opener beside the hook and reuse it for launch and activation without editing the shared hook return block. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/ChatView.tsx` — offer the launcher action in a thread's panel. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/issue/IssuesPage.tsx` — leave the issue list's shared panel without the thread-scoped action. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/pullRequest/PullRequestsPage.tsx` — leave the pull-request list's shared panel without the thread-scoped action. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The web and desktop renderer uses the same thread-scoped tab state on Windows and Linux. The patch adds no filesystem paths, executable lookups, or process launches. Browser verification ran on Linux; a native Windows client was not available to test.
