// oxlint-disable-next-line effecttsgo/node-builtin-import -- a lying workspace names a hash synchronously
import * as NodeCrypto from "node:crypto";

import { expect, it } from "@effect/vitest";
import {
  AGENTD_FOLDER_SYNC_MAX_BYTES,
  type AgentdFolderSync,
} from "@t3tools/contracts/agentdFolderSync";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { layerIgnoringCase } from "./folderDiskFaults.testkit.ts";
import { FolderSyncLinkError } from "./FolderSyncAccess.ts";
import { layerTestHost, makeWorld, workspaceId } from "./FolderSync.testkit.ts";

const savedFiles = (folder: AgentdFolderSync) =>
  folder.saves.map(({ files }) => files.map(({ path, change }) => `${change} ${path}`));
const hasSaves = (count: number) => (folder: AgentdFolderSync) =>
  folder.saves.length === count && folder.status.state === "in_step";

it.live("copies a folder, saves what an agent changed, and undoes it on both sides", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, projectId } = world;
    yield* here.put("Plan.txt", "plan 1");
    yield* here.put("notes/One.txt", "one");
    yield* here.put(".env", "KEY=1");
    const { sync, start, until, bring } = yield* world.boot;

    expect(yield* sync.check({ projectId })).toEqual({
      allowed: true,
      name: "Client docs",
      files: 2,
      bytes: 9,
      stays: [{ path: ".env", reason: "credentials" }],
      staysTotal: 1,
    });
    const started = yield* start;
    expect(started.environmentId).toBe(workspaceId);
    expect(yield* there.tree).toEqual({ "Plan.txt": "plan 1", "notes/One.txt": "one" });
    const copy = yield* workspace.projects.getById(started.projectId);
    expect(Option.getOrThrow(copy).title).toBe("Client docs");
    // Asked again, it is the same copy.
    expect(yield* start).toEqual(started);

    const turn = yield* workspace.turn(
      "a",
      1,
      Effect.all([
        there.put("Plan.txt", "plan 2"),
        there.put("out/Report.txt", "report"),
        there.put(".env.local", "KEY=2"),
      ]),
    );
    const saved = yield* until(hasSaves(1));
    expect(savedFiles(saved)).toEqual([["changed Plan.txt", "new out/Report.txt"]]);
    expect(saved.saves[0]).toMatchObject({ turns: [turn], undo: "available", filesTotal: 2 });
    expect(saved.staysThere).toEqual([{ path: ".env.local", reason: "credentials" }]);
    expect(yield* here.tree).toEqual({
      ".env": "KEY=1",
      "Plan.txt": "plan 2",
      "notes/One.txt": "one",
      "out/Report.txt": "report",
    });

    // The person edits one of them: Undo asks first, and changes nothing until told.
    yield* here.put("Plan.txt", "plan 2, edited");
    const undo = { folderId: started.folderId, saveId: saved.saves[0]!.saveId };
    const first = yield* sync.undo({ ...undo, edited: "ask" });
    expect(first).toMatchObject({ kind: "asks", edited: ["Plan.txt"] });
    expect((yield* here.tree)["out/Report.txt"]).toBe("report");
    // An edit made while the question is open wasn't in it, so it is asked again.
    let answer = first;
    for (const [path, content, edited] of [
      ["Plan.txt", "plan 2, edited more", ["Plan.txt"]],
      ["out/Report.txt", "report, edited", ["Plan.txt", "out/Report.txt"]],
    ] as const) {
      yield* here.put(path, content);
      const { asked } = answer as Extract<typeof answer, { readonly kind: "asks" }>;
      answer = yield* sync.undo({ ...undo, edited: "replace", asked });
      expect(answer).toMatchObject({ kind: "asks", edited });
      expect((yield* here.tree)[path]).toBe(content);
    }
    const { asked } = answer as Extract<typeof answer, { readonly kind: "asks" }>;
    expect(yield* sync.undo({ ...undo, edited: "replace", asked })).toEqual({
      kind: "undone",
      files: ["Plan.txt", "out/Report.txt"],
      left: [],
      waiting: [],
    });
    expect(yield* here.tree).toEqual({
      ".env": "KEY=1",
      "Plan.txt": "plan 1",
      "notes/One.txt": "one",
    });
    expect((yield* bring(started.folderId)).folder.saves[0]?.undo).toBe("undone");
    expect(yield* there.tree).toEqual({
      ".env.local": "KEY=2",
      "Plan.txt": "plan 1",
      "notes/One.txt": "one",
    });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("lets neither side's version of a file go when both changed it", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    yield* here.put("Plan.docx", "plan 1");
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const { turn, end } = yield* workspace.beginTurn("a");
    yield* until(({ notBack }) => notBack.turnRunning);
    // Nothing changed here, so the agent has the newest version of everything.
    expect((yield* bring(folderId)).ready).toBe(true);
    yield* there.put("Plan.docx", "plan 2, cloud");
    yield* here.put("Plan.docx", "plan 2, here");
    // Nothing moves while the agent works.
    yield* until(({ status }) => status.state === "waiting" && status.reason === "turn_running");
    const during = yield* bring(folderId);
    expect(during).toMatchObject({
      ready: false,
      folder: {
        status: { reason: "turn_running", files: ["Plan.docx"] },
        notBack: { turnRunning: true },
        saves: [],
      },
    });
    expect(yield* there.tree).toEqual({ "Plan.docx": "plan 2, cloud" });
    yield* end;

    const saved = yield* until(hasSaves(1));
    expect(saved.saves[0]).toMatchObject({
      turns: [turn],
      files: [{ path: "Plan (from Cloud).docx", change: "beside", of: "Plan.docx" }],
    });
    const both = { "Plan.docx": "plan 2, here", "Plan (from Cloud).docx": "plan 2, cloud" };
    expect(yield* here.tree).toEqual(both);
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* there.tree).toEqual(both);
    expect(yield* here.tree).toEqual(both);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("asks before a file an agent deleted goes, and puts it back", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    yield* here.put("a/Old.txt", "old");
    yield* here.put("a/Keep.txt", "keep");
    yield* here.put("Mine.txt", "mine");
    yield* here.put("Edited.txt", "1");
    const { sync, start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const turn = yield* workspace.turn("a", 1, there.remove("a"));
    const asked = yield* until(({ deletions }) => deletions.length > 0);
    expect(asked.deletions).toMatchObject([
      { path: "a/Keep.txt", turns: [turn] },
      { path: "a/Old.txt", turns: [turn] },
    ]);
    expect(yield* here.tree).toMatchObject({ "a/Old.txt": "old", "a/Keep.txt": "keep" });

    expect(
      yield* sync.answerDeletion({ folderId, paths: ["a/Keep.txt", "Mine.txt"], answer: "keep" }),
    ).toEqual({ deleted: [], kept: ["a/Keep.txt"], waiting: [] });
    expect(
      yield* sync.answerDeletion({ folderId, paths: ["a/Old.txt"], answer: "delete" }),
    ).toEqual({ deleted: ["a/Old.txt"], kept: [], waiting: [] });
    // Deleted here, and unchanged there: gone there as well. Changed there: it comes back.
    yield* here.remove("Mine.txt");
    yield* here.remove("Edited.txt");
    yield* there.put("Edited.txt", "2");
    const { ready, folder } = yield* bring(folderId);
    expect(ready).toBe(true);
    const left = { "a/Keep.txt": "keep", "Edited.txt": "2" };
    expect(yield* here.tree).toEqual(left);
    expect(yield* there.tree).toEqual(left);
    expect(folder.deletions).toEqual([]);
    expect(savedFiles(folder)).toEqual([["deleted a/Old.txt"], ["new Edited.txt"]]);
    expect(folder.saves[0]?.turns).toEqual([turn]);
    expect(folder.saves[1]?.turns).toEqual([]);

    const saveId = folder.saves[0]!.saveId;
    expect(yield* sync.undo({ folderId, saveId, edited: "ask" })).toMatchObject({
      kind: "undone",
      files: ["a/Old.txt"],
    });
    yield* bring(folderId);
    expect(yield* there.tree).toEqual({ ...left, "a/Old.txt": "old" });
    expect(yield* here.tree).toEqual({ ...left, "a/Old.txt": "old" });
    // A chat can still show a save that is no longer listed: the folder is copied all the same.
    const dropped = sync.undo({ folderId, saveId: "of long ago", edited: "ask" });
    expect((yield* Effect.flip(dropped)).reason).toBe("undo_expired");
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("saves what ended while this computer was off, for two threads on one copy", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    yield* here.put("One.txt", "1");
    yield* here.put("Two.txt", "1");
    const before = yield* world.boot;
    const { folderId, projectId } = yield* before.start;
    yield* before.stop;

    const a = yield* workspace.beginTurn("a");
    const b = yield* workspace.beginTurn("b");
    yield* there.put("One.txt", "2");
    yield* a.end;
    // One of the two still works, so nothing is saved yet.
    const after = yield* world.boot;
    yield* after.until(({ status }) => status.state === "waiting");
    expect(yield* here.tree).toEqual({ "One.txt": "1", "Two.txt": "1" });
    yield* there.put("Two.txt", "2");
    yield* b.end;
    const saved = yield* after.until(hasSaves(1));
    expect(saved.saves[0]?.turns).toEqual([a.turn, b.turn]);
    expect(yield* here.tree).toEqual({ "One.txt": "2", "Two.txt": "2" });
    // Two more threads find the same copy, also when they ask at the same time.
    const asked = yield* Effect.all([after.start, after.start], { concurrency: "unbounded" });
    expect(asked).toMatchObject([
      { folderId, projectId },
      { folderId, projectId },
    ]);
    expect(yield* workspace.copies).toHaveLength(1);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("finds out what a crash between a file and the state left", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults } = world;
    yield* here.put("a.txt", "1");
    yield* here.put("b.txt", "1");
    const before = yield* world.boot;
    const { folderId } = yield* before.start;
    // The first file is written, the second is out of its place, and then the server is gone.
    const crashed = yield* Deferred.make<void>();
    faults.before = (move, path) =>
      move === "link" && path === `${world.root}/b.txt`
        ? Deferred.succeed(crashed, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.void;
    const turn = yield* workspace.turn(
      "a",
      1,
      Effect.all([there.put("a.txt", "2"), there.put("b.txt", "2")]),
    );
    yield* Deferred.await(crashed);
    faults.fail = () => "EIO";
    yield* before.stop;
    faults.before = () => Effect.void;
    faults.fail = () => null;
    const left = yield* here.tree;
    expect(left).toMatchObject({ "a.txt": "2" });
    expect(left).not.toHaveProperty(["b.txt"]);
    // It is the person's file, so it is back at the next start, whoever is signed in.
    yield* world.signIn(null);
    const nobody = yield* world.boot;
    yield* nobody.sync.subscribe.pipe(
      Stream.tap(() => world.signIn(null)),
      Stream.take(2),
      Stream.runDrain,
    );
    expect(yield* here.tree).toEqual({ "a.txt": "2", "b.txt": "1" });
    yield* nobody.stop;
    yield* world.signIn("team:ada@example.com");

    const after = yield* world.boot;
    const saved = yield* after.until(({ saves }) => saves[0]?.files.length === 2);
    // One reply is one save, also when its first part was never said to be done.
    expect(savedFiles(saved)).toEqual([["changed a.txt", "changed b.txt"]]);
    expect(saved.saves[0]?.turns).toEqual([turn]);
    expect(yield* here.tree).toEqual({ "a.txt": "2", "b.txt": "2" });
    const { saveId } = saved.saves[0]!;
    expect(yield* after.sync.undo({ folderId, saveId, edited: "ask" })).toMatchObject({
      kind: "undone",
      files: ["a.txt", "b.txt"],
    });
    expect(yield* here.tree).toEqual({ "a.txt": "1", "b.txt": "1" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("never replaces a save made here while a reply comes in, also without hard links", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults, root } = world;
    yield* here.put("Plan.xlsx", "old");
    const { start, until, sync, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const target = `${root}/Plan.xlsx`;
    faults.fail = (move, path) => (move === "link" && path.startsWith(`${root}/`) ? "EPERM" : null);
    let saved = false;
    faults.before = (move, path) =>
      move !== "rename" || path !== target || saved
        ? Effect.void
        : Effect.gen(function* () {
            // The old one is out of its place, and the new one is about to take it.
            if ("Plan.xlsx" in (yield* here.tree)) return;
            saved = true;
            yield* here.put("Plan.xlsx", "last save");
          });
    yield* workspace.turn("a", 1, there.put("Plan.xlsx", "cloud"));
    const both = { "Plan.xlsx": "last save", "Plan (from Cloud).xlsx": "cloud" };
    const done = yield* until(({ saves }) => saves.length === 1);
    expect(savedFiles(done)).toEqual([["beside Plan (from Cloud).xlsx"]]);
    expect(yield* here.tree).toEqual(both);
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* there.tree).toEqual(both);
    const { saveId } = done.saves[0]!;
    yield* sync.undo({ folderId, saveId, edited: "ask" });
    expect(yield* here.tree).toEqual({ "Plan.xlsx": "last save" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("brings back what a program wrote to a file it had open while a reply replaced it", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults, root } = world;
    const fs = yield* FileSystem.FileSystem;
    const [old, edit] = ["o".repeat(2 * 1024 * 1024), "e".repeat(2 * 1024 * 1024)];
    yield* here.put("Plan.xlsx", old);
    const { start, until, sync, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const editor = yield* fs.open(`${root}/Plan.xlsx`, { flag: "r+" });
    yield* workspace.turn("a", 1, there.put("Plan.xlsx", "cloud"));
    const saved = yield* until(hasSaves(1));
    // As long as it can't come back, the folder says that it waits.
    faults.fail = (move, path) =>
      (move === "rename" || move === "link") && path.includes("(recovered)") ? "EACCES" : null;
    yield* editor.writeAll(new TextEncoder().encode(edit));
    const waiting = yield* until(({ status }) => status.state === "waiting");
    expect(waiting.status).toMatchObject({ reason: "file_open", files: ["Plan.xlsx"] });
    expect(yield* here.tree).toEqual({ "Plan.xlsx": "cloud" });
    faults.fail = () => null;
    yield* until(({ status }) => status.state === "in_step");
    const both = { "Plan.xlsx": "cloud", "Plan (recovered).xlsx": edit };
    expect(yield* here.tree).toEqual(both);
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* there.tree).toEqual(both);
    const { saveId } = saved.saves[0]!;
    yield* sync.undo({ folderId, saveId, edited: "ask" });
    expect(yield* here.tree).toEqual({ ...both, "Plan.xlsx": old });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("brings back what a program in the workspace wrote to a file this computer replaced", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    const fs = yield* FileSystem.FileSystem;
    yield* here.put("Plan.txt", "old");
    yield* here.put("Gone.txt", "old");
    const { start, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const editors = yield* Effect.forEach(["Plan.txt", "Gone.txt"], (path) =>
      there.at(path).pipe(Effect.flatMap((file) => fs.open(file, { flag: "r+" }))),
    );
    yield* here.put("Plan.txt", "here");
    yield* here.remove("Gone.txt");
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* there.tree).toEqual({ "Plan.txt": "here" });
    const back = yield* Queue.unbounded<string>();
    workspace.faults.before = (move, path) =>
      move === "rename" && path.includes("(recovered)") ? Queue.offer(back, path) : Effect.void;
    for (const editor of editors) yield* editor.writeAll(new TextEncoder().encode("new"));
    yield* Queue.takeN(back, 2);
    expect((yield* bring(folderId)).ready).toBe(true);
    const all = {
      "Plan.txt": "here",
      "Plan (recovered).txt": "new",
      "Gone (recovered).txt": "new",
    };
    expect(yield* there.tree).toEqual(all);
    expect(yield* here.tree).toEqual(all);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("deletes nothing in a workspace too full to hold it, so a newer result comes back", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    yield* here.put("Plan.xlsx", "old");
    yield* here.put("Same.txt", "1");
    const { start, bring } = yield* world.boot;
    const { folderId } = yield* start;
    workspace.faults.fail = (move) => (move === "makeDirectory" ? "ENOSPC" : null);
    yield* here.remove("Plan.xlsx");
    yield* here.remove("Same.txt");
    const full = yield* bring(folderId);
    expect(full).toMatchObject({
      ready: false,
      folder: { status: { reason: "workspace_disk_full", files: ["Plan.xlsx", "Same.txt"] } },
    });
    expect(yield* there.tree).toEqual({ "Plan.xlsx": "old", "Same.txt": "1" });
    // A program there goes on writing to the one it has open.
    yield* there.put("Plan.xlsx", "new");
    workspace.faults.fail = () => null;
    const { folder } = yield* bring(folderId);
    expect(folder.status).toEqual({ state: "in_step" });
    expect(yield* here.tree).toEqual({ "Plan.xlsx": "new" });
    expect(yield* there.tree).toEqual({ "Plan.xlsx": "new" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("waits for an open document and a full disk, and never calls them saved", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults, root } = world;
    yield* here.put("Open.docx", "1");
    yield* here.put("Free.txt", "1");
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    faults.fail = (move, path) =>
      move === "rename" && path === `${root}/Open.docx` ? "EBUSY" : null;
    const first = yield* workspace.turn(
      "a",
      1,
      Effect.all([there.put("Open.docx", "2"), there.put("Free.txt", "2")]),
    );
    const waiting = yield* until(
      ({ status }) => status.state === "waiting" && status.reason === "file_open",
    );
    expect(waiting).toMatchObject({
      status: { files: ["Open.docx"] },
      notBack: { files: ["Open.docx"] },
    });
    expect(savedFiles(waiting)).toEqual([["changed Free.txt"]]);
    expect(yield* here.tree).toEqual({ "Open.docx": "1", "Free.txt": "2" });

    faults.fail = (move, path) => (move === "write" && path.startsWith(root) ? "ENOSPC" : null);
    const full = yield* bring(folderId);
    expect(full.folder.status).toMatchObject({ reason: "disk_full", files: ["Open.docx"] });
    expect(yield* here.tree).toEqual({ "Open.docx": "1", "Free.txt": "2" });

    faults.fail = () => null;
    const done = yield* bring(folderId);
    expect(done.folder).toMatchObject({
      status: { state: "in_step" },
      notBack: { files: [], turnRunning: false },
    });
    // It belongs to the turn that made it, however late it is saved.
    expect(savedFiles(done.folder)).toEqual([["changed Free.txt", "changed Open.docx"]]);
    expect(done.folder.saves[0]?.turns).toEqual([first]);
    expect(yield* here.tree).toEqual({ "Open.docx": "2", "Free.txt": "2" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("saves once the workspace answers again, and doesn't mind one that sleeps", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, online } = world;
    yield* here.put("a.txt", "1");
    const first = yield* world.boot;
    const { folderId } = yield* first.start;
    yield* first.stop;
    online.now = false;
    const tried = yield* Queue.unbounded<void>();
    online.before = async () => void Queue.offerUnsafe(tried, undefined);
    const { until, bring } = yield* world.boot;
    // Nothing is owed, so a sleeping workspace is no news until a message is sent to it.
    yield* Queue.takeN(tried, 3);
    expect((yield* until(() => true)).status).toEqual({ state: "in_step" });
    const asked = yield* bring(folderId);
    expect(asked).toMatchObject({
      ready: false,
      folder: { status: { reason: "workspace_unreachable" }, notBack: { files: [] } },
    });
    online.now = true;
    yield* until(({ status }) => status.state === "in_step");
    const { end } = yield* workspace.beginTurn("a");
    yield* until(({ notBack }) => notBack.turnRunning);
    online.now = false;
    yield* there.put("a.txt", "2");
    yield* end;
    const away = yield* until(
      ({ status }) => status.state === "waiting" && status.reason === "workspace_unreachable",
    );
    expect(away.notBack.turnRunning).toBe(true);
    expect(yield* here.tree).toEqual({ "a.txt": "1" });
    online.now = true;
    const saved = yield* until(hasSaves(1));
    expect(saved.notBack).toEqual({ files: [], turnRunning: false });
    expect(yield* here.tree).toEqual({ "a.txt": "2" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("never touches the copy of the account signed in before", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, signIn } = world;
    yield* here.put("a.txt", "1");
    const { sync, start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    yield* signIn("team:grace@example.com");
    yield* sync.subscribe.pipe(
      Stream.filter((event) => event.kind === "folders" && event.folders.length === 0),
      Stream.runHead,
    );
    yield* workspace.turn("a", 1, there.put("a.txt", "2"));
    yield* here.put("b.txt", "private to the next account");
    for (const asked of [
      bring(folderId),
      sync.undo({ folderId, saveId: "any", edited: "leave", asked: "" }),
      sync.answerDeletion({ folderId, paths: ["a.txt"], answer: "delete" }),
      sync.forget({ folderId }),
    ])
      expect((yield* Effect.flip(asked as typeof start)).reason).toBe("not_found");
    expect(yield* here.tree).toEqual({ "a.txt": "1", "b.txt": "private to the next account" });
    expect(yield* there.tree).toEqual({ "a.txt": "2" });

    // The other account gets a copy of its own; the first goes on with its one when it is back.
    const other = yield* start;
    expect(other.folderId).not.toBe(folderId);
    expect(yield* workspace.copies).toHaveLength(2);
    yield* signIn("team:ada@example.com");
    const back = yield* until((folder) => folder.folderId === folderId && hasSaves(1)(folder));
    expect(savedFiles(back)).toEqual([["changed a.txt"]]);
    expect(yield* here.tree).toMatchObject({ "a.txt": "2" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("puts nothing in place that a workspace has no business to send", () =>
  Effect.gen(function* () {
    const evil = [
      "../outside.txt",
      "/tmp/absolute.txt",
      "a/../../outside.txt",
      "link/outside.txt",
      "CON",
      "aux.txt",
      "a:b.txt",
      ".env",
      ".git/hooks/post-checkout",
      ".libraos-saving-x",
    ];
    const content = new TextEncoder().encode("evil");
    let lying = false;
    let forged = false;
    const world = yield* makeWorld({
      copies: (real) => ({
        ...real,
        manifest: (copy) =>
          real.manifest(copy).pipe(
            Effect.map((manifest) =>
              lying
                ? {
                    ...manifest,
                    files: [
                      ...manifest.files,
                      ...[...evil, "fine.txt", "forged.txt"].map((path) => ({
                        path,
                        hash: NodeCrypto.createHash("sha256").update(content).digest("hex"),
                        size: content.length,
                      })),
                    ],
                    emptyFolders: ["../made", "/tmp/made", "link/made", "good"],
                  }
                : manifest,
            ),
          ),
        read: (_copy, files) =>
          Effect.succeed(
            files.map((head) => ({
              head,
              bytes:
                head.path === "forged.txt" && forged ? new TextEncoder().encode("live") : content,
            })),
          ),
      }),
    });
    const { here, top, root } = world;
    const fs = yield* FileSystem.FileSystem;
    yield* here.put("a.txt", "1");
    const { start, bring } = yield* world.boot;
    const { folderId } = yield* start;
    yield* fs.symlink(top, `${root}/link`);
    lying = true;
    forged = true;
    const { folder } = yield* bring(folderId);
    expect(folder.saves.flatMap(({ files }) => files.map(({ path }) => path))).toEqual([
      "fine.txt",
    ]);
    expect((yield* fs.readDirectory(root)).sort()).toEqual(["a.txt", "fine.txt", "good", "link"]);
    expect((yield* fs.readDirectory(top)).sort()).toEqual([
      "Client docs",
      "computer-state",
      "workspace-state",
      ...(yield* fs.readDirectory(top)).filter((name) => name.startsWith("workspace-state-")),
    ]);
    expect(folder.staysThere.map(({ path }) => path)).toEqual(
      expect.arrayContaining([...evil.filter((path) => path !== "link/outside.txt"), "forged.txt"]),
    );
    // What stays there for good is nothing to wait for.
    expect(folder).toMatchObject({ status: { state: "in_step" }, notBack: { files: [] } });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("keeps apart names that a disk here takes for the same one", () =>
  Effect.gen(function* () {
    // The disk under a test can be such a one as well, so the workspace only says it has these.
    const made = new Map(
      ["plan.txt", "New.txt", "new.txt"].map((path) => {
        const bytes = new TextEncoder().encode(path);
        const hash = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
        return [path, { head: { path, hash, size: bytes.length }, bytes }] as const;
      }),
    );
    let ended = false;
    const world = yield* makeWorld({
      disk: layerIgnoringCase,
      copies: (real) => ({
        ...real,
        manifest: (copy) =>
          real.manifest(copy).pipe(
            Effect.map((manifest) => ({
              ...manifest,
              files: [
                ...manifest.files,
                ...(ended ? [...made.values()] : []).map(({ head }) => head),
              ],
            })),
          ),
        read: (_copy, files) => Effect.succeed(files.map(({ path }) => made.get(path)!)),
      }),
    });
    const { here, workspace } = world;
    yield* here.put("Plan.txt", "1");
    const { start, until } = yield* world.boot;
    yield* start;
    yield* workspace.turn(
      "a",
      1,
      Effect.sync(() => void (ended = true)),
    );
    const saved = yield* until(hasSaves(1));
    expect(savedFiles(saved)).toEqual([["new New.txt"]]);
    expect(saved.staysThere).toEqual([
      { path: "new.txt", reason: "name" },
      { path: "plan.txt", reason: "name" },
    ]);
    expect(yield* here.tree).toEqual({ "Plan.txt": "1", "New.txt": "New.txt" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("copies up to the limit, and leaves a result that is over it there", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, projectId } = world;
    const size = AGENTD_FOLDER_SYNC_MAX_BYTES;
    yield* here.put("big.bin", new Uint8Array(size + 1));
    const { sync, start, until } = yield* world.boot;
    expect(yield* sync.check({ projectId })).toMatchObject({
      allowed: false,
      refusal: "too_large",
    });
    expect(yield* Effect.flip(start)).toMatchObject({
      reason: "folder_refused",
      refusal: "too_large",
    });
    expect(yield* workspace.copies).toEqual([]);
    yield* here.put("big.bin", new Uint8Array(size));
    expect(yield* sync.check({ projectId })).toMatchObject({ allowed: true, bytes: size });
    yield* start;
    expect(Object.keys(yield* there.tree)).toEqual(["big.bin"]);

    yield* workspace.turn(
      "a",
      1,
      Effect.all([there.put("huge.bin", new Uint8Array(size + 1)), there.put("small.txt", "s")]),
    );
    const saved = yield* until(hasSaves(1));
    expect(savedFiles(saved)).toEqual([["new small.txt"]]);
    expect(saved.staysThere).toEqual([{ path: "huge.bin", reason: "large" }]);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("says when a workspace can't hold a copy, is older, or is gone", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, links, linkResult } = world;
    yield* here.put("a.txt", "1");
    const { sync, start, until, bring } = yield* world.boot;
    const local = { projectId: world.projectId, workspace: "work" };
    expect((yield* Effect.flip(sync.start(local, null))).reason).toBe("not_this_computer");
    yield* Ref.update(workspace.descriptor, (descriptor) => ({
      ...descriptor,
      capabilities: { ...descriptor.capabilities, folderCopies: false },
    }));
    expect((yield* Effect.flip(start)).reason).toBe("workspace_older");
    const tried = yield* until(({ status }) => status.state === "waiting");
    expect(tried).toMatchObject({ copy: null, status: { reason: "workspace_older" } });
    yield* Ref.update(workspace.descriptor, (descriptor) => ({
      ...descriptor,
      capabilities: { ...descriptor.capabilities, folderCopies: true },
    }));
    workspace.faults.fail = (move) => (move === "write" ? "ENOSPC" : null);
    expect((yield* Effect.flip(start)).reason).toBe("workspace_disk_full");
    workspace.faults.fail = () => null;
    const { folderId } = yield* start;
    expect(yield* workspace.copies).toHaveLength(1);

    // What an agent makes beside the copy is none of it.
    yield* there.put("../Aside/b.txt", "2");
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* here.tree).toEqual({ "a.txt": "1" });

    // An agent deleted the copy itself: that isn't every file deleted one by one.
    yield* workspace.removeCopies;
    const lost = yield* bring(folderId);
    expect(lost.folder).toMatchObject({ status: { reason: "copy_missing" }, deletions: [] });
    expect((yield* start).folderId).toBe(folderId);
    expect(yield* there.tree).toEqual({ "a.txt": "1" });

    const { end } = yield* workspace.beginTurn("a");
    yield* until(({ notBack }) => notBack.turnRunning);
    yield* links.unlink(workspaceId);
    yield* Ref.set(
      linkResult,
      new FolderSyncLinkError({ reason: "gone", message: "It isn’t connected." }),
    );
    const gone = yield* bring(folderId);
    expect(gone.folder).toMatchObject({
      status: { reason: "workspace_gone" },
      notBack: { turnRunning: true },
    });
    expect(yield* here.tree).toEqual({ "a.txt": "1" });
    yield* end;
    yield* sync.forget({ folderId });
    expect((yield* Effect.flip(bring(folderId))).reason).toBe("not_found");
    expect(yield* here.tree).toEqual({ "a.txt": "1" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("deletes nothing there when the folder here is gone", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, root } = world;
    const fs = yield* FileSystem.FileSystem;
    yield* here.put("a.txt", "1");
    const { start, bring } = yield* world.boot;
    const { folderId } = yield* start;
    yield* fs.rename(root, `${root} elsewhere`);
    expect((yield* bring(folderId)).folder.status).toMatchObject({ reason: "folder_missing" });
    // Its drive isn't there, and the place it is put at is an empty folder.
    yield* fs.makeDirectory(root);
    expect((yield* bring(folderId)).folder.status).toMatchObject({ reason: "folder_missing" });
    expect(yield* there.tree).toEqual({ "a.txt": "1" });
    yield* fs.remove(root);
    yield* fs.rename(`${root} elsewhere`, root);
    expect((yield* bring(folderId)).ready).toBe(true);
    // The person deleted the only file: that is a deletion.
    yield* here.remove("a.txt");
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* there.tree).toEqual({});
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("lets in only a link with full access, and no browser", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld({ access: "auto" });
    yield* world.here.put("a.txt", "1");
    const { start } = yield* world.boot;
    expect((yield* Effect.flip(start)).reason).toBe("workspace_unreachable");
    expect(yield* world.workspace.copies).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("sends both versions before the message that follows a conflict", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, online } = world;
    yield* here.put("Plan.docx", "plan 1");
    yield* here.put("Same.txt", "1");
    const { start, stop } = yield* world.boot;
    const { folderId } = yield* start;
    yield* stop;
    yield* workspace.turn(
      "a",
      1,
      Effect.all([there.put("Plan.docx", "cloud"), there.put("Same.txt", "2")]),
    );
    yield* here.put("Plan.docx", "here");
    yield* here.put("Same.txt", "2");
    // The first the computer hears of it is the message.
    online.now = false;
    const again = yield* world.boot;
    online.now = true;
    const { ready, folder } = yield* again.bring(folderId);
    expect(ready).toBe(true);
    expect(folder.status).toEqual({ state: "in_step" });
    const both = {
      "Plan.docx": "here",
      "Plan (from Cloud).docx": "cloud",
      "Same.txt": "2",
    };
    expect(yield* there.tree).toEqual(both);
    expect(yield* here.tree).toEqual(both);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("keeps a waiting file with the turn that changed it, while other turns end", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults, root } = world;
    yield* here.put("Open.docx", "1");
    const { start, until, bring, stop } = yield* world.boot;
    const { folderId } = yield* start;
    faults.fail = (move, path) =>
      move === "rename" && path === `${root}/Open.docx` ? "EBUSY" : null;
    const first = yield* workspace.turn(
      "a",
      1,
      Effect.all([there.put("Open.docx", "2"), there.put("New.txt", "1")]),
    );
    yield* until(({ saves }) => saves.length === 1);
    yield* workspace.turn("a", 2, Effect.void);
    yield* bring(folderId);
    faults.fail = () => null;
    const { folder } = yield* bring(folderId);
    expect(folder.saves.map(({ turns }) => turns)).toEqual([[first]]);
    expect(savedFiles(folder)).toEqual([["new New.txt", "changed Open.docx"]]);

    // One that comes together with another turn's files is still shown under its own.
    faults.fail = (move, path) =>
      move === "rename" && path === `${root}/Open.docx` ? "EBUSY" : null;
    const third = yield* workspace.turn("a", 3, there.put("Open.docx", "3"));
    yield* until(({ status }) => status.state === "waiting" && status.reason === "file_open");
    yield* stop;
    const fourth = yield* workspace.turn("a", 4, there.put("Late.txt", "4"));
    faults.fail = () => null;
    const again = yield* world.boot;
    const both = yield* again.until(
      (folder) => folder.status.state === "in_step" && savedFiles(folder).flat().length === 4,
    );
    expect(both.saves.map(({ turns }) => turns)).toEqual([[first], [third], [fourth]]);
    expect(savedFiles(both).slice(1)).toEqual([["changed Open.docx"], ["new Late.txt"]]);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("sends all that changed before a message, however much it is together", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there } = world;
    yield* here.put("a.txt", "1");
    const { start, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const part = new Uint8Array(30 * 1024 * 1024);
    for (const name of ["1.bin", "2.bin", "3.bin"]) yield* here.put(name, part);
    yield* here.put("over.bin", new Uint8Array(AGENTD_FOLDER_SYNC_MAX_BYTES + 1));
    const { ready, folder } = yield* bring(folderId);
    expect(ready).toBe(true);
    expect(folder.stays).toEqual([{ path: "over.bin", reason: "large" }]);
    expect(Object.keys(yield* there.tree).sort()).toEqual(["1.bin", "2.bin", "3.bin", "a.txt"]);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live(
  "keeps an Undo of what a crash left, also when it is made while the workspace is away",
  () =>
    Effect.gen(function* () {
      const world = yield* makeWorld();
      const { here, there, workspace, faults, online } = world;
      for (const path of ["a.txt", "b.txt", "c.txt", "d.txt"]) yield* here.put(path, "1");
      const before = yield* world.boot;
      const { folderId } = yield* before.start;
      /** Ends the server when it is about to let go of a file. */
      const crashAt = Effect.fn("crashAt")(function* <E>(
        server: typeof before,
        path: string,
        work: Effect.Effect<unknown, E>,
      ) {
        const crashed = yield* Deferred.make<void>();
        faults.before = (move, at) =>
          move === "rename" && at === `${world.root}/${path}`
            ? Deferred.succeed(crashed, undefined).pipe(Effect.andThen(Effect.never))
            : Effect.void;
        yield* Effect.forkScoped(work);
        yield* Deferred.await(crashed);
        online.now = false;
        yield* server.stop;
        faults.before = () => Effect.void;
        return yield* world.boot;
      });
      const after = yield* crashAt(
        before,
        "b.txt",
        workspace.turn("a", 1, Effect.all([there.put("a.txt", "2"), there.put("b.txt", "2")])),
      );
      const recovered = yield* after.until(({ saves }) => saves.length === 1);
      expect(savedFiles(recovered)).toEqual([["changed a.txt"]]);
      // Only the other one is still to come.
      expect(recovered.notBack.files).toEqual(["b.txt"]);
      const undo = { folderId, saveId: recovered.saves[0]!.saveId, edited: "ask" } as const;
      expect(yield* after.sync.undo(undo)).toMatchObject({ kind: "undone", files: ["a.txt"] });
      online.now = true;
      yield* after.bring(folderId);
      const undone = { "a.txt": "1", "b.txt": "2", "c.txt": "1", "d.txt": "1" };
      expect(yield* here.tree).toEqual(undone);
      expect(yield* there.tree).toEqual(undone);

      // The same for files the person agreed to delete.
      yield* workspace.turn("a", 2, Effect.all([there.remove("c.txt"), there.remove("d.txt")]));
      yield* after.until(({ deletions }) => deletions.length === 2);
      const again = yield* crashAt(
        after,
        "d.txt",
        after.sync.answerDeletion({ folderId, paths: ["c.txt", "d.txt"], answer: "delete" }),
      );
      const half = yield* again.until(({ saves }) => saves.length === 3);
      expect(half.deletions.map(({ path }) => path)).toEqual(["d.txt"]);
      yield* again.sync.undo({ ...undo, saveId: half.saves[2]!.saveId });
      online.now = true;
      const { folder } = yield* again.bring(folderId);
      expect(folder.deletions.map(({ path }) => path)).toEqual(["d.txt"]);
      expect(yield* here.tree).toEqual(undone);
      expect(yield* there.tree).toEqual({ "a.txt": "1", "b.txt": "2", "c.txt": "1" });
    }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("saves Cloud's version beside, also when an earlier one with that content changes", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    const earlier = "Plan (from Cloud).txt";
    const started = {
      "Plan.txt": "common",
      [earlier]: "draft",
      "Note.txt": "common",
      "Note (from Cloud).txt": "note",
    };
    for (const [path, content] of Object.entries(started)) yield* here.put(path, content);
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const { end } = yield* workspace.beginTurn("a");
    yield* until(({ notBack }) => notBack.turnRunning);
    yield* here.put("Plan.txt", "local");
    yield* there.put("Plan.txt", "draft");
    yield* there.put(earlier, "revised");
    // Deleted there: the person can agree to that at any time.
    yield* here.put("Note.txt", "local");
    yield* there.put("Note.txt", "note");
    yield* there.remove("Note (from Cloud).txt");
    yield* end;
    const saved = yield* until(hasSaves(1));
    const kept = {
      "Plan.txt": "local",
      [earlier]: "revised",
      "Plan (from Cloud 2).txt": "draft",
      "Note.txt": "local",
      "Note (from Cloud 2).txt": "note",
    };
    expect(yield* here.tree).toEqual({ ...kept, "Note (from Cloud).txt": "note" });
    expect(saved.saves[0]?.files.filter(({ change }) => change === "beside")).toEqual([
      { path: "Note (from Cloud 2).txt", change: "beside", of: "Note.txt" },
      { path: "Plan (from Cloud 2).txt", change: "beside", of: "Plan.txt" },
    ]);
    yield* bring(folderId);
    expect(yield* there.tree).toEqual(kept);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("never takes a file with the same content for the copy of a conflict", () =>
  Effect.gen(function* () {
    let meanwhile: Effect.Effect<void> = Effect.void;
    const world = yield* makeWorld({
      copies: (real) => ({
        ...real,
        read: (copy, files) => real.read(copy, files).pipe(Effect.tap(() => meanwhile)),
      }),
    });
    const { here, there, workspace } = world;
    yield* here.put("Plan.txt", "common");
    yield* here.put("Plan (from Cloud).txt", "plan, cloud");
    yield* here.put("Memo.txt", "common");
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const { end } = yield* workspace.beginTurn("a");
    yield* until(({ notBack }) => notBack.turnRunning);
    for (const name of ["Plan", "Memo"]) {
      yield* here.put(`${name}.txt`, "mine");
      yield* there.put(`${name}.txt`, `${name.toLowerCase()}, cloud`);
    }
    // Both sides are compared by now. One such file changes, and another appears.
    meanwhile = Effect.suspend(() => {
      meanwhile = Effect.void;
      return Effect.all([
        here.put("Plan (from Cloud).txt", "edited"),
        here.put("Memo (from Cloud).txt", "memo, cloud"),
      ]);
    });
    yield* end;
    const saved = yield* until(hasSaves(1));
    expect(saved.saves[0]?.files).toEqual([
      { path: "Plan (from Cloud 2).txt", change: "beside", of: "Plan.txt" },
      { path: "Memo (from Cloud 2).txt", change: "beside", of: "Memo.txt" },
    ]);
    yield* here.put("Memo (from Cloud).txt", "edited");
    expect((yield* bring(folderId)).ready).toBe(true);
    const kept = {
      "Plan.txt": "mine",
      "Plan (from Cloud).txt": "edited",
      "Plan (from Cloud 2).txt": "plan, cloud",
      "Memo.txt": "mine",
      "Memo (from Cloud).txt": "edited",
      "Memo (from Cloud 2).txt": "memo, cloud",
    };
    expect(yield* here.tree).toEqual(kept);
    expect(yield* there.tree).toEqual(kept);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("takes only the copies it made for those of a conflict, also after a crash", () =>
  Effect.gen(function* () {
    let meanwhile: Effect.Effect<void> = Effect.void;
    const world = yield* makeWorld({
      copies: (real) => ({
        ...real,
        read: (copy, files) => real.read(copy, files).pipe(Effect.tap(() => meanwhile)),
      }),
    });
    const { here, there, workspace, faults, online } = world;
    const names = ["Memo", "Plan", "Zoo"];
    for (const name of names) yield* here.put(`${name}.txt`, "common");
    const before = yield* world.boot;
    const { folderId } = yield* before.start;
    const { end } = yield* workspace.beginTurn("a");
    yield* before.until(({ notBack }) => notBack.turnRunning);
    for (const name of names) {
      yield* here.put(`${name}.txt`, "mine");
      yield* there.put(`${name}.txt`, `${name}, cloud`);
    }
    // Another program makes a file like Plan's copy first, and the server ends before Zoo's.
    meanwhile = Effect.suspend(() => {
      meanwhile = Effect.void;
      return here.put("Plan (from Cloud).txt", "Plan, cloud");
    });
    const crashed = yield* Deferred.make<void>();
    faults.before = (move, path) =>
      move === "link" && path === `${world.root}/Zoo (from Cloud).txt`
        ? Deferred.succeed(crashed, undefined).pipe(Effect.andThen(Effect.never))
        : Effect.void;
    yield* end;
    yield* Deferred.await(crashed);
    online.now = false;
    yield* before.stop;
    faults.before = () => Effect.void;
    // The same for Zoo's, while no server runs.
    yield* here.put("Zoo (from Cloud).txt", "Zoo, cloud");

    const after = yield* world.boot;
    const recovered = yield* after.until(({ saves }) => saves.length === 1);
    const memo = { path: "Memo (from Cloud).txt", change: "beside", of: "Memo.txt" };
    expect(recovered.saves[0]?.files).toEqual([memo]);
    expect(recovered.notBack.files).toEqual(["Plan.txt", "Zoo.txt"]);
    yield* here.put("Plan (from Cloud).txt", "edited");
    yield* here.put("Zoo (from Cloud).txt", "edited");
    online.now = true;
    const { ready, folder } = yield* after.bring(folderId);
    expect(ready).toBe(true);
    expect(folder.saves.map(({ files }) => files)).toEqual([
      [
        memo,
        { path: "Plan (from Cloud 2).txt", change: "beside", of: "Plan.txt" },
        { path: "Zoo (from Cloud 2).txt", change: "beside", of: "Zoo.txt" },
      ],
    ]);
    const kept = {
      "Memo.txt": "mine",
      "Memo (from Cloud).txt": "Memo, cloud",
      "Plan.txt": "mine",
      "Plan (from Cloud).txt": "edited",
      "Plan (from Cloud 2).txt": "Plan, cloud",
      "Zoo.txt": "mine",
      "Zoo (from Cloud).txt": "edited",
      "Zoo (from Cloud 2).txt": "Zoo, cloud",
    };
    expect(yield* here.tree).toEqual(kept);
    expect(yield* there.tree).toEqual(kept);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("brings back everything a reply made, however much it is together", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    yield* here.put("a.txt", "1");
    const { start, until } = yield* world.boot;
    yield* start;
    const part = new Uint8Array(26 * 1024 * 1024);
    const turn = yield* workspace.turn(
      "a",
      1,
      Effect.all([there.put("1.bin", part), there.put("2.bin", part)]),
    );
    const saved = yield* until(hasSaves(1));
    expect(savedFiles(saved)).toEqual([["new 1.bin", "new 2.bin"]]);
    expect(saved).toMatchObject({ saves: [{ turns: [turn] }], notBack: { files: [] } });
    expect(saved.staysThere).toEqual([]);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("holds a message for a document that can't be read, and takes it along by itself", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, faults, root } = world;
    yield* here.put("Budget.xlsx", "1");
    faults.fail = (move, path) =>
      move === "read" && path === `${root}/Budget.xlsx` ? "EBUSY" : null;
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    const open = { state: "waiting", reason: "file_open", files: ["Budget.xlsx"] };
    expect(yield* bring(folderId)).toMatchObject({ ready: false, folder: { status: open } });
    faults.fail = () => null;
    yield* until(({ status }) => status.state === "in_step");
    expect(yield* there.tree).toEqual({ "Budget.xlsx": "1" });

    // The watcher waits for a turn by now; the message is what finds the file locked again.
    expect((yield* bring(folderId)).ready).toBe(true);
    yield* here.put("Budget.xlsx", "2");
    faults.fail = (move, path) => (move === "read" && path.startsWith(root) ? "EBUSY" : null);
    expect(yield* bring(folderId)).toMatchObject({ ready: false, folder: { status: open } });
    faults.fail = () => null;
    yield* until(({ status }) => status.state === "in_step");
    expect(yield* there.tree).toEqual({ "Budget.xlsx": "2" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("keeps the turn of what it can't compare while a file is locked, on either side", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults, root } = world;
    for (const path of ["Budget.xlsx", "Old.xlsx", "Data.db"]) yield* here.put(path, "1");
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    faults.fail = (move, path) =>
      move === "read" && path.startsWith(root) && path.endsWith(".xlsx") ? "EBUSY" : null;
    workspace.faults.fail = (move, path) =>
      move === "read" && path.endsWith(".db") ? "EBUSY" : null;
    const first = yield* workspace.turn(
      "a",
      1,
      Effect.all([
        there.put("Budget.xlsx", "2"),
        there.remove("Old.xlsx"),
        there.put("Data.db", "2"),
        there.put("New.db", "1"),
      ]),
    );
    const waiting = yield* until(
      ({ status }) => status.state === "waiting" && status.reason === "file_open",
    );
    expect(waiting).toMatchObject({
      status: { files: ["Budget.xlsx", "Old.xlsx"] },
      notBack: { files: ["Budget.xlsx", "Data.db", "New.db"] },
      deletions: [{ path: "Old.xlsx", turns: [first] }],
    });
    yield* workspace.turn("a", 2, Effect.void);
    yield* bring(folderId);
    faults.fail = () => null;
    const behind = yield* until(
      ({ status }) => status.state === "waiting" && status.reason === "failed",
    );
    expect(behind.status).toMatchObject({ files: ["Data.db", "New.db"] });
    workspace.faults.fail = () => null;
    const saved = yield* until(hasSaves(1));
    expect(savedFiles(saved)).toEqual([["changed Budget.xlsx", "changed Data.db", "new New.db"]]);
    expect(saved).toMatchObject({
      saves: [{ turns: [first] }],
      deletions: [{ path: "Old.xlsx", turns: [first] }],
      notBack: { files: [] },
    });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("says the copy has an old version of a file that grew over the limit", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there } = world;
    yield* here.put("Film.bin", "old");
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    yield* here.put("Film.bin", new Uint8Array(AGENTD_FOLDER_SYNC_MAX_BYTES + 1));
    // A new one only stays here.
    yield* here.put("New.bin", new Uint8Array(AGENTD_FOLDER_SYNC_MAX_BYTES + 1));
    expect(yield* bring(folderId)).toMatchObject({
      ready: false,
      folder: {
        status: { state: "waiting", reason: "too_large", files: ["Film.bin"] },
        stays: [
          { path: "Film.bin", reason: "large" },
          { path: "New.bin", reason: "large" },
        ],
      },
    });
    // Saved whole: the look `bring` woke runs now, and could find it emptied, half written.
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(`${world.top}/Film.bin`, "cut");
    yield* fs.rename(`${world.top}/Film.bin`, yield* here.at("Film.bin"));
    yield* until(({ status }) => status.state === "in_step");
    expect(yield* there.tree).toEqual({ "Film.bin": "cut" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("makes an empty folder once there is room for it, on either side", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, faults } = world;
    const fs = yield* FileSystem.FileSystem;
    yield* here.put("a.txt", "1");
    yield* fs.makeDirectory(yield* here.at("Exports"));
    const full = (move: string, path: string) =>
      move === "makeDirectory" && /\/(Exports|Invoices)$/.test(path) ? "ENOSPC" : null;
    workspace.faults.fail = full;
    faults.fail = full;
    const { start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    expect(yield* bring(folderId)).toMatchObject({
      ready: false,
      folder: { status: { reason: "workspace_disk_full", files: ["Exports"] } },
    });
    workspace.faults.fail = () => null;
    yield* until(({ status }) => status.state === "in_step");
    expect(yield* fs.exists(yield* there.at("Exports"))).toBe(true);

    yield* fs.makeDirectory(yield* there.at("Invoices"));
    const { folder } = yield* bring(folderId);
    expect(folder.status).toMatchObject({ reason: "disk_full", files: ["Invoices"] });
    faults.fail = () => null;
    yield* until(({ status }) => status.state === "in_step");
    expect(yield* fs.exists(yield* here.at("Invoices"))).toBe(true);
    // Deleted by the person, it isn't made again.
    yield* here.remove("Exports");
    expect((yield* bring(folderId)).ready).toBe(true);
    expect(yield* fs.exists(yield* here.at("Exports"))).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("counts a large save by kind and names every conflict in it", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    const old = Array.from({ length: 21 }, (_, index) => `old/${index + 10}.txt`);
    for (const path of [...old, "zz.txt"]) yield* here.put(path, "1");
    const { sync, start, until } = yield* world.boot;
    const { folderId } = yield* start;
    const { end } = yield* workspace.beginTurn("a");
    yield* until(({ notBack }) => notBack.turnRunning);
    for (const path of old) yield* there.put(path.replace("old", "new"), "2");
    yield* there.put(old[0]!, "2");
    yield* there.put("zz.txt", "cloud");
    yield* here.put("zz.txt", "here");
    yield* end;
    const [save] = (yield* until(hasSaves(1))).saves;
    expect(save).toMatchObject({
      filesTotal: 23,
      totals: { new: 21, changed: 1, beside: 1, deleted: 0 },
      conflicts: [{ path: "zz (from Cloud).txt", of: "zz.txt" }],
    });
    expect(save?.files).toHaveLength(20);

    yield* workspace.turn("a", 2, there.remove("old"));
    const asked = yield* until(({ deletions }) => deletions.length === 21);
    yield* sync.answerDeletion({
      folderId,
      paths: asked.deletions.map(({ path }) => path),
      answer: "delete",
    });
    const last = (yield* until(({ saves }) => saves.length === 2)).saves[1];
    expect(last).toMatchObject({
      filesTotal: 21,
      totals: { new: 0, changed: 0, beside: 0, deleted: 21 },
    });
    expect(last).not.toHaveProperty("conflicts");
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("forgets a folder for good, also while a message waits for it", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, faults } = world;
    yield* here.put("a.txt", "1");
    const { sync, start, bring, stop } = yield* world.boot;
    const { folderId } = yield* start;
    const forgetting = yield* Deferred.make<void>();
    const goOn = yield* Deferred.make<void>();
    faults.before = (move, path) =>
      move === "remove" && path.endsWith(`/folder-sync/${folderId}`)
        ? Deferred.succeed(forgetting, undefined).pipe(Effect.andThen(Deferred.await(goOn)))
        : Effect.void;
    const forgotten = yield* Effect.forkScoped(sync.forget({ folderId }));
    yield* Deferred.await(forgetting);
    const waiting = yield* Effect.forkScoped(Effect.flip(bring(folderId)), {
      startImmediately: true,
    });
    yield* Deferred.succeed(goOn, undefined);
    yield* Fiber.join(forgotten);
    expect((yield* Fiber.join(waiting)).reason).toBe("not_found");
    yield* stop;
    const again = yield* world.boot;
    const first = yield* again.sync.subscribe.pipe(Stream.runHead, Effect.map(Option.getOrThrow));
    expect(first).toEqual({ kind: "folders", folders: [] });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("takes the answer to a deletion for the version it was asked about", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace } = world;
    yield* here.put("Plan.txt", "1");
    const { sync, start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    yield* workspace.turn("a", 1, there.remove("Plan.txt"));
    const versionsOf = ({ deletions }: AgentdFolderSync) =>
      Object.fromEntries(deletions.map(({ path, version }) => [path, version!]));
    const first = versionsOf(yield* until(({ deletions }) => deletions.length === 1));
    // The question is still on screen while the file is edited, sent, and deleted there again.
    yield* here.put("Plan.txt", "2");
    expect((yield* bring(folderId)).folder.deletions).toEqual([]);
    yield* workspace.turn("a", 2, there.remove("Plan.txt"));
    const second = versionsOf(yield* until(({ deletions }) => deletions.length === 1));
    const answer = { folderId, paths: ["Plan.txt"] };
    for (const said of ["delete", "keep"] as const) {
      const answered = yield* sync.answerDeletion({ ...answer, answer: said, versions: first });
      expect(answered).toEqual({ deleted: [], kept: [], waiting: [], newer: ["Plan.txt"] });
    }
    expect(yield* here.tree).toEqual({ "Plan.txt": "2" });
    expect((yield* bring(folderId)).folder.deletions).toHaveLength(1);
    expect(yield* sync.answerDeletion({ ...answer, answer: "delete", versions: second })).toEqual({
      deleted: ["Plan.txt"],
      kept: [],
      waiting: [],
    });
    expect(yield* here.tree).toEqual({});
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("undoes the rest of a reply when the person had saved the same into one file", () =>
  Effect.gen(function* () {
    let meanwhile: Effect.Effect<void> = Effect.void;
    const world = yield* makeWorld({
      copies: (real) => ({
        ...real,
        read: (copy, files) => real.read(copy, files).pipe(Effect.tap(() => meanwhile)),
      }),
    });
    const { here, there, workspace } = world;
    for (const path of ["Plan.txt", "Report.txt", "Gone.txt", "Old.txt"])
      yield* here.put(path, "1");
    const { sync, start, until, bring } = yield* world.boot;
    const { folderId } = yield* start;
    meanwhile = here.put("Plan.txt", "2");
    yield* workspace.turn(
      "a",
      1,
      Effect.all([
        there.put("Plan.txt", "2"),
        there.put("Report.txt", "2"),
        there.remove("Gone.txt"),
        there.remove("Old.txt"),
      ]),
    );
    const saved = yield* until(hasSaves(1));
    expect(savedFiles(saved)).toEqual([["changed Report.txt"]]);
    // The same when the person deletes a file themselves right before they agree to it.
    yield* here.remove("Gone.txt");
    const paths = ["Gone.txt", "Old.txt"];
    expect(yield* sync.answerDeletion({ folderId, paths, answer: "delete" })).toMatchObject({
      deleted: paths,
    });
    const { saves } = (yield* bring(folderId)).folder;
    expect(saves.map(({ files }) => files.map(({ path }) => path))).toEqual([
      ["Report.txt"],
      ["Old.txt"],
    ]);
    for (const { saveId, files } of saves)
      expect(yield* sync.undo({ folderId, saveId, edited: "ask" })).toMatchObject({
        kind: "undone",
        files: files.map(({ path }) => path),
      });
    expect(yield* here.tree).toEqual({ "Plan.txt": "2", "Report.txt": "1", "Old.txt": "1" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);

it.live("sends a file that took a folder's place, and saves one there under its own turn", () =>
  Effect.gen(function* () {
    const world = yield* makeWorld();
    const { here, there, workspace, online } = world;
    yield* here.put("Summary/Notes.txt", "1");
    yield* here.put("Report/Notes.txt", "1");
    const before = yield* world.boot;
    const { folderId } = yield* before.start;
    yield* before.stop;
    // Its watcher rests after a try, so the message is the first to find the change.
    const tried = yield* Deferred.make<void>();
    online.now = false;
    online.before = async () => void Deferred.doneUnsafe(tried, Effect.void);
    const { sync, until, bring } = yield* world.boot;
    yield* Deferred.await(tried);
    yield* here.remove("Summary");
    yield* here.put("Summary", "2");
    online.now = true;
    expect(yield* bring(folderId)).toMatchObject({ ready: true, folder: { stays: [] } });
    expect(yield* there.tree).toEqual({ Summary: "2", "Report/Notes.txt": "1" });

    const turn = yield* workspace.turn(
      "a",
      1,
      there.remove("Report").pipe(Effect.andThen(there.put("Report", "2"))),
    );
    const asked = yield* until(({ deletions }) => deletions.length === 1);
    expect(asked.staysThere).toEqual([{ path: "Report", reason: "name" }]);
    yield* sync.answerDeletion({ folderId, paths: ["Report/Notes.txt"], answer: "delete" });
    const saved = yield* until(({ saves }) => saves.flatMap(({ files }) => files).length === 2);
    expect(saved.saves.map(({ turns }) => turns)).toEqual([[turn], [turn]]);
    expect(savedFiles(saved)).toEqual([["deleted Report/Notes.txt"], ["new Report"]]);
    expect(yield* here.tree).toEqual({ Summary: "2", Report: "2" });
  }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
);
