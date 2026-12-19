// oxlint-disable effecttsgo/node-builtin-import -- Effect's FileSystem removes a folder only with what it holds; an emptied one needs rmdir.
import * as NodeFSP from "node:fs/promises";

import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";

import type { patchChanges } from "./uploadedResult.ts";

// Not `git apply`: it removes every file it changes before writing any, so a write stopped partway
// loses what it removed. Here, uninterrupted, each file the job replaces is moved aside and checked
// there, the job's goes in only where nothing is, and the moved ones go once all are in and still as
// checked; a failure puts each back while its place still holds the job's file.

type Change = ReturnType<typeof patchChanges>[number];

export type Git = (
  args: ReadonlyArray<string>,
  options?: {
    readonly env?: NodeJS.ProcessEnv;
    readonly stdin?: string;
    readonly timeout?: Duration.Duration;
  },
) => Effect.Effect<{ readonly ok: boolean; readonly stdout: string }>;

/** A file or link as read: its bytes (a link's target as UTF-8), mode, group, and which entry. */
interface Entry {
  readonly type: "File" | "SymbolicLink";
  readonly bytes: Uint8Array;
  readonly mode: number;
  readonly gid: number | undefined;
  readonly id: string;
}

/** A person's file the job replaces, moved aside and kept until every file of the job's is in. */
interface Original {
  readonly path: string;
  readonly aside: string;
  readonly was: Entry;
}

export type Written =
  | { readonly outcome: "written" }
  | { readonly outcome: "conflict"; readonly conflicts: ReadonlyArray<string> }
  | { readonly outcome: "left"; readonly left: ReadonlyArray<string> };

const conflict = (conflicts: ReadonlyArray<string>): Written => ({
  outcome: "conflict",
  conflicts: [...new Set(conflicts)],
});
const sideName = () => `.agentd-${SecureRandom.uuidV4Unsafe()}`;
const idOf = (info: FileSystem.File.Info) => `${info.dev}:${Option.getOrElse(info.ino, () => "")}`;
const same = (left: Entry | undefined, right: Entry | undefined) =>
  left !== undefined &&
  right !== undefined &&
  left.type === right.type &&
  left.id === right.id &&
  (left.mode & 0o111) === (right.mode & 0o111) &&
  Buffer.compare(left.bytes, right.bytes) === 0;
const depth = (path: string) => path.split("/").length;
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
// The person's access to a file the job changes, with the job's change of its executable bit.
const keptAccess = (was: Entry, change: Change) => {
  const bits = was.mode & 0o777;
  if (change.modeAfter === change.mode) return bits;
  return change.modeAfter === "100755" ? bits | ((bits & 0o444) >> 2) : bits & ~0o111;
};

/**
 * Writes the task's version of each changed path, as `env`'s index holds it, onto the files of
 * the checkout at `cwd`, where each path must still hold its version in `changes` (`before`).
 * `stage` is a private folder outside the checkout. A submodule's commit is left alone.
 */
export const writeResult = Effect.fn("agentd.writeResult")(function* (input: {
  readonly fs: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly git: Git;
  readonly cwd: string;
  readonly changes: ReadonlyArray<Change>;
  readonly stage: string;
  readonly env: NodeJS.ProcessEnv;
}) {
  const { fs, git } = input;
  const at = (path: string) => input.path.join(input.cwd, path);
  const files = input.changes.filter((change) => !change.submodule);
  const existing = files.filter((change) => change.before !== null);
  const writes = files
    .filter((change) => change.after !== null)
    .toSorted((left, right) => (left.path < right.path ? -1 : 1));
  const removals = files
    .filter((change) => change.after === null)
    .toSorted((left, right) => depth(right.path) - depth(left.path));
  const becomesFile = new Set(writes.map((change) => change.path));
  const removed = new Set(removals.map((change) => change.path));

  const info = (file: string) => fs.lstat(file).pipe(Effect.option);
  const rmdir = (folder: string) =>
    Effect.tryPromise({ try: () => NodeFSP.rmdir(folder), catch: () => "kept" as const }).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );

  // Git writes nothing through a link, so neither does this: every folder on the way is a folder.
  const onTheWay = Effect.fnUntraced(function* (path: string) {
    const parts = path.split("/");
    for (let level = 1; level < parts.length; level++) {
      const here = yield* info(at(parts.slice(0, level).join("/")));
      if (Option.isNone(here) || here.value.type !== "Directory") return false;
    }
    return true;
  });

  const readEntry = Effect.fnUntraced(function* (file: string) {
    const here = yield* info(file);
    if (Option.isNone(here)) return undefined;
    const { type, mode } = here.value;
    if (type !== "File" && type !== "SymbolicLink") return undefined;
    const bytes = yield* (
      type === "File"
        ? fs.readFile(file)
        : fs.readLink(file).pipe(Effect.map((target) => new TextEncoder().encode(target)))
    ).pipe(Effect.option);
    if (Option.isNone(bytes)) return undefined;
    const gid = Option.getOrUndefined(here.value.gid);
    return { type, bytes: bytes.value, mode, gid, id: idOf(here.value) } satisfies Entry;
  });
  const read = Effect.fnUntraced(function* (path: string) {
    // `hash-object --stdin-paths` unquotes a leading `"` and drops a trailing CR: refused, not misread.
    if (/[\n\r]|^"/.test(path) || !(yield* onTheWay(path))) return undefined;
    return yield* readEntry(at(path));
  });

  // Its group where it can be given, else nothing for the group: never wider than it was.
  const grant = Effect.fnUntraced(function* (file: string, mode: number, gid: number | undefined) {
    const here = yield* fs.lstat(file);
    const given =
      gid === undefined ||
      Option.getOrUndefined(here.gid) === gid ||
      Exit.isSuccess(yield* Effect.exit(fs.chown(file, -1, gid)));
    yield* fs.chmod(file, given ? mode : mode & ~0o070);
  });

  // Moves what is at `file` to a new name beside it, kept there only if it is `expected`; else it
  // goes back unless something is there now. A folder on the way swapped for a link then moves
  // something only within that folder.
  const takeAside = Effect.fnUntraced(function* (file: string, expected: Entry | undefined) {
    const aside = input.path.join(input.path.dirname(file), sideName());
    if (Exit.isFailure(yield* Effect.exit(fs.rename(file, aside)))) return undefined;
    if (same(yield* readEntry(aside), expected)) return aside;
    if (Option.isNone(yield* info(file))) yield* Effect.ignore(fs.rename(aside, file));
    return undefined;
  });
  const removeOwn = Effect.fnUntraced(function* (file: string, expected: Entry | undefined) {
    const aside = yield* takeAside(file, expected);
    if (aside === undefined) return false;
    if (Exit.isSuccess(yield* Effect.exit(fs.remove(aside)))) return true;
    yield* Effect.ignore(fs.rename(aside, file));
    return false;
  });

  // Puts the file or link at `from` at `to` only while nothing is there, and drops the name
  // `from`: a hard link (a rename, where those aren't supported). Returns what is at `to` then.
  const placeNew = Effect.fnUntraced(function* (from: string, to: string) {
    const entry = yield* readEntry(from);
    if (entry === undefined) return undefined;
    if (entry.type === "SymbolicLink") {
      const target = new TextDecoder().decode(entry.bytes);
      if (Exit.isFailure(yield* Effect.exit(fs.symlink(target, to)))) return undefined;
    } else if (Exit.isFailure(yield* Effect.exit(fs.link(from, to)))) {
      if (Option.isSome(yield* info(to)) || Exit.isFailure(yield* Effect.exit(fs.rename(from, to))))
        return undefined;
      return yield* readEntry(to);
    }
    const placed = yield* readEntry(to);
    yield* removeOwn(from, entry.type === "File" ? placed : entry);
    return placed;
  });

  // The person's file goes back where nothing is; a save there meanwhile replaced it, so it goes.
  // Returns the path when it stays aside.
  const giveBack = Effect.fnUntraced(function* (original: Original) {
    const file = at(original.path);
    if ((yield* placeNew(original.aside, file)) !== undefined) return undefined;
    if (Option.isNone(yield* info(file))) return original.path;
    yield* removeOwn(original.aside, original.was);
    return undefined;
  });
  // Undoes the job's file over a person's, only while it is still there: a save over it replaced
  // the person's file too. Returns the path when it is left as it is.
  const restore = Effect.fnUntraced(function* (original: Original, own: Entry) {
    const job = yield* takeAside(at(original.path), own);
    if (job === undefined && Option.isSome(yield* info(at(original.path)))) {
      yield* removeOwn(original.aside, original.was);
      return original.path;
    }
    const left = yield* giveBack(original);
    if (job !== undefined) yield* removeOwn(job, own);
    return left;
  });

  // A removed file comes back from what was read where nothing is, private until it has its access.
  const putBack = Effect.fnUntraced(function* (path: string, was: Entry) {
    const file = at(path);
    if (!(yield* onTheWay(path))) return path;
    const temp = input.path.join(input.path.dirname(file), sideName());
    const made = yield* Effect.exit(
      was.type === "SymbolicLink"
        ? fs.symlink(new TextDecoder().decode(was.bytes), temp)
        : fs
            .writeFile(temp, was.bytes, { flag: "wx", mode: 0o600 })
            .pipe(Effect.andThen(grant(temp, was.mode & 0o777, was.gid))),
    );
    if (Exit.isSuccess(made) && (yield* placeNew(temp, file)) !== undefined) return undefined;
    yield* Effect.ignore(fs.remove(temp));
    return path;
  });
  const remake = (folder: string, was: FileSystem.File.Info) =>
    fs
      .makeDirectory(at(folder), { mode: 0o700 })
      .pipe(
        Effect.andThen(grant(at(folder), was.mode & 0o7777, Option.getOrUndefined(was.gid))),
        Effect.ignore,
        Effect.as(undefined),
      );

  // What the result was computed from must be what is here: what Git hashes, read before and after.
  const kept = new Map<string, Entry>();
  const differ: string[] = [];
  for (const change of existing) {
    const here = yield* read(change.path);
    if (here === undefined) differ.push(change.path);
    else kept.set(change.path, here);
  }
  if (differ.length > 0) return conflict(differ);
  const regular = existing.filter((change) => kept.get(change.path)?.type === "File");
  if (regular.length > 0) {
    const hashed = yield* git(["hash-object", "--stdin-paths"], {
      stdin: `${regular.map((change) => change.path).join("\n")}\n`,
      timeout: Duration.minutes(1),
    });
    const ids = hashed.ok ? hashed.stdout.split("\n") : [];
    regular.forEach((change, index) => {
      if (ids[index]?.trim() !== change.before) differ.push(change.path);
    });
  }
  for (const change of existing) {
    const here = kept.get(change.path);
    if (here?.type !== "SymbolicLink") continue;
    const hashed = yield* git(["hash-object", "--stdin"], {
      stdin: new TextDecoder().decode(here.bytes),
    });
    if (!hashed.ok || hashed.stdout.trim() !== change.before) differ.push(change.path);
  }
  const unchanged = Effect.gen(function* () {
    for (const change of existing)
      if (!same(yield* read(change.path), kept.get(change.path))) differ.push(change.path);
    return differ.length === 0;
  });
  if (!(yield* unchanged)) return conflict(differ);

  // The job's files as Git writes them here (filters, modes, links), outside the checkout.
  const staged = input.path.join(input.stage, "new");
  if (writes.length > 0) {
    const out = yield* git(["checkout-index", "-z", "--stdin", `--prefix=${staged}/`], {
      env: input.env,
      stdin: `${writes.map((change) => change.path).join("\0")}\0`,
      timeout: Duration.minutes(2),
    });
    if (!out.ok) return conflict([]);
  }

  // Each goes beside its place first: in the nearest folder on the way that is here and stays one.
  const holder = Effect.fnUntraced(function* (path: string) {
    const parts = path.split("/");
    let folder = input.cwd;
    for (let level = 1; level < parts.length; level++) {
      const way = parts.slice(0, level).join("/");
      if (becomesFile.has(way) || removed.has(way)) break;
      const here = yield* info(at(way));
      if (Option.isNone(here)) break;
      if (here.value.type !== "Directory") return undefined;
      folder = at(way);
    }
    return folder;
  });
  // A name of our own is noted before anything is made under it, so an interruption leaves none.
  const temps = new Map<string, { readonly file: string; entry?: Entry }>();
  const dropTemps = Effect.suspend(() =>
    Effect.forEach(
      [...temps.values()],
      (temp) =>
        temp.entry === undefined
          ? Effect.ignore(fs.remove(temp.file))
          : removeOwn(temp.file, temp.entry),
      { discard: true },
    ),
  );
  // Private until it has the access of the person's file it replaces, or Git's for a new file.
  const copyIn = Effect.fnUntraced(function* (from: string, temp: string, change: Change) {
    const source = yield* fs.lstat(from);
    if (source.type === "SymbolicLink") return yield* fs.symlink(yield* fs.readLink(from), temp);
    yield* fs.chmod(from, 0o600);
    yield* fs.copyFile(from, temp);
    const was = kept.get(change.path);
    if (was?.type === "File") yield* grant(temp, keptAccess(was, change), was.gid);
    else yield* grant(temp, source.mode & 0o777, undefined);
  });
  const prepare = Effect.gen(function* () {
    for (const change of writes) {
      const folder = yield* holder(change.path);
      if (folder === undefined) return conflict([change.path]);
      const temp = input.path.join(folder, sideName());
      const noted: { readonly file: string; entry?: Entry } = { file: temp };
      temps.set(change.path, noted);
      const made = yield* Effect.exit(copyIn(input.path.join(staged, change.path), temp, change));
      const entry = Exit.isSuccess(made) ? yield* readEntry(temp) : undefined;
      if (entry === undefined) return conflict([change.path]);
      noted.entry = entry;
    }
    return undefined;
  });

  const commit = Effect.gen(function* () {
    if (!(yield* unchanged)) return conflict(differ);
    const undo: Array<Effect.Effect<string | undefined>> = [];
    const fail = Effect.fnUntraced(function* (path: string) {
      const left: string[] = [];
      for (const step of undo.toReversed()) {
        const still = yield* step;
        if (still !== undefined) left.push(still);
      }
      return left.length > 0 ? ({ outcome: "left", left } as const) : conflict([path]);
    });

    for (const change of removals) {
      const was = kept.get(change.path);
      if (was === undefined || !(yield* onTheWay(change.path))) return yield* fail(change.path);
      if (!(yield* removeOwn(at(change.path), was))) return yield* fail(change.path);
      undo.push(putBack(change.path, was));
      // As Git does, a folder this empties goes too.
      for (let folder = parentOf(change.path); folder !== ""; folder = parentOf(folder)) {
        const here = yield* info(at(folder));
        if (Option.isNone(here) || !(yield* rmdir(at(folder)))) break;
        undo.push(remake(folder, here.value));
      }
    }

    const originals: Original[] = [];
    for (const change of writes) {
      const temp = temps.get(change.path);
      if (temp?.entry === undefined) return yield* fail(change.path);
      const parts = change.path.split("/");
      for (let level = 1; level < parts.length; level++) {
        const folder = at(parts.slice(0, level).join("/"));
        const here = yield* info(folder);
        if (Option.isSome(here) && here.value.type === "Directory") continue;
        if (Option.isSome(here) || Exit.isFailure(yield* Effect.exit(fs.makeDirectory(folder))))
          return yield* fail(change.path);
        undo.push(rmdir(folder).pipe(Effect.as(undefined)));
      }
      const was = kept.get(change.path);
      if (was === undefined) {
        const placed = yield* placeNew(temp.file, at(change.path));
        if (placed === undefined) return yield* fail(change.path);
        undo.push(
          removeOwn(at(change.path), placed).pipe(
            Effect.map((gone) => (gone ? undefined : change.path)),
          ),
        );
        continue;
      }
      const aside = (yield* onTheWay(change.path))
        ? yield* takeAside(at(change.path), was)
        : undefined;
      if (aside === undefined) return yield* fail(change.path);
      const original = { path: change.path, aside, was };
      const placed = yield* placeNew(temp.file, at(change.path));
      if (placed === undefined) {
        const left = yield* giveBack(original);
        if (left !== undefined) undo.push(Effect.succeed(left));
        return yield* fail(change.path);
      }
      undo.push(restore(original, placed));
      originals.push(original);
    }

    // An editor still holding a person's file open may have written to it since it went aside.
    for (const original of originals)
      if (!same(yield* readEntry(original.aside), original.was)) return yield* fail(original.path);
    for (const original of originals) yield* removeOwn(original.aside, original.was);
    return { outcome: "written" } as const;
  });

  return yield* Effect.gen(function* () {
    const refused = yield* prepare;
    if (refused !== undefined) return refused;
    return yield* Effect.uninterruptible(commit);
  }).pipe(Effect.ensuring(dropTemps));
});
