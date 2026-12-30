# Store screenshots of LibraOS Next

The inherited screenshot tool still built upstream's bundle id and Xcode project and showed upstream's sample data. It now builds and shows LibraOS Next, and `.github/workflows/mobile-showcase-screenshots.yml` (ours, modelled on upstream's) captures the App Store set: the 6.9 and 6.3 inch iPhones and the 13-inch iPad, with the iPhone Duo on request. When an iOS capture fails, `scripts/mobile-showcase-diagnostics.ts` (ours) saves what the simulator showed, the app's log, the state of the app and its servers, and what was using the host. How to run it: the Mobile section of [build.md](../design/build.md).

## Upstream files changed

- `scripts/mobile-showcase-environment.ts`: our sample projects, computers, threads, terminal, diff and icons, and a thread row layout without the agent's logo.
- `scripts/mobile-showcase.config.ts`: our simulator names, and the iPhone 6.3" size (1206x2622) that App Store Connect asks for.
- `scripts/mobile-showcase.ts`: our bundle id, Xcode project name and temporary file names; ad hoc signing, so the simulator build needs no team; 120 s instead of 60 s for a server or Metro to start on a hosted runner; the app-version runtime policy for the capture build and its Metro, and one manifest request before the first launch, because the fingerprint policy made each manifest take longer than the development launcher waits (10 s), which left the app on the launcher's home screen; a wait before each launch until Metro answers the launcher's request in under 5 s, because a hosted runner is slower still while a new simulator settles; four launches instead of two before the first scene counts as failed, for the same reason; a warm-up of the bundle the manifest names, because the app asks for other transform options than the fixed warm-up URL had, so it bundled everything again after launch; pairing credentials issued right before each iOS launch instead of once per device, because they are one-time and last 5 minutes, less than a simulator boot plus a relaunch takes on a hosted runner; a scene's screenshot taken again while it equals an earlier scene's, because on a loaded host the app reports a scene before the display shows it; each simulator shut down once its scenes are captured, because three booted simulators left a hosted runner without memory; calls to our diagnostics when a scene does not render in time or an iOS capture fails.
- `.gitignore`: the diagnostics directory.
- `scripts/mobile-e2e/journey.ts`: the new titles of the sample threads it looks for.
- `apps/mobile/src/features/showcase/showcaseCaptureModel.ts`: the new id of the main sample thread.
- `apps/mobile/src/features/showcase/showcaseAgentActivity.ts`: the new sample thread ids.
- `apps/mobile/src/features/showcase/showcasePendingTasks.ts`: our two queued sample tasks.
- `apps/mobile/src/features/showcase/showcaseEnvironmentRows.ts`: our computers' addresses; the hosted relay sample rows are gone, since our build has no hosted relay.
- `apps/mobile/src/features/connection/PullRequestRoutingSettings.tsx`: in a capture, the routing list shows the sample computers' addresses, as the list above it does, not the capture host's `127.0.0.1`.
- `apps/mobile/src/features/home/HostPressurePill.tsx`: in a capture, no "machines are overloaded" pill, for the same reason as the "froze for" line below.
- `apps/mobile/src/features/connection/ConnectionEnvironmentRow.tsx`: in a capture, no "froze for" line: an overloaded capture host really stalls its sample servers.
- `apps/mobile/src/features/settings/SettingsEnvironmentsRouteScreen.tsx`: no longer adds those relay rows in a capture. The `showcase…` props of `CloudEnvironmentRows.tsx` stay, unused, to keep that file as upstream has it.

## Upstream names kept

None is drawn in a screenshot.

- `t3code` as `APP_SCHEME` and in the `showcase` script: the URL scheme `apps/mobile/app.config.ts` registers for production.
- `t3-code` and `t3-chat`: theme ids stored in saved settings. The harness lists them, and the theme id is a folder in the output path.
- `T3_SHOWCASE_ANDROID_ABI`, `T3_SHOWCASE_CAPTURE_BUILD`: environment variables; `app.config.ts` reads the second.
- `T3ShowcaseScene`, `T3ShowcaseReadyScene`, `t3-showcase-scene`, `t3-showcase-ready`: files the native module `T3NativeControls` reads and writes.
- `t3_kind`: a key the Android notification code reads.
- `@t3tools/…` imports and `t3code/…` lint rule names.
