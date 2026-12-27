// oxlint-disable effecttsgo/node-builtin-import -- the archive is hashed as Codex's is.
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandResolutionCache, resolveCommandPath, setWindowsPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as ChildProcess from "effect/process/ChildProcess";
import * as NodeCrypto from "node:crypto";

import portableGitRelease from "./portableGitRelease.json" with { type: "json" };

// The Windows app carries PortableGit for people who have no Git. It goes last on this process's
// PATH, so every agent and terminal finds its git and bash, and a Git installed later still wins.

/** The PortableGit archive the desktop app ships; null when this build has none. */
export const BundledGitArchive = Context.Reference<string | null>("t3/agentd/BundledGitArchive", {
  defaultValue: () => process.env.LIBRAOS_NEXT_GIT_ARCHIVE?.trim() || null,
});

interface BundledGitShape {
  /** Waits while the shipped Git unpacks; at once when there is nothing to wait for. */
  readonly settled: Effect.Effect<void>;
}

const NOTHING_TO_WAIT_FOR: BundledGitShape = { settled: Effect.void };

export const BundledGit = Context.Reference<BundledGitShape>("t3/agentd/BundledGit", {
  defaultValue: () => NOTHING_TO_WAIT_FOR,
});

class BundledGitError extends Schema.TaggedError<BundledGitError>()("BundledGitError", {
  message: Schema.String,
}) {}

const unpack = Effect.fn("BundledGit.unpack")(function* (input: {
  readonly archive: string;
  readonly sha256: string;
  readonly directory: string;
  readonly userName: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const bytes = yield* fs.readFile(input.archive);
  if (NodeCrypto.createHash("sha256").update(bytes).digest("hex") !== input.sha256) {
    return yield* new BundledGitError({
      message: "The Git that came with LibraOS Next is damaged. Nothing was installed.",
    });
  }
  const parent = path.dirname(input.directory);
  // What an earlier version or an interrupted run left: without Git on PATH, nothing uses it.
  yield* fs.remove(parent, { recursive: true, force: true }).pipe(Effect.ignore);
  yield* fs.makeDirectory(parent, { recursive: true });
  const staging = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: ".install-" });
  // The archive unpacks itself. The bytes that were checked are the ones that run.
  const extractor = path.join(staging, "portable-git.exe");
  yield* fs.writeFile(extractor, bytes, { flag: "wx", mode: 0o700 });
  const unpacked = path.join(staging, "git");
  const exitCode = yield* spawner.exitCode(
    ChildProcess.make(extractor, ["-y", `-o${unpacked}`], {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    }),
  );
  if (exitCode !== 0 || !(yield* fs.exists(path.join(unpacked, "bin", "git.exe")))) {
    return yield* new BundledGitError({ message: `Git did not unpack (exit code ${exitCode}).` });
  }
  // Git refuses to commit without a name. The person's own settings override these.
  const userName = input.userName.replace(/["\\]/g, "\\$&");
  yield* fs.writeFileString(
    path.join(unpacked, "etc", "gitconfig"),
    `[user]\n\tname = "${userName}"\n\temail = user@localhost\n`,
    { flag: "a" },
  );
  // Windows Defender may hold new files for a moment.
  yield* fs
    .rename(unpacked, input.directory)
    .pipe(Effect.retry({ times: 50, schedule: Schedule.spaced("200 millis") }));
}, Effect.scoped);

/** Gives a Windows machine without Git the one the app ships, unpacked in the background. */
export const prepareBundledGit = Effect.fn("BundledGit.prepare")(function* (input: {
  readonly baseDir: string;
  readonly release?: { readonly version: string; readonly sha256: string };
}) {
  const archive = yield* BundledGitArchive;
  if (archive === null || (yield* HostProcess.Platform) !== "win32") return NOTHING_TO_WAIT_FOR;
  const env = yield* HostProcess.Environment;
  if ((yield* resolveCommandPath("git", { env })) !== null) return NOTHING_TO_WAIT_FOR;

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { version, sha256 } = input.release ?? portableGitRelease;
  const directory = path.join(input.baseDir, "tools", "git", version);
  // Before it exists: providers copy this environment when they are built.
  const current = Object.entries(env).find(([name]) => name.toUpperCase() === "PATH")?.[1];
  setWindowsPath(env, [current, path.join(directory, "bin")].filter(Boolean).join(";"));
  if (yield* fs.exists(directory).pipe(Effect.orElseSucceed(() => false))) {
    return NOTHING_TO_WAIT_FOR;
  }

  const resolutions = yield* CommandResolutionCache;
  const unpacking = yield* unpack({
    archive,
    sha256,
    directory,
    userName: env.USERNAME?.trim() || "LibraOS Next",
  }).pipe(
    Effect.timeout("10 minutes"),
    Effect.tap(() => Effect.logInfo("Set up the Git that came with LibraOS Next.")),
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not set up the Git that came with LibraOS Next.", cause),
    ),
    // Lookups while it unpacked remembered that there is no git.
    Effect.ensuring(Effect.sync(() => resolutions.clear())),
    Effect.forkScoped,
  );
  return { settled: Fiber.await(unpacking).pipe(Effect.asVoid) } satisfies BundledGitShape;
});
