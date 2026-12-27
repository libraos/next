// oxlint-disable-next-line effecttsgo/node-builtin-import -- X_OK: Effect's access has no execute test.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- access(2) for the account this server runs as.
import * as NodeFSP from "node:fs/promises";

import { type AgentdCheckProgram, checkProgramName } from "@t3tools/contracts/agentd";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type * as ProcessRunner from "../processRunner.ts";

// Engine's dispatch adds its service units' PATH to the one it inherits (workerPATH in agentd).
const UNIT_PATH = ["%h/.local/bin", "/usr/local/bin", "/usr/bin", "/bin"];

// Go's %q, as Engine's refusal quotes the check and program.
const quote = (text: string) => `"${text.replace(/[\\"]/g, (c) => `\\${c}`)}"`;

/** The PATH a worker Engine starts from this server inherits, as Engine's own lookup builds it. */
export function workerPath(path: string, home: string): string {
  const list = path.split(":");
  for (const dir of UNIT_PATH) {
    if (dir.includes("%h") && home === "") continue;
    const resolved = dir.replaceAll("%h", home);
    if (!list.includes(resolved)) list.push(resolved);
  }
  return list.join(":");
}

const codeOf = (cause: unknown) =>
  typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";

/**
 * Whether this server's own account (the one its workers run as) can execute the file: false when
 * it is missing, not a file, or refuses the account; null for any error that says nothing of that.
 */
const executable = (file: string): Effect.Effect<boolean | null> =>
  Effect.promise(async () => {
    try {
      if (!(await NodeFSP.stat(file)).isFile()) return false;
      await NodeFSP.access(file, NodeFS.constants.X_OK);
      return true;
    } catch (cause) {
      const code = codeOf(cause);
      return code === "ENOENT" || code === "ENOTDIR" || code === "EACCES" ? false : null;
    }
  });

/**
 * Engine's check probe (dispatchCheckCommand), asked before a Start, with this server's PATH.
 * Null when the shell expands the program, the folder or file is outside `roots` (the app's
 * projects, or a worktree of one), or the probe could not tell.
 */
export const makeCheckProgram = (deps: {
  readonly run: ProcessRunner.ProcessRunner["Service"]["run"];
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly platform: NodeJS.Platform;
}) =>
  Effect.fn("AgentdBridge.checkProgram")(function* (
    input: {
      readonly cwd: string;
      readonly check: string;
    },
    roots: ReadonlyArray<string>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const check = input.check.trim();
    const name = checkProgramName(check);
    // Engine's Windows lookup goes through Git for Windows' sh; its own refusal at Start says it.
    if (name === "" || deps.platform === "win32") return null;

    const within = (root: string, file: string) => {
      const relative = pathService.relative(root, file);
      return (
        relative === "" ||
        (relative !== ".." &&
          !relative.startsWith(`..${pathService.sep}`) &&
          !pathService.isAbsolute(relative))
      );
    };
    const commonDir = (cwd: string) =>
      deps
        .run({
          command: "git",
          args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
          cwd,
          timeout: Duration.seconds(5),
          timeoutBehavior: "timedOutResult",
        })
        .pipe(
          Effect.map((output) =>
            output.code === 0 && !output.timedOut ? output.stdout.trim() || null : null,
          ),
          Effect.orElseSucceed(() => null),
        );
    const inProject = Effect.gen(function* () {
      if (!pathService.isAbsolute(input.cwd) || input.cwd.includes("\0")) return false;
      if (roots.some((root) => within(root, input.cwd))) return true;
      const own = yield* commonDir(input.cwd);
      if (own === null) return false;
      for (const root of roots) if ((yield* commonDir(root)) === own) return true;
      return false;
    });
    if (!(yield* inProject)) return null;

    const quoted = quote(check);
    const available = { command: name, kind: "available", message: "" } as const;
    if (name.includes("/")) {
      // A path outside the task's folder is the worker's to resolve; the probe doesn't read it.
      const file = pathService.resolve(input.cwd, name);
      if (!within(input.cwd, file)) return null;
      const real = yield* fs.realPath(file).pipe(Effect.orElseSucceed(() => null));
      if (real !== null) {
        const base = yield* fs.realPath(input.cwd).pipe(Effect.orElseSucceed(() => null));
        if (base === null || !within(base, real)) return null;
      }
      const runnable = yield* executable(file);
      if (runnable === null) return null;
      return runnable
        ? available
        : ({
            command: name,
            kind: "file",
            message: `check command ${quoted}: ${name} is not executable`,
          } satisfies AgentdCheckProgram);
    }
    const path = workerPath(deps.env.PATH ?? "", deps.home);
    const found = yield* deps
      .run({
        command: "sh",
        args: ["-c", 'command -v -- "$1"', "sh", name],
        cwd: input.cwd,
        env: { ...deps.env, PATH: path },
        timeout: Duration.seconds(5),
        timeoutBehavior: "timedOutResult",
      })
      .pipe(
        Effect.map((output) => (output.timedOut ? null : output.code === 0)),
        Effect.orElseSucceed(() => null),
      );
    if (found === null) return null;
    return found
      ? available
      : ({
          command: name,
          kind: "on-path",
          message: `check command ${quoted}: ${quote(name)} is not a command on PATH, which the worker inherits (${path}); add its directory there`,
        } satisfies AgentdCheckProgram);
  });
