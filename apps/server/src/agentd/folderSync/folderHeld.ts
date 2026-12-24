import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

import type { FolderDiskError } from "./folderDisk.ts";
import { besidePath, foldersAbove, HELD_FOLDER, RECOVERED } from "./folderNames.ts";
import { MAX_OLD_AGE, MAX_OLD_BYTES } from "./folderStore.ts";
import { OpenFiles } from "./openFiles.ts";

// Files taken out of their place, to be replaced or deleted. A program that has one open can write to
// it at any time, so the file itself is kept. A later look brings one that changed back beside the
// file in its place, and lets an old one go that didn't: only once no program has it open, and it was
// read after that. Whatever fails, or can't be told, leaves it for the next look.

/** How long a file is left alone before it is looked at, and must stay the same to come back. */
export const HeldRest = Context.Reference<Duration.Duration>("t3/agentd/folderSync/HeldRest", {
  defaultValue: () => Duration.minutes(2),
});

/** For one folder, beside the bounds of the versions Undo needs. */
const MAX_FILES = 1_000;
const MAX_AGE = Duration.toMillis(MAX_OLD_AGE);
/** Over the bounds the oldest go, but none before this. */
const MIN_AGE = Duration.toMillis(Duration.days(1));

const Note = Schema.Struct({
  root: Schema.String,
  /** The folder's real path, so that nothing comes back through a link put there since. */
  real: Schema.String,
  path: Schema.String,
  /** What the file held when it was taken. */
  hash: Schema.String,
  at: Schema.Number,
  /** The folder in `root` that holds it, when the app's data is on another disk. */
  within: Schema.NullOr(Schema.String),
  /** The time since the computer was started, as `OpenFiles` names it. */
  session: Schema.optionalKey(Schema.String),
  /** What it held when it was last read; no hash for what isn't a file that travels. */
  seen: Schema.NullOr(
    Schema.Struct({ stamp: Schema.String, hash: Schema.NullOr(Schema.String), at: Schema.Number }),
  ),
});
type Note = typeof Note.Type;
const NoteJson = Schema.fromJsonString(Note);
const decodeNote = Schema.decodeEffect(NoteJson);
const encodeNote = Schema.encodeEffect(NoteJson);

/** While it is `moving`, the file belongs in its place still. */
type Stage = "moving" | "held";

interface HeldFile {
  readonly id: string;
  readonly note: Note;
  /** What the app keeps for this folder: the notes, and the files if they are on one disk. */
  readonly home: string;
  /** Where the file is held. */
  readonly file: string;
}

/** What the disk lends: all that touches the folder itself goes through its checks. */
interface DiskCalls {
  readonly at: (root: string, path: string) => string;
  readonly hashOf: (bytes: Uint8Array) => Effect.Effect<string>;
  readonly failed: (
    path: string,
    reason: FolderDiskError["reason"],
    cause?: unknown,
  ) => FolderDiskError;
  readonly fromPlatform: (path: string) => (error: PlatformError.PlatformError) => FolderDiskError;
  readonly lookAt: (
    file: string,
    path: string,
  ) => Effect.Effect<Option.Option<FileSystem.File.Info>, FolderDiskError>;
  readonly enter: (
    root: string,
    folders: ReadonlyArray<string>,
    make: boolean,
  ) => Effect.Effect<void, FolderDiskError>;
  /** Moves a file to a path where nothing is, and answers false when something is. */
  readonly moveOut: (
    from: string,
    root: string,
    path: string,
  ) => Effect.Effect<boolean, FolderDiskError>;
  /** What a file holds. Fails while it is being written, and for what can't travel. */
  readonly readAt: (
    file: string,
    path: string,
  ) => Effect.Effect<{ readonly hash: string } | null, FolderDiskError>;
  readonly canTravel: (info: FileSystem.File.Info) => boolean;
  readonly stampOf: (info: FileSystem.File.Info) => string;
  readonly partialBeside: (path: string) => Effect.Effect<string>;
  readonly settle: (folder: string) => Effect.Effect<void>;
  /** Removes a directory unless something is in it. */
  readonly removeEmpty: (directory: string) => Effect.Effect<boolean>;
}

/** `dir`: where the app keeps the notes, and the files of every folder on the same disk. */
export const makeFolderHeld = Effect.fn("FolderHeld.make")(function* (
  dir: string,
  disk: DiskCalls,
) {
  const { at, enter, fromPlatform, lookAt, moveOut, settle } = disk;
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const rest = Duration.toMillis(yield* HeldRest);
  const openFiles = yield* OpenFiles;

  /** By folder, the files with an edit that isn't back yet, as the last look saw them. */
  const edited = new Map<string, ReadonlyArray<string>>();

  const homeOf = (root: string) =>
    disk
      .hashOf(new TextEncoder().encode(root))
      .pipe(Effect.map((hash) => paths.join(dir, hash.slice(0, 32))));
  /** The way to a held file from the folder it is held in. By its own name, for who finds it. */
  const pathWithin = (id: string, { path, within }: Note) =>
    `${within ? `${within}/` : ""}${HELD_FOLDER}/${id}/${path.slice(path.lastIndexOf("/") + 1)}`;
  const heldFile = (home: string, id: string, note: Note): HeldFile => ({
    id,
    note,
    home,
    file:
      note.within === null
        ? paths.join(home, "files", id, paths.basename(at(note.root, note.path)))
        : at(note.root, pathWithin(id, note)),
  });

  const noteFile = ({ home, id }: HeldFile, stage: Stage) => paths.join(home, stage, `${id}.json`);
  const writeNote = Effect.fn("FolderHeld.writeNote")(function* (held: HeldFile, stage: Stage) {
    const contents = yield* encodeNote(held.note).pipe(Effect.orDie);
    yield* writeFileStringAtomically({ filePath: noteFile(held, stage), contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, paths),
      Effect.mapError(fromPlatform(held.note.path)),
    );
  });
  const unlessThere = <A, B>(
    use: Effect.Effect<A, PlatformError.PlatformError>,
    otherwise: B,
  ): Effect.Effect<A | B, PlatformError.PlatformError> =>
    use.pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed(otherwise),
      ),
    );
  const notesIn = (home: string, stage: Stage) =>
    unlessThere(fs.readDirectory(paths.join(home, stage)), []).pipe(
      Effect.map((names) => names.filter((name) => name.endsWith(".json"))),
    );
  const readNote = Effect.fn("FolderHeld.readNote")(function* (
    home: string,
    stage: Stage,
    name: string,
  ) {
    const contents = yield* unlessThere(fs.readFileString(paths.join(home, stage, name)), null);
    if (contents === null) return null;
    // One that a newer version of the app wrote is passed over.
    const note = yield* decodeNote(contents).pipe(Effect.orElseSucceed(() => null));
    return note === null ? null : heldFile(home, name.slice(0, -".json".length), note);
  });

  /** Lets go of the note of a file that is held no more, and of the directories it leaves empty. */
  const drop = Effect.fn("FolderHeld.drop")(
    function* (held: HeldFile, stage: Stage) {
      yield* fs.remove(noteFile(held, stage), { force: true });
      const place = paths.dirname(held.file);
      if ((yield* disk.removeEmpty(place)) && held.note.within !== null)
        yield* disk.removeEmpty(paths.dirname(place));
    },
    (effect) => Effect.ignore(effect),
  );

  /** Fails unless the folder is the one the file was taken from, with no link on the way to it. */
  const reach = Effect.fn("FolderHeld.reach")(function* ({ id, note }: HeldFile) {
    const now = yield* fs.realPath(note.root).pipe(Effect.mapError(fromPlatform("")));
    if (now !== note.real) return yield* disk.failed("", "changed");
    if (note.within !== null) yield* enter(note.root, foldersAbove(pathWithin(id, note)), false);
  });

  /**
   * Makes the place where a file will be held, and proves with an empty one that a file can go from
   * there to where it belongs without replacing another: some disks can't do that.
   */
  const makePlace = Effect.fn("FolderHeld.makePlace")(
    function* (held: HeldFile) {
      const { root, path, within } = held.note;
      const place = paths.dirname(held.file);
      if (within === null)
        yield* fs
          .makeDirectory(place, { recursive: true, mode: 0o700 })
          .pipe(Effect.mapError(fromPlatform(path)));
      else yield* enter(root, foldersAbove(pathWithin(held.id, held.note)), true);
      const to = yield* disk.partialBeside(path);
      const probe = paths.join(place, paths.basename(at(root, to)));
      yield* fs
        .writeFile(probe, new Uint8Array(0), { flag: "wx" })
        .pipe(
          Effect.mapError(fromPlatform(path)),
          Effect.andThen(moveOut(probe, root, to)),
          Effect.ensuring(
            Effect.forEach([probe, at(root, to)], (each) =>
              fs.remove(each, { force: true }).pipe(Effect.ignore),
            ),
          ),
        );
    },
    (effect, held) => effect.pipe(Effect.onError(() => drop(held, "moving"))),
  );

  /** Makes ready to take a file out of its place, and answers where it is to be moved to. */
  const begin = Effect.fn("FolderHeld.begin")(function* (root: string, path: string, hash: string) {
    const real = yield* fs.realPath(root).pipe(Effect.mapError(fromPlatform("")));
    const home = yield* homeOf(root);
    const id = yield* random.uuidV4();
    const now = yield* Clock.currentTimeMillis;
    const session = yield* openFiles.session;
    const known = session === null ? {} : { session };
    let failure = disk.failed(path, "denied");
    // A file is moved on one disk only: the app's, the folder's, or one that begins further down.
    for (const within of new Set([null, "", foldersAbove(path).at(-1) ?? ""])) {
      const held = heldFile(home, id, {
        root,
        real,
        path,
        hash,
        at: now,
        within,
        ...known,
        seen: null,
      });
      const made = yield* makePlace(held).pipe(Effect.result);
      if (made._tag === "Failure") {
        failure = disk.failed(path, made.failure.reason, made.failure.cause);
        continue;
      }
      yield* fs.makeDirectory(paths.join(home, "held"), { recursive: true, mode: 0o700 }).pipe(
        Effect.mapError(fromPlatform(path)),
        Effect.andThen(writeNote(held, "moving")),
        Effect.onError(() => drop(held, "moving")),
      );
      return held;
    }
    return yield* failure;
  });

  /** The file isn't missed in its place any more: another is there, or it was to be deleted. */
  const end = Effect.fn("FolderHeld.end")(function* (held: HeldFile) {
    const to = noteFile(held, "held");
    yield* fs
      .rename(noteFile(held, "moving"), to)
      .pipe(Effect.mapError(fromPlatform(held.note.path)));
    yield* settle(paths.dirname(to));
  });

  /**
   * Moves a file back that was taken for something that didn't come about. When another is in its
   * place by now it stays held. Answers false while it can't be moved.
   */
  const giveBack = Effect.fn("FolderHeld.giveBack")(
    function* (held: HeldFile) {
      const { root, path } = held.note;
      yield* reach(held);
      if (Option.isNone(yield* lookAt(held.file, path))) {
        // It was never taken, or is back.
        yield* drop(held, "moving");
        return true;
      }
      const isBack = yield* enter(root, foldersAbove(path), true).pipe(
        Effect.andThen(moveOut(held.file, root, path)),
        // Its folder is something else by now.
        Effect.catchIf(
          ({ reason }) => reason === "refused",
          () => Effect.succeed(false),
        ),
      );
      if (isBack) {
        yield* settle(paths.dirname(at(root, path)));
        yield* drop(held, "moving");
      } else yield* end(held).pipe(Effect.ignore);
      return true;
    },
    (effect) => effect.pipe(Effect.orElseSucceed(() => false)),
    Effect.uninterruptible,
  );

  /**
   * Files held in the folder itself move with it, as when its drive gets another name, while their
   * notes still name the place before. Each gets one for where the folder is now. The old note
   * stays: the folder there may only be out of reach.
   */
  const follow = Effect.fn("FolderHeld.follow")(
    function* (root: string, home: string) {
      const ids = yield* unlessThere(fs.readDirectory(at(root, HELD_FOLDER)), []);
      if (ids.length === 0) return;
      yield* enter(root, [HELD_FOLDER], false);
      const real = yield* fs.realPath(root);
      const homes = (yield* fs.readDirectory(dir)).map((name) => paths.join(dir, name));
      const stages = ["moving", "held"] as const;
      for (const id of ids) {
        const noteAt = (place: string, stage: Stage) => readNote(place, stage, `${id}.json`);
        if ((yield* noteAt(home, "moving")) ?? (yield* noteAt(home, "held"))) continue;
        for (const other of homes)
          for (const stage of stages) {
            const known = yield* noteAt(other, stage);
            if (known?.note.within !== "") continue;
            // Still where it was: this folder is a copy of the one it was taken from.
            if (Option.isSome(yield* lookAt(known.file, ""))) continue;
            yield* writeNote(heldFile(home, id, { ...known.note, root, real }), stage);
          }
      }
    },
    (effect) => Effect.ignore(effect),
  );

  /**
   * Ends what a crash cut short, for one folder. Answers the paths of files that are missing, and
   * fails when there is no telling.
   */
  const finish = Effect.fn("FolderHeld.finish")(
    function* (root: string) {
      const home = yield* homeOf(root);
      yield* follow(root, home);
      const stuck: Array<string> = [];
      for (const name of yield* notesIn(home, "moving")) {
        const held = yield* readNote(home, "moving", name);
        if (held !== null && !(yield* giveBack(held))) stuck.push(held.note.path);
      }
      return stuck;
    },
    Effect.mapError(fromPlatform("")),
  );

  /** Puts a file that was edited since beside the one in its place, as it is and still open. */
  const bringBeside = Effect.fn("FolderHeld.bringBeside")(function* (held: HeldFile) {
    const { root, path } = held.note;
    yield* reach(held);
    yield* enter(root, foldersAbove(path), true);
    let attempt = 1;
    while (!(yield* moveOut(held.file, root, besidePath(path, attempt, RECOVERED)))) attempt += 1;
    yield* settle(paths.dirname(at(root, path)));
    yield* drop(held, "held");
  }, Effect.uninterruptible);

  /**
   * Whether no program can write to the file any more: none has it open, and in the place where it is
   * held none will open it.
   */
  const isLetGo = Effect.fn("FolderHeld.isLetGo")(function* ({ file, note }: HeldFile) {
    if (yield* openFiles.isClosed(file)) return true;
    // One on another disk may be open on another computer, which wasn't started again.
    if (note.session === undefined || note.within !== null) return false;
    const session = yield* openFiles.session;
    return session !== null && session !== note.session;
  });

  const visit = Effect.fn("FolderHeld.visit")(function* (
    held: HeldFile,
    info: FileSystem.File.Info,
    now: number,
    isOver: boolean,
  ) {
    const { hash, path, seen } = held.note;
    const stamp = disk.stampOf(info);
    const read = Effect.gen(function* () {
      const found = disk.canTravel(info)
        ? ((yield* disk.readAt(held.file, path))?.hash ?? null)
        : null;
      const note = { ...held.note, seen: { stamp, hash: found, at: now } };
      // Not written down, it is read again the next time.
      yield* writeNote({ ...held, note }, "held").pipe(Effect.ignore);
      return found === hash ? "same" : "edited";
    });
    if (seen === null || seen.stamp !== stamp) return yield* read;
    if (seen.hash !== hash) {
      if (now - seen.at < rest) return "edited";
      yield* bringBeside(held);
      return "back";
    }
    if (!isOver || now - seen.at < rest || !(yield* isLetGo(held))) return "same";
    // Read only now that it can't change any more: before, a save could follow any look.
    if ((yield* read) === "edited") return "edited";
    yield* fs.remove(held.file).pipe(Effect.mapError(fromPlatform(path)));
    yield* drop(held, "held");
    return "gone";
  });

  /**
   * Looks at everything held for a folder. Answers whether the folder has another file by it, or
   * another edit to wait for.
   */
  const revisit = Effect.fn("FolderHeld.revisit")(function* (root: string) {
    yield* finish(root).pipe(Effect.ignore);
    const now = yield* Clock.currentTimeMillis;
    const home = yield* homeOf(root);
    const before = edited.get(root) ?? [];
    const names = yield* notesIn(home, "held").pipe(Effect.option);
    if (Option.isNone(names)) return false;
    const notes = yield* Effect.forEach(
      names.value,
      (name) => readNote(home, "held", name).pipe(Effect.option),
      { concurrency: 8 },
    );
    // The newest first, so that the oldest are the ones over the bounds.
    const newest = notes
      .map(Option.getOrNull)
      .filter((held) => held !== null)
      .toSorted((a, b) => b.note.at - a.note.at);
    // A note that can't be read now may be of an edit seen before.
    const edits = new Set(notes.every(Option.isSome) ? [] : before);
    let isBack = false;
    let bytes = 0;
    let files = 0;
    for (const held of newest) {
      const { at: taken, hash, path, seen } = held.note;
      const age = now - taken;
      const known = seen !== null && seen.hash !== hash ? "edited" : "same";
      // One in the folder itself can't be seen while its disk isn't there.
      const info = yield* (held.note.within === null ? Effect.void : reach(held)).pipe(
        Effect.andThen(lookAt(held.file, path)),
        Effect.option,
      );
      if (Option.isSome(info) && Option.isNone(info.value)) {
        if (age > MAX_AGE) yield* drop(held, "held");
        continue;
      }
      let state: Effect.Success<ReturnType<typeof visit>> = known;
      if (Option.isSome(info) && Option.isSome(info.value) && age >= rest) {
        bytes += Number(info.value.value.size);
        files += 1;
        const isOver =
          age > MAX_AGE || (age > MIN_AGE && (bytes > MAX_OLD_BYTES || files > MAX_FILES));
        state = yield* visit(held, info.value.value, now, isOver).pipe(
          Effect.orElseSucceed(() => known),
        );
      }
      if (state === "edited") edits.add(path);
      if (state === "back") {
        isBack = true;
        edits.delete(path);
      }
    }
    const after = [...edits].sort();
    edited.set(root, after);
    return isBack || before.join("\n") !== after.join("\n");
  });

  /** Every folder something is held for, also one that isn't copied any more. */
  const roots = Effect.gen(function* () {
    const homes = yield* fs
      .readDirectory(dir)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const found = new Set<string>();
    for (const home of homes.map((name) => paths.join(dir, name)))
      for (const stage of ["moving", "held"] as const)
        for (const name of yield* notesIn(home, stage).pipe(Effect.orElseSucceed(() => []))) {
          const held = yield* readNote(home, stage, name).pipe(Effect.orElseSucceed(() => null));
          if (held === null) continue;
          found.add(held.note.root);
          // Any one tells: all of them are of one folder.
          break;
        }
    return found;
  });

  /**
   * Looks from the server's start for as long as it runs. `alone` keeps everything else out of a
   * folder meanwhile, and `news` hears of one that has another file or edit by it.
   */
  const mind = (
    alone: <A>(root: string, look: Effect.Effect<A>) => Effect.Effect<A>,
    news: (root: string) => Effect.Effect<void>,
  ) =>
    roots.pipe(
      Effect.flatMap(
        Effect.forEach(
          (root) =>
            alone(root, revisit(root)).pipe(
              Effect.flatMap((isNews) => (isNews ? news(root) : Effect.void)),
            ),
          { discard: true },
        ),
      ),
      Effect.andThen(Effect.sleep(rest)),
      Effect.forever,
    );

  return {
    begin,
    end,
    giveBack,
    finish,
    revisit,
    mind,
    editedIn: (root: string) => edited.get(root) ?? [],
  };
});
