# 376 — LibraOS plan allowance in Usage Limits

- `packages/shared/src/usageLimits.ts` — Maps LibraOS allowance windows alongside any separate worker minutes meter. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/src/usageLimits.test.ts` — Covers percentage-only, minutes-only and hybrid balances. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/usage/UsageLimitsPooled.tsx` — Renders the LibraOS plan allowance above its separate worker minutes and credit balance. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/usage/UsageLimitsPooled.browser.test.tsx` — Exercises the allowance, resets and worker minutes in percentage-only, minutes-only and hybrid readings.
- `apps/web/src/i18n/translations/de.json` — Translates the allowance and current-plan labels into German. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — Registers the allowance and current-plan labels. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Translates the allowance and current-plan labels into Spanish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — Translates the allowance and current-plan labels into French. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Translates the allowance and current-plan labels into Japanese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Translates the allowance and current-plan labels into Korean. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Translates the allowance and current-plan labels into Brazilian Portuguese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Translates the allowance and current-plan labels into Russian. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Translates the allowance and current-plan labels into Swedish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Translates the allowance and current-plan labels into Chinese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
