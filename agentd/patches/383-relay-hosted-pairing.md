# Relay pairing links open the hosted web app (#383, first part)

A pairing link that carries a relay route opens the hosted web app (`VITE_HOSTED_APP_URL` in the
web build, `T3CODE_HOSTED_APP_URL` for `lnext pair`) even when the computer's address is plain
`http://`: the hosted `/pair` page reaches it through the relay. The computer's address goes in the
query; the one-time token and the route stay in the fragment. Without a relay route, or in a build
with no hosted app, links stay as they were. When the relay refuses the computer for its plans,
**Settings → Relay** shows **See plans** beside **Not allowed**.

Not done here (#383): registering with the Console's relay after a LibraOS sign-in, and sending
`fetch`, `<img>` and `<iframe>` requests to `*.relay.invalid` through the relay.

Our code: `apps/server/src/agentd/relay/relayPairing.ts`,
`apps/web/src/components/agentd/RelaySettings.tsx`.

## Upstream files changed

- `apps/server/src/cli/pair.ts`: passes `T3CODE_HOSTED_APP_URL`, when set, to the relay pairing link. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/pairingUrls.ts`: a hosted link for a plain http endpoint when the link carries a relay route.
- `apps/web/src/components/settings/pairingUrls.test.ts`: tests that.
- `apps/web/src/components/settings/ConnectionsSettings.logic.ts`: an advertised endpoint's link opens the hosted app when it carries a relay route. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ConnectionsSettings.logic.test.ts`: tests that. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/AuthorizedClientsSettings.tsx`: tells both helpers whether the link carries a relay route. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/remote-access.md`: relay links open the hosted web app; See plans on Not allowed. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
