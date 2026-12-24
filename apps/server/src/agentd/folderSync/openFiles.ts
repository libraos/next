// oxlint-disable effecttsgo/node-builtin-import -- `FileSystem` can't open a file for one program alone, nor tell what kind of disk it is on.
import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

// Whether some program still has a file open. One that has can write to it at any time, whatever its
// name is by then, so nothing read from the file is its last content. Only the system knows.

export interface OpenFiles {
  /** Whether no program has the file open. False too when there is no telling. */
  readonly isClosed: (file: string) => Effect.Effect<boolean>;
  /**
   * Names the time since the computer was started, which no open file outlives. Only on macOS, where
   * `isClosed` can't tell; null when it isn't known.
   */
  readonly session: Effect.Effect<string | null>;
}

// A single-executable server resolves packages on disk only through `require`.
const requireForKoffi = NodeModule.createRequire(import.meta.url);
const loadLibc = () => (requireForKoffi("koffi") as typeof import("koffi")).load(null);

const F_SETSIG = 10;
const F_SETLEASE = 1024;
const F_WRLCK = 1;

/**
 * Disks on which Linux knows of every open file. On the others, such as a network drive or a folder
 * a virtual machine shares, it may not know of those on another computer.
 */
const LOCAL_DISKS = new Set(
  Object.values({
    ext: 0xef53,
    xfs: 0x58465342,
    btrfs: 0x9123683e,
    f2fs: 0xf2f52010,
    zfs: 0x2fc12fc1,
    bcachefs: 0xca451a4e,
    overlay: 0x794c7630,
    tmpfs: 0x01021994,
    exfat: 0x2011bab0,
    fat: 0x4d44,
    ntfs: 0x7366746e,
  }),
);

/** Linux grants a write lease only on a file that nobody else has open. */
const isClosedOnLinux = () => {
  const fcntl = loadLibc().func("int fcntl(int fd, int cmd, ...)");
  return async (file: string) => {
    if (!LOCAL_DISKS.has((await NodeFSP.statfs(file)).type)) return false;
    const handle = await NodeFSP.open(file, "r");
    try {
      return (
        // Who opens the file meanwhile makes the system send a signal. The usual one ends the server.
        fcntl(handle.fd, F_SETSIG, "int", NodeOS.constants.signals.SIGURG) === 0 &&
        fcntl(handle.fd, F_SETLEASE, "int", F_WRLCK) === 0
      );
    } finally {
      // The lease ends with it.
      await handle.close();
    }
  };
};

/** libuv's flag to share the file with nobody. Windows refuses that while another has it open. */
const UV_FS_O_EXLOCK = 0x10000000;
const isClosedOnWindows = () => async (file: string) => {
  const handle = await NodeFSP.open(file, NodeFSP.constants.O_RDONLY | UV_FS_O_EXLOCK);
  await handle.close();
  return true;
};

const readSessionOnMac = () => {
  const sysctl = loadLibc().func(
    "int sysctlbyname(const char *name, _Out_ uint8_t *value, _Inout_ size_t *size, void *next, size_t nextSize)",
  );
  const value = Buffer.alloc(64);
  const size = [value.length];
  if (sysctl("kern.bootsessionuuid", value, size, null, 0) !== 0) return null;
  return /^[\da-f-]{36}/i.exec(value.toString("latin1"))?.[0] ?? null;
};

const makeOpenFiles = (platform: NodeJS.Platform): OpenFiles => {
  let closedOn: ((file: string) => Promise<boolean>) | undefined;
  const load = () =>
    platform === "linux"
      ? isClosedOnLinux()
      : platform === "win32"
        ? isClosedOnWindows()
        : () => Promise.resolve(false);
  const isClosed = async (file: string) => {
    try {
      return await (closedOn ??= load())(file);
    } catch {
      // Open elsewhere, or a system without the call.
      return false;
    }
  };
  let session: string | null | undefined;
  const readSession = () => {
    if (platform !== "darwin") return null;
    try {
      return readSessionOnMac();
    } catch {
      return null;
    }
  };
  return {
    isClosed: (file) => Effect.promise(() => isClosed(file)),
    session: Effect.sync(() => (session ??= readSession())),
  };
};

export const OpenFiles = Context.Reference<OpenFiles>("t3/agentd/folderSync/OpenFiles", {
  defaultValue: () => makeOpenFiles(HostProcess.Platform.defaultValue()),
});
