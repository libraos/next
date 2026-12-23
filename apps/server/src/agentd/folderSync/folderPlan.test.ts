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
  ...more,
});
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
  laterHere: [],
  laterThere: [],
  clashHere: [],
  clashThere: [],
  excludedThere: [],
};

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
    { beside: [{ path: "f", ...file("C"), here: "B" }] },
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
    { beside: [{ path: "f", ...file("C"), here: "B" }] },
  ],
];
const only = (content: Content): Files => (content === undefined ? {} : { f: content });

/** What a sync does with a plan, on plain maps. */
const apply = (world: World, plan: Plan) => {
  const { here, there, base } = world;
  for (const { path, hash } of plan.agree) base.set(path, hash);
  for (const path of plan.gone) base.delete(path);
  for (const { path, hash, expected } of plan.save) {
    expect(here.get(path) ?? null).toBe(expected);
    here.set(path, hash);
    base.set(path, hash);
  }
  for (const { path, hash, here: mine } of plan.beside) {
    expect(here.get(path)).toBe(mine);
    let attempt = 1;
    while ((here.get(besidePath(path, attempt)) ?? hash) !== hash) attempt += 1;
    here.set(besidePath(path, attempt), hash);
    base.set(path, hash);
  }
  for (const { path, expected } of plan.remove) {
    expect(there.get(path)).toBe(expected);
    there.delete(path);
    base.delete(path);
  }
  for (const { path, hash, expected } of plan.send) {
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
  it("ends in step without losing a version, from every state of two files", () => {
    const contents = [undefined, "A", "B", "C"];
    const states = contents.flatMap((base) =>
      contents.flatMap((here) => contents.map((there) => ({ base, here, there }))),
    );
    for (const first of states)
      for (const second of states) {
        const pick = (side: "base" | "here" | "there") =>
          new Map(
            [["f.txt", first[side]] as const, ["g.txt", second[side]] as const].flatMap(
              ([path, content]) => (content === undefined ? [] : [[path, content] as const]),
            ),
          );
        const world: World = { here: pick("here"), there: pick("there"), base: pick("base") };
        const before = { here: new Map(world.here), there: new Map(world.there) };
        const lastInStep = new Map(world.base);
        for (let pass = 0; pass < 3; pass += 1) apply(world, planOf(world));

        const left = planOf(world);
        // Only what the person decides is open.
        expect(left).toEqual({ ...EMPTY, ask: left.ask });
        for (const { path } of left.ask) {
          expect(world.here.get(path)).toBe(lastInStep.get(path));
          expect(world.there.has(path)).toBe(false);
        }
        const asked = new Set(left.ask.map(({ path }) => path));
        expect(new Map([...world.here].filter(([path]) => !asked.has(path)))).toEqual(world.there);
        // A version somebody made since is still in the folder, under its name or beside it.
        for (const side of [before.here, before.there])
          for (const [path, content] of side) {
            if (content === lastInStep.get(path)) continue;
            expect([world.here.get(path), world.here.get(besidePath(path, 1))]).toContain(content);
          }
      }
  });

  it("decides nothing about a file one side only can't name", () => {
    for (const [, base, here, there] of TABLE)
      for (const stays of [["f"], ["f", "g"]]) {
        const sides = { base: only(base), here: only(here), there: only(there) };
        expect(planFolderSync(inputOf(sides, { here: { stays } }))).toEqual(EMPTY);
        expect(planFolderSync(inputOf(sides, { there: { stays } }))).toEqual(EMPTY);
      }
    const deep = { base: { "a/b/f": "A", "ab/f": "A" }, here: { "a/b/f": "A", "ab/f": "A" } };
    expect(planFolderSync(inputOf(deep, { there: { stays: ["a"] } }))).toEqual({
      ...EMPTY,
      ask: [{ path: "ab/f", hash: "A" }],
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
    expect(plan.excludedThere).toEqual(["a.log"]);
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

  it("moves the smaller files first and says which wait", () => {
    const files = new Map([
      ["big", file("B", 60)],
      ["mid", file("B", 41)],
      ["one", file("B", 40)],
      ["two", file("B", 20)],
    ]);
    const limits = { maxBytes: 100 };
    const sent = planFolderSync(inputOf({}, { here: { files }, ...limits }));
    expect(sent.send.map(({ path }) => path)).toEqual(["one", "two"]);
    expect(sent.laterHere).toEqual(["mid", "big"]);
    const saved = planFolderSync(inputOf({ here: { mid: "A" } }, { there: { files }, ...limits }));
    // One goes beside, out of the same room.
    expect(saved.beside.map(({ path }) => path)).toEqual(["mid"]);
    expect(saved.save.map(({ path }) => path)).toEqual(["two"]);
    expect(saved.laterThere).toEqual(["one", "big"]);
    // Exactly the limit still goes; one file more than allowed doesn't.
    const exact = new Map([
      ["a", file("B", 50)],
      ["b", file("B", 50)],
    ]);
    expect(planFolderSync(inputOf({}, { here: { files: exact }, ...limits })).laterHere).toEqual(
      [],
    );
    expect(planFolderSync(inputOf({}, { here: { files: exact }, maxFiles: 1 })).laterHere).toEqual([
      "b",
    ]);
  });

  it("leaves a new folder that is over the limit whole, and brings the rest", () => {
    const files = new Map([
      ["report.txt", file("B", 90)],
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
    expect(saved.save.map(({ path }) => path)).toEqual(["known/new/d", "report.txt"]);
    expect(saved.laterThere).toEqual(["env"]);
    const sent = planFolderSync(inputOf({}, { here: { files }, maxFiles: 2 }));
    expect(sent.send.map(({ path }) => path)).toEqual(["known/new/d", "report.txt"]);
    expect(sent.laterHere).toEqual(["env"]);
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
      planFolderSync(inputOf({ there: { a: "B" } }, { here: { stays: ["a/node_modules"] } })),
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
