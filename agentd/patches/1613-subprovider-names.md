# 1613 — Maker names for a gateway's model families

A gateway's models are grouped by the family prefix of their id (`subProvider`), and the pickers showed that prefix as it came: `anthropic`, `gemini`, `openai`, `Qwen`. One helper, `subProviderDisplayName` in client-runtime, now gives the maker name wherever a family is shown: `anthropic` → Anthropic, `openai` → OpenAI, `gemini`/`google` → Google, `qwen` → Qwen, `deepseek` → DeepSeek, `moonshotai`/`moonshot` → Moonshot AI, `z-ai`/`zai`/`zhipu` → Zhipu AI, `minimax` → MiniMax, `meta-llama`/`meta` → Meta, `mistralai`/`mistral` → Mistral AI, `x-ai`/`xai` → xAI, matched case-insensitively. An unknown all-lowercase prefix gets a capital first letter; any other stays as it is. Display only: ids, slugs, `subProvider` values, grouping, search and stripping the prefix from a model's name keep the raw value. Row logos are unchanged. The composer trigger shows no family name (it shows the model's name without its prefix), so it needed no change.

Ours: `packages/client-runtime/src/providerSubProviders.test.ts`, `apps/web/src/components/chat/composerModelMentions.test.ts`.

## Upstream files changed

- `packages/client-runtime/src/providerSubProviders.ts` — Adds `subProviderDisplayName`.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — A family section's title shows the maker name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelListRow.tsx` — A model row's family text shows the maker name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelMentionChip.tsx` — A model chip's popover names the maker.
- `apps/web/src/components/chat/composerModelMentions.ts` — An `@` menu model item names the maker. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ProviderModelsSection.tsx` — A Settings model row names the maker, and shows it once: the 2026-12-02 sync had left four more copies beside the row's buttons. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Section titles and row text for mixed-case and unknown families; picking a row sends its raw id. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/components/settings/ProviderModelsSection.browser.test.tsx` — A Settings row names its maker once. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadSettingsSheet.tsx` — A family heading in the mobile picker shows the maker name. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/ThreadSettingsRows.shared.tsx` — A mobile model row's subtitle and accessibility label name the maker. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/use-composer-command-menu.ts` — A mobile `@` menu model item names the maker. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/mobile/src/features/threads/use-composer-command-menu.test.ts` — That item, with its raw model id kept. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
- `apps/mobile/src/lib/enrichedLinkPresentation.ts` — A mobile model link names the maker.
- `apps/mobile/src/lib/enrichedLinkPresentation.test.ts` — That link, with its reference unchanged.
