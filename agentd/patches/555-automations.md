# Automations on LibraOS Engine schedules (libraos/next#555)

- `packages/contracts/src/rpc.ts`: declare `agentd.schedules` (Engine's `schedule list`) and `agentd.scheduleAction` (enable, disable, run, remove). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/index.ts`: export `agentdSchedules.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: `agentd.scheduleAction` needs the operate scope, as starting a task does. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.schedules` is a read. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count both methods under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route both methods to the agentd bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/package.json`: export `agentd/automations`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/package.json`: export `agentdScheduleDraft` and the `testing/agentdSchedules` fixture. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/src/toolOutput.ts`: read a `schedule_draft` answer into the compact tool output, and `agentdScheduleDraftFromToolItem`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/work-log/threadFeed.ts`, `threadFeed.test.ts`: a `schedule_draft` item stands alone in the mobile feed, as the draft's card. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/session-logic.ts`, `session-logic.test.ts`, `apps/web/src/components/chat/MessagesTimeline.logic.ts`, `apps/web/src/components/chat/MessagesTimeline.tsx`: the draft card's timeline row on web. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadFeed.tsx`: the draft card in the phone's thread. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/Stack.tsx`: the phone's task screen, which an automation's last run opens. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsSearch.ts`, `apps/web/src/components/settings/SettingsSidebarNav.tsx`, `apps/web/src/routeTree.gen.ts`: the Settings → Automations page, its search entry and icon. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.tsx`: an "Open Automations" action, found by "run now" too. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/{web,mobile}/src/i18n/translations/*.json`: the new copy.
- `packages/client-runtime/src/state/runtime.ts`, `runtime.test.ts`: `rereadQuery`, a query's answer fetched now, which Discard checks before `remove` on web and phone (#612).
- `apps/mobile/vite.config.ts`: run `EngineRouteScreen.test.tsx` in the jsdom project, so a test can read the notice an action leaves on screen (#612).
- `pnpm-workspace.yaml`: let `@astrojs/mdx` take `markdown-satteri` 0.4. A resolve without the lockfile, as check:changed runs for a changed `package.json`, picks mdx 8.2, which asks for 0.5. The lockfile still holds 8.1.6. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Next keeps no copy of a schedule: Settings, the phone and the chat card read `schedule list` each time. Every action is a person's click through the guarded `agentd.scheduleAction`; no MCP tool of this server reaches it, and the server neither sets nor clears the environment by which Engine refuses enable and run to an agent's session.

Enable is offered only for a definition shown whole. `readAgentdScheduleDefinition` and `canEnableAgentdSchedule` (packages/shared) know every field of Engine's definition; a field they don't know means no Enable, and the row shows the terminal command instead. The server decides by the same functions again before it runs `schedule enable`. Enable and Delete (and the card's Discard) send the key and the digest the person saw; a digest that is not Engine's any more comes back `stale`, nothing changes, and the client reloads the list and says the automation changed.

Engine refuses cloud schedules for now, so a cloud draft is shown and not offered: automations run on this computer, only while it is on. "Where" still follows Engine's `clock` for when cloud ones come (libraos/cloud#850).

An Engine before libraos/core#1999 knows neither `list --json` nor `--source`: the server retries a refused `list --json` without the flag, and a file schedule's action without `--source` (never an Engine schedule's, which could hit a same-named file one). An Engine without `schedule list` gets the newer-Engine notice; one without `schedule add` lists, and says chat drafting needs a newer Engine.
