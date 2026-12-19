# All devices: sign in on the phone and see every computer (#501)

- `apps/mobile/src/Stack.tsx`: register the LibraOS account and delete-account pages.
- `apps/mobile/src/App.tsx`: mount the cleanup that runs whenever the account's session ends.
- `apps/mobile/src/connection/runtime.ts`: turn `accountPairing` on, as on web.
- `apps/mobile/src/lib/runtime.ts`: without a hosted relay URL, the managed relay client talks to the LibraOS Console.
- `apps/mobile/src/features/agent-awareness/remoteRegistration.ts`: notification registration goes to the LibraOS Console when no hosted relay is set, and a change of the hide-content choice registers again.
- `apps/mobile/src/features/agent-awareness/registrationPayload.ts`: ask the relay to leave names out of notifications when the person chose that.
- `apps/mobile/src/persistence/mobile-preferences.ts`: keep that choice.
- `apps/mobile/src/features/cloud/CloudAuthProvider.tsx`: without the hosted relay, follow the LibraOS account session instead of Clerk's.
- `apps/mobile/src/features/settings/SettingsRouteScreen.tsx`: the local Settings list starts with the LibraOS account row.
- `apps/mobile/src/features/settings/SettingsNotificationsRouteScreen.tsx`: export the permission status atom for the account page's notifications switch; without the hosted relay, point a signed-in phone to that switch, and otherwise say that signing in brings notifications while the app is closed; a build without push (no Google services, iOS personal team) keeps the open-app-only sentence.
- `apps/mobile/src/features/connection/pairing.ts`: `pairingUrlToSubmit` keeps a scanned link as it came while the fields shown are still its own.
- `apps/mobile/src/features/connection/ConnectionsNewRouteScreen.tsx`: submit with `pairingUrlToSubmit`, so a scanned code keeps what it says about the relay; offer signing in to LibraOS when the hosted relay is off; when pairing fails because the relay refused the phone, say why (no remote access, or the computer has as many devices as the plan allows).
- `apps/mobile/src/features/connection/ConnectionsNewRouteScreen.test.tsx`: stub the account row, which needs the app runtime.
- `apps/mobile/src/features/home/HomeScreen.tsx`: with no computer yet, offer signing in to LibraOS under the scan prompt.
- `packages/relay-session/src/{route,device,deviceRouter}.ts`: the relay's close 4406 (the computer has as many devices as the plan allows) is a `device-limit` refusal.
- `apps/web/src/components/auth/PairingRouteSurface.tsx`: a hosted pairing link refused that way says so.
- `apps/mobile/src/i18n/translations/*.json`: the new copy.

The phone signs in with the same device flow as Next (client `libraos-mobile`), keeps the tokens in the keychain, and reuses upstream's managed relay session, so discovery, pairing through the account route and notification registration work as they do with the hosted relay. `apps/mobile-nitro` is not changed: it does not ship (see [UPSTREAM.md](../UPSTREAM.md)).
