# 818 — The picker claims a LibraOS plan only for a Gateway key the sign-in made

Follow-up to [816](816-plan-billing-route.md). 816 read **LibraOS plan** on every LibraOS Gateway source while the account agentd is signed in to has a plan. A Gateway source can send a key of another account, so the picker could say "Uses your LibraOS plan allowance" while that other account paid per token.

Which key each source sends: the Gateway's own agents (`libraos*`) send the key the Gateway card connected, either made by signing in (the status names its account) or pasted (no account). A custom gateway (`gw-*`) sends the key typed when it was added, and a built-in agent whose endpoint is the Gateway sends its own key (Claude Code sends the connected key instead unless managed settings name one, which the snapshot cannot show). None of them says which account a key belongs to, and agentd's balance read names no account either, so the accounts cannot be compared.

The `libraos*` agents keep 816's route while their key was made by signing in. A pasted key, a custom gateway at the Gateway's address and a built-in agent sent to the Gateway get a neutral **Gateway** badge (short, like the **Plan** badge from 817) ("billed to the LibraOS account that owns this key"), the same footer line, and the neutral Standard / Fast tooltips. The Gateway status is read only while a picker lists a `libraos*` agent, as the plan is.

Ours: `agentd/patches/818-gateway-key-account.md`, `apps/web/src/components/agentd/ModelBillingLine.tsx`, `apps/web/src/components/agentd/useLibraosLimitAccount.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `packages/client-runtime/src/providerSubProviders.ts` — `providerBillingRoute` takes the sign-in's plan and key origin and returns `gatewayKey` for a Gateway key the sign-in did not make.
- `packages/client-runtime/src/providerSubProviders.test.ts` — Gateway agents with and without a plan, a pasted key, a custom gateway and a built-in agent at the Gateway.
- `apps/web/src/lib/libraosGatewayState.ts` — `useLibraosGateway` can stay idle.
- `apps/web/src/components/chat/ModelListRow.tsx` — Neutral **Gateway** badge and its tooltip. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — Reads the sign-in only when a `libraos*` agent is listed. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — No plan badge on a custom gateway, a built-in agent at the Gateway or a pasted key. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/components/chat/ComposerModelEffort.browser.test.tsx` — Footer line and Fast tooltip for a custom gateway and a pasted key. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
- `apps/web/src/i18n/translations/de.json` — Badge tooltip and footer line in German. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — Badge, tooltip and footer line in English. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Badge tooltip and footer line in Spanish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — Badge tooltip and footer line in French. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Badge tooltip and footer line in Japanese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Badge tooltip and footer line in Korean. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` — Badge tooltip and footer line in Polish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Badge tooltip and footer line in Brazilian Portuguese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Badge tooltip and footer line in Russian. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Badge tooltip and footer line in Swedish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Badge tooltip and footer line in Chinese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — The **Gateway** badge.
