# core#2014 — Teams in LibraOS Next (libraos/cloud#864 N1–N6)

Console's team API for Next's key (`/v1/me/accounts`, `/v1/me/switch`, `/v1/me/teams/summary`, `/v1/team`, invites, limits, `PATCH /v1/account/settings {billing_only}`, `POST /v1/teams`) behind a typed client, a fake Console in its tests, and the screens on it: the account button names the Team and role, its menu is the switcher (grouped, search from six), All teams, the Team view (seats, people with limits edited in place, invites priced by a dry run, Your seat, the Viewer banner), New team through Stripe checkout, Switch team in the command palette, the billing-only model state in the picker and in a refused turn, and All teams on the first sign-in with two or more Teams. A Console without the team API (404/405) reads as no Teams: every screen stays as it was.

Ours (no upstream counterpart):

- `packages/contracts/src/libraosTeams.ts` — The team schemas and `libraosNoModelsRefusal`.
- `apps/server/src/gateway/consoleTeams.ts` (+ test) — The typed client over Console's team API; the test is a fake Console, plus cloud A+B's own answers (libraos/cloud `572b8526`). Those answers add three fields to cloud#864's table: each account's `kind` (its group), `current: true` on the key's own account, and `key_id` beside `key` on a switch.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — Team reads and writes with the connected key; a switch connects the key Console makes.
- `apps/web/src/lib/libraosGatewayState.ts`, `apps/web/src/lib/libraosTeamsState.ts` — Team queries and commands, the switch toast.
- `apps/web/src/components/agentd/` — `SidebarTeamsMenu`, `TeamsAllTeams`, `TeamsTeamView`, `TeamInviteDialog`, `NewTeamDialog`, `LibraosNoModels`, `useSwitchTeamPaletteItem`, `useLibraosTeamWords`, `useAllTeamsOnFirstSignIn`, `libraosTeams.logic`, and `TeamSettings`, `SidebarAccountMenu` (+ browser tests, `Teams.browser.test.tsx`). See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/_chat.settings.team.tsx` — Its search: `view`, `invite`, `new`.
- `docs/user/teams.md` — Roles, switching, Settings → Teams.

Upstream files changed:

- `packages/contracts/src/rpc.ts` — The ten `libraosGateway.team*`/`switchTeam`/`newTeam` RPCs. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts` — Their writes need environment:maintain, as the key's other uses do. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/libraosGateway.ts` — `LibraosGatewayError.code`: Console's refusal code, worded by the client.
- `packages/contracts/src/index.ts` — Exports `libraosTeams.ts`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/ws.ts` — The RPC handlers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/auth/RpcAuthorization.ts` — The three reads need orchestration:read. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts` — The RPCs' group. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.tsx` — Pushes Switch team. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx` — Stubs Switch team. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — LibraOS models unavailable while the account in use has none, with the line and Switch team. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — That state. The December 20 sync supplies a stable environment policy fixture.
- `apps/web/src/components/chat/ChatBannerLane.tsx` — A turn refused for want of a seat shows the same line, no raw code.
- `apps/web/src/components/settings/settingsSearch.ts` — Settings → Team is Teams; its search words. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json` — The new strings in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/README.md` — Links LibraOS Teams.
