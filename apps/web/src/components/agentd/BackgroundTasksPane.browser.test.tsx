import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import { recordServerClock } from "@t3tools/client-runtime/clock";
import {
  EMPTY_COMMAND_OUTPUT,
  applyCommandOutputFrame,
} from "@t3tools/client-runtime/state/command-output";
import {
  AgentdCommandError,
  type AgentdApproval,
  type AgentdCloudGitHubRefusal,
  type AgentdTask,
  type AgentdTaskRow,
  type AgentdWorkspaceTasks,
} from "@t3tools/contracts/agentd";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import { derivePendingBackgroundWork } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { create } from "zustand";

import { act, fakeTimers, render } from "../../../test/render";
import type * as AgentdState from "../../lib/agentdState";
import { OwnerWindowContext } from "../../lib/ownerWindow";
import { selectActiveRightPanel, useRightPanelStore } from "../../rightPanelStore";
import { type ThreadPopout, useThreadPopoutStore } from "../../threadPopoutStore";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { agentdTaskLink } from "./backgroundTasks.logic";
import { BackgroundTasksPane as Pane } from "./BackgroundTasksPane";
import { useTaskRevealStore } from "./backgroundTaskReveal";
import { useShowRefusedTask } from "./useShowRefusedTask";

function BackgroundTasksPane(props: Parameters<typeof Pane>[0]) {
  return (
    <RegistryProvider>
      <Pane {...props} />
    </RegistryProvider>
  );
}

/** The thread's refused tasks, pushed as its detail is; undefined until that loads. */
const useThreadDetail = create<{
  readonly refused: ReadonlyArray<OrchestrationV2RefusedTask> | undefined;
}>(() => ({ refused: undefined }));

/** The refused tasks behind the thread's summary, a stream of its own; a live run hides them. */
const useThreadSummary = create<{
  readonly refused: ReadonlyArray<OrchestrationV2RefusedTask>;
  readonly running: boolean;
}>(() => ({ refused: [], running: false }));

const threadSummary = ({ refused, running }: ReturnType<typeof useThreadSummary.getState>) => ({
  runtime: running ? { status: "running", activeRunId: "run-1" } : null,
  pendingBackgroundTasks: derivePendingBackgroundWork({
    latestRun: null,
    providerThreads: [],
    turnItems: [],
    hasActiveRun: running,
    refusedTasks: refused,
  }),
});

const bridge = vi.hoisted(() => ({
  useAgentdTasks: vi.fn<typeof AgentdState.useAgentdTasks>(),
  useAgentdTask: vi.fn<typeof AgentdState.useAgentdTask>(),
  useAgentdTaskOutput: vi.fn<typeof AgentdState.useAgentdTaskOutput>(),
  approvals: vi.fn<() => AgentdApproval[]>(() => []),
  sectionTaskRead: vi.fn<(id: string) => void>(),
  retryStart: vi.fn<ReturnType<typeof AgentdState.useAgentdCommands>["retryStart"]>(),
  stopTask: vi.fn<ReturnType<typeof AgentdState.useAgentdCommands>["stopTask"]>(),
  recheckTask: vi.fn<ReturnType<typeof AgentdState.useAgentdCommands>["recheckTask"]>(),
  continueTask: vi.fn<ReturnType<typeof AgentdState.useAgentdCommands>["continueTask"]>(),
  canRecheck: vi.fn<() => boolean>(),
  answerApproval: vi.fn<ReturnType<typeof AgentdState.useAgentdCommands>["answerApproval"]>(),
  canAnswer: vi.fn<() => boolean>(),
  projects: vi.fn<() => ReadonlyArray<Record<string, unknown>>>(() => []),
  review: vi.fn<() => { data: null; error: string | null }>(() => ({ data: null, error: null })),
  useAgentdCloudAccount: vi.fn<(environmentId: EnvironmentId | null) => { data: unknown }>(() => ({
    data: { setupUrl: "https://cloud-api.libraos.com" },
  })),
  workspaceTasks: vi.fn<() => AgentdWorkspaceTasks[]>(() => []),
}));

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const canStop = Atom.make(true);
  return {
    ...bridge,
    useAgentdWorkspaceTasks: () => ({ data: bridge.workspaceTasks(), refresh: () => {} }),
    agentdEnvironment: {
      retryStart: { permissionAtom: () => canStop },
      tasks: ({ environmentId }: { environmentId: EnvironmentId }) =>
        Atom.make(AsyncResult.success(bridge.useAgentdTasks(environmentId).data ?? [])),
      task: ({ input: { id } }: { input: { id: string } }) => {
        bridge.sectionTaskRead(id);
        const { data } = bridge.useAgentdTask(id);
        return Atom.make(AsyncResult.success(data));
      },
      approvals: () => Atom.make(AsyncResult.success(bridge.approvals())),
      stopTask: { permissionAtom: () => canStop },
      recheckTask: { permissionAtom: () => Atom.make(bridge.canRecheck()) },
      continueTask: { permissionAtom: () => canStop },
      answerApproval: { permissionAtom: () => Atom.make(bridge.canAnswer()) },
      cloudGitHubConnect: { permissionAtom: () => canStop, label: "github-connect" },
      cloudGitHubWait: { label: "github-wait" },
      cloudReview: (target: unknown) => target,
    },
    useAgentdApprovals: () => ({ data: bridge.approvals(), error: null }),
    useAgentdCommands: () => ({
      stopTask: bridge.stopTask,
      retryStart: bridge.retryStart,
      recheckTask: bridge.recheckTask,
      continueTask: bridge.continueTask,
      answerApproval: bridge.answerApproval,
    }),
    useAgentdStatus: () => ({ data: { defaultWorker: "claude" } }),
    useAgentdPermissionMode: () => ({ data: null, error: null }),
  };
});

vi.mock("../../state/entities", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/entities")>()),
  useProjects: () => bridge.projects(),
  readThreadShell: () => threadSummary(useThreadSummary.getState()),
  useQuietThreadShell: (ref: unknown) => {
    const summary = useThreadSummary();
    return ref === null ? null : threadSummary(summary);
  },
  useQuietThreadProjection: () => {
    const agentdRefusedTasks = useThreadDetail((detail) => detail.refused);
    return agentdRefusedTasks === undefined
      ? null
      : {
          projection: {
            thread: { agentdRefusedTasks },
            providerSessions: [],
            providerThreads: [],
            runs: [],
            turnItems: [],
          },
        };
  },
}));

vi.mock("../../state/query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/query")>()),
  useEnvironmentQuery: () => bridge.review(),
}));

const threadRef = {
  environmentId: EnvironmentId.make("background-tasks-environment"),
  threadId: ThreadId.make("background-tasks-thread"),
};

const running: AgentdTaskRow = {
  id: "hof-123abc",
  title: "Build the widget",
  state: "claimed",
  workerState: null,
  workerRunning: true,
  workerTool: "codex",
  runsOn: "local",
  project: null,
  issue: null,
  started: null,
  branch: null,
  updated: "2026-11-18T09:00:00Z",
};

const finished: AgentdTaskRow = {
  ...running,
  id: "hof-456def",
  title: "Check the widget",
  state: "done",
  workerRunning: false,
  workerTool: "claude",
  runsOn: "cloud",
  cloudState: "completed",
  cloudUsd: 0.42,
  updated: "2026-11-18T09:01:30Z",
};

function taskDetails(row: AgentdTaskRow, extras: Partial<AgentdTask>): AgentdTask {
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
    project: null,
    hasLog: true,
    started: "2026-11-18T09:00:00Z",
    created: "2026-11-18T09:00:00Z",
    updated: row.updated,
    ...extras,
  };
}

function answer<Value>(data: Value) {
  return {
    data,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: true,
    refresh: () => {},
  };
}

function setup() {
  vi.resetAllMocks();
  useThreadDetail.setState({ refused: undefined });
  useThreadSummary.setState({ refused: [], running: false });
  bridge.useAgentdTasks.mockReturnValue(answer([running, finished]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === finished.id
        ? taskDetails(finished, {
            branch: "agentd/hof-456def",
            cloud: {
              state: "completed",
              modelAccess: "byok",
              workerUsd: 0.42,
              inferenceUsd: 0,
              totalUsd: 0.42,
            },
            verdict: {
              verdict: "verified",
              check: "passed: pnpm test",
              next: "Review the changes.",
              delivery: null,
            },
          })
        : taskDetails(running, { runsOn: "team" }),
    ),
  );
  bridge.stopTask.mockResolvedValue(AsyncResult.success({}));
  const output = applyCommandOutputFrame(EMPTY_COMMAND_OUTPUT, {
    kind: "replace",
    text: `${"Compiling the widget\n".repeat(80)}First output line\n`,
    truncated: false,
    running: true,
  });
  bridge.useAgentdTaskOutput.mockReturnValue(answer(output));
  return output;
}

it("follows a running task's output and only stops the task after confirmation", async () => {
  const output = setup();
  const pane = () => (
    <>
      <BackgroundTasksPane threadRef={threadRef} />
      <ConfirmDialogHost />
    </>
  );
  await using screen = await render(pane());
  await expect.element(screen.getByRole("heading", { name: "Running 1" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Finished 1" })).toBeVisible();
  const runningRow = screen.getByRole("button", { name: /Build the widget/ });
  const finishedRow = screen.getByRole("button", { name: /Check the widget/ });
  await expect.element(runningRow.filter({ hasText: "Team node" })).toBeVisible();
  await expect
    .element(finishedRow.filter({ hasText: /Cloud Worker.*Completed.*Your API key.*1m 30s/ }))
    .toBeVisible();
  const finishedItem = screen.getByRole("listitem").filter({ hasText: "Check the widget" });
  await expect
    .element(finishedItem.getByRole("definition").filter({ hasText: /^Billed by your provider$/ }))
    .toBeVisible();
  await expect
    .element(
      finishedItem.filter({
        hasText:
          /Worker cost\$0\.42.*Inference.*Total \(LibraOS\)\$0\.42.*Branch.*agentd\/hof-456def/,
      }),
    )
    .toBeVisible();
  await userEvent.click(finishedRow);
  await expect.element(screen.getByText("passed: pnpm test")).toBeVisible();
  // A passed check needs no line, and Engine's next is for the agent, never the card.
  expect(screen.getByText("Review the changes.").query()).toBeNull();
  expect(screen.getByText("Not verified: no check ran").query()).toBeNull();

  await userEvent.click(runningRow);
  const region = screen.getByRole("region", { name: "Task output" });
  await expect.element(region.filter({ hasText: "First output line" })).toBeVisible();
  const scroller = region.element();
  expect(scroller.scrollTop).toBeGreaterThan(0);
  bridge.useAgentdTaskOutput.mockReturnValue(
    answer(
      applyCommandOutputFrame(output, {
        kind: "append",
        text: "New output line\n",
        truncated: false,
        running: true,
      }),
    ),
  );
  await screen.rerender(pane());
  await expect.element(region.filter({ hasText: "New output line" })).toBeVisible();
  expect(scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight).toBeLessThanOrEqual(1);

  const stopButton = screen.getByRole("button", { name: "Stop", exact: true });
  const dialog = page.getByRole("alertdialog", { name: "Stop this background task?" });
  await userEvent.click(stopButton);
  await expect.element(dialog).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(bridge.stopTask).not.toHaveBeenCalled();
  await expect.element(stopButton).toBeEnabled();
  await userEvent.click(stopButton);
  await userEvent.click(dialog.getByRole("button", { name: "Confirm" }));
  await expect.element(screen.getByRole("button", { name: "Stop requested" })).toBeDisabled();
  expect(bridge.stopTask).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: { id: "hof-123abc", reason: "Stopped from LibraOS Next" },
  });
});

function setupQueuedTasks() {
  setup();
  const queued: AgentdTaskRow = {
    ...running,
    id: "hof-123def",
    title: "Plan the widget",
    state: "offered",
    workerRunning: false,
    workerTool: null,
  };
  const assigned: AgentdTaskRow = { ...queued, id: "hof-123fed", title: "Write the docs" };
  bridge.useAgentdTasks.mockReturnValue(answer([running, queued, assigned]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === running.id
        ? taskDetails(running, { started: "2026-11-22T08:59:55Z", budget: "30m" })
        : id === assigned.id
          ? taskDetails(assigned, { workerTool: "codex", created: "2026-11-22T08:40:00Z" })
          : taskDetails(queued, { budget: "30m", startFolder: "/work/widget" }),
    ),
  );
  return queued;
}

it("shows queue age without spending time budget and keeps the running timer live", async () => {
  setupQueuedTasks();
  using _timers = fakeTimers({ now: new Date("2026-11-22T09:00:00Z") });
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  const runningRow = screen.getByRole("button", { name: /Build the widget/ });
  const queuedRow = screen.getByRole("button", { name: /Plan the widget/ });
  const assignedRow = screen.getByRole("button", { name: /Write the docs/ });
  await expect.element(screen.getByRole("heading", { name: "Running 1" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Queued 2" })).toBeVisible();
  await expect
    .element(queuedRow.getByText("Won't start on its own: no agent chosen", { exact: true }))
    .toBeVisible();
  await expect.element(queuedRow.getByText("Waiting a long time", { exact: true })).toBeVisible();
  await expect
    .element(assignedRow.getByText("Waiting for a Codex worker", { exact: true }))
    .toBeVisible();
  await expect
    .element(assignedRow.getByText("Queued for 20 minutes", { exact: true }))
    .toBeVisible();
  await expect
    .element(queuedRow.getByRole("progressbar", { name: "Budget used" }))
    .toHaveAttribute("aria-valuenow", "0");
  await expect
    .element(runningRow.getByRole("progressbar", { name: "Budget used" }))
    .toHaveAttribute("aria-valuenow", "0");
  await expect.element(runningRow.getByText("5s", { exact: true })).toBeVisible();
  const queuedText = queuedRow.element().textContent;
  await act(() => vi.advanceTimersByTime(2_000));
  await expect.element(runningRow.getByText("7s", { exact: true })).toBeVisible();
  expect(queuedRow.element().textContent).toBe(queuedText);
  expect(queuedText).toContain("Queued for 4 days");
});

it("shows stopped and waiting tasks without charging their queue time", async () => {
  setup();
  const stopped = { ...finished, state: "cancelled", runsOn: "local" as const, cloudState: null };
  const held = { ...running, state: "held", workerRunning: false };
  bridge.useAgentdTasks.mockReturnValue(answer([stopped, held]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(taskDetails(id === stopped.id ? stopped : held, { started: null, budget: "30m" })),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  const stoppedRow = screen.getByRole("button", { name: /Check the widget/ });
  await expect.element(stoppedRow.getByText("Stopped", { exact: true })).toBeVisible();
  await expect.element(stoppedRow.getByText("Duration unavailable")).not.toBeInTheDocument();
  await expect.element(stoppedRow.getByRole("progressbar")).not.toBeInTheDocument();
  const heldRow = screen.getByRole("button", { name: /Build the widget/ });
  await expect.element(heldRow.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "0");
});

it("refreshes queued details even if the list row stays the same", async () => {
  const queued = setupQueuedTasks();
  const refresh = vi.fn<() => void>();
  bridge.useAgentdTask.mockImplementation((id) =>
    id === queued.id
      ? { ...answer(taskDetails(queued, { startFolder: "/work/widget" })), refresh }
      : answer(null),
  );
  using _timers = fakeTimers({ now: new Date("2026-11-22T09:00:59Z") });
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByRole("heading", { name: "Queued 2" })).toBeVisible();
  expect(refresh).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTime(1_000));
  expect(refresh).toHaveBeenCalledOnce();
});

it("shares one section subscription across panes in the same environment", async () => {
  setupQueuedTasks();
  const otherThread = { ...threadRef, threadId: ThreadId.make("other-background-thread") };
  const panes = () => (
    <RegistryProvider>
      <Pane threadRef={threadRef} />
      <Pane threadRef={otherThread} />
    </RegistryProvider>
  );
  await using screen = await render(panes());
  await expect.element(screen.getByRole("heading", { name: "Queued 2" }).last()).toBeVisible();
  expect(bridge.sectionTaskRead).toHaveBeenCalledTimes(3);
  bridge.sectionTaskRead.mockClear();
  await screen.rerender(panes());
  expect(bridge.sectionTaskRead).not.toHaveBeenCalled();
});

it("uses the environment clock for queue age", async () => {
  setupQueuedTasks();
  const now = Date.parse("2026-11-22T09:00:00Z");
  using _timers = fakeTimers({ now });
  recordServerClock(threadRef.environmentId, {
    serverTimeMs: now + 60 * 60_000,
    requestedAtMs: now,
    receivedAtMs: now,
  });
  try {
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect.element(screen.getByText("Queued for 1 hour", { exact: true })).toBeVisible();
  } finally {
    recordServerClock(threadRef.environmentId, {
      serverTimeMs: undefined,
      requestedAtMs: now,
      receivedAtMs: now,
    });
  }
});

it("offers Start with only for the unassigned task and keeps Stop available", async () => {
  const queued = setupQueuedTasks();
  bridge.retryStart.mockResolvedValue(
    AsyncResult.success({ id: queued.id, started: true, note: null }),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  const queuedItem = screen.getByRole("listitem").filter({ hasText: queued.title });
  await expect.element(queuedItem.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  const start = screen.getByRole("button", { name: "Start with…" });
  await expect.element(start).toBeVisible();
  expect(start.all()).toHaveLength(1);
  await userEvent.click(start);
  await userEvent.click(page.getByRole("menuitem", { name: "Codex", exact: true }));
  await expect.element(start).toBeEnabled();
  expect(bridge.retryStart).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: { id: queued.id, action: "queued", worker: "codex" },
  });
});

it("moves blocked and budget-stopped offers into Waiting without a running clock", async () => {
  const queued = setupQueuedTasks();
  const blocked = { ...queued, id: "hof-132abc", title: "Blocked offer", workerRunning: true };
  const onHold = { ...queued, id: "hof-142abc", title: "Held offer", state: "held" };
  bridge.useAgentdTasks.mockReturnValue(answer([queued, blocked, onHold]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === onHold.id
        ? taskDetails(onHold, {})
        : id === blocked.id
          ? taskDetails(blocked, { workerState: "blocked" })
          : taskDetails(queued, { budgetState: "budget_exceeded", startFolder: "/work/widget" }),
    ),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByRole("heading", { name: "Running 0" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Waiting 3" })).toBeVisible();
  expect(screen.getByRole("heading", { name: /Queued/ }).all()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Start with…" }).all()).toHaveLength(0);
  await expect
    .element(screen.getByRole("button", { name: /Blocked offer Waiting for a person/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: /Held offer On hold/ })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /Plan the widget Waiting for a person/ }))
    .toBeVisible();
  expect(screen.getByText(/^[0-9]+[hms]/).all()).toHaveLength(0);
});

it("shows Core's park reason in Waiting and explicitly force-starts the task", async () => {
  const parked = setupQueuedTasks();
  const reason = "4 worker rounds, the limit";
  bridge.useAgentdTasks.mockReturnValue(answer([parked]));
  bridge.useAgentdTask.mockReturnValue(
    answer(
      taskDetails(parked, { parked: reason, workerTool: "codex", startFolder: "/work/widget" }),
    ),
  );
  bridge.retryStart.mockResolvedValue(
    AsyncResult.success({ id: parked.id, started: true, note: null }),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByRole("heading", { name: "Waiting 1" })).toBeVisible();
  await expect.element(screen.getByText("Waiting for a person", { exact: true })).toBeVisible();
  await expect.element(screen.getByText(reason, { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "Start anyway" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Codex", exact: true }));
  expect(bridge.retryStart).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: { id: parked.id, action: "parked", worker: "codex" },
  });
});

it.each([
  ["budget: worker spent its budget", "unpark", "Release this task in a LibraOS Engine terminal."],
  [
    "repository command: setup requires approval",
    "approval",
    "Check the LibraOS Engine Inbox for a command approval.",
  ],
] as const)("shows the required next step for %s", async (reason, parkAction, nextStep) => {
  const parked = setupQueuedTasks();
  bridge.useAgentdTasks.mockReturnValue(answer([parked]));
  bridge.useAgentdTask.mockReturnValue(
    answer(taskDetails(parked, { parked: reason, parkAction, startFolder: "/work/widget" })),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByRole("heading", { name: "Waiting 1" })).toBeVisible();
  await expect.element(screen.getByText(reason, { exact: true })).toBeVisible();
  expect(screen.getByRole("button", { name: "Start anyway" }).all()).toHaveLength(0);
  await expect.element(screen.getByText(nextStep, { exact: true })).toBeVisible();
  if (parkAction === "unpark") {
    await expect
      .element(screen.getByText(`libraos-engine handoff unpark ${parked.id}`, { exact: true }))
      .toBeVisible();
  }
});

const pendingApproval = (id: string, handoff: string, text: string): AgentdApproval => ({
  id,
  text,
  handoff,
  requester: null,
  action: null,
  project: null,
  ref: null,
  requiredRole: null,
  created: null,
});

async function openWaitingTask() {
  bridge.useAgentdTasks.mockReturnValue(answer([running]));
  bridge.useAgentdTask.mockReturnValue(answer(taskDetails(running, {})));
  bridge.approvals.mockReturnValue([
    pendingApproval("apr-0a1b2c3d4e", running.id, "Edit files in the shared checkout?"),
    pendingApproval("apr-9f8e7d6c5b", "hof-999fff", "Merge another task?"),
  ]);
  const screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByRole("heading", { name: "Waiting 1" })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Running 0" })).toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: /Build the widget Waiting for a person/ }),
  );
  await expect.element(screen.getByText("Edit files in the shared checkout?")).toBeVisible();
  expect(screen.getByText("Merge another task?").all()).toHaveLength(0);
  return screen;
}

it("answers a task's own approval with Approve or Reject and a note", async () => {
  setup();
  bridge.canAnswer.mockReturnValue(true);
  bridge.answerApproval.mockResolvedValue(AsyncResult.success({}));
  await using screen = await openWaitingTask();
  expect(screen.getByText(/libraos-engine approval answer/).all()).toHaveLength(0);
  await userEvent.fill(screen.getByRole("textbox", { name: "Note for this answer" }), " 60m more ");
  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  await userEvent.click(screen.getByRole("button", { name: "Reject" }));
  expect(bridge.answerApproval.mock.calls.map(([target]) => target)).toEqual([
    {
      environmentId: threadRef.environmentId,
      input: { id: "apr-0a1b2c3d4e", approve: true, note: "60m more" },
    },
    {
      environmentId: threadRef.environmentId,
      input: { id: "apr-0a1b2c3d4e", approve: false, note: "60m more" },
    },
  ]);
});

it("shows LibraOS Engine's refusal of an answer next to the buttons", async () => {
  setup();
  bridge.canAnswer.mockReturnValue(true);
  bridge.answerApproval.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(
        new AgentdCommandError({
          message: "this is your own task, so on a team someone else answers it",
          notSetUp: false,
        }),
      ),
    ),
  );
  await using screen = await openWaitingTask();
  await userEvent.click(screen.getByRole("button", { name: "Approve" }));
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "LibraOS Engine did not take the answer: this is your own task, so on a team someone else answers it",
    );
  expect(bridge.answerApproval).toHaveBeenCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: "apr-0a1b2c3d4e", approve: true },
  });
});

it("keeps the terminal commands for a client that may not answer approvals", async () => {
  setup();
  bridge.canAnswer.mockReturnValue(false);
  await using screen = await openWaitingTask();
  await expect
    .element(
      screen.getByText("libraos-engine approval answer apr-0a1b2c3d4e --approve", { exact: true }),
    )
    .toBeVisible();
  await expect
    .element(
      screen.getByText("libraos-engine approval answer apr-0a1b2c3d4e --reject", { exact: true }),
    )
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Approve" }).all()).toHaveLength(0);
});

it("opens, scrolls to and focuses the task a link names, once per navigation", async () => {
  setup();
  const held: AgentdTaskRow = { ...running, id: "hof-789aaa", title: "Ship the widget" };
  bridge.useAgentdTasks.mockReturnValue(answer([running, held, finished]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === finished.id
        ? taskDetails(finished, {
            verdict: {
              verdict: "verified",
              check: "passed: pnpm test",
              next: "Review the changes.",
              delivery: null,
            },
          })
        : taskDetails(id === held.id ? held : running, {}),
    ),
  );
  bridge.approvals.mockReturnValue([
    {
      id: "apr-held",
      text: "Edit files in the shared checkout?",
      handoff: held.id,
      requester: null,
      action: null,
      project: null,
      ref: null,
      requiredRole: null,
      created: null,
    },
  ]);
  const container = document.createElement("div");
  container.style.height = "160px";
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />, {
    container,
    router: `/#agentd-task-${finished.id}`,
  });
  const runningRow = screen.getByRole("button", { name: /Build the widget/ });
  const heldRow = screen.getByRole("button", { name: /Ship the widget Waiting for a person/ });
  const finishedRow = screen.getByRole("button", { name: /Check the widget/ });
  await expect.element(finishedRow).toHaveAttribute("aria-expanded", "true");
  await expect.element(finishedRow).toHaveFocus();
  await expect.element(screen.getByText("passed: pnpm test")).toBeVisible();
  expect(container.querySelector(`#agentd-task-${finished.id}`)).toBe(
    finishedRow.element().closest("li"),
  );
  expect(container.firstElementChild?.scrollTop).toBeGreaterThan(0);
  await expect.element(runningRow).toHaveAttribute("aria-expanded", "false");
  await expect.element(heldRow).toHaveAttribute("aria-expanded", "false");

  const router = screen.router!;
  const openHeld = () =>
    act(() => router.navigate({ to: "/", ...agentdTaskLink(held.id), replace: true }));
  await openHeld();
  await expect.element(heldRow).toHaveAttribute("aria-expanded", "true");
  await expect.element(heldRow).toHaveFocus();
  await expect.element(screen.getByText("Edit files in the shared checkout?")).toBeVisible();

  await userEvent.click(heldRow);
  await expect.element(heldRow).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(runningRow);
  await screen.rerender(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(heldRow).toHaveAttribute("aria-expanded", "false");
  await expect.element(runningRow).toHaveFocus();

  await openHeld();
  await expect.element(heldRow).toHaveAttribute("aria-expanded", "true");
  await expect.element(heldRow).toHaveFocus();
});

/** The waiting line's Details over a thread with no loaded card, beside the panel it opens and closes. */
function DetailsAndPane() {
  const open = useRightPanelStore(
    (state) => selectActiveRightPanel(state.byThreadKey, threadRef) === "background-tasks",
  );
  const show = useShowRefusedTask({
    threadRef,
    refusedTasks: useThreadDetail((detail) => detail.refused),
    listRef: { current: null },
    releaseFollow: () => {},
  });
  return (
    <>
      <button type="button" onClick={() => show()}>
        Show refused
      </button>
      {open ? <BackgroundTasksPane threadRef={threadRef} /> : null}
    </>
  );
}

const REFUSED: OrchestrationV2RefusedTask = {
  id: "hof-789bbb",
  untrusted: false,
  at: "2026-12-28T01:00:00.000Z",
};

const revealRequests = () => Object.keys(useTaskRevealStore.getState().byThread);
const openPanel = () =>
  act(() => useRightPanelStore.getState().open(threadRef, "background-tasks"));
const closePanel = () => act(() => useRightPanelStore.getState().close(threadRef));

function setupRefused() {
  setup();
  useThreadSummary.setState({ refused: [REFUSED] });
  useRightPanelStore.getState().open(threadRef, "background-tasks");
  const refused = { ...running, id: REFUSED.id, title: "Refused widget" };
  bridge.useAgentdTasks.mockReturnValue(answer([running, refused]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(taskDetails(id === refused.id ? refused : running, {})),
  );
}

it("leads Details to the refused task's row once its id arrives, and only once", async () => {
  setupRefused();
  await using screen = await render(<DetailsAndPane />);
  const row = screen.getByRole("button", { name: /Refused widget/ });
  await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
  await expect.element(row).toHaveAttribute("aria-expanded", "false");

  await act(() => useThreadDetail.setState({ refused: [REFUSED] }));
  await expect.element(row).toHaveAttribute("aria-expanded", "true");
  await expect.element(row).toHaveFocus();
  expect(revealRequests()).toEqual([]);

  // A task refused later doesn't take the panel from the one that was shown.
  await userEvent.click(row);
  await act(() =>
    useThreadDetail.setState({
      refused: [REFUSED, { id: running.id, untrusted: true, at: "2026-12-28T02:00:00.000Z" }],
    }),
  );
  await expect.element(row).toHaveAttribute("aria-expanded", "false");
  await expect
    .element(screen.getByRole("button", { name: /Build the widget/ }))
    .toHaveAttribute("aria-expanded", "false");
});

it.each([true, false])(
  "keeps an old Details from opening its row when the panel is opened by hand (row shown: %s)",
  async (shown) => {
    setupRefused();
    if (shown) useThreadDetail.setState({ refused: [REFUSED] });
    await using screen = await render(<DetailsAndPane />);
    const row = screen.getByRole("button", { name: /Refused widget/ });
    await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
    if (shown) await expect.element(row).toHaveAttribute("aria-expanded", "true");
    else expect(revealRequests()).toHaveLength(1);

    await closePanel();
    expect(revealRequests()).toEqual([]);
    await act(() => useThreadDetail.setState({ refused: [REFUSED] }));
    await openPanel();
    await expect.element(row).toHaveAttribute("aria-expanded", "false");
  },
);

it.each(["worker", "budget", "approval"] as const)(
  "leads Details to the row of a task that waits for the person (%s), not to another wait's",
  async (reason) => {
    setupRefused();
    const waits = { ...REFUSED, reason };
    useThreadSummary.setState({ refused: [waits] });
    await using screen = await render(<DetailsAndPane />);
    const row = screen.getByRole("button", { name: /Refused widget/ });
    await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
    // Same time, another kind of wait: not the one Details was pressed for.
    await act(() => useThreadDetail.setState({ refused: [{ ...REFUSED, id: running.id }] }));
    expect(revealRequests()).toHaveLength(1);
    await act(() => useThreadDetail.setState({ refused: [waits] }));
    await expect.element(row).toHaveAttribute("aria-expanded", "true");
    expect(revealRequests()).toEqual([]);
  },
);

it.each([false, true])(
  "leads the first Details to a refusal the summary announced before the detail (a run starts: %s)",
  async (running) => {
    setupRefused();
    useThreadDetail.setState({ refused: [] });
    await using screen = await render(<DetailsAndPane />);
    const row = screen.getByRole("button", { name: /Refused widget/ });
    await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
    await act(() => useThreadSummary.setState({ running }));
    await expect.element(row).toHaveAttribute("aria-expanded", "false");
    expect(revealRequests()).toHaveLength(1);

    await act(() => useThreadDetail.setState({ refused: [REFUSED] }));
    await expect.element(row).toHaveAttribute("aria-expanded", "true");
    await expect.element(row).toHaveFocus();
    expect(revealRequests()).toEqual([]);
  },
);

it("leads Details to the real task once newer ones push it off Engine's list", async () => {
  setupRefused();
  bridge.useAgentdTasks.mockReturnValue(answer([running]));
  const held = { ...running, id: REFUSED.id, title: "Held widget", workerRunning: false };
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === held.id
        ? taskDetails(held, { budgetState: "stopped", a2aState: "working" })
        : taskDetails(running, {}),
    ),
  );
  const waits = { ...REFUSED, reason: "budget" as const };
  useThreadSummary.setState({ refused: [waits] });
  useThreadDetail.setState({ refused: [waits] });
  await using screen = await render(<DetailsAndPane />);
  await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
  const row = screen.getByRole("button", { name: /Held widget/ });
  await expect.element(row).toHaveAttribute("aria-expanded", "true");
  await expect.element(row).toHaveFocus();
  await expect.element(screen.getByRole("heading", { name: "Waiting 1" })).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "Running 1", exact: true }))
    .toBeVisible();
  expect(screen.getByText("This session").query()).toBeNull();
});

const LATER = { id: running.id, untrusted: false, at: "2026-12-28T02:00:00.000Z" };

it.each([
  ["the summary first", [useThreadSummary, useThreadDetail]],
  ["the detail first", [useThreadDetail, useThreadSummary]],
] as const)(
  "opens nothing for a later refusal once the one Details was pressed for is over (%s)",
  async (_, streams) => {
    setupRefused();
    await using screen = await render(<DetailsAndPane />);
    await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
    await act(() => useThreadDetail.setState({ refused: [] }));
    expect(revealRequests()).toHaveLength(1);

    for (const stream of streams) await act(() => stream.setState({ refused: [LATER] }));
    expect(revealRequests()).toEqual([]);
    for (const name of [/Refused widget/, /Build the widget/])
      await expect
        .element(screen.getByRole("button", { name }))
        .toHaveAttribute("aria-expanded", "false");
  },
);

it("drops a waiting Details once the summary no longer announces its refusal", async () => {
  setupRefused();
  useThreadDetail.setState({ refused: [] });
  await using screen = await render(<DetailsAndPane />);
  await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
  expect(revealRequests()).toHaveLength(1);

  await act(() => useThreadSummary.setState({ refused: [{ ...LATER, untrusted: true }] }));
  expect(revealRequests()).toEqual([]);
  await act(() => useThreadDetail.setState({ refused: [REFUSED] }));
  await expect
    .element(screen.getByRole("button", { name: /Refused widget/ }))
    .toHaveAttribute("aria-expanded", "false");
});

it("drops a waiting Details when the person leaves the thread", async () => {
  setupRefused();
  await using screen = await render(<DetailsAndPane />);
  await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
  expect(revealRequests()).toHaveLength(1);
  await act(() => screen.router!.navigate({ to: "/" }));
  expect(revealRequests()).toEqual([]);
});

it("leads Details to the row in a thread's own window, leaving the main window's location", async () => {
  setupRefused();
  useThreadDetail.setState({ refused: [REFUSED] });
  const frame = document.createElement("iframe");
  frame.name = "thread-popout";
  document.body.append(frame);
  const view = frame.contentWindow!;
  const popout = {
    key: `${threadRef.environmentId}:${threadRef.threadId}`,
    name: frame.name,
    threadRef,
    window: view,
  } as ThreadPopout;
  useThreadPopoutStore.setState({ popouts: [popout] });
  try {
    await using screen = await render(
      <OwnerWindowContext value={view}>
        <DetailsAndPane />
      </OwnerWindowContext>,
    );
    const row = screen.getByRole("button", { name: /Refused widget/ });
    for (let press = 0; press < 2; press += 1) {
      await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
      await expect.element(row).toHaveAttribute("aria-expanded", "true");
      await expect.element(row).toHaveFocus();
      expect(screen.router?.state.location.href).toBe("/");
      expect(revealRequests()).toEqual([]);
      await userEvent.click(row);
      await expect.element(row).toHaveAttribute("aria-expanded", "false");
    }

    await act(() => useThreadDetail.setState({ refused: undefined }));
    await userEvent.click(screen.getByRole("button", { name: "Show refused" }));
    expect(revealRequests()).toHaveLength(1);
    await act(() => useThreadPopoutStore.setState({ popouts: [] }));
    expect(revealRequests()).toEqual([]);
  } finally {
    useThreadPopoutStore.setState({ popouts: [] });
    frame.remove();
  }
});

it.each([true, false])(
  "shows a stuck task's check and report, with Re-run check when allowed: %s",
  async (allowed) => {
    setup();
    bridge.canRecheck.mockReturnValue(allowed);
    bridge.recheckTask.mockResolvedValue(AsyncResult.success({}));
    const gone = { ...running, workerState: "gone", workerRunning: false };
    bridge.useAgentdTasks.mockReturnValue(answer([gone]));
    bridge.useAgentdTask.mockReturnValue(
      answer(
        taskDetails(gone, {
          check: "vp test",
          report: "Tests fail on main too",
          verdict: { verdict: "act", check: "failed: exit 1", delivery: null, next: null },
        }),
      ),
    );
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect.element(screen.getByRole("heading", { name: "Waiting 1" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: /Build the widget Worker exited/ }));
    await expect.element(screen.getByText("failed: exit 1", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("Tests fail on main too", { exact: true })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    const recheck = screen.getByRole("button", { name: "Re-run check" });
    if (!allowed) {
      expect(recheck.all()).toHaveLength(0);
      return;
    }
    await userEvent.click(recheck);
    expect(bridge.recheckTask).toHaveBeenCalledExactlyOnceWith({
      environmentId: threadRef.environmentId,
      input: { id: gone.id },
    });
  },
);

it("shows the wait since requeue instead of the original offer", async () => {
  const requeued = setupQueuedTasks();
  bridge.useAgentdTasks.mockReturnValue(answer([requeued]));
  bridge.useAgentdTask.mockReturnValue(
    answer(
      taskDetails(requeued, {
        workerTool: "codex",
        created: "2026-11-18T09:00:00Z",
        queuedSince: "2026-11-22T08:59:00Z",
      }),
    ),
  );
  using _timers = fakeTimers({ now: new Date("2026-11-22T09:00:00Z") });
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByText("Queued for 1 minute", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Waiting a long time")).not.toBeInTheDocument();
});

it("explains targeted and remote offers without offering a local start", async () => {
  const queued = setupQueuedTasks();
  const addressed = { ...queued, id: "hof-123123", title: "Addressed offer" };
  const remote = { ...queued, id: "hof-323123", title: "Remote offer" };
  const blocked = { ...queued, id: "hof-423123", title: "Blocked offer" };
  const queueBlock = "spec before code: missing spec";
  bridge.useAgentdTasks.mockReturnValue(answer([addressed, remote, blocked]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === addressed.id
        ? taskDetails(addressed, {
            queuePickup: "recipient",
            queueBlock: "project concurrency limit: libraos/next",
            startFolder: "/work/widget",
          })
        : id === remote.id
          ? taskDetails(remote, { queuePickup: "remote", startFolder: "/work/widget" })
          : taskDetails(blocked, { queueBlock, startFolder: "/work/widget" }),
    ),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect
    .element(screen.getByText("Waiting for the recipient to pick up this task"))
    .toBeVisible();
  await expect.element(screen.getByText("Waiting for a remote worker")).toBeVisible();
  await expect.element(screen.getByText("Needs a specification: missing spec")).toBeVisible();
  expect(screen.getByRole("button", { name: "Start with…" }).all()).toHaveLength(0);
});

it("shows the selected checkout and retries Claude only after folder consent", async () => {
  const queued = setupQueuedTasks();
  bridge.retryStart
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new AgentdCommandError({
            message: "Untrusted",
            notSetUp: false,
            untrustedFolder: "/work/main-widget",
          }),
        ),
      ),
    )
    .mockResolvedValueOnce(AsyncResult.success({ id: queued.id, started: true, note: null }));
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await userEvent.click(screen.getByRole("button", { name: "Start with…" }));
  await expect.element(page.getByText("Working directory: /work/widget")).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "Claude Code" }));
  await expect
    .element(page.getByRole("alertdialog", { name: "Let Claude Code work in /work/main-widget?" }))
    .toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Trust folder" }));
  await expect.element(screen.getByRole("button", { name: "Start with…" })).toBeEnabled();
  expect(bridge.retryStart.mock.calls.map(([call]) => call.input)).toEqual([
    { id: queued.id, action: "queued", worker: "claude" },
    { id: queued.id, action: "queued", worker: "claude", trustedFolder: "/work/main-widget" },
  ]);
});

it("says why Engine refused a start and offers the card's action beside Start with and Stop", async () => {
  // As Engine lists a refused start; only its details name the reason.
  const refused: AgentdTaskRow = {
    ...setupQueuedTasks(),
    workerState: "blocked",
    a2aState: "input-required",
  };
  bridge.useAgentdTasks.mockReturnValue(answer([refused]));
  bridge.retryStart
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new AgentdCommandError({
            message: "Untrusted",
            notSetUp: false,
            untrustedFolder: "/work/new-repo",
          }),
        ),
      ),
    )
    .mockResolvedValue(AsyncResult.success({ id: refused.id, started: true, note: null }));
  for (const [code, words, button] of [
    ["folder_not_trusted", "Claude Code needs your permission", "Trust and start"],
    ["provider_not_bound", "model provider this task uses isn’t set up", "Retry"],
    ["parent_closed", "ended with nothing to build on", null],
  ] as const) {
    bridge.useAgentdTask.mockImplementation(() =>
      answer(
        taskDetails(refused, {
          workerTool: "claude",
          startFolder: "/work/new-repo",
          startProblem: "Claude Code does not trust /work/new-repo",
          startProblemCode: code,
        }),
      ),
    );
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect.element(screen.getByRole("heading", { name: "Waiting 1" })).toBeVisible();
    await expect.element(screen.getByText(words, { exact: false })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    for (const name of ["Trust and start", "Retry"])
      expect(screen.getByRole("button", { name }).query() !== null, `${code}: ${name}`).toBe(
        name === button,
      );
    if (button === null) continue;
    await expect.element(screen.getByRole("button", { name: "Start with…" })).toBeVisible();
    if (button === "Retry")
      await expect
        .element(screen.getByRole("link", { name: "Settings → Workers" }))
        .toHaveAttribute(
          "href",
          `/settings/workers?machine=${threadRef.environmentId}&taskMachine=true#worker-providers`,
        );
    await userEvent.click(screen.getByRole("button", { name: button }));
    if (button === "Trust and start") {
      await expect
        .element(page.getByRole("alertdialog", { name: "Let Claude Code work in /work/new-repo?" }))
        .toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Trust folder" }));
    }
    await expect.element(screen.getByRole("button", { name: button })).toBeEnabled();
  }
  const start = { id: refused.id, action: "queued", worker: "claude" };
  expect(bridge.retryStart.mock.calls.map(([call]) => call.input)).toEqual([
    { ...start, confirmTrust: true },
    { ...start, trustedFolder: "/work/new-repo", confirmTrust: true },
    start,
  ]);
});

it("gives an older failed start the card's words and Retry, and no other task a start action", async () => {
  const gone: AgentdTaskRow = { ...setupQueuedTasks(), workerState: "gone", workerTool: "codex" };
  const note = "dispatch failed: Codex executable not found";
  const retry = async (row: AgentdTaskRow, extras: Partial<AgentdTask>) => {
    bridge.useAgentdTasks.mockReturnValue(answer([row]));
    bridge.useAgentdTask.mockReturnValue(answer(taskDetails(row, extras)));
    const screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect.element(screen.getByRole("button", { name: /Plan the widget/ })).toBeVisible();
    return { screen, button: screen.getByRole("button", { name: "Retry" }) };
  };
  bridge.retryStart.mockResolvedValue(
    AsyncResult.success({ id: gone.id, started: true, note: null }),
  );
  {
    const { screen, button } = await retry(gone, { note, startProblem: note });
    await using _screen = screen;
    await expect
      .element(screen.getByText("The worker couldn’t start. Details has the reason."))
      .toBeVisible();
    await userEvent.click(button);
    expect(bridge.retryStart).toHaveBeenCalledExactlyOnceWith({
      environmentId: threadRef.environmentId,
      input: { id: gone.id, action: "queued", worker: "codex" },
    });
  }
  const others: ReadonlyArray<readonly [string, AgentdTaskRow, Partial<AgentdTask>]> = [
    ["stopped by a person", { ...gone, workerState: "stopped" }, { note }],
    ["stopped after work", gone, { note, workedOn: true }],
    ["stopped at its budget", gone, { note, budgetState: "stopped" }],
    ["finished", { ...gone, state: "cancelled" }, { note }],
    ["starting", { ...gone, workerState: null }, {}],
  ];
  for (const [name, row, extras] of others) {
    const { screen, button } = await retry(row, extras);
    await using _screen = screen;
    expect(button.query(), name).toBeNull();
  }
});

it("offers the same folder conflict choices for a queued start", async () => {
  const queued = setupQueuedTasks();
  const blocking = { id: "hof-889abc", state: "offered", goal: "Another task", running: false };
  bridge.retryStart
    .mockResolvedValueOnce(
      AsyncResult.success({ id: queued.id, started: false, note: "Folder busy", blocking }),
    )
    .mockResolvedValueOnce(AsyncResult.success({ id: queued.id, started: true, note: null }));
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await userEvent.click(screen.getByRole("button", { name: "Start with…" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Codex", exact: true }));
  const dialog = page.getByRole("alertdialog", { name: "Couldn't start task" });
  await expect.element(dialog.getByRole("button", { name: "Release it" })).toBeEnabled();
  await userEvent.click(dialog.getByRole("button", { name: "Start anyway" }));
  expect(bridge.retryStart).toHaveBeenLastCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: queued.id, action: "force", worker: "codex", blocking: blocking.id, queued: true },
  });
  await expect.element(dialog).not.toBeInTheDocument();
});

it.each([
  ["no-longer-queued", "This task is no longer waiting for an agent."],
  ["has-recipient", "This task was sent to a specific session."],
  ["no-checkout", "No local checkout is available for this task."],
] as const)("presents the full refusal for %s and allows dismissal", async (refusal, message) => {
  setupQueuedTasks();
  bridge.retryStart.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(
        new AgentdCommandError({
          message: "Core refusal",
          notSetUp: false,
          queuedStartRefusal: refusal,
        }),
      ),
    ),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  const start = screen.getByRole("button", { name: "Start with…" });
  await userEvent.click(start);
  await userEvent.click(page.getByRole("menuitem", { name: "Codex", exact: true }));
  const dialog = page.getByRole("alertdialog", { name: "Couldn't start task" });
  await expect.element(dialog.getByText(message)).toBeVisible();
  await userEvent.click(dialog.getByRole("button", { name: "Close" }));
  await expect.element(start).toBeEnabled();
});

it("offers Review changes from a git checkout of the task's repository and opens its pull request", async () => {
  setup();
  bridge.useAgentdTasks.mockReturnValue(answer([finished]));
  bridge.useAgentdTask.mockReturnValue(
    answer(
      taskDetails(finished, {
        branch: "agentd/hof-456def",
        project: "acme/app",
        cloud: {
          state: "completed",
          modelAccess: "libraos",
          workerUsd: 0.42,
          inferenceUsd: 0,
          totalUsd: 0.42,
          pullRequest: { url: "https://github.com/acme/app/pull/7", number: 7 },
        },
      }),
    ),
  );
  const folder = {
    environmentId: threadRef.environmentId,
    workspaceRoot: "/home/user/notes",
    repositoryIdentity: null,
  };
  const checkout = {
    environmentId: threadRef.environmentId,
    workspaceRoot: "/home/user/app",
    repositoryIdentity: {
      canonicalKey: "github.com/upstream/app",
      locator: { source: "git-remote", remoteName: "upstream", remoteUrl: "x" },
      origin: { canonicalKey: "github.com/Acme/App" },
    },
  };
  bridge.projects.mockReturnValue([folder]);
  bridge.review.mockReturnValue({ data: null, error: "The task’s branch is no longer on GitHub." });

  {
    // A folder workspace without git offers no review; the pull request link needs no checkout.
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    const pullRequest = screen.getByRole("link", { name: "Open pull request #7" });
    await expect.element(pullRequest).toHaveAttribute("href", "https://github.com/acme/app/pull/7");
    expect(screen.getByRole("button", { name: "Review changes" }).query()).toBeNull();
  }

  bridge.projects.mockReturnValue([folder, checkout]);
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await userEvent.click(screen.getByRole("button", { name: "Review changes" }));
  const dialog = page.getByRole("dialog", { name: "Review changes" });
  await expect.element(dialog.getByText(/agentd\/hof-456def.*\/home\/user\/app/)).toBeVisible();
  await expect
    .element(dialog.getByRole("alert"))
    .toHaveTextContent("The task’s branch is no longer on GitHub.");
});

it("links a cloud job's cost page beside its cap, and nothing for a job Engine names no page for", async () => {
  setup();
  const runningCloud: AgentdTaskRow = {
    ...running,
    id: "hof-789abc",
    title: "Port the widget",
    runsOn: "cloud",
    cloudState: "running",
    cloudUsd: 0.1,
  };
  bridge.useAgentdTasks.mockReturnValue(answer([runningCloud, finished]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === finished.id
        ? taskDetails(finished, {
            budget: "60m,$5",
            cloud: {
              state: "completed",
              modelAccess: "libraos",
              workerUsd: 0.42,
              inferenceUsd: 0,
              totalUsd: 0.42,
            },
          })
        : taskDetails(runningCloud, {
            budget: "$2.5",
            cloud: {
              state: "running",
              modelAccess: "libraos",
              workerUsd: 0.1,
              inferenceUsd: 0,
              totalUsd: 0.1,
              costUrl: "https://console.libraos.com/workers/jobs/hof-789abc",
            },
          }),
    ),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  const link = screen.getByRole("link", { name: "View cost" });
  await expect
    .element(link)
    .toHaveAttribute("href", "https://console.libraos.com/workers/jobs/hof-789abc");
  await expect.element(screen.getByText("Cap US$2.50")).toBeVisible();
  // The finished job's Engine sent no cost page: no link, and no cap on its own.
  expect(link.all()).toHaveLength(1);
  expect(screen.getByText("Cap US$5").query()).toBeNull();
});

it("names the gateway a cloud task on the person's own endpoint sends its turns to", async () => {
  setup();
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === finished.id
        ? taskDetails(finished, {
            cloud: {
              state: "completed",
              modelAccess: "byok",
              endpoint: "https://openrouter.ai",
              workerUsd: 0.42,
              inferenceUsd: 0,
              totalUsd: 0.42,
            },
          })
        : taskDetails(running, { runsOn: "team" }),
    ),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  const finishedRow = screen.getByRole("button", { name: /Check the widget/ });
  await expect
    .element(finishedRow.filter({ hasText: /Completed.*Your gateway https:\/\/openrouter\.ai/ }))
    .toBeVisible();
  const finishedItem = screen.getByRole("listitem").filter({ hasText: "Check the widget" });
  await expect
    .element(
      finishedItem
        .getByRole("definition")
        .filter({ hasText: /^Billed by your gateway https:\/\/openrouter\.ai$/ }),
    )
    .toBeVisible();
  expect(finishedRow.filter({ hasText: "Your API key" }).query()).toBeNull();
});

it("explains a cloud task the GitHub App couldn't reach its repository for, with the install page", async () => {
  setup();
  const failed = { ...finished, cloudState: "failed_verification" };
  bridge.useAgentdTasks.mockReturnValue(answer([failed]));
  bridge.useAgentdTask.mockReturnValue(
    answer(
      taskDetails(failed, {
        project: "acme/app",
        note: "The repository owner must install the Cloud Workers GitHub App on this repository.",
        cloud: {
          state: "failed_verification",
          modelAccess: "libraos",
          workerUsd: 0,
          inferenceUsd: 0,
          totalUsd: 0,
          problem: "repository",
        },
      }),
    ),
  );
  {
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect
      .element(screen.getByText(/must install the Cloud Workers GitHub App/))
      .toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Install the GitHub App" }))
      .toHaveAttribute("href", "https://github.com/apps/libraos/installations/new");
    await userEvent.click(screen.getByRole("button", { name: /Check the widget/ }));
    await expect
      .element(screen.getByText("Cloud tasks need the LibraOS GitHub App on acme/app."))
      .toBeVisible();
    await expect
      .element(screen.getByText(/An organization owner or repository admin installs it/))
      .toBeVisible();
    expect(screen.getByRole("link", { name: "Install the GitHub App" }).elements()).toHaveLength(1);
  }

  // Another Job API's App is its own: the note stays, with no LibraOS link.
  bridge.useAgentdCloudAccount.mockReturnValue({ data: { setupUrl: "https://jobs.example.com" } });
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByText(/must install the Cloud Workers GitHub App/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Install the GitHub App" }).query()).toBeNull();
});

it.each([
  { reason: "not_connected", role: "button", action: "Connect GitHub" },
  { reason: "no_push", role: "link", action: "Open repository on GitHub" },
  { reason: "app_not_installed", role: "link", action: "Install the GitHub App" },
] satisfies ReadonlyArray<{
  reason: AgentdCloudGitHubRefusal;
  role: "button" | "link";
  action: string;
}>)(
  "shows the action for a recorded cloud task refused with $reason",
  async ({ reason, role, action }) => {
    setup();
    const failed = { ...finished, cloudState: "failed", project: "acme/app" };
    bridge.useAgentdTasks.mockReturnValue(answer([failed]));
    bridge.useAgentdTask.mockReturnValue(
      answer(
        taskDetails(failed, {
          note: "raw refusal from Engine",
          cloud: {
            state: "failed",
            modelAccess: "libraos",
            workerUsd: 0,
            inferenceUsd: 0,
            totalUsd: 0,
            githubRefusal: reason,
          },
        }),
      ),
    );
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect.element(screen.getByRole(role, { name: action })).toBeVisible();
    await expect.element(screen.getByText("raw refusal from Engine")).not.toBeInTheDocument();
  },
);

it("names a routed task's place without its details, and a parked cloud offer in plain words", async () => {
  setup();
  const routed: AgentdTaskRow = {
    ...running,
    placement: "local",
    routeReason: "allowance_exhausted",
    routeWhere: "auto",
  };
  const parked: AgentdTaskRow = {
    ...running,
    id: "hof-789bbb",
    title: "Port the renderer",
    state: "claimed",
    workerRunning: false,
    runsOn: "cloud",
    cloudState: "needs_attention",
  };
  bridge.useAgentdTasks.mockReturnValue(answer([routed, parked]));
  bridge.useAgentdTask.mockReturnValue({
    ...answer(null),
    error: "unavailable",
    isSuccess: false,
  } as unknown as ReturnType<typeof AgentdState.useAgentdTask>);
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect
    .element(
      screen
        .getByRole("button", { name: /Build the widget/ })
        .filter({ hasText: "This machine · plan allowance used up" }),
    )
    .toBeVisible();
  await expect
    .element(
      screen
        .getByRole("button", { name: /Port the renderer/ })
        .filter({ hasText: "Not submitted" }),
    )
    .toBeVisible();
  await expect.element(screen.getByText("needs_attention")).not.toBeInTheDocument();
});

it("says why Engine kept a task here, and continues an automatic cloud task out of budget", async () => {
  setup();
  const routed: AgentdTaskRow = {
    ...running,
    placement: "local",
    routeReason: "allowance_exhausted",
    routeWhere: "auto",
  };
  const outOfBudget: AgentdTaskRow = {
    ...finished,
    cloudState: "budget_exceeded",
    placement: "cloud",
    routeWhere: "auto",
  };
  bridge.useAgentdTasks.mockReturnValue(answer([routed, outOfBudget]));
  bridge.useAgentdTask.mockImplementation((id) =>
    answer(
      id === outOfBudget.id
        ? taskDetails(outOfBudget, {
            placement: "cloud",
            routeWhere: "auto",
            cloud: {
              state: "budget_exceeded",
              modelAccess: "libraos",
              workerUsd: 0.4,
              inferenceUsd: 0.6,
              totalUsd: 1,
            },
          })
        : taskDetails(routed, {
            runsOn: "local",
            placement: "local",
            routeReason: "allowance_exhausted",
          }),
    ),
  );
  bridge.continueTask.mockResolvedValue(
    AsyncResult.success({ id: "hof-789aaa", started: true, note: null, placement: "local" }),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect
    .element(
      screen
        .getByRole("button", { name: /Build the widget/ })
        .filter({ hasText: "This machine · plan allowance used up" }),
    )
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Continue on this machine" }));
  expect(bridge.continueTask).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: { id: outOfBudget.id },
  });
});

function setupFinishedCloudTask() {
  setup();
  const branch = "agentd/hof-6b4a01-port-the-widget-renderer";
  const done: AgentdTaskRow = {
    ...finished,
    title: "On to the widget renderer: port the remaining canvas paths and keep the tests green",
  };
  bridge.useAgentdTasks.mockReturnValue(answer([done]));
  bridge.useAgentdTask.mockReturnValue(
    answer(
      taskDetails(done, {
        branch,
        project: "acme/app",
        budget: "60m,$5",
        cloud: {
          state: "completed",
          modelAccess: "libraos",
          workerUsd: 0.42,
          inferenceUsd: 1.2,
          totalUsd: 1.62,
          costUrl: "https://console.libraos.com/workers/jobs/hof-456def",
          pullRequest: { url: "https://github.com/acme/app/pull/7", number: 7 },
        },
        verdict: { verdict: "verified", check: "passed: pnpm test", delivery: null, next: null },
      }),
    ),
  );
  bridge.projects.mockReturnValue([
    {
      environmentId: threadRef.environmentId,
      workspaceRoot: "/home/user/app",
      repositoryIdentity: {
        canonicalKey: "github.com/acme/app",
        locator: { source: "git-remote", remoteName: "origin", remoteUrl: "x" },
      },
    },
  ]);
  return { done, branch };
}

it.each([280, 360, 520, 900])(
  "keeps a finished cloud task's title on a full line and its branch whole at %ipx",
  async (width) => {
    const { done, branch } = setupFinishedCloudTask();
    await using screen = await render(
      <div style={{ width }}>
        <BackgroundTasksPane threadRef={threadRef} />
      </div>,
    );
    const item = screen.getByRole("listitem").filter({ hasText: done.title });
    const trigger = item.getByRole("button", { name: /On to the widget renderer/ });
    const review = item.getByRole("button", { name: "Review changes" });
    await expect.element(review).toBeVisible();
    await expect.element(item.getByRole("link", { name: "View cost" })).toBeVisible();
    const rect = (element: Element) => element.getBoundingClientRect();
    const card = rect(item.element());
    const title = rect(trigger.getByText(done.title).element());
    const actions = rect(review.element());
    if (width < 900) {
      // The actions move under the title, which keeps the card's whole width.
      expect(actions.top).toBeGreaterThanOrEqual(title.bottom);
      expect(title.width).toBeGreaterThan(card.width - 60);
    } else {
      expect(actions.left).toBeGreaterThan(title.right);
      expect(title.width).toBeGreaterThanOrEqual(200);
    }

    const token = item.getByTitle(branch);
    await expect.element(token).toBeVisible();
    const tokenBox = rect(token.element());
    const lineHeight = Number.parseFloat(getComputedStyle(token.element()).lineHeight);
    expect(tokenBox.height).toBeLessThanOrEqual(lineHeight + 2);
    expect(tokenBox.right).toBeLessThanOrEqual(card.right);
    await expect.element(item.getByRole("button", { name: "Copy branch name" })).toBeVisible();

    const term = item.getByRole("term").filter({ hasText: "Worker cost" }).element();
    const label = rect(term);
    const value = rect(term.nextElementSibling!);
    if (width < 360) {
      expect(value.top).toBeGreaterThanOrEqual(label.bottom);
    } else {
      expect(value.left).toBeGreaterThan(label.right);
      expect(value.top).toBe(label.top);
    }
  },
);

it("copies the whole branch name from a cut-down token", async () => {
  const { branch } = setupFinishedCloudTask();
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await using screen = await render(
    <div style={{ width: 280 }}>
      <BackgroundTasksPane threadRef={threadRef} />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Copy branch name" }));
  await vi.waitFor(() => expect(write).toHaveBeenCalledExactlyOnceWith(branch));
});

it.each([
  {
    check: "no check ran",
    line: "Not verified: no check ran",
    failing: null,
  },
  {
    check: "failed: pnpm test (12 tests, on abc1234); failing: widget.test.ts > draws the frame",
    line: "Check failed",
    failing: "widget.test.ts > draws the frame",
  },
])("tells the user $line instead of Engine's next step", async ({ check, line, failing }) => {
  setup();
  const done = { ...finished, runsOn: "local" as const, cloudState: null };
  const next = "act on it: tell the user, and offer the fix to a worker (handoff_offer …)";
  bridge.useAgentdTasks.mockReturnValue(answer([done]));
  bridge.useAgentdTask.mockReturnValue(
    answer(
      taskDetails(done, {
        branch: "agentd/hof-456def",
        costUsd: 0.3,
        verdict: { verdict: "act", check, delivery: null, next },
      }),
    ),
  );
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await userEvent.click(screen.getByRole("button", { name: /Check the widget/ }));
  await expect.element(screen.getByText(line, { exact: true })).toBeVisible();
  if (failing !== null) {
    await expect.element(screen.getByText(failing, { exact: true })).toBeVisible();
  }
  expect(screen.getByText(next).query()).toBeNull();
  expect(screen.getByText("Next step").query()).toBeNull();
  await expect.element(screen.getByTitle("agentd/hof-456def")).toBeVisible();
});

it("says nothing of no tasks beneath the tasks a workspace lists", async () => {
  setup();
  bridge.useAgentdTasks.mockReturnValue(answer([]));
  bridge.workspaceTasks.mockReturnValue([]);
  {
    await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
    await expect.element(screen.getByText("No background tasks")).toBeVisible();
  }
  bridge.workspaceTasks.mockReturnValue([
    {
      name: "dev",
      reachable: true,
      updatedAt: null,
      tasks: [{ ...finished, id: "hof-777aaa", workspace: "dev" }],
    },
  ]);
  await using screen = await render(<BackgroundTasksPane threadRef={threadRef} />);
  await expect.element(screen.getByText("In workspace dev")).toBeVisible();
  await expect.element(screen.getByText("No background tasks")).not.toBeInTheDocument();
});
