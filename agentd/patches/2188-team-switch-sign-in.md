# 2188: A team switched to needs its own sign-in for Cloud

After a switch of teams in the app, this computer's LibraOS sign-in is still the first team's, and LibraOS Console gives a company gateway key only to the account a sign-in is of. The app says so where a message would go to Cloud, starts the sign-in, and holds the message until the team's own workspace is ready. The server's side is `needsSignIn` in `apps/server/src/gateway/companyGatewayKey.ts` and `connectWithToken` in `LibraosGateway.ts`; the app's is the `signIn` state in `companyCloud.logic.ts` and the notice in `CompanySignIn.tsx`.

What to know before changing it:

- **The browser decides which team is signed in to.** Console approves for the team it is on there, and has no way to be told which one the app wants. So the server compares, and refuses an approval for another team (`other_account`): it would take the person back to the team they left. That sign-in is signed out again.
- **A sign-in that waits ends on a switch.** It was for the team before.
- **A Viewer is never asked.** Console gives them no key by any sign-in.
- **Nor is someone with a gateway key of their own in Engine**, which works for every team. A chat they put on Cloud asks about that key instead ([2211](2211-own-key-blocks-company-gateway.md)). Engine is asked for that once per credits read, not at every look.
- **The notice goes by an answer from after the sign-in.** The one read before it still says that a sign-in is needed, so `companyCloudAtom` drops it by its time. A read that fails leaves the notice up.
- **A sign-in from the notice hands back to no page** (`"stay"` in `libraosGatewayState.ts`). Otherwise the next visit to Settings would announce it, and a person's first sign-in opens All teams, away from the waiting message.
- **`unready` is the account's own workspace that Engine has no key for.** One this app disconnected stays offline until Engine has the key. One that is connected stays so: the person can have taken their own gateway out in Settings.
- **Accounts are kept by LibraOS's id here too** (`companyAccount`, `libraosAccountKey`): teams can share a name, and a switch and a sign-in can word one team's name differently. What a preview of 0.9.4 kept by name is not read again, so the first new chat starts on the default model.

Upstream files changed:

- `apps/web/src/i18n/translations/en.json`: the new copy in English, as `i18n:generate` writes it.
- `apps/web/src/i18n/translations/de.json`: the new copy in German.
- `apps/web/src/i18n/translations/es.json`: the new copy in Spanish.
- `apps/web/src/i18n/translations/fr.json`: the new copy in French.
- `apps/web/src/i18n/translations/ja.json`: the new copy in Japanese.
- `apps/web/src/i18n/translations/ko.json`: the new copy in Korean.
- `apps/web/src/i18n/translations/pl.json`: the new copy in Polish.
- `apps/web/src/i18n/translations/pt-BR.json`: the new copy in Brazilian Portuguese.
- `apps/web/src/i18n/translations/ru.json`: the new copy in Russian.
- `apps/web/src/i18n/translations/sv.json`: the new copy in Swedish.
- `apps/web/src/i18n/translations/zh.json`: the new copy in Chinese.
