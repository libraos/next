import type { AgentdCloudSetup, AgentdStatus } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { TooltipProvider } from "../ui/tooltip";

const environmentId = "env-1" as EnvironmentId;

// What agentd answers now, and what the app last read: they differ until something re-reads.
const engine = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const state = {
    answer: { status: null as unknown, account: null as unknown },
    read: { status: null as unknown, account: null as unknown },
  };
  const notify = () => listeners.forEach((listener) => listener());
  return {
    state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refreshStatus: vi.fn(() => {
      state.read = { ...state.read, status: state.answer.status };
      notify();
    }),
    refreshAccount: vi.fn(() => {
      state.read = { ...state.read, account: state.answer.account };
      notify();
    }),
  };
});

function useRead() {
  return useSyncExternalStore(engine.subscribe, () => engine.state.read);
}

function readFor(target: EnvironmentId | null, value: unknown) {
  return target === null ? null : value;
}

vi.mock("../../lib/agentdState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/agentdState")>()),
  useAgentdStatus: (target: EnvironmentId | null) => ({
    data: readFor(target, useRead().status) as AgentdStatus | null,
    error: null,
    failure: null,
    refresh: engine.refreshStatus,
  }),
  useAgentdCloudAccount: (target: EnvironmentId | null) => ({
    data: readFor(target, useRead().account) as AgentdCloudSetup | null,
    refresh: engine.refreshAccount,
  }),
}));

vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePrimaryEnvironmentId: () => environmentId,
}));

import { WELCOME_ROLE_KEY } from "../../onboarding/welcomeState";
// Whether the indicator's machine is a Cloud workspace, and its "Set up workers" step.
const cloud = vi.hoisted(() => ({ on: false, run: vi.fn(async () => {}) }));
vi.mock("./cloudWorkers", () => ({
  useCloudWorkspaceMachine: (target: EnvironmentId | null) =>
    cloud.on && target !== null ? { engine: "engine", environmentId: target, name: "cloud" } : null,
  useCloudWorkers: () => ({ allowed: true, setup: null, run: cloud.run }),
}));

import { AgentdIndicator } from "./AgentdIndicator";

const status = (checks: AgentdStatus["checks"]): AgentdStatus => ({
  version: "libraos-core v0.1.29",
  ok: !checks.some((check) => check.status === "fail"),
  setUp: true,
  defaultWorker: "claude",
  teamServer: null,
  checks,
});

const account = (balanceUsd: number | null): AgentdCloudSetup => ({
  supported: true,
  project: null,
  balanceUsd,
  balanceText: null,
  defaultBudget: null,
  problem: null,
});

it("re-reads the Engine and the LibraOS account from the popover's Refresh", async () => {
  const hookMissing = status([
    {
      id: "claude-hooks",
      status: "fail",
      detail: "PostToolUse hook missing",
      fix: "libraos-core connect claude",
    },
  ]);
  engine.state.read = { status: hookMissing, account: account(5) };
  engine.state.answer = { status: hookMissing, account: account(5) };
  engine.refreshStatus.mockClear();
  engine.refreshAccount.mockClear();

  await using screen = await render(
    <TooltipProvider>
      <AgentdIndicator />
    </TooltipProvider>,
  );
  const row = screen.getByRole("button", { name: "Background workers: Setup failed" });
  await expect.element(row).toBeVisible();
  expect(row.element().querySelector(".bg-destructive")).not.toBeNull();
  await row.click();
  await expect.element(page.getByText("check failing: PostToolUse hook missing")).toBeVisible();

  // The hook is added in a terminal: agentd now passes, but the row keeps its last answer.
  engine.state.answer = {
    status: status([{ id: "claude-login", status: "pass", detail: null, fix: null }]),
    account: account(12),
  };
  await expect.element(page.getByText("check failing: PostToolUse hook missing")).toBeVisible();

  await page.getByRole("button", { name: "Refresh" }).click();

  expect(engine.refreshStatus).toHaveBeenCalledOnce();
  await expect
    .element(screen.getByRole("button", { name: "Background workers: Ready" }))
    .toBeVisible();
  expect(
    screen
      .getByRole("button", { name: "Background workers: Ready" })
      .element()
      .querySelector(".bg-success"),
  ).not.toBeNull();
  await expect.element(page.getByText("set up, default worker Claude Code")).toBeVisible();
  await expect.element(page.getByText("linked, Cloud Workers credit $12.00")).toBeVisible();
  expect(engine.refreshAccount).toHaveBeenCalled();
});

it("shows a Cloud workspace's missing model in plain words with an in-app step, never shell steps", async () => {
  const notSignedIn = status([
    {
      id: "claude-login",
      status: "fail",
      detail: "not logged in, and neither is codex; workers need your own credentials for one",
      fix: "claude auth login (or export ANTHROPIC_API_KEY, or agentd init --model-key FILE in config.toml)",
    },
  ]);
  engine.state.read = { status: notSignedIn, account: null };
  engine.state.answer = engine.state.read;
  cloud.on = true;
  cloud.run.mockClear();
  try {
    await using screen = await render(
      <TooltipProvider>
        <AgentdIndicator />
      </TooltipProvider>,
    );
    await screen.getByRole("button", { name: "Background workers: Setup required" }).click();
    await expect
      .element(page.getByText("Workers in your cloud workspace have no model to run on yet."))
      .toBeVisible();
    const shown = document.body.textContent;
    for (const shell of ["auth login", "export ", "--model-key", "config.toml", "credentials for"])
      expect(shown).not.toContain(shell);
    await page.getByRole("button", { name: "Set up workers with your LibraOS key" }).click();
    expect(cloud.run).toHaveBeenCalledOnce();
  } finally {
    cloud.on = false;
  }
});

it("calls workers optional on a Cloud workspace that only lacks a Git identity", async () => {
  const git = (detail: string) =>
    status([
      { id: "git", status: "fail", detail, fix: 'git config --global user.name "Your Name"' },
    ]);
  const noIdentity = git("git has no user.name or user.email; a worker's commit would fail");
  engine.state.read = { status: noIdentity, account: null };
  engine.state.answer = { status: git("git not found; workers commit with it"), account: null };
  cloud.on = true;
  try {
    await using screen = await render(
      <TooltipProvider>
        <AgentdIndicator />
      </TooltipProvider>,
    );
    const row = screen.getByRole("button", { name: "Background workers: Optional" });
    await expect.element(row).toBeVisible();
    expect(row.element().querySelector(".bg-destructive, .bg-warning")).toBeNull();
    await row.click();
    await expect
      .element(
        page.getByText(
          "Background workers in your cloud workspace need a Git name and email; chats don’t.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByText("set up, default worker Claude Code")).toBeVisible();
    await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
    for (const said of ["git config", "failing", "user.name"])
      expect(document.body.textContent).not.toContain(said);

    // The same check failing for another reason is still a failure.
    await page.getByRole("button", { name: "Refresh" }).click();
    const failed = screen.getByRole("button", { name: "Background workers: Setup failed" });
    await expect.element(failed).toBeVisible();
    expect(failed.element().querySelector(".bg-destructive")).not.toBeNull();
    await expect.element(page.getByText("check failing: git")).toBeVisible();
  } finally {
    cloud.on = false;
  }
});

it("says Ready with another worker's failing check, naming it as not needed", async () => {
  const piUnlinked = status([
    { id: "pi-mcp", status: "fail", detail: "not registered", fix: "libraos-engine connect pi" },
  ]);
  engine.state.read = { status: piUnlinked, account: account(5) };
  engine.state.answer = engine.state.read;

  await using screen = await render(
    <TooltipProvider>
      <AgentdIndicator />
    </TooltipProvider>,
  );
  await screen.getByRole("button", { name: "Background workers: Ready" }).click();
  await expect
    .element(page.getByText("set up; pi-mcp is failing, which the default worker does not need"))
    .toBeVisible();
  await expect.element(page.getByText(/check failing/)).not.toBeInTheDocument();
  await expect.element(page.getByText("linked, Cloud Workers credit $5.00")).toBeVisible();
});

function storedRole(role: string) {
  localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify(role));
  return { [Symbol.dispose]: () => localStorage.removeItem(WELCOME_ROLE_KEY) };
}

const notSetUp: AgentdStatus = { ...status([]), setUp: false, defaultWorker: null };

it("calls workers optional, not a setup warning, for a field that was not offered them", async () => {
  using _role = storedRole("legal");
  engine.state.read = { status: notSetUp, account: null };
  engine.state.answer = engine.state.read;

  await using screen = await render(
    <TooltipProvider>
      <AgentdIndicator />
    </TooltipProvider>,
  );
  const row = screen.getByRole("button", { name: "Background workers: Optional" });
  await expect.element(row).toBeVisible();
  expect(row.element().querySelector(".bg-warning")).toBeNull();
  await row.click();
  await expect
    .element(page.getByText("Set them up only if you want them.", { exact: false }))
    .toBeVisible();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
});

it("keeps Setup required for an engineer", async () => {
  using _role = storedRole("engineer");
  engine.state.read = { status: notSetUp, account: null };
  engine.state.answer = engine.state.read;

  await using screen = await render(
    <TooltipProvider>
      <AgentdIndicator />
    </TooltipProvider>,
  );
  const row = screen.getByRole("button", { name: "Background workers: Setup required" });
  await expect.element(row).toBeVisible();
  expect(row.element().querySelector(".bg-warning")).not.toBeNull();
});

// Engine set up on a computer with no Claude Code, Codex or Git.
const install = "curl -fsSL https://example.com/install.sh | bash";
const noTools = status([
  {
    id: "claude",
    status: "fail",
    detail: "not found, and neither is codex; agentd needs at least one",
    fix: install,
  },
  {
    id: "codex",
    status: "fail",
    detail: "not found, and neither is claude; agentd needs at least one",
    fix: install,
  },
  {
    id: "git",
    status: "fail",
    detail: "git not found; workers commit their work with it",
    fix: "sudo apt-get install -y git",
  },
]);

it("calls workers optional for a field not offered them on a Mac where nothing for them was set up", async () => {
  using _role = storedRole("operations");
  const detail = "git has no user.name or user.email; a commit fails";
  const checks = [
    ...noTools.checks.map((check) => (check.id === "git" ? { ...check, detail } : check)),
    { id: "watchdog", status: "fail", detail: "no LaunchAgent /Users/me/a.plist", fix: "install" },
  ];
  engine.state.read = { status: status(checks), account: null };
  await using screen = await render(
    <TooltipProvider>
      <AgentdIndicator />
    </TooltipProvider>,
  );
  const row = screen.getByRole("button", { name: "Background workers: Optional" });
  await expect.element(row).toBeVisible();
  expect(row.element().textContent).toContain("Optional");
  expect(row.element().querySelector(".bg-destructive, .bg-warning")).toBeNull();
});

it("calls workers optional for a field not offered them when only tools aren't installed", async () => {
  using _role = storedRole("operations");
  engine.state.read = { status: noTools, account: null };
  const broken = { id: "config", status: "fail", detail: "invalid config", fix: null };
  engine.state.answer = { status: status([...noTools.checks, broken]), account: null };

  await using screen = await render(
    <TooltipProvider>
      <AgentdIndicator />
    </TooltipProvider>,
  );
  const row = screen.getByRole("button", { name: "Background workers: Optional" });
  await expect.element(row).toBeVisible();
  expect(row.element().querySelector(".bg-destructive, .bg-warning")).toBeNull();
  await row.click();
  await expect
    .element(page.getByText("Set them up only if you want them.", { exact: false }))
    .toBeVisible();
  await expect.element(page.getByText("set up", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  for (const said of ["failing", "not found", "curl", "Claude Code"])
    expect(document.body.textContent).not.toContain(said);

  // A real failure beside them is still a failure.
  await page.getByRole("button", { name: "Refresh" }).click();
  const failed = screen.getByRole("button", { name: "Background workers: Setup failed" });
  await expect.element(failed).toBeVisible();
  expect(failed.element().querySelector(".bg-destructive")).not.toBeNull();
  await expect.element(page.getByText(/^check failing: not found/)).toBeVisible();
});

it.each([
  ["an engineer", "engineer", false],
  ["a Cloud workspace", "operations", true],
])("keeps Setup failed for %s when tools aren't installed", async (_who, role, onCloud) => {
  using _role = storedRole(role);
  engine.state.read = { status: noTools, account: null };
  engine.state.answer = engine.state.read;
  cloud.on = onCloud;
  try {
    await using screen = await render(
      <TooltipProvider>
        <AgentdIndicator />
      </TooltipProvider>,
    );
    const row = screen.getByRole("button", { name: "Background workers: Setup failed" });
    await expect.element(row).toBeVisible();
    expect(row.element().querySelector(".bg-destructive")).not.toBeNull();
    await row.click();
    await expect.element(page.getByText(/^check failing: /)).toBeVisible();
  } finally {
    cloud.on = false;
  }
});
