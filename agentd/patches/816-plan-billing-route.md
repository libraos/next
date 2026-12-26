# 816 — LibraOS plan users see Gateway models as covered by their plan, not Metered

Follow-up to [488](488-picker-billing-route.md). A LibraOS Gateway row read **Metered** ("each turn is charged for the tokens it uses") even for an account on a LibraOS plan, whose Gateway use comes out of the plan allowance first. The Gateway's own agents (`libraos*`) now read **LibraOS plan** (**Plan** since 817) while the signed-in account has a plan allowance (the allowance the Usage page shows, read through agentd), and stay **Metered**, charged from LibraOS credits, without one; a Gateway key the sign-in did not make reads neutral since [818](818-gateway-key-account.md). Until the account is read the Gateway row has no badge rather than a wrong one. The read happens only while a picker lists a Gateway source, at most once a minute.

The footer's **Standard** / **Fast** tooltips follow the selected model's route: a subscription's quota or the plan allowance is used faster, a metered model costs more per token, and an unknown route gets neutral wording. A Codex tier the agent describes keeps its own description. A line in the footer says where the selected model's turns are billed, and says nothing when nobody can tell.

Ours: `agentd/patches/816-plan-billing-route.md`, `apps/web/src/components/agentd/ModelBillingLine.tsx`, `apps/web/src/components/agentd/useLibraosLimitAccount.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `packages/client-runtime/src/providerSubProviders.ts` — `providerBillingRoute` takes the LibraOS plan state and returns `plan`; adds `isLibraosGatewaySource`.
- `packages/client-runtime/src/providerSubProviders.test.ts` — Plan and no plan, the Gateway endpoint on a built-in agent, unknown plan.
- `packages/client-runtime/src/state/agentd.ts` — The balance read's comment names the picker as a reader.
- `packages/shared/src/usageLimits.ts` — Exports the plan allowance helper as `libraosPlanAllowance`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/lib/agentdState.ts` — `useAgentdCloudBalance` takes an environment and can stay idle.
- `apps/web/src/components/chat/ModelListRow.tsx` — **LibraOS plan** badge; a Gateway **Metered** tooltip names LibraOS credits. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — Reads the plan when a Gateway source is listed and passes it to the routes. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ComposerModelEffort.tsx` — Route-aware Standard / Fast tooltips and the billing line in the picker footer. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ComposerControlsBar.tsx` — Passes the selected source and environment to the picker footer.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — The plan badge and its tooltip, the Gateway's credits tooltip. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/components/chat/ComposerModelEffort.browser.test.tsx` — Fast tooltip and billing line for each route. This file matches upstream in [the December 20 sync](sync-2026-12-20.md).
- `apps/web/src/i18n/translations/de.json` — Plan badge, billing line and speed copy in German. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — Plan badge, billing line and speed copy in English. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Plan badge, billing line and speed copy in Spanish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — Plan badge, billing line and speed copy in French. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Plan badge, billing line and speed copy in Japanese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Plan badge, billing line and speed copy in Korean. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` — Plan badge, billing line and speed copy in Polish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Plan badge, billing line and speed copy in Brazilian Portuguese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Plan badge, billing line and speed copy in Russian. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Plan badge, billing line and speed copy in Swedish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Plan badge, billing line and speed copy in Chinese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — The three badges, the footer line and what Fast costs on each route.
