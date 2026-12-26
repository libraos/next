import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import { createFolder, listDrives, parseLinuxDrives } from "./hostFolders.ts";

const missing = PlatformError.systemError({
  _tag: "NotFound",
  module: "FileSystem",
  method: "stat",
});

describe("listDrives", () => {
  it.effect("lists the Windows drives that answer", () =>
    listDrives().pipe(
      Effect.map(({ drives }) =>
        expect(drives).toEqual([
          { name: "C:", fullPath: "C:\\" },
          { name: "E:", fullPath: "E:\\" },
        ]),
      ),
      Effect.provide(
        FileSystem.layerNoop({
          stat: (path) =>
            path === "C:\\" || path === "E:\\"
              ? Effect.succeed({} as FileSystem.File.Info)
              : Effect.fail(missing),
        }),
      ),
      Effect.provideService(HostProcess.Platform, "win32"),
    ),
  );

  it.effect("lists macOS volumes, with the startup disk as the root", () =>
    listDrives().pipe(
      Effect.map(({ drives }) =>
        expect(drives).toEqual([
          { name: "Macintosh HD", fullPath: "/" },
          { name: "Backup", fullPath: "/Volumes/Backup" },
        ]),
      ),
      Effect.provide(
        FileSystem.layerNoop({
          readDirectory: () => Effect.succeed([".timemachine", "Macintosh HD", "Backup"]),
          readLink: (path) =>
            path === "/Volumes/Macintosh HD" ? Effect.succeed("/") : Effect.fail(missing),
        }),
      ),
      Effect.provideService(HostProcess.Platform, "darwin"),
    ),
  );

  it("keeps the Linux mounts a person adds, WSL drives included", () => {
    const mountInfo = [
      "22 1 8:1 / / rw - ext4 /dev/sda1 rw",
      "30 22 8:17 / /media/ana/My\\040Disk rw - exfat /dev/sdb1 rw",
      "31 22 0:50 / /mnt/c rw - 9p C:\\134 rw",
      "32 22 0:51 / /mnt/wslg rw - tmpfs none rw",
      "33 22 0:52 / /run/user/1000 rw - tmpfs tmpfs rw",
      "34 22 9:0 / /data rw - ext4 /dev/md0 rw",
      "35 22 8:2 / /boot rw - ext4 /dev/sda2 rw",
    ].join("\n");
    expect(parseLinuxDrives(mountInfo)).toEqual([
      { name: "data", fullPath: "/data" },
      { name: "My Disk", fullPath: "/media/ana/My Disk" },
      { name: "c", fullPath: "/mnt/c" },
    ]);
  });
});

it.layer(NodeServices.layer)("createFolder", (it) => {
  it.effect("makes a folder once, and only inside the given parent", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const parentPath = yield* fileSystem.makeTempDirectoryScoped({ prefix: "host-folders-" });
      const attempt = (name: string, parent = parentPath) =>
        createFolder({ parentPath: parent, name }).pipe(
          Effect.map((result) => result.fullPath),
          Effect.catchTags({
            FilesystemCreateFolderError: (error) => Effect.succeed(error.failure),
          }),
        );
      expect(yield* attempt("Clients")).toBe(path.join(parentPath, "Clients"));
      expect((yield* fileSystem.stat(path.join(parentPath, "Clients"))).type).toBe("Directory");
      expect(yield* attempt("Clients")).toBe("already_exists");
      expect(yield* attempt("../outside")).toBe("invalid_name");
      expect(yield* attempt("..")).toBe("invalid_name");
      expect(yield* attempt("x", path.join(parentPath, "gone"))).toBe("create_failed");
      expect(yield* attempt("x", "relative")).toBe("create_failed");
    }),
  );
});
