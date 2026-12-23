import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import { makeFolderDisk } from "./folderDisk.ts";
import { PARTIAL_PREFIX } from "./folderNames.ts";
import { layerFaultyDisk, layerIgnoringCase, noFaults } from "./folderDiskFaults.testkit.ts";

const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const text = (content: string) => new TextEncoder().encode(content);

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
      const { fs, at, put, write, replace, contentOf, namesIn, faults } = yield* setup;
      yield* put("plan.txt", "old");
      faults.fail = (move) => (move === "write" ? "ENOSPC" : null);
      expect(yield* write("plan.txt", "new version", "old")).toBe("disk_full");
      expect(yield* write("other.txt", "new version", null)).toBe("disk_full");
      faults.fail = (move) => (move === "rename" ? "ENOSPC" : null);
      expect(yield* write("plan.txt", "new version", "old")).toBe("disk_full");
      faults.fail = () => null;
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
      expect(yield* replace("plan.txt", "new version", "edited again", kept, swap)).toBe("changed");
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

  it.effect("makes a new file where the disk has no hard links", () =>
    Effect.gen(function* () {
      const { write, contentOf, namesIn, faults } = yield* setup;
      faults.fail = (move) => (move === "link" ? "EPERM" : null);
      expect(yield* write("new.txt", "one", null)).toBe("done");
      expect(yield* contentOf("new.txt")).toBe("one");
      expect(yield* namesIn()).toEqual(["new.txt"]);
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
      let tries = 0;
      faults.fail = (move) => (move === "remove" ? ((tries += 1), "EPERM") : null);
      yield* fs.chmod(at("a.xlsx"), 0o444);
      expect((yield* Effect.flip(disk.remove(root, "a.xlsx", hash))).reason).toBe("denied");
      expect(tries).toBe(1);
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
