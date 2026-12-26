import "~/index.css";

import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AgentdCommandError,
  type AgentdCloudEstimate,
  type AgentdCloudGitHubCheck,
  type AgentdCloudGitHubConnectResult,
  type AgentdCloudGitHubRefusal,
  type AgentdCloudKeyFileCheck,
  type AgentdCloudPlanState,
  type AgentdCloudRepos,
  type AgentdCloudSetup,
  type AgentdWorkspace,
  type AgentdStartTaskResult,
  type AgentdCheckProgram,
  type AgentdTaskDefaults,
  type AgentdTaskOther,
  type CustomGatewaySummary,
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentAuthorizationError,
  EnvironmentId,
  type ModelSelection,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  ProviderInstanceId,
  ThreadId,
  type ExecutionEnvironmentPlatformOs,
  type LibraosCloudRoute,
  type LibraosGatewayCredits,
  type LibraosGatewayOwnerCredits,
  type ServerProvider,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { hostRightPanel, selectActiveRightPanel, useRightPanelStore } from "~/rightPanelStore";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { makeThreadFixture } from "~/test-fixtures";
import { render, stubGlobal } from "../../../test/render";
import { ToastProvider } from "../ui/toast";
import { AgentdPageCloud } from "./AgentdPageCloud";
import { CloudWorkersSetup } from "./CloudWorkersSetup";
import { openStartTaskDialog, StartTaskDialogHost } from "./StartTaskDialog";
import { EMPTY_TASK_FIELDS, storedAcceptLength, TASK_ACCEPT_STORED_LIMIT } from "./startTask.logic";
import { TaskDraftCard } from "./TaskDraftCard";

const state = vi.hoisted(() => ({
  ssh: {
    supported: true,
    hosts: [] as Array<{
      name: string;
      user: string;
      host: string;
      port: number;
      lastConnect: string | null;
      refused: string | null;
    }>,
    modelMissing: {} as Record<string, string>,
  },
  start: vi.fn(),
  link: vi.fn(),
  retryStart: vi.fn(),
  configure: vi.fn(),
  account: null as { email: string; workspace: string } | null,
  signInStart: vi.fn(),
  signInWait: vi.fn(),
  signInCancel: vi.fn(),
  openSignInPage: vi.fn(),
  cloudRefresh: vi.fn(),
  github: null as AgentdCloudGitHubCheck | null,
  // Engine's `cloud repos` answers: "" for the whole list, else per search query.
  // server_outdated: a Next server from before the list, which also drops a chosen repository.
  repos: {} as Record<string, AgentdCloudRepos | { readonly state: "server_outdated" }>,
  reposAsked: [] as string[],
  githubConnect: vi.fn(),
  githubWait: vi.fn(),
  refresh: vi.fn(),
  branch: "feature/export",
  cloud: null as AgentdCloudSetup | null,
  others: [] as AgentdTaskOther[],
  defaults: { estimate: null, check: null } as AgentdTaskDefaults,
  gateway: false,
  worker: "opencode" as string | null,
  checks: [] as Array<{ id: string; status: string; detail: string | null; fix: string | null }>,
  dollarBudgets: null as boolean | null,
  maxWorkers: null as number | null,
  primary: null as EnvironmentId | null,
  os: "unknown" as ExecutionEnvironmentPlatformOs,
  cloudError: null as Error | null,
  keyFiles: {} as Record<string, AgentdCloudKeyFileCheck>,
  // Paths this connection may not check: it lacks filesystem read.
  keyFilesDenied: new Set<string>(),
  fixKeyFile: vi.fn(),
  planSetup: vi.fn(),
  tasks: vi.fn(),
  // The synced task list, as its subscription last answered.
  rows: [] as Array<{
    id: string;
    cloudState: string | null;
    runsOn?: string;
    workerRunning?: boolean;
  }>,
  rowListeners: new Set<() => void>(),
  // The thread is a draft not yet on the server.
  draft: false,
  identity: { name: "", email: "" },
  // The server's probe of a check's program, by check; absent for one it can run.
  probes: {} as Record<string, AgentdCheckProgram>,
  probesAsked: [] as Array<{ cwd: string | null; check: string }>,
  setGitIdentity: vi.fn(),
  // Console's balance with its route block; null reads as no Console balance.
  credits: null as LibraosGatewayCredits | null,
  creditsPending: false,
  connectionPending: false,
  // The LibraOS key lacks the budget scope, so Console refused the credits read.
  missingScope: false,
  // More of the checkout's Git status: its local and unpushed changes.
  git: {} as Record<string, unknown>,
  // Engine's `cloud estimate` per tool; null for none (below its floor, older Engine, no answer).
  cloudEstimates: {} as Partial<Record<"claude" | "codex", AgentdCloudEstimate | null>>,
  estimatesAsked: [] as string[],
  // Engine's `workspace list --json`, as the Run on picker reads it.
  workspaces: [] as AgentdWorkspace[],
  // Next's default agent and model in Settings, on the task's server.
  modelSelection: null as ModelSelection | null,
  // The session's model entries on the task's server: the source and sign-in each bills.
  providers: [] as Array<Pick<ServerProvider, "instanceId" | "auth">>,
  // The session's thread when not the default fixture, and the server's custom gateways.
  thread: null as typeof thread | null,
  gateways: [] as CustomGatewaySummary[],
  // The task's server is a Cloud workspace connected as a machine.
  onCloud: false,
}));

vi.mock("~/hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/hooks/useSettings")>();
  const { DEFAULT_SERVER_SETTINGS } = await import("@t3tools/contracts");
  return {
    ...actual,
    useEnvironmentSettings: (_environmentId: unknown, selector?: (settings: never) => unknown) => {
      const settings = { ...DEFAULT_SERVER_SETTINGS, defaultModelSelection: state.modelSelection };
      return selector ? selector(settings as never) : settings;
    },
  };
});

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const { useReducer, useState, useSyncExternalStore } = await import("react");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      startTask: { permissionAtom: () => allowed },
      linkThreadTask: { label: "link-thread-task" },
      retryStart: { permissionAtom: () => allowed },
      cloudConfigure: { permissionAtom: () => allowed, label: "cloud-configure" },
      cloudGitHubConnect: { permissionAtom: () => allowed, label: "github-connect" },
      cloudGitHubWait: { label: "github-wait" },
      cloudKeyFileFix: { permissionAtom: () => allowed },
      cloudPlanSetup: { permissionAtom: () => allowed },
      setGitIdentity: { permissionAtom: () => allowed },
      connectAgent: { permissionAtom: () => allowed },
    },
    // The LibraOS sign-in behind a Gateway model entry: nothing read here.
    useAgentdCloudBalance: () => ({
      environmentId: null,
      data: null,
      dataUpdatedAt: 0,
      isPending: false,
    }),
    useAgentdStatus: () => ({
      data: {
        setUp: true,
        ok: true,
        checks: state.checks,
        defaultWorker: state.worker,
        dollarBudgets: state.dollarBudgets,
        maxWorkers: state.maxWorkers,
      },
      failure: null,
      error: null,
    }),
    useAgentdTaskDefaults: () => ({ data: state.defaults }),
    useAgentdSshHosts: () => ({ data: state.ssh }),
    useAgentdCheckProgram: (cwd: string | null, check: string) => {
      if (cwd !== null && check !== "") state.probesAsked.push({ cwd, check });
      return { data: cwd === null || check === "" ? null : (state.probes[check] ?? null) };
    },
    useAgentdGitIdentity: (cwd: string | null) => {
      // A refresh reads the identity again, as the real query does.
      const [, refresh] = useReducer((n: number) => n + 1, 0);
      return { data: cwd === null ? null : state.identity, isPending: false, refresh };
    },
    useAgentdCloudSetup: (cwd: string | null) => ({
      data: cwd && state.cloudError === null ? state.cloud : null,
      error: state.cloudError,
      refresh: state.cloudRefresh,
    }),
    useAgentdCloudGitHub: (_cwd: string | null, environmentId: EnvironmentId | null) => {
      const [dataUpdatedAt, refresh] = useReducer((value: number) => value + 1, 1);
      return {
        data: environmentId === null ? null : state.github,
        error: null,
        isPending: false,
        dataUpdatedAt,
        refresh,
      };
    },
    useAgentdCloudRepos: (query: string | null, environmentId: EnvironmentId | null) => {
      const [dataUpdatedAt, refresh] = useReducer((n: number) => n + 1, 1);
      if (query !== null && environmentId !== null) state.reposAsked.push(query);
      return {
        data: query === null || environmentId === null ? null : (state.repos[query] ?? null),
        error: null,
        dataUpdatedAt,
        refresh,
      };
    },
    useAgentdCloudEstimate: (tool: "claude" | "codex" | null) => {
      if (tool !== null) state.estimatesAsked.push(tool);
      return { data: tool === null ? null : (state.cloudEstimates[tool] ?? null), error: null };
    },
    useAgentdCloudKeyFile: (path: string | null) => {
      // As the real query, an answer stays until a refresh reads the file again: a test that
      // changes the file before Check again must not see it on an unrelated re-render.
      const read = () => ({
        path,
        denied: path !== null && state.keyFilesDenied.has(path),
        file: path === null ? null : (state.keyFiles[path] ?? null),
      });
      const [answer, setAnswer] = useState(read);
      const current = answer.path === path ? answer : read();
      if (current !== answer) setAnswer(current);
      const refresh = () => setAnswer(read());
      const denied = current.denied;
      return {
        data: path === null || denied ? null : current.file,
        error: denied ? "This connection requires filesystem:read." : null,
        failure: denied
          ? new EnvironmentAuthorizationError({
              message: "This connection requires filesystem:read.",
              requiredScope: "filesystem:read",
            })
          : null,
        refresh,
      };
    },
    useAgentdCommands: () => ({
      cloudKeyFileFix: state.fixKeyFile,
      cloudPlanSetup: state.planSetup,
      retryStart: state.retryStart,
      setGitIdentity: state.setGitIdentity,
    }),
    useAgentdCloudAccount: () => ({
      data: state.cloud,
      error: null,
      refresh: state.cloudRefresh,
    }),
    useAgentdTaskOthers: () => ({ data: state.others, isPending: false, isSuccess: true }),
    useAgentdWorkspaces: () => ({
      data: { state: "listed", workspaces: state.workspaces },
      refresh: () => {},
    }),
    useAgentdTasks: (environmentId: EnvironmentId | null) => {
      // A null target subscribes to nothing, as the real query.
      if (environmentId !== null) state.tasks(environmentId);
      const data = useSyncExternalStore(
        (listener) => {
          state.rowListeners.add(listener);
          return () => state.rowListeners.delete(listener);
        },
        () => state.rows,
      );
      return { data };
    },
  };
});
vi.mock("./cloudWorkers", () => ({
  useCloudWorkspaceMachine: (environmentId: EnvironmentId | null) =>
    state.onCloud && environmentId !== null
      ? { engine: "engine", environmentId, name: "cloud" }
      : null,
  useCloudWorkers: () => ({ allowed: true, setup: null, run: async () => {} }),
}));
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosGatewayConnected: () => state.gateway,
  useGatewayEnvironment: () => null,
  useLibraosGateway: () => ({ data: { account: state.account } }),
  useLibraosGatewayCommands: () => ({
    canChange: true,
    signInStart: state.signInStart,
    signInWait: state.signInWait,
    signInCancel: state.signInCancel,
  }),
  openLibraosSignInPage: state.openSignInPage,
  useLibraosCredits: () => ({
    environmentId: null,
    connected: state.credits !== null || state.missingScope || state.creditsPending,
    data: state.credits,
    missingScope: state.missingScope,
    error: state.missingScope ? "no budget scope" : null,
    isPending: state.creditsPending,
    isConnectionPending: state.connectionPending,
    refresh: () => {},
  }),
  useLibraosPlans: () => ({ environmentId: null, connected: false, data: null }),
  useBuyLibraosCredits: () => ({
    canBuy: false,
    buy: () => Promise.resolve(),
    buying: null,
    error: null,
    opened: null,
  }),
}));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/environments")>()),
  usePrimaryEnvironmentId: () => state.primary,
  useEnvironmentProviders: () => new Map([[thread.environmentId, state.providers]]),
  useEnvironment: () => ({
    serverConfig: { environment: { platform: { os: state.os } } },
  }),
}));
vi.mock("~/state/entities", () => ({
  useQuietThreadShell: () => (state.draft ? null : (state.thread ?? thread)),
  useProject: (ref: unknown) => (ref ? { workspaceRoot: "/repo" } : null),
  useThreadProjection: () => null,
}));
vi.mock("~/state/threads", () => ({ threadEnvironment: { startTurn: {} } }));
vi.mock("~/state/vcs", () => ({
  vcsEnvironment: { refreshLocalStatusForPicker: state.refresh, status: () => null },
}));
vi.mock("~/state/query", () => ({
  useEnvironmentQuery: () => ({
    data: { isRepo: true, refName: state.branch, ...state.git, gateways: state.gateways },
    error: null,
  }),
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => {
    if (command === state.refresh) return state.refresh;
    switch ((command as { label?: string }).label) {
      case "cloud-configure":
        return state.configure;
      case "github-connect":
        return state.githubConnect;
      case "github-wait":
        return state.githubWait;
      case "link-thread-task":
        return state.link;
      default:
        return state.start;
    }
  },
}));

const thread = makeThreadFixture({ worktreePath: "/repo/worktrees/export" });
const threadRef = scopeThreadRef(thread.environmentId, thread.id);
const parentRef = scopeThreadRef(thread.environmentId, ThreadId.make("parent-thread"));

function setup(
  branch: string,
  open: boolean | typeof drafted = true,
  settings: Partial<typeof DEFAULT_CLIENT_SETTINGS> = {},
) {
  // Remembered key paths are read back from storage: an earlier test's must not leak in.
  localStorage.clear();
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, ...settings });
  state.branch = branch;
  state.cloud = null;
  state.github = null;
  state.repos = {};
  state.reposAsked = [];
  state.githubConnect.mockReset();
  state.githubWait.mockReset();
  state.others = [];
  state.defaults = { estimate: null, check: null };
  state.ssh = { supported: true, hosts: [], modelMissing: {} };
  state.gateway = false;
  state.account = null;
  state.signInStart.mockReset();
  state.signInWait.mockReset();
  state.signInCancel.mockReset();
  state.primary = null;
  state.os = "unknown";
  state.worker = "opencode";
  state.checks = [];
  state.cloudError = null;
  state.keyFiles = {};
  state.keyFilesDenied = new Set();
  state.fixKeyFile.mockReset();
  state.planSetup.mockReset();
  state.tasks.mockReset();
  state.rows = [];
  state.rowListeners.clear();
  state.dollarBudgets = null;
  state.maxWorkers = null;
  state.draft = false;
  state.identity = { name: "Ada Lovelace", email: "ada@example.com" };
  state.probes = {};
  state.probesAsked = [];
  state.credits = null;
  state.creditsPending = false;
  state.connectionPending = false;
  state.missingScope = false;
  state.git = {};
  state.cloudEstimates = {};
  state.estimatesAsked = [];
  state.workspaces = [];
  state.onCloud = false;
  state.modelSelection = null;
  state.providers = [];
  state.thread = null;
  state.gateways = [];
  state.setGitIdentity.mockReset();
  useComposerDraftStore.setState({ draftThreadsByThreadKey: {} });
  state.start.mockReset();
  state.link.mockReset().mockResolvedValue(AsyncResult.success({}));
  state.retryStart.mockReset();
  state.configure.mockReset();
  state.cloudRefresh.mockReset();
  state.refresh
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ isRepo: true, refName: branch }));
  useRightPanelStore.setState({ byThreadKey: {} });
  if (open === true) openStartTaskDialog(threadRef);
  else if (open !== false) openStartTaskDialog(threadRef, open);
}

const drafted = {
  ...EMPTY_TASK_FIELDS,
  goal: "Fix export",
  accept: "Keeps the row order",
  check: "pnpm test",
  size: "small" as const,
};
const estimate = { type: "small" as const, low: 1.78, median: 3.11, high: 4.98, jobs: 146 };

function renderDialog() {
  return render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
}

async function fillTask() {
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await userEvent.fill(page.getByLabelText("Budget"), "30m,$2");
}

it("switches between Pi and the existing workers and sends only supported Pi task fields", async () => {
  setup("feature/export");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await fillTask();
  const worker = page.getByRole("combobox", { name: "Worker", exact: true });
  await worker.click();
  await page.getByRole("option", { name: "Pi", exact: true }).click();
  await expect.element(page.getByText(/Pi has no sandbox/)).toBeVisible();
  for (const name of ["Sandbox", "Command rules", "Resume"]) {
    await expect.element(page.getByLabelText(name, { exact: true })).not.toBeInTheDocument();
  }
  await worker.click();
  await page.getByRole("option", { name: "Codex", exact: true }).click();
  await expect.element(page.getByText(/Pi has no sandbox/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/Codex supports a sandbox/)).toBeVisible();
  await worker.click();
  await page.getByRole("option", { name: "Pi", exact: true }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: "pnpm test",
      worker: "pi",
      budget: "30m,$2",
      issue: null,
    },
  });
  // The thread it was handed from shows the task's card and hears when it ends.
  expect(state.link).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: { id: "hof-123abc", threadId: thread.id },
  });
});

it("shows what is missing, displays a refusal in full, and opens the tasks pane on success", async () => {
  setup("feature/export");
  state.others = [{ person: "Bob", work: "acme/app#42", activity: null, paths: ["src/export.ts"] }];
  const refusal = "Task refused: worker is not connected.\n  Run setup and try again.";
  state.start
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new AgentdCommandError({ message: refusal, notSetUp: false })),
      ),
    )
    .mockResolvedValueOnce(
      AsyncResult.success({
        id: "hof-123abc",
        started: true,
        note: null,
      } satisfies AgentdStartTaskResult),
    );
  await using _screen = await renderDialog();
  using _host = { [Symbol.dispose]: hostRightPanel(threadRef, parentRef) };
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(start).toBeDisabled();
  await expect
    .element(page.getByRole("checkbox", { name: "Run in the cloud" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText("Enter a goal.")).toBeVisible();
  await expect.element(page.getByText("Enter a check command.")).toBeVisible();
  await expect.element(page.getByLabelText("Budget")).toHaveValue("60m,$5");
  await expect
    .element(page.getByRole("combobox", { name: "Worker" }))
    .toHaveTextContent("opencode");
  await expect
    .element(page.getByLabelText("Working directory"))
    .toHaveValue("/repo/worktrees/export");
  // agentd named no worker limit: no usage line.
  await expect.element(page.getByText(/Local workers/)).not.toBeInTheDocument();

  await fillTask();
  const notice = page.getByRole("status").filter({ hasText: "Others are working here" });
  await expect.element(notice.getByText("Bob: acme/app#42")).toBeVisible();
  await expect.element(notice.getByText("src/export.ts")).toBeVisible();
  await start.click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  expect(page.getByRole("alert").element().textContent).toBe(refusal);
  expect(state.start).toHaveBeenCalledTimes(1);
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, parentRef)).toBeNull();

  await start.click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(selectActiveRightPanel(useRightPanelStore.getState().byThreadKey, parentRef)).toBe(
    "background-tasks",
  );
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: "pnpm test",
      worker: "opencode",
      budget: "30m,$2",
      issue: null,
    },
  });
});

it("asks for a missing Git name or email, sets them, then allows Start", async () => {
  setup("feature/export", drafted);
  state.identity = { name: "Ada Lovelace", email: "" };
  state.setGitIdentity.mockImplementation(
    async ({ input }: { input: { name: string; email: string } }) => {
      state.identity = input;
      return AsyncResult.success({});
    },
  );
  await using _screen = await renderDialog();
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect
    .element(
      page.getByText(
        "Git has no name or email on this computer, so a worker can’t commit its work.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText("Still needed: Git name and email")).toBeVisible();
  await expect.element(start).toBeDisabled();
  await expect.element(page.getByLabelText("Your name")).toHaveValue("Ada Lovelace");

  await userEvent.fill(page.getByLabelText("Your email"), "ada@example.com");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(start).toBeEnabled();
  await expect.element(page.getByLabelText("Your email")).not.toBeInTheDocument();
  expect(state.setGitIdentity).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: { name: "Ada Lovelace", email: "ada@example.com" },
  });
});

it("starts no worker in a Cloud workspace that lacks a Git identity, optional as it is there", async () => {
  setup("feature/export", drafted);
  state.onCloud = true;
  state.identity = { name: "", email: "" };
  state.checks = [
    {
      id: "git",
      status: "fail",
      detail: "git has no user.name or user.email; a worker's commit would fail",
      fix: "git config --global",
    },
  ];
  await using _screen = await renderDialog();
  await expect
    .element(
      page.getByText(
        "Background workers in your cloud workspace need a Git name and email; chats don’t.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText("Still needed: Git name and email")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await expect.element(page.getByLabelText("Your name")).toBeVisible();
});

it("starts nothing while the worker is not signed in, and names the sign-in and its fix", async () => {
  setup("feature/export", drafted);
  state.worker = "claude";
  state.checks = [
    {
      id: "claude-login",
      status: "fail",
      detail: "not logged in, and neither is codex",
      fix: "claude auth login",
    },
  ];
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("Claude Code is not signed in: not logged in, and neither is codex"))
    .toBeVisible();
  await expect.element(page.getByText("claude auth login")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();

  // A turn's Run locally opens the same dialog, so the same check holds it.
  openStartTaskDialog(
    threadRef,
    { ...EMPTY_TASK_FIELDS, goal: "Update the docs" },
    { runOn: "local", suggestCheck: true },
  );
  await expect.element(page.getByText("Update the docs").first()).toBeVisible();
  await expect
    .element(page.getByText("Claude Code is not signed in: not logged in, and neither is codex"))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  expect(state.start).not.toHaveBeenCalled();
});

it("asks before a Claude worker runs in an untrusted folder, and starts only on Trust", async () => {
  setup("feature/export");
  state.worker = "claude";
  const untrusted = AsyncResult.failure(
    Cause.fail(
      new AgentdCommandError({
        message: "Claude Code hasn’t been allowed to work in /repo yet.",
        notSetUp: false,
        untrustedFolder: "/repo",
      }),
    ),
  );
  state.start
    .mockResolvedValueOnce(untrusted)
    .mockResolvedValueOnce(untrusted)
    .mockResolvedValueOnce(
      AsyncResult.success({
        id: "hof-123abc",
        started: true,
        note: null,
      } satisfies AgentdStartTaskResult),
    );
  await using _screen = await renderDialog();
  await fillTask();
  const start = page.getByRole("button", { name: "Start", exact: true });
  const question = page.getByRole("alertdialog");

  await start.click();
  await expect.element(question.getByText("Let Claude Code work in /repo?")).toBeVisible();
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect.element(question).not.toBeInTheDocument();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  expect(state.start).toHaveBeenCalledTimes(1);

  await start.click();
  await question.getByRole("button", { name: "Trust folder" }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledTimes(3);
  expect(state.start.mock.calls[1]![0].input).not.toHaveProperty("trustClaudeFolder");
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ worker: "claude", trustClaudeFolder: true }),
  });
});

it("retries a task agentd offered but didn't dispatch as the same task, never offering it again", async () => {
  setup("feature/export");
  const offered = (note: string) =>
    AsyncResult.success({ id: "hof-123abc", started: false, note } satisfies AgentdStartTaskResult);
  state.start.mockResolvedValueOnce(offered("Worker is not connected."));
  state.retryStart
    .mockResolvedValueOnce(offered("Worker is still not connected."))
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new AgentdCommandError({ message: "agentd is not running.", notSetUp: false })),
      ),
    )
    .mockResolvedValueOnce(
      AsyncResult.success({
        id: "hof-123abc",
        started: true,
        note: null,
      } satisfies AgentdStartTaskResult),
    );
  await using _screen = await renderDialog();
  await fillTask();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const alert = page.getByRole("alert");
  await expect
    .element(alert.getByText("Task hof-123abc was offered but did not start."))
    .toBeVisible();
  await expect.element(alert.getByText("Worker is not connected.")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Start", exact: true }))
    .not.toBeInTheDocument();
  const retry = page.getByRole("button", { name: "Retry" });
  await expect.element(retry).toBeEnabled();
  expect(retry.element().previousElementSibling?.textContent).toBe("Close");

  await retry.click();
  await expect.element(alert.getByText("Worker is still not connected.")).toBeVisible();
  await retry.click();
  await expect.element(alert.getByText("agentd is not running.")).toBeVisible();
  await expect
    .element(alert.getByText("Task hof-123abc was offered but did not start."))
    .toBeVisible();
  await retry.click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(state.start).toHaveBeenCalledTimes(1);
  expect(state.retryStart.mock.calls).toEqual(
    Array.from({ length: 3 }, () => [
      {
        environmentId: thread.environmentId,
        input: { id: "hof-123abc", worker: "opencode", action: "queued" },
      },
    ]),
  );
});

it("shows local workers running against agentd's limit, and where each choice runs", async () => {
  setup("main");
  state.cloud = {
    supported: true,
    project: "fork-owner/export",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.maxWorkers = 2;
  state.rows = [
    { id: "hof-local1", cloudState: null, runsOn: "local", workerRunning: true },
    { id: "hof-local2", cloudState: null, runsOn: "local", workerRunning: false },
    { id: "hof-team01", cloudState: null, runsOn: "team", workerRunning: true },
    { id: "hof-cloud1", cloudState: "running", runsOn: "cloud", workerRunning: true },
  ];
  await using _screen = await renderDialog();
  const local = page.getByText("Runs on this computer and uses its resources.");
  const remote = page.getByText("Runs on a remote cloud machine and uses its resources.");
  await expect.element(page.getByText("Local workers: 1 of 2 running")).toBeVisible();
  await expect.element(local).toBeVisible();
  await expect.element(remote).not.toBeInTheDocument();

  state.rows = [
    ...state.rows,
    { id: "hof-local3", cloudState: null, runsOn: "local", workerRunning: true },
  ];
  for (const listener of state.rowListeners) listener();
  await expect.element(page.getByText("Local workers: 2 of 2 running")).toBeVisible();

  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(remote).toBeVisible();
  await expect.element(local).not.toBeInTheDocument();
  await expect.element(page.getByText(/Local workers/)).not.toBeInTheDocument();
});

const WORKSPACE: AgentdWorkspace = {
  name: "dev",
  state: "saved",
  repo: "fork-owner/export",
  problem: null,
  spentToday: null,
  spentMonth: null,
  limitPerDay: 20,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: true,
};

it("runs a task in a workspace from Run on, without this checkout's branch gate", async () => {
  setup("main");
  state.cloud = {
    supported: false,
    project: "fork-owner/export",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.workspaces = [WORKSPACE, { ...WORKSPACE, name: "elsewhere", localKey: false }];
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-777aaa", started: true, note: null, workspace: "dev" }),
  );
  await using _screen = await renderDialog();
  await fillTask();
  const runOn = page.getByRole("combobox", { name: "Run on" });
  await runOn.click();
  // Only a workspace this computer holds the key of; no Cloud Workers here.
  await expect
    .element(page.getByRole("option", { name: "Workspace elsewhere" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByRole("option", { name: "Cloud Workers" })).not.toBeInTheDocument();
  await page.getByRole("option", { name: "Workspace dev (saved: Start wakes it)" }).click();
  await expect.element(page.getByText(/Runs in workspace dev/)).toBeVisible();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: "pnpm test",
      worker: "opencode",
      budget: "30m,$2",
      issue: null,
      workspace: "dev",
      repository: "fork-owner/export",
      idem: expect.stringMatching(/^next-[0-9a-f-]{36}$/),
    },
  });
  // The local branch is main, which a task here may not start from.
  expect(state.refresh).not.toHaveBeenCalled();
});

it("starts a workspace task past this machine's worker checks, without its local lines", async () => {
  setup("feature/export");
  state.cloud = {
    supported: false,
    project: "fork-owner/export",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.worker = "claude";
  state.checks = [
    { id: "pi-mcp", status: "fail", detail: "pi not registered", fix: "libraos-core connect pi" },
    {
      id: "claude-mcp",
      status: "fail",
      detail: "not registered",
      fix: "libraos-core connect claude",
    },
    { id: "claude-login", status: "fail", detail: "not logged in", fix: "claude auth login" },
  ];
  state.dollarBudgets = false;
  state.maxWorkers = 4;
  state.workspaces = [{ ...WORKSPACE, state: "running" }];
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-777aaa", started: true, note: null, workspace: "dev" }),
  );
  await using _screen = await renderDialog();
  const start = page.getByRole("button", { name: "Start", exact: true });
  // Here, the Claude worker's own check blocks and says so beside Start; Pi's is not its concern.
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await expect.element(page.getByText(/claude-mcp is failing/)).toBeVisible();
  await expect.element(page.getByText(/pi-mcp is failing/)).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Still needed: a fix for LibraOS Engine’s “not registered”"))
    .toBeVisible();
  await expect.element(page.getByText("Local workers: 0 of 4 running")).toBeVisible();
  await expect.element(start).toBeDisabled();

  await page.getByRole("combobox", { name: "Run on" }).click();
  await page.getByRole("option", { name: "Workspace dev" }).click();
  await expect.element(page.getByText(/Runs in workspace dev/)).toBeVisible();
  await expect.element(start).toBeEnabled();
  for (const local of [
    /claude-mcp is failing/,
    /pi-mcp is failing/,
    /not signed in/,
    /Still needed/,
    /Local workers/,
    /no model prices/,
  ])
    await expect.element(page.getByText(local)).not.toBeInTheDocument();
  await start.click();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ workspace: "dev", worker: "claude", budget: "60m" }),
  });
});

it("says why Start is off when a check this machine's Engine needs fails", async () => {
  setup("feature/export");
  state.checks = [{ id: "config", status: "fail", detail: "no config.toml", fix: null }];
  await using _screen = await renderDialog();
  await fillTask();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await expect
    .element(page.getByText("Still needed: a fix for LibraOS Engine’s “no config.toml”"))
    .toBeVisible();
});

it("offers Cloud Workers in Run on only once they're set up on this machine", async () => {
  setup("feature/export");
  state.cloud = {
    supported: true,
    project: "fork-owner/export",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: "setup",
  };
  state.workspaces = [{ ...WORKSPACE, state: "running" }];
  await using _screen = await renderDialog();
  await page.getByRole("combobox", { name: "Run on" }).click();
  await expect
    .element(page.getByRole("option", { name: "Cloud Workers (not set up on this machine)" }))
    .toHaveAttribute("aria-disabled", "true");
  await expect.element(page.getByRole("option", { name: "Workspace dev" })).toBeVisible();
});

it("starts a task in a workspace with the agent from your settings, which the person can change", async () => {
  setup("main");
  state.cloud = {
    supported: false,
    project: "fork-owner/export",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.workspaces = [WORKSPACE];
  state.modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-777aaa", started: true, note: null, workspace: "dev" }),
  );
  await using _screen = await renderDialog();
  await fillTask();
  await page.getByRole("combobox", { name: "Run on" }).click();
  await page.getByRole("option", { name: "Workspace dev (saved: Start wakes it)" }).click();
  const worker = page.getByRole("combobox", { name: "Worker", exact: true });
  await expect.element(worker).toHaveTextContent("Codex");
  const fromSettings = page.getByText("From your settings. You can pick another for this task.");
  await expect.element(fromSettings).toBeVisible();
  await worker.click();
  await page.getByRole("option", { name: "Claude Code", exact: true }).click();
  await expect.element(fromSettings).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ worker: "claude", workspace: "dev" }),
  });
});

it("keeps LibraOS Engine's default worker for a task on this computer", async () => {
  setup("feature/export");
  state.modelSelection = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" };
  await using _screen = await renderDialog();
  await expect
    .element(page.getByRole("combobox", { name: "Worker", exact: true }))
    .toHaveTextContent("opencode");
  await expect.element(page.getByText(/From your settings/)).not.toBeInTheDocument();
});

it("sends the same request key when Start is pressed again, and a new one for a changed task", async () => {
  setup("main");
  state.cloud = {
    supported: false,
    project: "fork-owner/export",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.workspaces = [WORKSPACE];
  // The connection ended after the command was sent: the task may exist in the workspace.
  state.start.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(new AgentdCommandError({ message: "connection lost", notSetUp: false })),
    ),
  );
  await using _screen = await renderDialog();
  await fillTask();
  await page.getByRole("combobox", { name: "Run on" }).click();
  await page.getByRole("option", { name: "Workspace dev (saved: Start wakes it)" }).click();
  const start = page.getByRole("button", { name: "Start", exact: true });
  await start.click();
  await expect.poll(() => state.start.mock.calls.length).toBe(1);
  await start.click();
  await expect.poll(() => state.start.mock.calls.length).toBe(2);
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export and import");
  await start.click();
  await expect.poll(() => state.start.mock.calls.length).toBe(3);
  const keys = state.start.mock.calls.map(([{ input }]) => input.idem);
  expect(keys[1]).toBe(keys[0]);
  expect(keys[2]).not.toBe(keys[0]);
});

it("keeps the Run in the cloud checkbox while there is no workspace", async () => {
  setup("feature/export");
  state.cloud = {
    supported: true,
    project: "fork-owner/export",
    balanceUsd: 10,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  await using _screen = await renderDialog();
  await expect.element(page.getByRole("checkbox", { name: "Run in the cloud" })).toBeVisible();
  await expect.element(page.getByRole("combobox", { name: "Run on" })).not.toBeInTheDocument();
});

it("says a task runs on this computer when agentd has no Cloud Workers", async () => {
  setup("main");
  state.cloud = {
    supported: false,
    project: "fork-owner/export",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.maxWorkers = 2;
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("Runs on this computer and uses its resources."))
    .toBeVisible();
  await expect
    .element(page.getByRole("checkbox", { name: "Run in the cloud" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText("Local workers: 0 of 2 running")).toBeVisible();
});

it("starts a cloud task with a dollar cap and a provider key path, without the local branch gate", async () => {
  setup("main");
  state.cloud = {
    supported: true,
    project: "fork-owner/export",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  const option = page.getByRole("checkbox", { name: "Run in the cloud" });
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(option).not.toBeChecked();
  await option.click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await expect.element(page.getByText("Available LibraOS credit: $20.00")).toBeVisible();
  await expect
    .element(page.getByText("Worker time and inference are both billed to LibraOS credits."))
    .toBeVisible();
  await expect.element(page.getByLabelText("Dollar cap (USD)")).toHaveValue("5");
  await expect.element(page.getByLabelText("Time limit in minutes (optional)")).toHaveValue("60");
  await expect.element(start).toBeEnabled();
  await userEvent.fill(page.getByLabelText("Dollar cap (USD)"), "2.50");

  await page.getByRole("combobox", { name: "Model access" }).click();
  await page.getByRole("option", { name: "Your API key" }).click();
  const keyPath = page.getByLabelText("Anthropic key file path");
  const openai = page.getByLabelText("OpenAI key file path");
  await userEvent.fill(openai, "/private/openai.key");
  for (const value of ["sk-example/with-separator", "sk-ant-example", "x".repeat(31)]) {
    await userEvent.fill(keyPath, value);
    await expect.element(keyPath).toHaveAttribute("aria-invalid", "true");
    await expect
      .element(
        page.getByText("This looks like the key itself. Save it in a file and choose that file."),
      )
      .toBeVisible();
    await expect.element(start).toBeDisabled();
    expect(state.start).not.toHaveBeenCalled();
  }
  await userEvent.fill(openai, "");
  state.keyFiles["/private/key file"] = {
    provider: "anthropic",
    readable: true,
    openToOthers: false,
  };
  await userEvent.fill(keyPath, "/private/key file");
  await expect.element(page.getByText(/Your provider bills inference separately/)).toBeVisible();
  await start.click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.refresh).not.toHaveBeenCalled();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: null,
      cloud: { budget: "60m,$2.50", modelAccess: "byok", anthropicKeyFile: "/private/key file" },
    },
  });
});

function setupSessionEntry(auth: ServerProvider["auth"]) {
  setup("main");
  state.cloud = {
    supported: true,
    project: "fork-owner/export",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.providers = [{ instanceId: thread.modelSelection.instanceId, auth }];
}

it("takes the session's own-key model entry as the cloud task's route", async () => {
  setupSessionEntry({ status: "authenticated", type: "apiKey" });
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  // Signed in to LibraOS, yet the session's own key is the route.
  await expect
    .element(page.getByRole("combobox", { name: "Model access" }))
    .toHaveTextContent("Your API key");
  await expect.element(page.getByLabelText("Anthropic key file path")).toBeVisible();
  await expect
    .element(page.getByText(/that sign-in stays on this computer/))
    .not.toBeInTheDocument();
});

it("runs a session on a custom gateway on that gateway, and refuses one a cloud worker can't reach", async () => {
  setupSessionEntry({ status: "unknown" });
  const instanceId = ProviderInstanceId.make("gw-acme-codex");
  state.thread = { ...thread, modelSelection: { instanceId, model: "gpt-5.5" } };
  state.providers = [{ instanceId, auth: { status: "unknown" } }];
  const acme = {
    id: "acme",
    name: "Acme",
    url: "https://gateway.example.com/v1",
    format: "openai" as const,
    hasKey: true,
    modelCount: 1,
    models: ["gpt-5.5"],
    hiddenModels: [],
    mediaModels: [],
    agents: [],
  };
  state.gateways = [acme];
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  {
    await using _screen = await renderDialog();
    await fillTask();
    await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
    await expect
      .element(page.getByRole("combobox", { name: "Model access" }))
      .toHaveTextContent("Your gateway (Acme)");
    await expect.element(page.getByText(/uses Acme with its key from this computer/)).toBeVisible();
    await expect.element(page.getByLabelText("OpenAI key file path")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    const sent = state.start.mock.lastCall?.[0]?.input;
    expect(sent?.cloud).toMatchObject({ modelAccess: "byok", gateway: "acme" });
    expect(sent?.cloud).not.toHaveProperty("openaiKeyFile");
    expect(sent?.cloud).not.toHaveProperty("anthropicKeyFile");
  }

  state.start.mockClear();
  state.gateways = [{ ...acme, url: "https://gateway.example.com:8443/v1" }];
  openStartTaskDialog(threadRef);
  await using _screen = await renderDialog();
  await fillTask();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByText(/Acme isn’t on port 443/)).toBeVisible();
  await expect
    .element(page.getByText("A cloud worker can’t use Acme.", { exact: false }))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
});

it("keeps the session's subscription sign-in here and says why the cloud task uses another", async () => {
  setupSessionEntry({ status: "authenticated", label: "Claude Max subscription" });
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByRole("combobox", { name: "Model access" }))
    .toHaveTextContent("LibraOS");
  await expect.element(page.getByText(/that sign-in stays on this computer/)).toBeVisible();
});

it("warns that a cloud task cannot open an issue or a pull request, and offers this computer", async () => {
  setup("main");
  state.cloud = {
    supported: true,
    project: "fork-owner/export",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  await using _screen = await renderDialog();
  const option = page.getByRole("checkbox", { name: "Run in the cloud" });
  const here = page.getByRole("button", { name: "Run on this computer" });
  await option.click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await expect.element(page.getByText("Available LibraOS credit: $20.00")).toBeVisible();
  await expect.element(here).not.toBeInTheDocument();
  await userEvent.fill(page.getByLabelText("Goal"), "Reply to the review on PR #12");
  await here.click();
  await expect.element(option).not.toBeChecked();
});

it("fills where and with what budget a task runs from Settings → Workers", async () => {
  setup("feature/export", true, { agentdDefaultBudget: "45m,$3" });
  {
    await using _screen = await renderDialog();
    await expect.element(page.getByLabelText("Budget")).toHaveValue("45m,$3");
    await page.getByRole("button", { name: "Cancel" }).click();
  }

  setup("feature/export", true, { agentdDefaultBudget: "45m,$3", agentdRunTasksOn: "cloud" });
  state.cloud = {
    supported: true,
    project: "acme/app",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  await using _screen = await renderDialog();
  const option = page.getByRole("checkbox", { name: "Run in the cloud" });
  await expect.element(option).toBeChecked();
  await expect.element(page.getByLabelText("Dollar cap (USD)")).toHaveValue("3");
  await expect.element(page.getByLabelText("Time limit in minutes (optional)")).toHaveValue("45");
  await option.click();
  await expect.element(option).not.toBeChecked();
  await page.getByRole("button", { name: "Cancel" }).click();

  // A turn's Run locally or Run in cloud chooses over Settings, and the check is still suggested.
  state.defaults = { estimate: null, check: "go test ./..." };
  for (const runOn of ["local", "cloud"] as const) {
    openStartTaskDialog(
      threadRef,
      { ...EMPTY_TASK_FIELDS, goal: "Update the docs" },
      { runOn, suggestCheck: true },
    );
    await expect.element(page.getByText("Update the docs")).toBeVisible();
    await page.getByRole("button", { name: "Edit" }).click();
    await expect.element(page.getByLabelText(/^Check command/)).toHaveValue("go test ./...");
    const choice = page.getByRole("checkbox", { name: "Run in the cloud" });
    if (runOn === "cloud") await expect.element(choice).toBeChecked();
    else await expect.element(choice).not.toBeChecked();
    await page.getByRole("button", { name: "Cancel" }).click();
  }
});

const cloudSetupWithCredit = {
  supported: true,
  project: "acme/app",
  balanceUsd: 20,
  balanceText: null,
  defaultBudget: null,
  problem: null,
};

it.each(["connectionPending", "creditsPending"] as const)(
  "waits before using the saved Cloud Workers preference while %s",
  async (pending) => {
    setup("feature/export", drafted, { agentdRunTasksOn: "cloud" });
    state[pending] = true;
    state.cloud = cloudSetupWithCredit;
    await using _screen = await renderDialog();
    const start = page.getByRole("button", { name: "Start", exact: true });
    await expect.element(start).toBeDisabled();
    await expect.element(page.getByText("Checking your LibraOS account…")).toBeVisible();
    await page.getByRole("button", { name: "Edit" }).click();
    const option = page.getByRole("checkbox", { name: "Run in the cloud" });
    await expect.element(option).not.toBeChecked();
    await option.click();
    await expect.element(start).toBeEnabled();
  },
);

it("starts on this machine for a LibraOS key without the budget scope, whatever Settings keeps", async () => {
  setup("feature/export", drafted, { agentdRunTasksOn: "cloud" });
  state.missingScope = true;
  state.cloud = cloudSetupWithCredit;
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-local", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: expect.objectContaining({ goal: drafted.goal, worker: "opencode" }),
  });
  const input = state.start.mock.calls[0]?.[0]?.input;
  expect(input).not.toHaveProperty("cloud");
  expect(input).not.toHaveProperty("where");
});

it("takes an Engine key whose balance is withheld as signed in to LibraOS", async () => {
  setup("feature/export", drafted);
  state.cloud = {
    supported: true,
    project: "acme/app",
    accountRead: true,
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-cloud", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByRole("combobox", { name: "Model access" }))
    .toHaveTextContent("LibraOS");
  await expect
    .element(
      page.getByText("Sign in to LibraOS or connect the LibraOS Gateway to use LibraOS models."),
    )
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/Available LibraOS credit/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: threadRef.environmentId,
    input: expect.objectContaining({ cloud: expect.objectContaining({ modelAccess: "libraos" }) }),
  });
});

it("checks an unknown cloud outcome before retrying and can replace an earlier submission", async () => {
  setup("main");
  state.cloud = {
    supported: true,
    project: "acme/app",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: "30m,$2",
    problem: null,
  };
  const earlier = "0123abcd-ef01-8234-8567-89abcdef0123";
  let answer: (value: unknown) => void = () => {};
  const refused = (fields: {
    message: string;
    outcomeUnknown?: true;
    replaceSubmission?: string;
  }) => AsyncResult.failure(Cause.fail(new AgentdCommandError({ notSetUp: false, ...fields })));
  const unfinished =
    "LibraOS Engine hasn’t confirmed your last cloud submission for this project, and it may still start. Replace it with this one? If it started, this one isn’t sent.";
  // The dialog asks in the user's language, whatever text agentd's refusal carries.
  const said = "server question";
  state.start
    .mockResolvedValueOnce(refused({ message: said, replaceSubmission: earlier }))
    .mockResolvedValueOnce(refused({ message: said, replaceSubmission: earlier }))
    .mockResolvedValueOnce(
      refused({
        message: "LibraOS Engine may have created this cloud task.",
        outcomeUnknown: true,
      }),
    )
    .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText(unfinished)).toBeVisible();
  // One Cancel only: the footer's, which discards the dialog.
  await expect.element(page.getByRole("button", { name: "Cancel" })).toBeVisible();
  await page.getByRole("button", { name: "Don’t replace" }).click();
  await expect.element(page.getByText(unfinished)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  const input = { cwd: "/repo/worktrees/export", goal: "Fix export", accept: [], check: null };
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: {
      ...input,
      cloud: { budget: "30m,$5", modelAccess: "libraos", replaceSubmission: earlier },
    },
  });

  const retry = page.getByRole("button", { name: "Check and retry" });
  await retry.click();
  await expect
    .element(page.getByRole("button", { name: "Checking the earlier submission…" }))
    .toBeDisabled();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: { ...input, cloud: { budget: "30m,$5", modelAccess: "libraos" } },
  });
  // Until agentd records a task, nothing here subscribes to the task list.
  expect(state.tasks).not.toHaveBeenCalled();
  answer(AsyncResult.success({ id: "hof-aabbcc", started: false, note: "Recorded." }));
  await expect.element(page.getByText(/LibraOS Engine saved task hof-aabbcc/)).toBeVisible();
  // While the dialog shows it, its task list subscription drives the cloud sync fallback.
  expect(state.tasks).toHaveBeenCalledWith(thread.environmentId);
  // The sync finds the job under way: the dialog no longer says it didn't start.
  state.rows = [{ id: "hof-aabbcc", cloudState: "running" }];
  for (const listener of state.rowListeners) listener();
  await expect
    .element(
      page.getByText(
        "Task hof-aabbcc started in Cloud Workers. Check Background tasks for its progress.",
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByText(/LibraOS Engine saved task hof-aabbcc/))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: /Start|Check and retry/ }))
    .not.toBeInTheDocument();
  expect(state.start).toHaveBeenCalledTimes(4);
});

it("asks which GitHub repository a cloud task runs on when the checkout's origin isn't on GitHub", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ project: null, githubAvailable: true });
  state.repos = { "": reposListed() };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByText(/This checkout’s origin isn’t a GitHub repository/))
    .toBeVisible();
  await expect.element(page.getByLabelText("Repository")).toHaveTextContent("Choose a repository");
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(start).toBeDisabled();
  await pickRepository("octo/site");
  await expect.element(start).toBeEnabled();
  await start.click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "octo/site" }),
    }),
  });
});

it("opens a drafted cloud task's inputs when the checkout's origin isn't on GitHub", async () => {
  setup("feature/export", false);
  state.cloud = cloudReady({ project: null, githubAvailable: true });
  state.repos = { "": reposListed({ reason: "token_revoked", repos: [], login: null }) };
  openStartTaskDialog(threadRef, drafted, { runOn: "cloud" });
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText(/This checkout’s origin isn’t a GitHub repository/))
    .toBeVisible();
  // The list's own step, without opening Edit first.
  await expect
    .element(page.getByRole("button", { name: "Reconnect GitHub", exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();

  state.repos = { "": reposListed() };
  window.dispatchEvent(new Event("focus"));
  await expect.element(page.getByLabelText("Repository")).toHaveTextContent("Choose a repository");
});

it("keeps a drafted cloud task's chosen repository and its Reconnect GitHub in view", async () => {
  setup("feature/export", false);
  state.cloud = cloudReady({ project: null, githubAvailable: true });
  state.repos = { "": reposListed() };
  openStartTaskDialog(threadRef, drafted, { runOn: "cloud" });
  await using _screen = await renderDialog();
  await pickRepository("octo/site");
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(start).toBeEnabled();

  state.repos = { "": reposListed({ reason: "token_revoked", repos: [], login: null }) };
  window.dispatchEvent(new Event("focus"));
  await expect
    .element(page.getByRole("button", { name: "Reconnect GitHub", exact: true }))
    .toBeVisible();
  await expect.element(start).toBeDisabled();
});

it("does not contact the worker bridge when the checkout is detached before Start", async () => {
  setup("feature/export");
  state.refresh.mockResolvedValue(AsyncResult.success({ isRepo: true, refName: null }));
  await using _screen = await renderDialog();
  await fillTask();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Check out a named branch in this working directory first.");
  expect(state.start).not.toHaveBeenCalled();
});

it("starts from the default branch and says the worker gets its own worktree", async () => {
  setup("main", drafted);
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("Runs on a new branch in its own worktree, from main."))
    .toBeVisible();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledWith(
    expect.objectContaining({ input: expect.objectContaining({ cwd: "/repo/worktrees/export" }) }),
  );
});

it("runs a draft thread’s task in its project’s checkout", async () => {
  setup("feature/export", drafted);
  state.draft = true;
  useComposerDraftStore
    .getState()
    .setLogicalProjectDraftThreadId(
      "draft-project",
      scopeProjectRef(thread.environmentId, thread.projectId),
      DraftId.make("draft-1"),
      { threadId: thread.id },
    );
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("This session has no project working directory."))
    .not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect.element(page.getByLabelText("Working directory")).toHaveValue("/repo");
});

it("shows a drafted task as one summary with Start and its inputs folded under Edit", async () => {
  setup("feature/export", drafted);
  state.defaults = { estimate, check: "go test ./..." };
  state.gateway = true;
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("opencode · budget up to $5.00 · LibraOS models · check: pnpm test"))
    .toBeVisible();
  await expect
    .element(page.getByText("Budget up to $5.00 (similar tasks cost $1.78–$4.98)."))
    .toBeVisible();
  await expect.element(page.getByLabelText("Goal")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect.element(page.getByLabelText("Check command")).toHaveValue("pnpm test");
  await expect.element(page.getByLabelText("Budget")).toHaveValue("60m,$5");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: ["Keeps the row order"],
      check: "pnpm test",
      worker: "opencode",
      budget: "60m,$5",
      issue: null,
    },
  });
});

it("offers the dialog's oversized criteria shortened for review, and keeps Start off until they fit", async () => {
  const criteria = Array.from({ length: 17 }, (_, index) =>
    `Criterion ${index + 1}: the benchmark records tokens per second and peak memory`
      .padEnd(114, ".")
      .slice(0, index < 5 ? 113 : 114),
  );
  setup("feature/export", { ...drafted, accept: criteria.join("\n") });
  state.defaults = { estimate, check: null };
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText(/The 17 acceptance criteria take 1949 characters/))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Shorten to fit" }).click();
  await expect.element(page.getByText(/acceptance criteria take/)).not.toBeInTheDocument();
  await expect
    .element(page.getByLabelText("Goal"))
    .toHaveValue(expect.stringContaining(`17. ${criteria[16]}`));
  await expect
    .element(page.getByLabelText("Acceptance criteria (one per line)"))
    .toHaveValue(expect.stringContaining("(in full: goal item 17)"));
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  expect(state.start).not.toHaveBeenCalled();
});

it("trims the dialog's oversized criteria in place when the goal has no room for their full text", async () => {
  // libraos/next#450: the goal can't take the criteria's full text, so Shorten to fit can't help.
  const criteria = Array.from({ length: 17 }, (_, index) =>
    `Criterion ${index + 1}: the benchmark records tokens per second and peak memory`
      .padEnd(114, ".")
      .slice(0, index < 5 ? 113 : 114),
  );
  const goal = "Fix the multi-part export flow. ".repeat(80).trim();
  setup("feature/export", { ...drafted, goal, accept: criteria.join("\n") });
  state.defaults = { estimate, check: null };
  await using _screen = await renderDialog();
  await expect.element(page.getByText(/the goal has no room for their full text/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Shorten to fit" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Trim to fit" }).click();
  await expect.element(page.getByText(/acceptance criteria take/)).not.toBeInTheDocument();
  await expect
    .element(page.getByText(/17 acceptance criteria were cut short to fit/))
    .toBeVisible();
  await expect.element(page.getByLabelText("Goal")).toHaveValue(goal);
  const accept = page.getByLabelText("Acceptance criteria (one per line)");
  await expect.element(accept).toHaveValue(expect.stringContaining("Criterion 17: the benchmark"));
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  expect(state.start).not.toHaveBeenCalled();
  // Editing the criteria clears the note about what was trimmed.
  await userEvent.fill(accept, "Keeps the row order");
  await expect
    .element(page.getByText(/acceptance criteria were cut short/))
    .not.toBeInTheDocument();
});

it("budgets in minutes only while agentd has no model prices, and flags typed dollars", async () => {
  setup("feature/export", drafted);
  state.defaults = { estimate, check: null };
  state.dollarBudgets = false;
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("opencode · time limit 60 min · check: pnpm test"))
    .toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  const budget = page.getByLabelText("Budget");
  await expect.element(budget).toHaveValue("60m");
  await userEvent.fill(budget, "30m,$2");
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(start).toBeDisabled();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent(
      "LibraOS Engine on this machine has no model prices, so it cannot hold a dollar limit. Use minutes, such as 60m.",
    );
  await userEvent.clear(budget);
  await start.click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: ["Keeps the row order"],
      check: "pnpm test",
      worker: "opencode",
      budget: "60m",
      issue: null,
    },
  });
});

it("suggests an editable check for a hand-filled task", async () => {
  setup("feature/export");
  state.defaults = { estimate: null, check: "go test ./..." };
  await using _screen = await renderDialog();
  const check = page.getByLabelText("Check command");
  await expect.element(check).toHaveValue("go test ./...");
  await expect
    .element(
      page.getByText("Budget up to $5.00 (LibraOS Engine has no estimate for similar tasks yet)."),
    )
    .toBeVisible();
  await userEvent.fill(check, "go test ./internal/...");
  await expect.element(check).toHaveValue("go test ./internal/...");
  await userEvent.fill(check, "");
  await expect.element(page.getByText("Enter a check command.")).toBeVisible();
});

it.each([
  ["neither signed in nor the Gateway", false, "byok"],
  ["the Gateway", true, "libraos"],
] as const)("defaults cloud model access with %s", async (_name, gateway, access) => {
  setup("feature/export");
  state.gateway = gateway;
  state.cloud = {
    supported: true,
    project: "acme/app",
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: "balance",
  };
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByRole("combobox", { name: "Model access" }))
    .toHaveTextContent(access === "byok" ? "Your API key" : "LibraOS");
  const keyPath = page.getByLabelText("Anthropic key file path");
  if (access === "byok") await expect.element(keyPath).toBeVisible();
  else await expect.element(keyPath).not.toBeInTheDocument();
});

it("caps a cloud budget by the balance and says only where it stops without a cloud estimate", async () => {
  setup("feature/export", drafted);
  state.defaults = { estimate: { ...estimate, high: 7.2 }, check: null };
  state.cloud = {
    supported: true,
    project: "acme/app",
    balanceUsd: 3.5,
    balanceText: null,
    defaultBudget: null,
    problem: null,
  };
  await using _screen = await renderDialog();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByLabelText("Dollar cap (USD)")).toHaveValue("3.50");
  await expect.element(page.getByText("Stops at US$3.50")).toBeVisible();
  // The local estimate isn't a cloud job's, and Engine has none for the cloud.
  await expect.element(page.getByText(/similar tasks cost/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/^Usually US\$/)).not.toBeInTheDocument();
  await expect
    .element(
      page.getByText("Cloud Workers · budget up to $3.50 · LibraOS models · check: pnpm test"),
    )
    .toBeVisible();
});

it("says what recent cloud jobs on the job's tool cost beside the cap, and Start never waits on it", async () => {
  setup("feature/export");
  state.gateway = true;
  state.cloud = cloudReady();
  state.cloudEstimates = {
    claude: { jobs: 42, lowUsd: 0.4, medianUsd: 1.25, highUsd: 3 },
    codex: null,
  };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  // Nothing is read for a task that runs here.
  expect(state.estimatesAsked).toEqual([]);
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByText("Stops at US$5", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText("Usually US$0.40–US$3 (median US$1.25, from 42 recent jobs)"))
    .toBeVisible();
  await userEvent.fill(page.getByLabelText("Dollar cap (USD)"), "7.5");
  await expect.element(page.getByText("Stops at US$7.50", { exact: true })).toBeVisible();
  await userEvent.fill(page.getByLabelText("Dollar cap (USD)"), "");
  await expect.element(page.getByText(/^Stops at/)).not.toBeInTheDocument();
  await userEvent.fill(page.getByLabelText("Dollar cap (USD)"), "4");
  expect(new Set(state.estimatesAsked)).toEqual(new Set(["claude"]));

  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: null,
      cloud: { budget: "60m,$4", modelAccess: "libraos" },
    },
  });
});

it("shows only the cap for a job on a tool Engine has no cloud estimate for", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  state.cloudEstimates = { claude: { jobs: 42, lowUsd: 0.4, medianUsd: 1.25, highUsd: 3 } };
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByText(/^Usually US\$0\.40/)).toBeVisible();
  // A BYOK job with only an OpenAI key runs on Codex.
  await page.getByRole("combobox", { name: "Model access" }).click();
  await page.getByRole("option", { name: "Your API key" }).click();
  await userEvent.fill(page.getByLabelText("OpenAI key file path"), "/home/me/openai.key");
  await expect.element(page.getByText("Stops at US$5", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/^Usually US\$/)).not.toBeInTheDocument();
  expect(state.estimatesAsked).toContain("codex");
});

it.each([
  ["no worker", { worker: null }, "Choose a worker. The default is set in LibraOS Engine."],
  ["no credit", { balanceUsd: 0 }, "There is not enough LibraOS credit for Cloud Workers."],
  [
    "no LibraOS sign-in",
    { balanceUsd: null, access: "libraos" },
    "Sign in to LibraOS or connect the LibraOS Gateway to use LibraOS models.",
  ],
] as const)("shows %s in one line and disables Start", async (_name, problem, line) => {
  setup("feature/export", drafted);
  if ("worker" in problem) state.worker = problem.worker;
  await using _screen = await renderDialog();
  if ("balanceUsd" in problem) {
    state.cloud = {
      supported: true,
      project: "acme/app",
      balanceUsd: problem.balanceUsd,
      balanceText: null,
      defaultBudget: null,
      problem: problem.balanceUsd === null ? "balance" : null,
    };
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
    if ("access" in problem) {
      await page.getByRole("combobox", { name: "Model access" }).click();
      await page.getByRole("option", { name: "LibraOS" }).click();
    }
  }
  await expect.element(page.getByText(line)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  if (_name === "no credit") {
    await expect
      .element(page.getByRole("link", { name: "Buy credits" }))
      .toHaveAttribute("href", "https://console.libraos.com/credits");
  }
});

it("renders a drafted task as a card that starts it or opens the dialog with its fields", async () => {
  setup("feature/export", false);
  state.defaults = { estimate, check: null };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  // The dialog atom outlives a test; close one an earlier test left open.
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const card = page.getByRole("region", { name: "Drafted task" });
  await expect.element(card.getByText("Fix export")).toBeVisible();
  await expect
    .element(card.getByText("opencode · budget up to $5.00 · check: pnpm test"))
    .toBeVisible();
  await card.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await expect
    .element(dialog.getByText("opencode · budget up to $5.00 · check: pnpm test"))
    .toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await card.getByRole("button", { name: "Start" }).click();
  await expect.element(card.getByText("Task hof-123abc is in Background tasks.")).toBeVisible();
  expect(state.refresh).toHaveBeenCalledOnce();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: ["Keeps the row order"],
      check: "pnpm test",
      worker: "opencode",
      budget: "60m,$5",
      issue: null,
    },
  });
});

it("flags a check its local worker can't run beside the check, and starts without it on request", async () => {
  setup("feature/export", false);
  state.defaults = { estimate, check: null };
  const path = "/usr/bin:/bin:/Users/me/.local/bin";
  const refusal = `error: check command "vp run check:changed": "vp" is not a command on PATH, which the worker inherits (${path}); add its directory there`;
  state.start
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new AgentdCommandError({ message: refusal, notSetUp: false })),
      ),
    )
    .mockResolvedValueOnce(AsyncResult.success({ id: "hof-123abc", started: true, note: null }));
  const fields = { ...drafted, check: "vp run check:changed" };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={fields} />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const card = page.getByRole("region", { name: "Drafted task" });
  await card.getByRole("button", { name: "Start", exact: true }).click();
  const flag = card.getByRole("alert");
  await expect
    .element(flag.getByText(/The check runs vp, which the worker on this machine can’t find/))
    .toBeVisible();
  // The PATH stays in the details, not in the sentence.
  await expect.element(flag.getByText(path, { exact: false })).not.toBeVisible();
  await expect.element(card.getByText(refusal, { exact: true })).not.toBeVisible();

  // Edit opens the dialog with the draft kept, the flag beside its check.
  await card.getByRole("button", { name: "Edit check" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByLabelText("Check command")).toHaveValue("vp run check:changed");
  await expect.element(dialog.getByLabelText("Goal")).toHaveValue("Fix export");
  await expect.element(dialog.getByText(/The check runs vp/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await card.getByRole("button", { name: "Start without a check" }).click();
  await expect.element(card.getByText("Task hof-123abc is in Background tasks.")).toBeVisible();
  expect(state.start).toHaveBeenCalledTimes(2);
  expect(state.start.mock.calls[1]?.[0]?.input).toMatchObject({
    goal: "Fix export",
    accept: ["Keeps the row order"],
    check: null,
    worker: "opencode",
  });
});

it("lets a probe that finds the check's program override an earlier refusal, and shows the refusal itself", async () => {
  setup("feature/export", false);
  state.defaults = { estimate, check: null };
  const refusal = `error: check command "vp run check:changed": "vp" is not a command on PATH, which the worker inherits (/usr/bin:/bin); add its directory there`;
  state.probes["vp run check:changed"] = { command: "vp", kind: "available", message: "" };
  state.start
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new AgentdCommandError({ message: refusal, notSetUp: false })),
      ),
    )
    .mockResolvedValueOnce(AsyncResult.success({ id: "hof-123abc", started: true, note: null }));
  const fields = { ...drafted, check: "vp run check:changed" };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={fields} />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const card = page.getByRole("region", { name: "Drafted task" });
  await card.getByRole("button", { name: "Start", exact: true }).click();
  // No flag renders, so the refusal is not hidden; the fixed PATH leaves Start open.
  await expect.element(card.getByText(refusal, { exact: true })).toBeVisible();
  expect(card.getByRole("alert").query()).toBeNull();
  await card.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(card.getByText("Task hof-123abc is in Background tasks.")).toBeVisible();
});

it("flags a check its local worker can't run before the first Start", async () => {
  setup("feature/export", false);
  state.defaults = { estimate, check: null };
  const path = "/usr/bin:/bin:/Users/me/.local/bin";
  state.probes["vp run check:changed"] = {
    command: "vp",
    kind: "on-path",
    message: `check command "vp run check:changed": "vp" is not a command on PATH, which the worker inherits (${path}); add its directory there`,
  };
  const fields = { ...drafted, check: "vp run check:changed" };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={fields} />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const card = page.getByRole("region", { name: "Drafted task" });
  const flag = card.getByRole("alert");
  await expect
    .element(flag.getByText(/The check runs vp, which the worker on this machine can’t find/))
    .toBeVisible();
  await expect.element(flag.getByText(path, { exact: false })).not.toBeVisible();
  expect(state.start).not.toHaveBeenCalled();
  expect(state.probesAsked).toContainEqual({
    cwd: "/repo/worktrees/export",
    check: "vp run check:changed",
  });
});

it("repairs a drafted task whose criteria agentd can't store whole, and sends it only on Start", async () => {
  setup("feature/export", false);
  state.defaults = { estimate, check: null };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  // 17 criteria, 1,949 characters, that fit every field yet not agentd’s handoff body.
  const criteria = Array.from({ length: 17 }, (_, index) =>
    `Criterion ${index + 1}: the benchmark records tokens per second and peak memory`
      .padEnd(114, ".")
      .slice(0, index < 5 ? 113 : 114),
  );
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard
          threadRef={threadRef}
          fields={{ ...drafted, goal: "Benchmark local models", accept: criteria.join("\n") }}
        />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const card = page.getByRole("region", { name: "Drafted task" });
  await expect
    .element(card.getByText(/The 17 acceptance criteria take 1949 characters/))
    .toBeVisible();
  await expect.element(card.getByRole("button", { name: "Start" })).toBeDisabled();
  await card.getByRole("button", { name: "Shorten to fit" }).click();
  await expect
    .element(card.getByText(/The acceptance criteria were shortened to fit/))
    .toBeVisible();
  expect(state.start).not.toHaveBeenCalled();
  await card.getByRole("button", { name: "Start" }).click();
  await expect.element(card.getByText("Task hof-123abc is in Background tasks.")).toBeVisible();
  expect(state.start).toHaveBeenCalledOnce();
  const sent = state.start.mock.calls[0]?.[0]?.input;
  expect(sent.accept).toHaveLength(17);
  expect(storedAcceptLength(sent.accept)).toBeLessThanOrEqual(TASK_ACCEPT_STORED_LIMIT);
  criteria.forEach((criterion, index) => {
    expect(sent.goal).toContain(`${index + 1}. ${criterion}`);
  });
});

it("trims a drafted task's criteria in place when its goal has no room, and sends it only on Start", async () => {
  setup("feature/export", false);
  state.defaults = { estimate, check: null };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  const criteria = Array.from({ length: 17 }, (_, index) =>
    `Criterion ${index + 1}: the benchmark records tokens per second and peak memory`
      .padEnd(114, ".")
      .slice(0, index < 5 ? 113 : 114),
  );
  const goal = "Fix the multi-part export flow. ".repeat(80).trim();
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard
          threadRef={threadRef}
          fields={{ ...drafted, goal, accept: criteria.join("\n") }}
        />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  const card = page.getByRole("region", { name: "Drafted task" });
  await expect.element(card.getByText(/the goal has no room for their full text/)).toBeVisible();
  await expect.element(card.getByRole("button", { name: "Start" })).toBeDisabled();
  await card.getByRole("button", { name: "Trim to fit" }).click();
  await expect
    .element(card.getByText(/17 acceptance criteria were cut short to fit/))
    .toBeVisible();
  expect(state.start).not.toHaveBeenCalled();
  await card.getByRole("button", { name: "Start" }).click();
  await expect.element(card.getByText("Task hof-123abc is in Background tasks.")).toBeVisible();
  expect(state.start).toHaveBeenCalledOnce();
  const sent = state.start.mock.calls[0]?.[0]?.input;
  expect(sent.goal).toBe(goal);
  expect(sent.accept).toHaveLength(17);
  expect(storedAcceptLength(sent.accept)).toBeLessThanOrEqual(TASK_ACCEPT_STORED_LIMIT);
  sent.accept.forEach((line: string, index: number) => {
    expect(line.endsWith("…")).toBe(true);
    expect(criteria[index]?.startsWith(line.slice(0, -1))).toBe(true);
  });
});

const cloudReady = (fields: Partial<AgentdCloudSetup> = {}): AgentdCloudSetup => ({
  supported: true,
  canConfigure: true,
  setupUrl: "https://cloud-api.libraos.com",
  subscription: null,
  project: "acme/app",
  balanceUsd: 20,
  balanceText: null,
  defaultBudget: null,
  problem: null,
  ...fields,
});
const keyFileEnvironments = [
  { os: "windows", mode: "local", prefix: "C:\\Users\\<you>\\.config\\" },
  { os: "darwin", mode: "remote", prefix: "/Users/<you>/.config/" },
  { os: "linux", mode: "wsl", prefix: "/home/<you>/.config/" },
  { os: "linux", mode: "web", prefix: "/home/<you>/.config/" },
] as const;

it.each(keyFileEnvironments)(
  "uses the $os key file example and offers Browse only on the native desktop ($mode)",
  async ({ os, mode, prefix }) => {
    setup("feature/export");
    state.cloud = cloudReady({ balanceUsd: null });
    state.primary = mode === "remote" ? EnvironmentId.make("other") : thread.environmentId;
    state.os = os;
    const openaiPath = "C:\\Users\\Developer\\.config\\openai.key";
    const pickFiles = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(openaiPath);
    using _bridge = stubGlobal(
      "desktopBridge",
      mode === "web"
        ? undefined
        : {
            pickFiles,
            getLocalEnvironmentBootstraps: () => [
              {
                id: PRIMARY_LOCAL_ENVIRONMENT_ID,
                runningDistro: mode === "wsl" ? "Ubuntu" : null,
                httpBaseUrl: "http://localhost:3773",
                wsBaseUrl: "ws://localhost:3773",
              },
            ],
          },
    );
    await using _screen = await renderDialog();
    await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
    const anthropic = page.getByRole("textbox", { name: "Anthropic key file path" });
    const openai = page.getByRole("textbox", { name: "OpenAI key file path" });
    await expect.element(anthropic).toHaveAttribute("placeholder", prefix + "anthropic.key");
    await expect.element(openai).toHaveAttribute("placeholder", prefix + "openai.key");
    await expect
      .element(
        page.getByText("Save the key on its own line in a text file, then choose that file."),
      )
      .toBeVisible();
    await userEvent.fill(anthropic, prefix + "anthropic.key");
    await expect.element(anthropic).toHaveAttribute("aria-invalid", "false");

    const browse = page.getByRole("button", { name: /^Browse…/ });
    if (mode !== "local") {
      await expect.element(browse).not.toBeInTheDocument();
      return;
    }
    expect(browse.all()).toHaveLength(2);
    await browse.nth(0).click();
    await expect.element(browse.nth(0)).toBeEnabled();
    await expect.element(anthropic).toHaveValue(prefix + "anthropic.key");
    await browse.nth(1).click();
    await expect.element(openai).toHaveValue(openaiPath);
    expect(pickFiles.mock.calls).toEqual([[], []]);
  },
);

const plan = (fields: Partial<AgentdCloudPlanState> = {}): AgentdCloudPlanState => ({
  supported: true,
  configured: true,
  valid: true,
  expiresAbout: null,
  ...fields,
});

it("sets Cloud Workers up from the Start dialog with a pasted key, showing a refusal or the balance", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ balanceUsd: null, problem: "setup" });
  const key = "lcw_live_0123456789abcdefghij";
  state.configure
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new AgentdCommandError({
            message: "The Job API refused this account key. Copy the whole key and try again.",
            notSetUp: false,
          }),
        ),
      ),
    )
    .mockResolvedValueOnce(AsyncResult.success({ balanceUsd: 12.5 }));
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByText(/^Cloud Workers aren’t set up\./).first()).toBeVisible();
  await expect.element(page.getByText("LibraOS balance unavailable.")).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("link", { name: "Create a key in LibraOS Console" }))
    .toHaveAttribute("href", "https://console.libraos.com/agentd");
  const field = page.getByLabelText("Cloud Workers account key");
  await expect.element(field).toHaveAttribute("type", "password");
  const setUp = page.getByRole("button", { name: "Set up Cloud Workers" });

  await userEvent.fill(field, key);
  await setUp.click();
  await expect.element(page.getByText(/refused this account key/)).toHaveAttribute("role", "alert");
  await expect.element(field).toHaveValue("");
  expect(state.cloudRefresh).not.toHaveBeenCalled();

  await userEvent.fill(field, `${key}\n`);
  await setUp.click();
  await expect
    .element(page.getByRole("status").filter({ hasText: "Cloud Workers are set up." }))
    .toHaveTextContent("Cloud Workers are set up. Available LibraOS credit: $12.50");
  const input = { key, url: "https://cloud-api.libraos.com" };
  expect(state.configure.mock.calls).toEqual([
    [{ environmentId: thread.environmentId, input }],
    [{ environmentId: thread.environmentId, input }],
  ]);
  expect(state.cloudRefresh).toHaveBeenCalled();
});

it("names a separately hosted Job API before asking for its key", async () => {
  setup("feature/export");
  const custom = "https://jobs.example.com";
  state.cloud = cloudReady({ balanceUsd: null, problem: "setup", setupUrl: custom });
  state.configure.mockResolvedValueOnce(AsyncResult.success({ balanceUsd: null }));
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByText(/LibraOS Engine sends it to https:\/\/jobs\.example\.com to check it/))
    .toBeVisible();
  await expect.element(page.getByText(/A LibraOS Console key won’t work there/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Create a key in LibraOS Console" }))
    .not.toBeInTheDocument();
  await userEvent.fill(page.getByLabelText("Cloud Workers account key"), "custom-key");
  await page.getByRole("button", { name: "Set up Cloud Workers" }).click();
  await expect.element(page.getByText("Cloud Workers are set up.")).toBeVisible();
  expect(state.configure).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: { key: "custom-key", url: custom },
  });
});

it("asks for no account key while agentd won't say where it would send one", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ balanceUsd: null, problem: "setup", setupUrl: null });
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByLabelText("Cloud Workers account key")).not.toBeInTheDocument();
  await expect
    .element(page.getByText(/didn’t say where it would send an account key/))
    .toBeVisible();
});

const INSTALL_APP = "https://github.com/apps/libraos/installations/new";

it("shows the code and connects GitHub after the Cloud Workers account is set up", async () => {
  setup("feature/export", false);
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "not_connected", repository: null, login: null, installUrl: null };
  const url = "https://console.libraos.com/github/connect/ghc_fake";
  const attempt = "5ed11c5e-0303-4b63-8e44-6adb551c50e3";
  state.githubConnect.mockResolvedValue(
    AsyncResult.success({ state: "pending", url, code: "ABCD-1234", attempt }),
  );
  const terminal =
    Promise.withResolvers<AsyncResult.Success<AgentdCloudGitHubConnectResult, never>>();
  state.githubWait.mockReturnValue(terminal.promise);
  await using screen = await render(<AgentdPageCloud environmentId={thread.environmentId} />);
  const replace = vi.fn();
  using _open = vi.spyOn(window, "open").mockReturnValue({
    closed: false,
    opener: window,
    location: { replace },
  } as unknown as Window);
  await expect
    .element(screen.getByRole("link", { name: "Install the GitHub App" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Connect GitHub" }).click();
  await expect.element(screen.getByText("ABCD-1234", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open GitHub connection page" }))
    .toHaveAttribute("href", url);
  expect(replace).toHaveBeenCalledWith(url);
  state.github = { state: "connected", login: "octo" };
  terminal.resolve(AsyncResult.success({ state: "connected", login: "octo" }));
  await expect.element(screen.getByText("Connected as octo")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Install the GitHub App" }))
    .toHaveAttribute("href", INSTALL_APP);
});

it("checks both GitHub steps before enabling cloud Start and rechecks on focus", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  const repo = "acme/app";
  const denial = { repository: repo, login: null, installUrl: null };
  state.github = { state: "not_connected", ...denial };
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(page.getByRole("button", { name: "Connect GitHub" })).toBeVisible();
  await expect.element(start).toBeDisabled();
  state.github = { state: "no_push", ...denial, login: "octo" };
  window.dispatchEvent(new Event("focus"));
  await expect
    .element(page.getByRole("link", { name: "Open repository on GitHub" }))
    .toHaveAttribute("href", "https://github.com/acme/app");
  await expect.element(start).toBeDisabled();
  state.github = { state: "app_not_installed", ...denial, login: "octo", installUrl: INSTALL_APP };
  window.dispatchEvent(new Event("focus"));
  await expect
    .element(page.getByRole("link", { name: "Install the GitHub App" }))
    .toHaveAttribute("href", INSTALL_APP);
  await expect.element(start).toBeDisabled();
  state.github = { state: "ready", repository: repo, login: "octo" };
  window.dispatchEvent(new Event("focus"));
  await expect.element(page.getByText("GitHub: octo can push to acme/app")).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Install the GitHub App" }))
    .not.toBeInTheDocument();
  await expect.element(start).toBeEnabled();
  expect(state.start).not.toHaveBeenCalled();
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
  "shows the action for a cloud Start the Engine refuses with $reason",
  async ({ reason, role, action }) => {
    setup("feature/export");
    state.cloud = cloudReady({ githubAvailable: true });
    state.github = { state: "ready", repository: "acme/app", login: "octo" };
    state.start.mockResolvedValue(
      AsyncResult.failure(
        Cause.fail(
          new AgentdCommandError({
            message: "raw Engine refusal",
            notSetUp: false,
            cloudGitHubRefusal: reason,
          }),
        ),
      ),
    );
    await using _screen = await renderDialog();
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
    const start = page.getByRole("button", { name: "Start", exact: true });
    await start.click();
    await expect.element(page.getByRole(role, { name: action })).toBeVisible();
    await expect.element(page.getByText("raw Engine refusal")).not.toBeInTheDocument();
    await expect.element(start).toBeDisabled();
  },
);

const SETTINGS = "https://console.libraos.com/settings";

async function pickRepository(name: string) {
  await page.getByLabelText("Repository").click();
  await page.getByRole("option", { name: new RegExp(`^${name}`) }).click();
}
const reposListed = (fields: Partial<Extract<AgentdCloudRepos, { state: "listed" }>> = {}) =>
  ({
    state: "listed",
    reason: null,
    login: "octo",
    repos: [
      { fullName: "Acme/App", private: true },
      { fullName: "acme/docs", private: false },
      { fullName: "octo/site", private: false },
    ],
    truncated: false,
    installUrl: INSTALL_APP,
    settingsUrl: SETTINGS,
    ...fields,
  }) satisfies AgentdCloudRepos;

it("picks the cloud task's repository from the searchable list and runs on it", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": reposListed() };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  const picker = page.getByLabelText("Repository");
  await expect.element(picker).toHaveTextContent("acme/app");
  await expect.element(page.getByText("GitHub: octo can push to acme/app")).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Install or configure the LibraOS GitHub App" }))
    .toHaveAttribute("href", SETTINGS);
  await expect.element(page.getByText("Don’t see your repository?")).toBeVisible();

  await picker.click();
  await expect.element(page.getByRole("option", { name: /Acme\/App/ })).toBeVisible();
  await userEvent.fill(page.getByLabelText("Search repositories"), "DOC");
  await expect.element(page.getByRole("option", { name: /octo\/site/ })).not.toBeInTheDocument();
  await page.getByRole("option", { name: /acme\/docs/ }).click();
  await expect.element(picker).toHaveTextContent("acme/docs");
  // The checkout's GitHub access says nothing about the chosen repository.
  await expect.element(page.getByText("GitHub: octo can push to acme/app")).not.toBeInTheDocument();
  // The whole list was sent: the search never asked Engine again.
  expect(state.reposAsked.every((query) => query === "")).toBe(true);

  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ modelAccess: "libraos", project: "acme/docs" }),
    }),
  });
});

it("searches a truncated repository list through Engine", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = {
    "": reposListed({ truncated: true }),
    "big-org": reposListed({
      truncated: true,
      repos: [{ fullName: "big-org/api", private: true }],
    }),
  };
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await page.getByLabelText("Repository").click();
  await expect
    .element(page.getByText("Not every repository is listed. Type to search for more."))
    .toBeVisible();
  await userEvent.fill(page.getByLabelText("Search repositories"), "big-org");
  await expect.element(page.getByRole("option", { name: /big-org\/api/ })).toBeVisible();
  expect(state.reposAsked).toContain("big-org");
});

it("takes an OWNER/REPO the scanned list left out, for Engine's access check to decide", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  // Console's scan stopped before any eligible repository: the list is empty and truncated.
  state.repos = {
    "": reposListed({ truncated: true, repos: [] }),
    "big-org/hidden": reposListed({ truncated: true, repos: [] }),
  };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  const picker = page.getByLabelText("Repository");
  await expect.element(picker).toHaveTextContent("acme/app");
  await picker.click();
  await userEvent.fill(page.getByLabelText("Search repositories"), "big-org/hidden");
  await page.getByRole("option", { name: "Use big-org/hidden" }).click();
  await expect.element(picker).toHaveTextContent("big-org/hidden");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "big-org/hidden" }),
    }),
  });
});

it("shows the exact OWNER/REPO typed even with more than 100 longer names matching", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  const near = Array.from({ length: 100 }, (_, index) => ({
    fullName: `a${String(index).padStart(3, "0")}-octo/site`,
    private: false,
  }));
  state.repos = {
    "": reposListed({ repos: [...near, { fullName: "octo/site", private: false }] }),
  };
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  const picker = page.getByLabelText("Repository");
  await picker.click();
  await userEvent.fill(page.getByLabelText("Search repositories"), "octo/site");
  await page.getByRole("option", { name: "octo/site", exact: true }).click();
  await expect.element(picker).toHaveTextContent("octo/site");
});

it("keeps the chosen repository when the list changes, and Start waits on the list's reason", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": reposListed() };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await pickRepository("acme/docs");
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(start).toBeEnabled();

  // The GitHub connection was revoked meanwhile: nothing can run until it is reconnected.
  state.repos = { "": reposListed({ reason: "token_revoked", repos: [], login: null }) };
  window.dispatchEvent(new Event("focus"));
  await expect
    .element(page.getByRole("button", { name: "Reconnect GitHub", exact: true }))
    .toBeVisible();
  await expect.element(start).toBeDisabled();

  // The list can't be read any more: the choice stays, never the checkout's origin in its place.
  state.repos = { "": { state: "unsupported" } };
  window.dispatchEvent(new Event("focus"));
  await expect.element(page.getByRole("textbox", { name: "Repository" })).toHaveValue("acme/docs");
  await expect.element(start).toBeEnabled();
  await start.click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "acme/docs" }),
    }),
  });
});

it("asks Replace only for the repository whose submission it would replace", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": reposListed() };
  const earlier = "0123abcd-ef01-8234-8567-89abcdef0123";
  state.start
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new AgentdCommandError({
            message: "server question",
            notSetUp: false,
            replaceSubmission: earlier,
          }),
        ),
      ),
    )
    .mockResolvedValue(AsyncResult.success({ id: "hof-abc123", started: true, note: null }));
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await pickRepository("acme/docs");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const replace = page.getByRole("button", { name: "Replace", exact: true });
  await expect.element(replace).toBeVisible();

  await pickRepository("octo/site");
  await expect.element(replace).not.toBeInTheDocument();
  await expect.element(page.getByText(/Replace it with this one/)).not.toBeInTheDocument();

  // Back on the repository it was asked about, the question stands.
  await pickRepository("acme/docs");
  await replace.click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "acme/docs", replaceSubmission: earlier }),
    }),
  });
});

it("keeps a GitHub refusal with the repository it was for", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": reposListed() };
  state.start.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(
        new AgentdCommandError({
          message: "raw Engine refusal",
          notSetUp: false,
          cloudGitHubRefusal: "no_push",
        }),
      ),
    ),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await pickRepository("acme/docs");
  const start = page.getByRole("button", { name: "Start", exact: true });
  await start.click();
  const link = page.getByRole("link", { name: "Open repository on GitHub" });
  await expect.element(link).toHaveAttribute("href", "https://github.com/acme/docs");
  await expect.element(start).toBeDisabled();

  await pickRepository("octo/site");
  await expect.element(link).not.toBeInTheDocument();
  await expect.element(start).toBeEnabled();
});

it("drops the checkout's suggested check when the task runs on another repository", async () => {
  setup("feature/export");
  state.defaults = { estimate: null, check: "go test ./..." };
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": reposListed() };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Update the docs");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  const check = page.getByLabelText("Check command (optional)");
  await expect.element(check).toHaveValue("go test ./...");
  await pickRepository("acme/docs");
  await expect.element(check).toHaveValue("");
  await pickRepository("Acme/App");
  await expect.element(check).toHaveValue("go test ./...");
  await pickRepository("acme/docs");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      check: null,
      cloud: expect.objectContaining({ project: "acme/docs" }),
    }),
  });
});

it.each([
  { reason: "not_connected", role: "button", action: "Connect GitHub" },
  { reason: "token_revoked", role: "button", action: "Reconnect GitHub" },
  { reason: "app_not_installed", role: "link", action: "Install the GitHub App" },
] as const)(
  "shows the step for an empty repository list ($reason) once, and re-reads it on focus",
  async ({ reason, role, action }) => {
    setup("feature/export");
    state.cloud = cloudReady({ githubAvailable: true });
    state.github = { state: reason, repository: "acme/app", login: null, installUrl: INSTALL_APP };
    state.repos = { "": reposListed({ reason, repos: [], login: null }) };
    await using _screen = await renderDialog();
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
    const step = page.getByRole(role, { name: action, exact: true });
    await expect.element(step).toBeVisible();
    expect(step.elements()).toHaveLength(1);
    if (role === "link") await expect.element(step).toHaveAttribute("href", INSTALL_APP);
    await expect.element(page.getByLabelText("Repository")).not.toBeInTheDocument();
    const start = page.getByRole("button", { name: "Start", exact: true });
    await expect.element(start).toBeDisabled();

    // Back from GitHub or Console: the list is read again.
    state.repos = { "": reposListed() };
    state.github = { state: "ready", repository: "acme/app", login: "octo" };
    window.dispatchEvent(new Event("focus"));
    await expect.element(page.getByLabelText("Repository")).toHaveTextContent("acme/app");
    await expect.element(start).toBeEnabled();
  },
);

it("explains a connected account whose repositories have no App, with the Settings link", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": reposListed({ repos: [] }) };
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByText(/None of the repositories your GitHub account/))
    .toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Install or configure the LibraOS GitHub App" }))
    .toHaveAttribute("href", SETTINGS);
});

it("keeps a free-text repository field when Engine has no cloud repos, pinning what is typed", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": { state: "unsupported" } };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByText("GitHub: octo can push to acme/app")).toBeVisible();
  const field = page.getByRole("textbox", { name: "Repository" });
  await expect.element(field).toHaveValue("acme/app");
  await expect.element(page.getByText("Don’t see your repository?")).not.toBeInTheDocument();
  const start = page.getByRole("button", { name: "Start", exact: true });
  await userEvent.fill(field, "not a repository");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Enter the repository as OWNER/REPO.").first()).toBeVisible();
  await expect.element(start).toBeDisabled();
  // Typed as the checkout's origin, it is still sent: a later origin change can't redirect it.
  await userEvent.fill(field, "Acme/App");
  await userEvent.keyboard("{Enter}");
  await start.click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "Acme/App" }),
    }),
  });
});

it("uses a typed repository only once it is entered, keeping the field open meanwhile", async () => {
  setup("feature/export", false);
  state.cloud = cloudReady({ project: null, githubAvailable: true });
  state.repos = { "": { state: "unsupported" } };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  openStartTaskDialog(threadRef, drafted, { runOn: "cloud" });
  await using _screen = await renderDialog();
  const field = page.getByRole("textbox", { name: "Repository" });
  const start = page.getByRole("button", { name: "Start", exact: true });
  await field.click();
  // octo/s is a valid OWNER/REPO on the way to octo/site: it must not become the destination.
  await userEvent.keyboard("octo/site");
  await expect.element(field).toHaveValue("octo/site");
  await expect.element(start).toBeDisabled();
  await expect
    .element(page.getByText("Press Enter to use the repository you typed."))
    .toBeVisible();

  await page.getByRole("button", { name: "Use octo/site", exact: true }).click();
  await expect.element(field).toHaveValue("octo/site");
  await expect.element(start).toBeEnabled();
  // Editing it again holds Start until the new text is entered.
  await userEvent.keyboard("{Backspace}{Backspace}");
  await expect.element(start).toBeDisabled();
  await userEvent.keyboard("te{Enter}");
  await expect.element(field).toBeVisible();
  await start.click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "octo/site" }),
    }),
  });
});

it("keeps a repository still being typed when the list comes back, holding Start until it is used", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": { state: "unsupported" } };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  const field = page.getByRole("textbox", { name: "Repository" });
  const start = page.getByRole("button", { name: "Start", exact: true });
  await userEvent.fill(field, "octo/site");
  await expect.element(start).toBeDisabled();

  // The list recovers while octo/site is unused: it must not fall back to the checkout's acme/app.
  const repoReads = state.reposAsked.length;
  state.repos = { "": reposListed() };
  window.dispatchEvent(new Event("focus"));
  await expect.poll(() => state.reposAsked.length).toBeGreaterThan(repoReads);
  await expect.element(field).toHaveValue("octo/site");
  await expect.element(start).toBeDisabled();
  await expect
    .element(page.getByText("Press Enter to use the repository you typed."))
    .toBeVisible();

  await userEvent.keyboard("{Enter}");
  await expect.element(field).not.toBeInTheDocument();
  await expect.element(page.getByLabelText("Repository")).toHaveTextContent("octo/site");
  await start.click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ project: "octo/site" }),
    }),
  });
});

it("runs only on the checkout's origin through a Next server older than the repository list", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ githubAvailable: true });
  state.github = { state: "ready", repository: "acme/app", login: "octo" };
  state.repos = { "": { state: "server_outdated" } };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-abc123", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(
      page.getByText("Update this environment’s LibraOS Next server to choose another repository."),
    )
    .toBeVisible();
  // That server drops a chosen repository from Start, so none can be typed.
  await expect.element(page.getByRole("textbox", { name: "Repository" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  const sent = state.start.mock.lastCall?.[0];
  expect(sent?.input.cloud).not.toHaveProperty("project");
});

it("can't run a cloud task from an origin-less checkout through a Next server older than the list", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ project: null, githubAvailable: true });
  state.repos = { "": { state: "server_outdated" } };
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByText(/Update this environment’s LibraOS Next server to choose the GitHub/))
    .toBeVisible();
  await expect.element(page.getByRole("textbox", { name: "Repository" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
});

it("says a LibraOS cloud task needs the GitHub App on its repository and links its install page", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByText("Cloud tasks need the LibraOS GitHub App on acme/app."))
    .toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Install the GitHub App" }))
    .toHaveAttribute("href", INSTALL_APP);
  await expect
    .element(page.getByText(/An organization owner or repository admin installs it/))
    .toBeVisible();
});

it("links no LibraOS GitHub App for a separately hosted Job API", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ setupUrl: "https://jobs.example.com" });
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect.element(page.getByText(/A cloud task delivers a branch/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Install the GitHub App" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/LibraOS GitHub App/)).not.toBeInTheDocument();
});

it("names a missing GitHub App as the problem, with one install button beside it", async () => {
  setup("feature/export");
  state.cloud = cloudReady({ balanceUsd: null, problem: "repository" });
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(
      page
        .getByRole("alert")
        .filter({ hasText: "Cloud tasks need the LibraOS GitHub App on acme/app." }),
    )
    .toBeVisible();
  await expect
    .element(
      page.getByText(
        "The repository owner must install the Cloud Workers GitHub App on this repository.",
      ),
    )
    .toBeVisible();
  expect(page.getByRole("link", { name: "Install the GitHub App" }).elements()).toHaveLength(1);
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
});

it("puts the install button by a drafted cloud task's problem while its inputs are folded", async () => {
  setup("feature/export", true, { agentdRunTasksOn: "cloud" });
  state.cloud = cloudReady({ balanceUsd: null, problem: "repository" });
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  await expect
    .element(
      card.getByText(
        "The repository owner must install the Cloud Workers GitHub App on this repository.",
      ),
    )
    .toBeVisible();
  await expect
    .element(card.getByRole("link", { name: "Install the GitHub App" }))
    .toHaveAttribute("href", INSTALL_APP);
  await expect.element(card.getByRole("button", { name: "Start" })).toBeDisabled();
});

it("offers no Keep the current key once a replacement key is on its way", async () => {
  setup("feature/export", false);
  let answer: (value: unknown) => void = () => {};
  state.configure.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const cancel = vi.fn();
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <CloudWorkersSetup
        environmentId={thread.environmentId}
        canConfigure
        setupNeedsUpgrade={false}
        setupUrl="https://cloud-api.libraos.com"
        onCancel={cancel}
      />
    </AppAtomRegistryProvider>,
  );
  const keep = page.getByRole("button", { name: "Keep the current key" });
  await expect.element(keep).toBeEnabled();
  await userEvent.fill(page.getByLabelText("Cloud Workers account key"), "new-key");
  await page.getByRole("button", { name: "Set up Cloud Workers" }).click();
  await expect.element(page.getByRole("button", { name: "Setting up…" })).toBeVisible();
  await expect.element(keep).toBeDisabled();
  answer(AsyncResult.success({ balanceUsd: 1 }));
  await expect.element(page.getByText(/Cloud Workers are set up/)).toBeVisible();
  expect(cancel).not.toHaveBeenCalled();
});

const renderSetup = (props: Partial<Parameters<typeof CloudWorkersSetup>[0]> = {}) =>
  render(
    <AppAtomRegistryProvider>
      <CloudWorkersSetup
        environmentId={thread.environmentId}
        canConfigure
        setupNeedsUpgrade={false}
        setupUrl="https://cloud-api.libraos.com"
        {...props}
      />
    </AppAtomRegistryProvider>,
  );
const turnOn = () => page.getByRole("button", { name: "Turn on Cloud Workers" });
const cloudSignIn = {
  purpose: "cloud",
  userCode: "ABCD-EFGH",
  verificationUri: "https://console.libraos.com/device",
  verificationUriComplete: "https://console.libraos.com/device?user_code=ABCD-EFGH",
  expiresAt: 0,
};

it("turns Cloud Workers on for a signed-in account with an approval and no key to paste", async () => {
  setup("feature/export", false);
  state.account = { email: "jo@example.com", workspace: "Acme" };
  let approve: (value: unknown) => void = () => {};
  state.signInStart.mockResolvedValueOnce(AsyncResult.success(cloudSignIn));
  state.signInWait.mockReturnValueOnce(new Promise((resolve) => (approve = resolve)));
  const configured = vi.fn();
  await using _screen = await renderSetup({ onConfigured: configured });
  // The paste box stays for a key the person made themselves.
  await expect.element(page.getByLabelText("Cloud Workers account key")).toBeVisible();
  await turnOn().click();
  expect(state.signInStart).toHaveBeenCalledWith({
    environmentId: thread.environmentId,
    input: { purpose: "cloud" },
  });
  await expect.element(page.getByText("ABCD-EFGH")).toBeVisible();
  await page.getByRole("button", { name: "Continue in browser" }).click();
  expect(state.openSignInPage).toHaveBeenCalledWith(cloudSignIn.verificationUriComplete);
  expect(configured).not.toHaveBeenCalled();
  approve(AsyncResult.success({}));
  await expect.element(page.getByText("Cloud Workers are set up.")).toBeVisible();
  expect(configured).toHaveBeenCalledOnce();
  expect(state.configure).not.toHaveBeenCalled();
});

it("says why Cloud Workers were not turned on and keeps the paste box", async () => {
  setup("feature/export", false);
  state.account = { email: "jo@example.com", workspace: "Acme" };
  state.signInStart.mockResolvedValueOnce(
    AsyncResult.failure(Cause.fail(new Error("Cloud Workers already have an account key."))),
  );
  await using _screen = await renderSetup();
  await turnOn().click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Cloud Workers already have an account key.");
  await expect.element(turnOn()).toBeEnabled();
  await expect.element(page.getByLabelText("Cloud Workers account key")).toBeVisible();
  expect(state.signInWait).not.toHaveBeenCalled();
});

it("offers no Turn on Cloud Workers without a sign-in, for another Job API, or to replace a key", async () => {
  setup("feature/export", false);
  {
    await using _screen = await renderSetup();
    await expect.element(page.getByLabelText("Cloud Workers account key")).toBeVisible();
    await expect.element(turnOn()).not.toBeInTheDocument();
  }
  state.account = { email: "jo@example.com", workspace: "Acme" };
  {
    await using _screen = await renderSetup({ setupUrl: "https://jobs.example.com" });
    await expect.element(page.getByLabelText("Cloud Workers account key")).toBeVisible();
    await expect.element(turnOn()).not.toBeInTheDocument();
  }
  await using _screen = await renderSetup({ onCancel: () => {} });
  await expect.element(page.getByLabelText("Cloud Workers account key")).toBeVisible();
  await expect.element(turnOn()).not.toBeInTheDocument();
});

it("keeps the Console link and asks for libraos-engine upgrade when agentd has no cloud setup", async () => {
  setup("feature/export");
  state.cloud = cloudReady({
    balanceUsd: null,
    problem: "setup",
    canConfigure: false,
    setupNeedsUpgrade: true,
  });
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await expect
    .element(page.getByRole("link", { name: "Open Cloud Workers setup in LibraOS Console" }))
    .toBeVisible();
  await expect.element(page.getByText(/libraos-engine upgrade$/)).toBeVisible();
  await expect.element(page.getByLabelText("Cloud Workers account key")).not.toBeInTheDocument();
});

it("asks to update LibraOS Next, not Engine, when the server can't set up and names no upgrade", async () => {
  // A server from before setupNeedsUpgrade said false for the newest Engine too, as does a desktop
  // app whose own Engine is older than cloud setup: updating LibraOS Next there comes first.
  setup("feature/export");
  await using _screen = await renderSetup({ canConfigure: false });
  await expect
    .element(page.getByRole("link", { name: "Open Cloud Workers setup in LibraOS Console" }))
    .toBeVisible();
  await expect.element(page.getByText(/update LibraOS Next on this environment/)).toBeVisible();
  await expect.element(page.getByText(/libraos-(engine|core)/)).not.toBeInTheDocument();
  await expect.element(page.getByLabelText("Cloud Workers account key")).not.toBeInTheDocument();
});

it("asks for libraos-engine cloud setup, never an upgrade, when agentd didn't offer setup", async () => {
  setup("feature/export");
  await using _screen = await renderSetup({ canConfigure: undefined });
  await expect
    .element(page.getByRole("link", { name: "Open Cloud Workers setup in LibraOS Console" }))
    .toBeVisible();
  await expect.element(page.getByText(/libraos-engine cloud setup$/)).toBeVisible();
  await expect.element(page.getByText(/upgrade/)).not.toBeInTheDocument();
  await expect.element(page.getByLabelText("Cloud Workers account key")).not.toBeInTheDocument();
});

it("lists Your subscription as disabled while agentd can't run subscription jobs", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await page.getByRole("combobox", { name: "Model access" }).click();
  await expect
    .element(
      page.getByRole("option", {
        name: "Your subscription (needs LibraOS Engine v0.1.14 or later)",
      }),
    )
    .toHaveAttribute("aria-disabled", "true");
});

it("starts a cloud task on the Claude plan agentd has set up, never choosing it by default", async () => {
  setup("feature/export");
  state.gateway = true;
  state.cloud = cloudReady({
    subscription: {
      claude: plan({ expiresAbout: "2027-11-01" }),
      codex: plan({ supported: false, configured: false, valid: null }),
      setupUnavailable: false,
    },
  });
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  const access = page.getByRole("combobox", { name: "Model access" });
  await expect.element(access).toHaveTextContent("LibraOS");
  await access.click();
  await page.getByRole("option", { name: "Your subscription" }).click();
  await expect
    .element(
      page.getByText(
        "Using the Claude token LibraOS Engine has set up. It runs out about Nov 1, 2027.",
      ),
    )
    .toBeVisible();
  // The optional file stays folded while agentd has a token, and nothing optional takes focus.
  await expect
    .element(page.getByLabelText("Claude token file path (optional)"))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Use a different token file" }).click();
  await expect.element(page.getByLabelText("Claude token file path (optional)")).toHaveValue("");
  await expect.element(page.getByLabelText("Claude token file path (optional)")).not.toHaveFocus();
  await expect.element(page.getByText(/^Billed to your Claude plan\./)).toBeVisible();
  await expect.element(page.getByText(/budget up to \$5\.00 · your Claude plan/)).toBeVisible();

  await page.getByRole("combobox", { name: "Plan" }).click();
  await expect
    .element(page.getByRole("option", { name: "ChatGPT (Codex): needs a newer LibraOS Engine" }))
    .toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");

  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: null,
      cloud: { budget: "60m,$5", modelAccess: "subscription", plan: "claude" },
    },
  });
});

it("says how to set up a plan with no credential, and starts with a chosen file", async () => {
  setup("feature/export");
  state.cloud = cloudReady({
    subscription: {
      claude: plan({ configured: false, valid: null }),
      codex: plan({ configured: false, valid: null }),
      setupUnavailable: false,
    },
  });
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("combobox", { name: "Model access" }).click();
  await page.getByRole("option", { name: "Your subscription" }).click();
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect.element(page.getByText(/claude setup-token$/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Copy command" })).toBeVisible();
  await expect
    .element(page.getByText("Set up your Claude plan, or choose another model access."))
    .toBeVisible();
  await expect.element(start).toBeDisabled();

  await page.getByRole("combobox", { name: "Plan" }).click();
  await page.getByRole("option", { name: "ChatGPT (Codex)" }).click();
  await expect.element(page.getByText(/codex login$/)).toBeVisible();
  await expect
    .element(page.getByText(/absolute path of Codex’s auth.json on that machine/))
    .toBeVisible();
  await expect.element(page.getByText(/^Billed to your ChatGPT plan\./)).toBeVisible();
  await userEvent.fill(
    page.getByLabelText("ChatGPT auth.json path (optional)"),
    "/home/me/.codex/auth.json",
  );
  await expect.element(start).toBeEnabled();
  await start.click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: null,
      cloud: {
        budget: "60m,$5",
        modelAccess: "subscription",
        plan: "codex",
        codexAuthFile: "/home/me/.codex/auth.json",
      },
    },
  });
});

it("sets a plan up from the dialog: a pasted Claude token sent once, a ChatGPT sign-in found", async () => {
  setup("feature/export");
  const auth = "C:\\Users\\me\\.codex\\auth.json";
  const token = `sk-ant-oat01-${"a".repeat(40)}`;
  state.cloud = cloudReady({
    subscription: {
      claude: plan({ configured: false, valid: null }),
      codex: plan({ configured: false, valid: null }),
      // A Windows server that sets plans up.
      setupUnavailable: true,
      planSetup: true,
      codexSignIn: auth,
    },
  });
  const refusal = "error: cloud.claude_token_file must hold the token from claude setup-token";
  state.planSetup
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new AgentdCommandError({ message: refusal, notSetUp: false })),
      ),
    )
    .mockResolvedValue(AsyncResult.success({}));
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await page.getByRole("combobox", { name: "Model access" }).click();
  await page.getByRole("option", { name: "Your subscription" }).click();
  await expect.element(page.getByText(/claude setup-token$/)).toBeVisible();
  await expect.element(page.getByText(/isn’t available on Windows/)).not.toBeInTheDocument();
  const paste = page.getByLabelText("Paste the token it prints");
  await expect.element(paste).toHaveAttribute("type", "password");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect.element(save).toBeDisabled();
  await userEvent.fill(paste, token);
  await save.click();
  // Cleared once sent, whatever agentd answers; its refusal is shown as said.
  await expect.element(paste).toHaveValue("");
  await expect.element(page.getByText(refusal)).toBeVisible();
  expect(state.cloudRefresh).not.toHaveBeenCalled();
  await userEvent.fill(paste, token);
  await userEvent.keyboard("{Enter}");
  await expect.element(paste).toHaveValue("");
  expect(state.planSetup).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: { plan: "claude", token },
  });
  await expect.poll(() => state.cloudRefresh.mock.calls.length).toBeGreaterThan(0);
  await expect.element(page.getByText(token)).not.toBeInTheDocument();

  // ChatGPT: the sign-in Codex saved is offered in place of codex login, its path never sent.
  await page.getByRole("combobox", { name: "Plan" }).click();
  await page.getByRole("option", { name: "ChatGPT (Codex)" }).click();
  await expect
    .element(page.getByText(/^Codex has a sign-in saved on that machine, in /))
    .toHaveTextContent(
      `Codex has a sign-in saved on that machine, in ${auth}. LibraOS Engine checks that it’s a ChatGPT sign-in.`,
    );
  await expect.element(page.getByText(/codex login$/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Use this sign-in" }).click();
  expect(state.planSetup).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: { plan: "codex" },
  });
});

it("keeps each model access mode's key paths to itself and submits only the shown ones", async () => {
  setup("feature/export");
  state.cloud = cloudReady({
    subscription: {
      claude: plan({ configured: false, valid: null }),
      codex: plan({ configured: false, valid: null }),
      setupUnavailable: false,
    },
  });
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  const access = page.getByRole("combobox", { name: "Model access" });
  await access.click();
  await page.getByRole("option", { name: "Your API key" }).click();
  await userEvent.fill(page.getByLabelText("OpenAI key file path"), "/home/me/openai.key");

  await access.click();
  await page.getByRole("option", { name: "Your subscription" }).click();
  const token = page.getByLabelText("Claude token file path (optional)");
  await expect.element(token).toHaveValue("");
  await expect.element(token).not.toHaveFocus();
  await userEvent.fill(token, "/home/me/claude.token");

  await access.click();
  await page.getByRole("option", { name: "Your API key" }).click();
  await expect
    .element(page.getByLabelText("OpenAI key file path"))
    .toHaveValue("/home/me/openai.key");
  await expect.element(page.getByLabelText("Anthropic key file path")).toHaveValue("");

  await access.click();
  await page.getByRole("option", { name: "Your subscription" }).click();
  await expect.element(token).toHaveValue("/home/me/claude.token");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledExactlyOnceWith({
    environmentId: thread.environmentId,
    input: {
      cwd: "/repo/worktrees/export",
      goal: "Fix export",
      accept: [],
      check: null,
      cloud: {
        budget: "60m,$5",
        modelAccess: "subscription",
        plan: "claude",
        claudeTokenFile: "/home/me/claude.token",
      },
    },
  });
});

it.each([
  {
    unanswered: "agentd",
    reason:
      "Couldn’t reach LibraOS Engine to check Cloud Workers. Retry, or choose Edit and turn off Run in the cloud to run this task here.",
  },
  {
    unanswered: "git",
    reason:
      "Couldn’t read this checkout’s origin for Cloud Workers. Retry, or choose Edit and turn off Run in the cloud to run this task here.",
  },
])(
  "keeps a cloud Start in the cloud while $unanswered doesn't answer the probe, until turned off",
  async ({ unanswered, reason }) => {
    setup("feature/export", false, { agentdRunTasksOn: "cloud" });
    if (unanswered === "agentd") state.cloudError = new Error("agentd timed out");
    else state.cloud = cloudReady({ project: null, checkoutUnknown: true });
    state.start.mockResolvedValue(
      AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
    );
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <TaskDraftCard threadRef={threadRef} fields={{ ...drafted, budget: "30m,$2" }} />
          <StartTaskDialogHost />
        </ToastProvider>
      </AppAtomRegistryProvider>,
    );
    const card = page.getByRole("region", { name: "Drafted task" });
    await expect.element(card.getByText(reason)).toBeVisible();
    await expect.element(card.getByRole("button", { name: "Start" })).toBeDisabled();
    // The cap shown is the cloud's, never the drafted local budget.
    await expect
      .element(card.getByText("Cloud Workers · budget up to $5.00 · check: pnpm test"))
      .toBeVisible();
    await card.getByRole("button", { name: "Retry" }).click();
    expect(state.cloudRefresh).toHaveBeenCalled();

    openStartTaskDialog(threadRef, drafted);
    const dialog = page.getByRole("dialog");
    const start = dialog.getByRole("button", { name: "Start", exact: true });
    const option = dialog.getByRole("checkbox", { name: "Run in the cloud" });
    await expect.element(option).toBeChecked();
    await expect.element(start).toBeDisabled();
    await expect.element(dialog.getByLabelText("Worker")).not.toBeInTheDocument();
    await dialog.getByRole("button", { name: "Retry" }).click();
    // Only turning cloud off runs the task here.
    await option.click();
    await expect.element(start).toBeEnabled();
    await start.click();
    await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
    expect(state.start).toHaveBeenCalledExactlyOnceWith({
      environmentId: thread.environmentId,
      input: expect.objectContaining({ worker: "opencode" }),
    });
  },
);

it("answers a replacement question on the draft card itself", async () => {
  setup("feature/export", false, { agentdRunTasksOn: "cloud" });
  state.cloud = cloudReady();
  const earlier = "0123abcd-ef01-8234-8567-89abcdef0123";
  const question = AsyncResult.failure(
    Cause.fail(
      new AgentdCommandError({
        message: "server question",
        notSetUp: false,
        replaceSubmission: earlier,
      }),
    ),
  );
  state.start
    .mockResolvedValueOnce(question)
    .mockResolvedValueOnce(question)
    .mockResolvedValueOnce(AsyncResult.success({ id: "hof-123abc", started: true, note: null }));
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  const asked = card.getByText(/Replace it with this one\?/);
  await card.getByRole("button", { name: "Start" }).click();
  await expect.element(asked).toBeVisible();
  await card.getByRole("button", { name: "Don’t replace" }).click();
  await expect.element(asked).not.toBeInTheDocument();
  await card.getByRole("button", { name: "Start" }).click();
  await card.getByRole("button", { name: "Replace", exact: true }).click();
  await expect.element(card.getByText(/Task hof-123abc is in Background tasks/)).toBeVisible();
  expect(state.start).toHaveBeenCalledTimes(3);
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      cloud: expect.objectContaining({ replaceSubmission: earlier }),
    }),
  });
});

it("follows a cloud task the draft card saved but agentd didn't confirm until it starts", async () => {
  setup("feature/export", false, { agentdRunTasksOn: "cloud" });
  state.cloud = cloudReady();
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: false, note: "Recorded." }),
  );
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  expect(state.tasks).not.toHaveBeenCalled();
  await card.getByRole("button", { name: "Start" }).click();
  await expect.element(card.getByText("Recorded.")).toBeVisible();
  // Its task list subscription drives the cloud sync fallback with the tasks pane closed.
  expect(state.tasks).toHaveBeenCalledWith(thread.environmentId);
  state.rows = [{ id: "hof-aabbcc", cloudState: "running" }];
  for (const listener of state.rowListeners) listener();
  await expect
    .element(
      card.getByText(
        "Task hof-aabbcc started in Cloud Workers. Check Background tasks for its progress.",
      ),
    )
    .toBeVisible();
  await expect.element(card.getByText("Recorded.")).not.toBeInTheDocument();
});

it("offers Retry on the LibraOS Engine page when agentd didn't answer the cloud probe", async () => {
  setup("feature/export", false);
  state.cloud = { ...cloudReady(), unreachable: true };
  await using _screen = await render(<AgentdPageCloud environmentId={thread.environmentId} />);
  await expect.element(page.getByText("LibraOS balance unavailable.")).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(state.cloudRefresh).toHaveBeenCalled();
});

it("keeps Start disabled until each BYOK path is checked, and says when one can't be read or checked", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  await using _screen = await renderDialog();
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await page.getByRole("combobox", { name: "Model access" }).click();
  await page.getByRole("option", { name: "Your API key" }).click();
  const start = page.getByRole("button", { name: "Start", exact: true });
  const anthropic = page.getByLabelText("Anthropic key file path");
  await userEvent.fill(anthropic, "/home/me/new.key");
  await expect.element(page.getByText("Checking this key file…")).toBeVisible();
  await expect.element(start).toBeDisabled();

  state.keyFiles["/home/me/gone.key"] = { provider: null, readable: false, openToOthers: false };
  await userEvent.fill(anthropic, "/home/me/gone.key");
  await expect
    .element(page.getByText(/Couldn’t read \/home\/me\/gone.key on this environment’s machine/))
    .toBeVisible();
  await expect.element(start).toBeDisabled();
  expect(state.start).not.toHaveBeenCalled();
  // Recreated at the same path: Check again reads it again.
  state.keyFiles["/home/me/gone.key"] = {
    provider: "anthropic",
    readable: true,
    openToOthers: false,
  };
  await page.getByRole("button", { name: "Check again" }).click();
  await expect.element(start).toBeEnabled();

  // A connection without filesystem read can't check the file: agentd checks it on Start.
  state.keyFilesDenied.add("/home/me/team.key");
  await userEvent.fill(anthropic, "/home/me/team.key");
  await expect
    .element(page.getByText(/This connection can’t read files on this environment’s machine/))
    .toBeVisible();
  await expect.element(start).toBeEnabled();
});

/** Opens the Start dialog with Cloud Workers and Your API key chosen. */
async function renderKeyFileDialog() {
  await using stack = new AsyncDisposableStack();
  stack.use(await renderDialog());
  await page.getByRole("checkbox", { name: "Run in the cloud" }).click();
  await page.getByRole("combobox", { name: "Model access" }).click();
  await page.getByRole("option", { name: "Your API key" }).click();
  return stack.move();
}

function openaiKeyFile(path: string) {
  state.keyFiles[path] = { provider: "openai", readable: true, openToOthers: false };
}

it("checks each BYOK key file's provider and privacy before Start", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  state.keyFiles = {
    "/home/me/anthropic.key": { provider: "anthropic", readable: true, openToOthers: false },
    "/home/me/shared.key": { provider: "openai", readable: true, openToOthers: true },
  };
  openaiKeyFile("/home/me/openai.key");
  state.fixKeyFile.mockResolvedValue(
    AsyncResult.success({ provider: "openai", readable: true, openToOthers: false }),
  );
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderKeyFileDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  const start = page.getByRole("button", { name: "Start", exact: true });
  const openai = page.getByLabelText("OpenAI key file path");
  await userEvent.fill(openai, "/home/me/anthropic.key");
  await expect
    .element(page.getByText("This is an Anthropic key; choose it under Anthropic key file."))
    .toBeVisible();
  await expect.element(start).toBeDisabled();

  await userEvent.fill(openai, "/home/me/shared.key");
  await expect
    .element(
      page.getByText(
        "/home/me/shared.key can be read by other users. Run chmod 600 /home/me/shared.key, then try again.",
      ),
    )
    .toBeVisible();
  await expect.element(start).toBeDisabled();
  await page.getByRole("button", { name: "Fix permissions" }).click();
  expect(state.fixKeyFile).toHaveBeenCalledWith({
    environmentId: thread.environmentId,
    input: { path: "/home/me/shared.key" },
  });
  // Fixed in a terminal instead: Check again reads the same path anew.
  openaiKeyFile("/home/me/shared.key");
  await page.getByRole("button", { name: "Check again" }).click();
  await expect.element(page.getByText(/can be read by other users/)).not.toBeInTheDocument();
  await expect.element(start).toBeEnabled();

  await userEvent.fill(openai, "/home/me/openai.key");
  await expect.element(start).toBeEnabled();
  await start.click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
});

/** Starts a cloud task with an OpenAI key file, as one that worked: the next dialog remembers it. */
async function startWithOpenAiKey(path: string) {
  openaiKeyFile(path);
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-123abc", started: true, note: null }),
  );
  await using _screen = await renderKeyFileDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("OpenAI key file path"), path);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-123abc.")).toBeVisible();
}

it("keeps the key path a started task was sent with, not one the cloud refused", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  await startWithOpenAiKey("/home/me/openai.key");
  // The next task starts with the path that was sent, in its own field.
  openStartTaskDialog(threadRef);
  {
    // A task agentd recorded but the cloud didn't take keeps the last path that worked.
    openaiKeyFile("/home/me/other.key");
    state.start.mockResolvedValue(
      AsyncResult.success({ id: "hof-456def", started: false, note: "Refused." }),
    );
    await using _screen = await renderKeyFileDialog();
    await expect
      .element(page.getByLabelText("OpenAI key file path"))
      .toHaveValue("/home/me/openai.key");
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await userEvent.fill(page.getByLabelText("OpenAI key file path"), "/home/me/other.key");
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect.element(page.getByText("Refused.")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).first().click();
  }
  openStartTaskDialog(threadRef);
  await using _screen = await renderKeyFileDialog();
  await expect
    .element(page.getByLabelText("OpenAI key file path"))
    .toHaveValue("/home/me/openai.key");
  await expect.element(page.getByLabelText("Anthropic key file path")).toHaveValue("");
});

it("never shows an earlier submission's task as this draft's start, nor keeps its key path", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  await startWithOpenAiKey("/home/me/openai.key");
  openStartTaskDialog(threadRef);
  {
    openaiKeyFile("/home/me/draft.key");
    state.start.mockResolvedValue(
      AsyncResult.success({ id: "hof-777eee", started: false, earlier: true, note: "Earlier." }),
    );
    await using _screen = await renderKeyFileDialog();
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await userEvent.fill(page.getByLabelText("OpenAI key file path"), "/home/me/draft.key");
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect.element(page.getByText("Earlier.")).toBeVisible();
    await expect
      .element(page.getByText(/LibraOS Engine saved task hof-777eee/))
      .not.toBeInTheDocument();
    state.rows = [{ id: "hof-777eee", cloudState: "running" }];
    for (const listener of state.rowListeners) listener();
    await expect
      .element(page.getByText(/Task hof-777eee started in Cloud Workers/))
      .not.toBeInTheDocument();
    await expect.element(page.getByText("Earlier.")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).first().click();
  }
  openStartTaskDialog(threadRef);
  await using _screen = await renderKeyFileDialog();
  await expect
    .element(page.getByLabelText("OpenAI key file path"))
    .toHaveValue("/home/me/openai.key");
});

it("keeps the key path of a task saved without a receipt once sync shows it started, after the dialog was closed", async () => {
  setup("feature/export");
  state.cloud = cloudReady();
  openaiKeyFile("/home/me/later.key");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-789aaa", started: false, note: "Recorded." }),
  );
  {
    await using _screen = await renderKeyFileDialog();
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await userEvent.fill(page.getByLabelText("OpenAI key file path"), "/home/me/later.key");
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect.element(page.getByText("Recorded.")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).first().click();
    await expect.element(page.getByText("Recorded.")).not.toBeInTheDocument();
    state.rows = [{ id: "hof-789aaa", cloudState: "running" }];
    for (const listener of state.rowListeners) listener();
  }
  openStartTaskDialog(threadRef);
  await using _screen = await renderKeyFileDialog();
  await expect
    .element(page.getByLabelText("OpenAI key file path"))
    .toHaveValue("/home/me/later.key");
});

const CREDITS: LibraosGatewayOwnerCredits = {
  availableUsd: 12,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [],
  creditsUrl: "https://console.libraos.com/credits",
  plan: null,
};

const ROUTE = {
  setting: "auto",
  eligible: true,
  reason: null,
  funding: "plan",
  availableNowPercent: 40,
  maxRunning: null,
  busy: false,
  upgradeUrl: "https://console.libraos.com/plans",
  creditsUrl: "https://console.libraos.com/credits",
  overageUrl: "https://console.libraos.com/plans#overage",
} as const;

function setupRouting(route: Partial<typeof ROUTE> | Record<string, unknown> = {}) {
  setup("feature/export");
  state.worker = "codex";
  state.cloud = {
    supported: true,
    routing: true,
    githubAvailable: false,
    project: "acme/app",
    balanceUsd: 20,
    balanceText: null,
    defaultBudget: "30m,$2",
    problem: null,
  };
  state.credits = {
    ...CREDITS,
    plan: { name: "Plus", overage: false },
    route: { ...ROUTE, ...route } as LibraosCloudRoute,
  };
}

it("lets Engine place a task by default, needing no dollar budget, when the account routes", async () => {
  setupRouting();
  await using _screen = await renderDialog();
  await expect.element(page.getByText("Cloud Worker · plan allowance")).toBeVisible();
  await expect.element(page.getByLabelText("Run on")).toHaveTextContent("Automatic");
  await expect
    .element(page.getByRole("checkbox", { name: "Run in the cloud" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByLabelText("Budget (optional)")).toHaveValue("");
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValueOnce(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null, placement: "cloud" }),
  );
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({
      goal: "Fix export",
      worker: "codex",
      where: "auto",
      budget: "60m",
      cwd: "/repo/worktrees/export",
    }),
  });
  await expect.element(page.getByText("Runs on a Cloud Worker.")).toBeVisible();
});

it("repeats an automatic Start's key after a lost answer and follows a cloud offer Engine kept pending", async () => {
  setupRouting();
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start
    .mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(new AgentdCommandError({ notSetUp: false, message: "timed out" })),
      ),
    )
    .mockResolvedValueOnce(
      AsyncResult.success({ id: "hof-aabbcc", started: false, note: null, placement: "cloud" }),
    );
  const start = page.getByRole("button", { name: "Start", exact: true });
  await start.click();
  await expect.element(page.getByText("timed out")).toBeVisible();
  await start.click();
  const keys = state.start.mock.calls.map(([call]) => (call.input as { idem?: string }).idem);
  expect(keys).toHaveLength(2);
  expect(keys[0]).toMatch(/^next-/);
  expect(keys[1]).toBe(keys[0]);
  // Engine owns the pending cloud offer: no local Retry it would refuse.
  await expect
    .element(
      page.getByText(
        "LibraOS Engine saved task hof-aabbcc, but it didn’t start in Cloud Workers. Check Background tasks for updates before trying again.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
});

it("sends an unanswered automatic Start's own request again from a reopened dialog, and a new key once it can't make a second task", async () => {
  setupRouting();
  const failure = (message: string) =>
    AsyncResult.failure(Cause.fail(new AgentdCommandError({ notSetUp: false, message })));
  const inputs = () =>
    state.start.mock.calls.map(
      ([call]) => call.input as { idem?: string; budget?: string; push?: boolean },
    );
  const start = () => page.getByRole("button", { name: "Start", exact: true }).click();
  const write = async (goal: string) => {
    await userEvent.fill(page.getByLabelText("Goal"), goal);
    await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  };
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 2 };
  state.start.mockResolvedValueOnce(failure("timed out"));
  {
    await using _screen = await renderDialog();
    await write("Fix the lost answer");
    await page.getByRole("button", { name: "Push and run in cloud" }).click();
    await expect.element(page.getByText("timed out")).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  // The push went through, so nothing offers it now: Engine refuses the key without it.
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 0 };
  openStartTaskDialog(threadRef);
  await using _again = await renderDialog();
  await write("Fix the lost answer");
  // Engine cancelled the first one's task, so its key makes no other: the next goes on by itself.
  state.start
    .mockResolvedValueOnce(
      failure("error: the task this --idem key made, hof-aabbcc, was cancelled (…); use a new key"),
    )
    .mockResolvedValueOnce(failure("timed out again"));
  await start();
  await expect.element(page.getByText("timed out again")).toBeVisible();
  const [first, repeated, fresh] = inputs();
  expect(first).toMatchObject({ where: "auto", push: true });
  expect(repeated).toEqual(first);
  expect(fresh?.idem).not.toBe(first?.idem);
  state.start.mockResolvedValueOnce(failure("timed out"));
  await write("Fix the lost answer twice");
  await start();
  await expect.poll(() => inputs().length).toBe(4);
  expect(inputs()[3]?.idem).not.toBe(fresh?.idem);
  state.start.mockResolvedValueOnce(
    failure("error: idempotency key reused with different request"),
  );
  await start();
  await expect
    .element(page.getByText(/An earlier Start of this task reached LibraOS Engine/))
    .toBeVisible();
});

it("says an automatic cloud task's cap from credits and what recent jobs on its worker's tool cost", async () => {
  setupRouting({ funding: "credits", availableNowPercent: null });
  state.defaults = { estimate: { ...estimate, low: 0.1, high: 0.2 }, check: null };
  state.cloudEstimates = {
    codex: { jobs: 214, lowUsd: 0.38, medianUsd: 0.91, highUsd: 2.4 },
    claude: { jobs: 99, lowUsd: 5, medianUsd: 6, highUsd: 7 },
  };
  await using _screen = await renderDialog();
  await expect.element(page.getByText("Cloud Worker · credits")).toBeVisible();
  // Credits have no plan to set the cap.
  await expect
    .element(page.getByText(/your account’s suggested budget sets its limit/))
    .toBeVisible();
  await expect
    .element(page.getByText("Usually US$0.38–US$2.40 (median US$0.91, from 214 recent jobs)"))
    .toBeVisible();
  // Left blank, Engine applies the account's own cap, which Next can't read: no local default.
  await expect.element(page.getByText(/^Stops at/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/similar tasks cost/)).not.toBeInTheDocument();
  await expect.element(page.getByText("Codex · time limit 60 min · no check")).toBeVisible();
  // Credits pay the whole cap the person names.
  await userEvent.fill(page.getByLabelText("Budget (optional)"), "60m,$4");
  await expect.element(page.getByText("Stops at US$4", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Codex · budget up to $4.00 · no check")).toBeVisible();
  expect(new Set(state.estimatesAsked)).toEqual(new Set(["codex"]));
});

it("sends an automatic budget typed as the local default as typed, dollars and all", async () => {
  setupRouting({ funding: "credits", availableNowPercent: null });
  await using _screen = await renderDialog();
  await expect.element(page.getByText("Codex · time limit 60 min · no check")).toBeVisible();
  const budget = page.getByLabelText("Budget (optional)");
  await userEvent.fill(budget, "60m,$5");
  await expect.element(budget).toHaveValue("60m,$5");
  await expect.element(page.getByText("Stops at US$5", { exact: true })).toBeVisible();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await expect.element(budget).toHaveValue("60m,$5");
  state.start.mockResolvedValueOnce(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null, placement: "cloud" }),
  );
  await page.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ where: "auto", budget: "60m,$5" }),
  });
});

it("keeps a drafted automatic task's blank budget blank through Edit", async () => {
  setupRouting({ funding: "credits", availableNowPercent: null });
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
        <StartTaskDialogHost />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  // The dialog atom outlives a test; close one an earlier test left open.
  if (page.getByRole("dialog").query() !== null) {
    await page.getByRole("button", { name: "Cancel" }).click();
  }
  await page
    .getByRole("region", { name: "Drafted task" })
    .getByRole("button", { name: "Edit" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Edit" }).click();
  await expect.element(dialog.getByLabelText("Budget (optional)")).toHaveValue("");
  state.start.mockResolvedValueOnce(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null, placement: "cloud" }),
  );
  await dialog.getByRole("button", { name: "Start", exact: true }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ where: "auto", budget: "60m" }),
  });
});

it("names no cap for an automatic cloud task on a plan, whose allowance can lower it", async () => {
  setupRouting();
  state.cloudEstimates = { codex: { jobs: 214, lowUsd: 0.38, medianUsd: 0.91, highUsd: 2.4 } };
  await using _screen = await renderDialog();
  await expect.element(page.getByText("Cloud Worker · plan allowance")).toBeVisible();
  await userEvent.fill(page.getByLabelText("Budget (optional)"), "60m,$4");
  await expect.element(page.getByText("Codex · budget up to $4.00 · no check")).toBeVisible();
  await expect.element(page.getByText(/^Usually US\$0\.38/)).toBeVisible();
  await expect.element(page.getByText(/^Stops at/)).not.toBeInTheDocument();
});

it("says a drafted automatic cloud task's cap and what recent cloud jobs cost on its card", async () => {
  setupRouting({ funding: "credits", availableNowPercent: null });
  state.worker = "claude";
  state.cloudEstimates = { claude: { jobs: 42, lowUsd: 0.4, medianUsd: 1.25, highUsd: 3 } };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={{ ...drafted, budget: "60m,$4" }} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  await expect.element(card.getByText("Cloud Worker · credits")).toBeVisible();
  await expect.element(card.getByText("Stops at US$4", { exact: true })).toBeVisible();
  await expect
    .element(card.getByText("Usually US$0.40–US$3 (median US$1.25, from 42 recent jobs)"))
    .toBeVisible();
  expect(new Set(state.estimatesAsked)).toEqual(new Set(["claude"]));
});

it("reads no cloud estimate for an automatic task Engine would keep here", async () => {
  setupRouting({ eligible: false, reason: "allowance_exhausted" });
  state.defaults = { estimate: { ...estimate, low: 0.1, high: 0.2 }, check: null };
  state.cloudEstimates = { codex: { jobs: 214, lowUsd: 0.38, medianUsd: 0.91, highUsd: 2.4 } };
  await using _screen = await renderDialog();
  await expect.element(page.getByText("This machine · plan allowance used up")).toBeVisible();
  await expect.element(page.getByText(/similar tasks cost/)).toBeVisible();
  await expect.element(page.getByText(/^Usually US\$/)).not.toBeInTheDocument();
  expect(state.estimatesAsked).toEqual([]);
});

it("keeps a used-up allowance's task here and asks once per window", async () => {
  setupRouting({ eligible: false, reason: "allowance_exhausted" });
  {
    await using _screen = await renderDialog();
    await expect.element(page.getByText("This machine · plan allowance used up")).toBeVisible();
    await expect
      .element(page.getByText("Your plan’s Cloud Workers allowance is used up."))
      .toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Turn on Use credits after the plan limit" }))
      .toHaveAttribute("href", "https://console.libraos.com/plans#overage");
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
    state.start.mockResolvedValueOnce(
      AsyncResult.success({
        id: "hof-aabbcc",
        started: true,
        note: null,
        placement: "local",
        routeReason: "allowance_exhausted",
      }),
    );
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect
      .element(page.getByText("Runs on this machine: plan allowance used up."))
      .toBeVisible();
  }
  openStartTaskDialog(threadRef);
  await using _again = await renderDialog();
  await expect.element(page.getByText("This machine · plan allowance used up")).toBeVisible();
  await expect
    .element(page.getByText("Your plan’s Cloud Workers allowance is used up."))
    .not.toBeInTheDocument();
});

it("keeps the dialog open with the allowance prompt when Engine keeps a predicted cloud task here", async () => {
  setupRouting();
  {
    await using _screen = await renderDialog();
    await expect.element(page.getByText("Cloud Worker · plan allowance")).toBeVisible();
    await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
    await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
    // Another task used the allowance after the preview.
    state.start.mockResolvedValueOnce(
      AsyncResult.success({
        id: "hof-aabbcc",
        started: true,
        note: null,
        placement: "local",
        routeReason: "plan_limit_reached",
      }),
    );
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect.element(page.getByText("Started task hof-aabbcc on this machine.")).toBeVisible();
    await expect
      .element(page.getByText("Your plan’s Cloud Workers allowance is used up."))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Start", exact: true }))
      .not.toBeInTheDocument();
    await page.getByRole("button", { name: "Close" }).first().click();
  }
  // Shown once in this window.
  state.credits = {
    ...CREDITS,
    plan: { name: "Plus", overage: false },
    route: { ...ROUTE, eligible: false, reason: "allowance_exhausted" } as LibraosCloudRoute,
  };
  openStartTaskDialog(threadRef);
  await using _again = await renderDialog();
  await expect.element(page.getByText("This machine · plan allowance used up")).toBeVisible();
  await expect
    .element(page.getByText("Your plan’s Cloud Workers allowance is used up."))
    .not.toBeInTheDocument();
});

it("keeps a team member's task here at their own limit and says whom to ask, with nothing to buy", async () => {
  setupRouting();
  state.credits = {
    member: true,
    admin: { name: null, email: "owner@example.com" },
    plan: {
      name: "Team",
      memberLimit: { limitPercent: 25, usedPercent: 100, resetsAt: "2027-01-01T00:00:00Z" },
    },
    route: {
      ...ROUTE,
      eligible: false,
      reason: "member_limit",
      funding: null,
      upgradeUrl: null,
      creditsUrl: null,
      overageUrl: null,
      member: true,
      admin: { name: null, email: "owner@example.com" },
    },
  };
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("This machine · your limit on your team’s plan is reached"))
    .toBeVisible();
  await expect
    .element(
      page.getByText(
        "Your limit on your team’s plan is reached. Ask your team’s owner, owner@example.com, to raise it.",
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByText("Your plan’s Cloud Workers allowance is used up."))
    .not.toBeInTheDocument();
  await expect.element(page.getByText("Buy credits")).not.toBeInTheDocument();
  await expect.element(page.getByText("See plans")).not.toBeInTheDocument();
});

it("offers Push and run in cloud for unpushed commits, never committing for the person", async () => {
  setupRouting();
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 2 };
  await using _screen = await renderDialog();
  await expect.element(page.getByText("This machine · changes not on GitHub")).toBeVisible();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await page.getByRole("button", { name: "Push and run in cloud" }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ where: "auto", push: true }),
  });
});

it("says what Push and run in cloud stops at and what recent cloud jobs cost before the click", async () => {
  setupRouting({ funding: "credits", availableNowPercent: null });
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 2 };
  state.cloudEstimates = { codex: { jobs: 214, lowUsd: 0.38, medianUsd: 0.91, highUsd: 2.4 } };
  await using _screen = await renderDialog();
  await expect.element(page.getByText("This machine · changes not on GitHub")).toBeVisible();
  await expect
    .element(page.getByText("Usually US$0.38–US$2.40 (median US$0.91, from 214 recent jobs)"))
    .toBeVisible();
  // Left blank, Engine applies the account's own cap, which Next can't read.
  await expect.element(page.getByText(/^Stops at/)).not.toBeInTheDocument();
  await userEvent.fill(page.getByLabelText("Budget (optional)"), "60m,$4");
  await expect.element(page.getByText("Stops at US$4", { exact: true })).toBeVisible();
  expect(new Set(state.estimatesAsked)).toEqual(new Set(["codex"]));
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await page.getByRole("button", { name: "Push and run in cloud" }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ where: "auto", push: true, budget: "60m,$4" }),
  });
});

it("never names the local default's dollars beside Push and run in cloud", async () => {
  setupRouting({ funding: "credits", availableNowPercent: null });
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 2 };
  // The local default comes to 60m,$5 from this estimate.
  state.defaults = { estimate, check: null };
  state.cloudEstimates = { codex: { jobs: 214, lowUsd: 0.38, medianUsd: 0.91, highUsd: 2.4 } };
  await using _screen = await renderDialog();
  await expect.element(page.getByText("This machine · changes not on GitHub")).toBeVisible();
  await expect
    .element(page.getByText("Usually US$0.38–US$2.40 (median US$0.91, from 214 recent jobs)"))
    .toBeVisible();
  // Left blank, Engine applies the account's own cap, as for an automatic cloud task.
  await expect.element(page.getByText("Codex · time limit 60 min · no check")).toBeVisible();
  await expect.element(page.getByText(/budget up to/i)).not.toBeInTheDocument();
  await expect.element(page.getByText(/similar tasks cost/)).not.toBeInTheDocument();
  await expect.element(page.getByText(/^Stops at/)).not.toBeInTheDocument();
  const budget = page.getByLabelText("Budget (optional)");
  await userEvent.fill(budget, "60m,$4");
  await expect.element(page.getByText("Codex · budget up to $4.00 · no check")).toBeVisible();
  await expect.element(page.getByText("Stops at US$4", { exact: true })).toBeVisible();
  await userEvent.clear(budget);
  await expect.element(page.getByText("Codex · time limit 60 min · no check")).toBeVisible();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await page.getByRole("button", { name: "Push and run in cloud" }).click();
  expect(state.start).toHaveBeenLastCalledWith({
    environmentId: thread.environmentId,
    input: expect.objectContaining({ where: "auto", push: true, budget: "60m" }),
  });
});

it("asks to commit uncommitted changes before the cloud, or runs the task here", async () => {
  setupRouting();
  state.git = { hasWorkingTreeChanges: true, hasUpstream: true, aheadCount: 1 };
  await using _screen = await renderDialog();
  await expect.element(page.getByText(/Commit your changes to run in the cloud/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Push and run in cloud" }))
    .not.toBeInTheDocument();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await page.getByRole("button", { name: "Run on this machine" }).click();
  const sent = state.start.mock.lastCall?.[0]?.input;
  expect(sent).toMatchObject({ worker: "codex", cwd: "/repo/worktrees/export" });
  expect(sent).not.toHaveProperty("where");
  expect(sent).not.toHaveProperty("push");
});

it("keeps the cloud checkbox on an older Engine, whatever Console sends", async () => {
  setupRouting();
  const { routing: _routing, ...older } = state.cloud!;
  state.cloud = older;
  await using _screen = await renderDialog();
  await expect.element(page.getByRole("checkbox", { name: "Run in the cloud" })).toBeVisible();
  await expect.element(page.getByText("Cloud Worker · plan allowance")).not.toBeInTheDocument();
});

it("reads a Console with no route block as this machine, with the cloud checkbox", async () => {
  setupRouting();
  state.credits = { ...CREDITS, plan: null };
  await using _screen = await renderDialog();
  await expect.element(page.getByRole("checkbox", { name: "Run in the cloud" })).not.toBeChecked();
  await expect.element(page.getByLabelText("Run on")).not.toBeInTheDocument();
});

it("starts an automatic task here when Settings says This machine, though Engine's Cloud Workers account routes", async () => {
  // Signed in to one account set to This machine; Engine's Cloud Workers key reads another, set
  // to Cloud Workers first. Engine would place an unrouted task by that one.
  setupRouting({ setting: "local" });
  state.cloud = { ...state.cloud!, routeSetting: "auto" };
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("This machine · Run tasks on is set to this machine"))
    .toBeVisible();
  await expect.element(page.getByLabelText("Run on")).toHaveTextContent("Automatic");
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-aabbcc.")).toBeVisible();
  const sent = state.start.mock.lastCall?.[0]?.input;
  expect(sent).toMatchObject({
    goal: "Fix export",
    worker: "codex",
    cwd: "/repo/worktrees/export",
  });
  expect(sent).not.toHaveProperty("where");
  expect(sent).not.toHaveProperty("push");
});

it("starts an automatic task here when Engine's Cloud Workers account says this machine", async () => {
  setupRouting();
  state.cloud = { ...state.cloud!, routeSetting: "local" };
  await using _screen = await renderDialog();
  await expect
    .element(page.getByText("This machine · Run tasks on is set to this machine"))
    .toBeVisible();
  await expect.element(page.getByText("Cloud Worker · plan allowance")).not.toBeInTheDocument();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-aabbcc.")).toBeVisible();
  expect(state.start.mock.lastCall?.[0]?.input).not.toHaveProperty("where");
});

it("keeps a drafted task here when Settings says This machine, though Engine's Cloud Workers account routes", async () => {
  setupRouting({ setting: "local" });
  state.cloud = { ...state.cloud!, routeSetting: "auto" };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  await card.getByRole("button", { name: "Start" }).click();
  await expect.element(card.getByText("Task hof-aabbcc is in Background tasks.")).toBeVisible();
  expect(state.start.mock.lastCall?.[0]?.input).not.toHaveProperty("where");
});

function untrustedRepo() {
  return AsyncResult.failure(
    Cause.fail(
      new AgentdCommandError({
        message: "Claude Code hasn’t been allowed to work in /repo yet.",
        notSetUp: false,
        untrustedFolder: "/repo",
      }),
    ),
  );
}

it("keeps Run on this machine through Claude folder trust, even once the commits are pushed", async () => {
  setupRouting();
  state.worker = "claude";
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 2 };
  state.start
    .mockResolvedValueOnce(untrustedRepo())
    .mockResolvedValueOnce(AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }));
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await page.getByRole("button", { name: "Run on this machine" }).click();
  const question = page.getByRole("alertdialog");
  await expect.element(question.getByText("Let Claude Code work in /repo?")).toBeVisible();
  expect(state.start.mock.lastCall?.[0]?.input).not.toHaveProperty("where");

  // A push that lands while the question is open makes the cloud eligible: still this machine.
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 0 };
  await question.getByRole("button", { name: "Trust folder" }).click();
  await expect.element(page.getByText("Started task hof-aabbcc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledTimes(2);
  const trusted = state.start.mock.lastCall?.[0]?.input;
  expect(trusted).toMatchObject({ worker: "claude", trustClaudeFolder: true });
  expect(trusted).not.toHaveProperty("where");
  expect(trusted).not.toHaveProperty("push");
});

it("keeps Push and run in cloud through Claude folder trust", async () => {
  setupRouting();
  state.worker = "claude";
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 2 };
  state.start
    .mockResolvedValueOnce(untrustedRepo())
    .mockResolvedValueOnce(AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }));
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await page.getByRole("button", { name: "Push and run in cloud" }).click();
  const question = page.getByRole("alertdialog");
  await question.getByRole("button", { name: "Trust folder" }).click();
  await expect.element(page.getByText("Started task hof-aabbcc.")).toBeVisible();
  expect(state.start).toHaveBeenCalledTimes(2);
  expect(state.start.mock.lastCall?.[0]?.input).toMatchObject({
    where: "auto",
    push: true,
    trustClaudeFolder: true,
  });
});

it("keeps a drafted task's Run on this machine through Claude folder trust", async () => {
  setupRouting();
  state.worker = "claude";
  state.git = { hasWorkingTreeChanges: true, hasUpstream: true, aheadCount: 0 };
  state.start
    .mockResolvedValueOnce(untrustedRepo())
    .mockResolvedValueOnce(AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }));
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  await card.getByRole("button", { name: "Run on this machine" }).click();
  // The changes get committed and pushed while the question is open: still this machine.
  state.git = { hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 0 };
  await page.getByRole("alertdialog").getByRole("button", { name: "Trust folder" }).click();
  await expect.element(card.getByText("Task hof-aabbcc is in Background tasks.")).toBeVisible();
  expect(state.start).toHaveBeenCalledTimes(2);
  const [first, trusted] = state.start.mock.calls.map((call) => call[0].input);
  expect(first).not.toHaveProperty("where");
  expect(trusted).toMatchObject({ worker: "claude", trustClaudeFolder: true });
  expect(trusted).not.toHaveProperty("where");
});

it("starts a task on the SSH host Settings chose, minutes only, never routed, and can run it here", async () => {
  setupRouting();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    agentdRunTasksTargets: { [thread.environmentId]: "ssh:box" },
    agentdDefaultBudget: "45m,$3",
  });
  state.ssh = {
    supported: true,
    hosts: [
      {
        name: "box",
        user: "ann",
        host: "box.example.com",
        port: 22,
        lastConnect: null,
        refused: null,
      },
    ],
    modelMissing: {},
  };
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await expect.element(page.getByLabelText("Run on")).toHaveTextContent("SSH host box");
  await expect.element(page.getByText(/Runs on ann@box\.example\.com/)).toBeVisible();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  // The summary names the host and the minutes Start sends, never the default's dollars.
  await expect.element(page.getByText(/^SSH host box · .*time limit 45 min/)).toBeVisible();
  await expect
    .element(page.getByText("No dollar limit: a task on an SSH host counts minutes only."))
    .toBeVisible();
  await expect.element(page.getByText(/\$3\.00/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-aabbcc.")).toBeVisible();
  const sent = state.start.mock.lastCall?.[0]?.input;
  expect(sent).toMatchObject({ target: "ssh:box", cwd: "/repo/worktrees/export" });
  expect(sent.budget).toMatch(/^\d+m$/);
  expect(sent).not.toHaveProperty("where");
  expect(sent).not.toHaveProperty("workspace");
});

it("names the SSH host in a drafted task's card", async () => {
  setup("feature/export", false);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    agentdRunTasksTargets: { [thread.environmentId]: "ssh:box" },
  });
  state.ssh = {
    supported: true,
    hosts: [
      {
        name: "box",
        user: "ann",
        host: "box.example.com",
        port: 22,
        lastConnect: null,
        refused: null,
      },
    ],
    modelMissing: {},
  };
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ToastProvider>
        <TaskDraftCard threadRef={threadRef} fields={drafted} />
      </ToastProvider>
    </AppAtomRegistryProvider>,
  );
  const card = page.getByRole("region", { name: "Drafted task" });
  await expect
    .element(card.getByText("SSH host box · opencode · time limit 60 min · check: pnpm test"))
    .toBeVisible();
});

it("says before Start that an SSH task's worker has no model key, and starts nothing", async () => {
  setupRouting();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    agentdRunTasksTargets: { [thread.environmentId]: "ssh:box" },
    agentdDefaultBudget: "45m",
  });
  state.ssh = {
    supported: true,
    hosts: [
      {
        name: "box",
        user: "ann",
        host: "box.example.com",
        port: 22,
        lastConnect: null,
        refused: null,
      },
    ],
    modelMissing: { claude: "set [dispatch] claude_base_url and claude_key_file" },
  };
  state.worker = "claude";
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await expect
    .element(
      page.getByText(/needs a model key LibraOS Engine can send: set \[dispatch\] claude_base_url/),
    )
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  expect(state.start).not.toHaveBeenCalled();
});

it("runs a task here when the SSH host Settings chose is gone", async () => {
  setupRouting();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    agentdRunTasksTargets: { [thread.environmentId]: "ssh:old" },
  });
  state.start.mockResolvedValue(
    AsyncResult.success({ id: "hof-aabbcc", started: true, note: null }),
  );
  await using _screen = await renderDialog();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect.element(page.getByText("Started task hof-aabbcc.")).toBeVisible();
  const sent = state.start.mock.lastCall?.[0]?.input;
  expect(sent).not.toHaveProperty("target");
  expect(sent).not.toHaveProperty("where");
});

it("starts an automatic task bound for Cloud Workers past this machine's worker checks", async () => {
  setupRouting();
  state.checks = [{ id: "pi-mcp", status: "fail", detail: "not registered", fix: null }];
  await using _screen = await renderDialog();
  await expect.element(page.getByText("Cloud Worker · plan allowance")).toBeVisible();
  await expect.element(page.getByLabelText("Run on")).toHaveTextContent("Automatic");
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  await expect.element(page.getByText(/Still needed/)).not.toBeInTheDocument();
});

it("still holds an automatic Cloud Workers task to this machine's Engine checks", async () => {
  setupRouting();
  state.checks = [{ id: "config", status: "fail", detail: "no config.toml", fix: null }];
  await using _screen = await renderDialog();
  await expect.element(page.getByText("Cloud Worker · plan allowance")).toBeVisible();
  await userEvent.fill(page.getByLabelText("Goal"), "Fix export");
  await userEvent.fill(page.getByLabelText("Check command"), "pnpm test");
  await expect.element(page.getByRole("button", { name: "Start", exact: true })).toBeDisabled();
  await expect
    .element(page.getByText("Still needed: a fix for LibraOS Engine’s “no config.toml”"))
    .toBeVisible();
});
