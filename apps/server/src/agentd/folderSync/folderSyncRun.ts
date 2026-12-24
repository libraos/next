import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  AGENTD_FOLDER_SYNC_MAX_FILES,
  type AgentdFolderSyncStatus,
  type AgentdFolderSyncStays,
  type AgentdFolderSyncTurn,
  type AgentdFolderSyncUndoInput,
  type AgentdFolderSyncWaitReason,
  type FolderCopyChange,
  type FolderCopyManifest,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";

import { type FolderCopyClient, FolderSyncStop } from "./folderCopyClient.ts";
import {
  type FolderDisk,
  type FolderDiskError,
  type FolderScan,
  MAX_COMPARED_FILES,
} from "./folderDisk.ts";
import { batchesOf, type Frame } from "./folderFrames.ts";
import { besidePath, foldCase, foldersAbove, isSyncedPath, staysOfName } from "./folderNames.ts";
import { type Plan, type PlanFile, planFolderSync } from "./folderPlan.ts";
import {
  boundSaves,
  type FolderStore,
  type FolderStoreError,
  type StoredFile,
  type StoredFolder,
  type StoredSave,
} from "./folderStore.ts";

// One sync of one folder, an Undo, and the answer to a deletion. The caller lets only one of them
// run at a time for a folder. Every step can be cut short: the state says what is done only after
// it is, and what was done but isn't said is found again by content.

/** A copied folder as this server holds it: what is stored, and what the last look showed. */
export interface OpenFolder {
  record: StoredFolder;
  status: AgentdFolderSyncStatus;
  stays: ReadonlyArray<AgentdFolderSyncStays>;
  staysThere: ReadonlyArray<AgentdFolderSyncStays>;
  /** The activity the last look at the copy saw. */
  seen: string | null;
  /** The last sync could compare both sides, so the workspace answers. */
  reached: boolean;
  /** Its watcher hears at once when a turn there ends. */
  following: boolean;
}

export interface SyncOutcome {
  /** Everything that changed here is there. */
  readonly sent: boolean;
  /** The copy could be compared and nothing kept a file from going there but the file itself. */
  readonly through: boolean;
}

/** Another program can change files while a sync runs; what is left then waits for the next one. */
const MAX_PASSES = 3;

const mergeTurns = (
  ...lists: ReadonlyArray<ReadonlyArray<AgentdFolderSyncTurn>>
): ReadonlyArray<AgentdFolderSyncTurn> => [
  ...new Map(lists.flat().map((turn) => [turn.runId, turn])).values(),
];

/** Whether a save goes on with the one before it: a file was open, or the server stopped midway. */
const isSameReply = (last: StoredSave, next: StoredSave) =>
  last.state === "saved" &&
  next.undoes === undefined &&
  next.turns.length > 0 &&
  next.turns.map(({ runId }) => runId).join() === last.turns.map(({ runId }) => runId).join() &&
  // A deletion the person agreed to is undone by itself.
  [...last.files, ...next.files].every(
    ({ change, settled }) => change !== "deleted" && settled !== true,
  );
const joinSaves = (last: StoredSave, next: StoredSave): StoredSave => {
  const files = new Map(last.files.map((file) => [file.path, file]));
  for (const file of next.files) {
    const first = files.get(file.path);
    // Undo goes back to before the reply, not to between its two parts.
    files.set(
      file.path,
      first === undefined
        ? file
        : { ...first, after: file.after, change: first.before === null ? first.change : "changed" },
    );
  }
  return { ...last, savedAt: next.savedAt, files: [...files.values()] };
};

type Waits = Map<string, AgentdFolderSyncWaitReason>;
const WAITS_FIRST: ReadonlyArray<AgentdFolderSyncWaitReason> = [
  "disk_full",
  "workspace_disk_full",
  "file_open",
  "file_denied",
  "too_large",
  "failed",
];

/** What the workspace says it has, without what no name of it may be used here. */
const sideThere = (manifest: FolderCopyManifest) => {
  const files = new Map<string, FolderCopyManifest["files"][number]>();
  const refused: Array<AgentdFolderSyncStays> = [];
  for (const file of manifest.files) {
    if (!isSyncedPath(file.path)) {
      const reason = file.path.split("/").flatMap((name) => staysOfName(name)?.reason ?? [])[0];
      refused.push({ path: file.path, reason: reason ?? "name" });
    } else if (file.size > AGENTD_FOLDER_SYNC_MAX_BYTES)
      refused.push({ path: file.path, reason: "large" });
    else files.set(file.path, file);
  }
  return {
    files,
    emptyFolders: manifest.emptyFolders.filter(isSyncedPath),
    stays: [...manifest.stays, ...refused],
  };
};

export type FolderSyncRun = Effect.Success<ReturnType<typeof makeFolderSyncRun>>;

export const makeFolderSyncRun = Effect.fn("FolderSyncRun.make")(function* (services: {
  readonly disk: FolderDisk;
  readonly store: FolderStore;
  readonly client: FolderCopyClient;
  /** Tells whoever follows the folder. */
  readonly changed: (folder: OpenFolder) => Effect.Effect<void>;
  /** Tells of the status alone, as often as it changes on the way. */
  readonly moving: (folder: OpenFolder) => Effect.Effect<void>;
}) {
  const { disk, store, client, changed, moving } = services;
  const fs = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;

  /** Stores the state, then tells of it. */
  const commit = Effect.fnUntraced(function* (
    folder: OpenFolder,
    change: Partial<StoredFolder>,
  ): Effect.fn.Return<void, FolderStoreError> {
    folder.record = { ...folder.record, ...change };
    yield* store.save(folder.record);
    yield* changed(folder);
  });

  const show = Effect.fnUntraced(function* (folder: OpenFolder, status: AgentdFolderSyncStatus) {
    folder.status = status;
    yield* moving(folder);
  });

  /** The folder's own mark, or a stop when it isn't where it was. */
  const rootIdOf = Effect.fn("FolderSyncRun.rootIdOf")(function* (root: string) {
    const found = yield* Effect.all([fs.realPath(root), fs.lstat(root)]).pipe(Effect.option);
    if (Option.isNone(found)) return yield* new FolderSyncStop({ reason: "folder_missing" });
    const [real, info] = found.value;
    if (real !== root || info.type !== "Directory")
      return yield* new FolderSyncStop({ reason: "folder_missing" });
    return Option.match(info.ino, { onNone: () => null, onSome: String });
  });

  const replaceSave = (saves: ReadonlyArray<StoredSave>, next: StoredSave) =>
    saves.map((save) => (save.saveId === next.saveId ? next : save));

  /** Takes a finished save into the state, lets old versions go that are over the bound. */
  const finishSave = Effect.fn("FolderSyncRun.finishSave")(function* (
    folder: OpenFolder,
    save: StoredSave,
    change: Partial<StoredFolder> = {},
  ) {
    const current = change.saves ?? folder.record.saves;
    const others = current.filter(({ saveId }) => saveId !== save.saveId);
    const last = others.findLast(({ undoes }) => undoes === undefined);
    const saves =
      save.files.length === 0
        ? others
        : last !== undefined && isSameReply(last, save)
          ? replaceSave(others, joinSaves(last, save))
          : replaceSave(current, { ...save, state: "saved" });
    yield* commit(folder, { ...change, saves: boundSaves(saves, yield* DateTime.now) });
    yield* store.dropUnneeded(folder.record);
  });

  /** Ends the write a crash cut short: its file goes back, and the new one that isn't there goes. */
  const giveBack = Effect.fn("FolderSyncRun.giveBack")(
    function* (folder: OpenFolder) {
      const { root, saves } = folder.record;
      const files = saves.flatMap((save) => (save.state === "writing" ? save.files : []));
      if (files.length === 0) return;
      yield* rootIdOf(root);
      yield* disk.held.finish(root);
      const above = new Set(files.map(({ path }) => foldersAbove(path).at(-1) ?? ""));
      for (const each of above) yield* disk.tidy(root, each).pipe(Effect.ignore);
    },
    (effect) => Effect.ignore(effect),
  );

  /** A save that a crash cut short holds the files it got to. */
  const settleWriting = Effect.fn("FolderSyncRun.settleWriting")(function* (folder: OpenFolder) {
    yield* giveBack(folder);
    for (const save of folder.record.saves) {
      if (save.state !== "writing") continue;
      const files: Array<StoredFile> = [];
      for (const file of save.files) {
        const { path, before, after } = file;
        const found = yield* disk.find(folder.record.root, path).pipe(Effect.result);
        const here = found._tag === "Failure" ? undefined : (found.success?.hash ?? null);
        if (here === before) continue;
        // Changed again since, or unreadable: a kept old version tells that it was replaced.
        if (
          here === after ||
          (before !== null && (yield* store.hasOld(folder.record.folderId, before)))
        )
          files.push(file);
      }
      yield* finishSave(folder, { ...save, files });
    }
  });

  /**
   * Makes changes to the folder as one save: written down first, then file by file, each old
   * version kept before it goes. Answers which were made, and why the others were not.
   */
  const applySave = Effect.fn("FolderSyncRun.applySave")(function* <E>(
    folder: OpenFolder,
    save: Pick<StoredSave, "turns" | "files" | "undoes">,
    /** The new content of files, by their path here; one that isn't there any more is left out. */
    contentsOf: (
      files: ReadonlyArray<StoredFile>,
    ) => Effect.Effect<ReadonlyMap<string, Uint8Array>, E>,
    options: {
      readonly sizeOf: (file: StoredFile) => number;
      readonly executable?: (file: StoredFile) => boolean;
      readonly step: (done: number) => Effect.Effect<void>;
    },
  ) {
    const { folderId, root } = folder.record;
    const writing: StoredSave = {
      ...save,
      saveId: yield* random.uuidV4(),
      savedAt: yield* DateTime.now,
      state: "writing",
    };
    yield* commit(folder, { saves: [...folder.record.saves, writing] });
    const done: Array<StoredFile> = [];
    const failures = new Map<string, FolderDiskError["reason"]>();
    const keep = {
      keep: (old: Parameters<FolderStore["keepOld"]>[1]) => store.keepOld(folderId, old),
    };
    const work = Effect.gen(function* () {
      for (const files of batchesOf(save.files, options.sizeOf)) {
        const writes = files.filter(({ after }) => after !== null);
        const contents = writes.length === 0 ? new Map() : yield* contentsOf(writes);
        for (const file of files) {
          const { path, before, after } = file;
          const bytes: Uint8Array | undefined = after === null ? undefined : contents.get(path);
          if (after !== null && bytes === undefined) {
            failures.set(path, "changed");
            continue;
          }
          const made = yield* (
            after === null
              ? disk.remove(root, path, before!, keep)
              : disk.write(
                  root,
                  {
                    path,
                    bytes: bytes!,
                    hash: after,
                    expected: before,
                    executable: options.executable?.(file),
                  },
                  keep,
                )
          ).pipe(Effect.result);
          if (made._tag === "Success") done.push(file);
          else if (made.failure._tag === "FolderDiskError") failures.set(path, made.failure.reason);
          else if (made.failure.reason === "disk_full") failures.set(path, "disk_full");
          else return yield* made.failure;
          // Nothing larger will fit either, and what is on the disk is whole.
          if (failures.get(path) === "disk_full") return;
        }
        yield* options.step(done.length);
      }
    });
    const ended = yield* work.pipe(Effect.result);
    return { save: { ...writing, files: done }, failures, ended };
  });

  const besideFor = (
    path: string,
    hash: string,
    mine: FolderScan,
    taken: ReadonlySet<string>,
  ): { readonly path: string; readonly made: boolean } => {
    for (let attempt = 1; ; attempt += 1) {
      const candidate = besidePath(path, attempt);
      // A sync that was cut short put it there already.
      if (mine.files.get(candidate)?.hash === hash) return { path: candidate, made: true };
      if (!taken.has(foldCase(candidate))) return { path: candidate, made: false };
    }
  };

  const pass = Effect.fn("FolderSyncRun.pass")(function* (folder: OpenFolder) {
    const { root } = folder.record;
    const rootId = yield* rootIdOf(root);
    yield* settleWriting(folder);
    yield* show(folder, { state: "syncing", step: "checking", files: 0, filesDone: 0 });
    folder.reached = false;
    const manifest = yield* client.manifest(folder.record);
    folder.seen = manifest.activity.version;
    const mine = yield* disk.scan(root, { maxFiles: MAX_COMPARED_FILES, clearPartials: true }).pipe(
      Effect.mapError(
        (cause) =>
          new FolderSyncStop({
            reason: cause.reason === "denied" ? "file_denied" : "folder_missing",
            cause,
          }),
      ),
    );
    if (typeof mine === "string") return yield* new FolderSyncStop({ reason: "too_many_files" });
    const theirs = sideThere(manifest);

    // Another folder is in its place, as when a drive isn't connected or a backup came back. What
    // isn't in this one wasn't deleted by the person, so nothing is told apart as deleted.
    const replaced = folder.record.rootId !== rootId;
    if (replaced && mine.files.size === 0 && Object.keys(folder.record.base).length > 0)
      return yield* new FolderSyncStop({ reason: "folder_missing" });
    const base = new Map(replaced ? [] : Object.entries(folder.record.base));

    const plan: Plan = planFolderSync({
      here: {
        files: mine.files,
        emptyFolders: mine.emptyFolders,
        stays: mine.stays.map(({ path }) => path),
        excludes: mine.excludes,
        ignoresCase: yield* disk.ignoresCase(root, [...mine.files.keys(), ...mine.emptyFolders]),
      },
      there: { ...theirs, stays: theirs.stays.map(({ path }) => path) },
      base,
      baseFolders: new Set(replaced ? [] : folder.record.baseFolders),
      maxBytes: AGENTD_FOLDER_SYNC_MAX_BYTES,
      maxFiles: AGENTD_FOLDER_SYNC_MAX_FILES,
    });
    const named = (paths: ReadonlyArray<string>, reason: AgentdFolderSyncStays["reason"]) =>
      paths.map((path) => ({ path, reason }));
    folder.stays = [
      ...mine.stays,
      ...named(plan.laterHere, "large"),
      ...named(plan.clashHere, "name"),
    ];
    folder.staysThere = [
      ...theirs.stays,
      ...named(plan.laterThere, "large"),
      ...named(plan.clashThere, "name"),
      ...named(plan.excludedThere, "ignored"),
    ];

    const waits: Waits = new Map();
    /** Changed while this ran: the next pass sees them as they are now. */
    const moved = new Set<string>();
    for (const [path, reason] of mine.unread) {
      if (!base.has(path) && !theirs.files.has(path)) continue;
      waits.set(path, reason === "open" || reason === "changed" ? "file_open" : "file_denied");
    }

    const allRead = waits.size === 0;
    // Some program still had the file open that a save took. What it wrote is safe, and comes back.
    for (const path of disk.held.editedIn(root)) if (!waits.has(path)) waits.set(path, "file_open");

    const { activity } = manifest;
    if (activity.running) {
      yield* commit(folder, { running: true });
      const unsent =
        plan.send.length + plan.remove.length + plan.beside.length + plan.laterHere.length;
      return {
        waits,
        running: true,
        moved,
        again: false,
        sent: unsent === 0 && allRead,
        through: false,
      };
    }

    const seenTurns = new Set(folder.record.ended.map(({ runId }) => runId));
    const newTurns = activity.ended.filter(({ runId }) => !seenTurns.has(runId));
    /** Which turns made each change: a file that waits keeps its own while others end. */
    const turnsFor = (
      before: StoredFolder["owed"],
      changes: ReadonlyArray<{ readonly path: string; readonly hash: string }>,
    ): StoredFolder["owed"] =>
      Object.fromEntries(
        changes.map(({ path, hash }) => {
          const known = before[path];
          if (known?.hash === hash) return [path, known];
          return [path, { hash, turns: mergeTurns(known?.turns ?? [], newTurns) }];
        }),
      );
    for (const { path, hash } of plan.agree) base.set(path, hash);
    for (const path of plan.gone) base.delete(path);
    const incoming = [...plan.save, ...plan.beside];
    const folders = new Set(
      [mine, theirs].flatMap((side) => [
        ...[...side.files.keys(), ...side.emptyFolders].flatMap(foldersAbove),
        ...side.emptyFolders,
      ]),
    );
    const known = () => ({ base: Object.fromEntries(base), rootId });
    yield* commit(folder, {
      ...known(),
      baseFolders: [...folders].sort(),
      ended: activity.ended,
      running: false,
      owed: turnsFor(folder.record.owed, [
        ...incoming,
        ...plan.laterThere.map((path) => ({ path, hash: theirs.files.get(path)?.hash ?? "" })),
      ]),
      deletions: turnsFor(folder.record.deletions, plan.ask),
    });

    if (incoming.length > 0) {
      const taken = new Set(
        [
          ...mine.files.keys(),
          ...theirs.files.keys(),
          ...mine.emptyFolders,
          ...folder.stays.map(({ path }) => path),
          ...plan.save.map(({ path }) => path),
        ].map(foldCase),
      );
      /** The path there of each file, by its path here. */
      const from = new Map<string, PlanFile & { readonly path: string }>();
      const files: Array<StoredFile> = plan.save.map(({ path, hash, expected }) => ({
        path,
        change: expected === null ? "new" : "changed",
        before: expected,
        beforeSize: mine.files.get(path)?.size ?? 0,
        after: hash,
      }));
      for (const move of plan.save) from.set(move.path, move);
      for (const move of plan.beside) {
        const place = besideFor(move.path, move.hash, mine, taken);
        if (place.made) {
          base.set(move.path, move.hash);
          continue;
        }
        taken.add(foldCase(place.path));
        from.set(place.path, move);
        files.push({
          path: place.path,
          change: "beside",
          of: move.path,
          before: null,
          beforeSize: 0,
          after: move.hash,
        });
      }
      const turnsOf = (saved: ReadonlyArray<StoredFile>) => {
        const all = mergeTurns(
          ...saved.map(({ path }) => folder.record.owed[from.get(path)!.path]?.turns ?? []),
        );
        // In the order they ended.
        const order = new Map(activity.ended.map(({ runId }, index) => [runId, index]));
        return all.toSorted((a, b) => (order.get(a.runId) ?? -1) - (order.get(b.runId) ?? -1));
      };
      const progress = (filesDone: number) =>
        show(folder, { state: "syncing", step: "to_computer", files: files.length, filesDone });
      yield* progress(0);
      const { save, failures, ended } = yield* applySave(
        folder,
        { turns: turnsOf(files), files },
        (wanted) =>
          client
            .read(
              folder.record,
              wanted.map(({ path }) => {
                const move = from.get(path)!;
                return { path: move.path, hash: move.hash, size: move.size };
              }),
            )
            .pipe(
              Effect.map(
                (contents) =>
                  new Map(
                    wanted.flatMap(({ path }) => {
                      const bytes = contents.get(from.get(path)!.path);
                      return bytes === undefined ? [] : [[path, bytes] as const];
                    }),
                  ),
              ),
            ),
        {
          sizeOf: ({ path }) => from.get(path)!.size,
          executable: ({ path }) => theirs.files.get(from.get(path)!.path)?.executable === true,
          step: progress,
        },
      );
      const saved = new Set(save.files.map(({ path }) => from.get(path)!.path));
      for (const { path, after } of save.files) base.set(from.get(path)!.path, after!);
      yield* finishSave(
        folder,
        { ...save, turns: turnsOf(save.files) },
        {
          ...known(),
          owed: Object.fromEntries(
            Object.entries(folder.record.owed).filter(([path]) => !saved.has(path)),
          ),
        },
      );
      yield* Effect.fromResult(ended);
      for (const { path } of files) {
        const reason = failures.get(path);
        const there = from.get(path)!.path;
        if (reason === "open") waits.set(there, "file_open");
        else if (reason === "denied") waits.set(there, "file_denied");
        else if (reason === "changed") moved.add(there);
        else if (reason === "refused")
          folder.staysThere = [...folder.staysThere, { path: there, reason: "name" }];
        // It ended the save, so it is about every file that isn't saved yet.
        else if ([...failures.values()].includes("disk_full") && !saved.has(there))
          waits.set(there, "disk_full");
      }
    }
    for (const path of plan.foldersHere) yield* disk.makeFolder(root, path).pipe(Effect.ignore);

    // What went beside, and the version here of that file, go with the next pass.
    let sent = allRead && plan.beside.length === 0;
    let through = true;
    // The copy has an older version of these; one that is new here is only named as staying.
    for (const path of plan.laterHere)
      if (theirs.files.has(path)) {
        sent = false;
        waits.set(path, "too_large");
      }
    const total = plan.send.length + plan.remove.length;
    let filesDone = 0;
    const deliver = Effect.fnUntraced(function* (changes: ReadonlyArray<Frame<FolderCopyChange>>) {
      if (changes.length === 0) return;
      const results = yield* client.receive(folder.record, changes);
      for (const [index, { head }] of changes.entries()) {
        const { path } = head;
        const result = results[index]!;
        if (head.kind === "folder") continue;
        if (result === "done") {
          filesDone += 1;
          if (head.kind === "write") base.set(path, head.hash);
          else base.delete(path);
          continue;
        }
        sent = false;
        if (result === "changed" || result === "running") moved.add(path);
        else if (result === "refused") folder.stays = [...folder.stays, { path, reason: "name" }];
        else {
          through = false;
          waits.set(path, result === "disk_full" ? "workspace_disk_full" : "failed");
        }
      }
      yield* show(folder, { state: "syncing", step: "to_cloud", files: total, filesDone });
    });
    const push = Effect.gen(function* () {
      if (total > 0)
        yield* show(folder, { state: "syncing", step: "to_cloud", files: total, filesDone });
      // First, as a folder here can stand where a file was.
      for (const batch of batchesOf(plan.remove))
        yield* deliver(
          batch.map(({ path, expected }) => ({
            head: { kind: "delete", path, expected },
            bytes: new Uint8Array(0),
          })),
        );
      for (const batch of batchesOf(plan.send, ({ size }) => size)) {
        const frames: Array<Frame<FolderCopyChange>> = [];
        for (const { path, hash, size, expected } of batch) {
          const read = yield* disk.read(root, path, hash).pipe(Effect.result);
          if (read._tag === "Failure") {
            sent = false;
            const { reason } = read.failure;
            if (reason === "changed" || reason === "refused") moved.add(path);
            else waits.set(path, reason === "open" ? "file_open" : "file_denied");
            continue;
          }
          const executable = mine.files.get(path)?.executable === true;
          frames.push({
            head: {
              kind: "write",
              path,
              hash,
              size,
              expected,
              ...(executable ? { executable } : {}),
            },
            bytes: read.success,
          });
        }
        yield* deliver(frames);
        if ([...waits.values()].includes("workspace_disk_full")) break;
      }
      for (const batch of batchesOf(plan.foldersThere))
        yield* deliver(
          batch.map((path) => ({ head: { kind: "folder", path }, bytes: new Uint8Array(0) })),
        );
    });
    const pushed = yield* push.pipe(Effect.result);
    yield* commit(folder, known());
    yield* Effect.fromResult(pushed);
    const again =
      moved.size > 0 ||
      plan.beside.length > 0 ||
      (plan.laterHere.length > 0 && plan.send.length > 0);
    return { waits, running: false, moved, again, sent, through };
  });

  const waitFor = Effect.fn("FolderSyncRun.waitFor")(function* (
    folder: OpenFolder,
    reason: AgentdFolderSyncWaitReason,
    files: ReadonlyArray<string>,
  ) {
    const before = folder.record.waiting;
    const since = before?.reason === reason ? before.since : yield* DateTime.now;
    const waiting = { reason, files, since };
    folder.status = { state: "waiting", ...waiting };
    // A full disk can't take the state either; it is right in memory.
    // Without the copy there is no telling what an agent deleted: the folder here is whole.
    const change = reason === "copy_missing" ? { waiting, deletions: {} } : { waiting };
    yield* commit(folder, change).pipe(Effect.catch(() => changed(folder)));
  });

  /** An agent began to work in the copy. */
  const noteRunning = Effect.fn("FolderSyncRun.noteRunning")(function* (folder: OpenFolder) {
    folder.record = { ...folder.record, running: true };
    yield* waitFor(folder, "turn_running", []);
  });

  /** Compares both sides and moves what each lacks, then says how the folder is. */
  const sync = Effect.fn("FolderSyncRun.sync")(function* (
    folder: OpenFolder,
    options: {
      /** Nobody asked: a workspace that sleeps with nothing left to save isn't worth a word. */
      readonly quiet: boolean;
    },
  ) {
    const before = folder.status;
    const known = folder.record;
    return yield* Effect.gen(function* () {
      for (let round = 1; ; round += 1) {
        const result = yield* pass(folder);
        const { waits, moved, again, running, sent, through } = result;
        if (again && round < MAX_PASSES) continue;
        // Something keeps writing to them.
        for (const path of moved) waits.set(path, "file_open");
        const reason = running
          ? ("turn_running" as const)
          : WAITS_FIRST.find((each) => [...waits.values()].includes(each));
        if (reason !== undefined)
          yield* waitFor(
            folder,
            reason,
            [...waits].flatMap(([path, each]) => (each === reason ? [path] : [])).sort(),
          );
        else {
          folder.status = { state: "in_step" };
          yield* commit(folder, { waiting: null, inStepAt: yield* DateTime.now });
        }
        folder.reached = true;
        return { sent, through } satisfies SyncOutcome;
      }
    }).pipe(
      Effect.catch((error) =>
        Effect.gen(function* () {
          const outcome = { sent: false, through: false } satisfies SyncOutcome;
          const asleep =
            error._tag === "FolderSyncStop" && error.reason === "workspace_unreachable";
          const settled =
            known.waiting === null && !known.running && Object.keys(known.owed).length === 0;
          if (asleep && options.quiet && settled && before.state === "in_step") {
            yield* show(folder, before);
            return outcome;
          }
          if (error.reason === "failed")
            yield* Effect.logWarning("A copied folder could not be brought in step", {
              folderId: folder.record.folderId,
              cause: error,
            });
          yield* waitFor(folder, error.reason, []);
          return outcome;
        }),
      ),
      // The caller went away midway: what is done is found again by content.
      Effect.onInterrupt(() => show(folder, before)),
    );
  });

  const undo = Effect.fn("FolderSyncRun.undo")(function* (
    folder: OpenFolder,
    input: AgentdFolderSyncUndoInput,
  ) {
    const { root, folderId } = folder.record;
    yield* rootIdOf(root);
    yield* settleWriting(folder);
    const save = folder.record.saves.find(
      ({ saveId, undoes }) => saveId === input.saveId && undoes === undefined,
    );
    if (save === undefined) return { kind: "not_found" } as const;
    if (save.state === "undone")
      return { kind: "undone", files: [], left: [], waiting: [], full: false } as const;
    const open = save.files.filter(({ settled }) => settled !== true);
    for (const { before } of open)
      if (save.state === "expired" || (before !== null && !(yield* store.hasOld(folderId, before))))
        return { kind: "expired" } as const;

    const back: Array<string> = [];
    const waiting: Array<string> = [];
    const edited: Array<string> = [];
    const versions: Array<string> = [];
    const files: Array<StoredFile> = [];
    const sizes = new Map<string, number>();
    for (const file of open) {
      const found = yield* disk.find(root, file.path).pipe(Effect.result);
      if (found._tag === "Failure") {
        waiting.push(file.path);
        continue;
      }
      const here = found.success?.hash ?? null;
      // An Undo that was cut short got to it.
      if (here === file.before) {
        back.push(file.path);
        continue;
      }
      if (here !== file.after) {
        edited.push(file.path);
        versions.push(`${here} ${file.path}`);
        if (input.edited !== "replace") continue;
      }
      sizes.set(file.path, file.beforeSize);
      files.push({
        path: file.path,
        change: file.before === null ? "deleted" : here === null ? "new" : "changed",
        before: here,
        beforeSize: found.success?.size ?? 0,
        after: file.before,
      });
    }
    // The answer holds for what the question showed: an edit made since is asked about again.
    const asked = yield* disk.hashOf(new TextEncoder().encode(versions.join("\n")));
    if (edited.length > 0 && (input.edited === "ask" || input.asked !== asked))
      return { kind: "asks", edited, asked } as const;

    const applied = yield* applySave(
      folder,
      { turns: [], undoes: save.saveId, files },
      (wanted) =>
        Effect.forEach(wanted, ({ path, after }) =>
          store
            .readOld(folderId, after!)
            .pipe(Effect.map(Option.map((bytes) => [path, bytes] as const))),
        ).pipe(Effect.map((all) => new Map(all.flatMap(Option.toArray)))),
      { sizeOf: ({ path }) => sizes.get(path) ?? 0, step: () => Effect.void },
    );
    for (const { path } of applied.save.files) back.push(path);
    const done = new Set([...back, ...(input.edited === "leave" ? edited : [])]);
    for (const { path } of files) if (!done.has(path)) waiting.push(path);
    const settledFiles = save.files.map((file) =>
      done.has(file.path) ? { ...file, settled: true } : file,
    );
    yield* finishSave(folder, applied.save, {
      saves: replaceSave(folder.record.saves, {
        ...save,
        files: settledFiles,
        state: settledFiles.every(({ settled }) => settled === true) ? "undone" : save.state,
      }),
    });
    yield* Effect.fromResult(applied.ended);
    return {
      kind: "undone",
      files: back,
      left: input.edited === "leave" ? edited : [],
      waiting,
      full: [...applied.failures.values()].includes("disk_full"),
    } as const;
  });

  const answerDeletion = Effect.fn("FolderSyncRun.answerDeletion")(function* (
    folder: OpenFolder,
    paths: ReadonlyArray<string>,
    answer: "delete" | "keep",
  ) {
    const { root } = folder.record;
    yield* rootIdOf(root);
    yield* settleWriting(folder);
    const { base, deletions } = folder.record;
    const asked = [...new Set(paths)].filter(
      (path) => deletions[path] !== undefined && base[path] !== undefined,
    );
    const without = <Value>(of: Readonly<Record<string, Value>>, gone: ReadonlySet<string>) =>
      Object.fromEntries(Object.entries(of).filter(([path]) => !gone.has(path)));
    if (answer === "keep") {
      const gone = new Set(asked);
      // Not in step any more, so the next sync puts them back there as new files.
      yield* commit(folder, { base: without(base, gone), deletions: without(deletions, gone) });
      return { deleted: [], kept: asked, waiting: [] };
    }
    const sizes = yield* Effect.forEach(asked, (path) =>
      disk.find(root, path).pipe(
        Effect.map((found) => found?.size ?? 0),
        Effect.orElseSucceed(() => 0),
      ),
    );
    const applied = yield* applySave(
      folder,
      {
        turns: mergeTurns(...asked.map((path) => deletions[path]!.turns)),
        files: asked.map((path, index) => ({
          path,
          change: "deleted",
          before: base[path]!,
          beforeSize: sizes[index]!,
          after: null,
        })),
      },
      () => Effect.succeed(new Map()),
      { sizeOf: () => 0, step: () => Effect.void },
    );
    const deleted = applied.save.files.map(({ path }) => path);
    // Edited since it was asked about: it is the person's newer version, and stays.
    const kept = asked.filter((path) => applied.failures.get(path) === "changed");
    const gone = new Set([...deleted, ...kept]);
    yield* finishSave(folder, applied.save, {
      base: without(folder.record.base, new Set(deleted)),
      deletions: without(folder.record.deletions, gone),
    });
    yield* Effect.fromResult(applied.ended);
    return { deleted, kept, waiting: asked.filter((path) => !gone.has(path)) };
  });

  return { sync, giveBack, noteRunning, waitFor, undo, answerDeletion, commit, rootIdOf };
});
