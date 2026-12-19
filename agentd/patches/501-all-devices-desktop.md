# All devices: remote access at sign-in, Phone settings, account phones (#501)

- `packages/contracts/src/relayHost.ts`: a relay device's `kind`, the phones waiting for approval, the off and require-approval choices, and the inputs of the three new methods.
- `packages/contracts/src/rpc.ts`: declare `relayHost.setOff`, `relayHost.setRequireApproval` and `relayHost.approve`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/contracts/src/clientRpcPermissions.ts`: guard the three methods with the access write scope, as `relayHost.revokeDevice` is. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/relay-session/src/route.ts`: the path an account phone asks for its sign-in at, inside the encrypted session.
- `packages/relay-session/src/session.ts`: the close code that tells a phone it waits for approval on the computer.
- `apps/server/src/ws.ts`: route the three methods to the relay host's handlers. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the three methods under `relayHost`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/routes/__root.tsx`: mount the notice of a new account phone. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/settingsSearch.ts`: the Relay page is named Phone, with search words for the code. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/components/settings/SettingsSidebarNav.tsx`: the Phone page's icon. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/web/src/i18n/translations/*.json`: the page's and the notice's copy. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/server.ts`: give the LibraOS gateway the sign-in service, so signing out ends the sessions of the account's phones. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `docs/user/remote-access.md`: remote access turns on at sign-in, and the Phone page. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

Signing in to LibraOS registers the computer with the Console's relay, with the server's environment id and public key, unless remote access was turned off on this computer; signing out removes the registration and the account's phones. A phone the Console announces as the account's is let in without a code, or waits for approval when that is asked for, and gets its sign-in and this computer's network addresses inside the encrypted session. The server tells the Console what its agents do with upstream's activity publisher, which reads where to publish from the secret store, so no upstream file changes for it.
