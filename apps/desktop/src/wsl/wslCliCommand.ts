import {
  DESKTOP_HOME_DIRECTORY_NAME,
  DESKTOP_HOME_ENV_NAMES,
} from "@t3tools/shared/desktopIdentity";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { MARKER } from "../app/DesktopCliShim.ts";

/** The link in `wsl-runtime` to the runtime the backend last started. */
export const WSL_RUNTIME_CURRENT_LINK = "current";

/** The names installed in the distro, the one to suggest first. Earlier apps installed only `lnext`. */
const WSL_CLI_NAMES = ["libraos", "lnext"] as const;
const FALLBACK_WSL_CLI_NAME = "lnext";

export type WslCliCommandAction = "state" | "install" | "uninstall";

export interface WslCliCommandReport {
  readonly distro: string | null;
  readonly installedPath: string | null;
  readonly onPath: boolean;
  readonly shadowedBy: string | null;
  readonly error: string | null;
}

const PATH_MARKER = "__T3CODE_LOGIN_PATH__";

const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

// The runtime folder changes with every app version, so the command follows the link the backend
// moves at each start. It reads the same home the backend does: the login shell's configured LibraOS Next home.
const wslHome = DESKTOP_HOME_ENV_NAMES.reduceRight<string>(
  (fallback, name) => `\${${name}:-${fallback}}`,
  `$HOME/${DESKTOP_HOME_DIRECTORY_NAME}`,
);
const LAUNCHER = [
  "#!/bin/sh",
  `# ${MARKER}`,
  // Lets the CLI name this launcher, not the versioned runtime, in the commands it suggests.
  'export T3CODE_CLI_PATH="$0"',
  // Exec the resolved folder: pruning keeps a runtime only while a process names its real path.
  `runtime_dir=$(cd -P "${wslHome}/wsl-runtime/${WSL_RUNTIME_CURRENT_LINK}" 2>/dev/null && pwd -P)`,
  'runtime="$runtime_dir/t3"',
  'if [ -z "$runtime_dir" ] || [ ! -x "$runtime" ]; then',
  '  echo "LibraOS Next has not started its server in WSL yet. Open the app once to set up this command." >&2',
  "  exit 127",
  "fi",
  'exec "$runtime" "$@"',
  "",
].join("\n");

/** Runs inside the distro with `sh -s`; prints `field:value` lines for parseWslCliCommandReport. */
export const buildWslCliCommandScript = (action: WslCliCommandAction) =>
  [
    "set -u",
    `marker=${shellQuote(MARKER)}`,
    'local_bin="$HOME/.local/bin"',
    'home_bin="$HOME/bin"',
    // wsl.exe --exec skips the profile, and a new terminal runs it, so ask the login shell for PATH.
    // Its output goes to a file: a profile that leaves a child running would hold a pipe open.
    // PATH is the line after a marker, so a profile that prints a banner cannot take its place.
    "login_path() {",
    '  shell=$(getent passwd "$(id -un)" 2>/dev/null | cut -d: -f7)',
    '  [ -x "${shell:-}" ] || shell=/bin/sh',
    "  out=$(mktemp) || return 0",
    "  if command -v timeout >/dev/null 2>&1; then",
    `    timeout -k 1 10 "$shell" -lc 'echo ${PATH_MARKER}; printenv PATH' </dev/null >"$out" 2>/dev/null`,
    "  else",
    `    "$shell" -lc 'echo ${PATH_MARKER}; printenv PATH' </dev/null >"$out" 2>/dev/null`,
    "  fi",
    `  awk 'found { print; exit } $0 == "${PATH_MARKER}" { found = 1 }' "$out"`,
    '  rm -f "$out"',
    "}",
    "is_ours() {",
    '  [ -f "$1" ] && [ ! -L "$1" ] && [ "$(wc -c <"$1")" -le 16384 ] && grep -qF -- "$marker" "$1"',
    "}",
    "installed_at() {",
    '  for candidate in "$local_bin/$1" "$home_bin/$1"; do',
    '    if is_ours "$candidate"; then printf \'%s\\n\' "$candidate"; return 0; fi',
    "  done",
    "}",
    "on_path() {",
    '  case ":$2:" in *":$1:"*|*":$1/:"*) return 0 ;; esac',
    "  return 1",
    "}",
    "first_on_path() {",
    "  saved_ifs=$IFS",
    "  IFS=:",
    "  set -f",
    "  for entry in $2; do",
    '    if [ -n "$entry" ] && [ -f "$entry/$1" ] && [ -x "$entry/$1" ]; then',
    "      IFS=$saved_ifs; set +f; printf '%s\\n' \"${entry%/}/$1\"; return 0",
    "    fi",
    "  done",
    "  IFS=$saved_ifs",
    "  set +f",
    "}",
    // Reports one name: the first that runs ours, else an installed one, preferring one no other
    // command hides. Another command counts only when it leaves no name to use or install.
    "report() {",
    "  path=$(login_path)",
    "  running= reachable= hidden= hidden_by= foreign= free=",
    `  for name in ${WSL_CLI_NAMES.join(" ")}; do`,
    '    installed=$(installed_at "$name")',
    '    first=$(first_on_path "$name" "$path")',
    '    if [ -n "$first" ] && [ "$first" -ef "$installed" ]; then',
    '      [ -n "$running" ] || running=$installed',
    '    elif [ -n "$first" ] && ! is_ours "$first"; then',
    '      [ -n "$foreign" ] || foreign=$first',
    '      if [ -n "$installed" ] && [ -z "$hidden" ]; then hidden=$installed; hidden_by=$first; fi',
    '    elif [ -n "$installed" ]; then',
    '      [ -n "$reachable" ] || reachable=$installed',
    "    else",
    "      free=1",
    "    fi",
    "  done",
    "  printf 'distro:%s\\n' \"${WSL_DISTRO_NAME:-}\"",
    '  if [ -n "$running" ]; then',
    "    printf 'installed:%s\\nonPath:1\\n' \"$running\"",
    '  elif [ -n "$reachable" ]; then',
    "    printf 'installed:%s\\n' \"$reachable\"",
    '  elif [ -n "$hidden" ]; then',
    '    printf \'installed:%s\\nshadowedBy:%s\\n\' "$hidden" "$hidden_by"',
    '  elif [ -n "$foreign" ] && [ -z "$free" ]; then',
    "    printf 'shadowedBy:%s\\n' \"$foreign\"",
    "  fi",
    "}",
    "fail() {",
    "  report",
    "  printf 'error:%s\\n' \"$1\"",
    "  exit 3",
    "}",
    ...(action === "install"
      ? [
          "path=$(login_path)",
          "done= problem=",
          'skip() { [ -n "$problem" ] || problem=$1; }',
          `for name in ${WSL_CLI_NAMES.join(" ")}; do`,
          '  target=$(installed_at "$name")',
          '  first=$(first_on_path "$name" "$path")',
          '  if [ -n "$first" ] && [ ! "$first" -ef "$target" ] && ! is_ours "$first"; then',
          '    skip "Another command at $first runs first in a new terminal. Remove it, then install again."',
          "    continue",
          "  fi",
          // Prefer a folder a new terminal already searches; never replace a command the app did not write.
          '  if [ -z "$target" ]; then',
          '    for dir in "$local_bin" "$home_bin"; do',
          '      if on_path "$dir" "$path" && [ ! -e "$dir/$name" ] && [ ! -L "$dir/$name" ]; then target="$dir/$name"; break; fi',
          "    done",
          "  fi",
          '  if [ -z "$target" ]; then',
          '    for dir in "$local_bin" "$home_bin"; do',
          '      if [ ! -e "$dir/$name" ] && [ ! -L "$dir/$name" ]; then target="$dir/$name"; break; fi',
          "    done",
          "  fi",
          '  if [ -z "$target" ]; then',
          '    skip "Another $name command is already in ~/.local/bin and ~/bin."',
          "    continue",
          "  fi",
          '  staging="$target.$$.tmp"',
          '  if mkdir -p "${target%/*}" &&',
          `    printf '%s' ${shellQuote(LAUNCHER)} >"$staging" &&`,
          '    chmod 755 "$staging" && mv -f "$staging" "$target"; then',
          "    done=1",
          "  else",
          '    rm -f "$staging"',
          '    skip "Could not write $target."',
          "  fi",
          "done",
          // One name is enough to use the command; the report says which.
          '[ -n "$done" ] || fail "$problem"',
        ]
      : action === "uninstall"
        ? [
            `for name in ${WSL_CLI_NAMES.join(" ")}; do`,
            '  for candidate in "$local_bin/$name" "$home_bin/$name"; do',
            '    if is_ours "$candidate"; then rm -f "$candidate" || fail "Could not remove $candidate."; fi',
            "  done",
            "done",
          ]
        : []),
    "report",
    "",
  ].join("\n");

export const parseWslCliCommandReport = (stdout: string): WslCliCommandReport => {
  const fields = new Map<string, string>();
  for (const line of stdout.split("\n")) {
    const separator = line.indexOf(":");
    if (separator > 0)
      fields.set(line.slice(0, separator), line.slice(separator + 1).replace(/\r$/, ""));
  }
  const field = (name: string) => {
    const value = fields.get(name);
    return value === undefined || value.length === 0 ? null : value;
  };
  return {
    distro: field("distro"),
    installedPath: field("installed"),
    onPath: fields.get("onPath") === "1",
    shadowedBy: field("shadowedBy"),
    error: field("error"),
  };
};

/** Runs one action in the distro. `distro` is null in the report when WSL did not answer. */
export const runWslCliCommand = Effect.fn("wslCliCommand.run")(function* (
  distro: string | null,
  action: WslCliCommandAction,
  timeout: Duration.Input,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const stdout = yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(
          "wsl.exe",
          [...(distro === null ? [] : ["-d", distro]), "--exec", "sh", "-s"],
          {
            stdin: Stream.encodeText(Stream.make(buildWslCliCommandScript(action))),
            stderr: "ignore",
          },
        ),
      );
      const [output] = yield* Effect.all(
        [handle.stdout.pipe(Stream.decodeText(), Stream.mkString), handle.exitCode],
        { concurrency: "unbounded" },
      );
      return output;
    }),
  ).pipe(
    Effect.timeoutOption(timeout),
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  return parseWslCliCommandReport(Option.getOrElse(stdout, () => ""));
});

/** What to type in the distro: a name a new terminal finds, else the installed file's path. */
export const wslCliCommandToType = (
  report: Pick<WslCliCommandReport, "installedPath" | "onPath">,
): string =>
  report.installedPath === null
    ? FALLBACK_WSL_CLI_NAME
    : report.onPath
      ? report.installedPath.slice(report.installedPath.lastIndexOf("/") + 1)
      : report.installedPath;
