# Workspaces section on the LibraOS Engine page

- `packages/contracts/src/rpc.ts` — Declare `agentd.workspaces` (list) and `agentd.workspaceAction` (open, save, wake, remove). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Guard `agentd.workspaceAction` with the maintain scope, like Cloud Workers setup. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Route the two methods to the agentd bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts` — Give the list the read scope. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — Count the two methods under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The section's copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The section runs Engine's `workspace … --json` commands (core `docs/cli.md`, "Workspace commands as JSON, for the desktop app"). Every price and figure is the gateway's, as Engine reports it; the app holds none. An Engine without `workspace list --json` shows no section.
