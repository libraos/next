# Create form: spending limit, price, room left and the gateway key

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceDefaults`, what opening a workspace would use, and `agentd.workspaceGatewayKey`.
- `packages/contracts/src/clientRpcPermissions.ts`: `agentd.workspaceGatewayKey` needs the maintain scope, like the other workspace changes.
- `apps/server/src/auth/RpcAuthorization.ts`: `agentd.workspaceDefaults` is a read, like `agentd.workspaces`.
- `apps/server/src/ws.ts`: route both methods to the agentd bridge.
- `apps/server/src/observability/RpcInstrumentation.ts`: count both methods under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the form's copy.

The New workspace form reads Engine's `workspace defaults --json` (one cached gateway read that opens no connection) and shows the hourly price, the room left and a spending limit field filled with Engine's default; Open passes the limit as `workspace open NAME --limit-per-day|--limit-per-month USD`, so no config file has to be edited. When Engine says a workspace can't be opened, the form says why and keeps Open off. With an Engine that has no `workspace defaults`, the form asks for a name only, as before, and sends no limit.

When Engine has no credential, the section shows a gateway address and key field. Save runs `workspace credential set --url ORIGIN --json` with the key on Engine's stdin; only the address's origin is an argument, and the key is kept nowhere in the app. With a saved key the section names its gateway and offers Remove key (`workspace credential clear`). Nothing is shown when Engine opens workspaces with the signed-in account.
