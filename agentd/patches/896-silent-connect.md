# 896 — A Cloud workspace connects without a browser step (libraos/cloud#896)

Connecting a Cloud workspace as a machine (Run on → Cloud, or **Connect as machine**) gave the workspace a LibraOS sign-in of its own with a device code the person approved in a browser, once per workspace. Console now mints that sign-in from this computer's own (libraos/cloud#899): an RFC 8693 token exchange at `POST /oauth/token` with this computer's access token as the subject and the workspace's Console id (`cws_…`, Engine's `console_id`) as the audience. Its answer is an approved code's, so everything after it is unchanged: the same workspace record, relay host registration, Gateway key (core#2069) and sign-out/revoke with the workspace's own token.

This computer kept no token of its own sign-in before: only its Gateway key, which Console refuses as a subject. A LibraOS sign-in now also keeps the sign-in (access and refresh token) in the server's secret store, as the workspace sign-ins are kept, and drops it at sign-out or when a pasted key replaces the account. Its refresh token is traded one at a time, since a spent one coming back signs this computer out on Console. Nothing about signing out on Console changes.

The browser approval stays, unchanged and with nothing said of it, when the workspace has no Console id, this computer's sign-in is from before this build or ended, or Console doesn't mint (no `/oauth/token`, `unsupported_grant_type`, `invalid_target`, rate limited, unavailable, or an answer for another workspace, which is signed out again). A kept token Console refuses is traded once and tried again.

Ours (no upstream counterpart):

- `apps/server/src/gateway/deviceSession.ts` — this computer's kept sign-in and its lock.
- `apps/server/src/gateway/deviceSignIn.ts` — a token answer carries its refresh token and lifetime.
- `apps/server/src/gateway/LibraosGateway.ts` (+ test) — sign-in keeps it; sign-out and a pasted key drop it.
- `apps/server/src/agentd/workspaceRelay.ts` — the refresh trade and the exchange. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test) — Connect tries the exchange before the device code. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/agentdWorkspaces.ts` (+ test), `packages/contracts/src/agentd.ts` — a workspace's `consoleId` from Engine's list.
- `apps/server/src/agentd/relay/testRelay.ts` — the test Console mints workspace sign-ins. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/workspaces.md` — the first connection needs no step of the person's.

Upstream files changed: none.
