# 1366: macOS Dock tile that opens Terminal (libraos/core#1366)

On macOS, a relaunch after a settings change (network access, local environment) used to hand Electron the bundle's executable, which Electron's relauncher spawns outside LaunchServices. The Dock can keep a tile for such a process that opens `Contents/MacOS/LibraOS Next` in Terminal. The relaunch now runs `/usr/bin/open -n "<bundle>.app" --args ...`, so LaunchServices opens the bundle as Finder and the Dock do. An executable that is not inside a `.app` bundle, and Windows and Linux, relaunch as before. The auto-update relaunch is unchanged: Squirrel.Mac's ShipIt already opens the bundle through LaunchServices.

A relaunch through LaunchServices does not inherit the old process's environment variables, the same as a start from the Dock or Finder.

Upstream files changed:

- `apps/desktop/src/app/DesktopLifecycle.ts`: on macOS, relaunch through `open` on the app bundle. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/desktop/src/app/DesktopLifecycle.test.ts`: the macOS bundle and non-bundle relaunch; the Linux relaunch test shares their setup. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

## Round 2: Node children run on the Helper

The tile came from the backend, not the relaunch. The backend runs as Node on the app's main executable and starts Node scripts on that same executable. Pi's CLI sets `process.title`; on macOS that makes LaunchServices check the process in under `com.libraos.next` as a foreground app, and the Dock keeps a recent-apps tile for the bare executable. The bundle's `LibraOS Next Helper` (LSUIElement) checks in as a background app instead. `packages/shared/src/nodeChildExecutable.ts` (new) maps `X.app/Contents/MacOS/X` to `X.app/Contents/Frameworks/X Helper.app/Contents/MacOS/X Helper` when that file exists, and leaves every other path and platform as it is. A plain Node in development is not inside a bundle and is unchanged; a development Electron maps to its own `Electron Helper`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.

The backend itself stays on the main executable. Moving it to the Helper would change `process.execPath` for the whole server: the installed CLI, written device shims, self-update and the speech worker, and the backend's own hardened-runtime entitlements (the Helper is signed with electron-builder's inherit template, without the camera and microphone entitlements). Moving only the Node children is narrower.

Changed sites run a Node script on our runtime. The 2026-12-02 sync audit found no new production direct `process.execPath` Node-child launches; upstream snapshot/recovery exceptions retain their own executable identity. Left alone: `speech/native.ts` (Speech TCC needs the app's usage descriptions), `process/ProcessLauncher.ts` (Linux only), the CLI install, invocation, self-update and cloud boot paths (they record the app's own executable), and the dev replay instance.

Upstream files changed:

- `packages/shared/package.json`: export `./nodeChildExecutable`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/src/nodeRuntime.ts`: `resolveSelfInvocation` and `resolveNodeExecutable` return the Helper for a non-standalone runtime.
- `packages/shared/src/nodeRuntime.test.ts`: both resolvers on a macOS bundle with a Helper.
- `packages/provider-pi/src/server/binary.ts`: `piCommandLine` becomes an Effect and runs a Pi script on the Helper.
- `packages/provider-pi/src/server/binary.test.ts`: `piCommandLine` on a plain runtime and on a macOS app with a Helper.
- `packages/provider-pi/src/server/adapter.ts`, `status.ts`, `textGeneration.ts`: `yield*` the Effect `piCommandLine`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/provider/DocumentText.ts`: the document text worker runs on the Helper. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/agentd/systemCertificates.ts`: the certificate store read runs on the Helper. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`: the Claude history worker runs on the Helper. Paths moved to `apps/server/src/orchestration-v2/Adapters/ClaudeAdapter.ts` in [the December 20 sync](sync-2026-12-20.md).
- `apps/server/src/provider/ProviderOrchestrationAdapterInfrastructure.ts`: the Cursor SDK worker runs on the Helper. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `apps/server/src/device/EasDeviceHost.ts`: its local Node scripts run on the Helper. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/ssh/src/auth.ts`: the SSH askpass helper runs on the Helper.

To confirm on a Mac: after the update, Pi's status check and a Pi session leave no Next tile in the Dock's recent apps, and `log stream --predicate 'process == "launchservicesd"'` shows Pi checking in as `com.libraos.next.helper` with foreground=0.
