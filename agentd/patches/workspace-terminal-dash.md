# Terminal and Open dash on a workspace card

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceSession`, which opens or closes a workspace's terminal or dash. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: guard `agentd.workspaceSession` with the terminal operate scope, since it gives a shell in the workspace. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts`: route the method to `AgentdWorkspaceSessions`, providing the server's terminals. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.test.ts`: mock `AgentdWorkspaceSessions` in the RPC test layer. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts`: add the `AgentdWorkspaceSessions` layer beside the other agentd layers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the buttons' and notes' copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Terminal opens a server terminal session (not tied to a thread, like onboarding's) whose shell runs Engine's `workspace ssh NAME`, and the card shows it with the thread terminal's viewport. Open dash runs `workspace dash NAME --json`, holds it open until Close dash or leaving the page, and opens its one-time sign-in link once in the browser. The dash listens on the loopback address of the computer running Engine, so only this computer's desktop app is given the link; other clients are told where the dash runs (#1834).
