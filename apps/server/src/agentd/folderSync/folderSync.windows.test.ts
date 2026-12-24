import { describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { layerTestHost, makeWorld } from "./FolderSync.testkit.ts";

// The other suites only imitate a lock. Here another process really holds the file, as only Windows
// lets it. Word keeps a document open for others to read, and other programs let nobody in at all.

const HOLD = `
$file = [IO.File]::Open($env:HELD_FILE, 'Open', 'ReadWrite', $env:HELD_SHARE)
[Console]::Out.WriteLine('held')
[void][Console]::In.ReadLine()
$file.Close()
`;

/** Opens a file in another process until `close`, or the end of the test. */
const holdOpen = Effect.fn("holdOpen")(function* (file: string, share: "None" | "Read") {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const holder = yield* spawner.spawn(
    ChildProcess.make("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", HOLD], {
      env: { HELD_FILE: file, HELD_SHARE: share },
      extendEnv: true,
    }),
  );
  const said = yield* holder.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runHead,
    Effect.orDie,
  );
  // Anything else is what kept it from being opened.
  expect(said).toMatchObject({ value: "held" });
  const close = Stream.make("\n").pipe(
    Stream.encodeText,
    Stream.run(holder.stdin),
    Effect.andThen(holder.exitCode),
    Effect.orDie,
  );
  return { close };
});

const NAME = "Budget.xlsx";
const open = { state: "waiting", reason: "file_open", files: [NAME] };

// No other system keeps a process from a file that another one has open.
describe.skipIf(HostProcess.Platform.defaultValue() !== "win32")(
  "a document open in Windows",
  () => {
    it.live.each(["None", "Read"] as const)("is saved once it is closed (share %s)", (share) =>
      Effect.gen(function* () {
        const { here, there, workspace, boot } = yield* makeWorld();
        yield* here.put(NAME, "1");
        const { start, until } = yield* boot;
        yield* start;
        const holder = yield* holdOpen(yield* here.at(NAME), share);
        const turn = yield* workspace.turn("a", 1, there.put(NAME, "2"));
        const waiting = yield* until(
          ({ status }) => status.state === "waiting" && status.reason === "file_open",
        );
        expect(waiting).toMatchObject({ status: open, notBack: { files: [NAME] }, saves: [] });
        yield* holder.close;
        const saved = yield* until(({ status }) => status.state === "in_step");
        expect(saved.saves).toMatchObject([{ turns: [turn], files: [{ path: NAME }] }]);
        expect(yield* here.tree).toEqual({ [NAME]: "2" });
      }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
    );

    it.live.each(["None", "Read"] as const)("is deleted only when closed (share %s)", (share) =>
      Effect.gen(function* () {
        const { here, there, workspace, boot } = yield* makeWorld();
        yield* here.put(NAME, "1");
        const { sync, start, until } = yield* boot;
        const { folderId } = yield* start;
        yield* workspace.turn("a", 1, there.remove(NAME));
        yield* until(({ deletions }) => deletions.length === 1);
        const holder = yield* holdOpen(yield* here.at(NAME), share);
        const agree = sync.answerDeletion({ folderId, paths: [NAME], answer: "delete" });
        expect(yield* agree).toEqual({ deleted: [], kept: [], waiting: [NAME] });
        yield* holder.close;
        expect(yield* here.tree).toEqual({ [NAME]: "1" });
        expect(yield* agree).toEqual({ deleted: [NAME], kept: [], waiting: [] });
        expect(yield* here.tree).toEqual({});
      }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
    );

    it.live.each(["None", "Read"] as const)("is undone only when closed (share %s)", (share) =>
      Effect.gen(function* () {
        const { here, there, workspace, boot } = yield* makeWorld();
        yield* here.put(NAME, "1");
        const { sync, start, until } = yield* boot;
        const { folderId } = yield* start;
        yield* workspace.turn("a", 1, there.put(NAME, "2"));
        const saved = yield* until(({ saves }) => saves.length === 1);
        const holder = yield* holdOpen(yield* here.at(NAME), share);
        const undo = sync.undo({ folderId, saveId: saved.saves[0]!.saveId, edited: "ask" });
        expect(yield* undo).toEqual({ kind: "undone", files: [], left: [], waiting: [NAME] });
        yield* holder.close;
        expect(yield* here.tree).toEqual({ [NAME]: "2" });
        expect(yield* undo).toEqual({ kind: "undone", files: [NAME], left: [], waiting: [] });
        expect(yield* here.tree).toEqual({ [NAME]: "1" });
      }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
    );

    it.live("goes with the first copy when it can be read, and as soon as it can", () =>
      Effect.gen(function* () {
        const { here, there, boot } = yield* makeWorld();
        yield* here.put(NAME, "1");
        yield* here.put("Word.docx", "1");
        const holder = yield* holdOpen(yield* here.at(NAME), "None");
        yield* holdOpen(yield* here.at("Word.docx"), "Read");
        const { start, until, bring } = yield* boot;
        const { folderId } = yield* start;
        expect(yield* there.tree).toEqual({ "Word.docx": "1" });
        expect(yield* bring(folderId)).toMatchObject({ ready: false, folder: { status: open } });
        yield* holder.close;
        yield* until(({ status }) => status.state === "in_step");
        expect(yield* there.tree).toEqual({ [NAME]: "1", "Word.docx": "1" });
        expect((yield* bring(folderId)).ready).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(layerTestHost)),
    );
  },
);
