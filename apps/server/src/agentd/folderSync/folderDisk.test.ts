import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../../config.ts";
import { makeFolderDisk } from "./folderDisk.ts";
import { KEPT_IN_FOLDER, PARTIAL_PREFIX } from "./folderNames.ts";
import {
  diskError,
  layerFaultyDisk,
  layerIgnoringCase,
  noFaults,
} from "./folderDiskFaults.testkit.ts";
import { OpenFiles } from "./openFiles.ts";
import { RenameNew } from "./renameNew.ts";

const layerNode = ServerConfig.layerTest(process.cwd(), { prefix: "folder-disk-app-" }).pipe(
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const text = (content: string) => new TextEncoder().encode(content);
/** macOS tells no app whether a file is open elsewhere, so there an old file stays until a restart. */
const tellsUse = HostProcess.Platform.defaultValue() !== "darwin";

/** A folder with a neighbour outside it, on a disk a test can break. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const outside = yield* fs.makeTempDirectoryScoped({ prefix: "folder-disk-" });
  const root = paths.join(outside, "folder");
  yield* fs.makeDirectory(root);
  yield* fs.writeFileString(paths.join(outside, "secret.txt"), "outside");
  const faults = noFaults();
  const disk = yield* makeFolderDisk.pipe(Effect.provide(layerFaultyDisk(faults)));
  const at = (path: string) => paths.join(root, path);
  // It is the app's, so all tests share it.
  yield* fs.remove(disk.keptPlace, { recursive: true, force: true });
  /** What the replaced files hold that are kept, in the app's data or in the folder. */
  const kept = Effect.gen(function* () {
    const found: Array<string> = [];
    for (const place of [disk.keptPlace, at(KEPT_IN_FOLDER)])
      for (const name of yield* fs
        .readDirectory(place)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])))
        if (!name.endsWith(".json")) found.push(yield* fs.readFileString(paths.join(place, name)));
    return found.sort();
  });
  const put = Effect.fnUntraced(function* (path: string, content: string) {
    yield* fs.makeDirectory(paths.dirname(at(path)), { recursive: true });
    yield* fs.writeFileString(at(path), content);
  });
  const change = Effect.fnUntraced(function* (
    path: string,
    content: string,
    expected: string | null,
  ) {
    return {
      path,
      bytes: text(content),
      hash: yield* disk.hashOf(text(content)),
      expected: expected === null ? null : yield* disk.hashOf(text(expected)),
    };
  });
  return {
    fs,
    paths,
    outside,
    root,
    faults,
    disk,
    at,
    kept,
    put,
    write: (path: string, content: string, expected: string | null) =>
      change(path, content, expected).pipe(
        Effect.flatMap((file) => disk.write(root, file)),
        Effect.as("done"),
        Effect.catch(({ reason }) => Effect.succeed(reason)),
      ),
    /** `meanwhile`: what another program does once the old version was looked at. */
    replace: (
      path: string,
      content: string,
      expected: string | null,
      kept: Array<string>,
      meanwhile: Effect.Effect<void, PlatformError.PlatformError> = Effect.void,
    ) =>
      change(path, content, expected).pipe(
        Effect.flatMap((file) =>
          disk.write(root, file, {
            keep: ({ bytes }) =>
              Effect.sync(() => void kept.push(new TextDecoder().decode(bytes))).pipe(
                Effect.andThen(meanwhile),
                Effect.orDie,
              ),
          }),
        ),
        Effect.as("done"),
        Effect.catch(({ reason }) => Effect.succeed(reason)),
      ),
    remove: (path: string, expected: string) =>
      disk.hashOf(text(expected)).pipe(
        Effect.flatMap((hash) => disk.remove(root, path, hash)),
        Effect.as("done"),
        Effect.catch(({ reason }) => Effect.succeed(reason)),
      ),
    contentOf: (path: string) => fs.readFileString(at(path)).pipe(Effect.orElseSucceed(() => null)),
    /** Without the place for old files, which no listing of the folder shows. */
    namesIn: (path = "") =>
      fs
        .readDirectory(at(path))
        .pipe(Effect.map((names) => names.filter((name) => name !== KEPT_IN_FOLDER).sort())),
  };
});

it.layer(layerNode)("folderDisk", (it) => {
  it.effect("writes, replaces and deletes only what the caller saw", () =>
    Effect.gen(function* () {
      const { write, remove, replace, contentOf, namesIn, put } = yield* setup;
      expect(yield* write("a/b/new.txt", "one", null)).toBe("done");
      // The same again, as after a lost answer, is no change.
      expect(yield* write("a/b/new.txt", "one", null)).toBe("done");
      expect(yield* write("a/b/new.txt", "two", null)).toBe("changed");
      expect(yield* write("a/b/new.txt", "two", "other")).toBe("changed");
      expect(yield* write("gone.txt", "two", "one")).toBe("changed");
      const kept: Array<string> = [];
      expect(yield* replace("a/b/new.txt", "two", "one", kept)).toBe("done");
      expect(kept).toEqual(["one"]);
      expect(yield* contentOf("a/b/new.txt")).toBe("two");
      expect(yield* remove("a/b/new.txt", "one")).toBe("changed");
      yield* put("a/keep.txt", "keep");
      expect(yield* remove("a/b/new.txt", "two")).toBe("done");
      expect(yield* remove("a/b/new.txt", "two")).toBe("done");
      // The folder it leaves empty goes, one with something in it stays.
      expect(yield* namesIn("a")).toEqual(["keep.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses every place outside the folder and every link, also one made meanwhile", () =>
    Effect.gen(function* () {
      const { fs, at, outside, paths, write, remove, disk, root, faults, contentOf } = yield* setup;
      const secret = paths.join(outside, "secret.txt");
      yield* fs.symlink(outside, at("way-out"));
      yield* fs.symlink(secret, at("link.txt"));
      const hash = yield* disk.hashOf(text("outside"));
      for (const path of [
        "../secret.txt",
        "a/../../secret.txt",
        secret,
        "way-out/secret.txt",
        "link.txt",
        "NUL",
        "a\\..\\..\\secret.txt",
      ]) {
        expect([path, yield* write(path, "x", "outside")]).toEqual([path, "refused"]);
        expect([path, yield* write(path, "x", null)]).toEqual([path, "refused"]);
        expect([path, yield* remove(path, "outside")]).toEqual([path, "refused"]);
        expect((yield* Effect.flip(disk.read(root, path, hash))).reason).toBe("refused");
        expect((yield* Effect.flip(disk.makeFolder(root, path))).reason).toBe("refused");
      }
      // The folder above the file becomes a link after it was checked.
      yield* fs.makeDirectory(at("sub"));
      yield* fs.writeFileString(at("sub/secret.txt"), "old");
      let swapped = false;
      faults.before = (move, path) =>
        move !== "read" || swapped || !path.endsWith("secret.txt")
          ? Effect.void
          : Effect.gen(function* () {
              swapped = true;
              yield* fs.rename(at("sub"), at("was-sub"));
              yield* fs.symlink(outside, at("sub"));
            }).pipe(Effect.orDie);
      expect(yield* write("sub/secret.txt", "x", "old")).not.toBe("done");
      expect(yield* fs.readFileString(secret)).toBe("outside");
      expect(yield* contentOf("was-sub/secret.txt")).toBe("old");
    }).pipe(Effect.scoped),
  );

  it.effect("never leaves half a file, nor replaces one that changed on the way", () =>
    Effect.gen(function* () {
      const { fs, at, put, write, replace, remove, contentOf, namesIn, faults } = yield* setup;
      yield* put("plan.txt", "old");
      faults.fail = (move) => (move === "write" ? "ENOSPC" : null);
      expect(yield* write("plan.txt", "new version", "old")).toBe("disk_full");
      expect(yield* write("other.txt", "new version", null)).toBe("disk_full");
      faults.fail = (move) => (move === "rename" ? "ENOSPC" : null);
      expect(yield* write("plan.txt", "new version", "old")).toBe("disk_full");
      // Without room to hold it, a file isn't deleted: it could be edited until the last moment.
      yield* put("large.bin", "large");
      faults.fail = (move) => (move === "makeDirectory" ? "ENOSPC" : null);
      expect(yield* remove("large.bin", "large")).toBe("disk_full");
      expect(yield* contentOf("large.bin")).toBe("large");
      faults.fail = () => null;
      expect(yield* remove("large.bin", "large")).toBe("done");
      expect(yield* contentOf("plan.txt")).toBe("old");
      expect(yield* namesIn()).toEqual(["plan.txt"]);

      // The person saves it between the look and the write.
      const kept: Array<string> = [];
      let reads = 0;
      faults.before = (move) =>
        move === "read" && ++reads === 1
          ? fs.writeFileString(at("plan.txt"), "edited here").pipe(Effect.orDie)
          : Effect.void;
      expect(yield* replace("plan.txt", "new version", "old", kept)).toBe("changed");
      expect(yield* contentOf("plan.txt")).toBe("edited here");
      faults.before = () => Effect.void;
      const edit = fs.writeFileString(at("plan.txt"), "edited again");
      expect(yield* replace("plan.txt", "new version", "edited here", kept, edit)).toBe("changed");
      expect(yield* contentOf("plan.txt")).toBe("edited again");
      const swap = fs
        .rename(at("plan.txt"), at("was.txt"))
        .pipe(Effect.andThen(fs.symlink(at("was.txt"), at("plan.txt"))));
      expect(yield* replace("plan.txt", "new version", "edited again", kept, swap)).toBe("refused");
      expect(yield* contentOf("was.txt")).toBe("edited again");
      yield* fs.remove(at("plan.txt"));
      yield* fs.rename(at("was.txt"), at("plan.txt"));
      // A new file appears in its place at the last moment.
      faults.before = (move) =>
        move === "link"
          ? fs.writeFileString(at("other.txt"), "made here").pipe(Effect.orDie)
          : Effect.void;
      expect(yield* write("other.txt", "new version", null)).toBe("changed");
      expect(yield* contentOf("other.txt")).toBe("made here");
      expect(yield* namesIn()).toEqual(["other.txt", "plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { op: "replace", platform: "linux" },
    { op: "replace", platform: "win32" },
    { op: "delete", platform: "linux" },
    { op: "delete", platform: "win32" },
  ] as const)(
    "gives back an edit saved at the last moment of a $op on $platform",
    ({ op, platform }) =>
      Effect.gen(function* () {
        const { fs, at, put, root, faults, contentOf, namesIn } = yield* setup;
        const disk = yield* makeFolderDisk.pipe(
          Effect.provide(layerFaultyDisk(faults)),
          Effect.provideService(HostProcess.Platform, platform),
        );
        const target = at("Plan.xlsx");
        const [old, cloud] = [text("old"), text("cloud")];
        const [expected, hash] = [yield* disk.hashOf(old), yield* disk.hashOf(cloud)];
        const change =
          op === "replace"
            ? disk.write(root, { path: "Plan.xlsx", bytes: cloud, hash, expected })
            : disk.remove(root, "Plan.xlsx", expected);
        const inPlace = fs.writeFileString(target, "latest edit");
        const swapped = put(".new", "latest edit").pipe(
          Effect.andThen(fs.rename(at(".new"), target)),
        );
        for (const save of [inPlace, swapped]) {
          yield* put("Plan.xlsx", "old");
          let calls = 0;
          const isLast = (move: string, path: string) =>
            (move === "rename" || move === "remove") && path === target;
          faults.before = (move, path) =>
            isLast(move, path) && calls === 0 ? save.pipe(Effect.orDie) : Effect.void;
          // On Windows the program that saves has it open at first.
          faults.fail = (move, path) =>
            isLast(move, path) && ++calls === 1 && platform === "win32" ? "EBUSY" : null;
          // Live, as a lock on Windows is waited out.
          const { reason } = yield* TestClock.withLive(Effect.flip(change));
          expect(reason).toBe("changed");
          expect(calls).toBeGreaterThan(platform === "win32" ? 1 : 0);
          expect(yield* contentOf("Plan.xlsx")).toBe("latest edit");
          expect(yield* namesIn()).toEqual(["Plan.xlsx"]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect("keeps an edit made while the file is out of its place", () =>
    Effect.gen(function* () {
      const { fs, at, put, replace, contentOf, namesIn, faults } = yield* setup;
      yield* put("Plan.txt", "old");
      const kept: Array<string> = [];
      // Saved anew where the old one was: that is the file now.
      faults.before = (move, path) =>
        move === "link" && path === at("Plan.txt")
          ? fs.writeFileString(path, "saved").pipe(Effect.orDie)
          : Effect.void;
      expect(yield* replace("Plan.txt", "cloud", "old", kept)).toBe("changed");
      expect(yield* contentOf("Plan.txt")).toBe("saved");
      expect(yield* namesIn()).toEqual(["Plan.txt"]);
      // Written by a program that had the old one open: it goes beside.
      const open = yield* fs.open(at("Plan.txt"), { flag: "r+" });
      let typed = false;
      faults.before = (move, path) =>
        move === "link" && path === at("Plan.txt") && !typed
          ? Effect.suspend(() => ((typed = true), open.writeAll(text("typed")))).pipe(Effect.orDie)
          : Effect.void;
      expect(yield* replace("Plan.txt", "cloud", "saved", kept)).toBe("done");
      expect(yield* contentOf("Plan.txt")).toBe("cloud");
      expect(yield* contentOf("Plan (recovered).txt")).toBe("typed");
      expect(yield* namesIn()).toEqual(["Plan (recovered).txt", "Plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { op: "replace", locked: true },
    { op: "replace", locked: false },
    { op: "delete", locked: true },
    { op: "delete", locked: false },
  ] as const)(
    "keeps an edit made while the old file is moved away, on a $op with a lock: $locked",
    ({ op, locked }) =>
      Effect.gen(function* () {
        const { fs, at, put, root, faults, contentOf, namesIn } = yield* setup;
        const disk = yield* makeFolderDisk.pipe(
          Effect.provide(layerFaultyDisk(faults)),
          Effect.provideService(HostProcess.Platform, locked ? "win32" : "linux"),
        );
        yield* put("Plan.xlsx", "old");
        const [old, cloud] = [text("old"), text("cloud")];
        const [expected, hash] = [yield* disk.hashOf(old), yield* disk.hashOf(cloud)];
        // As long as the old one, so that only its content tells.
        const open = yield* fs.open(at("Plan.xlsx"), { flag: "r+" });
        // It is moved there first, and from there once it isn't needed.
        let tries = 0;
        faults.before = (move, path) =>
          move === "rename" && path.includes(PARTIAL_PREFIX) && path.endsWith("/Plan.xlsx")
            ? fs.exists(path).pipe(
                Effect.flatMap((there) =>
                  there && ++tries === 1 ? open.writeAll(text("new")) : Effect.void,
                ),
                Effect.orDie,
              )
            : Effect.void;
        faults.fail = (move) => (move === "rename" && locked && tries === 1 ? "EBUSY" : null);
        const change =
          op === "replace"
            ? disk.write(root, { path: "Plan.xlsx", bytes: cloud, hash, expected })
            : disk.remove(root, "Plan.xlsx", expected);
        const result = yield* TestClock.withLive(
          change.pipe(
            Effect.as("done"),
            Effect.catch(({ reason }) => Effect.succeed(reason)),
          ),
        );
        if (op === "replace") {
          expect(result).toBe("done");
          expect(yield* contentOf("Plan.xlsx")).toBe("cloud");
          expect(yield* contentOf("Plan (recovered).xlsx")).toBe("new");
          expect(yield* namesIn()).toEqual(["Plan (recovered).xlsx", "Plan.xlsx"]);
        } else {
          expect(result).toBe("changed");
          expect(yield* contentOf("Plan.xlsx")).toBe("new");
          expect(yield* namesIn()).toEqual(["Plan.xlsx"]);
        }
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { op: "replace", disk: "the app's disk" },
    { op: "delete", disk: "the app's disk" },
    { op: "replace", disk: "another disk" },
    { op: "delete", disk: "another disk" },
  ] as const)("brings back what is saved to the old file after a $op, on $disk", (given) =>
    Effect.gen(function* () {
      const { fs, at, put, write, remove, disk, root, faults, kept, contentOf, namesIn } =
        yield* setup;
      const { op } = given;
      const look = disk.scan(root, { maxFiles: 9, clearPartials: true });
      faults.fail = (move, path) =>
        given.disk === "another disk" && move === "rename" && path.startsWith(disk.keptPlace)
          ? "EXDEV"
          : null;
      yield* put("sub/Plan.txt", "old");
      const open = yield* fs.open(at("sub/Plan.txt"), { flag: "r+" });
      expect(
        yield* op === "replace"
          ? write("sub/Plan.txt", "cloud", "old")
          : remove("sub/Plan.txt", "old"),
      ).toBe("done");
      // Out of sight, and not the folder's any more.
      yield* look;
      expect(yield* contentOf("sub/Plan.txt")).toBe(op === "replace" ? "cloud" : null);
      expect(yield* namesIn()).toEqual(op === "replace" ? ["sub"] : []);
      expect(yield* kept).toEqual(["old"]);

      yield* open.writeAll(text("saved later"));
      const scan = yield* look;
      const place = op === "replace" ? "sub/Plan (recovered).txt" : "sub/Plan.txt";
      expect(yield* contentOf(place)).toBe("saved later");
      expect(typeof scan === "string" ? scan : [...scan.files.keys()]).toContain(place);
      expect(yield* kept).toEqual([]);
      // It is the same file still, so the next save is in it as well.
      yield* open.writeAll(text(", and again"));
      expect(yield* contentOf(place)).toBe("saved later, and again");
      expect(yield* fs.exists(at(KEPT_IN_FOLDER))).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!tellsUse)("lets an old file go after a day, once no program has it open", () =>
    Effect.gen(function* () {
      const { fs, at, put, write, disk, root, kept, contentOf, namesIn } = yield* setup;
      const look = disk.scan(root, { maxFiles: 9, clearPartials: true });
      yield* put("Plan.txt", "old");
      const program = yield* Scope.make();
      yield* fs.open(at("Plan.txt"), { flag: "r+" }).pipe(Scope.provide(program));
      expect(yield* write("Plan.txt", "cloud", "old")).toBe("done");
      expect(yield* write("Plan.txt", "cloud 2", "cloud")).toBe("done");
      yield* TestClock.adjust("23 hours");
      yield* look;
      expect(yield* kept).toEqual(["cloud", "old"]);
      yield* TestClock.adjust("2 hours");
      yield* look;
      expect(yield* kept).toEqual(["old"]);
      yield* Scope.close(program, Exit.void);
      yield* look;
      expect(yield* kept).toEqual([]);
      expect(yield* fs.readDirectory(disk.keptPlace)).toEqual([]);
      expect(yield* contentOf("Plan.txt")).toBe("cloud 2");
      expect(yield* namesIn()).toEqual(["Plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!tellsUse)(
    "never lets an old file go that a program can still save to, whatever fails",
    () =>
      Effect.gen(function* () {
        const { fs, at, put, write, remove, disk, root, faults, contentOf } = yield* setup;
        const lost = new Set<string>();
        let saves = 0;
        const cases = ["age", "size"].flatMap((limit) =>
          ["replace", "delete"].flatMap((op) =>
            ["closes it", "keeps it open"].flatMap((once) =>
              [null, "ENOSPC"].map((code) => ({ limit, op, once, code })),
            ),
          ),
        );
        for (const { limit, op, once, code } of cases)
          // One save before each of the disk's calls, and at last one after all of them.
          for (let call = 1, reached = true; reached; call += 1) {
            // What a failure leaves there would make each round longer than the one before.
            yield* fs.remove(disk.keptPlace, { recursive: true, force: true });
            const stem = `${limit}, ${op}, ${once}, ${code}, ${call}`;
            const path = `${stem}.txt`;
            yield* put(path, "old");
            const program = yield* Scope.make();
            const editor = yield* fs.open(at(path), { flag: "r+" }).pipe(Scope.provide(program));
            yield* op === "replace" ? write(path, "cloud", "old") : remove(path, "old");
            if (limit === "age") yield* TestClock.adjust("25 hours");
            else {
              // A newer one that a program made very large.
              const large = `${stem}, large.dat`;
              yield* TestClock.adjust("1 minute");
              yield* put(large, "old");
              yield* Effect.scoped(
                Effect.gen(function* () {
                  const grown = yield* fs.open(at(large), { flag: "r+" });
                  yield* remove(large, "old");
                  yield* grown.truncate(501 * 1024 * 1024);
                }),
              );
            }
            const save = editor
              .writeAll(text("new"))
              .pipe(
                Effect.andThen(editor.sync),
                Effect.andThen(
                  once === "closes it" ? Scope.close(program, Exit.void) : Effect.void,
                ),
                Effect.orDie,
              );
            let calls = 0;
            faults.before = () => (++calls === call ? save : Effect.void);
            faults.fail = () => (calls >= call ? code : null);
            yield* disk.takeLateSaves(root);
            faults.before = () => Effect.void;
            faults.fail = () => null;
            reached = calls >= call;
            if (!reached) yield* save;
            saves += 1;
            // Also after a restart.
            yield* (yield* makeFolderDisk).takeLateSaves(null);
            yield* Scope.close(program, Exit.void);
            const back = op === "replace" ? `${stem} (recovered).txt` : path;
            if ((yield* contentOf(back)) !== "new") lost.add(stem);
          }
        expect([...lost]).toEqual([]);
        expect(saves).toBeGreaterThan(32);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps an old file until a restart where the system can't tell who has it open", () =>
    Effect.gen(function* () {
      const { put, root, kept, faults } = yield* setup;
      let session: string | null = "first";
      const disk = yield* makeFolderDisk.pipe(
        Effect.provide(layerFaultyDisk(faults)),
        Effect.provideService(OpenFiles, {
          isClosed: () => Effect.succeed(false),
          session: Effect.sync(() => session),
        }),
      );
      yield* put("Plan.txt", "old");
      yield* disk.remove(root, "Plan.txt", yield* disk.hashOf(text("old")));
      yield* TestClock.adjust("60 days");
      for (const now of ["first", null]) {
        session = now;
        yield* disk.takeLateSaves(root);
        expect(yield* kept).toEqual(["old"]);
      }
      session = "second";
      yield* disk.takeLateSaves(root);
      expect(yield* kept).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("gives a file back that a crash left out of its place", () =>
    Effect.gen(function* () {
      const { fs, at, put, write, contentOf, namesIn, faults, disk, root } = yield* setup;
      yield* put("sub/Plan.txt", "old");
      const crashed = yield* Deferred.make<void>();
      faults.before = (move, path) =>
        move === "link" && path === at("sub/Plan.txt")
          ? Deferred.succeed(crashed, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void;
      const writing = yield* Effect.forkScoped(write("sub/Plan.txt", "cloud", "old"));
      yield* Deferred.await(crashed);
      faults.before = () => Effect.void;
      faults.fail = () => "EIO";
      yield* Fiber.interrupt(writing);
      expect(yield* contentOf("sub/Plan.txt")).toBe(null);
      // As long as it can't be given back, it is held and never taken for deleted.
      const look = disk.scan(root, { maxFiles: 9, clearPartials: true });
      faults.fail = (move) => (move === "link" || move === "rename" ? "EACCES" : null);
      expect(yield* look).toMatchObject({
        stays: [{ path: "sub/Plan.txt", reason: "unreadable" }],
        unread: new Map([["sub/Plan.txt", "denied"]]),
      });
      faults.fail = () => null;
      const scan = yield* look;
      expect(typeof scan === "string" ? scan : [...scan.files.keys()]).toEqual(["sub/Plan.txt"]);
      expect(yield* contentOf("sub/Plan.txt")).toBe("old");
      expect(yield* namesIn("sub")).toEqual(["Plan.txt"]);

      // The crash was after the new one took its place: the old one goes, an edit doesn't.
      const holder = `${PARTIAL_PREFIX}00000000-0000-4000-8000-000000000000-${yield* disk.hashOf(text("old"))}`;
      yield* put(`${holder}/a.txt`, "old");
      yield* put(`${holder}/b.txt`, "edit");
      yield* put("a.txt", "cloud");
      yield* put("b.txt", "cloud");
      const open = yield* fs.open(at(`${holder}/a.txt`), { flag: "r+" });
      yield* look;
      expect(yield* namesIn()).toEqual(["a.txt", "b (recovered).txt", "b.txt", "sub"]);
      expect(yield* contentOf("a.txt")).toBe("cloud");
      expect(yield* contentOf("b (recovered).txt")).toBe("edit");
      expect(yield* fs.exists(at(holder))).toBe(false);
      yield* open.writeAll(text("late"));
      yield* look;
      expect(yield* contentOf("a (recovered).txt")).toBe("late");
    }).pipe(Effect.scoped),
  );

  it.effect("makes a new file where the disk has no hard links", () =>
    Effect.gen(function* () {
      const { write, contentOf, namesIn, faults } = yield* setup;
      faults.fail = (move) => (move === "link" ? "EPERM" : null);
      expect(yield* write("new.txt", "one", null)).toBe("done");
      expect(yield* write("new.txt", "two", "one")).toBe("done");
      expect(yield* contentOf("new.txt")).toBe("two");
      expect(yield* namesIn()).toEqual(["new.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect("never replaces a save made at the last moment on a disk without hard links", () =>
    Effect.gen(function* () {
      const { fs, at, put, write, contentOf, namesIn, faults } = yield* setup;
      const target = at("Plan.txt");
      faults.fail = (move) => (move === "link" ? "EPERM" : null);
      // Saved right before something is moved to where no file is.
      faults.before = (move, path) =>
        move === "rename" && path === target
          ? fs.exists(target).pipe(
              Effect.flatMap((there) =>
                there ? Effect.void : fs.writeFileString(target, "last save"),
              ),
              Effect.orDie,
            )
          : Effect.void;
      expect(yield* write("Plan.txt", "cloud", null)).toBe("changed");
      expect(yield* contentOf("Plan.txt")).toBe("last save");
      yield* put("Plan.txt", "old");
      expect(yield* write("Plan.txt", "cloud", "old")).toBe("changed");
      expect(yield* contentOf("Plan.txt")).toBe("last save");
      expect(yield* namesIn()).toEqual(["Plan.txt"]);
      // Also when it is an earlier edit that goes back to its place.
      yield* put("Plan.txt", "old");
      const { before } = faults;
      let edited = false;
      faults.before = (move, path) =>
        move === "rename" && path === target && !edited
          ? Effect.suspend(() => ((edited = true), put("Plan.txt", "first save"))).pipe(
              Effect.orDie,
            )
          : before(move, path);
      expect(yield* write("Plan.txt", "cloud", "old")).toBe("changed");
      expect(yield* contentOf("Plan.txt")).toBe("last save");
      expect(yield* contentOf("Plan (recovered).txt")).toBe("first save");
      expect(yield* namesIn()).toEqual(["Plan (recovered).txt", "Plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves every file in its place on a disk where a move could replace another", () =>
    Effect.gen(function* () {
      const { put, root, contentOf, namesIn, faults } = yield* setup;
      faults.fail = (move) => (move === "link" ? "EPERM" : null);
      const disk = yield* makeFolderDisk.pipe(
        Effect.provide(layerFaultyDisk(faults)),
        Effect.provideService(RenameNew, () => Effect.fail(diskError("ENOTSUP", "rename", root))),
      );
      yield* put("Plan.txt", "old");
      const [bytes, expected] = [text("cloud"), yield* disk.hashOf(text("old"))];
      const file = { path: "Plan.txt", bytes, hash: yield* disk.hashOf(bytes), expected };
      const made = { ...file, path: "New.txt", expected: null };
      expect((yield* Effect.flip(disk.write(root, file))).reason).toBe("denied");
      expect((yield* Effect.flip(disk.write(root, made))).reason).toBe("denied");
      expect((yield* Effect.flip(disk.remove(root, "Plan.txt", expected))).reason).toBe("denied");
      expect(yield* contentOf("Plan.txt")).toBe("old");
      expect(yield* namesIn()).toEqual(["Plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect("says a document is open, by its lock or by the mark beside it", () =>
    Effect.gen(function* () {
      const { fs, at, put, replace, remove, contentOf, faults } = yield* setup;
      yield* put("Quarterly.docx", "old");
      const kept: Array<string> = [];
      faults.fail = (move) => (move === "rename" || move === "remove" ? "EBUSY" : null);
      expect(yield* replace("Quarterly.docx", "new", "old", kept)).toBe("open");
      expect(yield* remove("Quarterly.docx", "old")).toBe("open");
      faults.fail = () => null;
      yield* put("~$arterly.docx", "who has it open");
      expect(yield* replace("Quarterly.docx", "new", "old", kept)).toBe("open");
      expect(yield* contentOf("Quarterly.docx")).toBe("old");
      yield* fs.remove(at("~$arterly.docx"));
      expect(yield* replace("Quarterly.docx", "new", "old", kept)).toBe("done");
    }).pipe(Effect.scoped),
  );

  it.effect("tells a lock from a file Windows won't let be written", () =>
    Effect.gen(function* () {
      const { fs, at, put, faults, root } = yield* setup;
      const disk = yield* makeFolderDisk.pipe(
        Effect.provide(layerFaultyDisk(faults)),
        Effect.provideService(HostProcess.Platform, "win32"),
      );
      yield* put("a.xlsx", "old");
      const hash = yield* disk.hashOf(text("old"));
      yield* fs.chmod(at("a.xlsx"), 0o444);
      expect((yield* Effect.flip(disk.remove(root, "a.xlsx", hash))).reason).toBe("denied");
      expect(yield* fs.readFileString(at("a.xlsx"))).toBe("old");
    }).pipe(Effect.scoped),
  );

  it.effect("lists what travels, and names what stays with why", () =>
    Effect.gen(function* () {
      const { fs, at, outside, put, disk, root, namesIn } = yield* setup;
      const partial = `${PARTIAL_PREFIX}00000000-0000-4000-8000-000000000000`;
      for (const [path, content] of Object.entries({
        "Plan.docx": "plan",
        "sub/deep/Note.txt": "note",
        ".gitignore": "*.log\nbuild/\n",
        "sub/.gitignore": "!keep.log\nprivate.txt\n",
        "a.log": "x",
        "sub/keep.log": "kept",
        "sub/private.txt": "x",
        "build/out.txt": "x",
        ".env": "KEY=1",
        "sub/.env.local": "KEY=1",
        "node_modules/x/index.js": "x",
        ".git/config": "x",
        "~$Plan.docx": "x",
        ".DS_Store": "x",
        "Thumbs.db": "x",
        "what?.txt": "x",
        [partial]: "half",
        [`${PARTIAL_PREFIX}mine`]: "x",
      }))
        yield* put(path, content);
      yield* fs.makeDirectory(at("empty"));
      yield* fs.makeDirectory(at("only-junk"));
      yield* put("only-junk/.DS_Store", "x");
      yield* fs.symlink(outside, at("linked"));
      yield* put("run.sh", "#!/bin/sh");
      yield* fs.chmod(at("run.sh"), 0o755);

      const scan = yield* disk.scan(root, { maxFiles: 100, clearPartials: true });
      if (typeof scan === "string") return expect(scan).toBe("a scan");
      expect([...scan.files.keys()].sort()).toEqual([
        ".gitignore",
        "Plan.docx",
        "run.sh",
        "sub/.gitignore",
        "sub/deep/Note.txt",
        "sub/keep.log",
      ]);
      expect(scan.files.get("Plan.docx")).toEqual({
        path: "Plan.docx",
        hash: yield* disk.hashOf(text("plan")),
        size: 4,
      });
      expect(scan.files.get("run.sh")?.executable).toBe(true);
      expect(scan.emptyFolders.toSorted()).toEqual(["empty", "only-junk"]);
      expect(scan.stays).toEqual([
        { path: ".env", reason: "credentials" },
        { path: ".git", reason: "git" },
        { path: "a.log", reason: "ignored" },
        { path: "build", reason: "ignored" },
        { path: "linked", reason: "link" },
        { path: "node_modules", reason: "packages" },
        { path: "sub/.env.local", reason: "credentials" },
        { path: "sub/private.txt", reason: "ignored" },
        { path: "what?.txt", reason: "name" },
      ]);
      expect(yield* namesIn()).not.toContain(partial);
      expect(yield* namesIn()).toContain(`${PARTIAL_PREFIX}mine`);
      // The rules hold for what isn't there yet too.
      expect(scan.excludes("new.log")).toBe(true);
      expect(scan.excludes("sub/keep.log")).toBe(false);
      expect(scan.excludes("build/new.txt")).toBe(true);
      expect(scan.excludes("sub/new/private.txt")).toBe(true);
      expect(scan.excludes("new.txt")).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("stops at the limits, and holds a file it can't read", () =>
    Effect.gen(function* () {
      const { put, disk, root, faults } = yield* setup;
      yield* put("a.txt", "12345");
      yield* put("b.txt", "12345");
      expect(yield* disk.scan(root, { maxFiles: 2, maxBytes: 9 })).toBe("too_large");
      expect(yield* disk.scan(root, { maxFiles: 1 })).toBe("too_many_files");
      expect(yield* disk.scan(root, { maxFiles: 2, maxBytes: 10 })).toMatchObject({ bytes: 10 });
      expect(yield* disk.scan(root, { maxFiles: 2, maxFileBytes: 4 })).toMatchObject({
        stays: [
          { path: "a.txt", reason: "large" },
          { path: "b.txt", reason: "large" },
        ],
      });
      faults.fail = (move, path) => (move === "read" && path.endsWith("a.txt") ? "EBUSY" : null);
      const scan = yield* disk.scan(root, { maxFiles: 2 });
      expect(scan).toMatchObject({ stays: [{ path: "a.txt", reason: "unreadable" }] });
    }).pipe(Effect.scoped),
  );

  it.effect("sees whether the disk minds case, and never replaces a name in other case", () =>
    Effect.gen(function* () {
      const { put, disk, root, at, fs } = yield* setup;
      yield* put("Plan.txt", "here");
      expect(yield* disk.ignoresCase(root, ["Plan.txt"])).toBe(false);
      const folding = yield* makeFolderDisk.pipe(Effect.provide(layerIgnoringCase));
      expect(yield* folding.ignoresCase(root, ["Plan.txt"])).toBe(true);
      const bytes = text("there");
      const file = { path: "plan.txt", bytes, hash: yield* disk.hashOf(bytes), expected: null };
      expect((yield* Effect.flip(folding.write(root, file))).reason).toBe("changed");
      expect(yield* fs.readFileString(at("Plan.txt"))).toBe("here");
    }).pipe(Effect.scoped),
  );
});
