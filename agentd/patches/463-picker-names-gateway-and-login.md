# 463 — The model picker says which account a Claude model bills

A Gateway agent's model families were titled by maker alone (#1613), so "Claude Code · LibraOS" listed its Claude models under "Anthropic", which reads like a direct Anthropic connection. The built-in Claude Code agent's row said only "Claude Code", whether it ran on a Claude Pro login, an API key, or a LibraOS Gateway key the host's environment handed it. Now a gateway's family titles name the gateway ("Anthropic · LibraOS Gateway", "Google · Work GW"), and the built-in Claude agent's source names its sign-in: "Claude Code · Claude Pro", "Claude Code · Claude API Key", or "Claude Code · LibraOS Gateway" when its requests go to the Gateway. Another endpoint keeps its Third-party badge and no suffix. Display only: ids, grouping and selection are unchanged. Codex, opencode and Pi keep their names: their own instances report no sign-in label to tell apart, and their Gateway agents already carry the gateway's name.

Ours: `agentd/patches/463-picker-names-gateway-and-login.md`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `packages/client-runtime/src/providerSubProviders.ts` — Adds `gatewayNameOfInstance`, `subProviderSectionTitle` and `providerSourceLabel`.
- `packages/client-runtime/src/providerSubProviders.test.ts` — Section titles and Claude source labels.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — Family titles name the gateway; a Claude source names its sign-in. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Custom-gateway titles carry the gateway's name; LibraOS Gateway titles and the built-in agent's "Claude Pro". The December 20 sync supplies a stable environment policy fixture.
- `apps/mobile/src/lib/modelOptions.ts` — A Claude agent's provider label names its sign-in. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/lib/modelOptions.test.ts` — The built-in agent's label for a Claude Max login and for a Gateway key. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadSettingsSheet.tsx` — A gateway's family heading names the gateway. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — Family section names, and what the built-in Claude Code's name says about its sign-in.
