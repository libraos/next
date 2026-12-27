import { AgentdWorkspaceName } from "@t3tools/contracts/agentd";
import {
  AgentdFolderSyncId,
  AgentdFolderSyncSavedFile,
  AgentdFolderSyncTurn,
  AgentdFolderSyncWaitReason,
} from "@t3tools/contracts/agentdFolderSync";
import { EnvironmentId, NonNegativeInt, ProjectId } from "@t3tools/contracts/baseSchemas";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";

// What this computer keeps of each copied folder, in the app's own data: `state.json`, and under
// `old` the versions a save replaced, named by their content. A save is written down before its
// first file changes, so one that a crash cut short is known, and can be undone, after a restart.

const Hash = Schema.String;

export const StoredFile = Schema.Struct({
  ...AgentdFolderSyncSavedFile.fields,
  /** What was here before; null when there was no file. Its content is in `old`. */
  before: Schema.NullOr(Hash),
  beforeSize: NonNegativeInt,
  /** What the save put here; null when it deleted the file. */
  after: Schema.NullOr(Hash),
  /** While `writing`: this conflict's copy is made. Another program's file can have its content. */
  made: Schema.optionalKey(Schema.Boolean),
  /** An Undo is done with it. */
  settled: Schema.optionalKey(Schema.Boolean),
});
export type StoredFile = typeof StoredFile.Type;

export const StoredSave = Schema.Struct({
  saveId: Schema.String,
  savedAt: Schema.DateTimeUtcFromString,
  turns: Schema.Array(AgentdFolderSyncTurn),
  files: Schema.Array(StoredFile),
  /** `writing` until its last file is written. */
  state: Schema.Literals(["writing", "saved", "undone", "expired"]),
  /** An Undo's own changes: kept as long as others, and not shown. */
  undoes: Schema.optionalKey(Schema.String),
});
export type StoredSave = typeof StoredSave.Type;

/** The content a file has there, or had when it was deleted, and the turns that did it. */
const StoredChange = Schema.Struct({ hash: Hash, turns: Schema.Array(AgentdFolderSyncTurn) });

export const StoredFolder = Schema.Struct({
  version: Schema.Literal(1),
  folderId: AgentdFolderSyncId,
  /** The LibraOS account whose workspace has the copy. */
  account: Schema.String,
  projectId: ProjectId,
  /** The folder's real path. */
  root: Schema.String,
  /** Tells the folder from another one put in its place. */
  rootId: Schema.NullOr(Schema.String),
  workspace: AgentdWorkspaceName,
  environmentId: EnvironmentId,
  /** The id the copy is asked for by, made here. */
  copy: Schema.String,
  copyProjectId: Schema.NullOr(ProjectId),
  /** The first copy arrived in full. */
  whole: Schema.Boolean,
  /** The content both sides had last, by path. */
  base: Schema.Record(Schema.String, Hash),
  baseFolders: Schema.Array(Schema.String),
  /** The turns seen to have ended. */
  ended: Schema.Array(AgentdFolderSyncTurn),
  /** Whether an agent worked there when it was last heard from. */
  running: Schema.Boolean,
  /** Changed there and not yet saved here. */
  owed: Schema.Record(Schema.String, StoredChange),
  /** Changed there and kept there, as when something else has the place here: for its turns. */
  aside: Schema.optionalKey(Schema.Record(Schema.String, StoredChange)),
  /** Deleted there, waiting for an answer. */
  deletions: Schema.Record(Schema.String, StoredChange),
  saves: Schema.Array(StoredSave),
  waiting: Schema.NullOr(
    Schema.Struct({
      reason: AgentdFolderSyncWaitReason,
      files: Schema.Array(Schema.String),
      since: Schema.DateTimeUtcFromString,
    }),
  ),
  inStepAt: Schema.NullOr(Schema.DateTimeUtcFromString),
});
export type StoredFolder = typeof StoredFolder.Type;

const StoredFolderJson = Schema.fromJsonString(StoredFolder);
const decodeFolder = Schema.decodeEffect(StoredFolderJson);
const encodeFolder = Schema.encodeEffect(StoredFolderJson);

/** Old versions kept for one folder. Over it, the oldest saves can't be undone any more. */
export const MAX_OLD_BYTES = 500 * 1024 * 1024;
export const MAX_OLD_AGE = Duration.days(30);
export const MAX_SAVES = 50;

/** After an Undo the old versions are in the folder again. */
const needsOld = ({ state }: StoredSave) => state === "writing" || state === "saved";
const oldOf = (save: StoredSave) =>
  save.files.flatMap(({ before, beforeSize }) =>
    before === null ? [] : [[before, beforeSize] as const],
  );

/**
 * Which saves keep their old versions: the newest one always, others while they are recent and all
 * together stay under the bound. What it lets go is marked first, so no Undo is offered without
 * its files.
 */
export function boundSaves(
  saves: ReadonlyArray<StoredSave>,
  now: DateTime.Utc,
  maxBytes = MAX_OLD_BYTES,
): ReadonlyArray<StoredSave> {
  const oldest = DateTime.subtractDuration(now, MAX_OLD_AGE);
  const shown = saves.findLast(({ undoes }) => undoes === undefined)?.saveId;
  const held = new Map<string, number>();
  let bytes = 0;
  const bounded = saves.toReversed().flatMap((save) => {
    if (save.state === "undone") return [save];
    if (save.state === "writing" || (save.saveId === shown && needsOld(save))) {
      for (const [hash, size] of oldOf(save)) held.set(hash, size);
      bytes = [...held.values()].reduce((sum, size) => sum + size, 0);
      return [save];
    }
    if (needsOld(save) && DateTime.isGreaterThan(save.savedAt, oldest)) {
      const more = new Map(oldOf(save).filter(([hash]) => !held.has(hash)));
      const size = [...more.values()].reduce((sum, each) => sum + each, 0);
      if (bytes + size <= maxBytes) {
        for (const [hash, each] of more) held.set(hash, each);
        bytes += size;
        return [save];
      }
    }
    return save.undoes === undefined ? [{ ...save, state: "expired" as const }] : [];
  });
  // Newest first here: only the newest are listed at all.
  let listed = 0;
  return bounded.filter((save) => save.undoes !== undefined || ++listed <= MAX_SAVES).toReversed();
}

/** The disk has no room left, or the person's share of it. */
export const isDiskFull = (error: PlatformError.PlatformError) => {
  const { code } = (error.reason.cause ?? {}) as NodeJS.ErrnoException;
  return code === "ENOSPC" || code === "EDQUOT";
};

export class FolderStoreError extends Schema.TaggedError<FolderStoreError>()("FolderStoreError", {
  reason: Schema.Literals(["disk_full", "failed"]),
  cause: Schema.Defect(),
}) {}
const storeError = (cause: PlatformError.PlatformError | Schema.SchemaError) =>
  new FolderStoreError({
    reason: cause._tag === "PlatformError" && isDiskFull(cause) ? "disk_full" : "failed",
    cause,
  });

export type FolderStore = Effect.Success<typeof makeFolderStore>;

export const makeFolderStore = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const all = paths.join(stateDir, "folder-sync");
  const folderOf = (folderId: string) => paths.join(all, folderId);
  const stateOf = (folderId: string) => paths.join(folderOf(folderId), "state.json");
  const oldAt = (folderId: string, hash: string) => paths.join(folderOf(folderId), "old", hash);

  const read = Effect.fn("FolderStore.read")(
    function* (folderId: string) {
      return yield* decodeFolder(yield* fs.readFileString(stateOf(folderId)));
    },
    (effect, folderId) =>
      effect.pipe(
        Effect.asSome,
        // Left on disk: a newer version of the app may have written it.
        Effect.catch((cause) =>
          Effect.logWarning("The state of a copied folder could not be read", {
            folderId,
            cause,
          }).pipe(Effect.as(Option.none<StoredFolder>())),
        ),
      ),
  );

  const load = Effect.gen(function* () {
    const names = yield* fs
      .readDirectory(all)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const found = yield* Effect.forEach(names, read);
    return found.flatMap(Option.toArray);
  });

  const save = Effect.fn("FolderStore.save")(function* (folder: StoredFolder) {
    const contents = yield* encodeFolder(folder);
    yield* writeFileStringAtomically({ filePath: stateOf(folder.folderId), contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, paths),
    );
  }, Effect.mapError(storeError));

  /** Keeps a version before it is replaced, and answers only once it is on the disk. */
  const keepOld = Effect.fn("FolderStore.keepOld")(function* (
    folderId: string,
    old: { readonly bytes: Uint8Array; readonly hash: string },
  ) {
    const file = oldAt(folderId, old.hash);
    if (yield* fs.exists(file)) return;
    yield* fs.makeDirectory(paths.dirname(file), { recursive: true });
    const partial = `${file}.${yield* random.uuidV4()}`;
    yield* Effect.scoped(
      Effect.gen(function* () {
        const handle = yield* fs.open(partial, { flag: "wx", mode: 0o600 });
        yield* handle.writeAll(old.bytes);
        yield* handle.sync;
      }),
    ).pipe(
      Effect.andThen(fs.rename(partial, file)),
      Effect.onError(() => fs.remove(partial, { force: true }).pipe(Effect.ignore)),
    );
  }, Effect.mapError(storeError));

  const readOld = (folderId: string, hash: string) =>
    fs.readFile(oldAt(folderId, hash)).pipe(Effect.option);

  const hasOld = (folderId: string, hash: string) =>
    fs.exists(oldAt(folderId, hash)).pipe(Effect.orElseSucceed(() => false));

  /** Deletes the versions no save needs, once the state that says so is on the disk. */
  const dropUnneeded = Effect.fn("FolderStore.dropUnneeded")(
    function* (folder: StoredFolder) {
      const needed = new Set(
        folder.saves.filter(needsOld).flatMap((each) => oldOf(each).map(([hash]) => hash)),
      );
      const names = yield* fs.readDirectory(paths.join(folderOf(folder.folderId), "old"));
      yield* Effect.forEach(
        names.filter((name) => !needed.has(name)),
        (name) => fs.remove(oldAt(folder.folderId, name), { force: true }),
        { discard: true },
      );
    },
    (effect) => Effect.ignore(effect),
  );

  const forget = Effect.fn("FolderStore.forget")(
    (folderId: string) => fs.remove(folderOf(folderId), { recursive: true, force: true }),
    Effect.mapError(storeError),
  );

  return { load, save, keepOld, readOld, hasOld, dropUnneeded, forget };
});
