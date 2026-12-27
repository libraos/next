#!/usr/bin/env bash
# Builds the server archive the app installs on an SSH host (#500):
#   release-cli/libraos-next-<version>-<os>-<arch>.tar.gz
# with the t3 single executable, its web client, the resource monitor and the LibraOS Engine
# (engine/libraos-engine, which the host launcher names as AGENTD_BIN). <version> is the desktop
# app's (apps/desktop/package.json): an app installs the archive of its own version, checked
# against the SHA-256 the app build carries.
#
# Runs on the target's own platform and architecture (linux x64, linux arm64, macOS arm64).
#
#   AGENTD_RELEASE=vX.Y.Z   the libraos/engine release to ship (default: the latest)
#   AGENTD_DIST_DIR=DIR     that release's assets and SHA256SUMS; unset: downloaded with gh
#   T3CODE_CLI_MAC_SIGN_IDENTITY, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER
#                           macOS: sign with a Developer ID and notarize; unset: signed ad hoc
set -euo pipefail

usage="usage: $0 linux|mac arm64|x64"
platform=${1:-}
arch=${2:-}
case "$platform/$arch" in
  linux/x64) os=linux cpu=amd64 rust_target=x86_64-unknown-linux-musl ;;
  linux/arm64) os=linux cpu=arm64 rust_target=aarch64-unknown-linux-musl ;;
  mac/arm64) os=darwin cpu=arm64 rust_target=aarch64-apple-darwin ;;
  *) echo "$usage" >&2; exit 2 ;;
esac
key=$os-$arch
case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) host=linux-x64 ;;
  Linux/aarch64 | Linux/arm64) host=linux-arm64 ;;
  Darwin/arm64) host=darwin-arm64 ;;
  *) host=other ;;
esac
if [ "$host" != "$key" ]; then
  echo "$0: $key archives are built on $key, and this host is $(uname -s)/$(uname -m)" >&2; exit 2
fi

repo=$(git -C "$(dirname -- "$0")" rev-parse --show-toplevel)
cd "$repo"

version=$(node -p 'require("./apps/desktop/package.json").version')
case "$version" in
  *[!0-9.]* | *.*.*.* | .* | *. | *..*) echo "bad version: $version (want x.y.z)" >&2; exit 2 ;;
  *.*.*) ;;
  *) echo "bad version: $version (want x.y.z)" >&2; exit 2 ;;
esac

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

# The engine, checked against its release's SHA256SUMS before it goes into the archive.
engine_asset=agentd-$os-$cpu
if [ -z "${AGENTD_DIST_DIR:-}" ]; then
  release=${AGENTD_RELEASE:-$(gh release view -R libraos/engine --json tagName -q .tagName)}
  AGENTD_DIST_DIR=$repo/release/agentd-dist/$release
  if [ ! -s "$AGENTD_DIST_DIR/SHA256SUMS" ] || [ ! -s "$AGENTD_DIST_DIR/$engine_asset" ]; then
    mkdir -p "$AGENTD_DIST_DIR"
    gh release download "$release" -R libraos/engine -D "$AGENTD_DIST_DIR" --clobber \
      -p SHA256SUMS -p "$engine_asset"
  fi
fi
engine=$AGENTD_DIST_DIR/$engine_asset
expected=$(awk -v name="$engine_asset" '{ f = $2; sub(/^\*/, "", f); if (f == name) print $1 }' \
  "$AGENTD_DIST_DIR/SHA256SUMS")
actual=$(sha256_of "$engine")
if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
  echo "$0: $engine_asset does not match its release's SHA256SUMS; not packaged" >&2; exit 1
fi

echo "[agentd] building the $key server archive $version with the engine from $AGENTD_DIST_DIR"
# The server reports the archive's version, as the desktop's bundled server does: the runner
# reuses a host's own t3 and prunes old runtimes by it. Without APP_VERSION a tag build would
# report the tag's version and any other build apps/server/package.json's. Exported, since
# build-exe packs the executable again and reads it too.
export APP_VERSION=$version
vp run --filter t3 build
node scripts/apply-web-brand-assets.ts production apps/server/dist/client
node apps/server/scripts/cli.ts build-exe

# Linux: a static musl monitor, so it loads on a host whose glibc is older than the runner's.
cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml \
  --target "$rust_target"
monitor_dir=$repo/release/cli-resource-monitor
rm -rf "$monitor_dir"
mkdir -p "$monitor_dir/$key"
cp "native/resource-monitor/target/$rust_target/release/t3-resource-monitor" "$monitor_dir/$key/"

rm -rf release-cli
extra=()
submission=$repo/release/cli-notary-submission
if [ "$platform" = mac ] && [ -n "${APPLE_API_KEY:-}" ]; then
  rm -f "$submission"
  extra=(--notary-submission-file "$submission")
fi
node scripts/build-cli-archive.ts --platform "$platform" --arch "$arch" --version "$version" \
  --resource-monitor-dir "$monitor_dir" --engine "$engine" --output-dir release-cli \
  ${extra[@]+"${extra[@]}"}

archive=release-cli/libraos-next-$version-$key.tar.gz
test -s "$archive" || { echo "$0: $archive was not written" >&2; ls -l release-cli >&2; exit 1; }
# The archive carries the engine where the launcher looks for it: byte for byte the release's on
# Linux; on macOS signed again with the archive's identity, so only its presence is checked.
# The Linux archive's folder has no version, so the WSL runtime can reuse it.
if [ "$platform" = linux ]; then folder=libraos-next-linux-$arch; else folder=libraos-next-$version-$key; fi
packed=$(tar -xzOf "$archive" "$folder/engine/libraos-engine" | {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi
} | cut -d' ' -f1)
if [ "$platform" = linux ] && [ "$packed" != "$actual" ]; then
  echo "$0: the engine in $archive is not $engine_asset" >&2; exit 1
fi
node scripts/smoke-cli-archive.ts --archive "$archive" --expect-version "v$version"
# Apple reviews the archive without changing its bytes; nothing is published before it accepts.
if [ ${#extra[@]} -gt 0 ]; then
  node scripts/build-cli-archive.ts await-notarization --submission-file "$submission"
fi
(cd release-cli && { sha256sum "libraos-next-$version-$key.tar.gz" 2>/dev/null || shasum -a 256 "libraos-next-$version-$key.tar.gz"; })
