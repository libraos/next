# The Windows payload limit and the server compile cache

The Windows release on `main` failed `validateWindowsPackagedPayload` with 108 loose files against
a limit of 100 (the `v0.4.0` tag build had 99). The NSIS file lists of the two CI builds differ only
in `resources/server-compile-cache`: 29 files at the tag, 38 on `main`. That directory holds one V8
bytecode cache entry per server chunk loaded at startup, plus its manifest, and the sync split the
server bundle into 9 more such chunks. The cache speeds up every launch, so it ships.

The payload also carried two unused copies of the resource monitor in `app.asar.unpacked`; the app
runs only `resources/resource-monitor`. They are now left out of the ASAR on every platform, so the
Windows payload is 106 files and the limit is 108.

The `v0.7.0` tag build after the 2026-12-09 sync failed the same way with 143 files: only
`resources/server-compile-cache` grew, from 40 entries in `v0.6.4` to 76. The limit is now 145.

The first preview after the 2026-12-20 sync failed the same way with 342 files: only
`resources/server-compile-cache` grew, to 268 entries. The limit became 360.

The first build after the 2026-12-26 sync failed the same way with 405 files: only
`resources/server-compile-cache` grew, to 320 entries. The limit is now 420.

## Upstream files changed

- `scripts/build-desktop-artifact.ts`: the app's `files` leave out `apps/desktop/{resources,prod-resources}/resource-monitor`; See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
  the Windows file limit is 420, with a comment naming the compile cache entries.
- `scripts/build-desktop-artifact.test.ts`: a test that the resource monitor ships only as an extra resource. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
