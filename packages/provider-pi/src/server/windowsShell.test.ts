import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as ChildProcess from "effect/process/ChildProcess";

import { PiSettings } from "../settings.ts";
import { PI_POWERSHELL_TOOL_ARGS, piWindowsShellToolArgs } from "./windowsShell.ts";

const decodePiSettings = Schema.decodeSync(PiSettings);

type Bash = "working" | "broken";

/** As people write it in Pi's settings, which expand the leading ~. */
const SHELL_PATH = "~/msys64/usr/bin/bash.exe";

/**
 * A Windows machine's bash candidates. Files are empty markers: the spawner stub answers each
 * launch by path, since a fixture the host could run would not run on native Windows.
 */
const windowsMachine = Effect.fnUntraced(function* (options: {
  readonly gitBash?: Bash;
  /** "broken" is a launcher that resolves but cannot start bash, like WSL's without a distribution. */
  readonly bashOnPath?: Bash;
  readonly shellPath?: Bash | "missing" | "directory";
  readonly defaultTools?: ReadonlyArray<string>;
  /** What `pi --version` prints; null when it fails. */
  readonly piVersion?: string | null;
  /** WSL's System32 bash.exe launcher with a distribution installed: it starts, inside Linux. */
  readonly wslBash?: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped();
  const programFiles = path.join(root, "Program Files");
  const systemRoot = path.join(root, "Windows");
  const system32 = path.join(systemRoot, "System32");
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const working = new Set<string>();
  const addBash = Effect.fnUntraced(function* (file: string, bash: Bash) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, "");
    if (bash === "working") working.add(file);
  });
  yield* fs.makeDirectory(bin, { recursive: true });
  if (options.gitBash !== undefined) {
    yield* addBash(path.join(programFiles, "Git", "bin", "bash.exe"), options.gitBash);
  }
  if (options.bashOnPath !== undefined) {
    yield* addBash(path.join(bin, "bash.exe"), options.bashOnPath);
  }
  if (options.wslBash === true) yield* addBash(path.join(system32, "bash.exe"), "working");
  if (options.shellPath !== undefined) {
    const shellPath = path.join(home, SHELL_PATH.slice(2));
    if (options.shellPath === "working" || options.shellPath === "broken") {
      yield* addBash(shellPath, options.shellPath);
    }
    if (options.shellPath === "directory") yield* fs.makeDirectory(shellPath, { recursive: true });
  }
  yield* fs.makeDirectory(path.join(home, ".pi", "agent"), { recursive: true });
  yield* fs.writeFileString(
    path.join(home, ".pi", "agent", "settings.json"),
    JSON.stringify({
      ...(options.shellPath === undefined ? {} : { shellPath: SHELL_PATH }),
      ...(options.defaultTools === undefined ? {} : { defaultTools: options.defaultTools }),
    }),
  );
  const asked = { piVersion: 0 };
  const spawner = ChildProcessSpawner.make((command) => {
    if (!ChildProcess.isStandardCommand(command)) return Effect.succeed(exitedWith(1));
    if (command.args.includes("--version")) {
      asked.piVersion++;
      const version = options.piVersion === undefined ? "1.6.0" : options.piVersion;
      return Effect.succeed(exitedWith(version === null ? 1 : 0, version ?? ""));
    }
    return Effect.succeed(exitedWith(working.has(command.command) ? 0 : 1));
  });
  const env: NodeJS.ProcessEnv = {
    ProgramFiles: programFiles,
    SystemRoot: systemRoot,
    PATH: [system32, bin].join(";"),
    PATHEXT: ".EXE;.CMD",
  };
  return { env, home, spawner, asked };
});

const exitedWith = (code: number, stdout = "") =>
  ChildProcessSpawner.makeHandle({
    pid: ChildProcessSpawner.ProcessId(1),
    exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(code)),
    exitStatus: Effect.succeed({ _tag: "Exited", code: ChildProcessSpawner.ExitCode(code) }),
    isRunning: Effect.succeed(false),
    kill: () => Effect.void,
    unref: Effect.succeed(Effect.void),
    stdin: Sink.drain,
    stdout: Stream.succeed(new TextEncoder().encode(stdout)),
    stderr: Stream.empty,
    all: Stream.empty,
    getInputFd: () => Sink.drain,
    getOutputFd: () => Stream.empty,
  });

const onWindows = <A, E, R>(
  machine: {
    readonly home: string;
    readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  },
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.provideService(HostProcess.Platform, "win32"),
    Effect.provideService(HostProcess.HomeDirectory, machine.home),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, machine.spawner),
  );

const toolArgs = (environment: NodeJS.ProcessEnv, launchArgs: ReadonlyArray<string> = []) =>
  piWindowsShellToolArgs({ launchArgs, environment, settings: decodePiSettings({}), cwd: "/" });

const toolArgsOn = (machine: {
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly spawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
}) => onWindows(machine, toolArgs(machine.env));

it.layer(NodeServices.layer)("piWindowsShellToolArgs", (it) => {
  it.effect("Windows without Git Bash runs commands through PowerShell", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(yield* toolArgsOn(yield* windowsMachine({})), [
        ...PI_POWERSHELL_TOOL_ARGS,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a shellPath, Git Bash or bash on PATH that is gone, a directory or fails to start falls back to PowerShell",
    () =>
      Effect.gen(function* () {
        for (const options of [
          { shellPath: "missing" },
          { shellPath: "directory" },
          { shellPath: "broken" },
          { shellPath: "missing", gitBash: "working" },
          { shellPath: "broken", gitBash: "working" },
          { gitBash: "broken" },
          { gitBash: "broken", bashOnPath: "working" },
          { bashOnPath: "broken" },
          { wslBash: true },
          { wslBash: true, bashOnPath: "working" },
          { defaultTools: ["+codemode"] },
          { defaultTools: ["read", "bash"] },
        ] as const) {
          assert.deepStrictEqual(yield* toolArgsOn(yield* windowsMachine(options)), [
            ...PI_POWERSHELL_TOOL_ARGS,
          ]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect("a Git Bash, bash on PATH or configured shellPath that starts keeps bash", () =>
    Effect.gen(function* () {
      for (const options of [
        { gitBash: "working" },
        { bashOnPath: "working" },
        { shellPath: "working" },
      ] as const) {
        const machine = yield* windowsMachine(options);
        assert.deepStrictEqual(yield* toolArgsOn(machine), []);
        assert.strictEqual(machine.asked.piVersion, 0);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("only a Pi known to be 1.1.0 or later gets the swap", () =>
    Effect.gen(function* () {
      for (const [piVersion, swaps] of [
        ["0.84.3", false],
        ["1.0.4", false],
        ["1.1.0", true],
        ["1.12.0", true],
        ["no version here", false],
        [null, false],
      ] as const) {
        assert.deepStrictEqual(
          yield* toolArgsOn(yield* windowsMachine({ piVersion, wslBash: true })),
          swaps ? [...PI_POWERSHELL_TOOL_ARGS] : [],
          `pi ${piVersion}`,
        );
      }
    }).pipe(Effect.scoped),
  );

  it.effect("settings that turn bash off do not get PowerShell instead", () =>
    Effect.gen(function* () {
      for (const defaultTools of [[], ["read"], ["-bash"], ["read", "bash", "-bash"]]) {
        assert.deepStrictEqual(yield* toolArgsOn(yield* windowsMachine({ defaultTools })), []);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("a tool selection in the launch args wins, and other platforms are left alone", () =>
    Effect.gen(function* () {
      const machine = yield* windowsMachine({});
      const { env } = machine;
      for (const args of [["--tools", "read,bash"], ["--no-builtin-tools"], ["-xt", "bash"]]) {
        assert.deepStrictEqual(yield* onWindows(machine, toolArgs(env, args)), []);
      }
      for (const platform of ["darwin", "linux"] as const) {
        const args = yield* toolArgs(env).pipe(
          Effect.provideService(HostProcess.Platform, platform),
        );
        assert.deepStrictEqual(args, []);
      }
    }).pipe(Effect.scoped),
  );
});
