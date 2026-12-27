import type { AgentdNode, AgentdTaskRow } from "@t3tools/contracts/agentd";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import type { DraftId } from "../../composerDraftStore";

import { groupWorkerActivity, modalReturnThreadRef, shownAgentdTask } from "./AgentdPage.logic";

const task = (id: string, values: Partial<AgentdTaskRow> = {}): AgentdTaskRow => ({
  id,
  title: id,
  state: "claimed",
  runsOn: "local",
  workerRunning: false,
  workerState: null,
  workerTool: null,
  project: null,
  issue: null,
  started: null,
  branch: null,
  updated: null,
  ...values,
});

const node = (name: string, state: string): AgentdNode => ({
  name,
  host: name,
  person: null,
  state,
  why: null,
  seen: "2026-11-18T10:25:00Z",
  offline: false,
});

it("groups live work by location without losing idle nodes or confusing queued local tasks with workers", () => {
  const activity = groupWorkerActivity(
    [
      task("local-running", { workerRunning: true }),
      task("local-queued", { state: "offered" }),
      task("team-running", { workerName: "build-box", runsOn: "team" }),
      task("team-testing", { workerName: "build-box", runsOn: "team" }),
      task("team-done", { workerName: "build-box", runsOn: "team", state: "done" }),
      task("team-unlisted", { workerName: "remote-laptop", runsOn: "team" }),
      task("cloud-running", { runsOn: "cloud", workerState: "running" }),
      task("cloud-cancelled", { runsOn: "cloud", state: "cancelled" }),
    ],
    [node("build-box", "busy"), node("spare", "idle")],
  );

  expect(activity.local.map(({ id }) => id)).toEqual(["local-running"]);
  expect(activity.team.map(({ name, tasks }) => [name, tasks.map(({ id }) => id)])).toEqual([
    ["build-box", ["team-running", "team-testing"]],
    ["spare", []],
    ["remote-laptop", ["team-unlisted"]],
  ]);
  expect(activity.cloud.map(({ id }) => id)).toEqual(["cloud-running"]);
});

it("finds the project of an unsent chat the page opened over, as of a sent thread", () => {
  const here = EnvironmentId.make("env-here");
  const there = EnvironmentId.make("env-there");
  const threadId = ThreadId.make("thread-1");
  const sent = { kind: "server", threadRef: { environmentId: here, threadId } } as const;
  const unsent = { kind: "draft", draftId: "draft-1" as DraftId } as const;
  expect(modalReturnThreadRef(sent, null, here)).toEqual({ environmentId: here, threadId });
  expect(modalReturnThreadRef(unsent, { environmentId: here, threadId }, here)).toEqual({
    environmentId: here,
    threadId,
  });
  expect(modalReturnThreadRef(unsent, null, here)).toBeNull();
  expect(modalReturnThreadRef(unsent, { environmentId: there, threadId }, here)).toBeNull();
  expect(modalReturnThreadRef(sent, null, there)).toBeNull();
  expect(modalReturnThreadRef(null, null, here)).toBeNull();
});

it("opens the task a new hash names over one picked before, while the page stays mounted", () => {
  const environmentId = EnvironmentId.make("agentd-page-env");
  const picked = { id: "hof-aaaaaaaaaa", environmentId };
  expect(shownAgentdTask("hof-bbbbbbbbbb", picked, environmentId)).toEqual({
    id: "hof-bbbbbbbbbb",
    environmentId,
  });
  expect(shownAgentdTask(null, picked, environmentId)).toBe(picked);
  expect(shownAgentdTask("hof-bbbbbbbbbb", null, null)).toBeNull();
});
