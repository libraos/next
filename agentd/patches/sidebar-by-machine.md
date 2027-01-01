# Sidebar sections by machine, project, status or date

- `packages/contracts/src/settings.ts` — The Group by choice and the time it was set, in the client settings and mirrored in the server settings so it reaches every device.
- `packages/client-runtime/package.json` — Export our `thread-list-grouping` module.
- `packages/client-runtime/src/state/homeProjectScopes.ts` — Split a project's folder per machine for the mobile lists.
- `packages/client-runtime/src/state/threadListLayout.ts` (and its test) — A section row, and folders and threads placed under it.
- `apps/web/src/appInit.tsx` — Start keeping the choice in step with the servers.
- `apps/web/src/components/Sidebar.tsx` (and `Sidebar.browser.test.tsx`) — Draw the sections from the existing groups, and offer Group by in the Projects menu.
- `apps/web/src/components/Sidebar.logic.ts` — A folder key per machine, and the machine in a row's accessible name.
- `apps/web/src/components/sidebar/SidebarEnvironmentFilter.tsx` — Say "This computer" like the rest of the sidebar.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx` — Name the project's machines by their own names.
- `apps/web/src/components/sidebar/SidebarProjectScopeMenu.tsx` — A place for the Group by row above the filters.
- `apps/web/src/components/sidebar/SidebarThreadRow.tsx` — Show the machine when the list asks for it.
- `apps/web/src/components/chat/ChatHeader.tsx` (and its browser test) — Name the machine before the project when more than one is listed.
- `apps/web/src/components/settings/SettingsPanels.tsx` — Mount our Group by row.
- `apps/web/src/components/settings/settingsSearch.ts` — Make that row findable.
- `apps/web/src/sidebarProjectGrouping.ts` — An optional machine on a project group.
- `apps/desktop/src/settings/DesktopClientSettings.test.ts` — The two new client settings in the fixture.
- `apps/mobile/src/App.tsx`, `apps/mobile-nitro/src/App.tsx` — Start keeping the choice in step with the servers.
- `apps/mobile/src/persistence/mobile-preferences.ts`, `apps/mobile-nitro/src/state/preferences.logic.ts` (and its test) — Store the choice and the closed sections on the phone.
- `apps/mobile/src/features/home/HomeScreen.tsx`, `HomeRouteScreen.tsx` — Pass the sections to the list and draw their headings.
- `apps/mobile/src/features/home/home-list-filter-menu.ts` — The Group by submenu.
- `apps/mobile/src/features/threads/ThreadNavigationSidebar.tsx` — The same sections and menu in the tablet sidebar.
- `apps/mobile/src/features/threads/thread-list-items.tsx` — The section heading, and the machine on a thread row.
- `apps/mobile/src/features/threads/threadList.ts`, `useThreadList.ts`, `thread-list-scroll-anchor.ts` — Carry the section row through the list.
- `apps/mobile/src/features/settings/SettingsProjectGroupingRouteScreen.tsx`, `apps/mobile-nitro/src/features/settings/PreferencePages.tsx` — Group by in Settings.
- `apps/mobile-nitro/src/features/home/HomeScreen.tsx`, `ThreadListParts.tsx`, `ThreadListRow.tsx` — The sections, their heading, the filter and the machine on a row.
- `apps/web/src/i18n/translations/*.json`, `apps/mobile/src/i18n/translations/*.json` — The new copy.

The choice is separate from `sidebarProjectGroupingMode`, which decides which checkouts count as one project. The newest choice wins between devices, by the time it was set. A phone is none of the listed machines, so its sections go by name only.
