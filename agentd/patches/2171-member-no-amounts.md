# 2171: a team member sees no money amount

libraos/core#2171: members of a LibraOS team are not to see billing (libraos/cloud#729), but Next showed them US dollars, worked out on the computer from the agents' own records at API list prices. They read those as the bill.

While this computer is signed in to LibraOS as a **member**, views leave their amounts out. Owners, managers, Viewers, people on their own plan and people not signed in see what they saw.

What a reader of the code would not guess:

- One rule, `useAmountsHidden` in `amounts.ts`. A new view with an amount asks it, and none works out who is signed in.
- Console answers a Viewer's key as a member's (`libraosMemberCredits`), so the role in the team list decides between them. A member's balance answer without a role yet hides the amounts.
- LibraOS's last answer for each account is kept in the browser (`libraos:team-member:v1`), for the next start and for a read that fails. An answer being read again counts as none, since after a switch it can be another account's.
- A member keeps the controls for a cap or a limit, with the numbers in them. A cloud task's cap is no longer lowered to the balance for them, as the field would then show it.
- An automation's draft keeps its budget and spending cap: **Enable** approves exactly what the card shows.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/amounts.ts`, `libraosAccount.logic.ts` (+ test): the rule.
- `apps/web/src/components/agentd/`: the task, workspace, Cloud, balance, plan and team views that ask it.
- `apps/web/src/components/agentd/Teams.browser.test.tsx`: the Usage page and a task card for each role, the switch, and a start before LibraOS answers.
- `apps/web/src/components/agentd/LibraosPlanResets.browser.test.tsx`: loads the route before its timeout starts.
- `packages/shared/src/agentdThreadTask.ts` (+ test): the note of an ended task without its cost.
- `docs/user/usage.md`, `docs/user/teams.md`.

Upstream files changed:

- `apps/web/src/components/usage/UsagePage.tsx`: for a member no Cost view, amounts or model prices, and the page opens on Tokens.
- `apps/web/src/components/usage/UsageModelDialog.tsx`: the same for one model.
- `apps/web/src/components/usage/UsageLimitsPooled.tsx`: no credit line, and no "$0 cap".
- `apps/web/src/components/chat/V2ItemInspector.tsx`: the ended task's note without its cost.
- `apps/web/src/routes/__root.tsx`: mounts `AmountsKeeper`, which keeps the last answer.
- `apps/web/src/i18n/translations/*.json`: five new messages in every locale.
