# Relay web: browsers reach their computer through the relay

Web and the desktop renderer reach a computer through the relay the way the phone does
(`relay-phone.md`). The fetch and WebSocket shim that sends `https://<host id>.relay.invalid/` through
one Noise tunnel per host moved from mobile into `packages/client-runtime/src/relay/relaySessionTransport.ts`.
Mobile and web each give it a route store and a socket factory. The browser's store is IndexedDB.
Each route there is sealed with an AES-GCM key that WebCrypto creates non-extractable, so a page
script can use the key but cannot read it. A pairing link with a relay route, whether pasted in
**Add environment** or opened as a hosted `/pair` link, pairs through the relay when the link's own
address does not answer. This includes a plain `http://` address that an `https://` page may not call.

A browser cannot set an `Authorization` header on a WebSocket, so the device offers its relay token
as a second subprotocol, `libraos-relay.token.<token>`, beside `libraos-relay.1`. The relay accepts
the token from the header or from that subprotocol, and the header wins when both are sent. It
refuses a request that offers two token subprotocols, and never reads a token from the URL. It
selects only `libraos-relay.1`, so the token is never echoed back. The test relay in
`apps/server/src/agentd/relay/testRelay.ts` does the same as the Computing Gateway relay. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
(`docs/api.md` there). The Noise tunnel is unchanged, so the relay still sees only ciphertext.

The hosted `/pair` page now stays up after it takes the one-time token out of the address, so a
failure shows. It says when an `https://` page cannot reach a plain `http://` host, and when neither
the host nor its relay answered. Our code is `apps/web/src/components/agentd/relay`, the client-runtime
file above, and `packages/relay-session`.

## Upstream files changed

- `packages/client-runtime/src/relay/index.ts`: exports the shared relay transport.
- `packages/client-runtime/src/relay/relaySessionTransport.ts`, `.test.ts` (new): the transport and
  the `RelayRouteKeys` capability over it, moved from mobile.
- `apps/web/src/lib/runtime.ts`: the HTTP client and the WebSocket constructor carry relay addresses
  through the relay.
- `apps/web/src/connection/platform.ts`: provides `RelayRouteKeys`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/auth/PairingRouteSurface.tsx`: pairs a hosted link with a relay route. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  through it, strips the route from the address, and explains a mixed-content or relay failure.
- `apps/web/src/components/settings/AddEnvironmentDialog.tsx`: a pasted link with a relay route pairs. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  as a whole link, so its route is kept.
- `apps/web/src/hostedPairing.ts`, `hostedPairing.test.ts`: the `/pair` page stays up after its token
  is stripped.
- `apps/web/src/components/auth/PairingRouteSurface.browser.test.tsx`: the hosted pairing mock gets
  `markHostedPairingSubmitted`.
- `apps/web/src/i18n/translations/*.json`: the new strings. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/remote-access.md`: a browser pairs through the relay as well. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
