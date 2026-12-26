# core#2014 — Settings → Teams for an account not on Team; seat plural

The person's own account on a plan that is not Team or Enterprise, with nobody else in it (Console's rule), showed the full Team view: seats, Your seat and People with only its owner. It now shows "Your account is not on Team." with Upgrade to Team (Console's Team page) and New team. "1 seats used" reads "1 seat used".

Ours (no upstream counterpart):

- `apps/web/src/components/agentd/libraosTeams.logic.ts` (+ test) — `isPersonalAccount`.
- `apps/web/src/components/agentd/TeamsTeamView.tsx`, `TeamSettings.tsx` (+ `Teams.browser.test.tsx`) — The not-on-Team card and the seat plural. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/teams.md` — The not-on-Team choices.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json` — The new strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
