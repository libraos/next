# 376 — LibraOS plan allowance in Usage Limits

- `packages/shared/src/usageLimits.ts` — Maps LibraOS allowance windows alongside any separate worker minutes meter.
- `packages/shared/src/usageLimits.test.ts` — Covers percentage-only, minutes-only and hybrid balances.
- `apps/web/src/components/usage/UsageLimitsPooled.tsx` — Renders the LibraOS plan allowance above its separate worker minutes and credit balance.
- `apps/web/src/components/usage/UsageLimitsPooled.browser.test.tsx` — Exercises the allowance, resets and worker minutes in percentage-only, minutes-only and hybrid readings.
- `apps/web/src/i18n/translations/de.json` — Translates the allowance and current-plan labels into German.
- `apps/web/src/i18n/translations/en.json` — Registers the allowance and current-plan labels.
- `apps/web/src/i18n/translations/es.json` — Translates the allowance and current-plan labels into Spanish.
- `apps/web/src/i18n/translations/fr.json` — Translates the allowance and current-plan labels into French.
- `apps/web/src/i18n/translations/ja.json` — Translates the allowance and current-plan labels into Japanese.
- `apps/web/src/i18n/translations/ko.json` — Translates the allowance and current-plan labels into Korean.
- `apps/web/src/i18n/translations/pt-BR.json` — Translates the allowance and current-plan labels into Brazilian Portuguese.
- `apps/web/src/i18n/translations/ru.json` — Translates the allowance and current-plan labels into Russian.
- `apps/web/src/i18n/translations/sv.json` — Translates the allowance and current-plan labels into Swedish.
- `apps/web/src/i18n/translations/zh.json` — Translates the allowance and current-plan labels into Chinese.
