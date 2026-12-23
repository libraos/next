# 2171: a team member sees no money amount

libraos/core#2171: members of a LibraOS team are not to see billing (libraos/cloud#729), but Next showed them US dollars, worked out on the computer from the agents' own records at API list prices. They read those as the bill.

While this computer is signed in to LibraOS as a **member**, views leave their amounts out. Owners, managers, Viewers, people on their own plan and people not signed in see what they saw.

What a reader of the code would not guess:

- One rule, `useAmountsHidden` in `amounts.ts`. A new view with an amount asks it, and none works out who is signed in. A view that shows a reason in Engine's, a gateway's or LibraOS's own words passes it through `useReasonText` there, which takes the amounts out for a member: a refusal at a limit names the limit.
- It is the desktop and web app's. The mobile app and the usage commands still show costs.
- Console answers a Viewer's key as a member's (`libraosMemberCredits`), so the role in the team list decides between them. An account LibraOS never told of here shows none until its role is in, also when it can't be read (core#2173).
- LibraOS's last answer for each account is kept in the browser (`libraos:team-member:v1`), for the next start and for a read that fails, with the account last signed in even when its role isn't known. An answer being read again counts as none, since after a switch it can be another account's.
- Another client's switch shows here only as another account in the Gateway's status. The balance and the team list are read again for that (`gatewayAccount` in `libraosGatewayState.ts`), or the last account's role would be kept for this one. A switch made here counts from Console's answer, before the status is read again.
- A member keeps the controls for a cap or a limit, with the numbers in them. A cloud task's cap is no longer lowered to the balance for them, as the field would then show it.
- An automation keeps its budget and spending cap where **Enable** is offered, which approves exactly what is shown. Once it is on, a member reads it without its dollars.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/amounts.ts`, `libraosAccount.logic.ts` (+ test): the rule.
- `apps/web/src/lib/libraosGatewayState.ts`, `libraosGatewayState.logic.ts`: whose key is connected, what is read again when that changes, and the account a switch here connected.
- `apps/web/src/components/agentd/`: the task, workspace, Cloud, balance, plan, team and automation views that ask it.
- `apps/web/src/components/agentd/Teams.browser.test.tsx`: the Usage page and a task card for each role, the switches, the starts before LibraOS answers, and an automation on and off.
- `apps/web/src/components/ChatView.runOnCloud.browser.test.tsx`: a refused wake as a member reads it.
- `apps/web/src/components/agentd/LibraosPlanResets.browser.test.tsx`: loads the route before its timeout starts.
- `packages/shared/src/agentdThreadTask.ts` (+ test): the note of an ended task without its cost.
- `docs/user/teams.md`: what a Member sees, and the exceptions.

Upstream files changed:

- `apps/web/src/components/usage/UsagePage.tsx`: for a member no Cost view, amounts or model prices, and the page opens on Tokens.
- `apps/web/src/components/usage/UsageModelDialog.tsx`: the same for one model.
- `apps/web/src/components/usage/UsageLimitsPooled.tsx`: no credit line, and no "$0 cap".
- `apps/web/src/components/chat/V2ItemInspector.tsx`: the ended task's note without its cost.
- `apps/web/src/routes/__root.tsx`: mounts `AmountsKeeper`, which keeps the last answer.
- `apps/web/src/i18n/translations/de.json`: five new messages.
- `apps/web/src/i18n/translations/en.json`: five new messages.
- `apps/web/src/i18n/translations/es.json`: five new messages.
- `apps/web/src/i18n/translations/fr.json`: five new messages.
- `apps/web/src/i18n/translations/ja.json`: five new messages.
- `apps/web/src/i18n/translations/ko.json`: five new messages.
- `apps/web/src/i18n/translations/pl.json`: five new messages.
- `apps/web/src/i18n/translations/pt-BR.json`: five new messages.
- `apps/web/src/i18n/translations/ru.json`: five new messages.
- `apps/web/src/i18n/translations/sv.json`: five new messages.
- `apps/web/src/i18n/translations/zh.json`: five new messages.
- `docs/user/usage.md`: what Usage shows a team member, and where costs still show.
