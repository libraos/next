import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { compareSemverVersions } from "./semver.ts";

export const CLI_RELEASE_CHECKSUMS_FILE = "SHA256SUMS";
export const CLI_RELEASE_BASE_URL_ENV = "T3CODE_RELEASE_BASE_URL";
/** This build has no default release source; updates need a configured mirror. */
export const UPDATES_NOT_CONFIGURED_REASON = `Updates are not configured for this build. Set ${CLI_RELEASE_BASE_URL_ENV} to a release mirror to enable them.`;

// Keep archive keys aligned with the SSH runner's host check in packages/ssh/src/tunnel.ts. The
// release workflow builds the archives an SSH host can run (SSH_HOST_ARCHIVE_PLATFORM_KEYS) in
// .github/workflows/cli-archives.yml; no workflow of ours builds the Windows ones.
// Node single-executables do not support darwin-x64 and segfault at startup.
const CLI_ARCHIVE_PLATFORM_KEYS = [
  "darwin-arm64",
  "linux-arm64",
  "linux-x64",
  "win32-arm64",
  "win32-x64",
] as const;
export type CliArchivePlatformKey = (typeof CLI_ARCHIVE_PLATFORM_KEYS)[number];

export function cliArchivePlatformKey(
  platform: NodeJS.Platform,
  arch: string,
): CliArchivePlatformKey | undefined {
  const key = `${platform}-${arch}`;
  return CLI_ARCHIVE_PLATFORM_KEYS.find((candidate) => candidate === key);
}

/** Use System32 bsdtar on Windows; Git-for-Windows GNU tar cannot open zip archives. */
export function cliArchiveTarCommand(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (platform !== "win32") return "tar";
  const systemRoot = env["SystemRoot"] ?? env["windir"] ?? "C:\\Windows";
  return `${systemRoot}\\System32\\tar.exe`;
}

/** The archives the SSH runner installs on a host by itself. */
export const SSH_HOST_ARCHIVE_PLATFORM_KEYS = [
  "darwin-arm64",
  "linux-arm64",
  "linux-x64",
] as const satisfies ReadonlyArray<CliArchivePlatformKey>;
export type SshHostArchivePlatformKey = (typeof SSH_HOST_ARCHIVE_PLATFORM_KEYS)[number];

/** SHA-256 of each archive of one version, as lowercase hex: what a build pins. */
export type CliArchiveChecksums = Partial<Record<SshHostArchivePlatformKey, string>>;

/**
 * The pins for `version` out of a release's SHA256SUMS text. Lines for other files and other
 * versions are ignored, so a build given the wrong release's file pins nothing.
 */
export function cliArchiveChecksumsFor(
  version: string,
  checksumsText: string | null | undefined,
): CliArchiveChecksums {
  const all = parseChecksums(checksumsText ?? "");
  const pins: CliArchiveChecksums = {};
  for (const key of SSH_HOST_ARCHIVE_PLATFORM_KEYS) {
    const sha256 = all.get(cliArchiveFileName(version, key));
    if (sha256 !== undefined) pins[key] = sha256;
  }
  return pins;
}

export function cliArchiveFileName(version: string, platformKey: CliArchivePlatformKey): string {
  return `libraos-next-${version}-${platformKey}.${platformKey.startsWith("win32") ? "zip" : "tar.gz"}`;
}

/** The name releases up to 0.9.1 published, for a runtime that installs an earlier version. */
export function legacyCliArchiveFileName(
  version: string,
  platformKey: CliArchivePlatformKey,
): string {
  return `t3-${version}-${platformKey}.${platformKey.startsWith("win32") ? "zip" : "tar.gz"}`;
}

/** The release mirror's root without a trailing slash, or "" when none is configured. */
export function cliReleaseBaseUrl(baseUrl: string | null | undefined): string {
  return baseUrl?.trim().replace(/\/+$/, "") ?? "";
}

/** `segments` added to `baseUrl`'s path, keeping its query, such as a signed mirror URL's token. */
export function releaseAssetUrl(baseUrl: string, ...segments: ReadonlyArray<string>): string {
  const url = new URL(baseUrl);
  url.pathname = [url.pathname.replace(/\/+$/, ""), ...segments.map(encodeURIComponent)].join("/");
  return url.toString();
}

/** A file of release `version`, from `baseUrl` laid out as GitHub's release downloads. */
export function cliReleaseAssetUrl(version: string, fileName: string, baseUrl: string): string {
  return releaseAssetUrl(baseUrl.trim(), `v${version}`, fileName);
}

export function parseChecksums(text: string): ReadonlyMap<string, string> {
  const checksums = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(\S.*)$/.exec(line.trim());
    if (match?.[1] !== undefined && match[2] !== undefined) {
      checksums.set(match[2], match[1].toLowerCase());
    }
  }
  return checksums;
}

export type CliReleaseChannel = "stable" | "nightly" | "preview";
export const CLI_RELEASE_CHANNELS: ReadonlyArray<CliReleaseChannel> = [
  "stable",
  "nightly",
  "preview",
];

export function cliReleaseChannelOf(version: string): CliReleaseChannel {
  const channel = /^[^-+]+-(nightly|preview)\.\d{8}\.\d+$/.exec(version)?.[1];
  return channel === "nightly" || channel === "preview" ? channel : "stable";
}

/** Whether updating between these versions crosses Stable and Nightly. Preview builds cross nothing.
 * Hosts refuse a crossing outside a track switch, which checks the database first. */
export function crossesReleaseTrack(fromVersion: string, toVersion: string): boolean {
  const from = cliReleaseChannelOf(fromVersion);
  const to = cliReleaseChannelOf(toVersion);
  return from !== to && from !== "preview" && to !== "preview";
}

/** The desktop update track a build belongs to. Preview builds have no feed and read as Stable. */
export function desktopUpdateChannelOf(version: string): "latest" | "nightly" {
  return cliReleaseChannelOf(version) === "nightly" ? "nightly" : "latest";
}

export function desktopDownloadPage(_channel: "latest" | "nightly"): string {
  return "https://github.com/libraos/next/releases";
}

/**
 * The update feed file a desktop app on this platform reads, which an update mirror publishes at
 * its root beside the release's CLI archives.
 */
export function updateFeedFileName(
  channel: "latest" | "nightly",
  platform: NodeJS.Platform,
  arch: string,
): string {
  if (platform === "darwin") return `${channel}-mac.yml`;
  if (platform === "linux")
    return arch === "arm64" ? `${channel}-linux-arm64.yml` : `${channel}-linux.yml`;
  return `${channel}.yml`;
}

/** Whether a track switch may install `found` after its database check cleared `checked`: any build
 * on the switch's track at least as new, since later releases only add migrations. */
export function acceptsTrackSwitchRelease(
  found: string,
  channel: "latest" | "nightly",
  checked: string,
): boolean {
  return (
    cliReleaseChannelOf(found) === (channel === "nightly" ? "nightly" : "stable") &&
    compareSemverVersions(found, checked) >= 0
  );
}

/** Draft assets are not publicly downloadable; include them only when authenticated. */
export function newestCliReleaseVersion(
  releases: ReadonlyArray<{
    readonly tag_name: string;
    readonly draft?: boolean | undefined;
  }>,
  channel: CliReleaseChannel,
  options?: { readonly includeDrafts?: boolean },
): string | undefined {
  for (const release of releases) {
    if (release.draft && options?.includeDrafts !== true) continue;
    const version = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(release.tag_name)?.[1];
    if (version === undefined) continue;
    if (cliReleaseChannelOf(version) === channel) return version;
  }
  return undefined;
}

const NpmReleaseMigrationManifest = Schema.Struct({
  t3code: Schema.Struct({ databaseMigration: Schema.Int }),
});
const decodeNpmReleaseMigrationManifest = Schema.decodeUnknownOption(NpmReleaseMigrationManifest);

/** Highest database migration a release's server knows, from its npm `t3` manifest. */
export function npmReleaseDatabaseMigration(manifest: unknown): number | undefined {
  return Option.getOrUndefined(decodeNpmReleaseMigrationManifest(manifest))?.t3code
    .databaseMigration;
}
