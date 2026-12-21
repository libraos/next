# 463 — The built-in Claude Code uses its own sign-in, not a Gateway key from the host

Claude Code ranks `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` in its env above a claude.ai login. When the environment AgentD Next starts from exports the LibraOS Gateway's address with a key (an agentd shell, a launcher), every Claude agent inherited them, so the built-in agent billed the Gateway and the user's Claude Pro or Max plan was never used. Now a Claude process drops `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the host env when that address is the Gateway's. The "Claude Code · LibraOS" agent sets them on itself and is unchanged; an agent's variables or Claude's own settings files can still send any agent to the Gateway. Another endpoint from the host stays. Codex, opencode and Pi are untouched: they read no Anthropic variables, and their Gateway agents carry their own key.

The model picker's source label is cut short in the narrow web picker, so a cut-off source (and model name) is named in full on hover.

Ours: `agentd/patches/463-built-in-claude-skips-host-gateway-key.md`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `apps/server/src/provider/Drivers/ClaudeHome.ts` — `mergeClaudeProcessEnvironment` leaves a host Gateway address and key out.
- `apps/server/src/provider/Drivers/ClaudeHome.test.ts` — Host Gateway key dropped; an agent's own Gateway variables and another host endpoint kept.
- `apps/web/src/components/chat/ModelListRow.tsx` — A cut-off source label is titled in full on hover, as the model name already was. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — The cut-off "Claude Code · Claude Pro" is titled on hover. The December 20 sync supplies a stable environment policy fixture.
- `docs/user/welcome-page.md` — The built-in Claude Code no longer takes a host Gateway key.
