import { usePrimaryEnvironmentId } from "../state/environments";
import appCss from "../index.css?inline";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import * as shelfHooks from "../state/olderSettledShelf";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { IssueTrackerKind } from "@t3tools/contracts/issue";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { resolveSidebarRowLayout } from "./sidebar/sidebarRowLayout";
import { isMacPlatform } from "@t3tools/shared/keybindings";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { dispatchCommandPalette, useCommandPaletteStore } from "../commandPaletteStore";
import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { makeThreadFixture } from "../test-fixtures";
import { useHandleNewThread } from "../hooks/useHandleNewThread";

import { useNowMinute } from "../hooks/useNowMinute";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { I18nProvider } from "../i18n/I18nProvider";
import { getFormattingLocale } from "../i18n/runtime";
import {
  readEnvironmentServerConfigLoaded,
  readProjects,
  readThreadShell,
  subscribeProjects,
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useServerConfigEnvironmentIds,
  waitForProject,
} from "../state/entities";
import { projectFaviconUrlAtom } from "../state/assets";
import { useEnvironmentIdentities } from "../state/environments";
import { threadEnvironment } from "../state/threads";
import { useThreadSearch } from "../state/queries";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useThreadRunningTerminalIds } from "../state/terminalSessions";
import { useTerminalUiStateStore } from "../terminalUiStateStore";
import { rememberSidebarTabThread, setSidebarTab } from "../sidebarTabStore";
import { useThreadSelectionStore } from "../threadSelectionStore";
import { useUiStateStore } from "../uiStateStore";
import type { Project } from "../types";
import { Route as SessionsRoute } from "../routes/_chat.sessions";
import Sidebar from "./Sidebar";
import { CodeSessions } from "./agentd/CodeSessions";
import { askAddedProjectTrust } from "./agentd/projectTrust";
import { THREAD_JUMP_HINT_SHOW_DELAY_MS } from "./Sidebar.logic";
import { SortableThreadRow } from "./sidebar/SidebarThreadRow";
import { SharedTooltipProvider } from "./ui/shared-tooltip";
import { Sidebar as SidebarFrame, SidebarProvider } from "./ui/sidebar";
import { toastManager } from "./ui/toast";

vi.mock(import("../state/olderSettledShelf"), async (original) => {
  const actual = await original();
  return { ...actual, useOlderSettledShelf: vi.fn(actual.useOlderSettledShelf) };
});
vi.mock("../state/assets", { spy: true });
vi.mock("../i18n/runtime", { spy: true });
vi.mock("@t3tools/client-runtime/state/thread-sort", { spy: true });
vi.mock("../state/queries", { spy: true });
vi.mock("../state/entities", { spy: true });
vi.mock("../state/environments", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../hooks/useScratchProject", { spy: true });
vi.mock("../hooks/useNowMinute", { spy: true });
vi.mock("../hooks/useThreadRouteTarget", { spy: true });
vi.mock("./sidebar/SidebarThreadRow", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../state/use-orchestration-command", { spy: true });
vi.mock("../localApi", { spy: true });
vi.mock("../state/terminalSessions", { spy: true });
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // The desktop defaults: holding Mod alone already matches a thread jump.
  const keybindings = compileResolvedKeybindingsConfig([
    { key: "mod+1", command: "thread.jump.1" },
    { key: "mod+2", command: "thread.jump.2" },
    { key: "mod+shift+[", command: "thread.previous" },
  ]);
  return { ...(await original()), primaryServerKeybindingsAtom: Atom.make(keybindings) };
});
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 1, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      defaultProjectFallbackReady: true,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

it("hides and restores an environment's threads and drafts from the project picker", async () => {
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const ui = useUiStateStore.getState();
  const drafts = useComposerDraftStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  stack.defer(() => useComposerDraftStore.setState(drafts, true));
  useUiStateStore.setState({ sidebarProjectScopeKeys: [], sidebarExcludedEnvironmentIds: [] });
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(local.id, 0),
    { ...threadShell(remote.id, 1), environmentId: remote.environmentId },
  ]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  const draftId = DraftId.make("studio-draft");
  drafts.setProjectDraftThreadId(scopeProjectRef(remote.environmentId, remote.id), draftId, {
    threadId: ThreadId.make("studio-thread"),
  });
  drafts.setPrompt(draftId, "Unsent on Studio");

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const draft = screen.getByTestId("sidebar-draft-row");
  const remoteThread = screen.getByText("Thread 1").first();
  await expect.element(draft).toBeInTheDocument();
  await expect.element(remoteThread).toBeInTheDocument();
  await screen.getByRole("combobox", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "All environments" }).click();
  await page.getByRole("checkbox", { name: "Studio" }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect.element(remoteThread).not.toBeInTheDocument();
  await expect.element(draft).not.toBeInTheDocument();
  await page.getByRole("checkbox", { name: "All environments" }).click();
  await expect.element(remoteThread).toBeInTheDocument();
  await expect.element(draft).toBeInTheDocument();
});

it("offers a way back when the environment filter hides every thread", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const local = project("web");
  const remote = { ...project("api"), environmentId: EnvironmentId.make("remote") };
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [],
    sidebarExcludedEnvironmentIds: [local.environmentId],
  });
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Laptop" },
    { environmentId: remote.environmentId, label: "Studio" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(local.id, 0)]);
  stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());

  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByText("No threads in the selected environments"))
    .toBeInTheDocument();
  await screen.getByRole("button", { name: "Show all environments" }).click();
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  expect(useUiStateStore.getState().sidebarExcludedEnvironmentIds).toEqual([]);
});

// regression: #33251 opening a thread outside the project filter reset it to All projects
it("keeps unrelated projects filtered out when a thread outside the filter opens", async () => {
  using stack = new DisposableStack();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const [filtered, opened, unrelated] = [project("web"), project("api"), project("docs")];
  useUiStateStore.setState({
    sidebarProjectScopeKeys: [`local:${filtered.workspaceRoot}`],
    sidebarExcludedEnvironmentIds: [],
  });
  const openedThread = threadShell(opened.id, 1);
  vi.mocked(useProjects).mockReturnValue([filtered, opened, unrelated]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(filtered.id, 0),
    openedThread,
    threadShell(unrelated.id, 2),
  ]);
  vi.mocked(useThreadRouteTarget).mockReturnValue(null);
  stack.defer(() => vi.mocked(useProjects).mockRestore());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockRestore());
  stack.defer(() => vi.mocked(useThreadRouteTarget).mockRestore());
  const routeReveal = { observedKey: null, pendingKey: null };
  const sidebar = () => (
    <SidebarProvider>
      <Sidebar routeReveal={routeReveal} />
    </SidebarProvider>
  );

  await using screen = await render(sidebar());
  await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
  await expect.element(screen.getByText("Thread 1")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Thread 2")).not.toBeInTheDocument();

  vi.mocked(useThreadRouteTarget).mockReturnValue({
    kind: "server",
    threadRef: scopeThreadRef(openedThread.environmentId, openedThread.id),
  });
  await screen.rerender(sidebar());
  await expect.element(screen.getByText("Thread 1").first()).toBeInTheDocument();
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).not.toEqual([]);
  await expect.element(screen.getByText("Thread 2")).not.toBeInTheDocument();
});

// regression: #38623 unsent drafts are listed above threads but mod+1..9 skipped them
describe("sidebar numbered jumps", () => {
  it("numbers the unsent draft at the top before the threads below it", async () => {
    const initial = useComposerDraftStore.getState();
    using stack = new DisposableStack();
    stack.defer(() => useComposerDraftStore.setState(initial, true));
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const web = project("web");
    vi.mocked(useProjects).mockReturnValue([web]);
    const thread = threadShell(web.id, 0);
    vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
    const threadRef = scopeThreadRef(thread.environmentId, thread.id);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn(),
      routeDraftId: null,
      routeThreadRef: threadRef,
    });
    const draftId = DraftId.make("unsent-draft");
    initial.setProjectDraftThreadId(scopeProjectRef(web.environmentId, web.id), draftId, {
      threadId: ThreadId.make("unsent-draft-thread"),
      createdAt: "2026-01-02T00:00:00.000Z",
    });
    initial.setPrompt(draftId, "Unsent prompt");

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const draftRow = screen.getByTestId("sidebar-draft-row");
    await expect.element(draftRow).toBeInTheDocument();
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();
    await userEvent.keyboard("{Control>}");
    await expect.element(screen.getByText("Ctrl+1")).toBeVisible();
    await expect.element(draftRow.getByText("Ctrl+1")).toBeVisible();
    await expect.element(screen.getByText("Ctrl+2")).toBeVisible();
    await userEvent.keyboard("{/Control}");

    // Previous thread from the open thread steps up to the draft above it.
    await userEvent.keyboard("{Control>}{Shift>}{BracketLeft}{/Shift}{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}2{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).not.toBe(`/draft/${draftId}`),
    );
    await userEvent.keyboard("{Control>}1{/Control}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(`/draft/${draftId}`),
    );
  });
});

function threadShell(projectId: ProjectId, index: number): EnvironmentThreadShell {
  return makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    id: ThreadId.make(`thread-${index}`),
    projectId,
    title: `Thread ${index}`,
  });
}

it("groups sessions under project and machine headings with default settings", async () => {
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const local = project("Local project");
  const remote = { ...project("Remote project"), environmentId: EnvironmentId.make("remote") };
  const startThread = vi.fn().mockResolvedValue(null);
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(local.environmentId);
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Local host" },
    { environmentId: remote.environmentId, label: "Build server" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(local.id, 1),
    { ...threadShell(local.id, 3), settledOverride: "settled", settledAt: "2026-01-01T00:00:00Z" },
    {
      ...threadShell(remote.id, 4),
      environmentId: remote.environmentId,
      hasPendingUserInput: true,
    },
    { ...threadShell(remote.id, 2), environmentId: remote.environmentId },
    // Its project has not arrived, so the Inbox cannot list it and the badge must not count it.
    { ...threadShell(ProjectId.make("unsynced"), 5), hasPendingApprovals: true },
  ]);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: startThread,
    routeDraftId: null,
    routeThreadRef: null,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );

  await expect
    .element(screen.getByRole("button", { name: "Local project Local host (this computer)" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Remote project Build server" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Thread 1, Local project", exact: true }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "New thread in Remote project" }));
  expect(startThread).toHaveBeenCalledExactlyOnceWith({
    environmentId: remote.environmentId,
    projectId: remote.id,
  });

  const history = screen.getByRole("button", {
    name: "Settled threads in Local project on Local host (this computer) (1)",
  });
  await expect.element(history).toBeVisible();
  await expect
    .element(
      screen.getByRole("button", { name: "Settled threads in Remote project on Build server (0)" }),
    )
    .toBeVisible();
  await userEvent.click(
    screen.getByRole("button", { name: "Local project Local host (this computer)" }),
  );
  await expect.element(history).toBeVisible();
  const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  await userEvent.click(history);
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "/sessions",
      search: { view: "history", project: expect.any(String) },
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Inbox 1", exact: true }));
  expect(navigate).toHaveBeenLastCalledWith({ to: "/sessions", search: { view: "inbox" } });
  await expect.element(screen.getByText("Session history")).not.toBeInTheDocument();
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const scope = [`local:${local.workspaceRoot}`];
  const palette = useCommandPaletteStore.getState();
  stack.defer(() => useCommandPaletteStore.setState(palette, true));
  vi.mocked(openCommandPalette).mockImplementation(() =>
    dispatchCommandPalette({ _tag: "OpenAddProject" }),
  );
  stack.defer(() => vi.mocked(openCommandPalette).mockReset());
  await act(() =>
    useUiStateStore.setState({
      sidebarProjectScopeKeys: scope,
      sidebarExcludedEnvironmentIds: [remote.environmentId],
    }),
  );
  const search = screen.getByRole("combobox", { name: "Search threads" });
  await search.fill("no-matching-thread");
  await expect
    .element(screen.getByRole("button", { name: "New project", exact: true }))
    .toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "New project", exact: true }));
  expect(openCommandPalette).toHaveBeenCalledWith({ open: "add-project" });
  // Cancelling leaves the list as it was, also when another folder is added later.
  await act(() => dispatchCommandPalette({ _tag: "SetOpen", open: false }));
  vi.mocked(waitForProject).mockRejectedValue(new Error("not synced"));
  stack.defer(() => vi.mocked(waitForProject).mockReset());
  const added = scopeProjectRef(remote.environmentId, ProjectId.make("added"));
  await act(() => askAddedProjectTrust(added));
  await expect.element(search).toHaveValue("no-matching-thread");
  expect(useUiStateStore.getState()).toMatchObject({
    sidebarProjectScopeKeys: scope,
    sidebarExcludedEnvironmentIds: [remote.environmentId],
  });

  // An added project joins the scope once it arrives, and follows its key when its repository does.
  const arrivals = new Set<(projects: readonly Project[]) => void>();
  vi.mocked(subscribeProjects).mockImplementation((listener) => {
    arrivals.add(listener);
    return () => arrivals.delete(listener);
  });
  vi.mocked(readProjects).mockReturnValue([local, remote]);
  stack.defer(() => {
    vi.mocked(subscribeProjects).mockReset();
    vi.mocked(readProjects).mockReset();
  });
  await userEvent.click(screen.getByRole("button", { name: "New project", exact: true }));
  await act(() => askAddedProjectTrust(added));
  await expect.element(search).toHaveValue("");
  const arrive = (projects: Project[]) => {
    vi.mocked(readProjects).mockReturnValue(projects);
    return act(() => arrivals.forEach((listener) => listener(projects)));
  };
  const plain = { ...project("added"), environmentId: remote.environmentId };
  await arrive([local, remote, plain]);
  expect(useUiStateStore.getState()).toMatchObject({
    sidebarProjectScopeKeys: [...scope, `remote:${plain.workspaceRoot}`],
    sidebarExcludedEnvironmentIds: [],
  });
  const remoteUrl = "https://github.com/acme/added.git";
  await arrive([
    local,
    remote,
    {
      ...plain,
      repositoryIdentity: {
        canonicalKey: "github.com/acme/added",
        locator: { source: "git-remote", remoteName: "origin", remoteUrl },
      },
    },
  ]);
  expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
    ...scope,
    "github.com/acme/added",
  ]);
  expect(arrivals.size).toBe(0);
});

it("groups the Code list by machine, project, status and date, and Chat by machine", async () => {
  using stack = new DisposableStack();
  stack.defer(() => setSidebarTab("code"));
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const ui = useUiStateStore.getState();
  stack.defer(() => useUiStateStore.setState(ui, true));
  const studio = EnvironmentId.make("studio");
  const repositoryIdentity = {
    canonicalKey: "git.example.com/acme/storefront",
    locator: {
      source: "git-remote" as const,
      remoteName: "origin",
      remoteUrl: "https://git.example.com/acme/storefront.git",
    },
  };
  const here = { ...project("storefront"), repositoryIdentity };
  const there = { ...here, id: ProjectId.make("storefront-studio"), environmentId: studio };
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(here.environmentId);
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: studio, label: "Attic" },
    { environmentId: here.environmentId, label: "Laptop" },
  ]);
  vi.mocked(useProjects).mockReturnValue([there, here]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(here.id, 1),
    { ...threadShell(there.id, 2), environmentId: studio, hasPendingUserInput: true },
  ]);
  stack.defer(() => {
    vi.mocked(usePrimaryEnvironmentId).mockReset();
    vi.mocked(useEnvironmentIdentities).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  const sidebar = () => (
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>
  );
  await using screen = await render(sidebar());
  const headings = () =>
    screen
      .getByTestId("sidebar-list-section")
      .elements()
      .map((element) => element.querySelector("button")?.textContent);
  const folders = () => document.querySelectorAll("[data-project-folder]").length;
  const choose = async (name: string) => {
    await userEvent.click(screen.getByRole("combobox", { name: "Projects", exact: true }));
    await userEvent.click(page.getByRole("button", { name: /^Group by/ }));
    await userEvent.click(page.getByRole("menuitemradio", { name, exact: true }));
    await expect
      .element(page.getByRole("button", { name: `Group by ${name}`, exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
  };

  await expect.element(screen.getByTestId("sidebar-list-section").first()).toBeVisible();
  expect(headings()).toEqual([
    expect.stringMatching(/^Laptop.*this computer/),
    expect.stringMatching(/^Attic/),
  ]);
  await expect.poll(folders).toBe(2);
  await userEvent.click(screen.getByRole("button", { name: /^Laptop/ }).first());
  await expect.poll(folders).toBe(1);
  await expect.element(screen.getByRole("button", { name: /^Thread 2/ })).toBeVisible();

  await choose("Project");
  await expect.poll(headings).toEqual([]);
  await expect.poll(folders).toBe(1);
  await expect
    .element(screen.getByRole("button", { name: "Thread 1, storefront, Laptop", exact: true }))
    .toBeVisible();

  await choose("Status");
  await expect.poll(headings).toEqual(["Needs you 1", "Active 1"]);
  await choose("Date");
  await expect.poll(headings).toEqual(["Older 2"]);
  expect(getClientSettings().sidebarGroupBy).toBe("date");

  await choose("Machine");
  // The closed section is remembered.
  await expect.poll(folders).toBe(1);

  await choose("Project");
  const chats = [there, here].map((entry) => ({ ...entry, isScratch: true as const }));
  vi.mocked(useProjects).mockReturnValue(chats);
  setSidebarTab("chat");
  await screen.rerender(sidebar());
  await expect
    .poll(headings)
    .toEqual([expect.stringMatching(/^Laptop/), expect.stringMatching(/^Attic/)]);
  vi.mocked(useProjects).mockReturnValue(chats.slice(1));
  await screen.rerender(sidebar());
  await expect.poll(headings).toEqual([]);

  setSidebarTab("code");
  vi.mocked(useProjects).mockReturnValue([here]);
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  await screen.rerender(sidebar());
  await expect.poll(headings).toEqual([]);
  await expect.poll(folders).toBe(1);
});

it("lists on the Code pages every thread the sidebar counts for a folder added twice", async () => {
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const current = { ...project("web"), updatedAt: "2026-02-01T00:00:00.000Z" };
  const older = { ...project("web-older"), title: "web", workspaceRoot: current.workspaceRoot };
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(current.environmentId);
  vi.mocked(useProjects).mockReturnValue([current, older]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    { ...threadShell(older.id, 1), hasPendingApprovals: true },
    {
      ...threadShell(older.id, 2),
      settledOverride: "settled",
      settledAt: "2026-12-26T14:30:00Z",
    },
  ]);
  stack.defer(() => {
    vi.mocked(usePrimaryEnvironmentId).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  const ui = (project?: string) => (
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      <CodeSessions key={project ?? ""} project={project} />
    </SidebarProvider>
  );
  await using screen = await render(ui());
  await expect.element(screen.getByRole("button", { name: "Inbox 1", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Needs you 1" })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Settled threads in web (1)" }))
    .toBeVisible();
  await screen.rerender(ui(`local:${current.workspaceRoot}`));
  await expect.element(screen.getByRole("main").getByText("Thread 2")).toBeVisible();
});

it("opens the Inbox for a history address without a project", async () => {
  using stack = new DisposableStack();
  const [one, two] = [project("web"), project("api")];
  vi.mocked(useProjects).mockReturnValue([one, two]);
  vi.mocked(useQuietThreadShells).mockReturnValue(
    [one, two].map(({ id }, index) => ({
      ...threadShell(id, index),
      settledOverride: "settled" as const,
      settledAt: "2026-12-26T14:30:00Z",
    })),
  );
  stack.defer(() => {
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        <Outlet />
      </SidebarProvider>
    ),
  });
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const sessions = SessionsRoute.update({
    id: "/sessions",
    path: "/sessions",
    getParentRoute: () => chat,
  } as never);
  const router = createRouter({
    routeTree: root.addChildren([chat.addChildren([sessions])]),
    history: createMemoryHistory({ initialEntries: ["/sessions?view=history&project="] }),
  });
  await using screen = await render(<RouterProvider router={router as never} />, {
    router: false,
  });
  const main = screen.getByRole("main");
  await expect.element(main.getByRole("heading", { name: "Inbox", exact: true })).toBeVisible();
  await expect.element(main.getByText("No threads found")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Inbox", exact: true }))
    .toHaveAttribute("aria-current", "page");
});

it("marks the open project's Settled entry and tells two same-named projects apart", async () => {
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const local = project("API");
  const remote = { ...project("API"), environmentId: EnvironmentId.make("remote") };
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(local.environmentId);
  vi.mocked(useEnvironmentIdentities).mockReturnValue([
    { environmentId: local.environmentId, label: "Local host" },
    { environmentId: remote.environmentId, label: "Build server" },
  ]);
  vi.mocked(useProjects).mockReturnValue([local, remote]);
  const settled = {
    ...threadShell(local.id, 1),
    settledOverride: "settled" as const,
    settledAt: "2026-01-01T00:00:00Z",
  };
  vi.mocked(useQuietThreadShells).mockReturnValue([
    settled,
    { ...settled, environmentId: remote.environmentId },
  ]);
  stack.defer(() => {
    vi.mocked(usePrimaryEnvironmentId).mockReset();
    vi.mocked(useEnvironmentIdentities).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  const search = new URLSearchParams({
    view: "history",
    project: `remote:${remote.workspaceRoot}`,
  });
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
    { router: `/sessions?${search}` },
  );
  const entry = (name: string) => screen.getByRole("button", { name, exact: true });
  await expect
    .element(entry("Settled threads in API on Build server (1)"))
    .toHaveAttribute("aria-current", "page");
  await expect
    .element(entry("Settled threads in API on Local host (this computer) (1)"))
    .not.toHaveAttribute("aria-current", "page");
  await expect.element(entry("Inbox")).not.toHaveAttribute("aria-current", "page");
});

it("writes settled counts and dates the way the chosen language does", async () => {
  using stack = new DisposableStack();
  const web = project("web");
  const settledAt = "2026-12-26T14:30:00Z";
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(web.environmentId);
  vi.mocked(getFormattingLocale).mockReturnValue("de");
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue(
    Array.from({ length: 1234 }, (_, index) => ({
      ...threadShell(web.id, index),
      settledOverride: "settled" as const,
      settledAt,
    })),
  );
  stack.defer(() => {
    vi.mocked(getFormattingLocale).mockReset();
    vi.mocked(usePrimaryEnvironmentId).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  {
    await using sidebar = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { locale: "de" },
    );
    await expect
      .element(sidebar.getByRole("button", { name: "Erledigte Threads in web (1.234)" }))
      .toBeInTheDocument();
  }
  vi.mocked(useQuietThreadShells).mockReturnValue([
    { ...threadShell(web.id, 1), settledOverride: "settled", settledAt },
  ]);
  await using history = await render(
    <SidebarProvider>
      <CodeSessions project={`local:${web.workspaceRoot}`} />
    </SidebarProvider>,
    { locale: "de" },
  );
  const day = new Intl.DateTimeFormat("de", { dateStyle: "medium" }).format(new Date(settledAt));
  await expect.element(history.getByRole("heading", { name: `${day} 1` })).toBeVisible();
});

it("lists a snoozed question in the Inbox at its wake time, not at the next minute", async () => {
  using _timers = fakeTimers({ now: new Date("2026-12-26T12:00:10Z") });
  using stack = new DisposableStack();
  const web = project("web");
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    {
      ...threadShell(web.id, 1),
      hasPendingUserInput: true,
      pendingUserInputAt: "2026-12-26T11:00:00Z",
      snoozedAt: "2026-12-26T11:30:00Z",
      snoozedUntil: "2026-12-26T12:00:30Z",
    },
  ]);
  stack.defer(() => {
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  await using screen = await render(
    <SidebarProvider>
      <CodeSessions project={undefined} />
    </SidebarProvider>,
  );
  const heading = screen.getByRole("heading", { name: "Needs you 1" });
  await expect.element(heading).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(21_000));
  await expect.element(heading).toBeVisible();
});

it("finds a settled thread from below the paging cutoff by its title", async () => {
  using stack = new DisposableStack();
  const web = project("web");
  const settled = (index: number) => ({
    ...threadShell(web.id, index),
    settledOverride: "settled" as const,
    settledAt: "2026-12-26T14:30:00Z",
  });
  const old = settled(77);
  vi.mocked(useProjects).mockReturnValue([web]);
  // The server's search returned the old thread, so its row is in the list.
  vi.mocked(useQuietThreadShells).mockReturnValue([settled(1), old]);
  const shelf = vi.mocked(shelfHooks.useOlderSettledShelf);
  const real = shelf.getMockImplementation()!;
  shelf.mockImplementation((input) => ({
    ...real(input),
    isListed: (thread) => thread.id !== old.id,
  }));
  stack.defer(() => {
    shelf.mockImplementation(real);
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  await using screen = await render(
    <SidebarProvider>
      <CodeSessions project={`local:${web.workspaceRoot}`} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("Thread 1", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Thread 77", { exact: true })).not.toBeInTheDocument();
  await screen.getByRole("searchbox", { name: "Search threads" }).fill("Thread 77");
  await expect.element(screen.getByText("Thread 77", { exact: true })).toBeVisible();
});

it("leaves the person where they are when Resume ends after they moved on", async () => {
  using stack = new DisposableStack();
  const web = project("web");
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    {
      ...threadShell(web.id, 1),
      settledOverride: "settled",
      settledAt: "2026-12-26T14:30:00Z",
    },
  ]);
  vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
  let request = Promise.withResolvers<unknown>();
  vi.mocked(useOrchestrationCommand).mockReturnValue((() => request.promise) as never);
  using toast = vi.spyOn(toastManager, "add");
  stack.defer(() => {
    vi.mocked(useOrchestrationCommand).mockReset();
    vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  await using screen = await render(
    <SidebarProvider>
      <CodeSessions project={`local:${web.workspaceRoot}`} />
    </SidebarProvider>,
  );
  const router = screen.router!;
  const button = screen.getByRole("button", { name: "Resume" });
  const failure = AsyncResult.failure(Cause.fail(new Error("The machine is asleep.")));

  await userEvent.click(button);
  await act(() => request.resolve(failure));
  await vi.waitFor(() =>
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ description: "The machine is asleep." }),
    ),
  );

  for (const result of [failure, AsyncResult.success(undefined)]) {
    request = Promise.withResolvers<unknown>();
    await userEvent.click(button);
    await act(() => router.history.push(`/elsewhere-${result._tag}`));
    await act(() => request.resolve(result));
    await expect.element(button).toBeEnabled();
    expect(router.state.location.pathname).toBe(`/elsewhere-${result._tag}`);

    // Back at the same address, the old request must not act on the new visit.
    await act(() => router.history.push("/"));
    request = Promise.withResolvers<unknown>();
    await userEvent.click(button);
    await act(() => router.history.push("/elsewhere"));
    await act(() => router.history.back());
    await vi.waitFor(() => expect(router.state.location.pathname).toBe("/"));
    await act(() => request.resolve(result));
    await expect.element(button).toBeEnabled();
    expect(router.state.location.pathname).toBe("/");
  }
  expect(toast).toHaveBeenCalledOnce();
});

it("wakes a settled thread that is also snoozed when it resumes", async () => {
  using stack = new DisposableStack();
  const web = project("web");
  vi.mocked(useProjects).mockReturnValue([web]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    {
      ...threadShell(web.id, 1),
      settledOverride: "settled",
      settledAt: "2026-12-26T14:30:00Z",
      snoozedAt: "2026-12-26T15:00:00Z",
      snoozedUntil: "2099-01-01T00:00:00Z",
    },
  ]);
  vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
  const sent: unknown[] = [];
  let wake: AsyncResult.AsyncResult<unknown, Error> = AsyncResult.failure(
    Cause.fail(new Error("The machine is asleep.")),
  );
  vi.mocked(useOrchestrationCommand).mockImplementation(((command: unknown) => async () => {
    sent.push(command);
    return command === threadEnvironment.unsnooze ? wake : AsyncResult.success(undefined);
  }) as never);
  stack.defer(() => {
    vi.mocked(useOrchestrationCommand).mockReset();
    vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  await using screen = await render(
    <SidebarProvider>
      <CodeSessions project={`local:${web.workspaceRoot}`} />
    </SidebarProvider>,
  );
  const button = screen.getByRole("button", { name: "Resume" });
  // A thread that could not wake stays settled, so it is still listed here.
  await userEvent.click(button);
  await expect.element(button).toBeEnabled();
  expect(sent).toEqual([threadEnvironment.unsnooze]);
  wake = AsyncResult.success(undefined);
  await userEvent.click(button);
  await vi.waitFor(() =>
    expect(sent.slice(1)).toEqual([threadEnvironment.unsnooze, threadEnvironment.unsettle]),
  );
});

it("keeps each sidebar tab's own search text and scroll position", async () => {
  await using _viewport = await useDesktopViewport();
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
  const code = project("web");
  const scratch = { ...project("scratch"), isScratch: true as const };
  vi.mocked(useProjects).mockReturnValue([code, scratch]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    ...Array.from({ length: 60 }, (_, index) => threadShell(code.id, index)),
    threadShell(scratch.id, 90),
  ]);
  stack.defer(() => vi.mocked(useProjects).mockReset());
  stack.defer(() => vi.mocked(useQuietThreadShells).mockReset());
  await using screen = await render(
    <SidebarProvider>
      <div className="flex h-dvh w-64 min-w-0 flex-col overflow-hidden">
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </div>
    </SidebarProvider>,
  );
  const tab = (name: string) => screen.getByRole("button", { name, exact: true });
  const search = screen.getByRole("combobox", { name: "Search threads" });
  await expect.element(tab("Code")).toHaveAttribute("aria-pressed", "true");
  const viewport = document
    .querySelector("[data-testid^=sidebar-]")!
    .closest("[data-slot=scroll-area-viewport]")!;
  viewport.scrollTop = 300;
  await vi.waitFor(() => expect(viewport.scrollTop).toBe(300));
  await userEvent.click(tab("Chat"));
  await expect.element(screen.getByText("Thread 90").first()).toBeVisible();
  expect(viewport.scrollTop).toBe(0);
  await search.fill("ninety");
  await userEvent.click(tab("Code"));
  await expect.element(search).toHaveValue("");
  expect(viewport.scrollTop).toBe(300);
  await search.fill("sixty");
  await userEvent.click(tab("Chat"));
  await expect.element(search).toHaveValue("ninety");
  await userEvent.click(tab("Code"));
  await expect.element(search).toHaveValue("sixty");
});

const settledShell = (projectId: ProjectId, index: number) => ({
  ...threadShell(projectId, index),
  settledOverride: "settled" as const,
  settledAt: "2026-12-26T14:30:00Z",
});

/** The real sidebar and /sessions route, with a stand-in for the thread page. */
function sessionsApp(initial: string) {
  const root = createRootRoute({
    component: () => (
      <SidebarProvider>
        <SidebarFrame side="left" collapsible="offcanvas">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarFrame>
        <Outlet />
      </SidebarProvider>
    ),
  });
  const chat = createRoute({ getParentRoute: () => root, id: "_chat" });
  const sessions = SessionsRoute.update({
    id: "/sessions",
    path: "/sessions",
    getParentRoute: () => chat,
  } as never);
  const thread = createRoute({
    getParentRoute: () => chat,
    path: "/$environmentId/$threadId",
    component: () => <main>Conversation</main>,
  });
  return createRouter({
    routeTree: root.addChildren([chat.addChildren([sessions, thread])]),
    history: createMemoryHistory({ initialEntries: [initial] }),
  });
}

function mockCodeThreads(projects: Project[], threads: EnvironmentThreadShell[]) {
  const stack = new DisposableStack();
  const settings = getClientSettings();
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  // Earlier tests leave their route mocked; these follow the real router.
  vi.mocked(useThreadRouteTarget).mockReset();
  vi.mocked(usePrimaryEnvironmentId).mockReturnValue(EnvironmentId.make("local"));
  vi.mocked(useProjects).mockReturnValue(projects);
  vi.mocked(useQuietThreadShells).mockReturnValue(threads);
  stack.defer(() => {
    __setClientSettingsForTests(settings);
    vi.mocked(usePrimaryEnvironmentId).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  return stack;
}

it("keeps a settled thread the server found by a name the page does not show", async () => {
  const web = project("web");
  const found = settledShell(web.id, 77);
  using stack = mockCodeThreads([web], [settledShell(web.id, 1), found]);
  vi.mocked(useThreadSearch).mockImplementation((_environments, query) => ({
    matches: [],
    query,
    rows:
      query === "backend"
        ? [
            {
              environmentId: found.environmentId,
              read: { snapshotSequence: 0, threads: [found.source] },
            },
          ]
        : [],
    isPending: false,
    isSettled: true,
    failed: false,
  }));
  stack.defer(() => vi.mocked(useThreadSearch).mockReset());
  await using screen = await render(
    <SidebarProvider>
      <CodeSessions project={`local:${web.workspaceRoot}`} />
    </SidebarProvider>,
  );
  await screen.getByRole("searchbox", { name: "Search threads" }).fill("backend");
  await expect.element(screen.getByText("Thread 77", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Thread 1", { exact: true })).not.toBeInTheDocument();
});

it("isolates a mixed-direction project name in the Settled label", async () => {
  const mixed = { ...project("mixed"), title: "API שלום" };
  using _mocks = mockCodeThreads([mixed], [settledShell(mixed.id, 1)]);
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>,
  );
  const label = screen.getByRole("button", { name: /^Settled threads in/ });
  await expect
    .poll(() => label.element().getAttribute("aria-label"))
    .toMatch(/^Settled threads in [\u2066-\u2068]API שלום\u2069 \(1\)$/u);
});

it("counts the threads once while nothing in the list changes", async () => {
  const web = project("web");
  using stack = mockCodeThreads([web], [threadShell(web.id, 1), settledShell(web.id, 2)]);
  // Only the count walks the environments' entries, so each walk is one count.
  let counts = 0;
  const environments = new Map<EnvironmentId, never>();
  environments[Symbol.iterator] = () => {
    counts++;
    return new Map<EnvironmentId, never>().entries();
  };
  const shelf = vi.mocked(shelfHooks.useOlderSettledShelf);
  const real = shelf.getMockImplementation()!;
  shelf.mockImplementation((input) => ({ ...real(input), environments }));
  stack.defer(() => shelf.mockImplementation(real));
  const ui = () => (
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
    </SidebarProvider>
  );
  await using screen = await render(ui());
  await expect
    .element(screen.getByRole("button", { name: "Settled threads in web (1)" }))
    .toBeInTheDocument();
  expect(counts).toBeGreaterThan(0);
  counts = 0;
  for (let index = 0; index < 3; index++) await screen.rerender(ui());
  expect(counts).toBe(0);
});

it("lists a delegated task whose parent is in the other tab", async () => {
  const code = project("web");
  const scratch = { ...project("scratch"), isScratch: true as const };
  const parent = threadShell(scratch.id, 1);
  const child = {
    ...threadShell(code.id, 2),
    hasPendingApprovals: true,
    delegatedFrom: { environmentId: parent.environmentId, threadId: parent.id, title: "Parent" },
  };
  using stack = mockCodeThreads([code, scratch], [parent, child]);
  vi.mocked(useDelegatedUnderParent).mockReturnValue(
    new Set([threadKey(scopeThreadRef(child.environmentId, child.id))]),
  );
  stack.defer(() => vi.mocked(useDelegatedUnderParent).mockReset());
  await using screen = await render(
    <SidebarProvider>
      <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      <CodeSessions project={undefined} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "Inbox 1", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Needs you 1" })).toBeVisible();
  await expect
    .element(screen.getByTestId("sidebar-row-folder").getByText("Thread 2").first())
    .toBeVisible();
  await expect.element(screen.getByRole("main").getByText("Thread 2")).toBeVisible();
});

it("returns to the Settled page Code was left on, until a Code thread opens", async () => {
  await using _viewport = await useDesktopViewport();
  const web = project("web");
  const scratch = { ...project("scratch"), isScratch: true as const };
  const chat = threadShell(scratch.id, 90);
  const open = threadShell(web.id, 1);
  using _mocks = mockCodeThreads([web, scratch], [open, settledShell(web.id, 2), chat]);
  rememberSidebarTabThread("chat", scopeThreadRef(chat.environmentId, chat.id));
  const search = new URLSearchParams({ view: "history", project: `local:${web.workspaceRoot}` });
  const router = sessionsApp(`/sessions?${search}`);
  await using screen = await render(<RouterProvider router={router as never} />, { router: false });
  const tab = (name: string) => screen.getByRole("button", { name, exact: true });
  const settled = screen.getByRole("main").getByText("Thread 2", { exact: true });
  await expect.element(settled).toBeVisible();
  await userEvent.click(tab("Chat"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/local/${chat.id}`));
  await userEvent.click(tab("Code"));
  await expect.element(settled).toBeVisible();

  await act(() => router.history.push(`/local/${open.id}`));
  await expect.element(screen.getByText("Conversation")).toBeVisible();
  await userEvent.click(tab("Chat"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/local/${chat.id}`));
  await userEvent.click(tab("Code"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/local/${open.id}`));
});

it("opens a project's settled threads from a menu when project folders are off", async () => {
  await using _viewport = await useDesktopViewport();
  const [web, api] = [project("web"), project("api")];
  using _mocks = mockCodeThreads([web, api], [settledShell(web.id, 1), settledShell(api.id, 2)]);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
  const router = sessionsApp("/sessions?view=inbox");
  await using screen = await render(<RouterProvider router={router as never} />, { router: false });
  await userEvent.click(screen.getByRole("button", { name: "Settled", exact: true }));
  await userEvent.click(page.getByRole("menuitem", { name: "Settled threads in api (1)" }));
  const main = screen.getByRole("main");
  await expect.element(main.getByText("Thread 2", { exact: true })).toBeVisible();
  await expect.element(main.getByText("Thread 1", { exact: true })).not.toBeInTheDocument();
});

it("goes Back from a Settled page to the project list in the narrow layout", async () => {
  const prev = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(390, 844);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(prev.width, prev.height) };
  const web = project("web");
  using _mocks = mockCodeThreads([web], [settledShell(web.id, 1)]);
  const router = sessionsApp("/sessions?view=inbox");
  await using screen = await render(<RouterProvider router={router as never} />, { router: false });
  const back = screen.getByRole("button", { name: "Back", exact: true });
  const entry = page.getByRole("button", { name: "Settled threads in web (1)" });
  await expect.element(entry).not.toBeInTheDocument();
  await userEvent.click(back);
  await userEvent.click(entry);
  await expect.element(screen.getByRole("main").getByText("Thread 1")).toBeVisible();
  await expect.element(entry).not.toBeInTheDocument();
  await userEvent.click(back);
  await expect.element(entry).toHaveAttribute("aria-current", "page");
});

it("keeps the Inbox and a project's Settled page to their own Code threads", async () => {
  const prev = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(390, 844);
  await using _viewport = { [Symbol.asyncDispose]: () => page.viewport(prev.width, prev.height) };
  const one = project("libraos-next"),
    two = project("website"),
    scratch = { ...project("scratch"), isScratch: true as const };
  vi.mocked(useProjects).mockReturnValue([one, two, scratch]);
  const finished = (id: ProjectId, index: number) => ({
    ...threadShell(id, index),
    settledOverride: "settled" as const,
    settledAt: "2026-12-26T14:30:00Z",
  });
  vi.mocked(useQuietThreadShells).mockReturnValue([
    ...Array.from({ length: 12 }, (_, i) => finished(one.id, i)),
    finished(two.id, 20),
    finished(scratch.id, 30),
    { ...threadShell(one.id, 40), hasPendingApprovals: true },
    threadShell(two.id, 41),
  ]);
  const resume = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
  vi.mocked(useOrchestrationCommand).mockReturnValue(resume);
  vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
  using stack = new DisposableStack();
  stack.defer(() => {
    vi.mocked(useOrchestrationCommand).mockReset();
    vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
    vi.mocked(useProjects).mockReset();
    vi.mocked(useQuietThreadShells).mockReset();
  });
  const parse = SessionsRoute.options.validateSearch as (search: object) => object;
  expect(parse({ view: "history" })).toEqual({ view: "inbox" });
  const ui = (target?: Project) => (
    <SidebarProvider>
      <CodeSessions key={target?.id ?? ""} project={target && `local:${target.workspaceRoot}`} />
    </SidebarProvider>
  );
  await using screen = await render(ui(), { router: "/" });
  await expect.element(screen.getByText("Approval required")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Back", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Needs you 1" })).toBeVisible();
  const active = screen.getByRole("button", { name: "Active 1" });
  await expect.element(active).toHaveAttribute("aria-expanded", "false");
  await expect.element(screen.getByText("Thread 41", { exact: true })).not.toBeInTheDocument();
  active.element().focus();
  await userEvent.keyboard("{Enter}");
  await expect.element(active).toHaveAttribute("aria-expanded", "true");
  await expect.element(screen.getByText("Thread 41", { exact: true })).toBeVisible();
  await userEvent.click(active);
  await expect.element(screen.getByText("Thread 41", { exact: true })).not.toBeInTheDocument();
  await screen.rerender(ui(one));
  await expect.element(screen.getByText("Thread 11", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Thread 20", { exact: true })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Thread 30", { exact: true })).not.toBeInTheDocument();
  const search = screen.getByRole("searchbox", { name: "Search threads" });
  await search.fill("Thread 11");
  await expect.element(screen.getByText("Thread 11", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Thread 10", { exact: true })).not.toBeInTheDocument();
  await screen.rerender(ui(two));
  await expect.element(screen.getByText("Thread 20", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Thread 11", { exact: true })).not.toBeInTheDocument();
  const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  await userEvent.click(screen.getByRole("button", { name: "Resume" }));
  expect(resume).toHaveBeenCalledWith({
    environmentId: two.environmentId,
    input: { threadId: threadShell(two.id, 20).id, reason: "user" },
  });
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({ to: "/$environmentId/$threadId" }),
  );
});

// regression: libraos/next#443 the folder's New thread button showed only on focus, mid-list
it("shows each project folder's New thread button inside its row without hovering", async () => {
  await using _viewport = await useDesktopViewport();
  using stack = new DisposableStack();
  const style = document.createElement("style");
  style.textContent = appCss;
  document.head.append(style);
  stack.defer(() => style.remove());
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  const short = project("web");
  const long = project("a-project-name-long-enough-to-crowd-any-sidebar-row-it-is-placed-in");
  const startThread = vi.fn().mockResolvedValue(null);
  vi.mocked(useProjects).mockReturnValue([short, long]);
  vi.mocked(useQuietThreadShells).mockReturnValue([
    threadShell(short.id, 1),
    threadShell(long.id, 2),
  ]);
  vi.mocked(useHandleNewThread).mockReturnValue({
    activeDraftThread: null,
    activeThread: null,
    defaultProjectRef: null,
    defaultProjectFallbackReady: true,
    handleNewThread: startThread,
    routeDraftId: null,
    routeThreadRef: null,
  });
  await using screen = await render(
    <SidebarProvider>
      {/* The app sidebar's width, so a long project name has to truncate. */}
      <div className="flex w-64 min-w-0 flex-col overflow-hidden">
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </div>
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: /^web / })).toBeVisible();

  const rows = [...document.querySelectorAll<HTMLElement>("[data-testid=sidebar-project-folder]")];
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    const button = row.querySelector<HTMLElement>("[data-sidebar-action-for]")!;
    const name = row.querySelector<HTMLElement>("[data-project-folder] .truncate")!;
    const rowBox = row.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    expect(box.width).toBeGreaterThan(0);
    expect(box.top).toBeGreaterThanOrEqual(rowBox.top);
    expect(box.bottom).toBeLessThanOrEqual(rowBox.bottom);
    expect(box.left).toBeGreaterThanOrEqual(rowBox.left);
    expect(box.right).toBeLessThanOrEqual(rowBox.right);
    expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(box.left);
    for (let node: HTMLElement | null = button; node && node !== row; node = node.parentElement) {
      expect(getComputedStyle(node).opacity).not.toBe("0");
      expect(getComputedStyle(node).visibility).toBe("visible");
    }
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    expect(button.contains(hit)).toBe(true);
  }
  const longName = rows
    .map((row) => row.querySelector<HTMLElement>("[data-project-folder] .truncate")!)
    .find((name) => name.textContent === long.title)!;
  expect(longName.scrollWidth).toBeGreaterThan(longName.clientWidth);

  await userEvent.click(screen.getByRole("button", { name: `New thread in ${long.title}` }));
  expect(startThread).toHaveBeenCalledExactlyOnceWith({
    environmentId: long.environmentId,
    projectId: long.id,
  });
});

describe("sidebar render isolation", () => {
  // regression: #33100 Cmd+J re-rendered every sidebar row, which took hundreds of ms with many threads
  it("does not re-render thread rows when a quick Mod shortcut opens and focuses the terminal", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 5 }, (_, index) => threadShell(activeProject.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    threads.unshift(threadShell(activeProject.id, 100));
    // A real wall-clock minute tick mid-test re-renders every row and reads as a leak.
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    const terminal = document.createElement("div");
    terminal.dataset.terminalOwner = "drawer";
    const terminalInput = document.createElement("textarea");
    terminal.append(terminalInput);
    document.body.append(terminal);
    stack.defer(() => terminal.remove());
    stack.defer(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, false));
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 4").first()).toBeInTheDocument();
    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;

    using _timers = fakeTimers();
    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    const beforeShortcut = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => useTerminalUiStateStore.getState().setTerminalOpen(routeThreadRef, true));
    await act(() => terminalInput.focus());
    await userEvent.keyboard(`{/${modifier}}`);
    await act(() => terminalInput.blur());
    expect(
      rowRenders() - beforeShortcut,
      "thread rows re-rendered while opening the terminal with a quick Mod shortcut",
    ).toBe(0);

    const jumpLabelsSince = (start: number) =>
      vi
        .mocked(SortableThreadRow)
        .mock.calls.slice(start)
        .map(([props]) => props.jumpLabel)
        .filter((label) => label !== null);
    const beforeHold = rowRenders();
    await userEvent.keyboard(`{${modifier}>}`);
    await act(() => vi.advanceTimersByTime(THREAD_JUMP_HINT_SHOW_DELAY_MS));
    expect(jumpLabelsSince(beforeHold), "holding Mod showed no jump hints").toHaveLength(2);
    expect(rowRenders() - beforeHold, "rows without a jump hint re-rendered").toBe(2);
    const beforeRelease = rowRenders();
    await userEvent.keyboard(`{/${modifier}}`);
    expect(rowRenders()).toBeGreaterThan(beforeRelease);
    expect(jumpLabelsSince(beforeRelease)).toEqual([]);
  });

  it("reuses the sorted Settled shelf while only an active thread changes", async () => {
    const activeProject = project("active");
    const active = threadShell(activeProject.id, 0);
    const settled = Array.from({ length: 40 }, (_, index) => ({
      ...threadShell(activeProject.id, index + 1),
      settledOverride: "settled" as const,
      settledAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    }));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([active, ...settled]);
    await using _restore = {
      [Symbol.asyncDispose]: async () => {
        vi.mocked(useNowMinute).mockReset();
        vi.mocked(useProjects).mockReset();
        vi.mocked(useQuietThreadShells).mockReset();
      },
    };
    const ui = () => (
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>
    );
    await using screen = await render(ui());
    await expect.element(screen.getByText("Thread 0").first()).toBeInTheDocument();

    const sortsBefore = vi.mocked(sortSettledThreads).mock.calls.length;
    const readsBefore = vi.mocked(useQuietThreadShells).mock.calls.length;
    for (let tick = 1; tick <= 5; tick += 1) {
      vi.mocked(useQuietThreadShells).mockReturnValue([
        { ...active, runningSubagentCount: tick },
        ...settled,
      ]);
      await screen.rerender(ui());
    }
    expect(vi.mocked(useQuietThreadShells).mock.calls.length - readsBefore).toBeGreaterThan(4);
    expect(
      vi.mocked(sortSettledThreads).mock.calls.length - sortsBefore,
      "redundant settled sorts while only an active thread changed",
    ).toBe(0);

    const resettled = { ...settled[0]!, settledAt: "2026-01-02T00:00:00.000Z" };
    vi.mocked(useQuietThreadShells).mockReturnValue([active, resettled, ...settled.slice(1)]);
    await screen.rerender(ui());
    const resorts = vi.mocked(sortSettledThreads).mock.results.slice(sortsBefore);
    expect(resorts).toHaveLength(1);
    expect(resorts[0]?.value[0]).toBe(resettled);
  });

  it("virtualizes a large projects menu, isolates thread rows, and defers offscreen and flyby favicons", async () => {
    using stack = new DisposableStack();
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());

    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarProjectSortOrder: "manual",
      boringSidebarEnabled: false,
    });

    const previousScopeKeys = useUiStateStore.getState().sidebarProjectScopeKeys;
    useUiStateStore.getState().setSidebarProjectScopeKeys([]);
    stack.defer(() => useUiStateStore.getState().setSidebarProjectScopeKeys(previousScopeKeys));

    const projects = Array.from({ length: 120 }, (_, index) =>
      project(`project-${String(index).padStart(3, "0")}`),
    );
    const threads = Array.from({ length: 4 }, (_, index) => threadShell(projects[0]!.id, index));
    const routeThreadRef: ScopedThreadRef = {
      environmentId: projects[0]!.environmentId,
      threadId: threads[0]!.id,
    };

    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: projects[0]!.environmentId,
        projectId: projects[0]!.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    vi.mocked(projectFaviconUrlAtom).mockClear();
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useThreadRouteTarget).mockReset();
      vi.mocked(useHandleNewThread).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex h-[640px] w-72 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    await expect.element(screen.getByText("Thread 3").first()).toBeInTheDocument();

    const requestedMenuProjectCwds = () =>
      new Set(
        vi
          .mocked(projectFaviconUrlAtom)
          .mock.calls.map(([target]) => target.cwd)
          .filter((cwd) => cwd !== projects[0]!.workspaceRoot),
      );
    expect(requestedMenuProjectCwds().size).toBe(0);

    const rowRenders = () => vi.mocked(SortableThreadRow).mock.calls.length;
    const beforeOpen = rowRenders();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects", exact: true }));
    const searchInput = page.getByPlaceholder("Search projects...");
    await expect.element(searchInput).toBeVisible();

    await vi.waitFor(() => {
      const items = document.querySelectorAll('[data-slot="combobox-item"]');
      expect(items.length).toBeGreaterThan(0);
      expect(items.length).toBeLessThan(35);
      expect(requestedMenuProjectCwds().size).toBeGreaterThan(0);
    });
    expect(rowRenders() - beforeOpen, "opening Projects menu re-rendered thread rows").toBe(0);

    const mountedOnOpen = document.querySelectorAll('[data-slot="combobox-item"]');
    expect(mountedOnOpen[0]?.getAttribute("aria-setsize")).toBe("122");
    expect(requestedMenuProjectCwds().size).toBeLessThan(mountedOnOpen.length);

    // Highlight an early option via keyboard before manually scrolling far away;
    // aria-activedescendant must keep resolving to that same mounted option.
    const searchInputEl = searchInput.element() as HTMLInputElement;
    await userEvent.keyboard("{ArrowDown}");
    let activeIdBeforeScroll = "";
    await vi.waitFor(() => {
      const activeId = searchInputEl.getAttribute("aria-activedescendant");
      expect(activeId).toBeTruthy();
      const activeOption = document.getElementById(activeId!);
      expect(activeOption?.textContent).toContain("project-000");
      activeIdBeforeScroll = activeId!;
    });

    // Jumping past middle rows settles on the destination without fetching skipped rows.
    const listRoot = document.querySelector<HTMLElement>('[data-slot="combobox-list"]')!;
    const scrollEl = Array.from(listRoot.querySelectorAll<HTMLElement>("*")).find(
      (element) => element.scrollHeight > element.clientHeight,
    )!;
    await act(() => {
      scrollEl.scrollTop = 960;
      scrollEl.dispatchEvent(new Event("scroll"));
      scrollEl.scrollTop = 2560;
      scrollEl.dispatchEvent(new Event("scroll"));
    });

    await vi.waitFor(() => {
      const hasDeepLoaded = Array.from(requestedMenuProjectCwds()).some((cwd) => {
        const match = /^\/projects\/project-(\d+)$/.exec(cwd);
        return match !== null && Number(match[1]) >= 65;
      });
      expect(hasDeepLoaded).toBe(true);
    });
    expect(requestedMenuProjectCwds().has("/projects/project-030")).toBe(false);
    expect(searchInputEl.getAttribute("aria-activedescendant")).toBe(activeIdBeforeScroll);
    const activeOptionAfterScroll = document.getElementById(activeIdBeforeScroll);
    expect(activeOptionAfterScroll).not.toBeNull();
    expect(activeOptionAfterScroll?.textContent).toContain("project-000");
    // Only the active row stays pinned offscreen; neighboring top rows still unmount.
    expect(
      Array.from(document.querySelectorAll('[data-slot="combobox-item"]')).some((item) =>
        item.textContent?.includes("project-002"),
      ),
    ).toBe(false);

    // Search stays isolated from thread rows, commits via Enter, and deep reopen skips row 0..5.
    const beforeSearch = rowRenders();
    await userEvent.type(searchInput, "project-095");
    await expect.element(page.getByText("project-095")).toBeVisible();
    expect(rowRenders() - beforeSearch, "searching projects re-rendered thread rows").toBe(0);
    await userEvent.keyboard("{Enter}");
    await expect.element(searchInput).not.toBeInTheDocument();
    expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
      "local:/projects/project-095",
    ]);

    vi.mocked(projectFaviconUrlAtom).mockClear();
    await userEvent.click(screen.getByRole("combobox", { name: "Projects: project-095" }));
    const reopenedSearch = page.getByPlaceholder("Search projects...");
    await expect.element(page.getByText("project-095")).toBeVisible();
    await vi.waitFor(() => expect(requestedMenuProjectCwds().size).toBeGreaterThan(0));
    expect(requestedMenuProjectCwds().has("/projects/project-002")).toBe(false);

    await userEvent.type(reopenedSearch, "project-001");
    await expect.element(page.getByText("project-001")).toBeVisible();
    await userEvent.clear(reopenedSearch);
    await expect.element(page.getByText("project-095")).toBeVisible();

    await userEvent.keyboard("{ArrowDown}{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() =>
      expect(useUiStateStore.getState().sidebarProjectScopeKeys).toEqual([
        "local:/projects/project-095",
        "local:/projects/project-096",
      ]),
    );
    await expect.element(reopenedSearch).toBeVisible();
  });

  it("only re-renders affected thread rows when switching threads", async () => {
    // Keep visibility subscriptions fixed while counting route-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    const settledThread = threads[1]!;
    const selection = useThreadSelectionStore.getState();
    selection.clearSelection();
    stack.defer(() => selection.clearSelection());
    stack.defer(() => ThreadUndo.invalidate("settle", keys[1]!));

    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReset();
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    vi.mocked(readThreadShell).mockImplementation((ref) =>
      ref.threadId === settledThread.id && settle.mock.calls.length > 0
        ? { ...settledThread, settledOverride: "settled", settledAt: settledThread.createdAt }
        : (threads.find((thread) => thread.id === ref.threadId) ?? null),
    );
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
      vi.mocked(readThreadShell).mockReset();
    });

    const root = createRootRoute({
      component: () => (
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({ getParentRoute: () => root, path: "/" }),
        createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
      ]),
      history: createMemoryHistory({ initialEntries: ["/local/thread-0"] }),
      disableGlobalCatchBoundary: true,
    });
    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await using screen = await render(
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>,
      {
        // The sidebar needs real route params for each navigation.
        router: false,
      },
    );
    const row = (index: number) =>
      page.elementLocator(screen.container.querySelector(`[data-sidebar-row="${keys[index]}"]`)!);
    const unaffectedRowRenders = () =>
      vi.mocked(useThreadRunningTerminalIds).mock.calls.filter(([ref]) => {
        return ref.threadId === threads[2]!.id || ref.threadId === threads[3]!.id;
      }).length;
    await expect.element(row(0)).toHaveAttribute("aria-current", "page");
    const beforeSwitch = unaffectedRowRenders();
    expect(beforeSwitch).toBeGreaterThan(0);

    await userEvent.click(screen.getByText("Thread 1", { exact: true }));
    await expect.element(row(1)).toHaveAttribute("aria-current", "page");
    expect(unaffectedRowRenders() - beforeSwitch, "unaffected row renders").toBe(0);

    const modifier = isMacPlatform(navigator.platform) ? "Meta" : "Control";
    await userEvent.click(screen.getByText("Thread 3", { exact: true }), { modifiers: [modifier] });
    expect(useThreadSelectionStore.getState().selectedThreadKeys).toEqual(
      new Set([keys[1], keys[3]]),
    );
    expect(router.state.location.pathname).toBe("/local/thread-1");

    await act(() => selection.clearSelection());
    await userEvent.click(row(1).getByRole("button", { name: "Settle thread", exact: true }));
    expect(settle).toHaveBeenCalledExactlyOnceWith({
      environmentId: settledThread.environmentId,
      input: { threadId: settledThread.id },
    });
    await expect.element(row(2)).toHaveAttribute("aria-current", "page");
  });

  it("only re-renders the search results whose highlight changes", async () => {
    // Keep visibility subscriptions fixed while counting highlight-driven renders.
    using _observer = stubGlobal("IntersectionObserver", undefined);
    using stack = new DisposableStack();
    const activeProject = project("active");
    const threads = Array.from({ length: 6 }, (_, index) => threadShell(activeProject.id, index));
    vi.mocked(useNowMinute).mockReturnValue("2026-01-01T00:00");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    stack.defer(() => {
      vi.mocked(useNowMinute).mockReset();
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    using _timers = fakeTimers();
    const search = screen.getByRole("combobox", { name: "Search threads" });
    await userEvent.fill(search, "Threa");
    const results = screen
      .getByRole("listbox", { name: "Thread search results" })
      .getByRole("option");
    await expect.element(results).toHaveLength(6);
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    // The message search debounce renders the sidebar once; polling assertions advance fake
    // timers, so finish it before counting.
    vi.advanceTimersByTime(1_000);
    const untouched = new Set(threads.slice(4).map((thread) => thread.id));
    const rendersOfUntouched = () =>
      vi
        .mocked(useThreadRunningTerminalIds)
        .mock.calls.filter(([ref]) => ref.threadId !== null && untouched.has(ref.threadId)).length;

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(1)).toHaveAttribute("aria-selected", "true");
    // The first move renders the sidebar once, to lock the message order.
    vi.mocked(useQuietThreadShells).mockClear();
    await userEvent.hover(results.nth(2));
    await expect.element(results.nth(2)).toHaveAttribute("aria-selected", "true");
    expect(
      rendersOfUntouched(),
      "redundant search result renders while the highlight moved between other rows",
    ).toBe(0);

    await userEvent.keyboard("{ArrowDown}");
    await expect.element(results.nth(3)).toHaveAttribute("aria-selected", "true");
    expect(useQuietThreadShells, "sidebar renders while the highlight moved").toHaveBeenCalledTimes(
      0,
    );

    vi.mocked(useThreadRunningTerminalIds).mockClear();
    await userEvent.fill(search, "Thread");
    await expect.element(results.nth(0)).toHaveAttribute("aria-selected", "true");
    expect(rendersOfUntouched(), "redundant search result renders while typing").toBe(0);
  });
});

describe("sidebar settle sweep", () => {
  // regression: #53960 dragging off the Settle button into the chat pane settled every row the cursor's y crossed
  it("settles nothing when the press is released outside the sidebar", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: false });

    const activeProject = project("active");
    const threads = ["aa", "ba", "ca", "da"].map((activeOrderKey, index) => ({
      ...threadShell(activeProject.id, index),
      activeOrderKey,
    }));
    const keys = threads.map((thread) =>
      scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
    );
    stack.defer(() => {
      for (const key of keys) ThreadUndo.invalidate("settle", key);
    });
    const settle = vi.fn().mockResolvedValue(AsyncResult.success(undefined));
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    vi.mocked(readEnvironmentServerConfigLoaded).mockReturnValue(true);
    vi.mocked(useOrchestrationCommand).mockReturnValue(settle);
    stack.defer(() => {
      vi.mocked(useProjects).mockReset();
      vi.mocked(useQuietThreadShells).mockReset();
      vi.mocked(useServerConfigEnvironmentIds).mockReset();
      vi.mocked(readEnvironmentServerConfigLoaded).mockReset();
      vi.mocked(useOrchestrationCommand).mockReset();
    });

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/" },
    );
    const rowAt = (index: number) =>
      screen.container.querySelector<HTMLElement>(`[data-sidebar-row="${keys[index]}"]`)!;
    await expect.element(page.elementLocator(rowAt(3))).toBeInTheDocument();
    const button = rowAt(0).querySelector<HTMLElement>('button[aria-label="Settle thread"]')!;
    const start = button.getBoundingClientRect();
    const outsideX = rowAt(0).getBoundingClientRect().right + 400;
    const pointer = (type: string, x: number, y: number, buttons: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 1,
        button: 0,
        buttons,
        clientX: x,
        clientY: y,
      });

    await act(() => {
      button.dispatchEvent(pointer("pointerdown", start.x + 4, start.y + 4, 1));
      document.dispatchEvent(pointer("pointermove", outsideX, start.y + 4, 1));
      const below = rowAt(2).getBoundingClientRect();
      document.dispatchEvent(pointer("pointermove", outsideX, below.y + 10, 1));
      document.dispatchEvent(pointer("pointerup", outsideX, below.y + 10, 0));
    });

    expect(settle).not.toHaveBeenCalled();
  });
});

describe("sidebar thread click", () => {
  // regression: #40715 macOS counts quick clicks on different rows, so the next row got detail 2 and was ignored
  it("opens another thread when the click arrives with a double-click count", async () => {
    const activeProject = project("active");
    const threads = [threadShell(activeProject.id, 0), threadShell(activeProject.id, 1)];
    const routeThreadRef: ScopedThreadRef = {
      environmentId: activeProject.environmentId,
      threadId: threads[0]!.id,
    };
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useThreadRouteTarget).mockReturnValue({ kind: "server", threadRef: routeThreadRef });
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: {
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
      },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef,
    });
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
      { router: "/local/thread-0" },
    );
    const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

    const openRow = screen.getByText("Thread 0").first().element();
    await act(() => {
      openRow.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }),
      );
    });
    expect(navigate).not.toHaveBeenCalled();

    const row = screen.getByText("Thread 1").first().element();
    await act(() => {
      row.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 2 }));
    });

    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: expect.objectContaining({ threadId: "thread-1" }) }),
    );
  });
});

describe("sidebar settled pagination", () => {
  it("retries a failed page without revealing another one", async () => {
    // Threads below `loaded` are listed; a page past them fails while `failing` is set.
    let loaded = 0;
    let failing = false;
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => {
      const [, setVersion] = useState(0);
      if (!failing) loaded = Math.max(loaded, input.visibleCount);
      return {
        ...originalShelf(input),
        isListed: (thread) => Number(thread.id.split("-")[1]) < loaded,
        failed: input.visibleCount > loaded,
        retry: () => {
          if (input.visibleCount <= loaded) return;
          failing = false;
          setVersion((version) => version + 1);
        },
      };
    });
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const retryButton = screen.getByRole("button", {
      name: "Could not load older threads. Retry",
      exact: true,
    });
    const moreButton = screen.getByRole("button", { name: /^Show \d+ more$/ });

    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);

    failing = true;
    await act(() => (moreButton.element() as HTMLButtonElement).click());
    await expect.element(retryButton).toBeInTheDocument();
    expect(settledRows()).toBe(10);
    await act(() => (retryButton.element() as HTMLButtonElement).click());
    await expect.element(moreButton).toBeInTheDocument();
    expect(settledRows()).toBe(35);
  });

  // regression: #55393 one offline environment's failed page blocked revealing rows other environments already loaded
  it("reveals loaded rows while another environment's page has failed", async () => {
    const originalShelf = vi.mocked(shelfHooks.useOlderSettledShelf).getMockImplementation()!;
    using _shelf = vi.spyOn(shelfHooks, "useOlderSettledShelf").mockImplementation((input) => ({
      ...originalShelf(input),
      isListed: () => true,
      failed: true,
      retry: () => {},
    }));
    const activeProject = project("active");
    const threads = Array.from({ length: 70 }, (_, index) =>
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make(`settled-${String(index).padStart(2, "0")}`),
        title: `Settled thread ${index}`,
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = screen.container.querySelector<HTMLElement>(
      '[data-sidebar-row="shelf:settled"]',
    )!;
    if (shelf.getAttribute("aria-expanded") === "false") await act(() => shelf.click());
    const settledRows = () =>
      screen.container.querySelectorAll(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      ).length;
    const more = () =>
      screen.container.querySelector<HTMLButtonElement>('[data-sidebar-row="settled:more"]')!;
    await expect.poll(() => more()).not.toBeNull();
    expect(settledRows()).toBe(10);

    await act(() => more().click());

    await expect.poll(settledRows).toBe(35);
  });
});

describe("sidebar settled placement", () => {
  // regression: #57384 a settled thread showed in Active while its environment's config was missing
  it("keeps a settled thread in Settled while its environment's config has not loaded", async () => {
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set());
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());

    await expect
      .poll(
        () =>
          screen.container.querySelectorAll(
            '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
          ).length,
      )
      .toBe(1);
  });

  // regression: #61399 Settled rows drew the project icon after the layout hid it
  it("hides the project icon on a settled row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("settled-thread"),
        title: "Settled thread",
        settledOverride: "settled",
        settledAt: "2026-01-01T00:00:00.000Z",
      }),
    ]);
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const shelf = () =>
      screen.container.querySelector<HTMLElement>('[data-sidebar-row="shelf:settled"]');
    await expect.poll(shelf).not.toBeNull();
    if (shelf()!.getAttribute("aria-expanded") === "false") await act(() => shelf()!.click());
    const settledRow = () =>
      screen.container.querySelector<HTMLElement>(
        '[data-sidebar-parent="shelf:settled"][data-sidebar-row]:not([data-sidebar-row="settled:more"])',
      );
    await expect.poll(settledRow).not.toBeNull();

    expect(settledRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

async function useDesktopViewport() {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

/** Elements that poke out of the card, which would paint over the card next to it. */
function overflowingParts(card: HTMLElement) {
  const box = card.getBoundingClientRect();
  return [...card.querySelectorAll<HTMLElement>("*")].flatMap((node) => {
    const rect = node.getBoundingClientRect();
    const past = Math.max(
      rect.right - box.right,
      box.left - rect.left,
      rect.bottom - box.bottom,
      box.top - rect.top,
    );
    return rect.width > 0 && rect.height > 0 && past > 0.5
      ? [`${Math.round(past)}px ${node.outerHTML.slice(0, 60)}`]
      : [];
  });
}

describe("sidebar thread card layout", () => {
  const states = ["plain", "long", "linked", "working", "pinned"] as const;
  const RUNNING_TERMINALS = ["term-1"];
  // Heights per thread state, in the order above, including the li's py-0.5.
  it.each([
    { name: "default", layout: {}, heights: [82, 82, 82, 82, 82] },
    // Heights are measured back at the 16px default, so the card must scale with its contents.
    {
      name: "default, 20px interface font",
      layout: {},
      fontSize: 20,
      heights: [82, 82, 82, 82, 82],
    },
    {
      name: "everything on one line",
      layout: {
        top: [
          "projectIcon",
          "projectName",
          "title",
          "branch",
          "terminals",
          "pullRequest",
          "issues",
          "agents",
          "spacer",
          "time",
        ],
        middle: [],
        bottom: [],
        hidden: ["environment"],
      },
      heights: [40, 40, 40, 40, 40],
    },
    {
      name: "fixed height",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "agents"],
        // An older layout that kept only one line still means a fixed height.
        keep: ["bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A kept line with nothing on it still folds.
      name: "fixed height, title on top, empty middle",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
        hidden: ["projectName", "terminals", "issues"],
        keep: ["middle", "bottom"],
      },
      heights: [58, 58, 58, 58, 58],
    },
    {
      name: "fixed height with only the title",
      layout: {
        top: [],
        middle: ["title"],
        bottom: [],
        hidden: [
          "projectIcon",
          "projectName",
          "branch",
          "agents",
          "environment",
          "terminals",
          "subagents",
          "pullRequest",
          "issues",
        ],
        keep: ["middle", "bottom"],
      },
      heights: [64, 64, 64, 64, 64],
    },
    {
      name: "fixed height with only agents under the title",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["spacer", "agents"],
        hidden: ["branch", "terminals", "pullRequest", "issues", "time"],
        keep: ["middle", "bottom"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // The time keeps a sparse card's last line, so that line never folds.
      name: "time on the bottom line",
      layout: {
        top: ["projectIcon", "projectName"],
        middle: ["title"],
        bottom: ["branch", "spacer", "time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // Under Fit, only the long title takes a second line; the hint stays at one line.
      name: "title wrapping onto two lines",
      layout: { middle: ["title:wrap"] },
      heights: [82, 102, 82, 82, 82],
      reserved: [82, 82, 82, 82, 82],
    },
    {
      // Same height reserves the second line on every card.
      name: "title wrapping, same height",
      layout: { middle: ["title:wrap"], keep: ["middle", "bottom"] },
      heights: [102, 102, 102, 102, 102],
    },
    {
      // On the top line hover controls narrow the title, so it reserves both lines to not jump.
      name: "title wrapping on the top line",
      layout: {
        top: ["projectIcon", "title:wrap", "time"],
        middle: [],
        bottom: ["environment:wide", "spacer", "pullRequest", "agents"],
        hidden: ["projectName"],
      },
      heights: [78, 78, 78, 78, 78],
    },
    {
      // With the time hidden, a status still shows, at the end of the top line.
      name: "time hidden",
      layout: {
        top: ["projectIcon", "projectName", "spacer"],
        middle: ["title"],
        bottom: ["branch", "spacer", "terminals", "pullRequest", "issues", "agents"],
        hidden: ["time"],
      },
      heights: [82, 82, 82, 82, 82],
    },
    {
      // A time that ends the top line sits in the status slot, even after agents fold into it.
      name: "title on top, agents folding into its line",
      layout: {
        top: ["projectIcon", "title", "time"],
        middle: [],
        bottom: ["branch", "agents"],
        hidden: ["projectName", "terminals", "pullRequest", "issues", "environment"],
      },
      heights: [40, 58, 58, 58, 58],
    },
    {
      name: "compact forms",
      layout: {
        top: ["projectIcon", "projectName", "branch:compact", "spacer", "time"],
        middle: ["title", "environment:compact"],
        bottom: ["terminals", "pullRequest", "issues", "spacer", "agents"],
      },
      heights: [64, 64, 82, 64, 64],
    },
    {
      name: "empty middle, title on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: [],
        bottom: ["title", "branch", "pullRequest", "issues", "agents"],
      },
      heights: [62, 62, 62, 62, 62],
    },
    // Threads on two machines show the environment; the long thread lives on the second one.
    {
      name: "two environments, wide environment on the bottom line",
      layout: {
        top: ["projectIcon", "projectName", "spacer", "time"],
        middle: ["title"],
        bottom: ["environment:wide", "branch", "spacer", "pullRequest", "issues", "agents"],
      },
      heights: [82, 82, 82, 82, 82],
      environments: 2,
    },
    {
      name: "two environments, wide environment crowding the title's line",
      layout: {
        top: ["projectIcon", "title", "environment:wide", "spacer", "time"],
        middle: [],
        bottom: ["branch", "spacer", "pullRequest", "agents"],
      },
      heights: [40, 58, 58, 58, 58],
      environments: 2,
    },
  ])("$name: every card fits the height it reserves", async (row) => {
    const { layout, heights } = row;
    const environments = "environments" in row ? row.environments : 1;
    const scale = ("fontSize" in row ? row.fontSize : 16) / 16;
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const root = document.documentElement;
    const previousFontSize = root.style.fontSize;
    root.style.fontSize = `${16 * scale}px`;
    stack.defer(() => {
      root.style.fontSize = previousFontSize;
    });
    const style = document.createElement("style");
    style.textContent = appCss;
    document.head.append(style);
    stack.defer(() => style.remove());
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: false,
      // Under a machine heading a card leaves the machine out.
      sidebarGroupBy: "project",
      sidebarRowLayout: layout,
    });
    const shortProject = project("web");
    const longName = "a-project-name-long-enough-to-crowd-any-line-it-is-placed-on";
    const remoteId = EnvironmentId.make("remote");
    const remoteLabel = "Studio Mac mini in the back office";
    const longProject = {
      ...project("long"),
      title: longName,
      ...(environments === 2 && { environmentId: remoteId }),
    };
    const environmentId = shortProject.environmentId;
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId, label: "This Mac" },
      ...(environments === 2 ? [{ environmentId: remoteId, label: remoteLabel }] : []),
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    const thread = (state: (typeof states)[number]) =>
      makeThreadFixture({
        environmentId: state === "long" ? longProject.environmentId : environmentId,
        id: ThreadId.make(`thread-${state}`),
        projectId: state === "long" ? longProject.id : shortProject.id,
        title:
          state === "long"
            ? "A thread title long enough that it can never fit on one sidebar line at all"
            : `Thread ${state}`,
        branch:
          state === "long"
            ? "feature/a-branch-name-long-enough-to-crowd-the-line-it-sits-on-too"
            : state === "plain"
              ? null
              : "fix/login",
        pinnedAt: state === "pinned" ? "2026-01-01T00:00:00.000Z" : null,
        ...(state === "working" && {
          runtime: {
            status: "running" as const,
            activeRunId: null,
            providerInstanceId: ProviderInstanceId.make("codex"),
            providerName: "Codex",
            lastError: null,
            updatedAt: "2026-01-01T00:00:00.000Z",
          },
        }),
        ...(state === "linked" && {
          pullRequests: [
            {
              host: "github.com",
              repository: "pingdotgg/t3code",
              number: 4242,
              url: "https://github.com/pingdotgg/t3code/pull/4242",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              snapshot: null,
              stack: null,
            },
          ],
          issues: [
            {
              tracker: IssueTrackerKind.make("linear"),
              host: "linear.app",
              scope: "example",
              key: "ABCDE-1234",
              projectId: shortProject.id,
              url: "https://linear.app/example/issue/ABCDE-1234",
              source: "manual" as const,
              linkedAt: "2026-01-01T00:00:00.000Z",
              displayKey: "ABCDE-1234",
              title: "Login redirect loops",
            },
          ],
        }),
      });
    vi.mocked(useThreadRunningTerminalIds).mockImplementation(({ threadId }) =>
      threadId === ThreadId.make("thread-linked") ? RUNNING_TERMINALS : [],
    );
    stack.defer(() => vi.mocked(useThreadRunningTerminalIds).mockRestore());
    // A server config is what lets rows show linked pull requests and issues.
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([environmentId, remoteId]));
    vi.mocked(useProjects).mockReturnValue([shortProject, longProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue(states.map(thread));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId, projectId: shortProject.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });
    await using screen = await render(
      <SidebarProvider>
        {/* The app sidebar's width, so crowded lines have to fit it. */}
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );
    const working = screen.getByRole("button", { name: "Working 1" });
    if (working.element().getAttribute("aria-expanded") !== "true") await userEvent.click(working);
    for (const state of states) {
      await expect.element(screen.getByText(thread(state).title).first()).toBeVisible();
    }
    if (!("hidden" in layout && layout.hidden.includes("pullRequest"))) {
      await expect.element(screen.getByRole("link", { name: /PR #4242/ })).toBeInTheDocument();
    }
    for (const [index, state] of states.entries()) {
      const item = screen.container.querySelector<HTMLElement>(
        `[data-thread-item$="thread-${state}"]`,
      )!;
      const card = item.querySelector<HTMLElement>("[data-testid=sidebar-row-card] > div")!;
      const reserved =
        Number.parseFloat(getComputedStyle(item).containIntrinsicSize.replace("auto ", "")) / scale;
      expect(Math.round(item.getBoundingClientRect().height / scale), state).toBe(heights[index]);
      expect(reserved + 4, `${state} reserved`).toBe(
        ("reserved" in row ? row.reserved : heights)[index],
      );
      expect(overflowingParts(card), state).toEqual([]);
      const issueKey = card.querySelector<HTMLElement>(
        '[aria-label^="Issue ABCDE-1234"] span > span',
      );
      if (issueKey) {
        const button = issueKey.closest("button")!;
        const siblings = [...button.parentElement!.children].filter((child) => child !== button);
        // Past its old 64px cap (78px with the icon) the key takes only room the line's other
        // text leaves over.
        const grown = button.getBoundingClientRect().width / scale - 78;
        const clippedText = siblings.filter(
          (child) =>
            child.classList.contains("basis-0") &&
            [child, ...child.querySelectorAll("*")].some(
              (node) => node.scrollWidth > node.clientWidth,
            ),
        );
        if (clippedText.length > 0)
          expect(grown, `${state}: issue key took a label's room`).toBeLessThan(1.5);
        // And it is clipped only when it got at least the spacers' share of that room.
        if (issueKey.scrollWidth > issueKey.clientWidth) {
          const freeRoom = siblings
            .filter((child) => child.classList.contains("flex-1"))
            .reduce((sum, child) => sum + child.getBoundingClientRect().width / scale, 0);
          expect(freeRoom, `${state}: issue key clipped beside free room`).toBeLessThanOrEqual(
            Math.max(grown, 0) + 1,
          );
        }
      }
      if ("top" in layout && layout.top.at(-1) === "time") {
        const inlineTime = card.querySelector(":scope > div:first-child > .tabular-nums");
        expect(inlineTime, `${state}: time outside the status slot`).toBeNull();
      }
      if (state === "working") {
        // The status takes the time's place: on its line, or the top line when the time is hidden.
        const timeLine =
          (["middle", "bottom"] as const).find(
            (line) =>
              line in layout && (layout as Record<string, string[]>)[line]!.includes("time"),
          ) ?? "top";
        const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
        let working: Node | null = null;
        while (working === null && walker.nextNode()) {
          if (walker.currentNode.textContent === "Working") working = walker.currentNode;
        }
        const lines = [...card.children];
        const statusLine = lines.findIndex((line) => line.contains(working));
        expect(statusLine, "working: line holding the status").toBe(
          timeLine === "top" ? 0 : timeLine === "bottom" ? lines.length - 1 : 1,
        );
      }
      // The environment shows wherever the layout places it, as on main, even with one machine.
      const resolved = resolveSidebarRowLayout(layout);
      const placesEnvironment = (["top", "middle", "bottom"] as const).some((line) =>
        resolved[line].some((token) => token.id === "environment"),
      );
      const environmentLabel = state === "long" && environments === 2 ? remoteLabel : "This Mac";
      const showsEnvironment =
        card.querySelector(`[aria-label="${environmentLabel}"]`) !== null ||
        card.textContent?.includes(environmentLabel) === true;
      expect(showsEnvironment, `${state}: environment shown`).toBe(placesEnvironment);
      const title = screen.getByText(thread(state).title, { exact: true }).first().element();
      expect(title.getBoundingClientRect().width, state).toBeGreaterThan(0);
      // Hover swaps the status label for the row's controls.
      await userEvent.hover(card);
      expect(overflowingParts(card), `${state} hovered`).toEqual([]);
    }
  });

  it("shows the running subagents badge on a Working thread with no pending background tasks", async () => {
    await using _viewport = await useDesktopViewport();
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
    const proj = project("t3code");
    const workingWithSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-subagents"),
      projectId: proj.id,
      title: "J: Three-Tier Telemetry Privacy Audit",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-active"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-active"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
      runningSubagentCount: 4,
    });
    const workingWithoutSubagents = makeThreadFixture({
      environmentId: proj.environmentId,
      id: ThreadId.make("thread-working-solo"),
      projectId: proj.id,
      title: "Solo working thread",
      runtime: {
        status: "running",
        activeRunId: RunId.make("run-solo"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "codex",
        lastError: null,
        updatedAt: "2026-06-20T00:05:00.000Z",
      },
      latestRun: {
        runId: RunId.make("run-solo"),
        status: "running",
        requestedAt: "2026-06-20T00:00:00.000Z",
        startedAt: "2026-06-20T00:00:00.000Z",
        completedAt: null,
        assistantMessageId: null,
      },
      pendingBackgroundTasks: [],
    });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      workingWithSubagents,
      workingWithoutSubagents,
    ]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const workingToggle = screen.getByRole("button", { name: /^Working\s*2$/ });
    if (workingToggle.element().getAttribute("aria-expanded") !== "true") {
      await userEvent.click(workingToggle);
    }

    await expect.element(screen.getByText(workingWithSubagents.title)).toBeVisible();
    await expect.element(screen.getByText(workingWithoutSubagents.title)).toBeVisible();

    const withBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-subagents"]',
    )!;
    const withoutBadgeRow = screen.container.querySelector<HTMLElement>(
      '[data-thread-item$="thread-working-solo"]',
    )!;

    const badge = withBadgeRow.querySelector('[role="img"][aria-label="4 subagents running"]');
    expect(badge).not.toBeNull();
    expect(badge?.textContent).toBe("4");
    expect(withoutBadgeRow.querySelector('[role="img"][aria-label*="subagent"]')).toBeNull();
  });
});

describe("sidebar thread group collapse", () => {
  // regression: #51884 toggling a group in Snoozed collapsed the same group in Active above it
  it("expands a group in Snoozed without collapsing it in Active", async () => {
    using stack = new DisposableStack();
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, boringSidebarEnabled: false });
    for (const key of ["t3code:sidebar:collapsed-groups", "t3code:sidebar:snoozed-expanded"]) {
      const previous = window.localStorage.getItem(key);
      stack.defer(() =>
        previous === null
          ? window.localStorage.removeItem(key)
          : window.localStorage.setItem(key, previous),
      );
    }
    window.localStorage.removeItem("t3code:sidebar:collapsed-groups");
    window.localStorage.setItem("t3code:sidebar:snoozed-expanded", "true");

    const proj = project("t3code");
    const group = { id: "shared-group", name: "Shared Group" };
    const thread = (id: string, snoozed: boolean) =>
      makeThreadFixture({
        environmentId: proj.environmentId,
        id: ThreadId.make(id),
        projectId: proj.id,
        title: id,
        group,
        ...(snoozed
          ? { snoozedAt: "2026-01-01T00:00:00.000Z", snoozedUntil: "2099-01-01T00:00:00.000Z" }
          : {}),
      });

    vi.mocked(useProjects).mockReturnValue([proj]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      thread("active-1", false),
      thread("active-2", false),
      thread("snoozed-1", true),
      thread("snoozed-2", true),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(new Set([proj.environmentId]));
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: { environmentId: proj.environmentId, projectId: proj.id },
      defaultProjectFallbackReady: true,
      handleNewThread: vi.fn().mockResolvedValue(null),
      routeDraftId: null,
      routeThreadRef: null,
    });

    await using screen = await render(
      <SidebarProvider>
        <div className="flex w-64 min-w-0 flex-col overflow-hidden">
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </div>
      </SidebarProvider>,
    );

    const heading = (section: string) =>
      screen.container.querySelector<HTMLButtonElement>(
        `button[data-sidebar-row="group:${section}:shared-group"]`,
      )!;
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(heading("snoozed"));
    await expect.element(heading("snoozed")).toHaveAttribute("aria-expanded", "true");
    expect(heading("active").getAttribute("aria-expanded")).toBe("true");
  });
});

describe("sidebar thread group rows", () => {
  // regression: #62559 grouped rows drew the project icon after the layout hid it
  it("hides the project icon on a grouped row when the layout hides it", async () => {
    const previousSettings = getClientSettings();
    // Grouped rows are drawn by the thread sidebar; ours defaults to the project one.
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: false,
      sidebarRowLayout: { hidden: ["projectIcon"] },
    });
    await using _restore = {
      [Symbol.asyncDispose]: async () => __setClientSettingsForTests(previousSettings),
    };
    const activeProject = project("active");
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([
      makeThreadFixture({
        environmentId: activeProject.environmentId,
        projectId: activeProject.id,
        id: ThreadId.make("grouped-thread"),
        title: "Grouped thread",
        group: { id: "icon-group", name: "Icon group" },
      }),
    ]);
    vi.mocked(useServerConfigEnvironmentIds).mockReturnValue(
      new Set([activeProject.environmentId]),
    );
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );
    const groupedRow = () =>
      screen.container.querySelector<HTMLElement>('[data-testid="sidebar-row-outline"]');
    await expect.poll(groupedRow).not.toBeNull();

    expect(groupedRow()!.querySelector('[data-slot="project-monogram"]')).toBeNull();
  });
});

describe("sidebar thread hover card", () => {
  it("lays a right-to-left machine name out right to left", async () => {
    using stack = new DisposableStack();
    const activeProject = project("active");
    const machineName = "حاسوب المكتب الرئيسي في الطابق الثاني";
    vi.mocked(useProjects).mockReturnValue([activeProject]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(activeProject.id, 0)]);
    vi.mocked(useEnvironmentIdentities).mockReturnValue([
      { environmentId: activeProject.environmentId, label: machineName },
    ]);
    stack.defer(() => vi.mocked(useEnvironmentIdentities).mockRestore());
    await using screen = await render(
      <SharedTooltipProvider>
        <SidebarProvider>
          <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
        </SidebarProvider>
      </SharedTooltipProvider>,
    );

    await userEvent.hover(screen.getByText("Thread 0").first());

    const cardLine = () =>
      Array.from(document.querySelectorAll('[data-slot="tooltip-popup"] .truncate')).find(
        (element) => element.textContent === machineName,
      );
    await expect.poll(() => cardLine()?.getAttribute("dir")).toBe("rtl");
  });
});

describe("sidebar thread project name", () => {
  // regression: #57096 a thread in a repository's subfolder project showed the repository's name
  it("names a subfolder project, not its repository group, on the thread row", async () => {
    const repositoryIdentity = {
      canonicalKey: "github.com/example-org/demo-repo",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example-org/demo-repo.git",
      },
      provider: SourceControlProviderKind.make("github"),
      owner: "example-org",
      name: "demo-repo",
      displayName: "example-org/demo-repo",
      rootPath: "/projects/demo-repo",
    };
    const root = {
      ...project("demo-repo"),
      workspaceRoot: "/projects/demo-repo",
      repositoryIdentity,
    };
    const storefront = {
      ...project("storefront"),
      workspaceRoot: "/projects/demo-repo/apps/storefront",
      repositoryIdentity,
    };
    vi.mocked(useProjects).mockReturnValue([root, storefront]);
    vi.mocked(useQuietThreadShells).mockReturnValue([threadShell(storefront.id, 0)]);
    vi.mocked(useThreadRouteTarget).mockReturnValue(null);

    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await expect.element(screen.getByText("Thread 0").first()).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Thread 0, storefront" }))
      .toBeInTheDocument();
  });
});
