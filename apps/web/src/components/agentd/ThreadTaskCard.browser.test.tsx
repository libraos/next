import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import {
  EnvironmentId,
  ThreadId,
  type AgentdTask,
  type AgentdTaskRow,
  type LibraosCloudRoute,
} from "@t3tools/contracts";
import type { AgentdHandoffOffer } from "@t3tools/shared/agentdHandoffOffer";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page } from "vite-plus/test/browser";

import { fakeTimers, render } from "../../../test/render";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { ThreadTaskCard } from "./ThreadTaskCard";

const state = vi.hoisted(() => ({
  row: null as AgentdTaskRow | null,
  task: null as AgentdTask | null,
  route: null as LibraosCloudRoute | null,
  pull: vi.fn(),
  retryStart: vi.fn(),
  recheck: vi.fn(),
}));

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      stopTask: { permissionAtom: () => allowed },
      retryStart: { permissionAtom: () => allowed },
      pullTaskBranch: { permissionAtom: () => allowed },
      recheckTask: { permissionAtom: () => allowed },
    },
    useAgentdTasks: () => ({ data: state.row === null ? [] : [state.row] }),
    useAgentdTask: () => ({ data: state.task, refresh: () => {} }),
    useAgentdStatus: () => ({ data: { defaultWorker: "claude" } }),
    useAgentdCommands: () => ({
      stopTask: vi.fn(),
      retryStart: state.retryStart,
      pullTaskBranch: state.pull,
      recheckTask: state.recheck,
    }),
  };
});

vi.mock("./useCloudRouting", () => ({
  useCloudRouting: () => ({ route: state.route }),
}));

vi.mock("./taskPlan", () => ({
  useTaskDirectory: () => ({ thread: null, cwd: "/work/repo" }),
}));

const threadRef = {
  environmentId: EnvironmentId.make("task-card-environment"),
  threadId: ThreadId.make("task-card-thread"),
};
const ID = "hof-c357b80b83";

const row = (extra: Partial<AgentdTaskRow> = {}): AgentdTaskRow => ({
  id: ID,
  title: "Add a line to the README",
  state: "claimed",
  workerState: null,
  workerRunning: true,
  workerTool: "claude",
  workerName: null,
  workerCwd: "/work/repo",
  runsOn: "cloud",
  project: null,
  issue: null,
  started: null,
  branch: null,
  updated: null,
  cloudState: "running",
  a2aState: null,
  cloudUsd: 0.04,
  ...extra,
});

const task = (extra: Partial<AgentdTask> = {}): AgentdTask => ({
  id: ID,
  title: "Add a line to the README",
  goal: "Add a line to the README",
  state: "claimed",
  workerState: null,
  workerTool: "claude",
  runsOn: "cloud",
  accept: [],
  check: null,
  verdict: null,
  costUsd: 0.04,
  costEstimate: false,
  budget: "60m,$5",
  budgetState: null,
  branch: null,
  note: null,
  project: null,
  hasLog: false,
  started: null,
  created: null,
  queuedSince: null,
  startFolder: null,
  updated: null,
  ...extra,
});

const route = (extra: Partial<LibraosCloudRoute> = {}): LibraosCloudRoute => ({
  setting: "auto",
  eligible: true,
  reason: null,
  funding: "plan",
  availableNowPercent: 80,
  maxRunning: null,
  busy: false,
  upgradeUrl: "https://console.example.com/upgrade",
  creditsUrl: "https://console.example.com/credits",
  overageUrl: "https://console.example.com/overage",
  ...extra,
});

const show = (offer: AgentdHandoffOffer) =>
  render(
    <RegistryProvider>
      <ThreadTaskCard threadRef={threadRef} offer={offer} canOperate />
      <ConfirmDialogHost />
    </RegistryProvider>,
  );

it("shows a cloud task at once with where, the cap and Stop, then its state and cost", async () => {
  state.row = row();
  state.task = task();
  state.route = route();
  await using screen = await show({ id: ID, placement: "cloud" });
  await expect
    .element(screen.getByText("Cloud Worker · plan allowance · cap 60m,$5"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect.element(screen.getByText("Running")).toBeVisible();
  await expect.element(screen.getByText("US$0.04")).toBeVisible();
});

it("names a local fallback's reason and offers Install App", async () => {
  state.row = row({ runsOn: "local", cloudState: null, placement: "local" });
  state.task = task({ runsOn: "local" });
  state.route = route();
  await using screen = await show({
    id: ID,
    placement: "local",
    routeReason: "github_not_ready",
    installUrl: "https://github.com/apps/libraos/installations/new",
  });
  await expect
    .element(screen.getByText(/^This machine · the GitHub App isn’t installed on this repository/))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Install App" })).toBeVisible();
});

it("offers Upgrade, Buy credits and Turn on overage when the allowance is used up", async () => {
  state.row = row({ runsOn: "local", cloudState: null });
  state.task = task({ runsOn: "local" });
  state.route = route({ eligible: false, reason: "allowance_exhausted" });
  await using screen = await show({
    id: ID,
    placement: "local",
    routeReason: "allowance_exhausted",
  });
  await expect.element(screen.getByRole("link", { name: "Upgrade" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Buy credits" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Turn on overage" })).toBeVisible();
});

it("says why a local start failed and offers Trust this repository and Retry", async () => {
  state.row = row({ runsOn: "local", state: "offered", workerRunning: false, cloudState: null });
  state.task = task({
    runsOn: "local",
    state: "offered",
    // A routing note beside it must not hide the worker's own note.
    note: "Cloud Workers couldn’t find this repository with your connected GitHub account.",
    startProblem: "dispatch failed: Claude Code has not trusted /work/new-repo",
  });
  state.route = route();
  await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
  await expect.element(screen.getByText("Not started")).toBeVisible();
  await expect
    .element(screen.getByText("dispatch failed: Claude Code has not trusted /work/new-repo"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Trust this repository" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Retry" })).toBeVisible();
});

it("shows Starting… and no Retry while a fresh offer's worker is being started", async () => {
  state.row = row({ runsOn: "local", state: "offered", workerRunning: false, cloudState: null });
  // Offered "later" than any clock this runs on: still inside the grace.
  state.task = task({ runsOn: "local", state: "offered", created: "2999-01-01T00:00:00Z" });
  state.route = route();
  await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
  await expect.element(screen.getByText("Starting…")).toBeVisible();
  await expect.element(screen.getByText("Not started")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
});

it("times the start grace in UTC whatever the viewer's time zone", async () => {
  using _timers = fakeTimers();
  vi.setSystemTime(new Date("2026-12-04T17:00:20.000Z"));
  state.row = row({ runsOn: "local", state: "offered", workerRunning: false, cloudState: null });
  state.route = route();
  // Assert synchronously: expect.element polls on timers this test fakes.
  const card = async (created: string) => {
    state.task = task({ runsOn: "local", state: "offered", created });
    const screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
    const shown = {
      state: screen.getByTestId("thread-task-state").element().firstElementChild?.textContent,
      retry: screen.getByRole("button", { name: "Retry" }).query() !== null,
    };
    await screen[Symbol.asyncDispose]();
    return shown;
  };
  const session = cdp();
  try {
    for (const timezoneId of ["America/Los_Angeles", "Asia/Shanghai"]) {
      await session.send("Emulation.setTimezoneOverride", { timezoneId });
      expect(await card("2026-12-04T16:59:50Z"), timezoneId).toEqual({
        state: "Starting…",
        retry: false,
      });
      expect(await card("2026-12-04T16:56:50Z"), timezoneId).toEqual({
        state: "Not started",
        retry: true,
      });
    }
  } finally {
    await session.send("Emulation.setTimezoneOverride", { timezoneId: "" });
  }
});

it("offers Trust this repository when Retry fails for trust, and trusts then starts", async () => {
  state.row = row({ runsOn: "local", state: "offered", workerRunning: false, cloudState: null });
  state.task = task({ runsOn: "local", state: "offered", parked: "dispatch_failed" });
  state.route = route();
  const readiness = "dispatch readiness: Claude Code does not trust /work/new-repo";
  state.retryStart.mockReset();
  state.retryStart.mockResolvedValueOnce({
    _tag: "Success",
    value: { id: ID, started: false, note: readiness },
  });
  await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
  await expect
    .element(screen.getByRole("button", { name: "Trust this repository" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Retry" }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent(readiness);
  state.retryStart.mockResolvedValueOnce({
    _tag: "Success",
    value: { id: ID, started: true, note: null },
  });
  await screen.getByRole("button", { name: "Trust this repository" }).click();
  expect(state.retryStart).toHaveBeenLastCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: ID, action: "parked", worker: "claude", confirmTrust: true },
  });
});

// The worker committed and ended; the check Engine ran on its commits failed and released it.
it("shows a task whose check failed after its worker committed as Check failed, never Retry", async () => {
  state.row = row({
    runsOn: "local",
    state: "offered",
    workerRunning: false,
    workerState: "gone",
    cloudState: null,
    cloudUsd: null,
  });
  state.task = task({
    runsOn: "local",
    state: "offered",
    workerState: "gone",
    workedOn: true,
    check: "vp test",
    verdict: { verdict: "act", check: "failed: exit 1", delivery: null, next: null },
    branch: `agentd/${ID}`,
    costUsd: 0.19,
    started: "2026-12-04T17:00:00Z",
  });
  state.route = route();
  state.recheck.mockReset();
  state.recheck.mockResolvedValue({ _tag: "Success", value: {} });
  await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
  await expect.element(screen.getByText("Check failed")).toBeVisible();
  await expect.element(screen.getByTestId("thread-task-check")).toHaveTextContent("failed: exit 1");
  await expect.element(screen.getByText("US$0.19")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Pull to local" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Details" })).toBeVisible();
  await expect.element(screen.getByText("Not started")).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Re-run check" }).click();
  expect(state.recheck).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: ID },
  });
});

it("shows a worker that stopped with no check as Worker stopped, with Pull to local", async () => {
  state.row = row({
    runsOn: "local",
    state: "offered",
    workerRunning: false,
    workerState: "gone",
    cloudState: null,
  });
  state.task = task({
    runsOn: "local",
    state: "offered",
    workerState: "gone",
    workedOn: true,
    verdict: { verdict: "act", check: null, delivery: null, next: null },
    branch: `agentd/${ID}`,
  });
  state.route = route();
  await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
  await expect.element(screen.getByText("Worker stopped")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Pull to local" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Re-run check" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
});

it("tells a team member to ask the admin and shows no money buttons", async () => {
  state.row = row({ runsOn: "local", cloudState: null });
  state.task = task({ runsOn: "local" });
  state.route = route({
    eligible: false,
    reason: "member_limit",
    member: true,
    admin: { name: "Ada", email: "ada@example.com" },
    upgradeUrl: null,
    creditsUrl: null,
    overageUrl: null,
  });
  await using screen = await show({ id: ID, placement: "local", routeReason: "member_limit" });
  const note = screen.getByTestId("thread-task-member");
  await expect.element(note).toBeVisible();
  const text = (note.element().textContent ?? "").replace(/\s+/g, " ");
  expect(text).toContain("Ask your team admin, Ada (ada@example.com), to raise it.");
  expect(text).toMatch(/^Your own limit/);
  await expect.element(screen.getByRole("link", { name: "Upgrade" })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Buy credits")).not.toBeInTheDocument();
});

it("shows the result with Open PR, Pull to local and Continue, and pulls only when asked", async () => {
  state.row = row({ state: "done", workerRunning: false, cloudState: "completed" });
  state.task = task({
    state: "done",
    verdict: { verdict: "verified", check: "passed", delivery: null, next: null },
    branch: `agentd/${ID}`,
    cloud: {
      state: "completed",
      modelAccess: null,
      workerUsd: 0.0009,
      inferenceUsd: 0.11,
      totalUsd: 0.11,
      pullRequest: { url: `https://github.com/acme/app/compare/agentd/${ID}`, number: null },
    },
  });
  state.route = route();
  state.pull.mockResolvedValue({
    _tag: "Success",
    value: { outcome: "merged", branch: `agentd/${ID}` },
  });
  await using screen = await show({ id: ID, placement: "cloud" });
  await expect.element(screen.getByText("Verified")).toBeVisible();
  await expect.element(screen.getByText("check passed")).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Open PR" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Continue" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  expect(state.pull).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Pull to local" }).click();
  expect(state.pull).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: ID, cwd: "/work/repo", overUncommitted: false },
  });
  await expect.element(page.getByText(`agentd/${ID} is in this checkout now.`)).toBeVisible();
});
