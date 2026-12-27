import "~/index.css";

import type { AgentdTask, AgentdTaskRow } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AgentdPage } from "./AgentdPage";

const environmentId = EnvironmentId.make("agentd-page-environment");

function answer<Value>(data: Value) {
  return { data, error: null, failure: null, isPending: false, refresh: () => {} };
}

const costed: AgentdTaskRow = {
  id: "hof-789abc",
  title: "Port the widget",
  state: "claimed",
  workerState: null,
  workerRunning: true,
  workerTool: "claude",
  runsOn: "cloud",
  project: "acme/app",
  issue: null,
  started: null,
  branch: null,
  updated: "2026-11-18T09:00:00Z",
  cloudState: "running",
};
const uncosted: AgentdTaskRow = { ...costed, id: "hof-456def", title: "Check the widget" };

function details(row: AgentdTaskRow, extras: Partial<AgentdTask>): AgentdTask {
  return {
    id: row.id,
    title: row.title,
    goal: row.title,
    state: row.state,
    workerState: row.workerState,
    workerTool: row.workerTool,
    runsOn: row.runsOn,
    accept: [],
    check: null,
    verdict: null,
    costUsd: null,
    costEstimate: false,
    budget: null,
    budgetState: null,
    branch: null,
    note: null,
    project: row.project,
    hasLog: true,
    started: "2026-11-18T09:00:00Z",
    created: "2026-11-18T09:00:00Z",
    updated: row.updated,
    ...extras,
  };
}

const tasks: Record<string, AgentdTask> = {
  [costed.id]: details(costed, {
    budget: "60m,$2.5",
    cloud: {
      state: "running",
      modelAccess: "libraos",
      workerUsd: 0.1,
      inferenceUsd: 0,
      totalUsd: 0.1,
      costUrl: "https://console.libraos.com/workers/jobs/hof-789abc",
    },
  }),
  // An older Engine names no cost page.
  [uncosted.id]: details(uncosted, {
    budget: "60m,$5",
    cloud: {
      state: "running",
      modelAccess: "libraos",
      workerUsd: 0.1,
      inferenceUsd: 0,
      totalUsd: 0.1,
    },
  }),
};

vi.mock("../../lib/agentdState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/agentdState")>()),
  useAgentdStatus: () => answer({ setUp: true }),
  useAgentdTasks: () => answer([costed, uncosted]),
  useAgentdPeople: () => answer({ nodes: [] }),
  useAgentdApprovals: () => answer([]),
  useAgentdInbox: () => answer([]),
  useAgentdCloudAccount: () => answer(null),
  useAgentdTask: (id: string | null) => answer(id === null ? null : (tasks[id] ?? null)),
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePrimaryEnvironmentId: () => environmentId,
}));
vi.mock("../../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
// No session is open, so a task opens in the page's own details.
vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useVisibleThreadShells: () => [],
}));
vi.mock("./AgentdSetupDialog", () => ({
  openAgentdSetupDialog: () => {},
  useCanSetUpAgentd: () => false,
}));
vi.mock("./AgentdPageReads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./AgentdPageReads")>()),
  AgentdStatusDetails: () => null,
  AgentdNeedsYou: () => null,
}));
vi.mock("./AgentdPageCloud", () => ({ AgentdCloudSummary: () => null }));
vi.mock("./AgentdTeamNodeSwitch", () => ({ AgentdTeamNodeSwitch: () => null }));
vi.mock("./AgentdPageWorkers", () => ({
  AgentdPageWorkers: ({
    tasks: list,
    open,
  }: {
    tasks: { data: AgentdTaskRow[] };
    open: (task: AgentdTaskRow) => void;
  }) => (
    <ul>
      {list.data.map((row) => (
        <li key={row.id}>
          <button type="button" onClick={() => open(row)}>
            {row.title}
          </button>
        </li>
      ))}
    </ul>
  ),
}));

it("keeps a cloud job's View cost and cap in its details on the Workers page with no session open", async () => {
  await using _screen = await render(<AgentdPage />);
  const dialog = page.getByRole("dialog", { name: "LibraOS Engine" });

  await dialog.getByRole("button", { name: "Port the widget" }).click();
  await expect.element(dialog.getByRole("heading", { name: "Background task" })).toBeVisible();
  await expect
    .element(dialog.getByRole("link", { name: "View cost" }))
    .toHaveAttribute("href", "https://console.libraos.com/workers/jobs/hof-789abc");
  await expect.element(dialog.getByText("Cap US$2.50")).toBeVisible();

  // A job whose Engine names no cost page shows neither.
  await dialog.getByRole("button", { name: "Back to LibraOS Engine" }).click();
  await dialog.getByRole("button", { name: "Check the widget" }).click();
  await expect.element(dialog.getByText("Check the widget", { exact: true })).toBeVisible();
  await expect.element(dialog.getByRole("link", { name: "View cost" })).not.toBeInTheDocument();
  await expect.element(dialog.getByText(/^Cap US\$/)).not.toBeInTheDocument();
});
