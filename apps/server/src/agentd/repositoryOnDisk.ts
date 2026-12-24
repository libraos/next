import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/**
 * Whether Git could find a repository from this folder: a `.git` in it or above it, or the folder
 * is a bare one. Read from the disk, as a computer may have no Git to ask, and on a Mac without the
 * command line tools asking opens Apple's installer window (core#2187).
 */
export const mayHoldRepository = Effect.fn("agentd.mayHoldRepository")(function* (cwd: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // An entry that can't be read is none to Git too.
  const has = (folder: string, entry: string) =>
    fileSystem.exists(path.join(folder, entry)).pipe(Effect.orElseSucceed(() => false));
  if ((yield* has(cwd, "objects")) && (yield* has(cwd, "refs"))) return true;

  const real = yield* fileSystem.realPath(cwd).pipe(Effect.orElseSucceed(() => cwd));
  // Git goes up from where a link leads; on Windows, from the path as it was given.
  const starts = (yield* HostProcess.Platform) === "win32" ? [path.resolve(cwd), real] : [real];
  for (const start of starts) {
    let folder = start;
    while (true) {
      if (yield* has(folder, ".git")) return true;
      const above = path.dirname(folder);
      if (above === folder) break;
      folder = above;
    }
  }
  return false;
});
