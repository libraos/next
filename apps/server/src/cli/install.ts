import * as HostProcess from "@t3tools/shared/HostProcess";
import { pathSetupCommand, resolveCommandPath, resolveCommandPaths } from "@t3tools/shared/shell";
import * as Console from "effect/Console";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Prompt from "effect/cli/Prompt";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import packageJson from "../../package.json" with { type: "json" };
import {
  generatedWindowsShimTarget,
  isVersionExecutable,
  mayOwnLauncher,
  readPosixLauncherTarget,
  recordPinnedRuntimeLauncher,
  STANDALONE_COMMAND_NAMES,
  standaloneLauncherNames,
  writeLauncher,
} from "../cloud/pinnedRuntime.ts";
import {
  detectCliRunner,
  hostShellWord,
  resolveCliCommand,
  resolveEntryPath,
} from "./invocation.ts";

export class CliInstallError extends Schema.TaggedError<CliInstallError>()("CliInstallError", {
  reason: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason;
  }
}

/** `<T3 home>/runtime/versions/<version>/t3`: the layout the install scripts and npm launcher share. */
const standaloneRuntime = Effect.gen(function* () {
  const path = yield* Path.Path;
  if (!(yield* HostProcess.IsExecutable)) return Option.none();
  const executable = yield* HostProcess.ExecutablePath;
  const versionsDir = path.dirname(path.dirname(executable));
  const runtimeDir = path.dirname(versionsDir);
  if (path.basename(versionsDir) !== "versions" || path.basename(runtimeDir) !== "runtime") {
    return Option.none();
  }
  return Option.some({ executable, versionsDir, runtimeDir });
});

export interface InstalledLaunchers {
  /** Launchers written, in the order of `STANDALONE_COMMAND_NAMES`. */
  readonly installed: ReadonlyArray<{ readonly command: string; readonly link: string }>;
  /** Files under one of the names that this home did not write, left as they are. */
  readonly skipped: ReadonlyArray<{ readonly command: string; readonly link: string }>;
}

/** `file` as a command to paste. PowerShell runs a quoted path only through the call operator. */
export const runnablePath = (platform: NodeJS.Platform, file: string) =>
  `${platform === "win32" ? "& " : ""}${hostShellWord(platform, file)}`;

/** What to type to run the launcher at `link`: its bare name only when that name reaches it. */
export const runnableCommand = Effect.fn("cli.install.runnable_command")(function* (launcher: {
  readonly command: string;
  readonly link: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const real = (file: string) =>
    fs.realPath(file).pipe(
      Effect.orElseSucceed(() => file),
      Effect.map((resolved) => (platform === "win32" ? resolved.toLowerCase() : resolved)),
    );
  // Uncached: the launcher may have been written a moment ago.
  const [first] = yield* resolveCommandPaths(launcher.command, { until: () => true });
  if (first !== undefined && (yield* real(first)) === (yield* real(launcher.link))) {
    return launcher.command;
  }
  return runnablePath(platform, launcher.link);
});

/** Writes every standalone command name in `binDir`, replacing only this home's own launchers. */
export const installLaunchers = Effect.fn("cli.install.launchers")(function* (input: {
  readonly binDir: string;
  readonly executable: string;
  readonly versionsDir: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const windows = (yield* HostProcess.Platform) === "win32";
  const { binDir, executable, versionsDir } = input;
  const runtimeDir = path.dirname(versionsDir);
  // cmd.exe expands `%` and reads the shim in the OEM code page, so such a path would not run.
  if (windows && /[%\u0080-\uffff]/.test(executable)) {
    return yield* new CliInstallError({
      reason: `An lnext.cmd cannot run ${executable}, because the path has % or non-ASCII characters. Move the LibraOS Next home to a path without them.`,
    });
  }
  const failed = (reason: string) => (cause: unknown) => new CliInstallError({ reason, cause });

  // Walk the target a segment at a time from a real directory, as the kernel does, so `..` after
  // a symlinked directory leaves that symlink's target. Past the first missing segment nothing can
  // be resolved (a pruned version), so a `..` there is refused rather than guessed.
  const baseDir = path.dirname(runtimeDir);
  const realVersionsDir = yield* fs
    .realPath(versionsDir)
    .pipe(Effect.orElseSucceed(() => versionsDir));
  const realBaseDir = yield* fs.realPath(baseDir).pipe(Effect.orElseSucceed(() => baseDir));
  const resolveTarget = Effect.fn("cli.install.resolve_target")(function* (
    target: string | undefined,
    from = ".",
  ) {
    if (target === undefined) return undefined;
    const root = path.parse(target).root;
    const start = yield* fs.realPath(root === "" ? from : root).pipe(Effect.option);
    if (Option.isNone(start)) return undefined;
    let resolved = start.value;
    let missing = false;
    // A backslash is an ordinary filename character on POSIX.
    for (const segment of target.slice(root.length).split(windows ? /[\\/]/ : "/")) {
      if (segment === "" || segment === ".") continue;
      if (segment === "..") {
        if (missing) return undefined;
        resolved = path.dirname(resolved);
        continue;
      }
      const next = path.join(resolved, segment);
      if (!missing) {
        const real = yield* fs.realPath(next).pipe(Effect.option);
        if (Option.isSome(real)) {
          resolved = real.value;
          continue;
        }
        // A dangling link points somewhere else, not at this path.
        if (Option.isSome(yield* fs.readLink(next).pipe(Effect.option))) return undefined;
        missing = true;
      }
      resolved = next;
    }
    return resolved;
  });
  // The desktop app's launcher in this home, which install.sh also replaces.
  const desktopName = windows ? "t3.cmd" : "t3";
  yield* fs
    .makeDirectory(binDir, { recursive: true })
    .pipe(Effect.mapError(failed(`Could not create ${binDir}.`)));
  const realBinDir = yield* fs.realPath(binDir).pipe(Effect.orElseSucceed(() => binDir));
  const installed: Array<{ readonly command: string; readonly link: string }> = [];
  const skipped: Array<{ readonly command: string; readonly link: string }> = [];
  const planned: Array<{
    readonly command: string;
    readonly link: string;
    readonly occupied: boolean;
  }> = [];
  for (const command of STANDALONE_COMMAND_NAMES) {
    const link = path.join(binDir, windows ? `${command}.cmd` : command);
    const current = windows
      ? yield* fs
          .readFileString(link)
          .pipe(
            Effect.map(generatedWindowsShimTarget),
            Effect.flatMap(resolveTarget),
            Effect.option,
          )
      : yield* fs.readLink(link).pipe(
          Effect.flatMap((target) => resolveTarget(target, binDir)),
          // Not a link: the script this command and the install scripts write.
          Effect.catch(() => readPosixLauncherTarget(link).pipe(Effect.flatMap(resolveTarget))),
          Effect.option,
          Effect.map(Option.filter((target) => target !== undefined)),
        );
    // A dangling symlink is occupied too: writing the shim would follow it.
    const occupied =
      Option.isSome(current) ||
      (yield* fs.exists(link)) ||
      Option.isSome(yield* fs.readLink(link).pipe(Effect.option));
    if (
      occupied &&
      !(
        Option.isSome(current) &&
        current.value !== undefined &&
        (yield* mayOwnLauncher({ launcher: link, versionsDir })) &&
        (isVersionExecutable(path, versionsDir, current.value) ||
          isVersionExecutable(path, realVersionsDir, current.value) ||
          // This home's desktop launcher, which install.sh also replaces.
          current.value === path.join(baseDir, "bin", desktopName) ||
          current.value === path.join(realBaseDir, "bin", desktopName))
      )
    ) {
      skipped.push({ command, link });
      continue;
    }
    planned.push({ command, link, occupied });
  }

  const outcome = () =>
    [
      installed.length === 0
        ? "No command was changed."
        : `Set up: ${installed.map(({ link }) => link).join(", ")}.`,
      ...(skipped.length === 0
        ? []
        : [`Skipped, in use by another command: ${skipped.map(({ link }) => link).join(", ")}.`]),
      "Fix that file or its folder.",
    ].join(" ");
  // Recorded before any is written: pruning keeps what recorded launchers point at, a background
  // service cannot see binDir otherwise, and an unrecorded `lnext` would not count as this install's.
  for (const { link } of planned) {
    yield* recordPinnedRuntimeLauncher({
      baseDir,
      launcher: path.join(realBinDir, path.basename(link)),
    }).pipe(
      Effect.mapError((cause) =>
        failed(`Could not write ${path.join(runtimeDir, "launchers")}. ${outcome()}`)(cause),
      ),
    );
  }
  for (const { command, link, occupied } of planned) {
    // An empty spot is created exclusively, so a file that appears after the check above is kept.
    yield* writeLauncher({ launcher: link, executable, exclusive: !occupied }).pipe(
      Effect.mapError((cause) => failed(`Could not write ${link}. ${outcome()}`)(cause)),
    );
    installed.push({ command, link });
  }
  return { installed, skipped } satisfies InstalledLaunchers;
});

/** Installs this runtime's commands the way the install scripts do. */
export const installCli = Effect.fn("cli.install.install")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const runtime = yield* standaloneRuntime;
  const windows = platform === "win32";
  if (Option.isNone(runtime)) {
    return yield* new CliInstallError({
      reason: "Only the standalone lnext can install itself. Use Settings in the desktop app.",
    });
  }
  const { executable, versionsDir } = runtime.value;
  // Absolute, so the PATH hint never adds a folder that changes with the working directory.
  const binDir = path.resolve(
    environment.T3CODE_INSTALL_BIN_DIR?.trim() || path.join(home, ".local", "bin"),
  );
  const { installed, skipped } = yield* installLaunchers({ binDir, executable, versionsDir }).pipe(
    Effect.mapError(
      (error) =>
        new CliInstallError({ reason: `${error.message} Then run this again.`, cause: error }),
    ),
  );
  const first = installed[0];
  if (first === undefined) {
    return yield* new CliInstallError({
      reason: `Other commands are already at ${skipped.map(({ link }) => link).join(", ")}. Remove one, then run this again.`,
    });
  }
  const { command, link } = first;
  const recorded = path.join(
    yield* fs.realPath(binDir).pipe(Effect.orElseSucceed(() => binDir)),
    path.basename(link),
  );

  // resolve() drops trailing separators, so `~/.local/bin/` on PATH still matches.
  const normalize = (value: string) =>
    windows ? path.resolve(value).toLowerCase() : path.resolve(value);
  const same = (entry: string) => entry !== "" && normalize(entry) === normalize(binDir);
  const rawPath = environment.PATH ?? environment.Path ?? "";
  const entries = rawPath === "" ? [] : rawPath.split(windows ? ";" : ":");
  let cwd = yield* Effect.catchDefect(HostProcess.WorkingDirectory, () => Effect.undefined);
  // An lnext earlier on PATH runs instead, and an added folder goes last. Runner caches (npx's own
  // .bin) are not installs.
  const firstOther = Effect.gen(function* () {
    for (const entry of entries) {
      const absolute = path.isAbsolute(entry);
      const isBinDir = (windows || absolute) && same(entry);
      const dir =
        absolute || isBinDir
          ? path.resolve(entry)
          : windows || !cwd
            ? undefined
            : path.resolve(cwd, entry);
      if (dir !== undefined && (isBinDir || detectCliRunner(`${dir}/`) === null)) {
        const candidate = yield* resolveCommandPath(path.join(dir, command), { env: environment });
        if (candidate !== null) {
          const resolved = yield* fs
            .realPath(candidate)
            .pipe(Effect.orElseSucceed(() => candidate));
          if (
            normalize(resolved) !== normalize(recorded) &&
            normalize(candidate) !== normalize(link)
          ) {
            return candidate;
          }
          if (absolute || isBinDir) return null;
          cwd = undefined; // Ours already won in cwd; later relative entries lose.
          continue;
        }
      }
      if (isBinDir) return null;
    }
    return undefined;
  });
  // null: this launcher runs first; a path: another install does; undefined: none on PATH.
  const found = yield* firstOther;
  return {
    command,
    link,
    skipped,
    onPath: found === null,
    shadowedBy: found ?? undefined,
    pathCommand:
      found !== undefined
        ? undefined
        : windows
          ? // PowerShell; it covers this window only, since changing the saved PATH would flatten
            // its %VAR% entries. A `;` would split the folder.
            binDir.includes(";")
            ? undefined
            : `$env:Path += ';${binDir.replaceAll("'", "''")}'`
          : pathSetupCommand({
              directory: binDir,
              home,
              shell: environment.SHELL,
              platform,
              configHome: environment.XDG_CONFIG_HOME,
              zdotdir: environment.ZDOTDIR,
            }),
    binDir,
  };
});

/** Names each command that belongs to something else, so a person knows why it does not run this one. */
export const reportSkippedLaunchers = (skipped: InstalledLaunchers["skipped"]) =>
  Effect.forEach(
    skipped,
    ({ command, link }) =>
      Console.log(
        `Skipped ${command}: another ${command} is already at ${link}, so it was left as it is.`,
      ),
    { discard: true },
  );

const reportInstalled = Effect.fn("cli.install.report")(function* (
  installed: Effect.Success<ReturnType<typeof installCli>>,
) {
  const { command } = installed;
  yield* Console.log(`Installed LibraOS Next ${packageJson.version} at ${installed.link}.`);
  yield* reportSkippedLaunchers(installed.skipped);
  if (installed.shadowedBy !== undefined) {
    const platform = yield* HostProcess.Platform;
    // Command Prompt and PowerShell share no quoted form, so Windows keeps the bare path.
    const launcher =
      platform === "win32" ? installed.link : hostShellWord(platform, installed.link);
    return yield* Console.log(
      `Another ${command} at ${installed.shadowedBy} runs first, so run ${launcher} to use this one.`,
    );
  }
  if (installed.onPath) return yield* Console.log(`Run \`${command}\` to get started.`);
  if (installed.pathCommand === undefined) {
    return yield* Console.log(`Add ${installed.binDir} to your PATH, then run \`${command}\`.`);
  }
  if ((yield* HostProcess.Platform) === "win32") {
    yield* Console.log(
      `${installed.binDir} is not on your PATH yet. In this PowerShell window, run:`,
    );
    yield* Console.log(`  ${installed.pathCommand}`);
    return yield* Console.log(
      `Then run \`${command}\`. For new windows, add the folder to your PATH.`,
    );
  }
  yield* Console.log(`${installed.binDir} is not on your PATH yet. Add it with:`);
  yield* Console.log(`  ${installed.pathCommand}`);
  yield* Console.log(`Then open a new terminal and run \`${command}\`.`);
});

export const installCommand = Command.make("install").pipe(
  Command.withDescription("Install this version as a command on your PATH."),
  Command.withHandler(() => installCli().pipe(Effect.flatMap(reportInstalled))),
);

/** Saying no lasts until the next minor release: `0.2` covers `0.2.5` and `0.2.6-nightly.…`. */
const minorRelease = (version: string) => version.split(".").slice(0, 2).join(".");

const SKIPPED_ARGUMENTS = new Set([
  "help",
  "--help",
  "-h",
  "--version",
  "-v",
  "--completions",
  // Scripts and machine-readable output; a prompt would stall them or corrupt their output.
  "--json",
  "--token-only",
  "--yes",
  "-y",
]);

/** The subcommand, past global flags that may come first (two take a value). */
const topLevelCommand = (args: ReadonlyArray<string>) => {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "--log-level" || arg === "--completions") index++;
    else if (!arg.startsWith("-")) return arg;
  }
  return undefined;
};

/** Agents can run commands in a terminal that nobody answers; no answer counts as no. */
const PROMPT_TIMEOUT = Duration.seconds(30);

/** `/proc/<pid>/stat` fields after the parenthesized command name: state ppid pgrp session tty_nr tpgid. */
const isForegroundProcStat = (stat: string) => {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return fields[2] !== undefined && fields[2] !== "" && fields[2] === fields[5];
};

/** Output of `ps -o tpgid=,pgid=`; tpgid is -1 without a controlling terminal. */
const isForegroundPs = (output: string) => {
  const [tpgid, pgid] = output.trim().split(/\s+/);
  return tpgid !== undefined && tpgid !== "" && tpgid === pgid;
};

/**
 * A background job (`npx t3 serve &`) that reads the terminal is stopped by the shell, so only
 * the terminal's foreground process group may prompt. Unknown counts as background.
 */
export const inTerminalForeground = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  if (platform === "win32") return true;
  if (platform === "linux") {
    return isForegroundProcStat(
      yield* fs.readFileString("/proc/self/stat").pipe(Effect.orElseSucceed(() => "")),
    );
  }
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  return isForegroundPs(
    yield* spawner
      .string(
        // Absolute: under npx, PATH starts with a project's node_modules/.bin.
        ChildProcess.make("/bin/ps", ["-o", "tpgid=,pgid=", "-p", String(process.pid)], {
          stdin: "ignore",
          stderr: "ignore",
        }),
      )
      .pipe(Effect.orElseSucceed(() => "")),
  );
});

/**
 * Before a command run through npx, pnpm dlx, or bunx at a terminal, asks to install the `lnext`
 * command. Yes is the default. No, no answer, or a failed install is saved in the T3 home until
 * the next minor release. Returns false when the user quits the prompt, so the command does not run.
 */
export const offerCliInstall = Effect.fn("cli.install.offer")(function* <E, R, E2, R2>(input: {
  readonly args: ReadonlyArray<string>;
  readonly interactive: boolean;
  readonly foreground: Effect.Effect<boolean, E2, R2>;
  /** Undefined when the user quits the prompt. */
  readonly confirm: Effect.Effect<boolean | void, E, R>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  if (!input.interactive || environment.CI || environment.SUDO_USER) return true;
  if (environment.TERM === "dumb") return true;
  // `npx --yes` asks for no prompts; npm passes it on to the command as npm_config_yes.
  if (environment.npm_config_yes === "true") return true;
  // `--json=true` and `-y=true` are the same flags.
  if (input.args.some((arg) => SKIPPED_ARGUMENTS.has(arg.split("=")[0]!))) return true;
  const command = topLevelCommand(input.args);
  if (command === "install" || command === "uninstall") return true;
  if (detectCliRunner(yield* resolveEntryPath) === null) return true;
  const runtime = yield* standaloneRuntime;
  if (Option.isNone(runtime)) return true;
  const { runtimeDir } = runtime.value;

  // Any of our commands already installed means no prompt: ours (even when off PATH) or another on PATH.
  // Runners put their own cache's node_modules/.bin on PATH, so skip those.
  const windows = platform === "win32";
  const names = [...standaloneLauncherNames(platform), ...(windows ? ["t3.exe"] : [])];
  const launchers = yield* fs
    .readFileString(path.join(runtimeDir, "launchers"))
    .pipe(Effect.orElseSucceed(() => ""));
  const candidates = [
    ...launchers.split(/\r?\n/).filter((launcher) => path.isAbsolute(launcher)),
    path.join(path.dirname(runtimeDir), "bin", windows ? "t3.cmd" : "t3"),
    ...(environment.PATH ?? environment.Path ?? "")
      .split(windows ? ";" : ":")
      .filter(
        (directory) => path.isAbsolute(directory) && detectCliRunner(`${directory}/`) === null,
      )
      .flatMap((directory) => names.map((name) => path.join(directory, name))),
  ];
  for (const candidate of candidates) {
    if (yield* resolveCommandPath(candidate, { env: environment })) return true;
  }

  const declinedFile = path.join(runtimeDir, "install-prompt-declined");
  const declined = yield* fs.readFileString(declinedFile).pipe(Effect.orElseSucceed(() => ""));
  const minor = minorRelease(packageJson.version);
  if (declined.trim() === minor) return true;
  if (!(yield* input.foreground)) return true;

  const installHint = `Run \`${yield* resolveCliCommand("install")}\` any time.`;
  const saveDecline = fs.writeFileString(declinedFile, `${minor}\n`).pipe(Effect.ignore);
  const answer = yield* input.confirm.pipe(Effect.timeoutOption(PROMPT_TIMEOUT));
  if (Option.isNone(answer)) {
    yield* saveDecline;
    yield* Console.log(`\nNo answer, so lnext was not installed. ${installHint}\n`);
    return true;
  }
  if (answer.value === undefined) return false;
  if (!answer.value) {
    yield* saveDecline;
    yield* Console.log(`Skipped. ${installHint}\n`);
    return true;
  }
  yield* installCli().pipe(
    Effect.flatMap(reportInstalled),
    Effect.catch((error) =>
      Effect.andThen(saveDecline, Console.error(`Could not install lnext: ${error.message}`)),
    ),
  );
  yield* Console.log("");
  return true;
});

export const confirmCliInstall = Prompt.run(
  Prompt.Confirm({
    message: "Install the lnext command? Then you can run `lnext` directly.",
    initial: true,
  }),
).pipe(Effect.catchTags({ QuitError: () => Effect.void }));
