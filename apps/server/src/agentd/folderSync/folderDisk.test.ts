import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";

import { makeFolderDisk } from "./folderDisk.ts";
import { HELD_FOLDER, PARTIAL_PREFIX } from "./folderNames.ts";
import {
  diskError,
  layerFaultyDisk,
  layerIgnoringCase,
  noFaults,
} from "./folderDiskFaults.testkit.ts";
import { HeldRest } from "./folderHeld.ts";
import { OpenFiles } from "./openFiles.ts";
import { RenameNew } from "./renameNew.ts";

const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const text = (content: string) => new TextEncoder().encode(content);
const PLATFORM = HostProcess.Platform.defaultValue();
const ON_WINDOWS = PLATFORM === "win32";
/** macOS tells no app whether a file is open elsewhere, so there a held file stays. */
const tellsUse = PLATFORM !== "darwin";

/** A folder with a neighbour outside it, on a disk a test can break. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const outside = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "folder-disk-" }));
  // As `faults` names paths.
  const inOutside = (name: string) => paths.join(outside, name).replaceAll(paths.sep, "/");
  const root = inOutside("folder");
  yield* fs.makeDirectory(root);
  yield* fs.writeFileString(paths.join(outside, "secret.txt"), "outside");
  const faults = noFaults();
  /** The app's own data. */
  const app = inOutside("app");
  /** As after a restart: nothing but what is on the disk is known. */
  const start = makeFolderDisk(app).pipe(Effect.provide(layerFaultyDisk(faults)));
  const disk = yield* start;
  const at = (path: string) => `${root}/${path}`;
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
    app,
    faults,
    start,
    disk,
    /** What was taken out of its place is looked at, once a file has been the same for a while. */
    later: Effect.gen(function* () {
      yield* TestClock.adjust(yield* HeldRest);
      return yield* disk.held.revisit(root);
    }),
    at,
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
    namesIn: (path = "") => fs.readDirectory(at(path)).pipe(Effect.map((names) => names.sort())),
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
        const { fs, at, put, root, faults, start, contentOf, namesIn } = yield* setup;
        const disk = yield* start.pipe(Effect.provideService(HostProcess.Platform, platform));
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
      const { fs, at, put, replace, later, contentOf, namesIn, faults } = yield* setup;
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
      // Written by a program that had the old one open: it comes back beside.
      const open = yield* fs.open(at("Plan.txt"), { flag: "r+" });
      let typed = false;
      faults.before = (move, path) =>
        move === "link" && path === at("Plan.txt") && !typed
          ? Effect.suspend(() => ((typed = true), open.writeAll(text("typed")))).pipe(Effect.orDie)
          : Effect.void;
      expect(yield* replace("Plan.txt", "cloud", "saved", kept)).toBe("done");
      expect(yield* contentOf("Plan.txt")).toBe("cloud");
      expect(yield* namesIn()).toEqual(["Plan.txt"]);
      yield* later;
      yield* later;
      expect(yield* contentOf("Plan (recovered).txt")).toBe("typed");
      expect(yield* namesIn()).toEqual(["Plan (recovered).txt", "Plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect.each([{ op: "replace" }, { op: "delete" }] as const)(
    "keeps all that a program writes to the file it had open, on a $op",
    ({ op }) =>
      Effect.gen(function* () {
        const { fs, at, put, replace, remove, later, start, disk, root, faults, contentOf } =
          yield* setup;
        const half = 1024 * 1024;
        const [old, edit] = ["o".repeat(2 * half), "e".repeat(2 * half)];
        yield* put("docs/Plan.xlsx", old);
        const editor = yield* fs.open(at("docs/Plan.xlsx"), { flag: "r+" });
        const change =
          op === "replace"
            ? replace("docs/Plan.xlsx", "cloud", old, [])
            : remove("docs/Plan.xlsx", old);
        expect(yield* change).toBe("done");
        const inFolder = fs
          .readDirectory(at("docs"))
          .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
        const without = op === "replace" ? ["Plan.xlsx"] : [];

        // Looked at in the middle of a save, which is half old and half new.
        yield* editor.writeAll(text(edit.slice(half)));
        expect(yield* later).toBe(true);
        expect(disk.held.editedIn(root)).toEqual(["docs/Plan.xlsx"]);
        yield* editor.writeAll(text(edit.slice(half)));
        yield* later;
        expect(yield* inFolder).toEqual(without);
        // Nothing that fails takes it away.
        for (const code of ["EIO", "ENOSPC", "EBUSY"]) {
          faults.fail = () => code;
          yield* later;
          expect(disk.held.editedIn(root)).toEqual(["docs/Plan.xlsx"]);
        }
        faults.fail = () => null;
        expect(yield* inFolder).toEqual(without);

        const again = yield* start;
        expect(yield* again.held.revisit(root)).toBe(true);
        expect(again.held.editedIn(root)).toEqual([]);
        expect(yield* contentOf("docs/Plan (recovered).xlsx")).toBe(edit);
        expect((yield* inFolder).length).toBe(without.length + 1);
        // It is the same file, so the program goes on with it there.
        yield* editor.writeAll(text("more"));
        expect(yield* contentOf("docs/Plan (recovered).xlsx")).toBe(`${edit}more`);
      }).pipe(Effect.scoped),
  );

  it.effect("loses no save, whichever of the disk's calls it comes before, and fails after", () =>
    Effect.gen(function* () {
      const { fs, at, put, replace, remove, later, disk, root, faults, contentOf, namesIn } =
        yield* setup;
      const saved = new Set<string>();
      for (const how of ["in place", "by rename"])
        for (const op of ["replace", "delete"])
          for (const code of [null, "EIO"])
            for (let call = 1, reached = true; reached; call += 1) {
              const stem = `${how}, ${op}, ${code}, ${call}`;
              const path = `${stem}.txt`;
              yield* put(path, "old");
              const program = yield* Scope.fork(yield* Effect.scope);
              const editor = yield* fs.open(at(path), { flag: "r+" }).pipe(Scope.provide(program));
              // Windows replaces no file that is open, so an editor closes it there first.
              const letGo = ON_WINDOWS ? Scope.close(program, Exit.void) : Effect.void;
              const save =
                how === "in place"
                  ? editor.writeAll(text("new"))
                  : letGo.pipe(
                      Effect.andThen(put(".new", "new")),
                      Effect.andThen(fs.rename(at(".new"), at(path))),
                    );
              let calls = 0;
              faults.before = () =>
                ++calls === call
                  ? save.pipe(Effect.orDie, Effect.andThen(Effect.sync(() => void saved.add(stem))))
                  : Effect.void;
              faults.fail = () => (saved.has(stem) ? code : null);
              yield* op === "replace" ? replace(path, "cloud", "old", []) : remove(path, "old");
              faults.before = () => Effect.void;
              faults.fail = () => null;
              reached = calls >= call;
            }
      yield* later;
      yield* later;
      yield* disk.scan(root, { maxFiles: 999, clearPartials: true });
      const left = new Map<string, Array<string | null>>();
      for (const name of yield* namesIn()) {
        const stem = name.replace(/(?: \(recovered\))?\.txt$/, "");
        left.set(stem, [...(left.get(stem) ?? []), yield* contentOf(name)]);
      }
      expect(saved.size).toBeGreaterThan(100);
      expect([...saved].filter((stem) => left.get(stem)?.includes("new") !== true)).toEqual([]);
      const whole = new Set(["old", "new", "cloud"]);
      expect([...left.values()].flat().filter((each) => !whole.has(each ?? ""))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!tellsUse)("lets an old file go only once it is old, and unchanged", () =>
    Effect.gen(function* () {
      const { fs, app, paths, put, replace, later, disk, root, contentOf, namesIn } = yield* setup;
      const heldFiles = fs.readDirectory(app, { recursive: true }).pipe(
        Effect.map((names) => names.filter((name) => name.endsWith(".txt"))),
        Effect.map((names) => new Map(names.map((name) => [paths.basename(name), name]))),
      );
      for (const path of ["Same.txt", "Edited.txt"]) {
        yield* put(path, "old");
        expect(yield* replace(path, "cloud", "old", [])).toBe("done");
      }
      expect(yield* later).toBe(false);
      yield* TestClock.adjust(Duration.days(29));
      expect(yield* later).toBe(false);
      expect([...(yield* heldFiles).keys()].sort()).toEqual(["Edited.txt", "Same.txt"]);
      // On a disk whose times are too rough to tell.
      const edited = paths.join(app, (yield* heldFiles).get("Edited.txt")!);
      const { mtime } = yield* fs.stat(edited);
      yield* fs.writeFileString(edited, "new");
      yield* fs.utimes(edited, Option.getOrThrow(mtime), Option.getOrThrow(mtime));
      yield* TestClock.adjust(Duration.days(2));
      expect(yield* disk.held.revisit(root)).toBe(true);
      expect([...(yield* heldFiles).keys()]).toEqual(["Edited.txt"]);
      yield* later;
      expect(yield* contentOf("Edited (recovered).txt")).toBe("new");
      expect(yield* namesIn()).toEqual(["Edited (recovered).txt", "Edited.txt", "Same.txt"]);
      expect((yield* heldFiles).size).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!tellsUse)(
    "never lets a file go that a program can still write to, however old it is or full its place",
    () =>
      Effect.gen(function* () {
        const { fs, at, app, put, replace, remove, later, disk, root, faults, contentOf } =
          yield* setup;
        const heldFiles = fs
          .readDirectory(app, { recursive: true })
          .pipe(Effect.map((names) => names.filter((name) => name.endsWith(".txt"))));
        /** Holds a newer one that a program made larger than all that is held may be. */
        const fill = Effect.fnUntraced(function* (path: string) {
          yield* put(path, "old");
          const program = yield* fs.open(at(path), { flag: "r+" });
          yield* remove(path, "old");
          yield* program.truncate(501 * 1024 * 1024);
        }, Effect.scoped);
        const lost: Array<string> = [];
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
            const stem = `${limit}, ${op}, ${once}, ${code}, ${call}`;
            const path = `${stem}.txt`;
            yield* put(path, "old");
            const program = yield* Scope.make();
            const editor = yield* fs.open(at(path), { flag: "r+" }).pipe(Scope.provide(program));
            yield* op === "replace" ? replace(path, "cloud", "old", []) : remove(path, "old");
            yield* later;
            yield* TestClock.adjust(limit === "age" ? Duration.days(31) : Duration.hours(25));
            if (limit === "size") {
              yield* fill(`${stem}, large.dat`);
              yield* TestClock.adjust(yield* HeldRest);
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
            yield* disk.held.revisit(root);
            faults.before = () => Effect.void;
            faults.fail = () => null;
            reached = calls >= call;
            if (!reached) yield* save;
            yield* later;
            yield* later;
            yield* Scope.close(program, Exit.void);
            if ((yield* contentOf(`${stem} (recovered).txt`)) !== "new") lost.push(stem);
            // Not every disk keeps an empty file of that size for free.
            yield* fs.remove(at(`${stem}, large (recovered).dat`), { force: true });
          }
        expect(lost).toEqual([]);

        // Closed and unchanged, one goes after a day when there is too much.
        yield* put("Full.txt", "old");
        yield* remove("Full.txt", "old");
        yield* later;
        yield* TestClock.adjust(Duration.hours(23));
        yield* fill("large 1.dat");
        yield* later;
        expect((yield* heldFiles).length).toBe(1);
        yield* TestClock.adjust(Duration.hours(2));
        yield* fill("large 2.dat");
        yield* later;
        expect(yield* heldFiles).toEqual([]);

        // Nothing was written to this one, so it goes once the program lets go of it.
        yield* put("Same.txt", "old");
        const reader = yield* Scope.make();
        yield* fs.open(at("Same.txt"), { flag: "r" }).pipe(Scope.provide(reader));
        yield* remove("Same.txt", "old");
        yield* later;
        yield* TestClock.adjust(Duration.days(31));
        yield* later;
        expect((yield* heldFiles).length).toBe(1);
        yield* Scope.close(reader, Exit.void);
        yield* later;
        expect(yield* heldFiles).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("waits for a restart of the computer where the system can't tell what is open", () =>
    Effect.gen(function* () {
      const { fs, paths, app, put, later, disk, root, start, faults, namesIn } = yield* setup;
      const heldFiles = Effect.map(fs.readDirectory(app, { recursive: true }), (names) =>
        names.filter((name) => name.endsWith(".txt")).map((name) => paths.basename(name)),
      );
      const during = (session: string | null) =>
        start.pipe(
          Effect.provideService(OpenFiles, {
            isClosed: () => Effect.succeed(false),
            session: Effect.succeed(session),
          }),
        );
      const hash = yield* disk.hashOf(text("old"));
      for (const [path, session] of [
        ["Known.txt", "first"],
        ["Unknown.txt", null],
      ] as const) {
        yield* put(path, "old");
        yield* (yield* during(session)).remove(root, path, hash);
      }
      // On another disk, which another computer may have open too.
      faults.fail = (move, path) =>
        move === "link" || (move === "rename" && path.startsWith(app) && path.includes("/files/"))
          ? "EXDEV"
          : null;
      yield* put("Shared.txt", "old");
      yield* (yield* during("first")).remove(root, "Shared.txt", hash);
      faults.fail = () => null;
      expect(yield* namesIn()).toEqual([HELD_FOLDER]);
      yield* later;
      yield* TestClock.adjust(Duration.days(31));
      for (const session of ["first", null]) yield* (yield* during(session)).held.revisit(root);
      expect((yield* heldFiles).sort()).toEqual(["Known.txt", "Unknown.txt"]);
      yield* (yield* during("second")).held.revisit(root);
      expect(yield* heldFiles).toEqual(["Unknown.txt"]);
      expect(yield* namesIn()).toEqual([HELD_FOLDER]);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!tellsUse)(
    "holds a file in the folder itself when the app's data is on another disk",
    () =>
      Effect.gen(function* () {
        const { fs, at, app, put, replace, remove, later, disk, root, faults, contentOf, namesIn } =
          yield* setup;
        const isHeld = (path: string) => path.includes("/files/");
        faults.fail = (move, path) =>
          move === "link" || (move === "rename" && path.startsWith(`${app}/`) && isHeld(path))
            ? "EXDEV"
            : null;
        yield* put("sub/Plan.txt", "old");
        yield* put("sub/Old.txt", "old");
        const editor = yield* fs.open(at("sub/Plan.txt"), { flag: "r+" });
        expect(yield* replace("sub/Plan.txt", "cloud", "old", [])).toBe("done");
        expect(yield* remove("sub/Old.txt", "old")).toBe("done");
        yield* editor.writeAll(text("new"));
        expect(yield* namesIn()).toEqual([HELD_FOLDER, "sub"]);
        const scan = yield* disk.scan(root, { maxFiles: 9, clearPartials: true });
        expect(scan).toMatchObject({ emptyFolders: [], stays: [] });
        expect(typeof scan === "string" ? scan : [...scan.files.keys()]).toEqual(["sub/Plan.txt"]);
        yield* later;
        yield* later;
        expect(yield* contentOf("sub/Plan (recovered).txt")).toBe("new");
        yield* TestClock.adjust(Duration.days(31));
        yield* disk.held.revisit(root);
        expect(yield* namesIn()).toEqual(["sub"]);
        expect(yield* namesIn("sub")).toEqual(["Plan (recovered).txt", "Plan.txt"]);
      }).pipe(Effect.scoped),
  );

  it.effect("brings back an edit to a file held in a folder that was moved since", () =>
    Effect.gen(function* () {
      const { fs, at, app, outside, put, replace, later, start, disk, root, faults } = yield* setup;
      faults.fail = (move, path) =>
        move === "link" ||
        (move === "rename" && path.startsWith(`${app}/`) && path.includes("/files/"))
          ? "EXDEV"
          : null;
      yield* put("sub/Plan.txt", "old");
      const program = yield* Scope.make();
      const editor = yield* fs
        .open(at("sub/Plan.txt"), { flag: "r+" })
        .pipe(Scope.provide(program));
      expect(yield* replace("sub/Plan.txt", "cloud", "old", [])).toBe("done");
      const [copied, moved] = [`${outside}/copied`, `${outside}/moved`];
      yield* fs.copy(root, copied);
      yield* disk.scan(copied, { maxFiles: 9, clearPartials: true });
      yield* later;
      yield* editor.writeAll(text("new"));
      // Windows moves no folder with an open file in it.
      yield* Scope.close(program, Exit.void);
      yield* fs.rename(root, moved);

      const again = yield* start;
      yield* again.scan(moved, { maxFiles: 9, clearPartials: true });
      for (let look = 0; look < 3; look += 1) {
        yield* again.held.revisit(moved);
        yield* TestClock.adjust(yield* HeldRest);
      }
      expect(yield* fs.readFileString(`${moved}/sub/Plan (recovered).txt`)).toBe("new");
      expect(yield* fs.readFileString(`${moved}/sub/Plan.txt`)).toBe("cloud");
      expect(yield* fs.exists(`${copied}/sub/Plan (recovered).txt`)).toBe(false);
      expect((yield* fs.readDirectory(moved)).sort()).toEqual(["sub"]);
    }).pipe(Effect.scoped),
  );

  it.effect("gives a file back that a crash left out of its place", () =>
    Effect.gen(function* () {
      const { fs, at, put, write, remove, contentOf, namesIn, faults, disk, root } = yield* setup;
      /** Ends a change where it makes this call. */
      const crash = Effect.fnUntraced(function* (
        change: Effect.Effect<unknown>,
        isThere: (move: string, path: string) => boolean,
      ) {
        const crashed = yield* Deferred.make<void>();
        faults.before = (move, path) =>
          isThere(move, path)
            ? Deferred.succeed(crashed, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.void;
        const changing = yield* Effect.forkScoped(change);
        yield* Deferred.await(crashed);
        faults.before = () => Effect.void;
        faults.fail = () => "EIO";
        yield* Fiber.interrupt(changing);
        faults.fail = () => null;
      });
      yield* put("sub/Plan.txt", "old");
      yield* crash(
        write("sub/Plan.txt", "cloud", "old"),
        (move, path) => move === "link" && path === at("sub/Plan.txt"),
      );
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

      // The same if it was to be deleted: nothing says yet that it was.
      const isEnd = (move: string, path: string) => move === "rename" && path.includes("/moving/");
      const isTaken = () => fs.exists(at("sub/Plan.txt")).pipe(Effect.map((there) => !there));
      let ends = 0;
      yield* crash(remove("sub/Plan.txt", "old"), (...call) => isEnd(...call) && ++ends === 3);
      expect(yield* isTaken()).toBe(true);
      yield* look;
      expect(yield* contentOf("sub/Plan.txt")).toBe("old");

      // The new one took its place already, so the old one doesn't come back for it.
      ends = 0;
      yield* crash(
        write("sub/Plan.txt", "cloud", "old"),
        (...call) => isEnd(...call) && ++ends === 3,
      );
      expect(yield* contentOf("sub/Plan.txt")).toBe("cloud");
      yield* look;
      yield* fs.remove(at("sub/Plan.txt"));
      yield* look;
      expect(yield* isTaken()).toBe(true);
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
      const { fs, at, put, write, later, contentOf, namesIn, faults } = yield* setup;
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
      faults.before = () => Effect.void;
      yield* later;
      yield* later;
      expect(yield* contentOf("Plan.txt")).toBe("last save");
      expect(yield* contentOf("Plan (recovered).txt")).toBe("first save");
      expect(yield* namesIn()).toEqual(["Plan (recovered).txt", "Plan.txt"]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves every file in its place on a disk where a move could replace another", () =>
    Effect.gen(function* () {
      const { app, put, root, contentOf, namesIn, faults } = yield* setup;
      faults.fail = (move) => (move === "link" ? "EPERM" : null);
      const disk = yield* makeFolderDisk(app).pipe(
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
      // Live, as a lock on Windows is waited out.
      const locked = TestClock.withLive(replace("Quarterly.docx", "new", "old", kept));
      expect(yield* locked).toBe("open");
      expect(yield* TestClock.withLive(remove("Quarterly.docx", "old"))).toBe("open");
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
      const { fs, at, put, start, root } = yield* setup;
      const disk = yield* start.pipe(Effect.provideService(HostProcess.Platform, "win32"));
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
        // Windows can't make one.
        ...(ON_WINDOWS ? {} : { "what?.txt": "x" }),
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
      expect(scan.files.get("run.sh")?.executable).toBe(ON_WINDOWS ? undefined : true);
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
        ...(ON_WINDOWS ? [] : [{ path: "what?.txt", reason: "name" }]),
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
      expect(scan).toMatchObject({
        stays: [{ path: "a.txt", reason: "unreadable" }],
        unread: new Map([["a.txt", "open"]]),
      });
      // Without the rules of a folder, what they leave out could go, so all of it is held.
      yield* put("sub/.gitignore", "secret.txt");
      yield* put("sub/secret.txt", "x");
      faults.fail = (move, path) => (move === "read" && path.endsWith("ignore") ? "EBUSY" : null);
      const held = yield* disk.scan(root, { maxFiles: 9 });
      expect(held).toMatchObject({
        stays: [{ path: "sub", reason: "unreadable" }],
        unread: new Map([["sub", "open"]]),
      });
    }).pipe(Effect.scoped),
  );

  it.effect("sees whether the disk minds case, and never replaces a name in other case", () =>
    Effect.gen(function* () {
      const { put, disk, root, app, at, fs } = yield* setup;
      yield* put("Plan.txt", "here");
      // As the temporary folder's own disk is.
      const folds = ON_WINDOWS || PLATFORM === "darwin";
      expect(yield* disk.ignoresCase(root, ["Plan.txt"])).toBe(folds);
      const folding = yield* makeFolderDisk(app).pipe(Effect.provide(layerIgnoringCase));
      expect(yield* folding.ignoresCase(root, ["Plan.txt"])).toBe(true);
      const bytes = text("there");
      const file = { path: "plan.txt", bytes, hash: yield* disk.hashOf(bytes), expected: null };
      expect((yield* Effect.flip(folding.write(root, file))).reason).toBe("changed");
      expect(yield* fs.readFileString(at("Plan.txt"))).toBe("here");
    }).pipe(Effect.scoped),
  );
});
