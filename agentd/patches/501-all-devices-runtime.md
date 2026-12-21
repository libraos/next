# All devices: the account's computers on every client (#501)

- `packages/contracts/src/relay.ts`: the connect answer may carry the route to the computer's own relay host; a device registration may ask to hide notification content.
- `packages/relay-session/src/device.ts`: a tunnel closed with the waiting-for-approval code fails as `pending-approval`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/relay-session/src/deviceRouter.ts`: a request over such a tunnel answers 403 with `pending_approval`, so the caller can tell it from an unreachable computer.
- `packages/client-runtime/src/platform/capabilities.ts`: the relay keys store saves the route an account connect answered with. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/relay/relaySessionTransport.ts`: keep that route beside the scanned ones.
- `packages/client-runtime/src/connection/onboarding.ts`: `registerAccount` pairs a computer from the account's route (local network first, relay kept) and records the ones waiting for approval and the relay addresses it saved keys for, so signing out removes them. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/src/connection/layer.ts`: with `accountPairing`, a discovered computer is paired through `registerAccount` instead of upstream's hosted tunnel. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/client-runtime/package.json`: export `./account` and `./state/all-devices`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/lib/runtime.ts`: without a hosted relay URL, the managed relay client talks to the LibraOS Console.
- `apps/web/src/connection/runtime.ts`: turn `accountPairing` on. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/connection/platform.ts`: without the hosted relay, the cloud session is the LibraOS account's, and its changes wake discovery; the browser profile keeps a relay device id, which the Console needs to connect it. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/__root.tsx`: mount the cleanup that runs whenever the account's session ends. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/ConnectionsSettings.tsx`: mount the account's section above the environments. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/{web,mobile}/src/i18n/translations/*.json`: the section's copy and the new connection errors.

A client signs in to the LibraOS Console with the device flow and keeps a rotating refresh token. Signed in, upstream's discovery lists the account's computers from the Console; each online one is paired with the route the Console answers, inside the encrypted relay session, and then appears as a saved environment. One that is offline or waits for approval stays in the account's section with what to do. Signing out removes the computers the account added and this device's registration. Upstream's hosted relay switch stays off: it gates its own sign-in UI.
