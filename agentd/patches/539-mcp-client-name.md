# #539 — MCP sign-in names LibraOS Next, not T3 Code

The registration name itself changed with #520 (see `520-connector-sign-in.md`), and the sign-in messages a person or agent reads (the failed-registration error, the thread's Sign in notice, the gateway's 401) say LibraOS Next since `24-product-name-in-sentences.md`. This adds a test that holds the registered name there.

Kept: `CODEX_CLIENT_NAME` in `apps/server/src/provider/CodexProvider.ts` stays "T3 Code". It is the originator Codex picks its model catalog by, sent to the Codex app server and never shown to a person; changing it could change which models Codex offers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Upstream files:

- `apps/server/src/mcp/McpClientOAuth.test.ts` — The mock records each registration's `client_name`: "LibraOS Next" without a server environment, "LibraOS Next · <computer>" with one. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
