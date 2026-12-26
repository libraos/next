import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const TOOL_SELECTION_ARGS = new Set([
  "--tools",
  "-t",
  "--no-tools",
  "-nt",
  "--no-builtin-tools",
  "-nbt",
  "--exclude-tools",
  "-xt",
]);

/** Swaps Pi's bash tool for its PowerShell tool, keeping every other default tool. */
export const PI_POWERSHELL_TOOL_ARGS = ["--tools", "-bash,+powershell"] as const;

const decodePiSettings = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      shellPath: Schema.optionalKey(Schema.String),
      defaultTools: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);

/** Whether Pi's `defaultTools` leaves bash on; plain names replace the defaults, +/- change them. */
function enablesBash(defaultTools: ReadonlyArray<string> | undefined): boolean {
  if (defaultTools === undefined) return true;
  const changes = defaultTools.filter((entry) => /^[+-]/.test(entry));
  const plain = changes.length < defaultTools.length || defaultTools.length === 0;
  const last = changes.findLast((entry) => entry.slice(1) === "bash");
  if (last !== undefined) return last === "+bash";
  return !plain || defaultTools.includes("bash");
}

const selectsTools = (args: ReadonlyArray<string>) =>
  args.some((arg) => TOOL_SELECTION_ARGS.has(arg));

/**
 * On Windows, Pi's bash tool needs Git Bash (or another bash on PATH) and fails every command
 * without one, so people who never use Git get Pi's PowerShell tool instead. Looks where Pi
 * 1.6.0's getShellConfig does and keeps bash only when the bash Pi would pick starts. A tool
 * selection in the launch args stays as it is, and so do settings that turn bash off.
 */
export const piWindowsShellToolArgs = Effect.fn("PiWindowsShell.toolArgs")(function* (
  launchArgs: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
) {
  if ((yield* HostProcess.Platform) !== "win32") return [];
  if (selectsTools(launchArgs)) return [];
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Pi's own check accepts a directory or a file it cannot launch; keep bash only if it starts.
  const runs = (file: string) =>
    fs.stat(file).pipe(
      Effect.map((info) => info.type === "File"),
      Effect.orElseSucceed(() => false),
      Effect.flatMap((isFile) => (isFile ? bashRuns(file, env) : Effect.succeed(false))),
    );
  const home = yield* HostProcess.HomeDirectory;
  const agentDir = expandHomePath(env.PI_CODING_AGENT_DIR || "~/.pi/agent", home);
  const settings = Option.getOrUndefined(
    yield* fs.readFileString(path.join(agentDir, "settings.json")).pipe(
      Effect.map(decodePiSettings),
      Effect.orElseSucceed(() => Option.none()),
    ),
  );
  if (!enablesBash(settings?.defaultTools)) return [];
  // Pi never searches further than a configured shellPath, even one it cannot run.
  if (settings?.shellPath) {
    return (yield* runs(expandHomePath(settings.shellPath, home)))
      ? []
      : [...PI_POWERSHELL_TOOL_ARGS];
  }
  const gitBashPaths = [env.ProgramFiles, env["ProgramFiles(x86)"]]
    .filter((root): root is string => root !== undefined && root !== "")
    .map((root) => path.join(root, "Git", "bin", "bash.exe"));
  // Pi takes the first Git Bash that exists and does not search further.
  for (const candidate of gitBashPaths) {
    const exists = yield* fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));
    if (exists) return (yield* runs(candidate)) ? [] : [...PI_POWERSHELL_TOOL_ARGS];
  }
  const bashOnPath = yield* resolveCommandPath("bash.exe", { env });
  if (bashOnPath === null || isWslLauncher(bashOnPath, env, path)) {
    return [...PI_POWERSHELL_TOOL_ARGS];
  }
  return (yield* bashRuns(bashOnPath, env)) ? [] : [...PI_POWERSHELL_TOOL_ARGS];
});

// WSL's bash.exe runs commands inside the Linux distribution, where the Windows tools
// (pandoc, python) the person installed are not found, so it does not count as a bash.
function isWslLauncher(bash: string, env: NodeJS.ProcessEnv, path: Path.Path): boolean {
  const dir = path.dirname(bash).toLowerCase();
  const launcherDirs = [env.SystemRoot, env.windir, env.WINDIR]
    .filter((root): root is string => root !== undefined && root !== "")
    .flatMap((root) => [path.join(root, "System32"), path.join(root, "Sysnative")]);
  if (env.LOCALAPPDATA) {
    launcherDirs.push(path.join(env.LOCALAPPDATA, "Microsoft", "WindowsApps"));
  }
  return launcherDirs.some((launcherDir) => launcherDir.toLowerCase() === dir);
}

const bashRuns = Effect.fn("PiWindowsShell.bashRuns")(
  function* (bash: string, env: NodeJS.ProcessEnv) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const handle = yield* spawner.spawn(
      ChildProcess.make(bash, ["-c", "exit 0"], {
        env,
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }),
    );
    return Number(yield* handle.exitCode) === 0;
  },
  Effect.scoped,
  Effect.timeout(Duration.seconds(10)),
  Effect.orElseSucceed(() => false),
);
