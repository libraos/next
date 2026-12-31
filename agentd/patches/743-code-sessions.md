# 743 — Code Inbox and Settled pages

- `apps/web/src/components/Sidebar.tsx` only gains lines: calls to `useSidebarTabMemory` and `useCodeSidebar`, mount points for the Code actions and the Settled entry, and the settled count for project rows. The logic lives in `apps/web/src/components/agentd/`.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx` only gains lines: a collapsed project shows its Settled count, with its machine name in the tooltip.
- `apps/web/src/components/sidebar/mainAppLocation.ts` recognizes the sessions page as a sidebar destination.
- `apps/web/src/routes/_chat.sessions.tsx` opens the Code Inbox or one project's Settled page in the main pane.
- `apps/web/src/routeTree.gen.ts` registers the generated sessions route.
- `apps/web/src/components/Sidebar.browser.test.tsx` covers the Code actions, adding and cancelling New project, collapsed folders, folders added twice, the Inbox, a project's Settled page, Resume and the scratch chat boundary.
- `packages/client-runtime/src/state/threadList.ts` exposes session list helpers alongside the existing thread list functions.
- `packages/client-runtime/src/state/codeSessions.ts` derives each thread's section and the scoped counts from thread shells.
- `packages/client-runtime/src/state/threadList.test.ts` covers the settled counts across environments and the section of idle, held, waiting and reconnecting threads.
- `apps/web/src/components/agentd/projectTrust.ts` (ours) also tells the sidebar that a project was added, so `CommandPalette.tsx` needs no change.
- `docs/user/thread-sidebar.md` explains where to find project work and recover a settled thread.
- `apps/web/src/i18n/translations/de.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/en.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/es.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/fr.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/ja.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/ko.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/pl.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/pt-BR.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/ru.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/sv.json` includes the Code sidebar and session labels.
- `apps/web/src/i18n/translations/zh.json` includes the Code sidebar and session labels.

## Follow-up (#751)

- `apps/web/src/components/Sidebar.tsx` shows a delegated task on its own when the tab or project filter leaves out its parent, returns to the sessions page Code was left on, and passes the project list to the Settled menu used without folders. The Code counts take the stable thread list, so they run once per change.
- `apps/web/src/state/queries.ts` also returns the older settled rows the server found for the current query.
- `apps/web/src/sidebarTabStore.ts` (ours) remembers the Inbox or Settled page until a Code thread or draft opens.
- `packages/client-runtime/src/state/threadShell.ts` lets `resolveListedAncestorThreadRef` take the tasks a view shows under their parent; without it nothing changes, so both mobile clients keep their behaviour.
- `packages/client-runtime/src/state/codeSessions.ts` (ours) picks the Inbox's rows before sorting and holds the delegated-task rule.
