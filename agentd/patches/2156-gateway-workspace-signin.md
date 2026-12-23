# 2156 — A workspace on the company gateway connects without a browser step (libraos/core#2156)

[896](896-silent-connect.md) mints a workspace's LibraOS sign-in from this computer's own, but only for a workspace with a Console id. One on a computing gateway has none, so its first connection still asked for a browser approval, the last one an Enterprise member met after signing in.

Console's token exchange also takes `audience=gateway:NAME` for a workspace on the account's company gateway, and answers `workspace_id` `gw:NAME`. Connect uses it only when Console's credits answer says the account is on its company gateway (`gateway`, with an address) and the workspace's gateway has that address's origin. Engine's list names the origin only for a workspace on another gateway than the one set now; for the others it comes from `workspace defaults`, read after the server inside is installed, and the list is then read once more, since the setting can change during the install. Whatever can't be read or isn't named counts as another gateway: LibraOS is never sent such a workspace's name in an exchange, and the browser approval follows as before. It also follows any refusal, an older Console's included.

Everything after the exchange is 896's. One thing differs on Console: minting again for a name signs the earlier sign-in out. A workspace that lost its registration inside is connected again with its earlier record still kept, and that record's refresh token would be dead when its host's end is confirmed. So its access token is renewed before the exchange when it has run out.

Ours (no upstream counterpart):

- `apps/server/src/agentd/AgentdWorkspaceSessions.ts` (+ test) — which workspaces the exchange may name, and the renewal.
- `apps/server/src/agentd/workspaceRelay.ts` — the exchange's audience apart from the workspace id it answers.
- `apps/server/src/agentd/relay/testRelay.ts` — the test Console mints for a company gateway's workspace.
- `docs/user/workspaces.md` — which workspaces connect with no step of the person's.

Upstream files changed:

- `apps/server/src/server.ts` — the workspace sessions get the LibraOS Gateway service, the RPC handlers' own instance.
