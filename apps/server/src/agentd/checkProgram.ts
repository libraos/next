import { type AgentdCheckProgram, checkProgramName } from "@t3tools/contracts";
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

/**
 * Engine's check probe (dispatchCheckCommand), asked before a Start: Engine runs as this server's
 * child with its PATH, so the answer is the one its dispatch would give. Null when the check can
 * run, the shell must expand it, or the probe itself could not tell.
 */
export const makeCheckProgram = (deps: {
  readonly run: ProcessRunner.ProcessRunner["Service"]["run"];
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly platform: NodeJS.Platform;
}) =>
  Effect.fn("AgentdBridge.checkProgram")(function* (input: {
    readonly cwd: string;
    readonly check: string;
  }) {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const check = input.check.trim();
    const name = checkProgramName(check);
    // Engine's Windows lookup goes through Git for Windows' sh; its own refusal at Start says it.
    if (name === "" || deps.platform === "win32") return null;
    const quoted = quote(check);
    if (name.includes("/")) {
      const file = pathService.isAbsolute(name) ? name : pathService.join(input.cwd, name);
      const executable = yield* fs.stat(file).pipe(
        Effect.map((info) => info.type === "File" && (info.mode & 0o111) !== 0),
        Effect.orElseSucceed(() => false),
      );
      return executable
        ? null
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
        env: { ...deps.env, PATH: path },
        timeout: Duration.seconds(5),
        timeoutBehavior: "timedOutResult",
      })
      .pipe(
        Effect.map((output) => (output.timedOut ? null : output.code === 0)),
        Effect.orElseSucceed(() => null),
      );
    return found !== false
      ? null
      : ({
          command: name,
          kind: "on-path",
          message: `check command ${quoted}: ${quote(name)} is not a command on PATH, which the worker inherits (${path}); add its directory there`,
        } satisfies AgentdCheckProgram);
  });
