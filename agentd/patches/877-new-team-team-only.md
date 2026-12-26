# cloud#877 — Only Team plan users open a new team

Owner decision (12-16): a person opens a new team only from their own account, and only while it is on Team (active or trialing). Console refuses everyone else on `POST /v1/teams` (`team_plan_required`, or `owner_only` for a key that is not the person's own account) and says on `GET /v1/me/teams/summary` whether the person may (`can_open_team`). Next shows New team (account menu, All teams, the New team dialog's `?new` link) only when Console says so; a Console that does not say is read by its rule: the account in use is the person's own, as its owner, on Team and paid up. A `?new` link for someone who may not opens nothing and shows the team view. The not-on-Team card keeps only Upgrade to Team. A New team Console refuses anyway shows Console's words, with what it says to do.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosTeams.ts` — `LibraosTeamsSummary.canOpenTeam`, absent when Console does not say.
- `apps/server/src/gateway/consoleTeams.ts` (+ test) — Reads `can_open_team`; a refused New team carries Console's `action` after its message.
- `apps/web/src/components/agentd/libraosTeams.logic.ts` (+ test) — `canOpenTeam(current, summary)`: Console's word, else its rule.
- `apps/web/src/components/agentd/SidebarTeamsMenu.tsx` (+ `SidebarAccountMenu.browser.test.tsx`) — New team in the menu by that; the summary is read while the menu is open. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/agentd/TeamSettings.tsx`, `TeamsTeamView.tsx` (+ `Teams.browser.test.tsx`) — All teams' button and the dialog by that, `?new` falls back to the team view; the not-on-Team card without New team. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/lib/libraosTeamsState.ts` — Console's own words for `team_plan_required` and `owner_only` on New team.
- `docs/user/teams.md` — Who can open a team.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The not-on-Team card's New team line removed from every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
