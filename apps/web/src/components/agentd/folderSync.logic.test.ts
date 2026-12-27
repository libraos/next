import {
  type AgentdFolderSync,
  AgentdFolderSyncId,
  type AgentdFolderSyncSave,
} from "@t3tools/contracts/agentdFolderSync";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  copiedPathHere,
  deletionsToAsk,
  folderPlan,
  noticeOf,
  partsOfSave,
  saveOfNobody,
  savesOfTurn,
  turnsWithSaves,
  withSavedRows,
} from "./folderSync.logic";

const AT = DateTime.makeUnsafe("2026-12-23T10:00:00.000Z");
const CHAT = ThreadId.make("chat");
const OTHER = ThreadId.make("other-chat");
const run = (id: string) => RunId.make(id);

const FOLDER: AgentdFolderSync = {
  folderId: AgentdFolderSyncId.make("folder"),
  projectId: ProjectId.make("project"),
  name: "client-docs",
  folder: "/home/me/client-docs",
  workspace: "cloud",
  copy: { environmentId: EnvironmentId.make("cloud"), projectId: ProjectId.make("copy") },
  status: { state: "in_step" },
  inStepAt: AT,
  saves: [],
  deletions: [],
  stays: [],
  staysTotal: 0,
  staysThere: [],
  staysThereTotal: 0,
  notBack: { files: [], turnRunning: false },
};
const save = (
  saveId: string,
  turns: AgentdFolderSyncSave["turns"],
  more: Partial<AgentdFolderSyncSave> = {},
): AgentdFolderSyncSave => ({
  saveId,
  savedAt: AT,
  turns,
  files: [{ path: "quote.txt", change: "changed" }],
  filesTotal: 1,
  undo: "available",
  ...more,
});
const waiting = (
  reason: Extract<AgentdFolderSync["status"], { state: "waiting" }>["reason"],
  files: ReadonlyArray<string> = [],
): AgentdFolderSync["status"] => ({ state: "waiting", reason, files, since: AT });

describe("folderPlan", () => {
  const allowed = {
    allowed: true,
    name: "client-docs",
    files: 2,
    bytes: 10,
    stays: [],
    staysTotal: 0,
  } as const;
  it.each([
    ["asks the first time", { check: allowed }, { kind: "copy", ask: allowed }],
    ["copies once agreed", { check: allowed, answer: "copy" }, { kind: "copy", ask: null }],
    ["keeps a no", { check: allowed, answer: "here" }, { kind: "here", why: "chosen" }],
    [
      "keeps a no after a copy",
      { folder: FOLDER, answer: "here" },
      { kind: "here", why: "chosen" },
    ],
    [
      "goes on with a copy whose folder has grown",
      { folder: FOLDER, check: { allowed: false, name: "x", refusal: "too_large" } },
      { kind: "copy", ask: null },
    ],
    [
      "agreeing doesn't get a refused folder copied",
      { answer: "copy", check: { allowed: false, name: "x", refusal: "home_folder" } },
      { kind: "here", why: "home_folder" },
    ],
    ["waits for the check", {}, { kind: "unread" }],
    ["stays when nobody can say", { check: "failed" }, { kind: "here", why: "unknown" }],
  ] as const)("%s", (_name, input, plan) => {
    expect(folderPlan({ folder: null, answer: undefined, check: null, ...input })).toEqual(plan);
  });
});

describe("where a save shows", () => {
  it("under the last turn it names of each chat, so two chats at once both say it", () => {
    const both = save("both", [
      { threadId: CHAT, runId: run("a1") },
      { threadId: OTHER, runId: run("b1") },
      { threadId: CHAT, runId: run("a2") },
    ]);
    const folder = { ...FOLDER, saves: [both] };
    expect(savesOfTurn(folder, CHAT, run("a1"))).toEqual([]);
    expect(savesOfTurn(folder, CHAT, run("a2"))).toEqual([both]);
    expect(savesOfTurn(folder, OTHER, run("b1"))).toEqual([both]);
  });

  it("after the turn's last row, also when that turn wrote no reply", () => {
    const folder = {
      ...FOLDER,
      saves: [
        save("stopped", [{ threadId: CHAT, runId: run("a1") }]),
        save("not loaded", [{ threadId: CHAT, runId: run("a0") }]),
      ],
    };
    const rows = [
      { id: "question", createdAt: null, runId: "a1" },
      { id: "command", createdAt: null, runId: "a1" },
      { id: "next question", createdAt: null, runId: "a2" },
    ];
    const placed = withSavedRows(
      rows,
      turnsWithSaves(folder, CHAT),
      (row) => row.runId,
      (runId, after) => ({ ...after, id: `saved ${runId}` }),
    );
    expect(placed.map((row) => row.id)).toEqual([
      "question",
      "command",
      "saved a1",
      "next question",
    ]);
    expect(
      withSavedRows(
        rows,
        turnsWithSaves(folder, OTHER),
        (row) => row.runId,
        (_runId, after) => after,
      ),
    ).toBe(rows);
  });

  it("at the end of the chat only while the newest is one that no turn made", () => {
    const nobodys = save("nobodys", []);
    const turns = save("a turn's", [{ threadId: CHAT, runId: run("a1") }]);
    expect(saveOfNobody({ ...FOLDER, saves: [turns, nobodys] })).toBe(nobodys);
    expect(saveOfNobody({ ...FOLDER, saves: [nobodys, turns] })).toBeNull();
  });
});

it("asks about a deletion in the chat that made it, and about nobody's in each", () => {
  const folder = {
    ...FOLDER,
    deletions: [
      { path: "mine.txt", turns: [{ threadId: CHAT, runId: run("a1") }] },
      { path: "theirs.txt", turns: [{ threadId: OTHER, runId: run("b1") }] },
      { path: "nobodys.txt", turns: [] },
    ],
  };
  expect(deletionsToAsk(folder, CHAT).map(({ path }) => path)).toEqual(["mine.txt", "nobodys.txt"]);
});

it("counts the saved files a long save doesn't list, and keeps both-sided ones apart", () => {
  const parts = partsOfSave(
    save("long", [], {
      files: [
        { path: "a.txt", change: "new" },
        { path: "b (from Cloud).txt", change: "beside", of: "b.txt" },
        { path: "c.txt", change: "deleted" },
      ],
      filesTotal: 10,
    }),
  );
  expect(parts.savedTotal).toBe(8);
  expect(parts.beside).toEqual([{ path: "b (from Cloud).txt", of: "b.txt" }]);
  expect(parts.deleted).toEqual(["c.txt"]);
});

describe("noticeOf", () => {
  it.each([
    ["in step", { state: "in_step" }, null],
    ["an agent at work", waiting("turn_running"), null],
    ["a sleeping workspace with nothing left", waiting("workspace_unreachable"), null],
    [
      "a file open elsewhere",
      waiting("file_open", ["a.docx"]),
      { reason: "file_open", files: ["a.docx"] },
    ],
  ] as const)("%s", (_name, status, notice) => {
    expect(noticeOf({ ...FOLDER, status })).toEqual(notice);
  });

  it("names what a workspace that is asleep or gone still has", () => {
    const notBack = { files: ["b.txt"], turnRunning: false };
    for (const reason of ["workspace_unreachable", "workspace_gone"] as const)
      expect(noticeOf({ ...FOLDER, status: waiting(reason), notBack })).toEqual({
        reason,
        files: ["b.txt"],
      });
  });
});

it.each([
  ["/home/me/client-docs", "/root/copies/client-docs/sub/a.txt", "/home/me/client-docs/sub/a.txt"],
  ["C:\\Users\\me\\docs", "/root/copies/client-docs/sub/a.txt", "C:\\Users\\me\\docs\\sub\\a.txt"],
  ["/home/me/client-docs", "/root/copies/client-docs", "/home/me/client-docs"],
  ["/home/me/client-docs", "/root/copies/client-docs-2/a.txt", null],
  ["/home/me/client-docs", "/root/copies/client-docs/../a.txt", null],
])("finds the file of a copy in %s: %s", (folder, path, here) => {
  expect(copiedPathHere({ folder, copyRoot: "/root/copies/client-docs", path })).toBe(here);
});
