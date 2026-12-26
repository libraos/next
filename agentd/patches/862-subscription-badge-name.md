# 862 — The subscription badge names the subscription, not "Included"

Follow-up to [816](816-plan-billing-route.md) and [817](817-plan-badge-narrow.md). With their own Claude Max sign-in and the LibraOS Gateway on a plan, a user saw two green badges, **Included** and **Plan**, that both read "covered by my plan". The badge of a source billed to the user's own subscription now names it: **Claude Max** or **Claude Pro** from the Claude sign-in's label without " Subscription", or the ChatGPT sign-in's label (**ChatGPT**). A sign-in that names no subscription reads **Subscription**, translated. Names are product names and stay English. **Plan**, **Metered** and **Gateway** are unchanged.

The row says the name once. A Claude source used to read "Claude Code · Claude Max"; beside the badge it now reads "Claude Code". The list of a model's sources that opens when a row is pointed at has no badges, so it keeps "Claude Code · Claude Max" to tell the sources apart, and so do a folded source's title, the composer and the mobile picker. The badge tooltip keeps its wording and names the subscription in the parentheses, so a name the badge cuts off is there in full.

The badge is capped at the width that keeps a model's name whole beside it at 420 px, and a longer name ("Claude Enterprise") is cut off with an ellipsis. "Claude Max" is wider than "Included" was, so in a 420 px window the source beside it, already cut to its first letter, now gives way down to its dot before the model's name is cut.

Ours: `agentd/patches/862-subscription-badge-name.md`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Upstream files changed

- `packages/client-runtime/src/providerSubProviders.ts` — Adds `providerSubscriptionName`; `composerModelSource` uses it.
- `packages/client-runtime/src/providerSubProviders.test.ts` — Subscription names for Claude and ChatGPT sign-ins, none without a name or a subscription.
- `apps/web/src/components/chat/ModelListRow.tsx` — The subscription badge shows the name or the fallback, cut off at a width cap; the source can shrink to its dot. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — Passes each source's subscription name; a row beside that badge leaves it out of its source. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Named badges and the fallback, the source without the name, model names whole beside **Claude Max** at 420 px. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/i18n/translations/de.json` — Fallback badge word in German; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` — Fallback badge word in English; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` — Fallback badge word in Spanish; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` — Fallback badge word in French; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` — Fallback badge word in Japanese; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` — Fallback badge word in Korean; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pl.json` — Fallback badge word in Polish; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` — Fallback badge word in Brazilian Portuguese; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` — Fallback badge word in Russian; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` — Fallback badge word in Swedish; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` — Fallback badge word in Chinese; drops **Included**. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/welcome-page.md` — The subscription badge names the subscription; the source no longer does.
