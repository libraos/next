# 1038: Server archives are named libraos-next-<version>-<key>.tar.gz

Release server archives and their top-level folder are renamed from `t3-<version>-<key>.tar.gz` to `libraos-next-<version>-<key>.tar.gz`, and SSH host install and launch messages say "LibraOS Next" instead of "t3". Per decision 1038, the remote executable `t3`, the `~/.t3/runtime/versions/<v>/` layout, the `T3_*` shell variable names, and the runner's `lnext v<version>` / `t3 v<version>` check stay unchanged.

## Upstream files changed

- `.github/workflows/release.yml` — verify, checksum, and upload `libraos-next-<version>-<key>.tar.gz` release archives.
- `apps/desktop/src/wsl/DesktopWslEnvironment.test.ts` — use the `libraos-next-<version>-linux-x64` top-level folder in the WSL runtime fixture.
- `apps/server/src/cloud/pinnedRuntime.test.ts` — expect `libraos-next-<version>-linux-x64.tar.gz` when downloading pinned runtime archives, and a release from before the rename still installs.
- `apps/server/src/cloud/pinnedRuntime.ts` — a server updating to a version released before the rename finds its `t3-<version>-<key>.tar.gz` in that release's `SHA256SUMS`.
- `apps/server/src/cloud/selfUpdate.test.ts` — serve `libraos-next-<version>-linux-x64.tar.gz` in the fake `SHA256SUMS` response.
- `docs/user/managed-policy.md` — name `libraos-next-*` archives in the custom update mirror layout.
- `packages/shared/src/cliRelease.test.ts` — test checksum parsing and pin extraction against `libraos-next-<version>-<key>` archive names.
- `packages/shared/src/cliRelease.ts` — return `libraos-next-<version>-<platformKey>.<ext>` from `cliArchiveFileName`; `legacyCliArchiveFileName` keeps the old name for releases up to 0.9.1.
- `packages/ssh/src/tunnel.test.ts` — expect "LibraOS Next" in SSH runner and launcher refusal messages.
- `packages/ssh/src/tunnel.ts` — download `libraos-next-$T3_ARCHIVE_VERSION-$T3_PLATFORM_KEY.tar.gz` and say "LibraOS Next" in user-visible SSH install and launch messages.
- `scripts/build-cli-archive.ts` — return `libraos-next-<version>-<key>` from `cliArchiveStem` for the archive file, and the top-level folder on macOS and Windows; on Linux the folder is `wslRuntimeArchiveStem`'s.
- `scripts/build-desktop-artifact.test.ts` — pass `libraos-next-1.2.3-linux-x64` as the Linux CLI archive stem fixture.
- `scripts/build-desktop-artifact.ts` — `wslRuntimeArchiveStem` returns `libraos-next-linux-<arch>`, the Linux archive's top-level folder, which `agentd/scripts/build-cli-archive.sh` reads the engine from.
- `scripts/build-npm-launcher.test.ts` — serve `libraos-next-<version>-<key>.tar.gz` in the fake release fixture.
- `scripts/install.ps1` — fetch `libraos-next-$version-win32-$arch.zip` from the release mirror.
- `scripts/install.sh` — fetch `libraos-next-${version}-${platform}-${arch}.tar.gz` from the release mirror.
- `scripts/install.test.ts` — stage `libraos-next-${version}-linux-<arch>.tar.gz` for the shell installer checksum test.
- `scripts/npm-launcher/t3.mjs` — fetch `libraos-next-${version}-${key}.<ext>` from the release mirror.
