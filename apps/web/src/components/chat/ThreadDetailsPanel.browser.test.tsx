import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  type AgentdApproval,
  AgentdNotFoundError,
  CheckpointRef,
  AuthSourceControlWriteScope,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
  type AgentdTask,
  type AgentdTaskRow,
  type RepositoryIdentity,
  type AuthSessionState,
  type ScopedThreadRef,
  type ThreadPullRequestLink,
  type VcsRef,
} from "@t3tools/contracts";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import {
  deriveLatestContextWindowSnapshot,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
import * as Effect from "effect/Effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

const SCRATCH_ROOT = "/home/user/.t3/scratch";

const state = vi.hoisted(() => ({
  workspaceRoot: "",
  folder: "",
  pullRequests: [] as unknown[],
  configLoaded: true,
  checkpoints: [] as readonly ThreadCheckpointSummary[],
  repositoryIdentity: null as RepositoryIdentity | null,
  projection: null as ThreadStructure | null,
  tasks: null as readonly AgentdTaskRow[] | null,
  taskDetail: null as Pick<AgentdTask, "goal" | "started"> | null,
  stopTask: vi.fn(),
  approvals: [] as AgentdApproval[],
  answerApproval: vi.fn(async () => ({ _tag: "Success", value: undefined }) as never),
  hasServerThread: true,
  statusAtom: null as unknown,
  refsAtom: null as unknown,
}));

// The read of t3.json is a cache: a re-read is the only way to see what is on disk now.
const t3File = vi.hoisted(() => ({
  disk: "",
  cached: "",
  listeners: new Set<() => void>(),
}));

vi.mock(import("~/components/files/projectFilesQueryState"), async (importOriginal) => {
  const actual = await importOriginal();
  const { useSyncExternalStore } = await import("react");
  return {
    ...actual,
    useProjectFileQuery: ((_environmentId: unknown, _cwd: string, relativePath: string | null) => {
      const contents = useSyncExternalStore(
        (listener) => {
          t3File.listeners.add(listener);
          return () => t3File.listeners.delete(listener);
        },
        () => t3File.cached,
      );
      const refresh = () => {
        t3File.cached = t3File.disk;
        for (const listener of t3File.listeners) listener();
      };
      const data =
        relativePath === "t3.json" && contents !== ""
          ? { relativePath, contents, byteLength: contents.length, truncated: false }
          : null;
      return {
        data,
        error: null,
        isPending: false,
        readError: null,
        isNotFile: false,
        isFile: data !== null,
        refresh,
      };
    }) as never,
  };
});

vi.mock(import("~/state/entities"), async (importOriginal) => {
  const threadShell = (ref: unknown) =>
    ref === null || !state.hasServerThread
      ? null
      : {
          id: "thread",
          environmentId: "environment",
          projectId: "project",
          worktreePath: state.folder,
          branch: null,
          runtime: null,
          pullRequests: state.pullRequests,
        };
  return {
    ...(await importOriginal()),
    useProject: ((ref: unknown) =>
      ref === null
        ? null
        : {
            id: "project",
            environmentId: "environment",
            title: state.workspaceRoot === SCRATCH_ROOT ? "No project" : "plain",
            workspaceRoot: state.workspaceRoot,
            scripts: [],
            repositoryIdentity: state.repositoryIdentity,
          }) as never,
    useProjects: (() => []) as never,
    useThreadCheckpointSummaries: () => state.checkpoints,
    useQuietThreadProjection: ((ref: ScopedThreadRef | null) =>
      ref === null || state.projection === null ? null : { projection: state.projection }) as never,
    useQuietThreadShell: threadShell as never,
    readThreadShell: threadShell as never,
    useServerConfigs: (() =>
      new Map(
        state.configLoaded
          ? [
              [
                EnvironmentId.make("environment"),
                {
                  scratchWorkspaceRoot: SCRATCH_ROOT,
                  environment: { capabilities: { pullRequests: true } },
                },
              ],
            ]
          : [],
      )) as never,
  };
});
vi.mock(import("~/state/session"), async (importOriginal) => {
  const actual = await importOriginal();
  const session = Atom.make(
    AsyncResult.success({
      authenticated: true,
      scopes: [AuthSourceControlWriteScope],
      auth: {
        policy: "remote-reachable",
        bootstrapMethods: ["one-time-token"],
        sessionMethods: ["bearer-access-token"],
        sessionCookieName: "t3_session",
      },
    } as const satisfies AuthSessionState),
  );
  return {
    ...actual,
    environmentSession: {
      ...actual.environmentSession,
      sessionStateAtom: (() => session) as never,
    },
  };
});
// Neither folder is a repository by default, which is what the server reports for both.
vi.mock(import("~/lib/agentdState"), async (importOriginal) => {
  const actual = await importOriginal();
  const permitted = Atom.make(true);
  return {
    ...actual,
    agentdEnvironment: {
      ...actual.agentdEnvironment,
      stopTask: { ...actual.agentdEnvironment.stopTask, permissionAtom: () => permitted },
      answerApproval: {
        ...actual.agentdEnvironment.answerApproval,
        permissionAtom: () => permitted,
      },
    },
    useAgentdApprovals: (() => ({
      data: state.approvals,
      error: null,
    })) as unknown as typeof actual.useAgentdApprovals,
    useAgentdTasks: (() => ({
      data: state.tasks,
      failure: state.tasks === null ? new AgentdNotFoundError({ message: "missing" }) : null,
    })) as typeof actual.useAgentdTasks,
    useAgentdTask: ((id) => ({
      data: id === "hof-000001" ? state.taskDetail : null,
    })) as typeof actual.useAgentdTask,
    useAgentdCommands: () => ({
      ...actual.useAgentdCommands(),
      stopTask: state.stopTask,
      answerApproval: state.answerApproval,
    }),
  };
});

vi.mock(import("~/hooks/useNowSecond"), () => ({
  useNowSecond: () => Date.parse("2026-11-18T10:01:33Z"),
}));
vi.mock(import("~/state/vcs"), async (importOriginal) => {
  const actual = await importOriginal();
  const notARepo = Atom.make(
    AsyncResult.success({
      isRepo: false,
      hasPrimaryRemote: false,
      isDefaultRef: false,
      refName: null,
      hasWorkingTreeChanges: false,
      workingTree: { files: [], insertions: 0, deletions: 0 },
      hasUpstream: false,
      aheadCount: 0,
      behindCount: 0,
      aheadOfDefaultCount: 0,
      pr: null,
    }),
  );
  return {
    ...actual,
    vcsEnvironment: {
      ...actual.vcsEnvironment,
      status: (() => state.statusAtom ?? notARepo) as never,
      listRefs: (() => state.refsAtom) as never,
      refreshLocalStatusForPicker: {
        ...actual.vcsEnvironment.refreshLocalStatusForPicker,
        run: () => Effect.void,
      } as never,
      switchRef: {
        ...actual.vcsEnvironment.switchRef,
        run: (_registry: unknown, target: { input: { refName: string } }) =>
          Effect.succeed({ refName: target.input.refName }),
      } as never,
    },
  };
});

import { render } from "../../../test/render";
import { selectThreadDiffPanelSelection, useDiffPanelStore } from "../../diffPanelStore";
import { selectActiveRightPanel, useRightPanelStore } from "../../rightPanelStore";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { PopoverCreateHandle } from "../ui/popover";
import { ChatCanvasContext } from "./ChatCanvasContext";
import { resolveChatCanvasLayout } from "./chatCanvasLayout";
import { ThreadDetailsPanel } from "./ThreadDetailsPanel";

const threadRef: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const container = { width: 1200, height: 800 };
const placement = { x: 908, y: 0, right: 12, width: 280, height: 400 } as const;
const linkedPullRequest: ThreadPullRequestLink = {
  host: "github.com",
  repository: "pingdotgg/t3code",
  number: 27513,
  url: "https://github.com/pingdotgg/t3code/pull/27513",
  source: "manual",
  linkedAt: "2026-10-30T00:00:00.000Z",
  snapshot: null,
  stack: null,
};

function setup(input: {
  workspaceRoot: string;
  folder: string;
  pullRequests?: ThreadPullRequestLink[];
  configLoaded?: boolean;
  checkpoints?: readonly ThreadCheckpointSummary[];
  contextWindow?: ContextWindowSnapshot | null;
  repositoryIdentity?: RepositoryIdentity;
  projection?: ThreadStructure;
  tasks?: readonly AgentdTaskRow[];
  taskDetail?: Pick<AgentdTask, "goal" | "started">;
  approvals?: AgentdApproval[];
  hasServerThread?: boolean;
  repo?: { currentBranch: string; refs: readonly VcsRef[] };
  draftId?: DraftId;
}) {
  state.configLoaded = input.configLoaded ?? true;
  state.workspaceRoot = input.workspaceRoot;
  state.folder = input.folder;
  state.pullRequests = input.pullRequests ?? [];
  state.checkpoints = input.checkpoints ?? [];
  state.repositoryIdentity = input.repositoryIdentity ?? null;
  state.projection = input.projection ?? null;
  state.tasks = input.tasks ?? null;
  state.taskDetail = input.taskDetail ?? null;
  state.stopTask.mockReset();
  state.approvals = input.approvals ?? [];
  state.answerApproval.mockClear();
  useRightPanelStore.setState({ byThreadKey: {}, threadPanelVisibilityByThreadKey: {} });
  useDiffPanelStore.setState({ byThreadKey: {} });
  state.hasServerThread = input.hasServerThread ?? true;
  state.statusAtom = input.repo
    ? Atom.make(
        AsyncResult.success({
          isRepo: true,
          hasPrimaryRemote: true,
          isDefaultRef: false,
          refName: input.repo.currentBranch,
          hasWorkingTreeChanges: false,
          workingTree: { rootPath: input.workspaceRoot, files: [], insertions: 0, deletions: 0 },
          hasUpstream: false,
          aheadCount: 0,
          behindCount: 0,
          aheadOfDefaultCount: 0,
          pr: null,
        }),
      )
    : null;
  state.refsAtom = input.repo
    ? Atom.make(
        AsyncResult.success({
          refs: input.repo.refs,
          isRepo: true,
          hasPrimaryRemote: true,
          nextCursor: null,
          totalCount: input.repo.refs.length,
        }),
      )
    : null;
  const anchor = document.createElement("div");
  document.body.append(anchor);
  return {
    anchor: { current: anchor },
    handle: PopoverCreateHandle(),
    contextWindow: input.contextWindow ?? null,
    [Symbol.dispose]: () => {
      if (input.draftId) useComposerDraftStore.getState().clearDraftThread(input.draftId);
      anchor.remove();
    },
  };
}

const machines = (["This Mac", "Server"] as const).map((label, index) => ({
  environmentId: EnvironmentId.make(index === 0 ? "environment" : "other"),
  projectId: ProjectId.make("project"),
  label,
  isPrimary: index === 0,
  machine: "server" as const,
}));

function Panel({
  fixture,
  draftId,
  draftEnvMode,
  worktreePath,
  isGitRepo = false,
  offersWorkspaceModes = false,
  forceNewWorktree = false,
  onMachines = false,
  withScripts = false,
}: {
  fixture: ReturnType<typeof setup>;
  draftId?: DraftId;
  /** Renders an unsent draft in this mode instead of a started thread. */
  draftEnvMode?: "local" | "worktree";
  worktreePath?: string | null;
  isGitRepo?: boolean;
  offersWorkspaceModes?: boolean;
  forceNewWorktree?: boolean;
  onMachines?: boolean;
  withScripts?: boolean;
}) {
  const noop = () => {};
  const scriptResult = async () => ({ ok: true }) as never;
  return (
    <ChatCanvasContext
      value={{
        container,
        lane: { padding: 48, minChatWidth: 640 },
        layout: resolveChatCanvasLayout({ container, preview: null }),
        previewKey: null,
        registerTimeline: noop,
        measureDetailsCard: noop,
        detailsCardTopInset: 0,
        preferredDetailsCard: placement,
        detailsCardPlacement: placement,
      }}
    >
      <ThreadDetailsPanel
        anchor={fixture.anchor}
        handle={fixture.handle}
        environmentId={threadRef.environmentId}
        threadId={threadRef.threadId}
        projectId={ProjectId.make("project")}
        {...(draftId ? { draftId } : {})}
        composerDraftTarget={draftId ?? threadRef}
        worktreePath={
          worktreePath !== undefined
            ? worktreePath
            : draftEnvMode === undefined
              ? state.folder
              : null
        }
        isServerThread={draftEnvMode === undefined}
        activeProjectName={state.workspaceRoot === SCRATCH_ROOT ? "No project" : "plain"}
        activeProjectScripts={withScripts ? [] : undefined}
        preferredScriptId={null}
        keybindings={[]}
        availableEditors={[]}
        showOpenInPicker={false}
        openInShortcutEnabled={false}
        gitCwd={state.folder}
        workspaceMutationId={null}
        isGitRepo={isGitRepo}
        offersWorkspaceModes={offersWorkspaceModes}
        forceNewWorktree={forceNewWorktree}
        envLocked={draftEnvMode === undefined}
        availableEnvironments={onMachines ? machines : []}
        {...(onMachines ? { onEnvironmentChange: noop } : {})}
        onEnvModeChange={noop}
        envMode={draftEnvMode ?? "local"}
        startFromOrigin={false}
        onStartFromOriginChange={noop}
        onComposerFocusRequest={noop}
        onRunProjectScript={noop}
        onAddProjectScript={scriptResult}
        onUpdateProjectScript={scriptResult}
        onDeleteProjectScript={scriptResult}
        usage={{
          providerInstanceId: null,
          model: null,
          providers: [],
          sources: [],
          contextWindow: fixture.contextWindow,
        }}
        taskList={null}
      />
    </ChatCanvasContext>
  );
}

it("offers no git controls in a No project thread, but shows its linked pull request", async () => {
  using fixture = setup({
    workspaceRoot: SCRATCH_ROOT,
    folder: `${SCRATCH_ROOT}/thread`,
    pullRequests: [linkedPullRequest],
  });
  await using _screen = await render(<Panel fixture={fixture} />);
  await expect.element(page.getByText("#27513")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Initialize Git" }))
    .not.toBeInTheDocument();
});

it("shows Current checkout where no worktree can come from, even when New worktree is the default", async () => {
  using fixture = setup({ workspaceRoot: SCRATCH_ROOT, folder: SCRATCH_ROOT });
  await using _screen = await render(<Panel fixture={fixture} draftEnvMode="worktree" />);
  await expect.element(page.getByLabelText("Run context: Current checkout")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /Run context/ })).not.toBeInTheDocument();
});

it("offers only machines where no worktree can come from and several machines exist", async () => {
  using fixture = setup({ workspaceRoot: SCRATCH_ROOT, folder: SCRATCH_ROOT });
  await using _screen = await render(
    <Panel fixture={fixture} draftEnvMode="worktree" onMachines />,
  );
  await page.getByRole("button", { name: "Run context: This Mac, Current checkout" }).click();
  await expect.element(page.getByText("Run on")).toBeVisible();
  await expect.element(page.getByText("New worktree")).not.toBeInTheDocument();
});

it("shows a linked pull request in a folder that is not a git repository", async () => {
  using fixture = setup({
    workspaceRoot: "/work/plain",
    folder: "/work/plain",
    pullRequests: [linkedPullRequest],
  });
  await using _screen = await render(<Panel fixture={fixture} />);
  await expect.element(page.getByLabelText(/^Run context:/)).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Context" })).toBeVisible();
  await expect.element(page.getByText("Not reported by this agent")).toBeVisible();
  await expect.element(page.getByRole("heading", { name: "Outputs" })).toBeVisible();
  const tasks = page.getByRole("region", { name: "Background tasks" });
  await expect.element(tasks.getByText("LibraOS Engine was not found.")).toBeVisible();
  await expect.element(tasks.getByText(/finished/)).not.toBeInTheDocument();
  await expect.element(page.getByText("#27513")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Initialize Git" })).toBeVisible();
});

function agentdRow(index: number, overrides: Partial<AgentdTaskRow> = {}): AgentdTaskRow {
  return {
    id: `hof-${String(index).padStart(6, "0")}`,
    title: `Task ${index}`,
    state: "claimed",
    workerState: "running",
    workerRunning: true,
    workerTool: null,
    runsOn: "local",
    project: "Team/Repo",
    issue: null,
    started: null,
    branch: null,
    updated: null,
    ...overrides,
  };
}

it("limits background tasks to this project and session, confirms Stop, and opens the pane", async () => {
  const projection = {
    ...makeThreadProjectionFixture(),
    providerThreads: [
      {
        id: "provider-thread",
        pendingBackgroundTasks: [
          { taskId: "server", kind: "command", description: "Start the preview server" },
          { taskId: "watcher", kind: "monitor", description: "Watch checks" },
        ],
      },
    ],
    runs: [{ id: RunId.make("completed-run"), ordinal: 1, status: "completed" }],
  } as unknown as ThreadStructure;
  using fixture = setup({
    workspaceRoot: "C:\\work\\repo",
    folder: "C:\\work\\repo",
    repositoryIdentity: {
      canonicalKey: "github.com/team/repo",
      locator: {
        source: "git-remote",
        remoteName: "origin",
        remoteUrl: "git@github.com:team/repo",
      },
    },
    projection,
    taskDetail: { goal: "Build the project", started: "2026-11-18T10:00:00Z" },
    tasks: [
      agentdRow(98, { project: "other/repo", title: "Unrelated worker" }),
      agentdRow(99, { project: null, title: "Worker without a project" }),
      agentdRow(1),
      agentdRow(2),
      agentdRow(3),
      agentdRow(4),
      agentdRow(5),
      agentdRow(6, { state: "done", workerRunning: false }),
      agentdRow(7, { state: "cancelled", workerRunning: false }),
      agentdRow(8, { state: "offered", workerRunning: false }),
      agentdRow(9, { project: "other/repo", state: "done", workerRunning: false }),
    ],
  });
  await using _screen = await render(
    <>
      <Panel fixture={fixture} />
      <ConfirmDialogHost />
    </>,
  );
  const region = page.getByRole("region", { name: "Background tasks" });
  const row = region.getByRole("button", { name: /Build the project/ }).first();
  await expect.element(row.getByText("1m 33s", { exact: true })).toBeVisible();
  await expect
    .element(region.getByRole("button", { name: /Start the preview server/ }))
    .toBeVisible();
  await expect.element(region.getByRole("button", { name: /Task 4/ }).first()).toBeVisible();
  await expect.element(region.getByText("Task 5")).not.toBeInTheDocument();
  await expect.element(region.getByText("Watch checks")).not.toBeInTheDocument();
  await expect.element(region.getByText("Unrelated worker")).not.toBeInTheDocument();
  await expect.element(region.getByText("Worker without a project")).not.toBeInTheDocument();

  const stop = region.getByRole("button", { name: "Stop Build the project" });
  const confirmation = page.getByRole("alertdialog", { name: "Stop this background task?" });
  await stop.click();
  await expect.element(confirmation).toBeVisible();
  expect(state.stopTask).not.toHaveBeenCalled();
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  expect(state.stopTask).not.toHaveBeenCalled();
  await stop.click();
  await confirmation.getByRole("button", { name: "Confirm" }).click();
  expect(state.stopTask).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: { id: "hof-000001", reason: "Stopped from the session panel." },
  });
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBeNull();

  for (const entry of [
    row,
    region.getByRole("button", { name: "Background tasks", exact: true }),
    region.getByRole("button", { name: "2 finished" }),
  ]) {
    useRightPanelStore.getState().closeAllSurfaces(threadRef);
    await entry.click();
    expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBe(
      "background-tasks",
    );
  }
});

it("answers a worker's pending approval from the LibraOS Engine workers section", async () => {
  const approval = (id: string, handoff: string, text: string): AgentdApproval => ({
    id,
    text,
    requester: null,
    action: "budget_raise",
    handoff,
    project: null,
    ref: null,
    requiredRole: "owner",
    created: null,
  });
  using fixture = setup({
    workspaceRoot: "/work/repo",
    folder: "/work/repo",
    tasks: [agentdRow(1, { title: "Busy worker" }), agentdRow(2, { title: "Asking worker" })],
    approvals: [
      approval("apr-d82d80a90c", "hof-000002", "Raise the budget from 60m to 180m"),
      approval("apr-0aa1bb2cc3", "hof-0000ff", "Run the deploy command"),
    ],
  });
  await using _screen = await render(<Panel fixture={fixture} />);

  await expect.element(page.getByText("2 need approval")).toBeVisible();
  const asking = page
    .getByRole("listitem")
    .filter({ hasText: "Raise the budget from 60m to 180m" });
  await expect.element(asking).toBeVisible();
  await expect.element(page.getByText("Run the deploy command")).toBeVisible();
  await expect.element(page.getByText("Other tasks waiting for your approval")).toBeVisible();

  await asking.getByRole("button", { name: "Approve" }).click();
  expect(state.answerApproval).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: { id: "apr-d82d80a90c", approve: true },
  });
  const other = page.getByRole("listitem").filter({ hasText: "Run the deploy command" });
  await other.getByRole("button", { name: "Reject" }).click();
  expect(state.answerApproval).toHaveBeenLastCalledWith({
    environmentId: threadRef.environmentId,
    input: { id: "apr-0aa1bb2cc3", approve: false },
  });
});

it("offers no Initialize Git before the server config says where No project lives", async () => {
  using fixture = setup({
    workspaceRoot: SCRATCH_ROOT,
    folder: `${SCRATCH_ROOT}/thread`,
    configLoaded: false,
  });
  await using _screen = await render(<Panel fixture={fixture} />);
  await expect.element(page.getByLabelText(/^Run context:/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Initialize Git" }))
    .not.toBeInTheDocument();
});

it("opens the latest diff for a repeated output and offers the rest beyond eight rows", async () => {
  const olderRunId = RunId.make("older");
  const latestRunId = RunId.make("latest");
  const file = (path: string) => ({ path, kind: "modified", additions: 2, deletions: 1 });
  const checkpoint = (runId: RunId, count: number, paths: string[]): ThreadCheckpointSummary => ({
    runId,
    checkpointTurnCount: count,
    checkpointRef: CheckpointRef.make(`refs/checkpoints/${runId}`),
    status: "ready",
    files: paths.map(file),
    assistantMessageId: null,
    completedAt: `2026-11-0${count}T00:00:00.000Z`,
  });
  using fixture = setup({
    workspaceRoot: "/work/plain",
    folder: "/work/plain",
    contextWindow: deriveLatestContextWindowSnapshot([], {
      usedTokens: 25_000,
      maxTokens: 100_000,
      updatedAt: "2026-11-02T00:00:00.000Z",
    }),
    checkpoints: [
      checkpoint(olderRunId, 1, ["src/Older.ts", "latest.ts", "ninth.ts"]),
      checkpoint(latestRunId, 2, ["latest.ts", "a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]),
    ],
  });
  await using _screen = await render(<Panel fixture={fixture} />);
  const context = page.getByRole("region", { name: "Context" });
  await expect.element(context.getByText("25% used")).toBeVisible();
  await expect.element(context.getByText("25k / 100k")).toBeVisible();
  const outputs = page.getByRole("region", { name: "Outputs" });
  const rows = outputs.getByRole("button", { name: /^Open diff for / });
  await expect.element(rows).toHaveLength(8);
  await expect.element(rows.first()).toHaveAccessibleName("Open diff for latest.ts");
  await expect.element(rows.last()).toHaveAccessibleName("Open diff for src/Older.ts");

  await rows.last().click();
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBe("diff");
  expect(
    selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, threadRef),
  ).toMatchObject({
    kind: "turn",
    turnId: olderRunId,
    filePath: "src/Older.ts",
  });

  await rows.first().click();
  expect(
    selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, threadRef),
  ).toMatchObject({
    kind: "turn",
    turnId: latestRunId,
    filePath: "latest.ts",
  });

  await outputs.getByRole("button", { name: "Show all" }).click();
  expect(
    selectThreadDiffPanelSelection(useDiffPanelStore.getState().byThreadKey, threadRef),
  ).toMatchObject({
    kind: "turn",
    turnId: latestRunId,
    filePath: null,
  });
});

it("lists the t3.json actions on disk when the actions menu opens again after the file changed", async () => {
  using fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  const t3Json = (name: string) =>
    JSON.stringify({ scripts: [{ name, command: `npm run dev -- --port ${name.slice(-4)}` }] });
  t3File.disk = t3Json("Dev 4100");
  t3File.cached = t3File.disk;
  await using _screen = await render(<Panel fixture={fixture} withScripts />);

  const chooser = page.getByRole("button", { name: "Choose project action" });
  await chooser.click();
  await expect.element(page.getByRole("menuitem", { name: /Dev 4100/ })).toBeVisible();
  await chooser.click();
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();

  // A setup hook rewrites this checkout's t3.json outside T3 Code.
  t3File.disk = t3Json("Dev 4200");

  await chooser.click();
  await expect.element(page.getByRole("menuitem", { name: /Dev 4200/ })).toBeVisible();
});

it("updates the draft base branch instead of checking out a previous worktree when forceNewWorktree is set", async () => {
  const worktreePath = "/work/repo/.t3/worktrees/prev";
  const draftId = DraftId.make("multi-model-draft");
  using fixture = setup({
    workspaceRoot: "/work/repo",
    folder: worktreePath,
    hasServerThread: false,
    repo: {
      currentBranch: "t3/previous",
      refs: [
        { name: "t3/previous", current: true, isDefault: false, worktreePath },
        { name: "feature", current: false, isDefault: false, worktreePath: null },
        { name: "main", current: false, isDefault: true, worktreePath: "/work/repo" },
      ],
    },
    draftId,
  });
  const store = useComposerDraftStore.getState();
  store.setProjectDraftThreadId(
    scopeProjectRef(threadRef.environmentId, ProjectId.make("project")),
    draftId,
  );
  store.setDraftThreadContext(draftId, {
    branch: "t3/previous",
    worktreePath,
    envMode: "worktree",
  });

  await using _screen = await render(
    <Panel
      fixture={fixture}
      draftId={draftId}
      draftEnvMode="worktree"
      worktreePath={worktreePath}
      isGitRepo
      offersWorkspaceModes
      forceNewWorktree
    />,
  );

  const branchTrigger = page.getByRole("combobox", { name: /^Branch:/ });
  await expect.element(branchTrigger).toHaveAccessibleName("Branch: From t3/previous (local)");
  await branchTrigger.click();
  await page.getByRole("option", { name: "feature", exact: true }).click();

  await expect.element(branchTrigger).toHaveAccessibleName("Branch: From feature (local)");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
    branch: "feature",
    worktreePath: null,
    envMode: "worktree",
  });
});
