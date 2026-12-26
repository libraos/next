# 500: SSH hosts install the server and the engine with no manual step

The desktop installs its own version's server archive on an SSH host. Each release builds the Linux x64, Linux arm64 and macOS arm64 archives first, with the LibraOS Engine inside, and every installer carries their SHA-256. The host downloads the archive and checks it against the app's pin. When the host cannot download it, the app downloads the archive itself (following redirects, with a mirror's credentials sent as Basic auth), checks it, and sends it over the SSH connection. The server finds the engine beside its own executable, so a boot service or a host's own `t3` gets it as well as the SSH runner does.

## Files

- `agentd/patches/500-ssh-host-install.md`: this file. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `.github/workflows/release.yml`: builds the server archives before the installers, passes their checksums and release URL to each installer build, and publishes the archives with them.
- `apps/desktop/src/ssh/DesktopSshEnvironment.ts`: the SSH runner gets the build's release URL and archive pins.
- `apps/desktop/src/ssh/DesktopSshEnvironment.test.ts`: the build's source and pins reach the runner, and an environment mirror wins.
- `apps/desktop/vite.config.ts`: defines the build's release URL and archive checksums. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/src/cliRelease.ts`: the SSH host archive keys, and pins parsed from SHA256SUMS lines. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/shared/src/cliRelease.test.ts`: pin parsing.
- `packages/ssh/src/command.ts`: SSH stdin can be bytes, so an archive can be sent.
- `packages/ssh/src/tunnel.ts`: the runner checks a pinned archive, asks for an upload when it cannot download, and names the archive's engine; the app downloads and sends the archive. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `packages/ssh/src/archiveInstall.test.ts`: runs the generated runner against fake host commands, and the upload path. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/build-cli-archive.ts`: the macOS archive signs the engine too. See [the December 20 sync](sync-2026-12-20.md) for the updated implementation.
- `scripts/smoke-cli-archive.ts`: the service launcher check expects our `LIBRAOS_NEXT_HOME` message, which replaced upstream's.
