# Where workspaces run: the account, or a gateway of the person's own

- `apps/server/src/ws.ts` — `agentd.workspaceGatewayKey` reads a gateway saved in Providers (`action: "use"`) from `CustomGateway` before it reaches the agentd bridge, so its address and key are not typed twice.
- `apps/web/src/i18n/translations/*.json` — The copy of the Settings section and the Engine page's line.

The gateway key form left the Engine page for Settings → Workers → Workspaces. Engine still picks the source (`workspace defaults --json`: a gateway key of the person's own when it holds one, else the account); the app shows which and offers the one step that is missing. An account that is signed in while Engine holds no account credential is offered Finish sign-in, the same browser approval Cloud Workers use, in place of a key field.

Machines page (cloud workspaces listed apart from LibraOS Engine):

- `apps/web/src/routes/_chat.machines.tsx` — new route for the Machines page.
- `apps/web/src/routeTree.gen.ts` — generated entry for `/machines`.
- `apps/web/src/components/sidebar/mainAppLocation.ts` — `/machines` opens as a modal page like `/agentd`.
- `apps/web/src/components/sidebar/SidebarChrome.tsx` — Machines entry in the sidebar menu, and the list of connected computers and cloud workspaces above the Engine row.
- `apps/web/src/components/CommandPalette.tsx` — Open Machines action.
- `apps/web/src/components/sidebar/SidebarChrome.tsx` — the account row left the sidebar footer.
- `apps/web/src/components/settings/SettingsSidebarNav.tsx` — `SettingsAccountRow` at the foot of the Settings page: the account, and Sign out or Sign in.
