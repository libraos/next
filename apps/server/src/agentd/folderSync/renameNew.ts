import * as NodeModule from "node:module";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";

// Renames a file only while nothing has the new name, in one step. Node's own rename replaces what
// is there, and a hard link, which doesn't, is unknown to memory sticks and many network drives.

/** Answers why it was not renamed, as the code Node has for it. */
type Rename = (from: string, to: string) => Promise<string | null>;

// A single-executable server resolves packages on disk only through `require`.
const requireForKoffi = NodeModule.createRequire(import.meta.url);

const NOT_SUPPORTED = "ENOTSUP";
const RENAME_NOREPLACE = 1;
const RENAME_EXCL = 4;
const MOVEFILE_WRITE_THROUGH = 8;
const AT_FDCWD = -100;

const WINDOWS_CODES: Readonly<Record<number, string>> = {
  2: "ENOENT",
  3: "ENOENT",
  5: "EPERM",
  17: "EXDEV",
  32: "EBUSY",
  33: "EBUSY",
  80: "EEXIST",
  112: "ENOSPC",
  183: "EEXIST",
};

const loadRename = (platform: NodeJS.Platform): Rename => {
  const koffi = requireForKoffi("koffi") as typeof import("koffi");
  const calling =
    (
      call: { readonly async: (...args: Array<unknown>) => void },
      argsOf: (from: string, to: string) => ReadonlyArray<unknown>,
      codeAfter: (result: number) => string | null,
    ): Rename =>
    (from, to) =>
      new Promise((resolve, reject) =>
        call.async(...argsOf(from, to), (error: unknown, result: number) =>
          error === null ? resolve(codeAfter(result)) : reject(error),
        ),
      );
  if (platform === "win32") {
    const kernel32 = koffi.load("kernel32.dll");
    const lastError = kernel32.func("__stdcall", "GetLastError", "uint32", []);
    return calling(
      kernel32.func("__stdcall", "MoveFileExW", "int", ["str16", "str16", "uint32"]),
      (from, to) => [from, to, MOVEFILE_WRITE_THROUGH],
      (moved) => (moved === 0 ? (WINDOWS_CODES[lastError() as number] ?? "EIO") : null),
    );
  }
  const codeAfter = (result: number) => {
    if (result === 0) return null;
    const errno = koffi.errno();
    const code = Object.entries(koffi.os.errno).find(([, value]) => value === errno)?.[0] ?? "EIO";
    // How a disk that can't do it answers.
    return code === "EINVAL" || code === "ENOSYS" || code === "EOPNOTSUPP" ? NOT_SUPPORTED : code;
  };
  const libc = koffi.load(null);
  return platform === "darwin"
    ? calling(
        libc.func("renamex_np", "int", ["str", "str", "uint32"]),
        (from, to) => [from, to, RENAME_EXCL],
        codeAfter,
      )
    : calling(
        libc.func("renameat2", "int", ["int", "str", "int", "str", "uint32"]),
        (from, to) => [AT_FDCWD, from, AT_FDCWD, to, RENAME_NOREPLACE],
        codeAfter,
      );
};

const makeRenameNew = (platform: NodeJS.Platform) => {
  let loaded: Rename | undefined;
  const rename: Rename = async (from, to) => {
    try {
      return await (loaded ??= loadRename(platform))(from, to);
    } catch {
      // A system without the call, or without the library that makes it.
      return NOT_SUPPORTED;
    }
  };
  return (from: string, to: string): Effect.Effect<void, PlatformError.PlatformError> =>
    Effect.promise(() => rename(from, to)).pipe(
      Effect.flatMap((code) =>
        code === null
          ? Effect.void
          : Effect.fail(
              PlatformError.systemError({
                _tag: code === "EEXIST" ? "AlreadyExists" : "Unknown",
                module: "FileSystem",
                method: "renameNew",
                pathOrDescriptor: to,
                cause: Object.assign(new Error(code), { code }),
              }),
            ),
      ),
    );
};

/** Fails with `AlreadyExists` when something has the new name, and changes nothing then. */
export const RenameNew = Context.Reference("t3/agentd/folderSync/RenameNew", {
  defaultValue: () => makeRenameNew(HostProcess.Platform.defaultValue()),
});
