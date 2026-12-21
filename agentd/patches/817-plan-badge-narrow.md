# 817 — The plan badge no longer cuts model names in a narrow picker

Follow-up to [816](816-plan-billing-route.md). The **LibraOS plan** badge was wider than **Included** and **Metered**, and the badge never shrinks, so in a narrow picker (a 420 px window, or the desktop picker beside its effort column) the row cut the model's name instead: "Claude Sonne…". The badge now reads **Plan**, about as wide as its neighbours; its tooltip and accessible name still say "Covered by your LibraOS plan (…)". Every locale's label is the short word for plan.

Ours: `agentd/patches/817-plan-badge-narrow.md`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `apps/web/src/components/chat/ModelListRow.tsx` — The plan badge's label is **Plan**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Model names stay whole beside the plan badge at 420 px, in English and German. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/i18n/translations/de.json` — Plan badge label in German. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — Plan badge label in English. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Plan badge label in Spanish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — Plan badge label in French. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Plan badge label in Japanese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Plan badge label in Korean. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` — Plan badge label in Polish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Plan badge label in Brazilian Portuguese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Plan badge label in Russian. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Plan badge label in Swedish. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Plan badge label in Chinese. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — The plan badge reads **Plan**.
