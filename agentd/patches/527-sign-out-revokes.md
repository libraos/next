# #527 — MCP sign-in: Sign out also revokes the grant at the service

- `apps/server/src/mcp/McpClientOAuth.ts` — keep the issuer's `revocation_endpoint` with the grant, and after Sign out removes the grant, post its refresh token (else its access token) there per RFC 7009, with the client authenticated as for the token endpoint. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The grant is removed first and the revocation runs after, outside the refresh lock, with a 5-second limit and no retry: a refusal, an outage or a timeout is logged and Sign out still succeeds. An issuer without `revocation_endpoint` gets no request. The endpoint passes the same address policy as the token endpoint, and a client secret from settings goes there only on the issuer's or the token endpoint's origin. Grants signed in before this change carry no endpoint, so their sign-out revokes nothing until the next sign-in.

Every Sign out goes through this method (Settings → Tools, Customize → Connectors, and removing or moving a server), and every agent reaches these servers through the MCP gateway, so it holds for Claude Code, Codex, opencode and Pi alike.
