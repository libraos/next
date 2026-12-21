# 587 — Sign-in sets up Cloud Workers (libraos/cloud#587)

Signing in to LibraOS from Next is enough for Cloud Workers: with the sign-in's token the server asks Console for this device's cloud key (`POST /v1/cloud-keys`) and has agentd install it (`agentd cloud setup`, key on stdin). Only for LibraOS's own Job API, only when Console names that same Job API, and only where agentd holds no key; any refusal (a Console without the endpoint included) leaves the sign-in as it was and the paste box in place. A key agentd does not install is revoked again. An account signed in before this gets **Turn on Cloud Workers**, which asks for one more approval in the browser (sign-in purpose `cloud`): the token of the first sign-in was never kept.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `LIBRAOS_JOB_API_URL`; sign-in purpose `cloud`.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — the cloud key step after a `connect` sign-in, and the `cloud` sign-in.
- `apps/server/src/gateway/deviceSignIn.ts` — reads Console's cloud key answer; compares Job API URLs.
- `apps/web/src/components/agentd/CloudWorkersSetup.tsx` — **Turn on Cloud Workers** above the paste box, for a signed-in account on LibraOS's Job API.
- `apps/web/src/components/agentd/StartTaskDialog.browser.test.tsx` — the button's flow, and where it is not offered.

Upstream files:

- `apps/web/src/i18n/translations/de.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/en.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/es.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/fr.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ja.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ko.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/pt-BR.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/ru.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/sv.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/zh.json` adds the Turn on Cloud Workers text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Not done here: Next's own sign-out does not revoke the device's cloud key. Console's `DELETE /v1/cloud-keys/{id}` takes only a token of the device session that made the key, and sign-out signs in afresh (a new session), so the call would answer 404. Signing the device out on Console's LibraOS Next page revokes it.
