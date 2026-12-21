# Preview builds finish in the release workflow

- `.github/workflows/release.yml`: a `x.y.z-preview.<yyyymmdd>.<n>` build has no updater manifests and a versioned AppImage. The macOS x64 job renames `latest-mac.yml` only when it exists, the Linux job uploads the AppImage under either name, and SHA256SUMS expects no manifest for a preview (and refuses one) while a release still needs all three.

Every preview since 0.8.0-preview.20261216.1 failed in "Build macOS x64" at that rename, so it had no Intel Mac installer, no Linux installer and no SHA256SUMS job.
