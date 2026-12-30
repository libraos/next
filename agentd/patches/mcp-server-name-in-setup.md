# Setup steps use the app's own MCP server name

"Use in another app" told people to add the app's MCP server to Hermes Agent and OpenClaw as `t3code`. The commands and steps now say `agentd-next` (`APP_MCP_SERVER_NAME`), the name every agent the app starts already sees. The name is `libraos-next` since [the rename](rename-app-mcp-server.md). This replaces the "kept" entries for that name in `24-product-name-in-sentences.md` and `884-remaining-t3-names.md`.

The name is only a label in the other app's configuration. The app does not read that configuration or match the name on a connection, so a server already added as `t3code` keeps working and needs no change. Tool labels recognize both names (`t3McpToolPresentation.test.ts`).

The two Hermes steps are translated text, so they spell the name out; the commands use the constant. `apps/web/src/components/agentd/mcpServerName.test.ts` (ours) checks the English text: Hermes Agent's command and manual steps and OpenClaw's commands must match exactly, each in its own list, with the constant as the server name. It also fails if any app's commands or steps name upstream. The steps' entries in `agentd/upstream-names.allow.json` are removed, so `i18n:check` covers every language.

## Files

- `apps/web/src/components/mcp/mcpApps.ts` — Hermes and OpenClaw commands and steps name `agentd-next`.
- `apps/web/src/i18n/translations/*.json` — regenerated; two new keys, each locale's translation carried over.
