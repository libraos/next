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
