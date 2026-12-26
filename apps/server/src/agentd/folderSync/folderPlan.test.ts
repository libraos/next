import { describe, expect, it } from "@effect/vitest";

import {
  besidePath,
  foldCase,
  isPortableName,
  isSyncedPath,
  openDocumentMarks,
  staysOfName,
} from "./folderNames.ts";
import { decideFile, type Plan, planFolderSync, type PlanInput } from "./folderPlan.ts";

type Content = string | undefined;
type Files = Readonly<Record<string, string>>;

interface World {
  readonly here: Map<string, string>;
  readonly there: Map<string, string>;
  readonly base: Map<string, string>;
}

const file = (hash: string, size = 1) => ({ hash, size });
const sideOf = (files: Files | Map<string, string>, more: Partial<PlanInput["there"]> = {}) => ({
  files: new Map(
    [...(files instanceof Map ? files : Object.entries(files))].map(([path, hash]) => [
      path,
      file(hash),
    ]),
  ),
  emptyFolders: [],
  stays: [],
  unread: new Set<string>(),
  ...more,
});
/** A side that has these without their content. */
const holding = (
  paths: ReadonlyArray<string>,
  reason: PlanInput["there"]["stays"][number]["reason"] | "unread",
) =>
  reason === "unread"
    ? {
        stays: paths.map((path) => ({ path, reason: "unreadable" as const })),
        unread: new Set(paths),
      }
    : { stays: paths.map((path) => ({ path, reason })) };
const inputOf = (
  given: {
    readonly here?: Files | Map<string, string>;
    readonly there?: Files | Map<string, string>;
    readonly base?: Files | Map<string, string>;
  },
  more: {
    readonly here?: Partial<PlanInput["here"]>;
    readonly there?: Partial<PlanInput["there"]>;
    readonly baseFolders?: ReadonlyArray<string>;
    readonly maxBytes?: number;
    readonly maxFiles?: number;
  } = {},
): PlanInput => ({
  here: {
    ...sideOf(given.here ?? {}),
    excludes: () => false,
    ignoresCase: false,
    ...more.here,
  },
  there: sideOf(given.there ?? {}, more.there),
  base: given.base instanceof Map ? given.base : new Map(Object.entries(given.base ?? {})),
  baseFolders: new Set(more.baseFolders),
  maxBytes: more.maxBytes ?? 1_000,
  maxFiles: more.maxFiles ?? 1_000,
});

const EMPTY: Plan = {
  agree: [],
  gone: [],
  send: [],
  remove: [],
  save: [],
  beside: [],
  ask: [],
  foldersThere: [],
  foldersHere: [],
  hugeHere: [],
  hugeThere: [],
  clashHere: [],
  clashThere: [],
  excludedThere: [],
  heldHere: [],
  heldThere: [],
  stuck: [],
};
/** "f" of these tables goes beside under this name. */
const BESIDE = { place: "f (from Cloud)" };

// Every way the last version in step, the file here and the file there can relate to each other.
// A is the last version; B, C are others.
const TABLE: ReadonlyArray<
  readonly [string, Content, Content, Content, ReturnType<typeof decideFile>, Partial<Plan>]
> = [
  ["never there", undefined, undefined, undefined, "nothing", {}],
  [
    "new here",
    undefined,
    "B",
    undefined,
    "send",
    { send: [{ path: "f", ...file("B"), expected: null }] },
  ],
  [
    "new there",
    undefined,
    undefined,
    "B",
    "save",
    { save: [{ path: "f", ...file("B"), expected: null }] },
  ],
  ["new and the same", undefined, "B", "B", "agree", { agree: [{ path: "f", hash: "B" }] }],
  [
    "new and different",
    undefined,
    "B",
    "C",
    "beside",
    { beside: [{ path: "f", ...file("C"), ...BESIDE }] },
  ],
  ["deleted on both", "A", undefined, undefined, "gone", { gone: ["f"] }],
  [
    "deleted here, unchanged there",
    "A",
    undefined,
    "A",
    "remove",
    { remove: [{ path: "f", expected: "A" }] },
  ],
  [
    "deleted here, changed there",
    "A",
    undefined,
    "B",
    "save",
    { save: [{ path: "f", ...file("B"), expected: null }] },
  ],
  [
    "unchanged here, deleted there",
    "A",
    "A",
    undefined,
    "ask",
    { ask: [{ path: "f", hash: "A" }] },
  ],
  ["unchanged", "A", "A", "A", "agree", {}],
  [
    "changed there only",
    "A",
    "A",
    "B",
    "save",
    { save: [{ path: "f", ...file("B"), expected: "A" }] },
  ],
  [
    "changed here, deleted there",
    "A",
    "B",
    undefined,
    "send",
    { send: [{ path: "f", ...file("B"), expected: null }] },
  ],
  [
    "changed here only",
    "A",
    "B",
    "A",
    "send",
    { send: [{ path: "f", ...file("B"), expected: "A" }] },
  ],
  ["changed the same", "A", "B", "B", "agree", { agree: [{ path: "f", hash: "B" }] }],
  [
    "changed on both",
    "A",
    "B",
    "C",
    "beside",
    { beside: [{ path: "f", ...file("C"), ...BESIDE }] },
  ],
];
const only = (content: Content): Files => (content === undefined ? {} : { f: content });

/** What a sync does with a plan, on plain maps. `edited` was saved here after the plan was made. */
const apply = (world: World, plan: Plan, edited?: string) => {
  const { here, there, base } = world;
  // The disk looks again, and leaves what isn't as the plan has it to the next pass.
  const stillHas = (path: string, expected: Content) => {
    if (path !== edited) expect(here.get(path)).toBe(expected);
    return here.get(path) === expected;
  };
  for (const { path, hash } of plan.agree) base.set(path, hash);
  for (const path of plan.gone) base.delete(path);
  for (const { path, hash, expected } of plan.save) {
    if (!stillHas(path, expected ?? undefined)) continue;
    here.set(path, hash);
    base.set(path, hash);
  }
  for (const { path, hash, place } of plan.beside) {
    if (!stillHas(place, undefined)) continue;
    here.set(place, hash);
    base.set(path, hash);
  }
  for (const { path, expected } of plan.remove) {
    expect(there.get(path)).toBe(expected);
    there.delete(path);
    base.delete(path);
  }
  for (const { path, hash, expected } of plan.send) {
    if (!stillHas(path, hash)) continue;
    expect(there.get(path) ?? null).toBe(expected);
    there.set(path, hash);
    base.set(path, hash);
  }
};
const planOf = (world: World) => planFolderSync(inputOf(world));

describe("decideFile", () => {
  it.each(TABLE)("%s", (_name, base, here, there, decision, moves) => {
    expect(decideFile(base, here, there)).toBe(decision);
    expect(
      planFolderSync(inputOf({ base: only(base), here: only(here), there: only(there) })),
    ).toEqual({ ...EMPTY, ...moves });
  });

  it("covers every way three versions relate", () => {
    const contents = [undefined, "A", "B", "C"];
    // The same relation under any names of the versions.
    const relation = (all: ReadonlyArray<Content>) => {
      const names = new Map<string, number>();
      return all
        .map((content) => {
          if (content === undefined) return "-";
          if (!names.has(content)) names.set(content, names.size);
          return names.get(content);
        })
        .join("");
    };
    const listed = new Set(TABLE.map(([, ...row]) => relation(row.slice(0, 3) as Array<Content>)));
    for (const base of contents)
      for (const here of contents)
        for (const there of contents) expect(listed).toContain(relation([base, here, there]));
    expect(listed.size).toBe(TABLE.length);
  });
});

describe("planFolderSync", () => {
  it.each([
    ["two files", "f.txt", "g.txt"],
    ["a file and an earlier version from Cloud", "f.txt", besidePath("f.txt", 1)],
  ])("ends in step without losing a version, from every state of %s", (_name, one, other) => {
    // The person may save either of them while the first sync runs.
    for (const edited of [undefined, one, other]) endsInStep(one, other, edited);
  });
  const endsInStep = (one: string, other: string, edited: string | undefined) => {
    const contents = [undefined, "A", "B", "C"];
    const states = contents.flatMap((base) =>
      contents.flatMap((here) => contents.map((there) => ({ base, here, there }))),
    );
    for (const first of states)
      for (const second of states) {
        const pick = (side: "base" | "here" | "there") =>
          new Map(
            [[one, first[side]] as const, [other, second[side]] as const].flatMap(
              ([path, content]) => (content === undefined ? [] : [[path, content] as const]),
            ),
          );
        const world: World = { here: pick("here"), there: pick("there"), base: pick("base") };
        const before = { here: new Map(world.here), there: new Map(world.there) };
        const lastInStep = new Map(world.base);
        const plan = planOf(world);
        if (edited !== undefined) world.here.set(edited, "D");
        apply(world, plan, edited);
        for (let pass = 0; pass < 3; pass += 1) apply(world, planOf(world));

        const left = planOf(world);
        // Only what the person decides is open.
        expect(left).toEqual({ ...EMPTY, ask: left.ask });
        for (const { path } of left.ask) {
          expect(world.here.get(path)).toBe(lastInStep.get(path));
          expect(world.there.has(path)).toBe(false);
        }
        if (edited !== undefined) expect(world.here.get(edited)).toBe("D");
        const asked = new Set(left.ask.map(({ path }) => path));
        expect(new Map([...world.here].filter(([path]) => !asked.has(path)))).toEqual(world.there);
        // A version somebody made since is still in the folder, under its name or beside it.
        for (const side of [before.here, before.there])
          for (const [path, content] of side) {
            if (content === lastInStep.get(path)) continue;
            // The person had this one and saved over it.
            if (path === edited && content === before.here.get(path)) continue;
            const names = [path, besidePath(path, 1), besidePath(path, 2)];
            expect(names.map((name) => world.here.get(name))).toContain(content);
          }
      }
  };

  it("moves nothing a side has without its content, and says what is behind for it", () => {
    const heldHere = [{ path: "f", hash: "B" }];
    const stuck = (reason: "too_large" | "failed") => [{ path: "f", reason }];
    // The file is on both sides. Each row: last in step, the other side's, then what a side says
    // that holds its own as a link, couldn't read it, or has it too large.
    for (const [base, there, link, unread, large] of [
      [undefined, undefined, {}, {}, {}],
      ["A", "A", {}, {}, { stuck: stuck("too_large") }],
      ["A", undefined, {}, { ask: [{ path: "f", hash: "A" }] }, {}],
      [
        undefined,
        "B",
        { excludedThere: [{ path: "f", reason: "link" }] },
        { heldHere },
        { beside: [{ path: "f", ...file("B"), ...BESIDE }] },
      ],
      [
        "A",
        "B",
        { excludedThere: [{ path: "f", reason: "link" }] },
        { heldHere },
        { beside: [{ path: "f", ...file("B"), ...BESIDE }] },
      ],
    ] as const)
      for (const [reason, said] of [
        ["link", link],
        ["unread", unread],
        ["large", large],
      ] as const)
        expect(
          planFolderSync(
            inputOf(
              { base: only(base), there: only(there) },
              { here: holding(["f", "g"], reason) },
            ),
          ),
        ).toEqual({ ...EMPTY, ...said });
    // Held there: what is new or changed here can't go, and may be a change there as well.
    for (const [base, here, changed] of [
      [undefined, undefined, false],
      ["A", "A", false],
      ["A", undefined, false],
      ["A", "B", true],
      [undefined, "B", true],
    ] as const) {
      const plan = (reason: Parameters<typeof holding>[1]) =>
        planFolderSync(
          inputOf({ base: only(base), here: only(here) }, { there: holding(["f"], reason) }),
        );
      expect(plan("ignored")).toEqual(EMPTY);
      expect(plan("large")).toEqual({ ...EMPTY, stuck: changed ? stuck("too_large") : [] });
      expect(plan("unread")).toEqual({
        ...EMPTY,
        heldThere: ["f"],
        stuck: changed ? stuck("failed") : [],
      });
    }
    // With a folder that holds it, and for that folder only.
    const deep = { base: { "a/b/f": "A", "ab/f": "A" }, here: { "a/b/f": "B", "ab/f": "A" } };
    expect(planFolderSync(inputOf(deep, { there: holding(["a"], "unread") }))).toEqual({
      ...EMPTY,
      ask: [{ path: "ab/f", hash: "A" }],
      heldThere: ["a"],
      stuck: [{ path: "a/b/f", reason: "failed" }],
    });
  });

  it("leaves a file there that a rule here leaves out", () => {
    const plan = planFolderSync(
      inputOf(
        { there: { "a.log": "B", "a.txt": "B" } },
        {
          here: { excludes: (path) => path.endsWith(".log") || path === "logs" },
          there: { emptyFolders: ["logs", "notes"] },
        },
      ),
    );
    expect(plan.excludedThere).toEqual([{ path: "a.log", reason: "ignored" }]);
    expect(plan.save.map(({ path }) => path)).toEqual(["a.txt"]);
    expect(plan.foldersHere).toEqual(["notes"]);
  });

  it("puts a new file there before it replaces one", () => {
    const plan = planFolderSync(
      inputOf({
        base: { a: "A", c: "A" },
        here: { a: "B", b: "B", c: "B", d: "B" },
        there: { a: "A", c: "A" },
      }),
    );
    expect(plan.send.map(({ path }) => path)).toEqual(["b", "d", "a", "c"]);
  });

  it("leaves a new folder that is over the limit whole, and moves all of the rest", () => {
    const files = new Map([
      ["report.txt", file("B", 90)],
      ["slides.txt", file("B", 90)],
      ["env/lib/a", file("B", 60)],
      ["env/lib/b", file("B", 1)],
      ["env/c", file("B", 40)],
      ["known/new/d", file("B", 5)],
    ]);
    const known = { "known/x": "A" };
    const limits = { maxBytes: 100 };
    const saved = planFolderSync(
      inputOf({ base: known, here: known }, { there: { ...sideOf(known), files }, ...limits }),
    );
    const rest = ["known/new/d", "report.txt", "slides.txt"];
    expect(saved.save.map(({ path }) => path)).toEqual(rest);
    expect(saved.hugeThere).toEqual(["env"]);
    const sent = planFolderSync(inputOf({}, { here: { files }, maxFiles: 2 }));
    expect(sent.send.map(({ path }) => path)).toEqual(rest);
    expect(sent.hugeHere).toEqual(["env"]);
  });

  it("keeps names apart that a disk takes for the same one", () => {
    const there = { "Plan.txt": "B", "plan.txt": "C", "Docs/a": "B", "docs/b": "B" };
    const plan = (ignoresCase: boolean, here: Files) => {
      const { save, clashThere } = planFolderSync(
        inputOf({ here, there, base: here }, { here: { ignoresCase } }),
      );
      return { saved: save.map(({ path }) => path), clashes: clashThere };
    };
    expect(plan(false, {})).toEqual({
      saved: ["Docs/a", "Plan.txt", "docs/b", "plan.txt"],
      clashes: [],
    });
    expect(plan(true, {})).toEqual({
      saved: ["Docs/a", "Plan.txt"],
      clashes: ["docs/b", "plan.txt"],
    });
    // The name here stays the one it is, whichever the workspace has first.
    expect(plan(true, { "plan.txt": "A", "docs/c": "A" })).toEqual({
      saved: ["docs/b", "plan.txt"],
      clashes: ["Docs/a", "Plan.txt"],
    });
    expect(plan(true, { ["É.txt".normalize("NFD")]: "A" }).clashes).toEqual(["docs/b", "plan.txt"]);
  });

  it("puts no file where the other side has a folder, nor the other way round", () => {
    // An agent made a folder of the file `a`: `a` is asked about first.
    expect(
      planFolderSync(inputOf({ base: { a: "A" }, here: { a: "A" }, there: { "a/b": "B" } })),
    ).toEqual({ ...EMPTY, ask: [{ path: "a", hash: "A" }], clashThere: ["a/b"] });
    expect(
      planFolderSync(inputOf({ base: { "a/b": "A" }, here: { "a/b": "A" }, there: { a: "B" } })),
    ).toEqual({ ...EMPTY, ask: [{ path: "a/b", hash: "A" }], clashThere: ["a"] });
    // The person did: the file there goes first, and then the folder fits.
    expect(
      planFolderSync(inputOf({ base: { a: "A" }, here: { "a/b": "B" }, there: { a: "A" } })),
    ).toEqual({
      ...EMPTY,
      remove: [{ path: "a", expected: "A" }],
      send: [{ path: "a/b", ...file("B"), expected: null }],
    });
    expect(
      planFolderSync(inputOf({ here: { "a/b": "B" }, there: { "a/b/c": "B" } })),
    ).toMatchObject({ clashHere: ["a/b"], clashThere: ["a/b/c"] });
    // A folder that holds only what stays is there all the same.
    expect(
      planFolderSync(
        inputOf({ there: { a: "B" } }, { here: holding(["a/node_modules"], "packages") }),
      ),
    ).toMatchObject({ save: [], clashThere: ["a"] });
  });

  it("makes an empty folder once and never deletes one", () => {
    const here = { emptyFolders: ["in", "both"] };
    const there = { emptyFolders: ["out", "both"] };
    expect(planFolderSync(inputOf({}, { here, there }))).toEqual({
      ...EMPTY,
      foldersThere: ["in"],
      foldersHere: ["out"],
    });
    expect(
      planFolderSync(inputOf({}, { here, there, baseFolders: ["in", "out", "both"] })),
    ).toEqual(EMPTY);
    // It isn't empty there any more.
    expect(
      planFolderSync(inputOf({ there: { "in/x": "A" }, base: {} }, { here })).foldersThere,
    ).toEqual(["both"]);
  });
});

describe("names", () => {
  it.each([
    "/etc/passwd",
    "../secret",
    "a/../../secret",
    "a/./b",
    "a//b",
    "",
    ".",
    "..",
    "C:\\Windows",
    "C:/Windows",
    "a\\b",
    "a/CON",
    "con.txt",
    "LPT1.docx",
    "com¹",
    "CONIN$",
    "a:stream",
    "what?.txt",
    "a*",
    "tab\tname",
    "nul\u0000l",
    "dot.",
    "space ",
    "a /b",
    "\ud800",
    "x".repeat(256),
    `${"long/".repeat(300)}a`,
    ".git/config",
    "a/.GIT/hooks/pre-commit",
    "node_modules/x/index.js",
    ".env",
    ".env.local",
    "deep/.ENV",
    ".ssh/config",
    "id_rsa",
    "server.pem",
    "~$Plan.docx",
    ".DS_Store",
    "a/Thumbs.db",
    ".libraos-saving-1",
  ])("refuses %j from the other side", (path) => {
    expect(isSyncedPath(path)).toBe(false);
  });

  it.each([
    "Plan.docx",
    "a/b/c.txt",
    "Ünïcode – 文書.pdf",
    "console.txt",
    "com10",
    "null",
    ".gitignore",
    "environment",
    "Presentation.key",
    "..name",
  ])("takes %j", (path) => {
    expect(isSyncedPath(path)).toBe(true);
  });

  it("says why a name stays, and nothing about junk", () => {
    expect(staysOfName(".env.production")).toEqual({ reason: "credentials" });
    expect(staysOfName("node_modules")).toEqual({ reason: "packages" });
    expect(staysOfName(".git")).toEqual({ reason: "git" });
    expect(staysOfName("aux")).toEqual({ reason: "name" });
    expect(staysOfName("~$Plan.docx")).toEqual({ reason: null });
    expect(staysOfName("Plan.docx")).toBeUndefined();
  });

  it("names the version from Cloud beside the other", () => {
    expect(besidePath("a/Plan.docx", 1)).toBe("a/Plan (from Cloud).docx");
    expect(besidePath("a.b/Plan", 2)).toBe("a.b/Plan (from Cloud 2)");
    expect(besidePath(".gitignore", 1)).toBe(".gitignore (from Cloud)");
    expect(besidePath("archive.tar.gz", 1)).toBe("archive.tar (from Cloud).gz");
    const long = besidePath(`${"é".repeat(125)}.docx`, 1);
    expect(isPortableName(long)).toBe(true);
    expect(long.endsWith(" (from Cloud).docx")).toBe(true);
  });

  it("finds the marks programs leave beside an open document", () => {
    expect(openDocumentMarks("Quarterly.docx")).toContain("~$arterly.docx");
    expect(openDocumentMarks("Costs.xlsx")).toContain("~$Costs.xlsx");
    expect(openDocumentMarks("Notes.odt")).toContain(".~lock.Notes.odt#");
  });

  it("folds what one disk takes for the same name", () => {
    expect(foldCase("É/Plan")).toBe(foldCase("é/plan".normalize("NFD")));
    expect(foldCase("a")).not.toBe(foldCase("b"));
  });
});
