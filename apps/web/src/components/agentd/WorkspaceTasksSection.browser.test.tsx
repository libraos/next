import { EnvironmentId, type AgentdTaskRow, type AgentdWorkspaceTasks } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const fake = vi.hoisted(() => ({ data: [] as AgentdWorkspaceTasks[] }));

vi.mock("../../lib/agentdState", () => ({
  useAgentdWorkspaceTasks: () => ({ data: fake.data, refresh: () => {} }),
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
