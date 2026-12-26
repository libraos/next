# 566 — Model names read apart without hovering

A gateway (or an agent) that lists a model by its raw id only gave the picker rows such as `claude-opus-4.8` and `claude-opus-4.8-fast`, which a narrow picker cut to the same text, so the variant showed only on hover. `readableModelName` in client-runtime now spells out a Claude, GPT, Gemini or Grok id that carries a version, as its maker writes it: `anthropic/claude-opus-4-8-fast` → "Claude Opus 4.8 Fast", `openai/gpt-5.5-mini` → "GPT-5.5 Mini". A name that already has a space, an id of another family, or one without a version stays as it came. Display only: slugs, selection, search and grouping keep the raw id, and a row whose name was spelled out keeps the raw id as its hover text.

Ours: `packages/client-runtime/src/agentd/modelNames.ts`, `packages/client-runtime/src/agentd/modelNames.test.ts`.

## Upstream files changed

- `packages/client-runtime/package.json` — Exports `./agentd/model-names`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/providerIconUtils.ts` — `getDisplayModelName` spells out a raw id; the trigger's short name starts from that name.
- `apps/web/src/components/chat/ModelListRow.tsx` — A spelled-out row names its raw id on hover. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Raw Claude ids read apart whole at 420 px, keep the id on hover, and pick by id. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/components/chat/composerModelMentions.test.ts` — The `@` menu item reads "Gemini 2.5 Pro".
- `apps/mobile/src/lib/modelOptions.ts` — A mobile model option's label is spelled out the same way. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
