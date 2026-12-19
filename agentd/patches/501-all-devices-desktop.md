# All devices: remote access at sign-in, Phone settings, account phones (#501)

- `packages/contracts/src/relayHost.ts`: a relay device's `kind`, the phones waiting for approval, the off and require-approval choices, and the inputs of the three new methods.
- `packages/contracts/src/rpc.ts`: declare `relayHost.setOff`, `relayHost.setRequireApproval` and `relayHost.approve`.
- `packages/contracts/src/clientRpcPermissions.ts`: guard the three methods with the access write scope, as `relayHost.revokeDevice` is.
- `packages/relay-session/src/route.ts`: the path an account phone asks for its sign-in at, inside the encrypted session.
- `packages/relay-session/src/session.ts`: the close code that tells a phone it waits for approval on the computer.
- `apps/server/src/ws.ts`: route the three methods to the relay host's handlers.
- `apps/server/src/observability/RpcInstrumentation.ts`: count the three methods under `relayHost`.
- `apps/web/src/routes/__root.tsx`: mount the notice of a new account phone.
- `apps/web/src/components/settings/settingsSearch.ts`: the Relay page is named Phone, with search words for the code.
- `apps/web/src/components/settings/SettingsSidebarNav.tsx`: the Phone page's icon.
- `apps/web/src/i18n/translations/*.json`: the page's and the notice's copy.
- `apps/server/src/server.ts`: give the LibraOS gateway the sign-in service, so signing out ends the sessions of the account's phones.
- `docs/user/remote-access.md`: remote access turns on at sign-in, and the Phone page.

Signing in to LibraOS registers the computer with the Console's relay, with the server's environment id and public key, unless remote access was turned off on this computer; signing out removes the registration and the account's phones. A phone the Console announces as the account's is let in without a code, or waits for approval when that is asked for, and gets its sign-in and this computer's network addresses inside the encrypted session. The server tells the Console what its agents do with upstream's activity publisher, which reads where to publish from the secret store, so no upstream file changes for it.
