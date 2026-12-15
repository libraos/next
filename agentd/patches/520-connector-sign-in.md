# #520 — Connectors: add by URL, detect sign-in, and Connect

- `packages/contracts/src/rpc.ts` — add `agentd.customizeConnectorProbe`, `…ConnectStart`, `…ConnectComplete` and `…Disconnect` next to the other Customize connector methods.
- `packages/contracts/src/clientRpcPermissions.ts` — the four new methods take maintain access, like adding a connector.
- `apps/server/src/ws.ts` — route the four methods to `AgentdConnectorsService`.
- `apps/server/src/observability/RpcInstrumentation.ts` — count them under `agentd`.
- `apps/server/src/mcp/McpClientOAuth.ts` — register as "LibraOS Next · <this computer's name>": the service shows this name on its consent page and in its list of connected apps, and the computer's name tells a person's computers apart.
- `apps/server/src/server.ts` — give the MCP sign-in the server environment, for that name.
- `apps/web/src/i18n/translations/*.json` — the new Connectors strings in every locale, and "Needs sign-in", which they reuse.

No second OAuth client: `AgentdConnectorsService` calls upstream's `McpClientOAuth` (RFC 9728/8414 discovery, dynamic client registration, PKCE, loopback redirect pasted back through `useMcpSignInDialog`). A connector added for "Every agent" is one of LibraOS Next's own servers (Settings → Tools), so its grant stays in the server's secret store and reaches agents only through Labs → MCP gateway; with the gateway off, Connect says so and each agent signs in when a thread first uses the server.

Agents: every agent session that takes LibraOS Next's own servers gets them through the gateway with this sign-in, so Connect is one action for Claude Code, Codex, opencode and Pi alike. A connector written into one agent's own configuration has no Connect yet: Claude Code still asks for its sign-in in the thread that first uses it (`mcp_authenticate`), Codex's own login (`mcpServer/oauth/login`) is not wired in, and opencode and Pi connectors are not edited here, with the reason shown as before.
