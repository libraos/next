# Workspaces section on the LibraOS Engine page

- `packages/contracts/src/rpc.ts` — Declare `agentd.workspaces` (list) and `agentd.workspaceAction` (open, save, wake, remove).
- `packages/contracts/src/clientRpcPermissions.ts` — Guard `agentd.workspaceAction` with the maintain scope, like Cloud Workers setup.
- `apps/server/src/ws.ts` — Route the two methods to the agentd bridge.
- `apps/server/src/auth/RpcAuthorization.ts` — Give the list the read scope.
- `apps/server/src/observability/RpcInstrumentation.ts` — Count the two methods under `agentd`.
- `apps/web/src/i18n/translations/*.json` — The section's copy.

The section runs Engine's `workspace … --json` commands (core `docs/cli.md`, "Workspace commands as JSON, for the desktop app"). Every price and figure is the gateway's, as Engine reports it; the app holds none. An Engine without `workspace list --json` shows no section.
