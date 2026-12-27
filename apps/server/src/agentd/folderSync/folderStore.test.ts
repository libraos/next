import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { AgentdFolderSyncId, FolderCopyChange } from "@t3tools/contracts/agentdFolderSync";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import { layerFaultyDisk, noFaults } from "./folderDiskFaults.testkit.ts";
import { batchesOf, decodeFrames, encodeFrames, MAX_FRAMES_BYTES } from "./folderFrames.ts";
import { folderRefusal } from "./folderPlace.ts";
import {
  boundSaves,
  makeFolderStore,
  MAX_SAVES,
  type StoredFolder,
  type StoredSave,
} from "./folderStore.ts";

const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const NOW = DateTime.makeUnsafe("2026-12-20T12:00:00Z");

const save = (saveId: string, more: Partial<StoredSave> & { readonly size?: number } = {}) => {
  const { size = 10, ...rest } = more;
  return {
    saveId,
    savedAt: DateTime.subtract(NOW, { days: 1 }),
    turns: [],
    files: [
      { path: "a", change: "changed", before: `old-${saveId}`, beforeSize: size, after: "new" },
    ],
    state: "saved",
    ...rest,
  } satisfies StoredSave;
};
const states = (saves: ReadonlyArray<StoredSave>) =>
  saves.map(({ saveId, state }) => `${saveId} ${state}`);

it("lets old versions go by size and age, but never those of the newest save", () => {
  const old = DateTime.subtract(NOW, { days: 31 });
  expect(states(boundSaves([save("1"), save("2"), save("3")], NOW, 20))).toEqual([
    "1 expired",
    "2 saved",
    "3 saved",
  ]);
  // Larger than the bound, and older than it.
  expect(states(boundSaves([save("1"), save("2", { size: 99, savedAt: old })], NOW, 20))).toEqual([
    "1 expired",
    "2 saved",
  ]);
  expect(states(boundSaves([save("1", { savedAt: old }), save("2")], NOW, 999))).toEqual([
    "1 expired",
    "2 saved",
  ]);
  // The same content is kept once.
  const same = { files: save("x").files };
  expect(states(boundSaves([save("1", same), save("2", same)], NOW, 10))).toEqual([
    "1 saved",
    "2 saved",
  ]);
  // One being written holds what it replaces, and an Undo's own go without a word.
  expect(
    states(
      boundSaves(
        [save("1"), save("2", { undoes: "1" }), save("3"), save("4", { state: "writing" })],
        NOW,
        20,
      ),
    ),
  ).toEqual(["1 expired", "3 saved", "4 writing"]);
  const many = Array.from({ length: MAX_SAVES + 5 }, (_, index) => save(String(index)));
  expect(boundSaves(many, NOW)).toHaveLength(MAX_SAVES);
  expect(boundSaves(many, NOW).at(-1)?.saveId).toBe(String(MAX_SAVES + 4));
});

const folder = (saves: ReadonlyArray<StoredSave>): StoredFolder => ({
  version: 1,
  folderId: AgentdFolderSyncId.make("folder"),
  account: "team:ada@example.com",
  projectId: ProjectId.make("project"),
  root: "/work/docs",
  rootId: "1",
  workspace: "work",
  environmentId: EnvironmentId.make("workspace"),
  copy: "copy",
  copyProjectId: null,
  whole: true,
  base: { "a/ü.txt": "hash" },
  baseFolders: ["a"],
  ended: [],
  running: false,
  owed: {},
  deletions: {},
  saves,
  waiting: { reason: "disk_full", files: ["a"], since: NOW },
  inStepAt: NOW,
});

it.layer(layerNode)("folderStore", (it) => {
  it.effect(
    "keeps the state and the old versions a save needs, and passes over what it can't read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const paths = yield* Path.Path;
        const top = yield* fs.makeTempDirectoryScoped({ prefix: "folder-store-" });
        const faults = noFaults();
        const layerConfig = ServerConfig.layerTest(process.cwd(), top);
        const { stateDir } = yield* ServerConfig.ServerConfig.pipe(Effect.provide(layerConfig));
        const store = yield* makeFolderStore.pipe(
          Effect.provide(Layer.merge(layerFaultyDisk(faults), layerConfig)),
        );
        expect(yield* store.load).toEqual([]);
        const kept = folder([save("1")]);
        const old = (hash: string) => ({ hash, bytes: new TextEncoder().encode(hash) });
        yield* store.save(kept);
        yield* store.keepOld("folder", old("old-1"));
        yield* store.keepOld("folder", old("old-1"));
        yield* store.keepOld("folder", old("old-0"));
        yield* store.dropUnneeded(kept);
        expect(yield* store.hasOld("folder", "old-1")).toBe(true);
        expect(yield* store.hasOld("folder", "old-0")).toBe(false);
        expect(yield* store.load).toEqual([kept]);

        faults.fail = (move) => (move === "write" ? "ENOSPC" : null);
        expect((yield* Effect.flip(store.keepOld("folder", old("old-2")))).reason).toBe(
          "disk_full",
        );
        expect((yield* Effect.flip(store.save(folder([])))).reason).toBe("disk_full");
        faults.fail = () => null;
        expect(
          yield* fs.readDirectory(paths.join(stateDir, "folder-sync", "folder", "old")),
        ).toEqual(["old-1"]);
        expect(yield* store.load).toEqual([kept]);

        const newer = paths.join(stateDir, "folder-sync", "newer");
        yield* fs.makeDirectory(newer);
        yield* fs.writeFileString(paths.join(newer, "state.json"), '{"version":2}');
        expect(yield* store.load).toEqual([kept]);
        expect(yield* fs.exists(paths.join(newer, "state.json"))).toBe(true);
        yield* store.forget("folder");
        expect(yield* store.load).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses the folders that hold everything else", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const paths = yield* Path.Path;
      const top = yield* fs.realPath(
        yield* fs.makeTempDirectoryScoped({ prefix: "folder-place-" }),
      );
      const home = paths.join(top, "home", "ada");
      const base = paths.join(home, ".app");
      const refusalOf = Effect.fnUntraced(function* (path: string, platform: NodeJS.Platform) {
        const at = paths.isAbsolute(path) ? path : paths.join(home, path);
        if (!paths.isAbsolute(path)) yield* fs.makeDirectory(at, { recursive: true });
        return yield* folderRefusal(at).pipe(
          Effect.provide(ServerConfig.layerTest(process.cwd(), base)),
          Effect.provideService(HostProcess.HomeDirectory, home),
          Effect.provideService(HostProcess.Platform, platform),
        );
      });
      yield* fs.makeDirectory(paths.join(home, ".config"), { recursive: true });
      yield* fs.writeFileString(
        paths.join(home, ".config", "user-dirs.dirs"),
        'XDG_DOCUMENTS_DIR="$HOME/Dokumente"\n',
      );
      for (const [path, platform, refusal] of [
        ["/", "linux", "drive_root"],
        ["", "linux", "home_folder"],
        [paths.dirname(home), "linux", "system_folder"],
        ["Documents", "linux", "personal_folder"],
        ["Desktop", "darwin", "personal_folder"],
        ["downloads", "win32", "personal_folder"],
        ["Dokumente", "linux", "personal_folder"],
        ["Dokumente/Client", "linux", null],
        ["Documents/Client", "linux", null],
        ["OneDrive - Example", "win32", "personal_folder"],
        ["OneDrive - Example/Documents", "win32", "personal_folder"],
        ["OneDrive - Example/Client", "win32", null],
        ["Library/CloudStorage/Drive-ada", "darwin", "personal_folder"],
        ["Library/CloudStorage/Drive-ada/Client", "darwin", null],
        ["/etc", "linux", "system_folder"],
        ["/usr/share", "linux", "system_folder"],
        [".app", "linux", "system_folder"],
        [".app/userdata", "linux", "system_folder"],
        [".app/projects", "linux", "system_folder"],
        [".app/projects/Mine", "linux", null],
        ["work/docs", "linux", null],
        ["etc", "linux", null],
      ] as const)
        expect([path, yield* refusalOf(path, platform)]).toEqual([path, refusal]);
    }).pipe(Effect.scoped),
  );
});

it("reads back the frames it wrote, and nothing from a body that was cut", () => {
  const change = (path: string, bytes: Uint8Array) => ({
    head: {
      kind: "write" as const,
      path,
      hash: "a".repeat(64),
      size: bytes.length,
      expected: null,
    },
    bytes,
  });
  const frames = [
    change("ü/a.txt", new Uint8Array([1, 2, 3])),
    change("empty", new Uint8Array(0)),
    { head: { kind: "folder" as const, path: "in" }, bytes: new Uint8Array(0) },
  ];
  const body = encodeFrames(frames);
  expect(decodeFrames(body, FolderCopyChange)).toEqual(frames);
  expect(decodeFrames(new Uint8Array(0), FolderCopyChange)).toEqual([]);
  const ends = new Set(
    frames.map((_, index) => encodeFrames(frames.slice(0, index)).length).concat(body.length),
  );
  for (let length = 0; length < body.length; length += 1)
    if (!ends.has(length))
      expect(decodeFrames(body.subarray(0, length), FolderCopyChange)).toBeNull();
  expect(
    decodeFrames(
      encodeFrames([{ head: { kind: "run" }, bytes: new Uint8Array(0) }]),
      FolderCopyChange,
    ),
  ).toBeNull();
});

it("cuts a sync into bodies that hold at least one file each", () => {
  const sizes = [1, MAX_FRAMES_BYTES, 1, 1, MAX_FRAMES_BYTES * 2];
  expect(batchesOf(sizes, (size) => size)).toEqual([
    [1],
    [MAX_FRAMES_BYTES],
    [1, 1],
    [MAX_FRAMES_BYTES * 2],
  ]);
  expect(batchesOf(Array.from({ length: 501 }, () => 0)).map(({ length }) => length)).toEqual([
    500, 1,
  ]);
});
