# core#2014 — Teams walkthrough fixes before Next 0.7.5

A walkthrough as a Member, the Owner and a Viewer of one Team found eight things a customer trips over:

1. A Viewer's Settings → Account said "member of X's team", their limit and Usage limit resets. It now says "Viewer of X" and that the account uses no LibraOS models, with no limit or resets.
2. The Teams heading reads "X · Your role: Member" instead of "you're the Member".
3. The Viewer banner is one line that doesn't repeat the team's name.
4. Money is labelled: a person's "Cloud Workers this month"; All teams' "charged to credits this month" and its "Charged to credits" column.
5. A person row says "Used x of the team allowance" and "Limit: l of the allowance (y of it used)", not two unlabelled percentages. The Team plan's use by member (a Console without teams) says the same.
6. All teams (menu, Settings → Teams tabs) shows with two or more teams, or a team the person owns or views; a Member's only team has none. A Member's row never shows spend.
7. Invite's button is singular for one address: "Invite as Viewer" / "Invite 3 as Viewers", the same for Members.
8. All teams' search and sort show from six rows on.

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/libraosTeams.logic.ts` (+ test) — `showsAllTeams`, `showsTeamSpend`, `inviteButtonLabel`.
- `apps/web/src/components/agentd/libraosAccount.logic.ts` (+ test) — `libraosSignedInAs` names a Viewer and the Team they view.
- `apps/web/src/components/agentd/LibraosAccountCard.tsx` (+ browser test) — The Viewer's Account card.
- `apps/web/src/components/agentd/TeamsTeamView.tsx`, `TeamsAllTeams.tsx`, `TeamInviteDialog.tsx`, `TeamSettings.tsx`, `SidebarTeamsMenu.tsx` (+ `Teams.browser.test.tsx`, `TeamSettings.browser.test.tsx`) — Items 2–8. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/libraosTeams.ts` — Comments: which amount each `spendUsd` is.
- `docs/user/teams.md` — What All teams and the Team view show, and the Viewer's Account.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
