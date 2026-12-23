# 2165 — Where a company's chat goes, and what it may spend (libraos/core#2165)

Follow-ups to [2155](2155-company-gateway-by-sign-in.md) and [2161](2161-cloud-agreement.md). A chat never goes to another place, or gets other limits, than what the person sees.

What a reader of the code would not guess:

- Any signed-in account's balance is asked, not only an Enterprise one's: the balance names the company gateway by itself, and the plans that say Enterprise may have failed. The status then says `enterpriseUnread`, and such a chat waits instead of going out from this computer.
- With `setUp: "here"`, the balance's `gateway.url` is the address the key in Engine is for. The app compares it with where Engine opens workspaces now before it opens or wakes one, since the person can change Engine without LibraOS knowing.
- **Cloud** picked before LibraOS answered waits for whose limits it gets. When they turn out to be the person's own and were never confirmed, the price dialog comes then and the message stays.
- "No company gateway" is remembered for a LibraOS that doesn't answer. A sign-in sets the gateway again, so it forgets that, and an answer from before it doesn't count while the next is on its way.
- After the agreement's wait, the account, the place and the limits are read again. Any difference opens nothing.
- Console's word that there is no key stands until Console gives another, so a removal Engine was too busy for is made later, also while Console is down.
- A gateway changed in Settings on another team isn't recorded: that team gets no key here, and the record would replace the choice made for the account that signed in.
- Engine can list a workspace as running after its gateway saved it, so its list is read again for five minutes. One the person woke themselves looks the same, and is left alone.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosGateway.ts` — `enterpriseUnread`, and whose address `gateway.url` is.
- `apps/server/src/gateway/companyGatewayKey.ts` — retries, lasting removals, and a key that was never installed.
- `apps/server/src/gateway/gatewayCredits.ts` — the address of the key's own gateway.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — the balance as the plans' stand-in, and the longer look for closed workspaces.
- `apps/server/src/agentd/companyWorkspaces.ts` (+ test) — workspaces Engine is late to list as saved.
- `apps/web/src/components/agentd/companyCloud.logic.ts` (+ test), `companyCloud.ts` — what is known, being asked, and remembered.
- `apps/web/src/components/agentd/cloudRun.logic.ts` (+ test), `cloudRun.ts` — the terms of a Send, and the No project folder.
- `apps/web/src/components/agentd/useRunOnSend.tsx` — a failed Cloud Send says Cloud, whatever Run on shows since.
- `apps/web/src/components/agentd/CloudAgreement.tsx` — an empty text is unreadable.
- `apps/web/src/lib/libraosGatewayState.ts` — a sign-in forgets that there was no company gateway.
- `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx` — the sends, in the app.
- `docs/user/workspaces.md`.

Upstream files changed:

- `apps/web/src/components/BranchToolbar.tsx` — Auto balance leaves Cloud in the wide composer too, as in the compact one.
- `apps/web/src/i18n/translations/de.json` — two new messages.
- `apps/web/src/i18n/translations/en.json` — two new messages.
- `apps/web/src/i18n/translations/es.json` — two new messages.
- `apps/web/src/i18n/translations/fr.json` — two new messages.
- `apps/web/src/i18n/translations/ja.json` — two new messages.
- `apps/web/src/i18n/translations/ko.json` — two new messages.
- `apps/web/src/i18n/translations/pl.json` — two new messages.
- `apps/web/src/i18n/translations/pt-BR.json` — two new messages.
- `apps/web/src/i18n/translations/ru.json` — two new messages.
- `apps/web/src/i18n/translations/sv.json` — two new messages.
- `apps/web/src/i18n/translations/zh.json` — two new messages.
