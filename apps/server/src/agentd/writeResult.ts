// @effect-diagnostics nodeBuiltinImport:off -- Effect's FileSystem removes a folder only with what it holds; an emptied one needs rmdir.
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
// (or interrupted) loses what it removed. Here each file of the job's waits beside its place until
// every file it replaces is checked; renames then put them in place, uninterrupted, and a failure
// puts back exactly what each replaced while that place still holds the job's file.

type Change = ReturnType<typeof patchChanges>[number];

export type Git = (
  args: ReadonlyArray<string>,
  options?: {
    readonly env?: NodeJS.ProcessEnv;
    readonly stdin?: string;
    readonly timeout?: Duration.Duration;
  },
) => Effect.Effect<{ readonly ok: boolean; readonly stdout: string }>;

/** A file or link as read: its bytes (a link's target as UTF-8), mode, and which entry it was. */
interface Entry {
  readonly type: "File" | "SymbolicLink";
  readonly bytes: Uint8Array;
  readonly mode: number;
  readonly id: string;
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
    return { type, bytes: bytes.value, mode, id: idOf(here.value) } satisfies Entry;
  });
  const read = Effect.fnUntraced(function* (path: string) {
    // `hash-object --stdin-paths` unquotes a leading `"` and drops a trailing CR: refused, not misread.
    if (/[\n\r]|^"/.test(path) || !(yield* onTheWay(path))) return undefined;
    return yield* readEntry(at(path));
  });

  // Moved to a new name beside it first, then removed only if it is `expected`: a folder on the
  // way swapped for a link then moves something only within that folder, and moves it back.
  const removeOwn = Effect.fnUntraced(function* (file: string, expected: Entry) {
    const aside = input.path.join(input.path.dirname(file), sideName());
    if (Exit.isFailure(yield* Effect.exit(fs.rename(file, aside)))) return false;
    if (
      same(yield* readEntry(aside), expected) &&
      Exit.isSuccess(yield* Effect.exit(fs.remove(aside)))
    )
      return true;
    yield* Effect.ignore(fs.rename(aside, file));
    return false;
  });

  // Puts back what a path held, only while it holds what this write left there (`own`; nothing,
  // for a removal). Returns the path when it is left as it is.
  const putBack = Effect.fnUntraced(function* (path: string, was: Entry, own: Entry | undefined) {
    const file = at(path);
    const temp = input.path.join(input.path.dirname(file), sideName());
    const made = yield* Effect.exit(
      was.type === "SymbolicLink"
        ? fs.symlink(new TextDecoder().decode(was.bytes), temp)
        : fs
            .writeFile(temp, was.bytes, { flag: "wx" })
            .pipe(Effect.andThen(fs.chmod(temp, was.mode & 0o777))),
    );
    if (Exit.isSuccess(made) && (yield* onTheWay(path))) {
      const ours =
        own === undefined ? Option.isNone(yield* info(file)) : same(yield* readEntry(file), own);
      if (ours && Exit.isSuccess(yield* Effect.exit(fs.rename(temp, file)))) return undefined;
    }
    yield* Effect.ignore(fs.remove(temp));
    return path;
  });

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
  const prepare = Effect.gen(function* () {
    for (const change of writes) {
      const folder = yield* holder(change.path);
      if (folder === undefined) return conflict([change.path]);
      const from = input.path.join(staged, change.path);
      const temp = input.path.join(folder, sideName());
      const noted: { readonly file: string; entry?: Entry } = { file: temp };
      temps.set(change.path, noted);
      const source = yield* info(from);
      const made = yield* Effect.exit(
        Option.isSome(source) && source.value.type === "SymbolicLink"
          ? fs.readLink(from).pipe(Effect.flatMap((target) => fs.symlink(target, temp)))
          : fs.copyFile(from, temp),
      );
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
      undo.push(putBack(change.path, was, undefined));
      // As Git does, a folder this empties goes too.
      for (let folder = parentOf(change.path); folder !== ""; folder = parentOf(folder)) {
        if (!(yield* rmdir(at(folder)))) break;
        undo.push(fs.makeDirectory(at(folder)).pipe(Effect.ignore, Effect.as(undefined)));
      }
    }

    for (const change of writes) {
      const temp = temps.get(change.path);
      if (temp?.entry === undefined) return yield* fail(change.path);
      const entry = temp.entry;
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
      const free =
        was === undefined
          ? Option.isNone(yield* info(at(change.path)))
          : same(yield* read(change.path), was);
      if (!free || Exit.isFailure(yield* Effect.exit(fs.rename(temp.file, at(change.path)))))
        return yield* fail(change.path);
      temps.delete(change.path);
      undo.push(
        was === undefined
          ? removeOwn(at(change.path), entry).pipe(
              Effect.map((gone) => (gone ? undefined : change.path)),
            )
          : putBack(change.path, was, entry),
      );
    }
    return { outcome: "written" } as const;
  });

  return yield* Effect.gen(function* () {
    const refused = yield* prepare;
    if (refused !== undefined) return refused;
    return yield* Effect.uninterruptible(commit);
  }).pipe(Effect.ensuring(dropTemps));
});
