import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import type { AgentdTask, AgentdTaskProgress, AgentdTaskRow } from "@t3tools/contracts/agentd";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import type { LibraosCloudRoute } from "@t3tools/contracts/libraosGateway";
import type { AgentdHandoffOffer } from "@t3tools/shared/agentdHandoffOffer";
import type { LegendListRef } from "@legendapp/list/react";
import { type ComponentProps, useRef } from "react";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page } from "vite-plus/test/browser";
import { create } from "zustand";

import { act, fakeTimers, render } from "../../../test/render";
import { useRightPanelStore } from "../../rightPanelStore";
import { MessagesTimeline } from "../chat/MessagesTimeline";
import { backgroundWorkNowItems } from "../chat/ThreadActivityBanners";
import { ThreadNow } from "../chat/ThreadNow";
import { useTimelineFollow } from "../chat/useTimelineFollow";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { ThreadTaskCard } from "./ThreadTaskCard";
import { useShowRefusedTask } from "./useShowRefusedTask";

const state = vi.hoisted(() => ({
  row: null as AgentdTaskRow | null,
  siblings: [] as AgentdTaskRow[],
  task: null as AgentdTask | null,
  live: null as AgentdTask | null,
  progress: null as AgentdTaskProgress | null,
  route: null as LibraosCloudRoute | null,
  pull: vi.fn(),
  liveReads: [] as Array<string | null>,
  progressReads: [] as Array<string | null>,
  retryStart: vi.fn(),
  recheck: vi.fn(),
  approvals: [] as Array<{ readonly id: string; readonly handoff: string }>,
  refreshTask: vi.fn(),
  refreshApprovals: vi.fn(),
}));

/** The waits the server marks on the thread; undefined until its detail loads. */
const useMarks = create<{
  readonly waits: ReadonlyArray<OrchestrationV2RefusedTask> | undefined;
}>(() => ({ waits: undefined }));

vi.mock("../../state/entities", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../state/entities")>();
  const useThreadStructureValue: typeof original.useThreadStructureValue = (ref, select) => {
    const waits = useMarks((marks) => marks.waits);
    const value = original.useThreadStructureValue(ref, select);
    return waits === undefined
      ? value
      : select({ thread: { agentdTaskWaits: waits } } as unknown as Parameters<typeof select>[0]);
  };
  return { ...original, useThreadStructureValue };
});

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
    useAgentdTasks: () => ({ data: state.row === null ? [] : [state.row, ...state.siblings] }),
    useAgentdWorkspaces: () => ({ data: null, refresh: () => {} }),
    useAgentdTask: () => ({ data: state.task, refresh: state.refreshTask }),
    useAgentdLiveTask: (id: string | null) => {
      state.liveReads.push(id);
      return { data: id === null ? null : state.live };
    },
    useAgentdTaskProgress: (id: string | null) => {
      state.progressReads.push(id);
      return { data: id === null ? null : state.progress, error: null };
    },
    useAgentdApprovals: () => ({ data: state.approvals, refresh: state.refreshApprovals }),
    useAgentdStatus: () => ({ data: { defaultWorker: "claude" } }),
    useThreadPlaceholders: () => null,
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

vi.mock("./CloudTaskReview", () => ({
  CloudTaskReviewDialog: (props: {
    readonly id: string;
    readonly branch: string | null;
    readonly cwd: string;
    readonly onClose: () => void;
  }) => (
    <div role="dialog" aria-label="Review changes">
      <p>{`${props.id} ${props.branch} in ${props.cwd}`}</p>
      <button type="button" onClick={props.onClose}>
        Close review
      </button>
    </div>
  ),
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

const step = (seq: number, phase: string, text: string) => ({
  seq,
  at: "2026-12-04T10:00:00Z",
  phase,
  text,
});

it("says a working task waits for a person while Engine lists its approval", async () => {
  state.row = row({ runsOn: "local", cloudState: null, a2aState: "working" });
  state.task = task({ runsOn: "local" });
  state.route = route();
  state.approvals = [{ id: "ap-1", handoff: ID }];
  try {
    await using screen = await show({ id: ID, placement: "local" });
    await expect.element(screen.getByText("Waiting for a person")).toBeVisible();
    expect(document.querySelector("[data-agentd-task]")?.getAttribute("data-phase")).toBe(
      "waiting",
    );
  } finally {
    state.approvals = [];
  }
});

it("stops waiting once the thread's mark is cleared, until Engine lists another approval", async () => {
  state.row = null;
  state.task = task({ runsOn: "local", workerRunning: true, a2aState: "working" });
  state.route = route();
  state.approvals = [{ id: "ap-1", handoff: ID }];
  const mark = { id: ID, untrusted: false, at: "2026-12-28T01:00:00.000Z" };
  useMarks.setState({ waits: [{ ...mark, reason: "approval" }] });
  try {
    await using screen = await show({ id: ID, placement: "local" });
    const waiting = screen.getByText("Waiting for a person");
    await expect.element(waiting).toBeVisible();
    state.refreshTask.mockClear();
    state.refreshApprovals.mockClear();

    // Approved in another session: this client's list of approvals still has it.
    await act(() => useMarks.setState({ waits: [] }));
    await expect.element(waiting).not.toBeInTheDocument();
    expect(state.refreshTask).toHaveBeenCalled();
    expect(state.refreshApprovals).toHaveBeenCalled();

    state.approvals = [...state.approvals, { id: "ap-2", handoff: ID }];
    await act(() => useMarks.setState({ waits: [] }));
    await expect.element(waiting).toBeVisible();
  } finally {
    state.approvals = [];
    useMarks.setState({ waits: undefined });
  }
});

it("shows a cloud task at once with where, the cap and Stop, then its state and cost", async () => {
  state.row = row();
  state.task = task();
  state.live = task();
  state.progress = null;
  state.route = route();
  await using screen = await show({ id: ID, placement: "cloud" });
  await expect
    .element(screen.getByText("Cloud Worker · plan allowance · cap 60m,$5"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  await expect.element(screen.getByText("Running")).toBeVisible();
  await expect.element(screen.getByText("US$0.04")).toBeVisible();
  // An Engine that summarises no steps leaves the card as it was.
  await expect.element(screen.getByTestId("thread-task-progress")).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: "Show progress" }))
    .not.toBeInTheDocument();
  expect(state.progressReads.every((id) => id === null)).toBe(true);
});

it("shows a running cloud task's latest step and lists its steps on Show progress", async () => {
  state.row = row();
  state.task = task({ progress: step(3, "agent", "Edit src/auth.ts") });
  state.live = task({ progress: step(4, "check", "go test ./...") });
  state.progress = {
    state: "running",
    events: [
      step(2, "setup", "Clone acme/app"),
      step(3, "agent", "Edit src/auth.ts"),
      step(5, "fix", "Edit src/auth_test.go"),
    ],
  };
  state.route = route();
  state.liveReads = [];
  state.progressReads = [];
  await using screen = await show({ id: ID, placement: "cloud" });
  await expect
    .element(screen.getByTestId("thread-task-progress"))
    .toHaveTextContent("Running check · go test ./...");
  expect(state.liveReads.at(-1)).toBe(ID);
  expect(state.progressReads.every((id) => id === null)).toBe(true);

  await screen.getByRole("button", { name: "Show progress" }).click();
  const list = screen.getByRole("list", { name: "Task progress" });
  await expect.element(list).toBeVisible();
  expect(state.progressReads.at(-1)).toBe(ID);
  expect(Array.from(list.element().querySelectorAll("li"), (item) => item.textContent)).toEqual([
    "Setting up · Clone acme/app",
    "Working · Edit src/auth.ts",
    "Fixing check failures · Edit src/auth_test.go",
  ]);
  // The list's newer step replaces the line's.
  await expect
    .element(screen.getByTestId("thread-task-progress"))
    .toHaveTextContent("Fixing check failures · Edit src/auth_test.go");

  await screen.getByRole("button", { name: "Hide progress" }).click();
  await expect.element(list).not.toBeInTheDocument();
  expect(state.progressReads.at(-1)).toBeNull();
});

it("runs a task GitHub isn't connected for here, with no GitHub prompt", async () => {
  state.row = row({ runsOn: "local", cloudState: null, placement: "local" });
  state.task = task({ runsOn: "local" });
  state.route = route();
  await using screen = await show({
    id: ID,
    placement: "local",
    routeReason: "github_not_ready",
    installUrl: "https://github.com/apps/libraos/installations/new",
  });
  await expect.element(screen.getByText("This machine · cap 60m,$5")).toBeVisible();
  await expect.element(screen.getByText(/GitHub/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("link")).not.toBeInTheDocument();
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

it("says in plain words that Claude Code needs permission, with the one button Trust and start", async () => {
  state.row = row({ runsOn: "local", state: "offered", workerRunning: false, cloudState: null });
  state.task = task({
    runsOn: "local",
    state: "offered",
    created: "2026-12-04T10:00:00Z",
    started: "2026-12-04T10:00:00Z",
    startProblem: "dispatch failed: Claude Code has not trusted /work/new-repo",
  });
  state.route = route();
  await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
  await expect.element(screen.getByText("Needs attention")).toBeVisible();
  await expect
    .element(screen.getByTestId("thread-task-refused"))
    .toHaveTextContent(
      "Claude Code needs your permission to work in this project before it can start.",
    );
  await expect.element(screen.getByText(/^Queued for/)).toBeVisible();
  await expect.element(screen.getByText(/new-repo|dispatch/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Trust and start" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
});

it("shows each start Engine refuses in plain words, with its action and no raw text", async () => {
  // The server's mapping of Engine's own list and show (its engineRefusedStart fixture): the row
  // says blocked and input-required, and Engine's words, which an older one fills with the path,
  // belong to Details.
  state.row = row({
    runsOn: "local",
    state: "offered",
    workerRunning: false,
    workerState: "blocked",
    a2aState: "input-required",
    cloudState: null,
  });
  state.route = route();
  for (const [code, words, button] of [
    ["folder_not_trusted", "Claude Code needs your permission", "Trust and start"],
    ["codex_sandbox_read_only", "Codex may only read files here", "Retry"],
    ["codex_not_approved", "Codex isn’t connected to LibraOS Engine", "Retry"],
    ["provider_not_bound", "model provider this task uses isn’t set up", "Retry"],
    ["not_signed_in", "Claude Code isn’t signed in on this machine", "Retry"],
    ["parent_not_started", "builds on another one that hasn’t finished", null],
    ["parent_closed", "ended with nothing to build on", null],
  ] as const) {
    state.task = task({
      runsOn: "local",
      state: "offered",
      workerState: "blocked",
      waitingFor: "readiness (trust): Claude Code does not trust /work/new-repo",
      note: "readiness:trust",
      startProblem: "Claude Code does not trust /work/new-repo",
      startProblemCode: code,
    });
    await using screen = await show({ id: ID, placement: "local", routeReason: "needs_local" });
    await expect.element(screen.getByTestId("thread-task-refused")).toMatchTextContent(words);
    await expect.element(screen.getByText(/new-repo|readiness/)).not.toBeInTheDocument();
    for (const name of ["Trust and start", "Retry"])
      expect(screen.getByRole("button", { name }).query() !== null, `${code}: ${name}`).toBe(
        name === button,
      );
    if (code === "provider_not_bound")
      await expect
        .element(screen.getByRole("link", { name: "Settings → Workers" }))
        .toHaveAttribute(
          "href",
          `/settings/workers?machine=${threadRef.environmentId}&taskMachine=true#worker-providers`,
        );
  }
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

it("offers Trust and start when Retry fails for trust, and trusts then starts", async () => {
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
    .element(screen.getByRole("button", { name: "Trust and start" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Retry" }).click();
  await expect.element(screen.getByText("Needs attention")).toBeVisible();
  await expect.element(screen.getByText(readiness)).not.toBeInTheDocument();
  state.retryStart.mockResolvedValueOnce({
    _tag: "Success",
    value: { id: ID, started: true, note: null },
  });
  await screen.getByRole("button", { name: "Trust and start" }).click();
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

it("offers Check out the branch beside Pull to local for a task whose branch is in the checkout", async () => {
  state.row = row({ state: "done", workerRunning: false, cloudState: "completed" });
  state.task = task({ state: "done", branch: `agentd/${ID}`, resultLocation: "checkout" });
  state.route = route();
  await using screen = await show({ id: ID, placement: "cloud" });
  await expect.element(screen.getByRole("button", { name: "Pull to local" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Check out the branch" })).toBeVisible();
});

it("applies an uploaded task's changes, and offers Check out the branch when they conflict", async () => {
  state.row = row({ state: "done", workerRunning: false, cloudState: "completed" });
  // An older Engine names no result location: the server finds the branch isn't on origin.
  state.task = task({ state: "done", branch: `agentd/${ID}` });
  state.route = route();
  state.pull.mockReset();
  state.pull
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { outcome: "applied", branch: `agentd/${ID}` },
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: {
        outcome: "conflict",
        branch: `agentd/${ID}`,
        conflicts: ["src/app.ts", "README.md"],
      },
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { outcome: "uncommitted", branch: `agentd/${ID}` },
    })
    .mockResolvedValueOnce({
      _tag: "Success",
      value: { outcome: "checked-out", branch: `agentd/${ID}` },
    });
  await using screen = await show({ id: ID, placement: "cloud" });
  const pullButton = screen.getByRole("button", { name: "Pull to local" });
  const checkout = screen.getByRole("button", { name: "Check out the branch" });
  await expect.element(checkout).not.toBeInTheDocument();

  await pullButton.click();
  await expect
    .element(
      screen.getByText(
        "The task’s changes are in this checkout now, uncommitted. Your branch and your own changes are as they were.",
      ),
    )
    .toBeVisible();
  await expect.element(checkout).not.toBeInTheDocument();

  await pullButton.click();
  await expect
    .element(
      screen.getByText("Nothing was applied: src/app.ts, README.md conflict with your changes."),
    )
    .toBeVisible();
  await checkout.click();
  expect(state.pull).toHaveBeenLastCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: ID, cwd: "/work/repo", overUncommitted: false, checkout: true },
  });
  await expect
    .element(
      screen.getByText(
        `This checkout has uncommitted changes. Commit or stash them, then check out agentd/${ID}.`,
      ),
    )
    .toBeVisible();

  await checkout.click();
  await expect
    .element(screen.getByText(`agentd/${ID} is checked out in this checkout now.`))
    .toBeVisible();
  await expect.element(checkout).not.toBeInTheDocument();
  expect(state.pull).toHaveBeenCalledTimes(4);
});

it("shows a finished task's changes and opens their diff from the card", async () => {
  state.row = row({ state: "done", workerRunning: false, cloudState: "completed" });
  state.task = task({
    state: "done",
    verdict: { verdict: "verified", check: "passed", delivery: null, next: null },
    branch: `agentd/${ID}`,
    changes: { files: 5, additions: 42, deletions: 18 },
    progress: step(9, "done", "Pushed agentd/" + ID),
  });
  state.route = route();
  state.liveReads = [];
  await using screen = await show({ id: ID, placement: "cloud" });
  const changes = screen.getByRole("button", {
    name: "Review changes: 42 additions, 18 deletions in 5 files",
  });
  await expect.element(changes).toHaveTextContent("+42-18· 5 files");
  await expect.element(screen.getByRole("button", { name: "Pull to local" })).toBeVisible();
  // A finished task is not read again for its progress, and shows no progress line.
  expect(state.liveReads.every((id) => id === null)).toBe(true);
  await expect.element(screen.getByTestId("thread-task-progress")).not.toBeInTheDocument();

  await changes.click();
  const dialog = screen.getByRole("dialog", { name: "Review changes" });
  await expect.element(dialog.getByText(`${ID} agentd/${ID} in /work/repo`)).toBeVisible();
  await screen.getByRole("button", { name: "Close review" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
});

it("shows no changes line for a task Engine counted none for", async () => {
  state.row = row({ state: "done", workerRunning: false, cloudState: "completed" });
  state.task = task({ state: "done", branch: `agentd/${ID}` });
  state.route = route();
  await using screen = await show({ id: ID, placement: "cloud" });
  await expect.element(screen.getByRole("button", { name: "Pull to local" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /^Review changes/ }))
    .not.toBeInTheDocument();
});

type Entries = ComponentProps<typeof MessagesTimeline>["timelineEntries"];
const ignore = () => {};

/** The thread's end as ChatView wires it: its timeline, then the line that waits on the person. */
function WaitingThread({
  threadRef,
  entries,
  refusedTasks = [{ id: ID, untrusted: true, at: "2026-12-28T01:00:00.000Z" }],
}: {
  readonly threadRef: ScopedThreadRef;
  readonly entries: Entries;
  readonly refusedTasks?: ReadonlyArray<OrchestrationV2RefusedTask> | undefined;
}) {
  const listRef = useRef<LegendListRef | null>(null);
  const routeThreadKey = `${threadRef.environmentId}:${threadRef.threadId}`;
  const follow = useTimelineFollow({
    legendListRef: listRef,
    composerTimelineInset: 0,
    routeThreadKey,
    activeThreadKey: routeThreadKey,
    isServerThread: false,
    detailLoaded: false,
    conversationRows: [],
    workRows: [],
    threadStatus: "live",
    activeActivityRun: null,
    activeRunningTurnId: null,
    timelineEntries: entries,
    timelineAnchorMessageId: null,
    setTimelineAnchor: ignore,
  });
  const onShowRefusedTask = useShowRefusedTask({
    threadRef,
    refusedTasks,
    listRef,
    releaseFollow: follow.releaseFollow,
  });
  return (
    <div className="w-[640px]">
      <div className="relative flex h-80 flex-col">
        <MessagesTimeline
          isWorking={false}
          canOperateThread
          listRef={listRef}
          latestRun={null}
          turnDiffSummaries={[]}
          runs={[]}
          routeThreadKey={routeThreadKey}
          onOpenThread={ignore}
          supportsConversationRollback={false}
          onRevertToTurnCount={ignore}
          isRevertingCheckpoint={false}
          onImageExpand={ignore}
          activeThreadEnvironmentId={threadRef.environmentId}
          markdownCwd={undefined}
          resolvedTheme="light"
          timestampFormat="locale"
          workspaceRoot={undefined}
          anchorMessageId={null}
          onAnchorReady={ignore}
          onAnchorSizeChanged={ignore}
          contentInsetEndAdjustment={0}
          emptyPlaceholderInset={0}
          timelineEntries={entries}
          liveFollowEnabled={follow.timelineLiveFollowEnabled}
          onIsAtEndChange={follow.onIsAtEndChangeStable}
          onViewportAttach={follow.attachTimelineViewport}
        />
      </div>
      <ThreadNow
        work={null}
        goal={null}
        attention={
          backgroundWorkNowItems({
            ...threadRef,
            locale: "en",
            tasks: [
              {
                taskId: "agentd-refused:trust",
                kind: "command",
                description: "Let Claude Code work in this project",
                needsUserAction: true,
              },
              ...(refusedTasks.some((task) => !task.untrusted)
                ? [
                    {
                      taskId: "agentd-refused:start",
                      kind: "command" as const,
                      description: "A task did not start",
                      needsUserAction: true as const,
                    },
                  ]
                : []),
            ],
            turnItems: [],
            stopDisabled: false,
            stopping: false,
            onStop: async () => undefined,
            onOpenThread: ignore,
            onShowRefusedTask,
          }).userAction
        }
      />
    </div>
  );
}

it.each([true, false])(
  "leads from the waiting line's Details to where the task starts (card in the thread: %s)",
  async (hasCard) => {
    state.row = row({ runsOn: "local", state: "offered", workerRunning: false, cloudState: null });
    state.task = task({
      runsOn: "local",
      state: "offered",
      startProblem: "Claude Code does not trust /work/new-repo",
      startProblemCode: "folder_not_trusted",
    });
    state.route = route();
    // Its own thread: the timeline remembers where each one was left.
    const ref = { ...threadRef, threadId: ThreadId.make(`refused-thread-${hasCard}`) };
    const at = "2026-12-28T01:00:00.000Z";
    const messages = Array.from({ length: 30 }, (_, index) => ({
      id: `message-${index}`,
      kind: "message" as const,
      createdAt: at,
      message: {
        id: MessageId.make(`message-${index}`),
        role: "assistant" as const,
        text: `Answer ${index}`,
        runId: null,
        createdAt: at,
        updatedAt: at,
        streaming: false,
      },
    }));
    const card = {
      id: "card",
      kind: "agentd-task" as const,
      createdAt: at,
      runId: null,
      offer: { id: ID },
    };
    const entries = (hasCard ? [card, ...messages] : messages) as Entries;
    await using screen = await render(
      <RegistryProvider>
        <WaitingThread threadRef={ref} entries={entries} />
      </RegistryProvider>,
    );
    await expect.element(screen.getByText("Answer 29")).toBeInViewport();
    const trust = screen.getByRole("button", { name: "Trust and start" });
    expect(trust.query()).toBeNull();

    await screen.getByRole("button", { name: "Details", exact: true }).click();

    const panel = () => JSON.stringify(useRightPanelStore.getState().byThreadKey);
    if (hasCard) {
      await expect.element(trust).toBeInViewport();
      await expect
        .element(screen.getByRole("region", { name: "Task handed to a worker" }))
        .toHaveFocus();
      expect(panel()).not.toContain("background-tasks");
    } else {
      await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe(`agentd-task-${ID}`));
      expect(panel()).toContain("background-tasks");
    }
  },
);

const TRUST = { id: "hof-aaaaaa0001", untrusted: true, at: "2026-12-28T01:00:00.000Z" };
const SIGN_IN = { id: "hof-aaaaaa0002", untrusted: false, at: "2026-12-28T02:00:00.000Z" };
const APPROVAL = { ...SIGN_IN, id: "hof-aaaaaa0003", reason: "approval" as const };

it.each([
  ["the last loaded card, whatever its reason", [TRUST, SIGN_IN], SIGN_IN.id, null],
  ["the only loaded card", [SIGN_IN], SIGN_IN.id, null],
  ["the newest refused task's row with no card", [], null, SIGN_IN.id],
  ["the card of a task that needs an approval", [APPROVAL], APPROVAL.id, null],
] as const)("Details of two waiting tasks leads to %s", async (name, cards, card, row) => {
  const refusedTasks = name.includes("approval") ? [TRUST, APPROVAL] : [TRUST, SIGN_IN];
  state.row = null;
  state.task = null;
  state.route = route();
  const ref = { ...threadRef, threadId: ThreadId.make(`two-refusals ${name}`) };
  const entries = cards.map(({ id }) => ({
    id: `card-${id}`,
    kind: "agentd-task" as const,
    createdAt: TRUST.at,
    runId: null,
    offer: { id },
  })) as Entries;
  await using screen = await render(
    <RegistryProvider>
      <WaitingThread threadRef={ref} entries={entries} refusedTasks={refusedTasks} />
    </RegistryProvider>,
  );
  // The waiting line comes after the cards, each with a Details of its own.
  const details = screen.getByRole("button", { name: "Details", exact: true });
  await details.last().click();
  if (card !== null)
    await expect.poll(() => document.activeElement?.getAttribute("data-agentd-task")).toBe(card);
  else
    await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe(`agentd-task-${row}`));
});

it("shows a plan's task with its own cost, and the plan's total on its root only", async () => {
  state.route = null;
  state.row = row({ runsOn: "local", cloudState: null, cloudUsd: null });
  state.task = task({ runsOn: "local", costUsd: 0.12, planId: "hof-0000000001" });
  {
    await using screen = await show({ id: ID, placement: "local" });
    await expect.element(screen.getByText("US$0.12")).toBeVisible();
    await expect.element(screen.getByText(/Plan total/)).not.toBeInTheDocument();
  }

  state.row = row({ state: "done", runsOn: "local", cloudState: null, workerRunning: false });
  state.task = task({
    state: "done",
    runsOn: "local",
    costUsd: null,
    planTasks: ["hof-0000000002", "hof-0000000003"],
    planCostUsd: 0.37,
    verdict: { verdict: "needs work", check: "no check ran", delivery: null, next: null },
  });
  state.row = { ...state.row, cloudUsd: null };
  await using screen = await show({ id: ID, placement: "local" });
  await expect.element(screen.getByText("Plan total US$0.37")).toBeVisible();
  await expect.element(screen.getByText("Finished")).toBeVisible();
  await expect.element(screen.getByText(/no check ran/)).not.toBeInTheDocument();
});

it("reads a plan's total again when one of its tasks moves", async () => {
  state.route = null;
  const child = { ...row({ runsOn: "local" }), id: "hof-0000000002" as AgentdTaskRow["id"] };
  state.row = row({ runsOn: "local", cloudState: null, cloudUsd: null });
  state.siblings = [child];
  state.task = task({ runsOn: "local", costUsd: null, planTasks: [child.id], planCostUsd: 0.1 });
  state.refreshTask.mockClear();
  await using screen = await show({ id: ID, placement: "local" });
  expect(state.refreshTask).not.toHaveBeenCalled();
  state.siblings = [{ ...child, state: "done" }];
  await screen.rerender(
    <RegistryProvider>
      <ThreadTaskCard threadRef={threadRef} offer={{ id: ID, placement: "local" }} canOperate />
      <ConfirmDialogHost />
    </RegistryProvider>,
  );
  await expect.poll(() => state.refreshTask.mock.calls.length).toBe(1);
  state.siblings = [];
});

it("reads an ended task's cost again until Engine has priced its last request", async () => {
  using _timers = fakeTimers();
  state.route = null;
  state.row = row({ state: "done", runsOn: "local", cloudState: null, workerRunning: false });
  state.task = task({ state: "done", runsOn: "local" });
  state.refreshTask.mockClear();
  await using _screen = await show({ id: ID, placement: "local" });
  await vi.advanceTimersByTimeAsync(9_000);
  expect(state.refreshTask).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(state.refreshTask).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(80_000);
  expect(state.refreshTask).toHaveBeenCalledTimes(2);
});

it("reads a plan's total again after its last task ended, before its root is closed", async () => {
  using _timers = fakeTimers();
  state.route = null;
  const tasks = ["hof-0000000002", "hof-0000000003"].map((id) => ({
    ...row({ state: "done", runsOn: "local", workerRunning: false }),
    id: id as AgentdTaskRow["id"],
  }));
  const plan = { runsOn: "local", costUsd: null, planTasks: tasks.map(({ id }) => id) } as const;
  state.row = row({ runsOn: "local", cloudState: null, cloudUsd: null });
  state.task = task({ ...plan, planCostUsd: 0.36 });
  for (const [last, reads] of [
    ["claimed", 0],
    ["done", 1],
  ] as const) {
    state.siblings = [tasks[0]!, { ...tasks[1]!, state: last }];
    state.refreshTask.mockClear();
    await using _screen = await show({ id: ID, placement: "local" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state.refreshTask).toHaveBeenCalledTimes(reads);
  }
  state.siblings = [];
});
