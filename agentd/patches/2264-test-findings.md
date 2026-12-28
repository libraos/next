# 2264: small findings of the 0.9.7 test

libraos/core#2264. The upstream files each point changes, and why.

## Telemetry is off because no endpoint is configured

Without an analytics endpoint the server reports itself locked off, so that no choice seems to turn telemetry on. Nobody set that lock, so it isn't worded as one: Welcome and Settings say that LibraOS Next sends no usage data unless an analytics endpoint is configured. "Locked by …" stays for `DO_NOT_TRACK`, CI, the telemetry variables and a managed policy.

- `packages/contracts/src/server.ts`: `ServerTelemetryStatus.noEndpoint`. A field beside `lockedBy`, not a new value of it, which an older app could not read.
- `apps/server/src/telemetry/AnalyticsService.ts`: sets it in place of a variable's name in `lockDetail`.
- `apps/server/src/telemetry/AnalyticsService.test.ts`: the status without an endpoint, whole.
- `apps/web/src/components/settings/TelemetrySettings.tsx`: the sentence in Settings; Welcome and the Legal row keep their own, which say the same.
- `apps/web/src/components/onboarding/WelcomePage.import.browser.test.tsx`: one test of both places, for this and for a lock someone set.

## Add project names a Cloud workspace as one

- `apps/web/src/components/CommandPalette.tsx`: the environment list's second line is `EnvironmentIdLine` (1 line and an import), which says "Cloud workspace" in place of the workspace's id. Another machine still shows its id, as upstream.
- `apps/web/src/components/CommandPalette.composition.browser.test.tsx`: a test of that line.

## An ended LibraOS sign-in says to sign in again

A turn that LibraOS refused because its key ended (401) says so in plain words, in the chat's banner with the sign-in itself, and at the turn. The account menu says the same and offers Sign in again. Ours: `LibraosSignInEnded.tsx`, `libraosSignInEnded` in `packages/contracts/src/libraosGateway.ts`, `LibraosSignIn.tsx`, `SidebarAccountMenu.tsx`, `apps/server/src/gateway/LibraosGateway.ts`.

What a reader of the code would not guess:

- **Only a LibraOS Gateway agent's turn is read this way.** An agent on the person's own sign-in, key or gateway keeps its text. The app can't tell a key of their own that someone put into a LibraOS agent by hand, so that agent's 401 reads as an ended sign-in too.
- **Not every 401 is one.** The server's own relay gives each agent a token that ends with its session; no sign-in brings that back, so its text stays.
- **The raw text stays one press away**, and a request id in it stays in view.
- **A key can be refused for what it may not do** (403). The menu then says "Gateway key rejected" as before.
- **The server starts the sign-in only over a key the Gateway says is revoked** (401), which it asks at the click. A key that works, one refused for what it may not do (403), or one nobody can check keeps "already connected". The old connection stays until the new one stands.
- **Another person's sign-in over a revoked key first ends the remote access of the one before**, as the sign-out it took until now did. The same person's stays. When some of it can't be ended (the relay settings, a phone's session, what is published to their phones), the sign-in fails, the old connection stays, and the next try goes on with what is left. A sign-out still goes through when a phone's session can't be ended, as before.
- **In a Cloud workspace the sign-in is this computer's**, which hands the workspace its key.
- **The phone apps keep the raw text.** They have no LibraOS sign-in to offer.

Upstream files:

- `apps/web/src/components/chat/ChatBannerLane.tsx`: shows the banner in place of the generic one.
- `apps/web/src/components/chat/TimelineWorkEntryRow.tsx`: the words at the failed turn.

## Texts still in English in the other languages

- `apps/web/src/i18n/translations/*.json`, `apps/mobile/src/i18n/translations/*.json`: every text that was still English in `zh.json` is translated there, and the same keys in the nine other languages where they were English too. Product names, units, examples and the settings' search terms stay as they are. The other languages have more English texts, which Chinese has not; those are not touched.
