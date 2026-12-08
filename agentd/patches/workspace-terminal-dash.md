# Terminal and Open dash on a workspace card

- `packages/contracts/src/rpc.ts`: declare `agentd.workspaceSession`, which opens or closes a workspace's terminal or dash.
- `packages/contracts/src/clientRpcPermissions.ts`: guard `agentd.workspaceSession` with the terminal operate scope, since it gives a shell in the workspace.
- `apps/server/src/ws.ts`: route the method to `AgentdWorkspaceSessions`, providing the server's terminals.
- `apps/server/src/ws.test.ts`: mock `AgentdWorkspaceSessions` in the RPC test layer.
- `apps/server/src/server.ts`: add the `AgentdWorkspaceSessions` layer beside the other agentd layers.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the buttons' and notes' copy.

Terminal opens a server terminal session (not tied to a thread, like onboarding's) whose shell runs Engine's `workspace ssh NAME`, and the card shows it with the thread terminal's viewport. Open dash runs `workspace dash NAME --json`, holds it open until Close dash or leaving the page, and opens its one-time sign-in link once in the browser. The dash listens on the loopback address of the computer running Engine: the web opens it in a tab only when the page is served from the primary environment's loopback, the desktop app opens its own computer's in the system browser, except on Linux, whose launcher would put the link in arguments other accounts can read, so the card shows it to copy. Another computer's dash is never forwarded here, since this browser would send its localhost cookies into the workspace: the card shows the address and says it runs on the server's computer (#1834).
