# hof-0254d42390 — The sidebar footer is one account button

The sidebar footer had an account chip (from `1855-sidebar-account-chip`) above a row of icon buttons (Settings, Pull requests, Issues, Usage, Customize, Machines, LibraOS Engine). Both are now one compact account button: the LibraOS account's initials and its workspace (else the email's name), or **Not signed in**. Its menu says **LibraOS account** with the email, workspace, role and plan at the top, then **Plans** (owners only; it opens the plans list in Settings → Account) and Settings (on its Account page while connected), then Pull requests, Issues, Usage and Machines, under the same conditions (Pull requests and Issues where supported, and none of the three optional entries the user hid), then **Sign out** while a key is connected, or **Sign in to LibraOS** while none is. Sign out is `useLibraosSignOut` from `workspace-source`: it removes the key here and revokes nothing. Sign in starts the browser sign-in during the click and opens Settings → Account, which follows it. The LibraOS Engine row above stays and is the way to the LibraOS Engine page, so the menu does not repeat it. Customize is in Settings, under Agents. On pull request, issue, project and workflow pages, Back sits in its own row above the button. Settings keeps its keybinding and command palette entry.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/SidebarAccountMenu.tsx` (+ browser test) — The button and its menu; replaces `SidebarAccountChip.tsx`.
- `apps/web/src/components/agentd/sidebarAccount.logic.ts` (+ test) — Initials and label from the Gateway status.
- `apps/web/src/components/agentd/AgentdPage.browser.test.tsx` — Opens LibraOS Engine from the command palette.
- `docs/user/customize.md`, `docs/user/workspaces.md` — Customize is in Settings; Machines is in the account menu.

Upstream files changed:

- `apps/web/src/components/settings/SettingsSidebarNav.tsx` — A Customize link at the end of Agents. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/sidebar/SidebarChrome.tsx` — The account chip and the icon row are replaced by `SidebarAccountMenu`; Back gets its own row. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The menu's strings, translated in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/usage.md` — Usage is in the account menu. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
