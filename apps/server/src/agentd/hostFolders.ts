import {
  type FilesystemCreateFolderFailure,
  FilesystemCreateFolderError,
  type FilesystemCreateFolderInput,
  type FilesystemListDrivesResult,
} from "@t3tools/contracts/filesystem";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import { parseLinuxMounts, unescapeMountField } from "../resourceTelemetry/HostResources.ts";

type Drive = FilesystemListDrivesResult["drives"][number];

// A disconnected network drive can hold its probe, and a libuv worker, for many seconds.
const DRIVE_PROBE_TIMEOUT = "1 second";
const DRIVE_PROBE_CONCURRENCY = 2;
const WINDOWS_DRIVE_LETTERS = Array.from("CDEFGHIJKLMNOPQRSTUVWXYZ");

// Network shares and read-only media are left out of the storage mounts but are places to choose.
const USER_MOUNT_PATTERN = /^\/(?:media|run\/media|mnt)\//;
const WSL_INTERNAL_MOUNT_PATTERN = /^\/mnt\/wslg?(?:\/|$)/;

/** Mounted disks besides the root; WSL puts the Windows drives under `/mnt`. */
export function parseLinuxDrives(mountInfo: string): ReadonlyArray<Drive> {
  const userMounts = mountInfo.split("\n").flatMap((line) => {
    const mount = unescapeMountField(line.split(" ")[4] ?? "");
    return USER_MOUNT_PATTERN.test(mount) ? [mount] : [];
  });
  const storageMounts = parseLinuxMounts(mountInfo, []).map(({ mount }) => mount);
  return [...new Set([...storageMounts, ...userMounts])]
    .filter((mount) => mount !== "/" && !WSL_INTERNAL_MOUNT_PATTERN.test(mount))
    .toSorted()
    .map((mount) => ({ name: mount.slice(mount.lastIndexOf("/") + 1), fullPath: mount }));
}

/** The host's disks, for a folder list that would otherwise end at one disk's root. */
export const listDrives = Effect.fn("hostFolders.listDrives")(function* () {
  const platform = yield* HostProcess.Platform;
  const fileSystem = yield* FileSystem.FileSystem;
  if (platform === "win32") {
    const drives = yield* Effect.forEach(
      WINDOWS_DRIVE_LETTERS,
      (letter) =>
        fileSystem.stat(`${letter}:\\`).pipe(
          Effect.as<Drive | null>({ name: `${letter}:`, fullPath: `${letter}:\\` }),
          Effect.timeoutOption(DRIVE_PROBE_TIMEOUT),
          Effect.map(Option.getOrNull),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: DRIVE_PROBE_CONCURRENCY },
    );
    return { drives: drives.filter((drive) => drive !== null) };
  }
  if (platform === "darwin") {
    const names = yield* fileSystem
      .readDirectory("/Volumes")
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const drives = yield* Effect.forEach(
      names.filter((name) => !name.startsWith(".")),
      (name) =>
        // The startup disk appears here as a link to `/`.
        fileSystem.readLink(`/Volumes/${name}`).pipe(
          Effect.map((target) => target === "/"),
          Effect.timeoutOption(DRIVE_PROBE_TIMEOUT),
          Effect.map(Option.getOrElse(() => false)),
          Effect.orElseSucceed(() => false),
          Effect.map((isStartupDisk) => ({
            name,
            fullPath: isStartupDisk ? "/" : `/Volumes/${name}`,
          })),
        ),
      { concurrency: DRIVE_PROBE_CONCURRENCY },
    );
    return { drives };
  }
  if (platform !== "linux") return { drives: [] };
  const mountInfo = yield* fileSystem
    .readFileString("/proc/self/mountinfo")
    .pipe(Effect.orElseSucceed(() => ""));
  return { drives: parseLinuxDrives(mountInfo) };
});

/** Makes one folder inside an existing one; the name can never reach another place. */
export const createFolder = Effect.fn("hostFolders.createFolder")(function* (
  input: FilesystemCreateFolderInput,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const fail = (failure: FilesystemCreateFolderFailure, cause?: unknown) =>
    new FilesystemCreateFolderError({
      parentPath: input.parentPath,
      folderName: input.name,
      failure,
      ...(cause ? { cause } : {}),
    });
  const { name, parentPath } = input;
  if (
    name === "." ||
    name === ".." ||
    /[/\\\0]/.test(name) ||
    (platform === "win32" && (/[<>:"|?*]/.test(name) || name.endsWith(".")))
  ) {
    return yield* fail("invalid_name");
  }
  if (!path.isAbsolute(parentPath)) return yield* fail("create_failed");
  const fullPath = path.join(parentPath, name);
  yield* fileSystem.makeDirectory(fullPath).pipe(
    Effect.mapError((cause) => {
      switch (cause.reason._tag) {
        case "AlreadyExists":
          return fail("already_exists", cause);
        case "PermissionDenied":
          return fail("not_permitted", cause);
        default:
          return fail("create_failed", cause);
      }
    }),
  );
  return { fullPath };
});
