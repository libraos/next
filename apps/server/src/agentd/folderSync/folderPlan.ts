import type { AgentdFolderSyncStays } from "@t3tools/contracts";

import { besidePath, foldCase, foldersAbove } from "./folderNames.ts";

// What one sync does, from what each side holds now and the version both had last. It is pure: a
// mistake here loses somebody's document, so every case is in folderPlan.test.ts. Nothing in a
// plan replaces a file without naming the content it expects there, which the disk checks again.

export interface PlanFile {
  readonly hash: string;
  readonly size: number;
}

export interface PlanSide {
  readonly files: ReadonlyMap<string, PlanFile>;
  readonly emptyFolders: ReadonlyArray<string>;
  /**
   * What is there but not in `files`: left out by a rule, too large, or unreadable. A file in it,
   * or inside a folder in it, is not gone, and is never replaced.
   */
  readonly stays: ReadonlyArray<AgentdFolderSyncStays>;
  /**
   * Files and folders in `stays` that would travel, had they been read this time. They may have
   * changed, so the sides aren't in step until a later look can read them.
   */
  readonly unread: ReadonlySet<string>;
}

export interface PlanInput {
  readonly here: PlanSide & {
    /** Whether a rule here, as a `.gitignore`, would leave this path out. */
    readonly excludes: (path: string) => boolean;
    /** The disk takes names that differ only in case for the same one. */
    readonly ignoresCase: boolean;
  };
  readonly there: PlanSide;
  /** The content both sides had last, by path. */
  readonly base: ReadonlyMap<string, string>;
  readonly baseFolders: ReadonlySet<string>;
  readonly maxBytes: number;
  readonly maxFiles: number;
}

export interface PlanMove extends PlanFile {
  readonly path: string;
  /** The content it replaces; null when there is no such file. */
  readonly expected: string | null;
}

export interface PlanVersion {
  readonly path: string;
  readonly hash: string;
}

export interface PlanBeside extends PlanFile {
  readonly path: string;
  /** Where the version there goes. */
  readonly place: string;
  /** It is in that place already, as after a sync that was cut short. */
  readonly made: boolean;
}

export interface Plan {
  /** The same on both sides. */
  readonly agree: ReadonlyArray<PlanVersion>;
  /** On neither side any more. */
  readonly gone: ReadonlyArray<string>;
  /** Here to there. New files come first, so a version saved beside is there before another goes. */
  readonly send: ReadonlyArray<PlanMove>;
  /** Deleted here, and unchanged there since. */
  readonly remove: ReadonlyArray<{ readonly path: string; readonly expected: string }>;
  /** There to here. */
  readonly save: ReadonlyArray<PlanMove>;
  /** Changed on both sides: the version there goes beside the one here. */
  readonly beside: ReadonlyArray<PlanBeside>;
  /** Deleted there, and not known to have changed here: the person decides. */
  readonly ask: ReadonlyArray<PlanVersion>;
  readonly foldersThere: ReadonlyArray<string>;
  readonly foldersHere: ReadonlyArray<string>;
  /**
   * New folders that alone are over the limit stay whole and are named once: such a one is mostly
   * an install of packages. Anything else goes, however much it is together.
   */
  readonly hugeHere: ReadonlyArray<string>;
  readonly hugeThere: ReadonlyArray<string>;
  /** The other side has something else in that place, such as a folder or a name in other case. */
  readonly clashHere: ReadonlyArray<string>;
  readonly clashThere: ReadonlyArray<string>;
  /** Changed there, and a rule here, as a `.gitignore`, leaves these out. */
  readonly excludedThere: ReadonlyArray<AgentdFolderSyncStays>;
  /** Changed there, and decided once the file here can be read. */
  readonly heldHere: ReadonlyArray<PlanVersion>;
  /** Files and folders that couldn't be read there, so nobody can say whether they changed. */
  readonly heldThere: ReadonlyArray<string>;
  /** Changed here, and can't go now while the copy has another version. */
  readonly stuck: ReadonlyArray<{ readonly path: string; readonly reason: "too_large" | "failed" }>;
}

export type FileDecision =
  | "agree"
  | "gone"
  | "send"
  | "remove"
  | "save"
  | "beside"
  | "ask"
  | "nothing";

/** The three-way rule for one file, by content; undefined is no such file. */
export function decideFile(
  base: string | undefined,
  here: string | undefined,
  there: string | undefined,
): FileDecision {
  if (here === there)
    return here === undefined ? (base === undefined ? "nothing" : "gone") : "agree";
  // Only one side has it: it is new or changed there, or the other side deleted it.
  if (there === undefined) return here === base ? "ask" : "send";
  if (here === undefined) return there === base ? "remove" : "save";
  if (here === base) return "save";
  if (there === base) return "send";
  return "beside";
}

const pathsOf = (items: ReadonlyArray<{ readonly path: string }>) => items.map(({ path }) => path);

/** Why a side holds a path without its content, if it does: for itself, or with a folder above. */
const holdsOf = (side: PlanSide) => {
  type Why = AgentdFolderSyncStays["reason"] | "unread";
  const why = new Map(
    side.stays.map(({ path, reason }): [string, Why] => [
      path,
      side.unread.has(path) ? "unread" : reason,
    ]),
  );
  return (path: string): Why | undefined => {
    const above = foldersAbove(path).find((folder) => why.has(folder));
    if (above === undefined) return why.get(path);
    // Of what stays, only a folder can hold others: a large file is in the place of one.
    return why.get(above) === "large" ? "name" : why.get(above);
  };
};

const foldersOf = (side: PlanSide) =>
  new Set([
    ...[...side.files.keys(), ...side.emptyFolders, ...pathsOf(side.stays)].flatMap(foldersAbove),
    ...side.emptyFolders,
  ]);

/** The places one side has taken, to tell what can't be put there. */
const placesOf = (side: PlanSide, ignoresCase: boolean) => {
  const key = ignoresCase ? foldCase : (path: string) => path;
  const taken = new Map<string, { readonly path: string; readonly kind: "file" | "folder" }>();
  const addFolders = (paths: ReadonlyArray<string>) => {
    for (const path of paths)
      if (!taken.has(key(path))) taken.set(key(path), { path, kind: "folder" });
  };
  const add = (path: string) => {
    addFolders(foldersAbove(path));
    taken.set(key(path), { path, kind: "file" });
  };
  for (const path of side.files.keys()) add(path);
  for (const path of [...side.emptyFolders, ...pathsOf(side.stays)])
    addFolders([...foldersAbove(path), path]);
  const fits = (path: string, kind: "file" | "folder") =>
    [...foldersAbove(path), path].every((place) => {
      const at = taken.get(key(place));
      return (
        at === undefined || (at.path === place && at.kind === (place === path ? kind : "folder"))
      );
    });
  return {
    add,
    free: (path: string) => taken.delete(key(path)),
    fitsFile: (path: string) => fits(path, "file"),
    fitsFolder: (path: string) => fits(path, "folder"),
  };
};

/**
 * Names for versions saved beside another: ones nothing has. A file here that has the content is
 * as good only while neither this sync nor the answer to a deletion can take it away.
 */
const besidePlaces = ({ here, there, base }: PlanInput) => {
  const taken = new Set(
    [here, there]
      .flatMap((side) => [...side.files.keys(), ...foldersOf(side), ...pathsOf(side.stays)])
      .map(foldCase),
  );
  return (path: string, hash: string): Pick<PlanBeside, "place" | "made"> => {
    for (let attempt = 1; ; attempt += 1) {
      const place = besidePath(path, attempt);
      const copy = there.files.get(place)?.hash;
      const lasts = copy === hash || (copy === undefined && base.get(place) !== hash);
      if (lasts && here.files.get(place)?.hash === hash) return { place, made: true };
      if (taken.has(foldCase(place))) continue;
      taken.add(foldCase(place));
      return { place, made: false };
    }
  };
};

export function planFolderSync(input: PlanInput): Plan {
  const { here, there, base } = input;
  const holdsHere = holdsOf(here);
  const holdsThere = holdsOf(there);
  const placesHere = placesOf(here, here.ignoresCase);
  const placesThere = placesOf(there, false);

  const agree: Array<PlanVersion> = [];
  const gone: Array<string> = [];
  const send: Array<PlanMove> = [];
  const remove: Array<Plan["remove"][number]> = [];
  const save: Array<PlanMove> = [];
  const beside: Array<PlanBeside> = [];
  const ask: Array<PlanVersion> = [];
  const clashHere: Array<string> = [];
  const clashThere: Array<string> = [];
  const excludedThere: Array<AgentdFolderSyncStays> = [];
  const heldHere: Array<PlanVersion> = [];
  const stuck: Array<Plan["stuck"][number]> = [];
  const placeFor = besidePlaces(input);

  /** What can be said of a file that one side holds without its content. */
  const decideHeld = (path: string) => {
    const mine = here.files.get(path);
    const theirs = there.files.get(path);
    const was = base.get(path);
    const [whyHere, whyThere] = [holdsHere(path), holdsThere(path)];
    if (whyThere !== undefined) {
      // One over the limit isn't the version both had: that one fitted.
      const changedHere = whyHere === "large" || (mine !== undefined && mine.hash !== was);
      if (changedHere && whyThere === "unread") stuck.push({ path, reason: "failed" });
      if (changedHere && whyThere === "large") stuck.push({ path, reason: "too_large" });
      return;
    }
    const changedThere = theirs !== undefined && theirs.hash !== was;
    if (whyHere === "large") {
      if (changedThere) beside.push({ path, ...theirs, ...placeFor(path, theirs.hash) });
      else if (theirs !== undefined) stuck.push({ path, reason: "too_large" });
    } else if (whyHere === "unread") {
      if (changedThere) heldHere.push({ path, hash: theirs.hash });
      else if (theirs === undefined && was !== undefined) ask.push({ path, hash: was });
    } else if (whyHere !== undefined && changedThere) excludedThere.push({ path, reason: whyHere });
  };

  const paths = [...new Set([...base.keys(), ...here.files.keys(), ...there.files.keys()])].sort();
  for (const path of paths) {
    if (holdsHere(path) !== undefined || holdsThere(path) !== undefined) {
      decideHeld(path);
      continue;
    }
    const mine = here.files.get(path);
    const theirs = there.files.get(path);
    const was = base.get(path);
    switch (decideFile(was, mine?.hash, theirs?.hash)) {
      case "agree":
        if (was !== mine!.hash) agree.push({ path, hash: mine!.hash });
        break;
      case "gone":
        gone.push(path);
        break;
      case "send":
        send.push({ path, ...mine!, expected: theirs?.hash ?? null });
        break;
      case "remove":
        remove.push({ path, expected: theirs!.hash });
        placesThere.free(path);
        break;
      case "save":
        if (here.excludes(path)) excludedThere.push({ path, reason: "ignored" });
        else save.push({ path, ...theirs!, expected: mine?.hash ?? null });
        break;
      case "beside":
        beside.push({ path, ...theirs!, ...placeFor(path, theirs!.hash) });
        break;
      case "ask":
        ask.push({ path, hash: mine!.hash });
        break;
      case "nothing":
        break;
    }
  }

  /** Leaves out each new folder that is over the limit by itself. */
  const withoutHuge = (
    moves: ReadonlyArray<PlanMove>,
    to: PlanSide,
    huge: Array<string>,
  ): ReadonlyArray<PlanMove> => {
    const has = foldersOf(to);
    const sizes = new Map<string, { bytes: number; files: number }>();
    const newFolderOf = (path: string) => foldersAbove(path).find((folder) => !has.has(folder));
    for (const { path, size } of moves) {
      const folder = newFolderOf(path);
      if (folder === undefined) continue;
      const { bytes, files } = sizes.get(folder) ?? { bytes: 0, files: 0 };
      sizes.set(folder, { bytes: bytes + size, files: files + 1 });
    }
    for (const [folder, { bytes, files }] of sizes)
      if (bytes > input.maxBytes || files > input.maxFiles) huge.push(folder);
    const left = new Set(huge);
    return moves.filter(({ path }) => !left.has(newFolderOf(path) ?? ""));
  };

  const hugeThere: Array<string> = [];
  const fitting = save.filter(({ path }) => {
    const fits = placesHere.fitsFile(path);
    if (fits) placesHere.add(path);
    else clashThere.push(path);
    return fits;
  });
  const saveNow = withoutHuge(fitting, here, hugeThere);
  const hugeHere: Array<string> = [];
  const sendable = send.filter(({ path }) => {
    const fits = placesThere.fitsFile(path);
    if (fits) placesThere.add(path);
    else clashHere.push(path);
    return fits;
  });
  const sendNow = withoutHuge(sendable, there, hugeHere);

  const newFolders = (
    from: PlanSide,
    to: PlanSide,
    fits: (path: string) => boolean,
  ): ReadonlyArray<string> => {
    const has = foldersOf(to);
    return from.emptyFolders.filter(
      (path) =>
        !input.baseFolders.has(path) &&
        !has.has(path) &&
        holdsHere(path) === undefined &&
        holdsThere(path) === undefined &&
        fits(path),
    );
  };

  return {
    agree,
    gone,
    send: [
      ...sendNow.filter(({ expected }) => expected === null),
      ...sendNow.filter(({ expected }) => expected !== null),
    ],
    remove,
    save: saveNow,
    beside,
    ask,
    foldersThere: newFolders(here, there, placesThere.fitsFolder),
    foldersHere: newFolders(there, here, placesHere.fitsFolder).filter(
      (path) => !here.excludes(path),
    ),
    hugeHere,
    hugeThere,
    clashHere,
    clashThere,
    excludedThere,
    heldHere,
    heldThere: [...there.unread].filter(
      (path) => [undefined, "unread", "large"].includes(holdsHere(path)) && !here.excludes(path),
    ),
    stuck,
  };
}
