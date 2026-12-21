# Console relay: a computer signed in to LibraOS becomes a relay host

Until now a computer became a relay host only with a host token from a Computing Gateway
(`relay-host.md`). **Settings → Relay → Turn on remote access** now runs a LibraOS device sign-in
with the purpose `relay`. Its access token is used once, for `POST {console}/v1/relay/hosts`
(libraos/cloud#642). The host token in the answer goes to the server's secret store
(`libraos-relay-host-token`). `relay.json` keeps the Console's address and the host id, marked
`source: "libraos"`, and no token. The relay host then connects to `{console}/relay/v1` as it does to
a Computing Gateway's relay. The Noise tunnel and the device's credentials are unchanged.

A 403 `relay_not_allowed` keeps nothing on the computer and fails with `reason: "relay_not_allowed"`.
Settings then shows the plan message with a link to the Console's Plans page. A browser that the
relay refuses for the same reason (close 4405) shows that message on the hosted `/pair` page,
because the browser relay transport now records refusals as mobile's does. A browser already
paired gets the same message in the chat's unavailable-environment banner, in place of the
connection diagnosis (`RelayRefusalHeadline`). Turning remote access on
never replaces a relay connected with `lnext relay connect`. `relayHost.disconnect` turns either
relay off from the app, and the paired devices stay.

A managed policy without remote clients refuses this sign-in on the server, as it refuses
`lnext relay connect`: before the browser opens, and again before the registration, so nothing is
sent to the Console. The policy is read when the server starts; a server started under it keeps
a registered relay's settings but never runs the relay host. Settings shows the policy's message
instead of **Turn on remote access** and on the connection row.

The server cannot know the build's hosted app, so a pairing credential's relay route says
`libraos: true`. The web app then shares a hosted `/pair` link (`VITE_HOSTED_APP_URL`) with the code
and the route only in the fragment. A build with no hosted app keeps the links it made before. `lnext pair` prints the same link:
the server build takes the same `VITE_HOSTED_APP_URL` as `__T3CODE_BUILD_HOSTED_APP_URL__`, and
both build it with `hostedRelayPairingUrl` in `@t3tools/relay-session/route`. Our
code is `apps/server/src/agentd/relay/libraosRelay.ts`, `apps/web/src/components/agentd/relay`, and
`RelaySettings.tsx`. The page requests that bypass the transport are covered in
`383-relay-page-requests.md`.

## Upstream files changed

- `packages/contracts/src/rpc.ts`: the `relayHost.disconnect` method. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: `relayHost.disconnect` needs the access-write scope. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/auth.ts`: `AuthPairingRelayRoute.libraos`, so the client can link a route to the hosted app.
- `apps/server/src/ws.ts`: the `relayHost.disconnect` handler. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: the new method's metrics group. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cli/pair.ts`: prints the hosted `/pair` link for a LibraOS relay route when the build has a hosted app. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/cli/pair.test.ts`: the link `pair` prints for a LibraOS relay, with and without a hosted app. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/vite.config.ts`: `__T3CODE_BUILD_HOSTED_APP_URL__` from the web build's `VITE_HOSTED_APP_URL`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/AuthorizedClientsSettings.tsx`: shares the hosted `/pair` link for a LibraOS relay route. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/auth/PairingRouteSurface.tsx`: the plan message when the relay refused the link's computer as not allowed. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/auth/PairingRouteSurface.browser.test.tsx`: a test of that message, and partial mocks.
- `apps/web/src/i18n/translations/*.json`: the new strings, in every locale. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/chat/useSystemComposerBanners.tsx`: the plan message in the unavailable-environment banner when the relay refused this browser as not allowed. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/remote-access.md`: turning remote access on with LibraOS. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
