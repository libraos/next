import {
  CLI_COMMAND_ALIASES,
  CLI_COMMAND_NAME,
  LEGACY_CLI_COMMAND_NAME,
} from "@t3tools/shared/desktopIdentity";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Random from "effect/Random";

import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import { makeComponentLogger } from "./DesktopObservability.ts";

// AppImage mounts change each run; the launcher must mount the image itself.
const { logInfo, logWarning } = makeComponentLogger("desktop-cli-shim");

export const MARKER = "Written by AgentD Next: runs the desktop app's bundled libraos-next CLI.";
/** Earlier launchers: `agentd-next` ones, and from agentd.4 to agentd.6 `agentd-desktop` ones. */
const EARLIER_MARKERS = ["Written by AgentD Next: runs", "Written by AgentD Desktop: runs"];

export const isOwnShim = (content: string) =>
  [MARKER, ...EARLIER_MARKERS].some((marker) => content.includes(marker));

const SERVER_ENTRY = "apps/server/dist/bin.mjs";

const shellWord = (value: string) => `'${value.replaceAll("'", `'"'"'`)}'`;
/** cmd.exe expands `%` even inside quotes; Windows paths cannot contain `"`. */
const cmdText = (value: string) => value.replaceAll("%", "%%");
const cmdWord = (value: string) => `"${cmdText(value)}"`;

const MOVED = "LibraOS Next has moved or been removed. Open the app once to update this command.";

export type CliShimTarget =
  | { readonly kind: "appimage"; readonly appImage: string; readonly executableName: string }
  | { readonly kind: "direct"; readonly executable: string; readonly entry: string }
  | { readonly kind: "windows"; readonly executable: string; readonly entry: string };

/** Embed this install's home and executable path so `sudo`, which clears the environment, uses the same install. */
export const renderCliShim = (input: {
  readonly target: CliShimTarget;
  readonly shimPath: string;
  readonly t3Home: string;
}) => {
  const { target } = input;
  if (target.kind === "windows") {
    const utf8 = [target.executable, target.entry, input.shimPath, input.t3Home].some((value) =>
      [...value].some((character) => character.codePointAt(0)! > 0x7f),
    );
    const restore = utf8 ? ["chcp %t3_codepage% >nul"] : [];
    return [
      "@echo off",
      `rem ${MARKER}`,
      // Delayed expansion would rewrite `!name!` in paths and arguments.
      "setlocal EnableExtensions DisableDelayedExpansion",
      // Ctrl-C skips codepage restoration, so switch to UTF-8 only for non-ASCII install paths.
      ...(utf8
        ? [
            `for /f "tokens=2 delims=:." %%c in ('chcp') do set "t3_codepage=%%c"`,
            "chcp 65001 >nul",
          ]
        : []),
      `set "T3CODE_CLI_PATH=${cmdText(input.shimPath)}"`,
      `if not defined T3CODE_HOME set "T3CODE_HOME=${cmdText(input.t3Home)}"`,
      'set "ELECTRON_RUN_AS_NODE=1"',
      // Electron's Windows executable starts without stdin; this tells the CLI to reopen the console.
      'set "T3CODE_DESKTOP_CLI_LAUNCHER=1"',
      // A goto, not a parenthesized block: "Program Files (x86)" would close the block early.
      `if exist ${cmdWord(target.executable)} goto run`,
      ...restore,
      `echo ${MOVED} 1>&2`,
      "exit /b 127",
      ":run",
      `${cmdWord(target.executable)} ${cmdWord(target.entry)} %*`,
      'set "t3_exit=%ERRORLEVEL%"',
      ...restore,
      "exit /b %t3_exit%",
      "",
    ].join("\r\n");
  }
  const header = [
    "#!/bin/sh",
    `# ${MARKER}`,
    `export T3CODE_CLI_PATH=${shellWord(input.shimPath)}`,
    `home=${shellWord(input.t3Home)}`,
    'export T3CODE_HOME="${T3CODE_HOME:-$home}"',
    "export ELECTRON_RUN_AS_NODE=1",
    `app=${shellWord(target.kind === "appimage" ? target.appImage : target.executable)}`,
    'if [ ! -x "$app" ]; then',
    `  echo "${MOVED}" >&2`,
    "  exit 127",
    "fi",
  ];
  if (target.kind === "direct") {
    return [...header, `exec "$app" ${shellWord(target.entry)} "$@"`, ""].join("\n");
  }
  const run = (root: string) =>
    `"${root}/${target.executableName}" "${root}/resources/app.asar/${SERVER_ENTRY}" "$@"`;
  return [
    ...header,
    // Extract-and-run would make the runtime start the app instead of mounting it.
    "unset APPIMAGE_EXTRACT_AND_RUN",
    // Its own session keeps a group signal (Ctrl-C, SSH hangup) from unmounting it under the
    // running server, and ignoring TERM survives a stop sent to every process (systemd's default).
    // Without setsid the extract fallback runs.
    "work=$(mktemp -d) || exit 1",
    "trap '' TERM",
    'setsid "$app" --appimage-mount >"$work/mount" 2>/dev/null &',
    "mounter=$!",
    "mount=",
    // It unmounts itself on TERM, which it now ignores, so the trap unmounts it. Lazily, like the
    // runtime: the server's own children may still be exiting. Wrappers such as AppImageLauncher's
    // binfmt-bypass run the runtime as a child in the session, and a caller that ignores HUP passes
    // that on, so HUP goes to the whole group and KILL follows when it is not enough.
    "cleanup() {",
    "  trap '' INT TERM HUP",
    '  if [ -n "$mounter" ]; then',
    '    [ -z "$mount" ] || fusermount3 -uz "$mount" 2>/dev/null || fusermount -uz "$mount" 2>/dev/null',
    '    kill -HUP -"$mounter" 2>/dev/null',
    "    i=0",
    '    while [ "$i" -lt 20 ] && kill -0 -"$mounter" 2>/dev/null; do',
    '      [ "$i" -ne 6 ] || kill -KILL -"$mounter" 2>/dev/null',
    "      sleep 0.05",
    "      i=$((i + 1))",
    "    done",
    // A killed runtime cannot remove its mount point; rmdir leaves it if anything is still in it.
    '    [ -z "$mount" ] || rmdir "$mount" 2>/dev/null',
    "  fi",
    '  rm -rf "$work"',
    "}",
    "trap cleanup EXIT",
    "trap 'exit 130' INT TERM HUP",
    'while kill -0 "$mounter" 2>/dev/null; do',
    '  mount=$(head -n 1 "$work/mount")',
    '  [ -d "$mount" ] && break',
    "  mount=",
    "  sleep 0.05",
    "done",
    // Without FUSE the runtime cannot mount (it prints why and exits); extracting the image still works.
    'if [ -z "$mount" ]; then',
    '  wait "$mounter" 2>/dev/null',
    "  mounter=",
    '  (cd "$work" && "$app" --appimage-extract >/dev/null) || { echo "Could not open $app." >&2; exit 1; }',
    '  mount="$work/squashfs-root"',
    "fi",
    // The runtime sets this when it launches the app; the CLI skips its path-keyed compile cache on it.
    'export APPIMAGE="$app"',
    // The shell must outlive the CLI to unmount, so it forwards TERM and HUP; the terminal sends
    // Ctrl-C to the CLI directly. A background child would read /dev/null, so pass stdin on fd 9.
    // With stdin closed, `exec 9<&0` would end the shell; `command` makes it a normal error.
    // Forwarding starts before the CLI does: a signal in between must not unmount under it.
    "{ command exec 9<&0; } 2>/dev/null || exec 9</dev/null",
    "cli= pending=",
    `trap 'if [ -n "$cli" ]; then kill -TERM "$cli" 2>/dev/null; else pending=TERM; fi' TERM`,
    `trap 'if [ -n "$cli" ]; then kill -HUP "$cli" 2>/dev/null; else pending=HUP; fi' HUP`,
    "trap '' INT",
    `${run("$mount")} <&9 9<&- &`,
    "cli=$!",
    '[ -z "$pending" ] || kill -"$pending" "$cli" 2>/dev/null',
    "exec 9<&-",
    "status=0",
    'wait "$cli" || status=$?',
    // A trapped signal interrupts wait; wait again for the CLI's own exit status.
    'while kill -0 "$cli" 2>/dev/null; do',
    "  status=0",
    '  wait "$cli" || status=$?',
    "done",
    'exit "$status"',
    "",
  ].join("\n");
};

const WINDOWS_MARKER_LINE =
  /^rem Written by AgentD (?:Next|Desktop): runs the desktop app's bundled [a-z0-9-]+ CLI\.$/;
const WINDOWS_MOVED_LINE =
  /^echo (?:LibraOS Next|AgentD Next|AgentD Desktop) has moved or been removed\. Open the app once to update this command\. 1>&2$/;

/**
 * Whether the content is a whole Windows launcher as the app writes it, not a script that quotes or
 * extends one: its paths are read back and rendered again. A change to the Windows template must
 * keep accepting the earlier one here, or an update stops refreshing installed launchers.
 */
export const isWindowsCliShim = (content: string) => {
  const value = (pattern: RegExp) => pattern.exec(content)?.[1]?.replaceAll("%%", "%");
  const shimPath = value(/^set "T3CODE_CLI_PATH=(.*)"\r$/m);
  const t3Home = value(/^if not defined T3CODE_HOME set "T3CODE_HOME=(.*)"\r$/m);
  const executable = value(/^if exist "(.*)" goto run\r$/m);
  const entry = value(/^:run\r\n"[^"\r\n]*" "([^"\r\n]*)" %\*\r$/m);
  if (!shimPath || !t3Home || !executable || !entry) return false;
  const current = content
    .split("\r\n")
    .map((line) =>
      WINDOWS_MARKER_LINE.test(line)
        ? `rem ${MARKER}`
        : WINDOWS_MOVED_LINE.test(line)
          ? `echo ${MOVED} 1>&2`
          : line,
    )
    .join("\r\n");
  return (
    current === renderCliShim({ target: { kind: "windows", executable, entry }, shimPath, t3Home })
  );
};

export type LauncherFile =
  | { readonly kind: "absent" }
  | { readonly kind: "own"; readonly content: string }
  | { readonly kind: "foreign" };

/** What is at a launcher's name, never followed: a link, a folder or an unreadable file is foreign. */
export const inspectLauncher = Effect.fn("DesktopCliShim.inspectLauncher")(function* (
  fs: FileSystem.FileSystem,
  at: string,
  windows: boolean,
) {
  return yield* Effect.gen(function* () {
    const info = yield* fs.lstat(at);
    // A launcher is a few KB; never read a large binary under one of its names.
    if (info.type !== "File" || Number(info.size) > 16_384) return { kind: "foreign" } as const;
    const content = yield* fs.readFileString(at);
    const own = windows ? isWindowsCliShim(content) : isOwnShim(content);
    return own ? ({ kind: "own", content } as const) : ({ kind: "foreign" } as const);
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed<LauncherFile>({
        kind: error.reason._tag === "NotFound" ? "absent" : "foreign",
      }),
    ),
  );
});

/** Puts a whole launcher at the name in one step; a write in place would go through a link. */
export const publishLauncher = Effect.fn("DesktopCliShim.publishLauncher")(function* (
  fs: FileSystem.FileSystem,
  at: string,
  content: string,
) {
  // Unique per call: backend startup and the first-launch command install can race here.
  const staging = `${at}.${process.pid}.${yield* Random.nextIntBetween(0, 0xffffff)}.tmp`;
  yield* fs.writeFileString(staging, content, { mode: 0o755, flag: "wx" });
  yield* fs.rename(staging, at).pipe(Effect.tapError(() => fs.remove(staging).pipe(Effect.ignore)));
});

const launcherNamed = (
  environment: DesktopEnvironment.DesktopEnvironment["Service"],
  name: string,
) =>
  environment.path.join(
    environment.baseDir,
    "bin",
    environment.platform === "win32" ? `${name}.cmd` : name,
  );

export const launcherPath = (environment: DesktopEnvironment.DesktopEnvironment["Service"]) =>
  launcherNamed(environment, CLI_COMMAND_NAME);

/** Launchers under earlier names, which links in ~/.local/bin or a Windows PATH entry may still run. */
const earlierLauncherPaths = (environment: DesktopEnvironment.DesktopEnvironment["Service"]) =>
  [...CLI_COMMAND_ALIASES, LEGACY_CLI_COMMAND_NAME].map((name) => launcherNamed(environment, name));

export const install = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  if (!environment.isPackaged) return Option.none<string>();
  const fs = yield* FileSystem.FileSystem;
  const path = environment.path;
  const windows = environment.platform === "win32";
  const shimPath = launcherPath(environment);
  const entry = path.join(environment.serverRoot, SERVER_ENTRY);
  const target: CliShimTarget = windows
    ? { kind: "windows", executable: process.execPath, entry }
    : Option.match(environment.appImagePath, {
        onSome: (appImage) => ({
          kind: "appimage" as const,
          appImage,
          executableName: path.basename(process.execPath),
        }),
        onNone: () => ({ kind: "direct" as const, executable: process.execPath, entry }),
      });
  const contentFor = (at: string) =>
    renderCliShim({ target, shimPath: at, t3Home: environment.baseDir });
  const write = Effect.fn("DesktopCliShim.write")(function* (at: string, content: string) {
    yield* fs.makeDirectory(path.dirname(at), { recursive: true });
    yield* publishLauncher(fs, at, content);
    yield* logInfo("installed libraos-next launcher", { shimPath: at });
  });

  return yield* Effect.gen(function* () {
    const existing = yield* inspectLauncher(fs, shimPath, windows);
    if (existing.kind === "foreign") {
      yield* logWarning("leaving a libraos-next launcher the app did not write", { shimPath });
      return Option.none<string>();
    }
    const content = contentFor(shimPath);
    if (existing.kind === "absent" || existing.content !== content) yield* write(shimPath, content);
    // Only refreshed, never created: an earlier command keeps working where it was installed.
    for (const earlier of earlierLauncherPaths(environment)) {
      const earlierExisting = yield* inspectLauncher(fs, earlier, windows);
      if (earlierExisting.kind === "own") {
        const earlierContent = contentFor(earlier);
        if (earlierExisting.content !== earlierContent) yield* write(earlier, earlierContent);
      }
    }
    return Option.some(shimPath);
  }).pipe(
    Effect.catchCause((cause) =>
      logWarning("could not install libraos-next launcher", {
        shimPath,
        cause: Cause.pretty(cause),
      }).pipe(Effect.as(Option.none<string>())),
    ),
    Effect.withSpan("desktop.cliShim.install"),
  );
});
