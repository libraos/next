# cloud#886 — "Generate invite links" in Settings → Team

Owner decision (12-17): a Team's owner may have LibraOS email no invite. Console then answers each new invite's join link once (`POST /v1/team/invites`: `by_link`, `invite_url`), keeps the setting on the account (`GET /v1/team` `account.invite_by_link`, `PATCH /v1/account/settings {invite_by_link}`, owner only) and marks pending link invites (`by_link`). Next shows the setting to owners (a managed team's manager and a billing-only owner too) when Console has it, and after an invite in link mode a view of each email and its link with Copy and Copy all (`email<TAB>link` lines), beside the warning that links are shown once and join whoever holds them. The links live only in that view's state: no log, storage or telemetry, and closing it drops them. A pending link invite carries a Link marker; inviting the address again gives a new link, as Console revokes the old one. A Console without the setting shows nothing new.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosTeams.ts` — `LibraosTeamInvite.byLink`, `LibraosTeamSentInvite.inviteUrl`, `LibraosTeam.inviteByLink` (absent from an older Console), the setting's input and result.
- `apps/server/src/gateway/consoleTeams.ts` (+ test) — Reads the setting and `by_link`; writes the setting as `billing_only` is written; passes a sent invite's link only when it is a Console page (https, or the development Console's own).
- `apps/server/src/gateway/LibraosGateway.ts` — `teamSetInviteByLink` with the connected key; the team client gets the Console origin.
- `apps/web/src/lib/libraosGatewayState.ts`, `apps/web/src/lib/libraosTeamsState.ts` — The setting's command; the Team is read again after it.
- `apps/web/src/components/agentd/TeamInviteLinks.tsx` — The setting, the warning and the links view.
- `apps/web/src/components/agentd/TeamInviteDialog.tsx`, `TeamsTeamView.tsx`, `libraosTeams.logic.ts` (+ `Teams.browser.test.tsx`, `libraosTeams.logic.test.ts`) — The links view after a link-mode invite, the setting under the seats, the Link marker, Copy all's text. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/teams.md` — Generating invite links.

Upstream files changed:

- `packages/contracts/src/rpc.ts` — The `libraosGateway.teamSetInviteByLink` RPC. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — It needs environment:maintain, as the other team writes do. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — Its handler. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — Its group. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The new strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
