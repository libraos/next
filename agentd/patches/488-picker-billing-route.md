# 488 — The model picker says who pays for a model, and what Standard / Fast / Ultracode cost

Every Gateway row read like any other source ("Codex · LibraOS"), so a user could not tell before sending whether a turn used their own plan or was charged per token. Each row now carries a badge: **Included** when the source signs in with a plan (a Claude or ChatGPT subscription), **Metered** when it bills per token (a LibraOS Gateway agent, a host Gateway key, an API key). Its tooltip names the account. A custom gateway, a relay, Bedrock or an unknown sign-in get no badge: the snapshot cannot tell who pays. The route is read from the auth every agent reports, so Claude Code, Codex, opencode and Pi are treated alike; Codex signed in with ChatGPT reads Included.

The footer's **Standard** / **Fast** segments and the **Ultracode** toggle explain themselves on hover: Fast is the same model at a higher per-token price, Ultracode runs parallel subagents and uses many times the tokens. A Codex tier the agent describes keeps its own description.

Not yet done from #488: grouping rows by billing route, a route filter, live quota on subscription groups, run-mode cards, and the mobile picker. The LibraOS plan route and the one-line "billed to" summary came with [816](816-plan-billing-route.md).

Ours: `agentd/patches/488-picker-billing-route.md`.

## Upstream files changed

- `packages/client-runtime/src/providerSubProviders.ts` — Adds `providerBillingRoute`.
- `packages/client-runtime/src/providerSubProviders.test.ts` — Subscription, metered and unknown routes.
- `apps/web/src/components/chat/ModelListRow.tsx` — Included / Metered badge with a tooltip naming the account.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — Passes each source's billing route to its rows.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — A Claude Team row reads Included, a LibraOS Gateway row Metered.
- `apps/web/src/components/chat/ComposerModelEffort.tsx` — Tooltips on Standard, Fast and Ultracode.
- `apps/web/src/components/chat/ComposerModelEffort.browser.test.tsx` — The three tooltips.
- `apps/web/src/i18n/translations/de.json` — Billing badge and speed copy in German.
- `apps/web/src/i18n/translations/en.json` — Billing badge and speed copy in English.
- `apps/web/src/i18n/translations/es.json` — Billing badge and speed copy in Spanish.
- `apps/web/src/i18n/translations/fr.json` — Billing badge and speed copy in French.
- `apps/web/src/i18n/translations/ja.json` — Billing badge and speed copy in Japanese.
- `apps/web/src/i18n/translations/ko.json` — Billing badge and speed copy in Korean.
- `apps/web/src/i18n/translations/pl.json` — Billing badge and speed copy in Polish.
- `apps/web/src/i18n/translations/pt-BR.json` — Billing badge and speed copy in Brazilian Portuguese.
- `apps/web/src/i18n/translations/ru.json` — Billing badge and speed copy in Russian.
- `apps/web/src/i18n/translations/sv.json` — Billing badge and speed copy in Swedish.
- `apps/web/src/i18n/translations/zh.json` — Billing badge and speed copy in Chinese.
- `docs/user/welcome-page.md` — What the badges and the footer's speed choices mean.
- `apps/web/src/components/chat/ProviderModelPicker.tsx` — The composer's model button names the source, never the agent: LibraOS, a gateway's name, or how the agent's own sign-in is billed (plan name, API key). Every agent; only when the agent has more than one source.
- `packages/client-runtime/src/providerSubProviders.ts` — Adds `composerModelSource`, the one rule web and both mobile clients use for the source before the model.
- `apps/mobile/src/components/ComposerModelControl.tsx` — The composer's model control names the source in place of the account name.
- `apps/mobile/src/features/threads/ThreadComposer.tsx` — Hands the control the provider and the provider list.
- `apps/mobile-nitro/src/features/modelPicker/ModelPicker.tsx` — The model summary carries the source's name.
- `apps/mobile-nitro/src/features/thread/Composer.tsx` — The model chip shows the source before the model.
