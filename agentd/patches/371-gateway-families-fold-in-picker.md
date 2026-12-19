# 371 — A Gateway agent's other families fold in the model picker

"Claude Code · LibraOS" and "Codex · LibraOS" list every model the key allows (#145), so the picker showed GPT models under Claude Code and Claude models under Codex as one long flat list. A provider whose custom models name a family (`subProvider`) now also names those families on its snapshot (`subProviders`), which the web and mobile pickers already show as one closed section each ("openai, 8 models"), opened by a click or when the thread's model is inside. The agent's own catalog models stay on top; its full-id rows are the section named after its family. No model is removed, so saved choices, favorites and search are unchanged.

## Upstream files changed

- `packages/provider-core/src/server/snapshotProbe.ts` — `buildServerProvider` lists the families of its custom models as `subProviders`.
- `apps/server/src/provider/Drivers/ClaudeDriver.test.ts` — A Gateway Claude agent's snapshot names its families. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/ProviderRegistry.test.ts` — A Gateway Codex agent's snapshot names its families after the key's models are read. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — Other families and full ids are closed sections in the picker.
