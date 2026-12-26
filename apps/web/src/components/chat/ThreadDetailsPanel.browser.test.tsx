import "~/index.css";

import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
<<<<<<< HEAD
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
  ThreadIssueLink,
  type ThreadPullRequestLink,
  type VcsRef,
} from "@t3tools/contracts";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import {
  deriveLatestContextWindowSnapshot,
  type ContextWindowSnapshot,
} from "@t3tools/client-runtime/state/context-window";
=======
import { AuthSourceControlWriteScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { VcsRef } from "@t3tools/contracts/git";
import { ThreadIssueLink } from "@t3tools/contracts/issue";
import type { ThreadPullRequestLink } from "@t3tools/contracts/threadPullRequest";
>>>>>>> upstream/main
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import "~/index.css";

const decodeIssueLink = Schema.decodeUnknownSync(ThreadIssueLink);
const SCRATCH_ROOT = "/home/user/.t3/scratch";

const state = vi.hoisted(() => ({
  workspaceRoot: "",
  folder: "",
  pullRequests: [] as unknown[],
  issues: [] as unknown[],
  configLoaded: true,
  configAtom: null as unknown,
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
  commitHook: Promise.withResolvers<{ createdBranch?: string }>(),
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
          issues: state.issues,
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
    useThreadIssueLinks: (() => state.issues) as never,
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
    useServerConfigEnvironmentIds: () =>
      new Set(state.configLoaded ? [EnvironmentId.make("environment")] : []),
  };
});
vi.mock(import("~/state/server"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: (() => state.configAtom) as never,
    },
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
    useEnvironmentScope: (_environmentId, scope) => scope === AuthSourceControlWriteScope,
    readEnvironmentScope: (_environmentId, scope) => scope === AuthSourceControlWriteScope,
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
    // Every commit waits for the hook, which rejects it.
    vcsActionManager: {
      ...actual.vcsActionManager,
      runStackedAction: () => ({
        label: "commit",
        run: (_registry, input) =>
          Effect.promise(() => state.commitHook.promise).pipe(
            Effect.tap((created) =>
              Effect.sync(() =>
                input.onProgress?.({
                  actionId: input.actionId,
                  cwd: state.folder,
                  action: input.action,
                  kind: "action_failed",
                  phase: "commit",
                  message: "Rejected by hook",
                  ...created,
                }),
              ),
            ),
            Effect.andThen(Effect.fail("Rejected by hook")),
          ),
      }),
    },
  };
});

import { render } from "../../../test/render";
import { selectThreadDiffPanelSelection, useDiffPanelStore } from "../../diffPanelStore";
import { selectActiveRightPanel, useRightPanelStore } from "../../rightPanelStore";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { ConfirmDialogHost } from "../ConfirmDialogHost";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
<<<<<<< HEAD
=======
import { useRightPanelStore } from "../../rightPanelStore";
import { GitActionsControl } from "../GitActionsControl";
>>>>>>> upstream/main
import { PopoverCreateHandle } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { ChatCanvasContext } from "./ChatCanvasContext";
import { resolveChatCanvasLayout } from "./chatCanvasLayout";
import { ThreadDetailsPanel } from "./ThreadDetailsPanel";
import { ThreadDetailsContext } from "./ThreadDetailsUsage";

const threadRef: ScopedThreadRef = {
  environmentId: EnvironmentId.make("environment"),
  threadId: ThreadId.make("thread"),
};
const container = { width: 1200, height: 800 };
const placement = { x: 908, y: 0, right: 12, width: 280, height: 400 } as const;

function setup(input: {
  workspaceRoot: string;
  folder: string;
  pullRequests?: ThreadPullRequestLink[];
  issues?: ThreadIssueLink[];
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
  workingTree?: { insertions: number; deletions: number; files?: readonly string[] };
  draftId?: DraftId;
}) {
  state.configLoaded = input.configLoaded ?? true;
  if (state.configAtom === null) {
    state.configAtom = Atom.make<unknown>(undefined);
  }
  appAtomRegistry.set(
    state.configAtom as Atom.Writable<unknown>,
    state.configLoaded
      ? {
          scratchWorkspaceRoot: SCRATCH_ROOT,
          environment: { capabilities: { pullRequests: true } },
          settings: {},
        }
      : undefined,
  );
  state.workspaceRoot = input.workspaceRoot;
  state.folder = input.folder;
  state.pullRequests = input.pullRequests ?? [];
  state.issues = input.issues ?? [];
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
          hasWorkingTreeChanges: input.workingTree !== undefined,
          workingTree: {
            rootPath: input.workspaceRoot,
            files: (input.workingTree?.files ?? []).map((path) => ({
              path,
              insertions: 1,
              deletions: 0,
            })),
            insertions: input.workingTree?.insertions ?? 0,
            deletions: input.workingTree?.deletions ?? 0,
          },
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
<<<<<<< HEAD
=======
  state.commitHook = Promise.withResolvers();
  useRightPanelStore.setState({ threadPanelVisibilityByThreadKey: {} });
>>>>>>> upstream/main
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
    <RegistryContext.Provider value={appAtomRegistry}>
      <ChatCanvasContext
        value={{
          container,
          lane: { padding: 48, minChatWidth: 640 },
          layout: resolveChatCanvasLayout({ container, preview: null }),
          previewKey: null,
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
          openIn={{ environmentId: threadRef.environmentId, cwd: null }}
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
            sources: [],
            contextWindow: fixture.contextWindow,
          }}
          taskList={null}
        />
      </ChatCanvasContext>
    </RegistryContext.Provider>
  );
}

it("shows the run context, Context, Outputs and a missing LibraOS Engine in a plain folder", async () => {
  using fixture = setup({ workspaceRoot: "/work/plain", folder: "/work/plain" });
  await using _screen = await render(<Panel fixture={fixture} />);
  await expect.element(page.getByLabelText(/^Run context:/)).toBeVisible();
  const context = page.getByRole("region", { name: "Context" });
  await expect.element(context.getByRole("heading", { name: "Context" })).toBeVisible();
  await expect.element(context.getByText("Not reported by this agent")).toBeVisible();
  const outputs = page.getByRole("region", { name: "Outputs" });
  await expect.element(outputs.getByRole("heading", { name: "Outputs" })).toBeVisible();
  await expect.element(outputs.getByText("No file changes recorded")).toBeVisible();
  for (const name of ["Background tasks", "LibraOS Engine workers"]) {
    const section = page.getByRole("region", { name });
    await expect.element(section.getByText("LibraOS Engine was not found.")).toBeVisible();
  }
  await expect.element(page.getByText(/finished/)).not.toBeInTheDocument();
  await expect.element(page.getByText("No workers running")).not.toBeInTheDocument();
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
  await expect.element(context.getByLabelText("Context: 25% used")).toBeVisible();
  await expect.element(context.getByText("25k / 100k")).toBeVisible();
  const outputs = page.getByRole("region", { name: "Outputs" });
  const rows = outputs.getByRole("button", { name: /^Open diff for / });
  await expect.element(rows).toHaveLength(8);
  await expect.element(rows.first()).toHaveAccessibleName("Open diff for latest.ts");
  await expect.element(rows.last()).toHaveAccessibleName("Open diff for src/Older.ts");

  await rows.last().click();
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, threadRef)).toBe("diff");
  expect(selectThreadDiffPanelSelection(useDiffPanelStore.getState(), threadRef)).toMatchObject({
    kind: "turn",
    turnId: olderRunId,
    filePath: "src/Older.ts",
  });

  await rows.first().click();
  expect(selectThreadDiffPanelSelection(useDiffPanelStore.getState(), threadRef)).toMatchObject({
    kind: "turn",
    turnId: latestRunId,
    filePath: "latest.ts",
  });

  await outputs.getByRole("button", { name: "Show all" }).click();
  expect(selectThreadDiffPanelSelection(useDiffPanelStore.getState(), threadRef)).toMatchObject({
    kind: "turn",
    turnId: latestRunId,
    filePath: null,
  });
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

it("names the Changes row's line counts in words for screen readers", async () => {
  using fixture = setup({
    workspaceRoot: "/work/repo",
    folder: "/work/repo",
    repo: {
      currentBranch: "feature",
      refs: [{ name: "feature", current: true, isDefault: false, worktreePath: "/work/repo" }],
    },
    workingTree: { insertions: 84, deletions: 2 },
  });

  await using _screen = await render(<Panel fixture={fixture} isGitRepo />);

  const changes = page.getByRole("button", { name: /^Changes/ });
  await expect.element(changes).toHaveAccessibleName(/84 additions, 2 deletions/);
});

it("keeps the message and left-out files of a commit that fails after you left the folder", async () => {
  const folder = "/work/failed-commit";
  const open = (currentBranch: string) =>
    setup({
      workspaceRoot: folder,
      folder,
      repo: { currentBranch, refs: [] },
      workingTree: { insertions: 2, deletions: 0, files: ["now.txt", "later.txt"] },
    });
  const openCommitDialog = async () => {
    await page.getByRole("button", { name: "Git action options" }).click();
    await page.getByRole("menuitem", { name: "Commit", exact: true }).click();
  };
  const gitActions = (
    <RegistryContext.Provider value={appAtomRegistry}>
      <GitActionsControl
        target={{ key: folder, cwd: folder, name: "repo" }}
        threadRef={threadRef}
      />
    </RegistryContext.Provider>
  );
  const message = page.getByPlaceholder("Leave empty to auto-generate");

  using _before = open("feature");
  await using screen = await render(gitActions);
  await openCommitDialog();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("checkbox", { name: "Include later.txt" }).click();
  await message.fill("Explain the change");
  await page.getByRole("button", { name: "Commit on new branch", exact: true }).click();
  await expect.element(message).not.toBeInTheDocument();

  using toast = vi.spyOn(toastManager, "add");
  const { commitHook } = state;
  await screen.unmount();
  commitHook.resolve({ createdBranch: "new" });
  await vi.waitFor(() => expect(toast).toHaveBeenCalled());

  using _after = open("new");
  await using _returned = await render(gitActions);
  await openCommitDialog();
  await expect.element(message).toHaveValue("Explain the change");
  await expect.element(page.getByText("Excluded", { exact: true })).toBeInTheDocument();

  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.element(message).not.toBeInTheDocument();
  await openCommitDialog();
  await expect.element(message).toHaveValue("");
});

it("lists a linked issue when the project root is not a repository", async () => {
  using fixture = setup({
    workspaceRoot: "/work/plain",
    folder: "/work/plain",
    issues: [
      decodeIssueLink({
        tracker: "jira",
        host: "example.atlassian.net",
        scope: "PROJ",
        key: "PROJ-7",
        projectId: "project",
        url: "https://example.atlassian.net/browse/PROJ-7",
        source: "agent",
        linkedAt: "2026-12-10T00:00:00.000Z",
        displayKey: "PROJ-7",
        title: "Linked from a plain folder",
      }),
    ],
  });

  await using _screen = await render(<Panel fixture={fixture} />);

  await expect
    .element(page.getByRole("link", { name: "Issue PROJ-7: Linked from a plain folder" }))
    .toBeInTheDocument();
});

it("gives screen readers the context row's details in its name, on an element with a role", async () => {
  await using _screen = await render(
    <ThreadDetailsContext
      usage={{
        usedTokens: 91_325,
        maxTokens: 1_000_000,
        usedPercentage: 9.1325,
        remainingTokens: 908_675,
        remainingPercentage: 90.8675,
        inputTokens: 91_273,
        cachedInputTokens: 90_810,
        outputTokens: 52,
        autoCompactThreshold: 967_000,
        updatedAt: "2026-12-24T00:00:00.000Z",
      }}
    />,
  );

  const row = page.getByLabelText(/^Context: 9% used/);
  // NVDA browse mode ignores the name of an element without a role.
  await expect.element(row).toHaveAttribute("role");
  await expect.element(row).toHaveAccessibleName(/cached.*output.*compact/i);
});
