import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "@effect/vitest";
import { type AgentdFolderSync, AgentdFolderSyncEvent } from "@t3tools/contracts/agentdFolderSync";
import { mSource } from "gt-i18n";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import {
  applyFolderSyncEvent,
  applyTaskProgressFrame,
  askProjectsTrust,
  EMPTY_TASK_PROGRESS,
  TASK_PROGRESS_LIMIT,
  whenUnknownRequest,
} from "./agentd.ts";

const outdated = whenUnknownRequest("agentd.cloudRepos", { state: "server_outdated" } as const);

it.effect("reads a server that predates a request as its fallback, and keeps other failures", () =>
  Effect.gen(function* () {
    expect(yield* Effect.die("Unknown request tag: agentd.cloudRepos").pipe(outdated)).toEqual({
      state: "server_outdated",
    });
    expect(yield* Effect.succeed({ state: "listed" }).pipe(outdated)).toEqual({
      state: "listed",
    });
    for (const failing of [
      Effect.die("Unknown request tag: agentd.cloudSetup"),
      Effect.die(new Error("socket closed")),
      Effect.fail("agentd failed"),
    ]) {
      expect(Exit.isFailure(yield* Effect.exit(failing.pipe(outdated)))).toBe(true);
    }
  }),
);

const step = (seq: number) => ({ seq, at: null, phase: "agent", text: `Step ${seq}` });

it("adds each frame's new steps to those held, and keeps only the last ones", () => {
  const first = applyTaskProgressFrame(EMPTY_TASK_PROGRESS, {
    state: "running",
    events: [step(1), step(2)],
  });
  const quiet = applyTaskProgressFrame(first, { state: "running", events: [step(2)] });
  expect(quiet.events).toBe(first.events);
  const ended = applyTaskProgressFrame(quiet, { state: "completed", events: [step(2), step(3)] });
  expect(ended).toEqual({ state: "completed", events: [step(1), step(2), step(3)] });

  const many = Array.from({ length: TASK_PROGRESS_LIMIT + 5 }, (_, index) => step(index + 4));
  const capped = applyTaskProgressFrame(ended, { state: "running", events: many });
  expect(capped.events).toHaveLength(TASK_PROGRESS_LIMIT);
  expect(capped.events.at(-1)?.seq).toBe(TASK_PROGRESS_LIMIT + 8);
});

it("follows copied folders through changes, progress and forgetting", () => {
  const decode = Schema.decodeUnknownSync(AgentdFolderSyncEvent);
  const folder = (folderId: string, name: string) => ({
    folderId,
    projectId: "project",
    name,
    folder: `/work/${name}`,
    workspace: "work",
    copy: null,
    status: { state: "in_step" },
    inStepAt: null,
    saves: [],
    deletions: [],
    stays: [],
    staysTotal: 0,
    staysThere: [],
    staysThereTotal: 0,
    notBack: { files: [], turnRunning: false },
  });
  const seen: Array<ReadonlyArray<string>> = [];
  let held: ReadonlyArray<AgentdFolderSync> = [];
  for (const event of [
    { kind: "folders", folders: [folder("1", "a"), folder("2", "b")] },
    { kind: "folder", folder: folder("2", "c") },
    { kind: "folder", folder: folder("3", "d") },
    {
      kind: "status",
      folderId: "1",
      status: { state: "syncing", step: "to_cloud", files: 2, filesDone: 1 },
    },
    { kind: "forgotten", folderId: "2" },
    { kind: "status", folderId: "2", status: { state: "in_step" } },
    // Another account signed in.
    { kind: "folders", folders: [] },
  ]) {
    held = applyFolderSyncEvent(held, decode(event));
    seen.push(held.map(({ name, status }) => `${name} ${status.state}`));
  }
  expect(seen).toEqual([
    ["a in_step", "b in_step"],
    ["a in_step", "c in_step"],
    ["a in_step", "c in_step", "d in_step"],
    ["a syncing", "c in_step", "d in_step"],
    ["a syncing", "d in_step"],
    ["a syncing", "d in_step"],
    [],
  ]);
});

it.effect(
  "asks for several new projects' trust once, records it when given and says so when not saved",
  () =>
    Effect.promise(async () => {
      const trusted: string[] = [];
      const questions: string[] = [];
      const notices: string[] = [];
      let saves = true;
      const ask = (names: ReadonlyArray<string>, answer: boolean) =>
        askProjectsTrust({
          projectIds: names.map((name) => ProjectId.make(name)),
          folderTrust: async ({ projectId, trustedFolder }) => {
            if (trustedFolder === undefined)
              return { untrustedFolder: projectId === "known" ? null : `/work/${projectId}` };
            if (!saves) return null;
            trusted.push(`${projectId} ${trustedFolder}`);
            return { untrustedFolder: null };
          },
          confirm: async ({ message }) => {
            questions.push(message);
            return answer;
          },
          notSaved: ({ title }) => notices.push(title),
          m: mSource,
        });

      await ask(["known"], true);
      expect(questions).toEqual([]);
      await ask(["a", "known", "b"], false);
      expect(questions).toHaveLength(1);
      expect(questions[0]).toContain("/work/a\n/work/b");
      expect(trusted).toEqual([]);
      await ask(["a", "b"], true);
      expect(trusted).toEqual(["a /work/a", "b /work/b"]);
      expect(notices).toEqual([]);
      saves = false;
      await ask(["a"], true);
      expect(notices).toEqual(["Could not save that Claude Code may work here"]);
    }),
);
