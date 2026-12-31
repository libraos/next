import { cliReleaseChannelOf } from "@t3tools/shared/cliRelease";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import {
  CLI_RELEASE_CHECKSUMS_FILE,
  cliArchiveFileName,
  legacyCliArchiveFileName,
  cliArchivePlatformKey,
  cliArchiveTarCommand,
  cliReleaseAssetUrl,
  type CliArchivePlatformKey,
  parseChecksums,
} from "@t3tools/shared/cliRelease";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as HttpObservability from "@t3tools/shared/httpObservability";

import * as ProcessRunner from "../processRunner.ts";
import { windowsPowerShellPath } from "@t3tools/shared/windowsSystem";
import {
  compareExactServiceVersions,
  isExactServiceVersion,
  parseServiceState,
  SERVICE_LAUNCHER_CONTEXT_ENV,
  SERVICE_STATE_FILE,
} from "./serviceProtocol.ts";

const PINNED_RUNTIME_DIR = "runtime";
const PINNED_RUNTIME_INSTALL_TIMEOUT = Duration.minutes(10);
const PINNED_RUNTIME_DOWNLOAD_STALL_TIMEOUT = Duration.minutes(1);
// A trickling connection never stalls, so the stall bound alone let one bad path run at
// 9-17 KB/s for 14 minutes. Under this rate across a window, the attempt reconnects and
// resumes by Range, on a fresh path more often than not.
const PINNED_RUNTIME_DOWNLOAD_RATE_WINDOW_MILLIS = Duration.toMillis(Duration.seconds(60));
const PINNED_RUNTIME_DOWNLOAD_MINIMUM_BYTES_PER_WINDOW = 3 * 1024 * 1024;
const TRICKLE_DESCRIPTION = "download stayed below the minimum throughput";
const PINNED_RUNTIME_ARCHIVE_FILE = "t3-runtime-archive";
// Separate layers share one install lock across this process.
const pinnedRuntimeInstallLock = Semaphore.makeUnsafe(1);

export interface PinnedRuntimePaths {
  readonly versionDir: string;
  readonly entryPath: string;
  readonly sentinelPath: string;
}

export function pinnedRuntimeCommand(paths: PinnedRuntimePaths): {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
} {
  return { command: paths.entryPath, args: [] };
}

export function pinnedRuntimeVersionsDir(path: Path.Path, baseDir: string): string {
  return path.join(baseDir, PINNED_RUNTIME_DIR, "versions");
}

export function pinnedRuntimePaths(
  path: Path.Path,
  baseDir: string,
  version: string,
  platform: NodeJS.Platform,
): PinnedRuntimePaths {
  const versionDir = path.join(pinnedRuntimeVersionsDir(path, baseDir), version);
  return {
    versionDir,
    entryPath: path.join(versionDir, platform === "win32" ? "t3.exe" : "t3"),
    sentinelPath: path.join(versionDir, ".install-complete"),
  };
}

export class PinnedRuntimeInstallError extends Schema.TaggedError<PinnedRuntimeInstallError>()(
  "PinnedRuntimeInstallError",
  {
    step: Schema.String,
    exitCode: Schema.optional(Schema.Number),
    stdoutLength: Schema.optional(Schema.Number),
    stderrLength: Schema.optional(Schema.Number),
    httpStatus: Schema.optional(Schema.Number),
    downloadHost: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.exitCode === undefined
      ? `Pinned runtime install failed while ${this.step}.`
      : `Pinned runtime install failed while ${this.step} (exit code ${this.exitCode}).`;
  }
}

export class PinnedRuntimePreflightBlockedError extends Schema.TaggedError<PinnedRuntimePreflightBlockedError>()(
  "PinnedRuntimePreflightBlockedError",
  {
    version: Schema.String,
    reason: Schema.String,
    untilRestart: Schema.optional(Schema.Boolean),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export type PinnedRuntimeProgress =
  | { readonly stage: "download"; readonly received: number; readonly total: number | undefined }
  | { readonly stage: "verify" | "extract" | "validate" | "cached" };

/** Tar writes the executable before native packages; only a validated install gets a sentinel. */

interface PinnedRuntimeInstallInput {
  readonly baseDir: string;
  readonly version: string;
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly runner: ProcessRunner.ProcessRunner["Service"];
  readonly validate: (
    paths: PinnedRuntimePaths,
  ) => Effect.Effect<void, PinnedRuntimeInstallError | PinnedRuntimePreflightBlockedError>;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly httpClient: HttpClient.HttpClient;
  readonly releaseBaseUrl?: string | undefined;
  /** Reuse a cached runtime only while the release source still lists it, as a policy mirror does. */
  readonly requirePublishedRelease?: boolean;
  readonly onProgress?: (progress: PinnedRuntimeProgress) => void;
}

// GitHub release downloads intermittently answer 5xx during incidents; a retry usually lands.
const DOWNLOAD_RETRY = { times: 3, schedule: Schedule.exponential("2 seconds") } as const;

const isTransientDownloadFailure = (
  error: HttpClientError.HttpClientError | Cause.TimeoutError,
): boolean => {
  // A slow link stalls past the bound and then recovers; the retry resumes from the bytes held.
  if (error._tag === "TimeoutError") return true;
  // Body bytes are read raw, so a DecodeError is a body that failed after the host answered.
  if (error.reason._tag === "DecodeError") return true;
  // DNS and connection failures carry no response, and often clear within seconds.
  if (error.reason._tag === "TransportError") return true;
  const status = error.response?.status;
  return status !== undefined && (status >= 500 || status === 429 || status === 408);
};

// Each trickle reconnect keeps the bytes it held, so a genuinely slow link still finishes
// instead of spending the retry budget meant for failures.
const isTrickle = (error: HttpClientError.HttpClientError | Cause.TimeoutError): boolean =>
  error._tag !== "TimeoutError" &&
  error.reason._tag === "DecodeError" &&
  error.reason.description === TRICKLE_DESCRIPTION;

const CONTENT_RANGE = /^bytes (\d+)-\d+\/(\d+|\*)$/;

const concatChunks = (chunks: ReadonlyArray<Uint8Array>, length: number): Uint8Array => {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

const fetchReleaseAsset = Effect.fn("cloud.pinned_runtime.fetch_release_asset")(function* (
  httpClient: HttpClient.HttpClient,
  url: string,
  step: string,
  // Only a digest-checked asset resumes; anything else restarts at byte 0 on each retry.
  resume: boolean,
  onProgress?: (progress: PinnedRuntimeProgress) => void,
) {
  // Bytes from earlier attempts outlive the retry so a stalled download resumes with Range.
  let chunks: Array<Uint8Array> = [];
  let received = 0;
  // Bound stalls and unusable trickles while holding the install lock; a transfer that keeps
  // receiving bytes at a usable rate finishes regardless of its total duration.
  return yield* Effect.suspend(() => {
    if (!resume) {
      chunks = [];
      received = 0;
    }
    return httpClient.execute(
      received > 0
        ? HttpClientRequest.get(url).pipe(
            HttpClientRequest.setHeader("range", `bytes=${received}-`),
          )
        : HttpClientRequest.get(url),
    );
  }).pipe(
    // A resume answered 416 has nothing after the held bytes to send; the archive
    // checksum decides whether they are the whole file.
    Effect.filterOrElse(
      (response) => received > 0 && response.status === 416,
      HttpClientResponse.filterStatusOk,
    ),
    Effect.timeout(PINNED_RUNTIME_DOWNLOAD_STALL_TIMEOUT),
    Effect.flatMap(
      Effect.fn(function* (response) {
        if (response.status === 416) return concatChunks(chunks, received);
        const contentRange =
          response.status === 206
            ? CONTENT_RANGE.exec(response.headers["content-range"] ?? "")
            : null;
        if (response.status === 206 && Number(contentRange?.[1]) !== received) {
          chunks = [];
          received = 0;
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.DecodeError({
              request: response.request,
              response,
              description: "partial content does not resume the bytes already received",
            }),
          });
        }
        // Reconnecting a trickle only helps when the held bytes carry over.
        const checkThroughput = resume && (contentRange !== null || received === 0);
        if (contentRange === null) {
          chunks = [];
          received = 0;
        }
        const length = Number(
          contentRange === null ? response.headers["content-length"] : contentRange[2],
        );
        const total = Number.isFinite(length) && length > 0 ? length : undefined;
        onProgress?.({ stage: "download", received, total });
        const attemptStart = received;
        // The window starts at the first byte, so the retry backoff is not charged to the link.
        let windowStart: number | undefined;
        let windowBytes = 0;
        let slowWindow = false;
        yield* response.stream.pipe(
          Stream.timeoutOrElse({
            duration: PINNED_RUNTIME_DOWNLOAD_STALL_TIMEOUT,
            orElse: () => Stream.fail(new Cause.TimeoutError()),
          }),
          Stream.runForEach((chunk) =>
            Effect.gen(function* () {
              chunks.push(chunk);
              received += chunk.byteLength;
              onProgress?.({ stage: "download", received, total });
              // Only a lengthless response can end on a chunk that closes a slow window
              // with nothing left to send, so its verdict waits for the next byte.
              let trickled = slowWindow;
              slowWindow = false;
              const now = yield* Clock.currentTimeMillis;
              windowStart ??= now;
              windowBytes += chunk.byteLength;
              if (
                checkThroughput &&
                now - windowStart >= PINNED_RUNTIME_DOWNLOAD_RATE_WINDOW_MILLIS
              ) {
                const slow = windowBytes < PINNED_RUNTIME_DOWNLOAD_MINIMUM_BYTES_PER_WINDOW;
                windowStart = now;
                windowBytes = 0;
                if (slow) {
                  if (total === undefined) slowWindow = true;
                  else if (received < total) trickled = true;
                }
              }
              if (!trickled) return;
              return yield* new HttpClientError.HttpClientError({
                reason: new HttpClientError.DecodeError({
                  request: response.request,
                  response,
                  description: TRICKLE_DESCRIPTION,
                }),
              });
            }),
          ),
        );
        // A server may end a 206 before the declared total; a retry asks for the rest.
        if (
          resume &&
          contentRange !== null &&
          total !== undefined &&
          received > attemptStart &&
          received < total
        ) {
          return yield* new HttpClientError.HttpClientError({
            reason: new HttpClientError.DecodeError({
              request: response.request,
              response,
              description: "partial content ended before the declared total",
            }),
          });
        }
        if (total === undefined && received > 0) {
          onProgress?.({ stage: "download", received, total: received });
        }
        return concatChunks(chunks, received);
      }),
    ),
    Effect.retry({ while: isTrickle }),
    Effect.retry({ ...DOWNLOAD_RETRY, while: isTransientDownloadFailure }),
    Effect.mapError(
      (cause) =>
        new PinnedRuntimeInstallError({
          step: cause._tag === "TimeoutError" ? `${step} (timed out)` : step,
          httpStatus:
            HttpClientError.isHttpClientError(cause) && cause.reason._tag === "StatusCodeError"
              ? cause.reason.response.status
              : undefined,
          downloadHost: URL.parse(
            HttpClientError.isHttpClientError(cause) ? cause.request.url : url,
          )?.host,
          cause,
        }),
    ),
    // A mirror's query can sign the download under any name, such as a token or signature.
    HttpObservability.redactingEveryUrlParam,
  );
});

const downloadArchive = Effect.fn("cloud.pinned_runtime.download_archive")(function* (
  input: PinnedRuntimeInstallInput,
) {
  const platformKey = cliArchivePlatformKey(input.platform, input.arch);
  if (platformKey === undefined) {
    return yield* new PinnedRuntimeInstallError({
      step: `selecting a LibraOS Next release archive for ${input.platform}-${input.arch}`,
    });
  }
  const httpClient = input.httpClient;
  input.onProgress?.({ stage: "download", received: 0, total: undefined });
  const { fileName, expected, releaseBaseUrl } = yield* publishedArchive(input, platformKey);
  const archive = yield* fetchReleaseAsset(
    httpClient,
    cliReleaseAssetUrl(input.version, fileName, releaseBaseUrl),
    "downloading the LibraOS Next release archive",
    true,
    input.onProgress,
  );
  input.onProgress?.({ stage: "verify" });
  const digest = yield* Effect.tryPromise({
    try: () => crypto.subtle.digest("SHA-256", archive),
    catch: (cause) =>
      new PinnedRuntimeInstallError({ step: "verifying the LibraOS Next release archive", cause }),
  });
  if (Hex.encode(new Uint8Array(digest)) !== expected) {
    return yield* new PinnedRuntimeInstallError({
      step: "verifying the LibraOS Next release archive checksum",
    });
  }
  return archive;
});

const installFromArchive = Effect.fn("cloud.pinned_runtime.install_archive")(function* (
  input: PinnedRuntimeInstallInput,
  stagingDir: string,
  archive: Uint8Array,
) {
  const { fs, path } = input;
  const archivePath = path.join(stagingDir, PINNED_RUNTIME_ARCHIVE_FILE);
  yield* fs.writeFile(archivePath, archive).pipe(
    Effect.mapError(
      (cause) =>
        new PinnedRuntimeInstallError({
          step: "writing the LibraOS Next release archive",
          cause,
        }),
    ),
  );
  input.onProgress?.({ stage: "extract" });
  const extractStep = "extracting the LibraOS Next release archive";
  // Strip the archive's stem directory so the executable lands at <versionDir>/t3.
  yield* input.runner
    .run({
      command: cliArchiveTarCommand(input.platform, process.env),
      args: ["-xf", archivePath, "-C", stagingDir, "--strip-components=1"],
      timeout: PINNED_RUNTIME_INSTALL_TIMEOUT,
    })
    .pipe(
      Effect.mapError((cause) => new PinnedRuntimeInstallError({ step: extractStep, cause })),
      Effect.filterOrFail(
        (result) => result.code === 0,
        (result) =>
          new PinnedRuntimeInstallError({
            step: extractStep,
            exitCode: Number(result.code),
            stdoutLength: result.stdout.length,
            stderrLength: result.stderr.length,
          }),
      ),
    );
  yield* fs.remove(archivePath, { force: true }).pipe(Effect.ignore);
});

/** The release's archive for this machine and its checksum; fails when the release lists none. */
const publishedArchive = Effect.fn("cloud.pinned_runtime.published_archive")(function* (
  input: PinnedRuntimeInstallInput,
  platformKey: CliArchivePlatformKey,
) {
  const releaseBaseUrl = input.releaseBaseUrl?.trim() || undefined;
  // This build has no default release source.
  if (releaseBaseUrl === undefined) {
    return yield* new PinnedRuntimeInstallError({
      step: "finding a release source for this build",
    });
  }
  const fileName = cliArchiveFileName(input.version, platformKey);
  const checksums = parseChecksums(
    new TextDecoder().decode(
      yield* fetchReleaseAsset(
        input.httpClient,
        cliReleaseAssetUrl(input.version, CLI_RELEASE_CHECKSUMS_FILE, releaseBaseUrl),
        "downloading the LibraOS Next release checksums",
        false,
      ),
    ),
  );
  const found = [fileName, legacyCliArchiveFileName(input.version, platformKey)].find((name) =>
    checksums.has(name),
  );
  const expected = found === undefined ? undefined : checksums.get(found);
  if (found === undefined || expected === undefined) {
    return yield* new PinnedRuntimeInstallError({
      step: `finding ${fileName} in the LibraOS Next release checksums`,
    });
  }
  return { fileName: found, expected, releaseBaseUrl };
});

const isPinnedRuntimeInstallError = Schema.is(PinnedRuntimeInstallError);

/** Whether an install failed because the release source does not publish the version for this machine. */
export const isUnpublishedRelease = (error: unknown): error is PinnedRuntimeInstallError =>
  isPinnedRuntimeInstallError(error) &&
  (error.step.startsWith("finding ") ||
    (error.step.startsWith("downloading the LibraOS Next release") &&
      HttpClientError.isHttpClientError(error.cause) &&
      error.cause.response?.status === 404));

const installPinnedRuntime = Effect.fn("cloud.pinned_runtime.ensure_installed")(function* (
  input: PinnedRuntimeInstallInput,
) {
  const { fs } = input;
  const paths = pinnedRuntimePaths(input.path, input.baseDir, input.version, input.platform);
  const [versionDirExists, entryExists, sentinel] = yield* Effect.all([
    fs.exists(paths.versionDir),
    fs.exists(paths.entryPath),
    fs.readFileString(paths.sentinelPath).pipe(Effect.option),
  ]).pipe(
    Effect.mapError(
      (cause) => new PinnedRuntimeInstallError({ step: "checking the pinned runtime", cause }),
    ),
  );
  const alreadyPinned =
    entryExists && Option.isSome(sentinel) && sentinel.value.trim() === input.version;
  if (alreadyPinned) {
    if (input.requirePublishedRelease === true) {
      const platformKey = cliArchivePlatformKey(input.platform, input.arch);
      if (platformKey === undefined) {
        return yield* new PinnedRuntimeInstallError({
          step: `selecting a LibraOS Next release archive for ${input.platform}-${input.arch}`,
        });
      }
      yield* publishedArchive(input, platformKey);
    }
    input.onProgress?.({ stage: "cached" });
    yield* input.validate(paths);
    // A cached runtime can be older than the prune grace period. Renew it under the install
    // lock so a queued prune cannot remove it before the launcher records the handoff.
    const now = DateTime.toDateUtc(yield* DateTime.now);
    yield* fs
      .utimes(paths.sentinelPath, now, now)
      .pipe(
        Effect.mapError(
          (cause) => new PinnedRuntimeInstallError({ step: "reserving the cached runtime", cause }),
        ),
      );
    return paths;
  }
  if (versionDirExists) {
    yield* fs.remove(paths.versionDir, { recursive: true, force: true }).pipe(
      Effect.mapError(
        (cause) =>
          new PinnedRuntimeInstallError({
            step: "removing an incomplete pinned runtime",
            cause,
          }),
      ),
    );
  }

  const versionsDir = input.path.dirname(paths.versionDir);
  yield* fs.makeDirectory(versionsDir, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new PinnedRuntimeInstallError({
          step: "preparing the pinned runtime directory",
          cause,
        }),
    ),
  );
  // Downloads are buffered in memory and can take hours; staging only once they finish keeps a
  // staging directory's age a sign of abandonment for prunes in other processes.
  const archive = yield* downloadArchive(input);
  const stagingDir = yield* fs
    .makeTempDirectory({
      directory: versionsDir,
      prefix: PINNED_RUNTIME_STAGING_PREFIX,
    })
    .pipe(
      Effect.mapError(
        (cause) =>
          new PinnedRuntimeInstallError({
            step: "preparing the pinned runtime directory",
            cause,
          }),
      ),
    );
  const stagingPaths: PinnedRuntimePaths = {
    versionDir: stagingDir,
    entryPath: input.path.join(stagingDir, input.path.relative(paths.versionDir, paths.entryPath)),
    sentinelPath: input.path.join(stagingDir, ".install-complete"),
  };

  return yield* Effect.gen(function* () {
    yield* installFromArchive(input, stagingDir, archive);

    input.onProgress?.({ stage: "validate" });
    yield* input.validate(stagingPaths);
    yield* fs
      .writeFileString(stagingPaths.sentinelPath, `${input.version}\n`)
      .pipe(
        Effect.mapError(
          (cause) =>
            new PinnedRuntimeInstallError({ step: "recording the completed install", cause }),
        ),
      );
    const published = yield* fs.rename(stagingDir, paths.versionDir).pipe(
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.all([
          fs.exists(paths.entryPath),
          fs.readFileString(paths.sentinelPath).pipe(Effect.option),
        ]).pipe(
          Effect.mapError(
            (checkCause) =>
              new PinnedRuntimeInstallError({
                step: "checking a concurrently published pinned runtime",
                cause: checkCause,
              }),
          ),
          Effect.flatMap(([publishedEntryExists, publishedSentinel]) =>
            publishedEntryExists &&
            Option.isSome(publishedSentinel) &&
            publishedSentinel.value.trim() === input.version
              ? Effect.succeed(false)
              : Effect.fail(
                  new PinnedRuntimeInstallError({
                    step: "publishing the pinned runtime",
                    cause,
                  }),
                ),
          ),
        ),
      ),
    );
    if (!published) yield* input.validate(paths);
    return paths;
  }).pipe(
    Effect.ensuring(fs.remove(stagingDir, { recursive: true, force: true }).pipe(Effect.ignore)),
  );
});

export const ensurePinnedRuntimeInstalled = (input: PinnedRuntimeInstallInput) =>
  pinnedRuntimeInstallLock.withPermit(installPinnedRuntime(input));

const PINNED_RUNTIME_STAGING_PREFIX = ".staging-";
const PINNED_RUNTIME_PRUNED_PREFIX = ".pruned-";
/**
 * Another process may have just published a runtime it has not yet pointed anything at: an
 * update, a downgrade, or the install script between unpacking and linking. The install lock only
 * covers this process, so recently completed runtimes are left for a later prune.
 */
const PINNED_RUNTIME_PRUNE_GRACE = Duration.hours(1);
/**
 * One `t3` launcher path per line, appended by the install scripts and by any prune that finds a
 * launcher on PATH. A service does not see the installer's `T3CODE_INSTALL_BIN_DIR` or the
 * interactive PATH, so this is how it finds a custom one, including installs that predate the file.
 */
const PINNED_RUNTIME_LAUNCHERS_FILE = "launchers";

/** Starts on a fresh line when an append that was cut short left the last one without its end. */
const appendLauncherRecords = Effect.fn("cloud.pinned_runtime.append_launcher_records")(function* (
  launchersFile: string,
  launchers: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const recorded = yield* fs.readFileString(launchersFile).pipe(Effect.orElseSucceed(() => ""));
  const lineEnd = recorded === "" || recorded.endsWith("\n") ? "" : "\n";
  yield* fs.writeFileString(
    launchersFile,
    lineEnd + launchers.map((launcher) => `${launcher}\n`).join(""),
    { flag: "a" },
  );
});

export function launcherOwnsVersionsDir(
  path: Path.Path,
  versionsDir: string,
  candidate: string,
): boolean {
  const relative = path.relative(versionsDir, path.resolve(candidate));
  return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * A launch agent's PATH names the runtime it was installed with, and a launcher started before an
 * update keeps passing that on. Point it at this runtime so agent shells run this `t3`.
 */
export const pointServicePathAtRuntime = Effect.fn("pinnedRuntime.pointServicePathAtRuntime")(
  function* (baseDir: string, version: string) {
    const path = yield* Path.Path;
    const platform = yield* HostProcess.Platform;
    const environment = yield* HostProcess.Environment;
    const servicePath = environment.PATH;
    if (environment[SERVICE_LAUNCHER_CONTEXT_ENV] === undefined || servicePath === undefined)
      return;
    const versionsDir = pinnedRuntimeVersionsDir(path, baseDir);
    const { versionDir } = pinnedRuntimePaths(path, baseDir, version, platform);
    const delimiter = platform === "win32" ? ";" : ":";
    environment.PATH = servicePath
      .split(delimiter)
      .map((directory) =>
        directory !== "" && launcherOwnsVersionsDir(path, versionsDir, directory)
          ? versionDir
          : directory,
      )
      .join(delimiter);
  },
);

/** Node preserves argv0's spelling; resolve bare names on PATH to find the launcher symlink. */
export const resolveLauncherPath = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const invokedAs = yield* HostProcess.InvokedAs;
  const cwd = yield* HostProcess.WorkingDirectory;
  const environment = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  if (invokedAs.includes("/") || invokedAs.includes("\\")) {
    return path.resolve(cwd, invokedAs);
  }
  const delimiter = platform === "win32" ? ";" : ":";
  const searchPath = environment["PATH"] ?? "";
  for (const directory of searchPath.split(delimiter)) {
    // POSIX shells search the working directory for an empty entry of a nonempty PATH.
    if (directory.length === 0 && (platform === "win32" || searchPath.length === 0)) continue;
    const candidate = path.resolve(cwd, directory || ".", invokedAs);
    const info = yield* fs.stat(candidate).pipe(Effect.option);
    // Like the shell, pass over directories and non-executable files named the same.
    if (
      Option.isSome(info) &&
      info.value.type === "File" &&
      (platform === "win32" || (info.value.mode & 0o111) !== 0)
    ) {
      return candidate;
    }
  }
  return undefined;
});

/**
 * `t3 update` repoints the launcher it was started through, which may be on neither PATH nor the
 * default bin dir. Unrecorded, the next prune would remove the runtime it now points at.
 */
export const recordPinnedRuntimeLauncher = Effect.fn("cloud.pinned_runtime.record_launcher")(
  function* (input: { readonly baseDir: string; readonly launcher: string }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const launchersFile = path.join(
      input.baseDir,
      PINNED_RUNTIME_DIR,
      PINNED_RUNTIME_LAUNCHERS_FILE,
    );
    // Prune may run in another process, such as the service, whose working directory differs.
    const launcher = path.resolve(input.launcher);
    const recorded = yield* fs.readFileString(launchersFile).pipe(Effect.orElseSucceed(() => ""));
    if (recorded.split(/\r?\n/).includes(launcher)) return;
    yield* appendLauncherRecords(launchersFile, [launcher]);
  },
);

/** Whether `candidate` is a version's own executable, `<versionsDir>/<version>/t3[.exe]`. */
export function isVersionExecutable(
  path: Path.Path,
  versionsDir: string,
  candidate: string,
): boolean {
  const relative = path.relative(versionsDir, path.resolve(candidate));
  // On another Windows drive, relative() returns the absolute path, like `D:\t3.exe`. Split on
  // the host separator only: on POSIX a backslash is part of a filename.
  const [version, executable, ...rest] = relative.split(path.sep);
  return (
    !path.isAbsolute(relative) &&
    rest.length === 0 &&
    !!version &&
    !version.startsWith("..") &&
    !version.includes("\\") &&
    executable !== undefined &&
    /^t3(?:\.exe)?$/i.test(executable)
  );
}

/** The one launcher a standalone install writes and an update rewrites. */
export const MANAGED_COMMAND = "libraos";
/** Its other names, each only a link to {@link MANAGED_COMMAND} beside it. */
export const COMMAND_LINK_NAMES = ["lnext", "libraos-next", "t3"] as const;
/** Names a managed launcher may have: before {@link MANAGED_COMMAND}, `t3` was the managed one. */
const LAUNCHER_NAMES = [MANAGED_COMMAND, "t3"] as const;

const commandFile = (platform: NodeJS.Platform, command: string) =>
  platform === "win32" ? `${command}.cmd` : command;

/** The files of {@link LAUNCHER_NAMES}. */
export const launcherFiles = (platform: NodeJS.Platform) =>
  LAUNCHER_NAMES.map((name) => commandFile(platform, name));

const isLauncherFile = (platform: NodeJS.Platform, file: string) =>
  launcherFiles(platform).includes(platform === "win32" ? file.toLowerCase() : file);

/**
 * The `.cmd` that `scripts/install.ps1` and `setUpCommands` write; keep the two the same. cmd.exe
 * expands `%` even inside quotes, and reads the file in the console's code page. So a path outside
 * ASCII is read under UTF-8 into a variable, and the code page is put back before the CLI starts.
 */
export const windowsLauncherScript = (executable: string) => {
  const escaped = executable.replaceAll("%", "%%");
  if (!/[^\0-\x7f]/.test(executable)) return `@echo off\r\n"${escaped}" %*`;
  const chcp = "%SystemRoot%\\System32\\chcp.com";
  return [
    "@echo off",
    // Delayed expansion would rewrite `!name!` in the path.
    "setlocal EnableExtensions DisableDelayedExpansion",
    `for /f "tokens=2 delims=:." %%c in ('${chcp}') do set "libraos_codepage=%%c"`,
    `${chcp} 65001 >nul`,
    `set "libraos_exe=${escaped}"`,
    `${chcp} %libraos_codepage% >nul`,
    // The whole line is expanded before it runs, so the CLI does not inherit the variables.
    'set "libraos_codepage=" & set "libraos_exe=" & "%libraos_exe%" %*',
  ].join("\r\n");
};

/** The executable a `t3.cmd` shim written by the install script or `t3 update` runs. */
export const windowsShimTarget = (contents: string) =>
  /^(?:set "libraos_exe=|")([^"]+)"/m.exec(contents)?.[1]?.replaceAll("%%", "%");

/** Like {@link windowsShimTarget}, but only for a shim exactly as written; never a user's wrapper. */
export const generatedWindowsShimTarget = (contents: string) => {
  const target = windowsShimTarget(contents);
  if (target === undefined) return undefined;
  const text = contents.trimEnd().replaceAll("\r\n", "\n");
  // Installs from before the escaping wrote every path as it is.
  return [windowsLauncherScript(target), `@echo off\n"${target}" %*`].some(
    (written) => written.replaceAll("\r\n", "\n") === text,
  )
    ? target
    : undefined;
};

/**
 * The `t3` script the install scripts and `t3 update` write on macOS and Linux. Exec by absolute
 * path: through a symlink, argv0 is the link, and the Cursor SDK looks for its helpers beside it.
 */
export const posixLauncherScript = (executable: string) =>
  `#!/bin/sh\nexec '${executable.replaceAll("'", "'\\''")}' "$@"\n`;

/** The executable a script exactly as {@link posixLauncherScript} writes it runs; never a user's wrapper. */
export const readPosixLauncherTarget = Effect.fn("cloud.pinned_runtime.read_posix_launcher")(
  function* (launcher: string) {
    const fs = yield* FileSystem.FileSystem;
    // Stat first so a runtime binary found the same way is never read whole.
    const info = yield* fs.stat(launcher).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File" || info.value.size > 4096n) {
      return undefined;
    }
    const contents = yield* fs.readFileString(launcher).pipe(Effect.option);
    if (Option.isNone(contents)) return undefined;
    const quoted = /^#!\/bin\/sh\nexec '((?:[^']|'\\'')*)' "\$@"\n$/.exec(contents.value)?.[1];
    return quoted?.replaceAll("'\\''", "'");
  },
);

const readLinkText = (fs: FileSystem.FileSystem, file: string) =>
  fs.readLink(file).pipe(Effect.orElseSucceed(() => undefined));

/** `file` with its folder's links resolved, so one entry has one spelling. The entry itself may be a link. */
export const canonicalLauncherPath = Effect.fn("cloud.pinned_runtime.canonical_launcher_path")(
  function* (file: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.dirname(path.resolve(file));
    const real = yield* fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory));
    return path.join(real, path.basename(file));
  },
);

/**
 * `target` with its folder's links resolved, walked a segment at a time from a real directory as the
 * kernel does, so `..` after a symlinked directory leaves that symlink's target. Past the first
 * missing segment nothing can be resolved (a pruned version), so a `..` there is refused rather than
 * guessed. A last segment that is itself a link is refused too: that link is someone else's.
 */
const resolveLauncherTarget = Effect.fn("cloud.pinned_runtime.resolve_launcher_target")(function* (
  target: string,
  from: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const windows = (yield* HostProcess.Platform) === "win32";
  const root = path.parse(target).root;
  const start = yield* fs.realPath(root === "" ? from : root).pipe(Effect.option);
  if (Option.isNone(start)) return undefined;
  let resolved = start.value;
  let missing = false;
  // A backslash is an ordinary filename character on POSIX.
  const segments = target.slice(root.length).split(windows ? /[\\/]/ : "/");
  for (const [index, segment] of segments.entries()) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (missing) return undefined;
      resolved = path.dirname(resolved);
      continue;
    }
    const next = path.join(resolved, segment);
    if (!missing) {
      const link = yield* readLinkText(fs, next);
      const real = yield* fs.realPath(next).pipe(Effect.option);
      if (link !== undefined && (index === segments.length - 1 || Option.isNone(real))) {
        return undefined;
      }
      if (Option.isSome(real)) {
        resolved = real.value;
        continue;
      }
      missing = true;
    }
    resolved = next;
  }
  return resolved;
});

/**
 * What a launcher this install may have written runs: the unedited script or shim, or on macOS and
 * Linux the `t3` link of an old install. Any other link is a person's own.
 */
const launcherTarget = Effect.fn("cloud.pinned_runtime.launcher_target")(function* (
  launcher: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  if (!isLauncherFile(platform, path.basename(launcher))) return undefined;
  const link = yield* readLinkText(fs, launcher);
  if (link !== undefined && (windows || path.basename(launcher) === MANAGED_COMMAND)) {
    return undefined;
  }
  const target =
    link ??
    (windows
      ? yield* fs.readFileString(launcher).pipe(
          Effect.map(generatedWindowsShimTarget),
          Effect.orElseSucceed(() => undefined),
        )
      : yield* readPosixLauncherTarget(launcher));
  if (target === undefined) return undefined;
  return yield* resolveLauncherTarget(target, link === undefined ? "." : path.dirname(launcher));
});

/** Whether `launcher` is one this home's install wrote, running one of its versions. */
export const ownsLauncher = Effect.fn("cloud.pinned_runtime.owns_launcher")(function* (input: {
  readonly launcher: string;
  readonly baseDir: string;
  /** Also count this home's desktop launcher, which an install replaces. */
  readonly desktop?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const target = yield* launcherTarget(input.launcher);
  if (target === undefined) return false;
  const versionsDir = pinnedRuntimeVersionsDir(path, input.baseDir);
  const real = (directory: string) =>
    fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory));
  if (
    isVersionExecutable(path, versionsDir, target) ||
    isVersionExecutable(path, yield* real(versionsDir), target)
  ) {
    return true;
  }
  if (input.desktop !== true) return false;
  const desktop = path.join("bin", commandFile(platform, "t3"));
  return (
    target === path.join(input.baseDir, desktop) ||
    target === path.join(yield* real(input.baseDir), desktop)
  );
});

/** The same bytes for every install and version, so an entry is ours exactly when it equals this. */
const WINDOWS_COMMAND_LINK = `@echo off\r\n"%~dp0${MANAGED_COMMAND}.cmd" %*`;

const isCommandLink = Effect.fn("cloud.pinned_runtime.is_command_link")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const link = yield* readLinkText(fs, file);
  if ((yield* HostProcess.Platform) !== "win32") return link === MANAGED_COMMAND;
  return (
    link === undefined &&
    (yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""))) === WINDOWS_COMMAND_LINK
  );
});

/** The links to the managed `launcher` beside it. */
export const commandLinksBeside = Effect.fn("cloud.pinned_runtime.command_links_beside")(function* (
  launcher: string,
) {
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  if (path.parse(launcher).name.toLowerCase() !== MANAGED_COMMAND) return [];
  return yield* Effect.filter(
    COMMAND_LINK_NAMES.map((name) =>
      path.join(path.dirname(launcher), commandFile(platform, name)),
    ),
    isCommandLink,
  );
});

/**
 * This home's launchers, PATH first, which decides the one the user runs. With `runBy`, only those
 * that run that executable: a launcher execs it by absolute path, so argv0 does not name the launcher.
 */
export const findLaunchers = Effect.fn("cloud.pinned_runtime.find_launchers")(function* (input: {
  readonly baseDir: string;
  readonly launchedAs?: string | undefined;
  readonly runBy?: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const environment = yield* HostProcess.Environment;
  const cwd = yield* Effect.catchDefect(HostProcess.WorkingDirectory, () => Effect.undefined);
  const running =
    input.runBy === undefined
      ? undefined
      : yield* fs
          .realPath(input.runBy)
          .pipe(Effect.catch(() => resolveLauncherTarget(input.runBy!, ".")));
  if (input.runBy !== undefined && running === undefined) return [];
  const same = (left: string, right: string) =>
    windows ? left.toLowerCase() === right.toLowerCase() : left === right;
  const recorded = yield* fs
    .readFileString(path.join(input.baseDir, PINNED_RUNTIME_DIR, PINNED_RUNTIME_LAUNCHERS_FILE))
    .pipe(Effect.orElseSucceed(() => ""));
  const searchPath = environment["PATH"] ?? environment["Path"] ?? "";
  const directories = [
    // An empty entry of a nonempty PATH is the working directory in a POSIX shell.
    ...(searchPath === "" ? [] : searchPath.split(windows ? ";" : ":"))
      .filter((directory) => !windows || directory.trim() !== "")
      .map((directory) => (cwd === undefined ? directory : path.resolve(cwd, directory || "."))),
    environment["T3CODE_INSTALL_BIN_DIR"]?.trim() ||
      path.join(yield* HostProcess.HomeDirectory, ".local", "bin"),
  ];
  const candidates = [
    ...(input.launchedAs === undefined ? [] : [input.launchedAs]),
    ...directories.flatMap((directory) =>
      launcherFiles(platform).map((name) => path.join(directory, name)),
    ),
    ...recorded.split(/\r?\n/),
  ].filter((candidate) => path.isAbsolute(candidate));
  const launchers: Array<string> = [];
  for (const candidate of candidates) {
    const launcher = yield* canonicalLauncherPath(candidate);
    if (launchers.some((found) => same(found, launcher))) continue;
    if (!(yield* ownsLauncher({ launcher, baseDir: input.baseDir }))) continue;
    if (running !== undefined) {
      const target = yield* launcherTarget(launcher);
      if (target === undefined || !same(target, running)) continue;
      // Like the shell, pass over a script nobody can execute.
      const info = yield* fs.stat(launcher).pipe(Effect.option);
      const runnable = Option.isSome(info) && (info.value.mode & 0o111) !== 0;
      if (!windows && !runnable && (yield* readLinkText(fs, launcher)) === undefined) continue;
    }
    launchers.push(launcher);
  }
  return launchers;
});

/** The launcher a user most likely ran to start `launchedAs`. */
export const findPosixLauncher = Effect.fn("cloud.pinned_runtime.find_posix_launcher")(
  function* (input: { readonly launchedAs: string; readonly versionsDir: string }) {
    const path = yield* Path.Path;
    const [launcher] = yield* findLaunchers({
      baseDir: path.dirname(path.dirname(input.versionsDir)),
      launchedAs: input.launchedAs,
      runBy: input.launchedAs,
    });
    return launcher;
  },
);

/** A dangling link takes the spot too. */
const isFree = Effect.fn("cloud.pinned_runtime.is_free")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  return !(yield* fs.exists(file)) && (yield* readLinkText(fs, file)) === undefined;
});

/** Puts a whole file or link at `file` in one step, so a failure never leaves part of one there. */
const publishEntry = Effect.fn("cloud.pinned_runtime.publish_entry")(function* (input: {
  readonly file: string;
  readonly write: (staging: string) => Effect.Effect<void, PlatformError.PlatformError>;
  /** Fail instead of replacing a file that is there, even one created after the caller looked. */
  readonly exclusive: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* fs.makeTempDirectoryScoped({
    directory: path.dirname(input.file),
    prefix: ".t3-",
  });
  const staging = path.join(directory, path.basename(input.file));
  yield* input.write(staging);
  yield* input.exclusive ? fs.link(staging, input.file) : fs.rename(staging, input.file);
}, Effect.scoped);

export class LauncherSetupError extends Schema.TaggedError<LauncherSetupError>()(
  "LauncherSetupError",
  { reason: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return this.reason;
  }
}

export interface CommandSetup {
  /** The managed launcher. */
  readonly launcher: string;
  /** Its name. `t3` only while something else holds {@link MANAGED_COMMAND}. */
  readonly command: (typeof LAUNCHER_NAMES)[number];
  /** For the person, when the command stays `t3`. */
  readonly notice: string | undefined;
  /** Whether it was not there before; a shell may still remember another command by its name. */
  readonly created: boolean;
  /** Links not made: another command has the name, or the link could not be written. */
  readonly skipped: ReadonlyArray<{
    readonly command: string;
    readonly file: string;
    readonly taken: boolean;
  }>;
}

/**
 * Points this home's {@link MANAGED_COMMAND} in `binDir` at `executable` and links the other names
 * to it. A `t3` that an older install managed becomes a link; anything else already there stays.
 * While something else holds {@link MANAGED_COMMAND}, such a `t3` stays the launcher and is the only
 * entry changed, so that install keeps updating.
 */
export const setUpCommands = Effect.fn("cloud.pinned_runtime.set_up_commands")(function* (input: {
  readonly baseDir: string;
  readonly binDir: string;
  readonly executable: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const windows = platform === "win32";
  const failed = (reason: string) => (cause: unknown) => new LauncherSetupError({ reason, cause });
  const inBin = (command: string) => path.join(input.binDir, commandFile(platform, command));
  const owned = (launcher: string) =>
    ownsLauncher({ launcher, baseDir: input.baseDir, desktop: true });

  const managed = inBin(MANAGED_COMMAND);
  const created = yield* isFree(managed).pipe(
    Effect.mapError(failed(`Could not check ${managed}.`)),
  );
  const taken = !created && !(yield* owned(managed));
  const command = taken ? "t3" : MANAGED_COMMAND;
  const launcher = inBin(command);
  // The desktop app's own t3 is no earlier install, so it does not count here.
  if (taken && !(yield* ownsLauncher({ launcher, baseDir: input.baseDir }))) {
    return yield* new LauncherSetupError({
      reason: `Another ${MANAGED_COMMAND} is already at ${managed}, so no command was changed. Set T3CODE_INSTALL_BIN_DIR to another folder and run this again, or run ${input.executable} directly.`,
    });
  }
  // Recorded first: pruning keeps what a recorded launcher points at, and a background service
  // cannot see binDir otherwise.
  yield* recordPinnedRuntimeLauncher({
    baseDir: input.baseDir,
    launcher: yield* canonicalLauncherPath(launcher),
  }).pipe(
    Effect.mapError(
      failed(
        `Could not write ${path.join(input.baseDir, PINNED_RUNTIME_DIR, PINNED_RUNTIME_LAUNCHERS_FILE)}, so no command was changed.`,
      ),
    ),
  );
  yield* publishEntry({
    file: launcher,
    exclusive: created,
    write: (staging) =>
      fs
        .writeFileString(
          staging,
          (windows ? windowsLauncherScript : posixLauncherScript)(input.executable),
        )
        .pipe(Effect.andThen(windows ? Effect.void : fs.chmod(staging, 0o755))),
  }).pipe(Effect.mapError(failed(`Could not write ${launcher}.`)));

  const skipped: Array<CommandSetup["skipped"][number]> = [];
  if (taken) {
    const notice = `The ${MANAGED_COMMAND} at ${managed} belongs to something else, so this install's command stays ${command}, at ${launcher}.`;
    return { launcher, command, notice, created, skipped } satisfies CommandSetup;
  }
  for (const command of COMMAND_LINK_NAMES) {
    const file = inBin(command);
    if (yield* isCommandLink(file)) continue;
    const free = yield* isFree(file).pipe(Effect.orElseSucceed(() => false));
    if (!free && !(command === "t3" && (yield* owned(file)))) {
      skipped.push({ command, file, taken: true });
      continue;
    }
    const write = (target: string) =>
      windows
        ? fs.writeFileString(target, WINDOWS_COMMAND_LINK)
        : fs.symlink(MANAGED_COMMAND, target);
    // symlink() itself fails when something is there; hard-linking a symlink is not portable.
    yield* (free && !windows ? write(file) : publishEntry({ file, exclusive: free, write })).pipe(
      Effect.catch((cause) =>
        Effect.logDebug("Could not link a command name", { file, cause }).pipe(
          Effect.andThen(isFree(file).pipe(Effect.orElseSucceed(() => true))),
          Effect.map((stillFree) => skipped.push({ command, file, taken: free && !stillFree })),
        ),
      ),
    );
  }
  return { launcher, command, notice: undefined, created, skipped } satisfies CommandSetup;
});

/** Where the `t3` launchers written by the install scripts and `t3 update` point. */
const shellLauncherTargets = Effect.fn("cloud.pinned_runtime.shell_launcher_targets")(function* (
  baseDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const launchersFile = path.join(baseDir, PINNED_RUNTIME_DIR, PINNED_RUNTIME_LAUNCHERS_FILE);
  const recorded = (yield* fs.readFileString(launchersFile).pipe(Effect.orElseSucceed(() => "")))
    .split(/\r?\n/)
    .filter((launcher) => launcher.trim().length > 0);
  const found = [
    environment["T3CODE_INSTALL_BIN_DIR"] || path.join(home, ".local", "bin"),
    ...(environment["PATH"] ?? environment["Path"] ?? "").split(platform === "win32" ? ";" : ":"),
  ]
    .filter((directory) => path.isAbsolute(directory))
    .flatMap((directory) => launcherFiles(platform).map((name) => path.join(directory, name)));
  const versionsDir = pinnedRuntimeVersionsDir(path, baseDir);
  const realVersionsDir = yield* fs
    .realPath(versionsDir)
    .pipe(Effect.orElseSucceed(() => versionsDir));
  const inVersionsDir = (candidate: string) =>
    launcherOwnsVersionsDir(path, versionsDir, candidate) ||
    launcherOwnsVersionsDir(path, realVersionsDir, candidate);
  const unrecorded: Array<string> = [];
  const targets: Array<string> = [];
  for (const launcher of [...recorded, ...found]) {
    const resolved =
      platform === "win32"
        ? yield* fs.readFileString(launcher).pipe(
            Effect.map(windowsShimTarget),
            // The shim may name the T3 home through a junction; process lists name the real path.
            Effect.flatMap((shimTarget) =>
              shimTarget === undefined
                ? Effect.undefined
                : fs.realPath(shimTarget).pipe(Effect.orElseSucceed(() => shimTarget)),
            ),
            Effect.orElseSucceed(() => undefined),
          )
        : // Fully resolved, through chained links and a symlinked T3 home alike.
          yield* fs.realPath(launcher).pipe(Effect.orElseSucceed(() => undefined));
    if (resolved === undefined) continue;
    const scriptTarget =
      platform === "win32" ? undefined : yield* readPosixLauncherTarget(resolved);
    const target =
      scriptTarget === undefined
        ? resolved
        : yield* fs.realPath(scriptTarget).pipe(Effect.orElseSucceed(() => scriptTarget));
    // A runtime's own entry, on the macOS service PATH or recorded by an earlier prune, is no launcher.
    // It is named as `versions/<version>/t3`, and neither it nor its directory is a link.
    const entryDir = path.dirname(path.resolve(launcher));
    const parent = path.dirname(entryDir);
    if (
      platform !== "win32" &&
      scriptTarget === undefined &&
      (parent === versionsDir || parent === realVersionsDir) &&
      target === path.join(realVersionsDir, path.basename(entryDir), path.basename(launcher))
    ) {
      continue;
    }
    targets.push(target);
    // The managed launcher beside it is the one to record.
    if (yield* isCommandLink(launcher)) continue;
    if (inVersionsDir(target) && !recorded.includes(launcher) && !unrecorded.includes(launcher)) {
      unrecorded.push(launcher);
    }
  }
  if (unrecorded.length > 0) {
    yield* appendLauncherRecords(launchersFile, unrecorded).pipe(Effect.ignore);
  }
  return targets;
});

/**
 * Resolved executables rather than command lines: a server started through the `t3` symlink
 * shows up as `t3 serve`, possibly from another T3 home that runs this home's runtimes. Windows
 * has no symlink launcher, and its `t3.cmd` shim runs the absolute path, so command lines do there.
 */
const runningExecutables = Effect.fn("cloud.pinned_runtime.running_executables")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const runner = yield* ProcessRunner.ProcessRunner;
  const platform = yield* HostProcess.Platform;
  if (platform === "linux") {
    const pids = yield* fs.readDirectory("/proc").pipe(Effect.option);
    if (Option.isNone(pids)) return Option.none<string>();
    const executables: Array<string> = [];
    for (const pid of pids.value) {
      if (!/^\d+$/.test(pid)) continue;
      // Unreadable ones belong to other users or are this user's non-dumpable daemons (systemd
      // --user, ssh-agent). Neither runs a t3 runtime, and bailing on them would never prune.
      const executable = yield* fs.readLink(`/proc/${pid}/exe`).pipe(Effect.option);
      if (Option.isSome(executable)) executables.push(executable.value);
    }
    return executables.length === 0 ? Option.none<string>() : Option.some(executables.join("\n"));
  }
  const result = yield* runner
    .run({
      ...(platform === "win32"
        ? {
            command: windowsPowerShellPath(yield* HostProcess.Environment),
            args: [
              "-NoProfile",
              "-NonInteractive",
              "-Command",
              "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process | Select-Object -ExpandProperty CommandLine",
            ],
          }
        : { command: "lsof", args: ["-nP", "-w", "-d", "txt", "-F", "n"] }),
      timeout: Duration.seconds(10),
      maxOutputBytes: 16 * 1024 * 1024,
    })
    .pipe(Effect.option);
  return Option.isSome(result) && result.value.code === 0 && result.value.stdout.length > 0
    ? Option.some(result.value.stdout)
    : Option.none<string>();
});

const selectUnusedRuntimes = Effect.fn("cloud.pinned_runtime.select_unused")(function* (input: {
  readonly baseDir: string;
  readonly keep: ReadonlyArray<string>;
  readonly preserveUpdateFor?: string;
  readonly references: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const versionsDir = pinnedRuntimeVersionsDir(path, input.baseDir);
  const entries = yield* fs.readDirectory(versionsDir).pipe(Effect.orElseSucceed(() => []));
  // An interrupted prune has already renamed its runtime out of the way.
  const pruned = new Set(
    entries
      .filter((entry) => entry.startsWith(PINNED_RUNTIME_PRUNED_PREFIX))
      .map((entry) => path.join(versionsDir, entry)),
  );

  const settledBefore =
    (yield* Clock.currentTimeMillis) - Duration.toMillis(PINNED_RUNTIME_PRUNE_GRACE);
  const completed: Array<string> = [];
  // A staged update has no launcher record until the user requests installation.
  let newest = input.preserveUpdateFor;
  for (const version of entries) {
    if (version.startsWith(PINNED_RUNTIME_STAGING_PREFIX)) {
      // A crashed or interrupted install leaves its staging directory behind.
      const stagingDir = path.join(versionsDir, version);
      const modifiedAt = yield* fs.stat(stagingDir).pipe(
        Effect.map((info) => Option.getOrUndefined(info.mtime)?.getTime()),
        Effect.orElseSucceed(() => undefined),
      );
      if (modifiedAt !== undefined && modifiedAt < settledBefore) pruned.add(stagingDir);
      continue;
    }
    if (!isExactServiceVersion(version)) continue;
    const versionDir = path.join(versionsDir, version);
    const sentinelPath = path.join(versionDir, ".install-complete");
    const isLink = yield* fs.readLink(versionDir).pipe(Effect.isSuccess);
    const sentinel = yield* fs.readFileString(sentinelPath).pipe(Effect.option);
    const completedAt = yield* fs.stat(sentinelPath).pipe(
      Effect.map((info) => Option.getOrUndefined(info.mtime)?.getTime()),
      Effect.orElseSucceed(() => undefined),
    );
    if (
      !isLink &&
      Option.isSome(sentinel) &&
      sentinel.value.trim() === version &&
      completedAt !== undefined
    ) {
      if (completedAt < settledBefore) completed.push(version);
      if (
        newest !== undefined &&
        cliReleaseChannelOf(version) === cliReleaseChannelOf(newest) &&
        compareExactServiceVersions(version, newest) > 0
      ) {
        newest = version;
      }
    }
  }
  if (completed.length === 0) return pruned;

  const keep = new Set(input.keep);
  if (newest !== undefined) keep.add(newest);
  const stateText = yield* fs
    .readFileString(path.join(input.baseDir, PINNED_RUNTIME_DIR, SERVICE_STATE_FILE))
    .pipe(
      Effect.asSome,
      Effect.catch((error) =>
        Effect.succeed(error.reason._tag === "NotFound" ? Option.none<string>() : undefined),
      ),
    );
  // State this version cannot read may reference runtimes in ways it does not know.
  if (stateText === undefined) return pruned;
  if (Option.isSome(stateText)) {
    const state = parseServiceState(stateText.value);
    if (state === undefined) return pruned;
    keep.add(state.activeVersion);
    if (state.update !== undefined) {
      // A committed update never returns to the runtime it replaced.
      if (state.update.status !== "committed") keep.add(state.update.fromVersion);
      keep.add(state.update.targetVersion);
    }
  }
  const executables = yield* runningExecutables();
  // Without a process list, a runtime in use would look unused.
  if (Option.isNone(executables)) return pruned;
  const platform = yield* HostProcess.Platform;
  // Windows paths are case-insensitive, and shims and process lists need not agree on case.
  const foldCase = (value: string) => (platform === "win32" ? value.toLowerCase() : value);
  const references = [
    executables.value,
    ...(yield* shellLauncherTargets(input.baseDir)),
    ...input.references,
  ].map(foldCase);
  // Process executables are resolved, so they name the real path of a symlinked T3 home.
  const realVersionsDir = yield* fs
    .realPath(versionsDir)
    .pipe(Effect.orElseSucceed(() => versionsDir));

  for (const version of completed) {
    const versionDir = path.join(versionsDir, version);
    const prefixes = [versionDir, path.join(realVersionsDir, version)].map((dir) =>
      foldCase(dir + path.sep),
    );
    if (
      keep.has(version) ||
      references.some((reference) => prefixes.some((prefix) => reference.includes(prefix)))
    ) {
      continue;
    }
    const target = path.join(versionsDir, `${PINNED_RUNTIME_PRUNED_PREFIX}${version}`);
    // Renaming first means an interrupted removal never leaves a partial tree that still carries
    // its sentinel and would pass for a complete install.
    yield* fs.remove(target, { recursive: true, force: true }).pipe(
      Effect.andThen(fs.rename(versionDir, target)),
      Effect.andThen(Effect.sync(() => pruned.add(target))),
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove an unused LibraOS Next runtime.", { version, cause }),
      ),
    );
  }
  return pruned;
});

/**
 * Keep runtimes named by callers, service state, running processes, launchers, or references,
 * and anything published within an hour. Only prune completed runtimes and staging directories
 * untouched for an hour; leave symlinks and unexpected entries untouched.
 */
export const prunePinnedRuntimes = Effect.fn("cloud.pinned_runtime.prune")(function* (input: {
  readonly baseDir: string;
  readonly keep: ReadonlyArray<string>;
  readonly preserveUpdateFor?: string;
  readonly references?: ReadonlyArray<string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Only selection and the renames race an install; deleting renamed trees can take a while.
  const pruned = yield* pinnedRuntimeInstallLock.withPermit(
    selectUnusedRuntimes({ ...input, references: input.references ?? [] }),
  );
  const removed: Array<string> = [];
  for (const target of pruned) {
    const name = path.basename(target);
    yield* fs.remove(target, { recursive: true, force: true }).pipe(
      Effect.andThen(
        Effect.sync(() => {
          if (name.startsWith(PINNED_RUNTIME_PRUNED_PREFIX)) {
            removed.push(name.slice(PINNED_RUNTIME_PRUNED_PREFIX.length));
          }
        }),
      ),
      Effect.catch((cause) =>
        Effect.logWarning("Could not remove an unused LibraOS Next runtime.", { target, cause }),
      ),
    );
  }
  return removed;
});
