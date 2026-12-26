import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

/** Read by the server's CodexInstallation.ts and BundledGit.ts. */
const ARCHIVES = [
  ["LIBRAOS_NEXT_CODEX_ARCHIVE", "codex", "codex-package.tar.gz"],
  ["LIBRAOS_NEXT_GIT_ARCHIVE", "git", "portable-git.7z"],
] as const;

/** The backend's environment for the archives this app carries; empty when it carries none. */
export const bundledArchivesEnv = Effect.fn("desktop.bundledArchives.env")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const carried: Record<string, string> = {};
  if (!environment.isPackaged) return carried;
  for (const [name, folder, file] of ARCHIVES) {
    const archive = environment.path.join(environment.resourcesPath, folder, file);
    if (yield* fileSystem.exists(archive).pipe(Effect.orElseSucceed(() => false))) {
      carried[name] = archive;
    }
  }
  return carried;
});
