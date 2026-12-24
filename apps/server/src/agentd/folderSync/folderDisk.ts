// oxlint-disable effecttsgo/node-builtin-import -- `FileSystem` can't remove a folder only if it is empty.
import * as NodeFSP from "node:fs/promises";

import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  type AgentdFolderSyncStays,
  type FolderCopyFile,
} from "@t3tools/contracts";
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
  besidePath,
  foldersAbove,
  isSyncedPath,
  openDocumentMarks,
  PARTIAL_PREFIX,
  RECOVERED,
  staysOfName,
} from "./folderNames.ts";
import { RenameNew } from "./renameNew.ts";

// Reads and writes one folder's files, here and in the copy. No link on the way is ever followed.
// Another program can save at any moment, so a file is replaced only after it was moved aside and
// still is what the caller saw, a name is taken only by a call that fails if it is in use, and what
// is deleted is read once more after that.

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
  /** Ends what a write cut short left. Only while nothing else writes in the folder. */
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

/** A new file on its way, or with the hash of the old one behind it, the folder that holds that. */
const LEFT_NAME = new RegExp(
  `^${PARTIAL_PREFIX.replaceAll(".", "\\.")}[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}(?:-([0-9a-f]{64}))?$`,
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

const notThere = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

export type FolderDisk = Effect.Success<typeof makeFolderDisk>;

export const makeFolderDisk = Effect.gen(function* () {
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

  /** The file at a path as it is now; null when there is none. */
  const look = Effect.fn("FolderDisk.look")(function* (root: string, path: string) {
    const file = at(root, path);
    const info = yield* lookAt(file, path);
    if (Option.isNone(info)) return null;
    if (info.value.type !== "File") return yield* failed(path, "refused");
    if (Number(info.value.size) > AGENTD_FOLDER_SYNC_MAX_BYTES)
      return yield* failed(path, "changed");
    const bytes = yield* fs.readFile(file).pipe(Effect.mapError(fromPlatform(path)));
    // Written to meanwhile, or no longer the same file.
    const after = yield* lookAt(file, path);
    const stamp = stampOf(info.value);
    if (Option.isNone(after) || after.value.type !== "File" || stampOf(after.value) !== stamp)
      return yield* failed(path, "changed");
    return { bytes, hash: yield* hashOf(bytes), mode: info.value.mode } satisfies Look;
  });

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

  const removeEmptyFolders = Effect.fn("FolderDisk.removeEmptyFolders")(function* (
    root: string,
    folders: ReadonlyArray<string>,
  ) {
    for (const folder of folders.toReversed()) {
      const removed = yield* Effect.promise(() =>
        NodeFSP.rmdir(at(root, folder)).then(
          () => true,
          () => false,
        ),
      );
      if (!removed) return;
    }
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
   * Fails where `putNew` can't work, as on some disks without hard links: a file taken out of its
   * place there couldn't be given back.
   */
  const provePut = Effect.fn("FolderDisk.provePut")(function* (root: string, path: string) {
    const [from, to] = [yield* partialBeside(path), yield* partialBeside(path)];
    yield* fs.writeFile(at(root, from), new Uint8Array(0), { flag: "wx" }).pipe(
      Effect.mapError(fromPlatform(path)),
      Effect.andThen(putNew(at(root, from), root, to)),
      Effect.mapError(({ reason, cause }) => failed(path, reason, cause)),
      Effect.ensuring(
        Effect.forEach([from, to], (each) =>
          fs.remove(at(root, each), { force: true }).pipe(Effect.ignore),
        ),
      ),
    );
  });

  /**
   * Deletes a file that is out of its place if it has this content, and answers false if it has
   * another. A program that has it open can write to it until it is gone, so what it had at the end
   * is read after that, and is there again if it was an edit.
   */
  const letGo = Effect.fn("FolderDisk.letGo")(function* (root: string, path: string, hash: string) {
    const file = at(root, path);
    const last = yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs
          .open(file, { flag: "r" })
          .pipe(Effect.mapError(fromPlatform(path, true)));
        const now = yield* look(root, path);
        if (now?.hash !== hash) return null;
        yield* fs.remove(file).pipe(Effect.mapError(fromPlatform(path, true)));
        const chunks: Array<Uint8Array> = [];
        const next = handle.readAlloc(1024 * 1024);
        const end = yield* Effect.gen(function* () {
          for (let chunk = yield* next; Option.isSome(chunk); chunk = yield* next)
            chunks.push(chunk.value);
          return Buffer.concat(chunks);
        }).pipe(Effect.option);
        // When there is no telling, it is there again as it was.
        return {
          known: Option.isSome(end),
          bytes: Option.getOrElse(end, () => now.bytes),
          mode: now.mode & 0o777,
        };
      }),
    );
    if (last === null) return false;
    if (last.known && (yield* hashOf(last.bytes)) === hash) return true;
    const writeTo = (place: string) =>
      fs.writeFile(at(root, place), last.bytes, { flag: "wx", mode: last.mode });
    yield* writeTo(path).pipe(
      // Some disks keep the name until every program has closed the file.
      Effect.catch(() => writeTo(besidePath(path, 1, RECOVERED))),
      Effect.mapError(fromPlatform(path)),
    );
    return false;
  }, Effect.uninterruptible);

  /**
   * Ends what `displace` began, also after a crash: the file it holds goes back to its place. When
   * another is there by now, the old version isn't needed any more, and anything else is an edit
   * that is kept beside. Answers the paths that are still held.
   */
  const giveBack = Effect.fn("FolderDisk.giveBack")(function* (root: string, holder: string) {
    const above = holder.slice(0, holder.lastIndexOf("/") + 1);
    const old = holder.slice(-64);
    const hashAt = (path: string) =>
      throughShortLock(look(root, path)).pipe(
        Effect.map((found) => found?.hash),
        Effect.orElseSucceed(() => undefined),
      );
    const entries = yield* fs
      .readDirectoryEntries(at(root, holder))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<FileSystem.DirectoryEntry> => []));
    const stuck: Array<string> = [];
    for (const { name, type } of entries) {
      const path = above + name;
      // A link that took the file's place at the last moment: some systems link what it points to.
      const put = type === "File" ? putNew : moveNew;
      const held = at(root, `${holder}/${name}`);
      const returned = yield* Effect.gen(function* () {
        // It has its new name now, and this one only where that is a hard link.
        const unname = fs.remove(held, { force: true }).pipe(Effect.ignore);
        if (yield* put(held, root, path)) return yield* unname;
        const hash = yield* hashAt(`${holder}/${name}`);
        if (hash !== undefined && (hash === old || hash === (yield* hashAt(path)))) {
          const gone = yield* letGo(root, `${holder}/${name}`, hash).pipe(
            // Another program has it: a later look lets it go.
            Effect.orElseSucceed(() => true),
          );
          if (gone) return;
        }
        let attempt = 1;
        while (!(yield* put(held, root, besidePath(path, attempt, RECOVERED)))) attempt += 1;
        yield* unname;
      }).pipe(Effect.result);
      if (returned._tag === "Failure") stuck.push(path);
    }
    yield* removeEmptyFolders(root, [holder]);
    return stuck;
  });

  /**
   * Takes a file that still is as `before` out of its place and lets it go once `replace` is done;
   * null deletes it. A file that another program changed goes back as it is, and fails as
   * `changed`. Not cut short by a stop of the server, only by a crash, which `tidy` sees to.
   */
  const displace = Effect.fn("FolderDisk.displace")(function* (
    root: string,
    path: string,
    before: Look,
    replace: Effect.Effect<void, FolderDiskError> | null,
  ) {
    // Windows would let it be moved, though not written to.
    if (platform === "win32" && (before.mode & 0o200) === 0) return yield* failed(path, "denied");
    const slash = path.lastIndexOf("/") + 1;
    const holder = `${yield* partialBeside(path)}-${before.hash}`;
    const held = `${holder}/${path.slice(slash)}`;
    const ofPath = Effect.mapError(({ reason, cause }: FolderDiskError) =>
      failed(path, reason, cause),
    );
    const letOldGo = throughShortLock(letGo(root, held, before.hash)).pipe(ofPath);
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(at(root, holder)).pipe(Effect.mapError(fromPlatform(path)));
      yield* provePut(root, path);
      yield* stillAs(root, path, before);
      yield* throughShortLock(
        fs.rename(at(root, path), at(root, held)).pipe(Effect.mapError(fromPlatform(path, true))),
      );
      if (replace !== null) {
        const now = yield* throughShortLock(look(root, held)).pipe(ofPath);
        if (now?.hash !== before.hash) return yield* failed(path, "changed");
        yield* replace;
        // An edit that a program with the old one open made until now is kept beside.
        return yield* letOldGo.pipe(Effect.ignore);
      }
      if (!(yield* letOldGo)) return yield* failed(path, "changed");
    }).pipe(Effect.ensuring(giveBack(root, holder)), Effect.uninterruptible);
  });

  /** Ends what writes that a crash cut short left in one folder. Answers what is still held. */
  const tidy = Effect.fn("FolderDisk.tidy")(function* (root: string, folder: string) {
    const above = folder === "" ? "" : `${folder}/`;
    yield* enter(root, folder === "" ? [] : [...foldersAbove(folder), folder], false);
    const entries = yield* fs
      .readDirectoryEntries(at(root, folder))
      .pipe(Effect.mapError(fromPlatform(folder)));
    const stuck: Array<string> = [];
    for (const { name, type } of entries) {
      const left = LEFT_NAME.exec(name);
      if (left === null) continue;
      const path = above + name;
      if (left[1] !== undefined && type === "Directory")
        stuck.push(...(yield* giveBack(root, path)));
      else if (left[1] === undefined && type === "File")
        yield* fs.remove(at(root, path), { force: true }).pipe(Effect.ignore);
    }
    return stuck;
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
        for (const path of yield* tidy(root, folder)) hold(path, "denied");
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

  return { hashOf, write, remove, tidy, makeFolder, read, find, scan, ignoresCase };
});
