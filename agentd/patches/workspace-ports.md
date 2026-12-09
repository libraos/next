# Workspace ports: see what listens inside and forward a port

- `packages/contracts/src/rpc.ts`: declare `agentd.workspacePorts`.
- `packages/contracts/src/clientRpcPermissions.ts`: it needs the terminal scope, like the workspace's terminal and dash.
- `apps/server/src/ws.ts`: route the method to the workspace sessions service.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the method under `agentd`.
- `apps/web/src/i18n/translations/*.json`: the panel's copy.

A running workspace's card gains Ports. Opening the panel, and its Refresh, run `workspace ports NAME --json` once: each read connects to the workspace, which counts as use, so nothing reads it on a timer. Forward runs `workspace forward NAME PORT --json` and holds the process until Stop forwarding, the workspace stops, or the server exits; the row then shows the local address Engine chose and Open. Forwards outlive the panel and are listed again when it reopens.

The forward listens on the loopback address of the computer running Engine, so Ports is offered only to a client on that computer: the desktop app, or a page on a loopback address. A program's name inside the workspace is data from a machine tasks run in and is shown as text; a local address that isn't `127.0.0.1:PORT` is refused.
