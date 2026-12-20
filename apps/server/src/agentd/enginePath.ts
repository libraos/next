import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";

/** LibraOS Engine's command first, then its earlier names, all the same binary. */
const ENGINE_COMMANDS = ["libraos-engine", "libraos-core", "agentd"] as const;

/** Whether a program name a plugin runs is one of the engine's names. */
export function isEngineCommand(platform: NodeJS.Platform, name: string): boolean {
  const bare = platform === "win32" ? name.toLowerCase().replace(/\.exe$/, "") : name;
  return (ENGINE_COMMANDS as ReadonlyArray<string>).includes(bare);
}

/**
 * The engine to run: AGENTD_BIN when set; else, for the single executable of a server archive,
 * the engine/libraos-engine the archive carries beside it (a boot service or a host's own t3
 * starts it without the SSH runner's AGENTD_BIN); else the first of its names on PATH. Null
 * when none is.
 */
export const findEngine = Effect.fn("agentd.findEngine")(function* (env: NodeJS.ProcessEnv) {
  const configured = env.AGENTD_BIN?.trim() || undefined;
  if (configured !== undefined) return yield* resolveCommandPath(configured, { env });
  if (yield* HostProcess.IsExecutable) {
    const path = yield* Path.Path;
    const beside = path.join(
      path.dirname(yield* HostProcess.ExecutablePath),
      "engine",
      "libraos-engine",
    );
    const found = yield* resolveCommandPath(beside, { env });
    if (found !== null) return found;
  }
  for (const name of ENGINE_COMMANDS) {
    const found = yield* resolveCommandPath(name, { env });
    if (found !== null) return found;
  }
  return null;
});
