// oxlint-disable effecttsgo/node-builtin-import -- `FileSystem` can't remove a folder only if it is empty.
import * as NodeFSP from "node:fs/promises";

import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  type AgentdFolderSyncStays,
  type FolderCopyFile,
} from "@t3tools/contracts/agentdFolderSync";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as IgnoreFile from "effect/IgnoreFile";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PathFilter from "effect/PathFilter";
import type * as PlatformError from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import {
  foldersAbove,
  isSyncedPath,
  openDocumentMarks,
  PARTIAL_PREFIX,
  staysOfName,
} from "./folderNames.ts";
import { makeFolderHeld } from "./folderHeld.ts";
import { RenameNew } from "./renameNew.ts";

// Reads and writes one folder's files, here and in the copy. No link on the way is ever followed.
// Another program can save at any moment, so a file is replaced only after it was moved out of its
// place and still is what the caller saw, a name is taken only by a call that fails if it is in use,
// and what was moved out is kept as it is: `folderHeld.ts` has the rest of its life.

export class FolderDiskError extends Schema.TaggedError<FolderDiskError>()("FolderDiskError", {
  reason: Schema.Literals([
    /** Not a place in the folder that may be used: a link, a folder, or a name no disk takes. */
    "refused",
    /** It isn't what the caller saw any more. */
    "changed",
    /** Open in another program. */
    "open",
    "denied",
    "disk_full",
  ]),
  path: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {}

export interface FolderScan {
  readonly files: ReadonlyMap<string, FolderCopyFile>;
  /** Folders that travel though nothing in them does. */
  readonly emptyFolders: ReadonlyArray<string>;
  /** What is there and isn't in `files`, but for junk. */
  readonly stays: ReadonlyArray<AgentdFolderSyncStays>;
  /** The `unreadable` files and folders that would travel, with what kept them from being read. */
  readonly unread: ReadonlyMap<string, FolderDiskError["reason"]>;
  readonly bytes: number;
  /** Whether a `.gitignore` of this folder leaves out a path that needn't exist. */
  readonly excludes: (path: string) => boolean;
}

export interface FolderScanLimits {
  readonly maxFiles: number;
  /** For all files together, without a limit when absent. */
  readonly maxBytes?: number;
  readonly maxFileBytes?: number;
  /** Ends what a write cut short left. Only while nothing else here writes in the folder. */
  readonly clearPartials?: boolean;
}

/** The most entries one side may have to be compared; far more than a first copy may hold. */
export const MAX_COMPARED_FILES = 50_000;

export type OverLimit = "too_many_files" | "too_large";

/** A file's content as it was read. */
interface Look {
  readonly bytes: Uint8Array;
  readonly hash: string;
  readonly mode: number;
}

type Keep<E> = (old: {
  readonly bytes: Uint8Array;
  readonly hash: string;
}) => Effect.Effect<void, E>;

/** Given for the person's own folder: keeps what is replaced, and minds open documents. */
export interface ReplaceOptions<E> {
  readonly keep: Keep<E>;
}

/** A new file on its way. */
const LEFT_NAME = new RegExp(
  `^${PARTIAL_PREFIX.replaceAll(".", "\\.")}[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$`,
);

/** Tells that a file changed while it was read. Whether it changed at all is told by its content. */
const stampOf = (info: FileSystem.File.Info) =>
  [
    info.dev,
    Option.getOrUndefined(info.ino),
    info.size,
    Option.getOrUndefined(info.mtime)?.getTime(),
  ].join(":");

const codeOf = (error: PlatformError.PlatformError) =>
  (error.reason.cause as NodeJS.ErrnoException | undefined)?.code;

const canTravel = (info: FileSystem.File.Info) =>
  info.type === "File" && Number(info.size) <= AGENTD_FOLDER_SYNC_MAX_BYTES;

const notThere = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

export type FolderDisk = Effect.Success<ReturnType<typeof makeFolderDisk>>;

/** `heldDir`: where the app keeps what it took out of its place in any folder. */
export const makeFolderDisk = Effect.fn("FolderDisk.make")(function* (heldDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const platform = yield* HostProcess.Platform;
  const renameNew = yield* RenameNew;

  const hashOf = (bytes: Uint8Array) => digest.digestHex(Digest.sha256, bytes);
  const at = (root: string, path: string) =>
    path === "" ? root : paths.join(root, ...path.split("/"));

  const failed = (path: string, reason: FolderDiskError["reason"], cause?: unknown) =>
    new FolderDiskError({ path, reason, ...(cause === undefined ? {} : { cause }) });

  /** `writable`: then Windows, denying access to a file, means that another program has it open. */
  const fromPlatform =
    (path: string, writable = false) =>
    (error: PlatformError.PlatformError) => {
      switch (codeOf(error)) {
        case "ENOSPC":
        case "EDQUOT":
          return failed(path, "disk_full", error);
        case "EBUSY":
        case "ETXTBSY":
          return failed(path, "open", error);
        case "EPERM":
        case "EACCES":
          return failed(path, writable && platform === "win32" ? "open" : "denied", error);
        case "ENOTDIR":
        case "EISDIR":
        case "ELOOP":
        case "ENAMETOOLONG":
        case "EINVAL":
          return failed(path, "refused", error);
        case "ENOENT":
        case "EEXIST":
          return failed(path, "changed", error);
        default:
          return failed(path, "denied", error);
      }
    };

  /** What is at a path itself, never what a link there points to. */
  const lookAt = (file: string, path: string) =>
    fs.lstat(file).pipe(
      Effect.asSome,
      Effect.catchIf(notThere, () => Effect.succeedNone),
      Effect.mapError(fromPlatform(path)),
    );

  /** Makes sure every folder above a path is one of this folder's own, making them when asked. */
  const enter = Effect.fn("FolderDisk.enter")(function* (
    root: string,
    folders: ReadonlyArray<string>,
    make: boolean,
  ) {
    for (const folder of ["", ...folders]) {
      const place = at(root, folder);
      let info = yield* lookAt(place, folder);
      if (Option.isNone(info) && make && folder !== "") {
        yield* fs.makeDirectory(place).pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "AlreadyExists",
            () => Effect.void,
          ),
          Effect.mapError(fromPlatform(folder)),
        );
        info = yield* lookAt(place, folder);
      }
      if (Option.isNone(info)) return yield* failed(folder, "changed");
      if (info.value.type !== "Directory") return yield* failed(folder, "refused");
    }
  });

  /** What a file holds now, wherever it is; null when there is none. */
  const readAt = Effect.fn("FolderDisk.readAt")(function* (file: string, path: string) {
    const info = yield* lookAt(file, path);
    if (Option.isNone(info)) return null;
    if (info.value.type !== "File") return yield* failed(path, "refused");
    if (!canTravel(info.value)) return yield* failed(path, "changed");
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(fromPlatform(path)));
    // Written to meanwhile, or no longer the same file.
    const after = yield* lookAt(file, path);
    const stamp = stampOf(info.value);
    if (Option.isNone(after) || after.value.type !== "File" || stampOf(after.value) !== stamp)
      return yield* failed(path, "changed");
    return { bytes, hash: yield* hashOf(bytes), mode: info.value.mode } satisfies Look;
  });
  const look = (root: string, path: string) => readAt(at(root, path), path);

  /** Fails unless the place still holds what `before` saw. */
  const stillAs = Effect.fn("FolderDisk.stillAs")(function* (
    root: string,
    path: string,
    before: Look | null,
  ) {
    yield* enter(root, foldersAbove(path), false);
    const now = yield* look(root, path);
    if ((now?.hash ?? null) !== (before?.hash ?? null)) return yield* failed(path, "changed");
  });

  const mindOpenDocument = Effect.fn("FolderDisk.mindOpenDocument")(function* (
    root: string,
    path: string,
  ) {
    const file = at(root, path);
    for (const mark of openDocumentMarks(paths.basename(file)))
      if (Option.isSome(yield* lookAt(paths.join(paths.dirname(file), mark), path)))
        return yield* failed(path, "open");
  });

  /**
   * A virus scanner holds a file for a moment, which is waited out; a document that is open stays
   * so for longer.
   */
  const throughShortLock = <A>(use: Effect.Effect<A, FolderDiskError>) =>
    use.pipe(
      Effect.retry({
        times: platform === "win32" ? 5 : 0,
        schedule: Schedule.spaced("100 millis"),
        while: (error) => error.reason === "open",
      }),
    );

  /** So a rename survives a power cut. Windows has no such call, and needs none. */
  const settle = (folder: string) =>
    platform === "win32"
      ? Effect.void
      : fs.open(folder, { flag: "r" }).pipe(
          Effect.flatMap((directory) => directory.sync),
          Effect.scoped,
          Effect.ignore,
        );

  const removeEmpty = (directory: string) =>
    Effect.promise(() =>
      NodeFSP.rmdir(directory).then(
        () => true,
        () => false,
      ),
    );
  const removeEmptyFolders = Effect.fn("FolderDisk.removeEmptyFolders")(function* (
    root: string,
    folders: ReadonlyArray<string>,
  ) {
    for (const folder of folders.toReversed()) if (!(yield* removeEmpty(at(root, folder)))) return;
  });

  /** Moves what is at `from` to a path where nothing is, and answers false when something is. */
  const moveNew = Effect.fn("FolderDisk.moveNew")(function* (
    from: string,
    root: string,
    path: string,
  ) {
    yield* enter(root, foldersAbove(path), false);
    const to = at(root, path);
    return yield* renameNew(paths.toNamespacedPath(from), paths.toNamespacedPath(to)).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        error.reason._tag === "AlreadyExists"
          ? Effect.succeed(false)
          : Effect.fail(fromPlatform(path)(error)),
      ),
    );
  });

  /** The same for a file, which can have both names for a moment. */
  const putNew = (from: string, root: string, path: string) =>
    fs.link(from, at(root, path)).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        error.reason._tag === "AlreadyExists"
          ? Effect.succeed(false)
          : // A disk without hard links.
            moveNew(from, root, path),
      ),
    );

  const partialBeside = (path: string) =>
    Effect.map(
      random.uuidV4(),
      (id) => `${path.slice(0, path.lastIndexOf("/") + 1)}${PARTIAL_PREFIX}${id}`,
    );

  /**
   * The same for a file that is held, or goes there: it has one name at any time, but on a disk
   * that knows only hard links.
   */
  const moveOut = (from: string, root: string, path: string) =>
    moveNew(from, root, path).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const info = yield* lookAt(from, path);
          // Some systems link what a link points to.
          if (Option.isNone(info) || info.value.type !== "File") return yield* error;
          if (!(yield* putNew(from, root, path))) return false;
          yield* fs.remove(from, { force: true }).pipe(Effect.ignore);
          return true;
        }),
      ),
    );

  const held = yield* makeFolderHeld(heldDir, {
    at,
    hashOf,
    failed,
    fromPlatform,
    lookAt,
    enter,
    moveOut,
    readAt,
    canTravel,
    stampOf,
    partialBeside,
    settle,
    removeEmpty,
  });

  /**
   * Takes a file that still is as `before` out of its place, then has `replace` put another there;
   * null deletes it. The file itself is held from then on. One that another program changed goes
   * back as it is, and fails as `changed`. Not cut short by a stop of the server, only by a crash,
   * which `held.finish` sees to.
   */
  const displace = Effect.fn("FolderDisk.displace")(function* (
    root: string,
    path: string,
    before: Look,
    replace: Effect.Effect<void, FolderDiskError> | null,
  ) {
    // Windows would let it be moved, though not written to.
    if (platform === "win32" && (before.mode & 0o200) === 0) return yield* failed(path, "denied");
    const old = yield* held.begin(root, path, before.hash);
    yield* Effect.gen(function* () {
      yield* stillAs(root, path, before);
      yield* throughShortLock(
        fs.rename(at(root, path), old.file).pipe(Effect.mapError(fromPlatform(path, true))),
      );
      yield* settle(paths.dirname(old.file));
      const now = yield* throughShortLock(readAt(old.file, path));
      if (now?.hash !== before.hash) return yield* failed(path, "changed");
      if (replace === null) return yield* held.end(old);
      yield* replace;
      // Else the next look finds that another is in its place.
      yield* held.end(old).pipe(Effect.ignore);
    }).pipe(Effect.onError(() => held.giveBack(old)));
  }, Effect.uninterruptible);

  /** Deletes the new files in one folder that a crash kept from their place. */
  const tidy = Effect.fn("FolderDisk.tidy")(function* (root: string, folder: string) {
    const above = folder === "" ? "" : `${folder}/`;
    yield* enter(root, folder === "" ? [] : [...foldersAbove(folder), folder], false);
    const entries = yield* fs
      .readDirectoryEntries(at(root, folder))
      .pipe(Effect.mapError(fromPlatform(folder)));
    for (const { name, type } of entries)
      if (type === "File" && LEFT_NAME.test(name))
        yield* fs.remove(at(root, above + name), { force: true }).pipe(Effect.ignore);
  });

  /**
   * Puts a file in its place. `expected` is the content it replaces, null for a new file; anything
   * else there now fails as `changed`. A file that already has the content is left as it is, and
   * the answer is false.
   */
  const write = Effect.fn("FolderDisk.write")(function* <E = never>(
    root: string,
    file: {
      readonly path: string;
      readonly bytes: Uint8Array;
      readonly hash: string;
      readonly expected: string | null;
      readonly executable?: boolean | undefined;
    },
    options?: ReplaceOptions<E>,
  ): Effect.fn.Return<boolean, FolderDiskError | E> {
    const { path, bytes, hash, expected } = file;
    if (!isSyncedPath(path) || (yield* hashOf(bytes)) !== hash)
      return yield* failed(path, "refused");
    yield* enter(root, foldersAbove(path), true);
    const before = yield* look(root, path);
    if (before?.hash === hash) return false;
    if ((before?.hash ?? null) !== expected) return yield* failed(path, "changed");
    if (before !== null && options !== undefined) {
      yield* mindOpenDocument(root, path);
      yield* options.keep(before);
    }
    const target = at(root, path);
    const partial = at(root, yield* partialBeside(path));
    yield* Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const handle = yield* fs.open(partial, { flag: "wx" });
          yield* handle.writeAll(bytes);
          if (platform !== "win32" && (before !== null || file.executable === true))
            yield* fs.chmod(partial, before === null ? 0o755 : before.mode & 0o777);
          yield* handle.sync;
        }),
      ).pipe(Effect.mapError(fromPlatform(path)));
      const put = Effect.gen(function* () {
        if (!(yield* putNew(partial, root, path))) return yield* failed(path, "changed");
        yield* settle(paths.dirname(target));
      });
      if (before !== null) return yield* displace(root, path, before, put);
      yield* stillAs(root, path, null);
      yield* put;
    }).pipe(Effect.ensuring(fs.remove(partial, { force: true }).pipe(Effect.ignore)));
    return true;
  });

  /**
   * Deletes a file that still has the expected content, and the folders it leaves empty. Answers
   * false when there is no such file any more.
   */
  const remove = Effect.fn("FolderDisk.remove")(function* <E = never>(
    root: string,
    path: string,
    expected: string,
    options?: ReplaceOptions<E>,
  ): Effect.fn.Return<boolean, FolderDiskError | E> {
    if (!isSyncedPath(path)) return yield* failed(path, "refused");
    const above = foldersAbove(path);
    const parent = yield* enter(root, above, false).pipe(Effect.result);
    // Its folder is gone, and so is the file.
    if (parent._tag === "Failure" && parent.failure.reason === "changed") {
      yield* enter(root, [], false);
      return false;
    }
    yield* Effect.fromResult(parent);
    const before = yield* look(root, path);
    if (before === null) return false;
    if (before.hash !== expected) return yield* failed(path, "changed");
    if (options !== undefined) {
      yield* mindOpenDocument(root, path);
      yield* options.keep(before);
    }
    yield* displace(root, path, before, null);
    yield* removeEmptyFolders(root, above);
    return true;
  });

  const makeFolder = Effect.fn("FolderDisk.makeFolder")(function* (root: string, path: string) {
    if (!isSyncedPath(path)) return yield* failed(path, "refused");
    yield* enter(root, [...foldersAbove(path), path], true);
  });

  /** A file's content, when it still is the one its hash names. */
  const read = Effect.fn("FolderDisk.read")(function* (
    root: string,
    path: string,
    expected: string,
  ) {
    if (!isSyncedPath(path)) return yield* failed(path, "refused");
    yield* enter(root, foldersAbove(path), false);
    const found = yield* look(root, path);
    if (found?.hash !== expected) return yield* failed(path, "changed");
    return found.bytes;
  });

  /** The file at a path as it is now; null when there is none. */
  const find = Effect.fn("FolderDisk.find")(function* (root: string, path: string) {
    if (!isSyncedPath(path)) return yield* failed(path, "refused");
    const parent = yield* enter(root, foldersAbove(path), false).pipe(Effect.result);
    if (parent._tag === "Failure") {
      if (parent.failure.reason === "changed") return null;
      return yield* parent.failure;
    }
    const found = yield* look(root, path);
    return found === null ? null : { hash: found.hash, size: found.bytes.length };
  });

  /**
   * Everything in the folder that travels, with each file's hash unless only the sizes are asked
   * for, and what doesn't travel with why. Never enters a link or what a rule leaves out.
   */
  const scan = Effect.fn("FolderDisk.scan")(function* (
    root: string,
    limits: FolderScanLimits,
    hashed = true,
  ): Effect.fn.Return<FolderScan | OverLimit, FolderDiskError> {
    const found: Array<{ readonly path: string; readonly info: FileSystem.File.Info }> = [];
    const stays: Array<AgentdFolderSyncStays> = [];
    const unread = new Map<string, FolderDiskError["reason"]>();
    /** Left alone until a later scan, and never taken for deleted. */
    const hold = (path: string, reason: FolderDiskError["reason"]) => {
      stays.push({ path, reason: "unreadable" });
      unread.set(path, reason);
    };
    const emptyFolders: Array<string> = [];
    const rulesOf = new Map<string, PathFilter.PathFilter>();
    const maxFileBytes = limits.maxFileBytes ?? AGENTD_FOLDER_SYNC_MAX_BYTES;
    let entriesSeen = 0;
    let bytes = 0;
    yield* enter(root, [], false);
    // Named, so that a file still out of its place isn't taken for one the person deleted.
    if (limits.clearPartials === true)
      for (const path of yield* held.finish(root)) hold(path, "denied");
    const pending = [{ folder: "", rules: PathFilter.empty }];
    while (pending.length > 0) {
      const { folder, rules: outer } = pending.pop()!;
      const inside = (name: string) => (folder === "" ? name : `${folder}/${name}`);
      const list = fs.readDirectoryEntries(at(root, folder)).pipe(Effect.result);
      let listed = yield* list;
      if (
        limits.clearPartials === true &&
        listed._tag === "Success" &&
        listed.success.some(({ name }) => LEFT_NAME.test(name))
      ) {
        yield* tidy(root, folder);
        listed = yield* list;
      }
      if (listed._tag === "Failure") {
        const error = fromPlatform(folder)(listed.failure);
        if (folder === "") return yield* error;
        hold(folder, error.reason);
        continue;
      }
      const entries = listed.success;
      let rules = outer;
      if (entries.some(({ name, type }) => name === ".gitignore" && type === "File")) {
        const text = yield* fs.readFileString(at(root, inside(".gitignore"))).pipe(Effect.result);
        if (text._tag === "Failure") {
          // Without its rules, something it leaves out could go.
          const error = fromPlatform(inside(".gitignore"))(text.failure);
          if (folder === "") return yield* error;
          hold(folder, error.reason);
          continue;
        }
        rules = PathFilter.concat(outer, IgnoreFile.gitignore(text.success, { scope: folder }));
      }
      rulesOf.set(folder, rules);
      let travels = 0;
      for (const { name, type } of entries) {
        const path = inside(name);
        const named = staysOfName(name);
        if (named !== undefined) {
          if (named.reason !== null) stays.push({ path, reason: named.reason });
          continue;
        }
        const directory = type === "Directory";
        if (PathFilter.excludes(rules, path, { directory })) {
          stays.push({ path, reason: "ignored" });
          continue;
        }
        if (type === "SymbolicLink") {
          stays.push({ path, reason: "link" });
          continue;
        }
        if (!isSyncedPath(path)) {
          stays.push({ path, reason: "name" });
          continue;
        }
        if (directory) {
          entriesSeen += 1;
          travels += 1;
          pending.push({ folder: path, rules });
        } else {
          // A socket or a device, which never travels.
          if (type !== "File") {
            stays.push({ path, reason: "unreadable" });
            continue;
          }
          const looked = yield* fs.lstat(at(root, path)).pipe(Effect.result);
          if (looked._tag === "Failure" || looked.success.type !== "File") {
            const failure = looked._tag === "Failure" ? looked.failure : null;
            hold(path, failure === null ? "changed" : fromPlatform(path)(failure).reason);
            continue;
          }
          const info = looked.success;
          const size = Number(info.size);
          bytes += size;
          if (limits.maxBytes !== undefined && bytes > limits.maxBytes) return "too_large";
          if (size > maxFileBytes) {
            stays.push({ path, reason: "large" });
            continue;
          }
          entriesSeen += 1;
          travels += 1;
          found.push({ path, info });
        }
        if (entriesSeen > limits.maxFiles) return "too_many_files";
      }
      if (travels === 0 && folder !== "") emptyFolders.push(folder);
    }
    const files = new Map<string, FolderCopyFile>();
    const readOne = Effect.fnUntraced(function* ({ path, info }: (typeof found)[number]) {
      // Locked by another program, or being written.
      const read = hashed
        ? yield* look(root, path).pipe(Effect.catch(({ reason }) => Effect.succeed(reason)))
        : { hash: "", bytes: { length: Number(info.size) } };
      if (read === null || typeof read === "string") {
        hold(path, read ?? "changed");
        return;
      }
      const executable = platform !== "win32" && (info.mode & 0o100) !== 0;
      files.set(path, {
        path,
        hash: read.hash,
        size: read.bytes.length,
        ...(executable ? { executable } : {}),
      });
    });
    // Each is held in memory while it is hashed, so the large ones go one at a time.
    const isLarge = ({ info }: (typeof found)[number]) => Number(info.size) > 4 * 1024 * 1024;
    yield* Effect.forEach(
      found.filter((each) => !isLarge(each)),
      readOne,
      { concurrency: 8, discard: true },
    );
    yield* Effect.forEach(found.filter(isLarge), readOne, { discard: true });
    return {
      files,
      emptyFolders,
      stays: stays.sort((a, b) => (a.path < b.path ? -1 : 1)),
      unread,
      bytes,
      excludes: (path) => {
        let rules = rulesOf.get("") ?? PathFilter.empty;
        for (const folder of foldersAbove(path)) {
          if (PathFilter.excludes(rules, folder, { directory: true })) return true;
          rules = rulesOf.get(folder) ?? rules;
        }
        return PathFilter.excludes(rules, path, { directory: false });
      },
    };
  });

  /** Whether the disk takes "a" and "A" for the same name, seen without writing to it. */
  const ignoresCase = Effect.fn("FolderDisk.ignoresCase")(function* (
    root: string,
    known: Iterable<string>,
  ) {
    for (const path of known) {
      const first = path.split("/")[0]!;
      const other = first === first.toUpperCase() ? first.toLowerCase() : first.toUpperCase();
      if (
        other === first ||
        !(yield* fs.exists(at(root, first)).pipe(Effect.orElseSucceed(() => false)))
      )
        continue;
      const names = yield* fs
        .readDirectory(root)
        .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
      if (names.includes(other)) return false;
      return yield* fs.exists(at(root, other)).pipe(Effect.orElseSucceed(() => false));
    }
    return platform === "win32" || platform === "darwin";
  });

  return { hashOf, write, remove, tidy, makeFolder, read, find, scan, ignoresCase, held };
});
