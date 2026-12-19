# 374: the iOS Release build no longer fails when the module scan is slow

The UI tests (iOS) job failed in `xcodebuild` at the app's `[Expo] Configure project` phase:
`ExpoModulesMacros scan-modules timed out after 5000 ms`, then
`Scanning for @ExpoModule classes didn't complete ... missing from the modules provider: expo-application, expo-haptics, expo-modules-core, expo-sqlite`.
`expo-modules-autolinking` gives that scan a fixed 5 s, and on a busy macOS runner it took longer. A
rerun can pass, so it fails some pull requests and not others. The patch gives the scan 60 s; a scan
that finishes in time behaves as before.

## Changed

- `patches/expo-modules-autolinking@58.1.0.patch`: new, `timeout: 5000` to `60000` in
  `build/platforms/apple/moduleScanner.js` and its `src` twin. Drop it when upstream's Expo raises or
  removes that limit.
- `pnpm-workspace.yaml`: the patch listed under `patchedDependencies`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `pnpm-lock.yaml`: its hash, from `vp i`. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
