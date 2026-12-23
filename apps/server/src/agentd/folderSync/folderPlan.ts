import { foldCase, foldersAbove } from "./folderNames.ts";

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
   * or inside a folder in it, is not gone, so nothing is decided about it.
   */
  readonly stays: ReadonlyArray<string>;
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

export interface Plan {
  /** The same on both sides. */
  readonly agree: ReadonlyArray<{ readonly path: string; readonly hash: string }>;
  /** On neither side any more. */
  readonly gone: ReadonlyArray<string>;
  /** Here to there. New files come first, so a version saved beside is there before another goes. */
  readonly send: ReadonlyArray<PlanMove>;
  /** Deleted here, and unchanged there since. */
  readonly remove: ReadonlyArray<{ readonly path: string; readonly expected: string }>;
  /** There to here. */
  readonly save: ReadonlyArray<PlanMove>;
  /** Changed on both sides: the version there goes beside the one here, whose content is `here`. */
  readonly beside: ReadonlyArray<PlanFile & { readonly path: string; readonly here: string }>;
  /** Deleted there, and unchanged here: the person decides. */
  readonly ask: ReadonlyArray<{ readonly path: string; readonly hash: string }>;
  readonly foldersThere: ReadonlyArray<string>;
  readonly foldersHere: ReadonlyArray<string>;
  /**
   * Too much for one sync. The smaller files go first and the rest with a later one, but a new
   * folder that alone is over the limit is named once and stays whole, as an agent's install of
   * packages would otherwise trickle in.
   */
  readonly laterHere: ReadonlyArray<string>;
  readonly laterThere: ReadonlyArray<string>;
  /** The other side has something else in that place, such as a folder or a name in other case. */
  readonly clashHere: ReadonlyArray<string>;
  readonly clashThere: ReadonlyArray<string>;
  /** A rule here, as a `.gitignore`, leaves these out. */
  readonly excludedThere: ReadonlyArray<string>;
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

/** Whether a path is one of `stays` or inside one of them. */
const coveredBy = (stays: ReadonlyArray<string>) => {
  const all = new Set(stays);
  return (path: string) => all.has(path) || foldersAbove(path).some((folder) => all.has(folder));
};

const foldersOf = (side: PlanSide) =>
  new Set([
    ...[...side.files.keys(), ...side.emptyFolders, ...side.stays].flatMap(foldersAbove),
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
  for (const path of [...side.emptyFolders, ...side.stays])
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

export function planFolderSync(input: PlanInput): Plan {
  const { here, there, base } = input;
  const stays = coveredBy([...here.stays, ...there.stays]);
  const placesHere = placesOf(here, here.ignoresCase);
  const placesThere = placesOf(there, false);

  const agree: Array<Plan["agree"][number]> = [];
  const gone: Array<string> = [];
  const send: Array<PlanMove> = [];
  const remove: Array<Plan["remove"][number]> = [];
  const save: Array<PlanMove> = [];
  const beside: Array<Plan["beside"][number]> = [];
  const ask: Array<Plan["ask"][number]> = [];
  const clashHere: Array<string> = [];
  const clashThere: Array<string> = [];
  const excludedThere: Array<string> = [];

  const paths = [...new Set([...base.keys(), ...here.files.keys(), ...there.files.keys()])].sort();
  for (const path of paths) {
    if (stays(path)) continue;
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
        if (here.excludes(path)) excludedThere.push(path);
        else save.push({ path, ...theirs!, expected: mine?.hash ?? null });
        break;
      case "beside":
        beside.push({ path, ...theirs!, here: mine!.hash });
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
    later: Array<string>,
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
    const huge = new Set(
      [...sizes].flatMap(([folder, { bytes, files }]) =>
        bytes > input.maxBytes || files > input.maxFiles ? [folder] : [],
      ),
    );
    later.push(...huge);
    return moves.filter(({ path }) => !huge.has(newFolderOf(path) ?? ""));
  };

  /** The smallest first, while they fit in one sync. */
  let bytes = 0;
  let files = 0;
  const within = <Move extends PlanFile & { readonly path: string }>(
    moves: ReadonlyArray<Move>,
    later: Array<string>,
  ) => {
    const going = new Set<string>();
    for (const { path, size } of moves.toSorted((a, b) => a.size - b.size)) {
      if (files + 1 > input.maxFiles || bytes + size > input.maxBytes) later.push(path);
      else {
        files += 1;
        bytes += size;
        going.add(path);
      }
    }
    return moves.filter(({ path }) => going.has(path));
  };

  const laterThere: Array<string> = [];
  const besideNow = within(beside, laterThere);
  const fitting = save.filter(({ path }) => {
    const fits = placesHere.fitsFile(path);
    if (fits) placesHere.add(path);
    else clashThere.push(path);
    return fits;
  });
  const saveNow = within(withoutHuge(fitting, here, laterThere), laterThere);
  bytes = 0;
  files = 0;
  const laterHere: Array<string> = [];
  const sendable = send.filter(({ path }) => {
    const fits = placesThere.fitsFile(path);
    if (fits) placesThere.add(path);
    else clashHere.push(path);
    return fits;
  });
  const sendNow = within(withoutHuge(sendable, there, laterHere), laterHere);

  const newFolders = (
    from: PlanSide,
    to: PlanSide,
    fits: (path: string) => boolean,
  ): ReadonlyArray<string> => {
    const has = foldersOf(to);
    return from.emptyFolders.filter(
      (path) => !input.baseFolders.has(path) && !has.has(path) && !stays(path) && fits(path),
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
    beside: besideNow,
    ask,
    foldersThere: newFolders(here, there, placesThere.fitsFolder),
    foldersHere: newFolders(there, here, placesHere.fitsFolder).filter(
      (path) => !here.excludes(path),
    ),
    laterHere,
    laterThere,
    clashHere,
    clashThere,
    excludedThere,
  };
}
