import type {
  AgentdTask,
  AgentdTaskRow,
  AgentdWorkspaceTask,
  AgentdWorkspaceTasks,
} from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const fake = vi.hoisted(() => ({
  data: [] as AgentdWorkspaceTasks[],
  // `workspace task NAME ID --json` per id; undefined is still being read, null an older server.
  details: {} as Record<string, AgentdWorkspaceTask | null | undefined>,
  asked: [] as Array<{ name: string; id: string }>,
}));

vi.mock("../../lib/agentdState", () => ({
  useAgentdWorkspaceTasks: () => ({ data: fake.data, refresh: () => {} }),
  useAgentdWorkspaceTask: (_environmentId: unknown, input: { name: string; id: string }) => {
    fake.asked.push(input);
    const data = fake.details[input.id];
    return {
      data: data ?? null,
      error: null,
      isSuccess: data !== undefined,
      isPending: data === undefined,
      refresh: () => {},
    };
  },
}));

import { WorkspaceTasksSection } from "./WorkspaceTasksSection";

const here = EnvironmentId.make("env-here");

const row = (id: string, title: string, state: string, workerRunning = false): AgentdTaskRow => ({
  id,
  title,
  state,
  workerState: null,
  workerRunning,
  workerTool: null,
  runsOn: "local",
  project: null,
  issue: null,
  started: null,
  branch: null,
  updated: null,
  workspace: "dev",
});

it("lists each workspace's tasks under its name, open ones first", async () => {
  fake.data = [
    {
      name: "dev",
      reachable: true,
      updatedAt: null,
      tasks: [row("hof-1", "Old fix", "done"), row("hof-2", "Fix the build", "claimed", true)],
    },
    { name: "empty", reachable: true, updatedAt: null, tasks: [] },
  ];
  await using _screen = await render(<WorkspaceTasksSection environmentId={here} />);
  await expect.element(page.getByText("In workspace dev")).toBeVisible();
  await expect.element(page.getByText("In workspace empty")).not.toBeInTheDocument();
  const items = page.getByRole("listitem").elements();
  expect(items.map((item) => item.textContent)).toEqual(["Fix the buildRunning", "Old fixdone"]);
});

it("says a saved workspace's tasks are its last report", async () => {
  fake.data = [
    { name: "dev", reachable: false, updatedAt: null, tasks: [row("hof-1", "Fix", "claimed")] },
  ];
  await using _screen = await render(<WorkspaceTasksSection environmentId={here} />);
  await expect
    .element(
      page.getByText(
        "The workspace is saved or can’t be reached. These are the tasks it last reported.",
      ),
    )
    .toBeVisible();
});

const TASK: AgentdTask = {
  id: "hof-2",
  title: "Fix the build",
  goal: "Fix the build",
  state: "done",
  workerState: null,
  workerTool: "claude",
  runsOn: "local",
  accept: [],
  check: "pnpm test",
  verdict: { verdict: "verified", check: "passed", delivery: null, next: null },
  costUsd: 1.25,
  costEstimate: false,
  budget: "60m",
  budgetState: null,
  branch: "agentd/hof-2",
  note: null,
  project: null,
  hasLog: false,
  started: null,
  updated: null,
};

it("opens a task row to its state, check, branch and cost, read from the workspace", async () => {
  fake.asked = [];
  fake.data = [
    {
      name: "dev",
      reachable: true,
      updatedAt: null,
      tasks: [row("hof-2", "Fix the build", "done")],
    },
  ];
  fake.details = { "hof-2": { kind: "task", reachable: true, updatedAt: null, task: TASK } };
  await using _screen = await render(<WorkspaceTasksSection environmentId={here} />);
  const toggle = page.getByRole("button", { name: /Fix the build/ });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  expect(fake.asked).toEqual([]);
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
  expect(fake.asked).toContainEqual({ name: "dev", id: "hof-2" });
  await expect.element(page.getByText("pnpm test")).toBeVisible();
  // In the page's words, not Engine's `done` and `passed`.
  await expect.element(page.getByRole("definition").first()).toHaveTextContent("Verified");
  await expect.element(page.getByText(/: passed/)).toBeVisible();
  await expect.element(page.getByText("agentd/hof-2")).toBeVisible();
  await expect.element(page.getByText("$1.25")).toBeVisible();
  await toggle.click();
  await expect.element(page.getByText("$1.25")).not.toBeInTheDocument();
});

it("says what it can of a task the workspace can't answer for now", async () => {
  fake.data = [
    {
      name: "dev",
      reachable: false,
      updatedAt: null,
      tasks: [row("hof-2", "Fix the build", "claimed"), row("hof-3", "Other", "claimed")],
    },
  ];
  fake.details = {
    "hof-2": {
      kind: "task",
      reachable: false,
      updatedAt: null,
      task: { ...TASK, state: "claimed", verdict: null, costUsd: null, branch: null },
    },
    "hof-3": { kind: "error", error: { code: "not_found", message: "No task hof-3 there." } },
  };
  await using _screen = await render(<WorkspaceTasksSection environmentId={here} />);
  await page.getByRole("button", { name: /Fix the build/ }).click();
  await expect.element(page.getByText("hasn’t run yet", { exact: false })).toBeVisible();
  await expect.element(page.getByRole("definition").first()).toHaveTextContent("Assigned");
  await expect
    .element(
      page.getByText("The workspace is saved or can’t be reached. This is what it last reported."),
    )
    .toBeVisible();
  await expect.element(page.getByText("Cost")).not.toBeInTheDocument();
  await page.getByRole("button", { name: /Other/ }).click();
  await expect.element(page.getByText("No task hof-3 there.")).toBeVisible();
});

it("words a failed check and a running worker as the page does, not as Engine records them", async () => {
  fake.data = [
    {
      name: "dev",
      reachable: true,
      updatedAt: null,
      tasks: [row("hof-4", "Fix the tests", "claimed", true)],
    },
  ];
  fake.details = {
    "hof-4": {
      kind: "task",
      reachable: true,
      updatedAt: null,
      task: {
        ...TASK,
        id: "hof-4",
        state: "claimed",
        verdict: { verdict: "rejected", check: "failed: exit 1", delivery: null, next: null },
      },
    },
  };
  await using _screen = await render(<WorkspaceTasksSection environmentId={here} />);
  await page.getByRole("button", { name: /Fix the tests/ }).click();
  await expect.element(page.getByRole("definition").first()).toHaveTextContent("Running");
  await expect.element(page.getByText(/: failed$/)).toBeVisible();
  await expect.element(page.getByText(/exit 1|claimed/)).not.toBeInTheDocument();
});
