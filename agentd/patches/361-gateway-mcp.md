# 361 — A connected gateway's MCP tools in every thread (#361)

When LibraOS Gateway or a custom gateway serves an MCP endpoint (`POST {gateway origin}/mcp`,
streamable HTTP, `Authorization: Bearer` the gateway key; libraos/computing-gateway#169 adds
`generate_image`), new Claude Code, Codex and opencode threads get it as an HTTP MCP server, so a
skill can turn text into an image through the gateway. Next passes configuration only and makes no
model call. The endpoint is probed with an MCP `initialize` when the gateway is added or its models
are refreshed (LibraOS Gateway also at start); no endpoint, or one that answers without a JSON-RPC
result, attaches nothing and shows no error; an unreachable one keeps the last answer. The key is
read from the secret store at each launch and goes only into the agent's MCP client configuration
(Claude's query options over stdin, Codex's `mcp_servers` override, opencode's `mcp.add`), never a
prompt or the state file. Customize → Connectors lists it under the gateway's name; it is on by
default, switched for every project or per project, and removed with the gateway.

Ours (no upstream counterpart):

- `apps/server/src/agentd/GatewayMcp.ts` (+ test) — Probe, `<state>/gateway-mcp.json` (endpoints and switches, no key), servers for a project, Connectors rows' data. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/AgentdConnectors.ts` (+ test) — Gateway rows for Claude Code, Codex and opencode; scope `gateway` switches through GatewayMcp and cannot be removed.
- `apps/server/src/gateway/CustomGateway.ts` (+ test) — Probe on add, when a key is added and on model refresh; forget on remove.
- `apps/server/src/gateway/LibraosGateway.ts` — Probe on connect and model refresh; forget on disconnect.
- `packages/contracts/src/agentdCustomize.ts` — Connector scope `gateway` and the gateway's name.
- `apps/web/src/components/agentd/CustomizeConnectors.tsx` — Gateway label, the gateway's name as the title, server name and a note in the detail.

Upstream files changed:

- `packages/provider-core/src/server/mcpSession.ts` — `gatewayMcpServers` on the session config and `launchMcpServers`, gateway and plugin servers together for the agents handed servers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/ProviderSessionManager.ts` — Fills `gatewayMcpServers` for the thread's project alongside settings MCP and plugins; an empty built-in app capability set still carries the launch configuration. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/ProviderSessionManager.test.ts` — A GatewayMcp layer option and two tests: a launch gets its project's gateway servers, none without the service. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` — Gateway servers go into the query's `mcpServers` as `http`; Claude still skips plugins' remote servers. Paths moved to `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts` — Thread start, resume and fork read `launchMcpServers`. Paths moved to `apps/server/src/orchestration-v2/Adapters/CodexAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `packages/provider-opencode/src/server/v2/adapter.ts` — The folder's added servers come from `launchMcpServers`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts` — One GatewayMcp layer for the gateways, Connectors and thread launches. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — Three new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/customize.md`, `docs/user/welcome-page.md` — Gateway tools and their connector.

Not done:

- Pi gets no gateway server: Pi has no plugin MCP wiring yet.
- Servers are read when a thread starts or resumes (Claude: when its query opens); a switch applies to new ones.
- Mobile has no Connectors pane, so no row there.
- Generated images are whatever the tool returns; nothing shows them in the thread specially.
