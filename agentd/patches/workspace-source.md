# Where workspaces run: the account, or a gateway of the person's own

- `apps/server/src/ws.ts` — `agentd.workspaceGatewayKey` reads a gateway saved in Providers (`action: "use"`) from `CustomGateway` before it reaches the agentd bridge, so its address and key are not typed twice. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The copy of the Settings section and the Engine page's line. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The gateway key form left the Engine page for Settings → Workers → Workspaces. Engine still picks the source (`workspace defaults --json`: a gateway key of the person's own when it holds one, else the account); the app shows which and offers the one step that is missing. An account that is signed in while Engine holds no account credential is offered Finish sign-in, the same browser approval Cloud Workers use, in place of a key field.

Machines page (cloud workspaces listed apart from LibraOS Engine):

- `apps/web/src/routes/_chat.machines.tsx` — new route for the Machines page.
- `apps/web/src/routeTree.gen.ts` — generated entry for `/machines`.
- `apps/web/src/components/sidebar/mainAppLocation.ts` — `/machines` opens as a modal page like `/agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/sidebar/SidebarChrome.tsx` — Machines entry in the sidebar menu. Projects already name their machine in their heading, so the footer lists no machines. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.tsx` — Open Machines action. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/_chat.settings.account.tsx`, `apps/web/src/routeTree.gen.ts` — new Settings → Account route.
- `apps/web/src/components/settings/settingsSearch.ts`, `SettingsSidebarNav.tsx` — Account in the Settings navigation and search; LibraOS credits and plans are found there. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ProviderSettingsPanel.tsx` — the account card left Providers for Account; a line points to it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/_chat.settings.workspaces.tsx`, `routeTree.gen.ts`, `settingsSearch.ts`, `SettingsSidebarNav.tsx` — Settings → Workspaces, where the source of workspaces moved from Workers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The Usage page's LibraOS plan bars are read from Console's `GET /v1/credits` (its `plan.used_percent`, `windows` and `resets_at`, which the server used to drop), so they no longer wait on LibraOS Engine holding the account.

- `packages/contracts/src/rpc.ts` — `libraosGateway.teamUsage`: each person's use of the Team plan, for its owner (Console `GET /v1/plan/members`). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts` — route, scope and span group for `libraosGateway.teamUsage`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsSearch.ts`, `SettingsSidebarNav.tsx` — Settings → Team beside Account. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/SettingsScopeSentence.tsx` — Account, Team and Workspaces show no project and environment scope: they have none. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
