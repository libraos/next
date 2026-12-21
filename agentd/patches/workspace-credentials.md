# Credentials panel on a workspace card

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceCredential`, which checks, sets or clears one item inside a workspace. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: guard `agentd.workspaceCredential` with the environment maintain scope, like the workspace's other actions. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route the method to the agentd bridge. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the panel's copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The panel runs Engine's `workspace check` and `workspace set` for the git identity, GitHub and a model key. A value goes to Engine on stdin only and is kept nowhere in Next. "Use this computer's GitHub sign-in" reads `gh auth token` on the server and pipes it to `workspace set`, so the token never reaches a client.
