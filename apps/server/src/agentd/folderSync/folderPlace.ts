import type { AgentdFolderSyncRefusal } from "@t3tools/contracts/agentdFolderSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";

// Folders that are never copied as a whole, however small: the person means a folder in them.

const PERSONAL = ["desktop", "documents", "downloads"];
/** "OneDrive - Company" too. OneDrive can take over Desktop and Documents. */
const CLOUD_DRIVE =
  /^(?:onedrive(?: - .+)?|dropbox(?: \(.+\))?|google drive|my drive|icloud drive)$/;
const CLOUD_DRIVE_ROOTS = ["Library/Mobile Documents", "Library/CloudStorage"];

const SYSTEM_ROOTS: Partial<Record<NodeJS.Platform, ReadonlyArray<string>>> = {
  win32: ["Windows", "Program Files", "Program Files (x86)", "ProgramData"],
  darwin: ["System", "Library", "Applications", "bin", "sbin", "usr", "private/etc"],
  linux: ["bin", "boot", "dev", "etc", "lib", "lib64", "proc", "sbin", "sys", "usr"],
};

/** The folders a Linux desktop names in the person's language, such as "Dokumente". */
const XDG_FOLDER = /^\s*XDG_(?:DESKTOP|DOCUMENTS|DOWNLOAD)_DIR="\$HOME\/([^"]+)"/gm;

/** Why the folder at a real path can't be copied, but for its size; null when it can. */
export const folderRefusal = Effect.fn("agentd.folderRefusal")(function* (
  root: string,
): Effect.fn.Return<
  AgentdFolderSyncRefusal | null,
  never,
  FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig
> {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const real = (path: string) => fs.realPath(path).pipe(Effect.orElseSucceed(() => path));
  const home = yield* real(yield* HostProcess.HomeDirectory);
  const app = yield* real(config.baseDir);

  const foldsCase = platform === "win32" || platform === "darwin";
  /** The way down from one folder to another; null when it isn't in it, "" when it is the same. */
  const inside = (parent: string, path: string) => {
    const [from, to] = foldsCase ? [parent.toLowerCase(), path.toLowerCase()] : [parent, path];
    const relative = paths.relative(from, to);
    return relative === ".." || relative.startsWith(`..${paths.sep}`) || paths.isAbsolute(relative)
      ? null
      : relative;
  };

  const parent = paths.dirname(root);
  if (parent === root) return "drive_root";
  if (inside(home, root) === "") return "home_folder";
  if (inside(root, home) !== null) return "system_folder";
  const [here, above] = yield* Effect.all([fs.stat(root), fs.stat(parent)]).pipe(
    Effect.map((infos) => infos.map(({ dev }) => dev)),
    Effect.orElseSucceed(() => []),
  );
  // Another disk begins here, as at /Volumes/USB or /mnt/share.
  if (here !== above) return "drive_root";

  const inHome = inside(home, root);
  if (inHome !== null) {
    const names = inHome.split(paths.sep);
    const [first = "", second] = names.map((name) => name.toLowerCase());
    const userDirs =
      platform === "linux"
        ? yield* fs
            .readFileString(paths.join(home, ".config", "user-dirs.dirs"))
            .pipe(Effect.orElseSucceed(() => ""))
        : "";
    const named = [...userDirs.matchAll(XDG_FOLDER)].map((match) => match[1]!.replace(/\/+$/, ""));
    const isDrive = CLOUD_DRIVE.test(first);
    if (
      (names.length === 1 && (PERSONAL.includes(first) || isDrive)) ||
      (names.length === 2 && isDrive && PERSONAL.includes(second!)) ||
      named.includes(names.join("/")) ||
      CLOUD_DRIVE_ROOTS.some((drives) => {
        const drive = inside(paths.join(home, ...drives.split("/")), root);
        return drive !== null && !drive.includes(paths.sep);
      })
    )
      return "personal_folder";
  }

  const top = paths.parse(root).root;
  if (
    (SYSTEM_ROOTS[platform] ?? []).some(
      (system) => inside(paths.join(top, ...system.split("/")), root) !== null,
    )
  )
    return "system_folder";
  // The app's own data, but for the projects it makes there for the person.
  const project = inside(paths.join(app, "projects"), root);
  if (inside(root, app) !== null || (inside(app, root) !== null && !project))
    return "system_folder";
  return null;
});
