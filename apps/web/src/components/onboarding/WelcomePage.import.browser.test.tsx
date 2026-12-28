import { RegistryContext } from "@effect/atom-react";
import type { AgentSessionProjectCandidate } from "@t3tools/contracts/agentSessions";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerTelemetryStatus } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";

type SessionResult = AsyncResult.AsyncResult<AuthSessionState, Error>;
type Project = { id: ProjectId; environmentId: EnvironmentId; workspaceRoot: string };
type CreateProjectInput = {
  environmentId: EnvironmentId;
  input: { projectId: ProjectId; workspaceRoot: string };
};
const state = vi.hoisted(() => ({
  sessions: new Map<string, unknown>(),
  projects: null as unknown,
  providers: null as unknown,
  config: null as unknown,
  candidates: null as unknown,
  createProject: vi.fn(),
  importThreads: vi.fn(),
  refreshProviders: vi.fn(),
  mutateProviderInstance: vi.fn(),
  completeOnboarding: vi.fn(),
  onDone: vi.fn(),
  scan: vi.fn(),
  refreshScan: vi.fn(),
  waitForProject: vi.fn(),
  scanError: null as string | null,
  scanPending: false,
  runningTerminalIds: null as unknown,
  openTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  closeTerminal: vi.fn(),
  libraosStart: vi.fn(),
  libraosView: null as unknown,
  libraosConnected: false,
  navigate: vi.fn(),
  libraosGateway: { connected: false, refusal: null as string | null },
  notificationMode: "off" as "off" | "notifications",
  agentConnectors: null as unknown,
}));

vi.mock(import("@t3tools/client-runtime/state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    createEnvironmentSessionAtoms: ((runtime: never) => ({
      ...actual.createEnvironmentSessionAtoms(runtime),
      sessionStateAtom: (id: EnvironmentId) => state.sessions.get(id),
    })) as never,
  };
});
vi.mock(import("../../onboarding/firstRun"), async (original) => ({
  ...(await original()),
  completeOnboarding: state.completeOnboarding,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironmentIdentities: (() => [{ environmentId: "primary", label: "primary" }]) as never,
  usePrimaryEnvironmentId: (() => "primary") as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    environmentProvidersIgnoringCheckedAtAtom: (() => state.providers) as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      providersValueAtom: (() => state.providers) as never,
      configValueAtom: (() => state.config) as never,
      refreshProviders: "refreshProviders" as never,
      mutateProviderInstance: "mutateProviderInstance" as never,
    },
  };
});
// Signed out of LibraOS: the row's Sign in starts the sign-in, whose view replaces the page.
vi.mock(import("../../lib/libraosGatewayState"), async (original) => ({
  ...(await original()),
  useLibraosGateway: (() => ({
    environmentId: "primary",
    data: { ...state.libraosGateway, signIn: null, models: [], account: null },
    error: null,
    isPending: false,
    isSuccess: true,
    refresh: () => {},
  })) as never,
  useLibraosSignIn: (() => ({
    environmentId: "primary",
    canChange: true,
    view: state.libraosView,
    signedIn: false,
    start: state.libraosStart,
    follow: () => {},
    cancel: () => {},
    finish: () => {},
  })) as never,
  useLibraosGatewayConnected: (() => state.libraosConnected) as never,
}));
vi.mock(import("@tanstack/react-router"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useNavigate: (() => {
      const navigate = actual.useNavigate();
      return (options: Parameters<typeof navigate>[0]) => {
        state.navigate(options);
        return navigate(options);
      };
    }) as never,
  };
});
vi.mock(import("../../lib/agentdState"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    agentdEnvironment: {
      ...actual.agentdEnvironment,
      connectorAdd: {
        ...actual.agentdEnvironment.connectorAdd,
        permissionAtom: (() => Atom.make(true)) as never,
      },
    },
    useAgentdConnectors: (() => ({ data: state.agentConnectors })) as never,
  };
});
vi.mock(import("../../hooks/useSettings"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useClientSettings: ((selector?: (settings: unknown) => unknown) =>
      actual.useClientSettings((settings) => {
        const merged = { ...settings, notificationMode: state.notificationMode };
        return selector ? selector(merged) : merged;
      })) as never,
  };
});
vi.mock(import("../../state/entities"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjects: (() => useAtomValue(state.projects as Atom.Atom<Project[]>)) as never,
    readProjects: (() => appAtomRegistry.get(state.projects as Atom.Atom<Project[]>)) as never,
    waitForProject: ((ref: unknown) => state.waitForProject(ref)) as never,
  };
});
vi.mock(import("../../state/projects"), async (original) => ({
  ...(await original()),
  projectEnvironment: { create: "createProject" } as never,
}));
vi.mock(import("../../state/agentSessions"), async (original) => ({
  ...(await original()),
  agentSessionImport: "importThreads" as never,
}));
vi.mock(import("../../onboarding/useProjectScans"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useProjectScans: (ids: readonly EnvironmentId[]) => {
      const candidates = useAtomValue(
        state.candidates as Atom.Atom<AgentSessionProjectCandidate[]>,
      );
      return ids.map((environmentId) => {
        state.scan({ environmentId });
        return {
          environmentId,
          data: (state.scanPending ? null : { candidates, truncated: false }) as never,
          isPending: state.scanPending,
          error: state.scanError,
          refresh: state.refreshScan,
        };
      });
    },
  };
});
vi.mock(import("../../state/terminal"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    terminalEnvironment: {
      ...actual.terminalEnvironment,
      open: "openTerminal",
      write: "writeTerminal",
      close: "closeTerminal",
    } as never,
  };
});
vi.mock(import("../../state/terminalSessions"), async (original) => {
  const { useAtomValue } = await import("@effect/atom-react");
  return {
    ...(await original()),
    useThreadRunningTerminalIds: (() =>
      useAtomValue(state.runningTerminalIds as Atom.Atom<ReadonlyArray<string>>)) as never,
  };
});
vi.mock(import("../ThreadTerminalDrawer"), async (original) => ({
  ...(await original()),
  TerminalViewport: () => <div />,
}));
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((
    command:
      | "createProject"
      | "importThreads"
      | "refreshProviders"
      | "mutateProviderInstance"
      | "openTerminal"
      | "writeTerminal"
      | "closeTerminal",
  ) => state[command]) as never,
}));

import { WELCOME_ROLE_KEY, welcomeImportSelectionKey } from "../../onboarding/welcomeState";
import { setupStepChoicesKey } from "../agentd/setupSteps.logic";
import { primaryTelemetryLockAtom } from "../../lib/telemetryFleet";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { TelemetrySettings } from "../settings/TelemetrySettings";
import { WelcomePage } from "./WelcomePage";

const primaryId = EnvironmentId.make("primary");
const readyClaude: ServerProvider = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-01-01T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};
const openCode = {
  ...readyClaude,
  instanceId: ProviderInstanceId.make("opencode"),
  driver: ProviderDriverKind.make("opencode"),
};

function session(scopes: ReadonlyArray<AuthEnvironmentScope>): AuthSessionState {
  return {
    authenticated: true,
    scopes: [AuthOrchestrationReadScope, ...scopes],
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: ["one-time-token"],
      sessionMethods: ["bearer-access-token"],
      sessionCookieName: "t3_session",
    },
  };
}

function sessionAtom(environmentId: EnvironmentId) {
  return state.sessions.get(environmentId) as Atom.Writable<SessionResult>;
}

function projectsAtom() {
  return state.projects as Atom.Writable<ReadonlyArray<Project>>;
}

function candidatesAtom() {
  return state.candidates as Atom.Writable<ReadonlyArray<AgentSessionProjectCandidate>>;
}

function setGrant(environmentId: EnvironmentId, allowed: boolean) {
  appAtomRegistry.set(
    sessionAtom(environmentId),
    AsyncResult.success(session(allowed ? [AuthOrchestrationOperateScope] : [])),
  );
}

// Default selection only picks recently active projects, so pin "now".
const NOW = Date.parse("2026-01-01T00:00:00.000Z");

function candidate(
  path: string,
  overrides: Partial<AgentSessionProjectCandidate> = {},
): AgentSessionProjectCandidate {
  return {
    path,
    title: path.split("/").at(-1)!,
    sources: ["codex"],
    threadCount: 10,
    lastActiveAt: new Date(NOW - 60_000).toISOString(),
    alreadyImported: false,
    ...overrides,
  };
}

function recordProject({ environmentId, input }: CreateProjectInput) {
  appAtomRegistry.set(projectsAtom(), [
    ...appAtomRegistry.get(projectsAtom()),
    { id: input.projectId, environmentId, workspaceRoot: input.workspaceRoot },
  ]);
  return AsyncResult.success(undefined);
}

// Resolves once the project reaches the mocked projects atom; the real helper's timeout is
// replaced per test with a rejection.
function waitForRecordedProject(ref: { environmentId: EnvironmentId; projectId: string }) {
  const find = () =>
    appAtomRegistry
      .get(projectsAtom())
      .find(
        (project) => project.id === ref.projectId && project.environmentId === ref.environmentId,
      );
  return new Promise<Project>((resolve) => {
    const current = find();
    if (current) return resolve(current);
    const unsubscribe = appAtomRegistry.subscribe(projectsAtom(), () => {
      const project = find();
      if (!project) return;
      unsubscribe();
      resolve(project);
    });
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function pageText() {
  return document.body.textContent ?? "";
}

function button(label: string) {
  const found = [...document.querySelectorAll("button")].find(
    (element) => element.textContent?.trim() === label,
  );
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function click(label: string) {
  const target = button(label);
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
}

// Continue, or "Import N projects and continue" once projects are picked.
function startButton() {
  const found = [...document.querySelectorAll("button")].find((element) =>
    /^(Continue|Import \d+ projects? and continue)$/u.test(element.textContent?.trim() ?? ""),
  );
  if (!found) throw new Error("Missing button: Continue");
  return found;
}

async function start() {
  const target = startButton();
  expect(target.disabled).toBe(false);
  await act(async () => target.click());
}

// Nothing is imported until the person checks the box, which picks the recent new projects.
async function pickProjects() {
  const importProjects = document.querySelector<HTMLElement>('[role="checkbox"]');
  await act(async () => importProjects?.click());
}

// Agent history is read only after "Find my projects", so most cases press it right away.
async function mountWelcome({ findProjects = true } = {}) {
  await using stack = new AsyncDisposableStack();
  const screen = stack.use(
    await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <WelcomePage environmentId={primaryId} onDone={state.onDone} />
      </RegistryContext.Provider>,
    ),
  );
  if (findProjects && pageText().includes("Find my projects")) await click("Find my projects");
  const owned = stack.move();
  return Object.assign(screen, { [Symbol.asyncDispose]: () => owned.disposeAsync() });
}

// The mocked modules read `state`, so every test starts by replacing all of it.
// Returns the clock spy so each test can `using` it; the spy would otherwise outlive the test.
function setup() {
  const now = vi.spyOn(Date, "now").mockReturnValue(NOW);
  state.libraosStart.mockClear();
  state.libraosView = null;
  state.libraosGateway = { connected: false, refusal: null };
  state.notificationMode = "off";
  state.agentConnectors = null;
  state.sessions.clear();
  for (const id of [primaryId]) {
    state.sessions.set(
      id,
      Atom.make<SessionResult>(AsyncResult.success(session([AuthOrchestrationOperateScope]))).pipe(
        Atom.keepAlive,
      ),
    );
  }
  state.projects = Atom.make<ReadonlyArray<Project>>([]).pipe(Atom.keepAlive);
  state.providers = Atom.make<ReadonlyArray<ServerProvider>>([readyClaude]).pipe(Atom.keepAlive);
  state.config = Atom.make(null).pipe(Atom.keepAlive);
  state.candidates = Atom.make<ReadonlyArray<AgentSessionProjectCandidate>>([
    candidate("/projects/first"),
    candidate("/projects/second"),
  ]).pipe(Atom.keepAlive);
  state.createProject
    .mockReset()
    .mockImplementation(async (input: CreateProjectInput) => recordProject(input));
  state.importThreads
    .mockReset()
    .mockResolvedValue(AsyncResult.success({ importedCount: 1, skippedCount: 0 }));
  state.refreshProviders.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.mutateProviderInstance.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.completeOnboarding.mockReset().mockResolvedValue(undefined);
  state.onDone.mockReset();
  state.scan.mockReset();
  state.refreshScan.mockReset();
  state.waitForProject.mockReset().mockImplementation(waitForRecordedProject);
  state.scanError = null;
  state.scanPending = false;
  state.runningTerminalIds = Atom.make<ReadonlyArray<string>>([]).pipe(Atom.keepAlive);
  for (const command of [state.openTerminal, state.writeTerminal, state.closeTerminal]) {
    command.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  }
  localStorage.removeItem(welcomeImportSelectionKey(primaryId));
  // Most cases are about the coding setup; the field question has its own cases.
  localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify("engineer"));
  state.libraosConnected = false;
  state.navigate.mockReset();
  return now;
}

it("asks for a field; Legal shows sign-in and connectors with no agent, project or terminal", async () => {
  using _now = setup();
  localStorage.removeItem(WELCOME_ROLE_KEY);
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, []);
  await using screen = await mountWelcome({ findProjects: false });
  await expect.element(screen.getByText("What is your field?")).toBeVisible();
  expect(pageText()).not.toContain("Claude Code");
  expect(pageText()).not.toMatch(/write code/u);

  await click("Legal");
  expect(localStorage.getItem(WELCOME_ROLE_KEY)).toBe(JSON.stringify("legal"));
  await expect.element(screen.getByText("Connect your apps")).toBeVisible();
  for (const developerOnly of ["Claude Code", "Codex", "Git", "terminal", "Find my projects"]) {
    expect(pageText()).not.toContain(developerOnly);
  }
  // Without a LibraOS sign-in there are no models yet, so only Skip moves on.
  expect(button("Continue to Connectors").disabled).toBe(true);
  await click("Skip for now");
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.onDone).toHaveBeenCalledOnce();
  expect(state.navigate).not.toHaveBeenCalledWith(expect.objectContaining({ to: "/plugins" }));
});

it("says in plain words that no usage data is sent without an endpoint, and names a lock someone set", async () => {
  using _now = setup();
  const plain = "LibraOS Next sends no usage data unless an analytics endpoint is configured.";
  const lockedOff = (status: Partial<ServerTelemetryStatus>) =>
    AtomRegistry.make({
      initialValues: [
        [
          primaryTelemetryLockAtom,
          {
            environmentId: primaryId,
            label: "primary",
            state: "locked",
            status: {
              effectiveTier: "off",
              configuredTier: "minimal",
              lockedBy: "environment",
              ...status,
            },
          },
        ],
      ],
    });
  const shown = async (status: Partial<ServerTelemetryStatus>) => {
    await using screen = await render(
      <RegistryContext.Provider value={lockedOff(status)}>
        <WelcomePage environmentId={primaryId} onDone={state.onDone} />
        <TelemetrySettings />
      </RegistryContext.Provider>,
    );
    await expect.element(screen.getByText("Learn more")).toBeVisible();
    return pageText();
  };

  const unconfigured = await shown({ noEndpoint: true });
  expect(unconfigured.split(plain)).toHaveLength(3);
  expect(unconfigured).not.toMatch(/Locked|POSTHOG/u);
  const locked = await shown({ lockDetail: "DO_NOT_TRACK" });
  expect(locked).toContain("Telemetry is off on this computer. Locked by DO_NOT_TRACK.");
  expect(locked.match(/Locked by DO_NOT_TRACK\./gu)).toHaveLength(2);
  expect(locked).not.toContain(plain);
});

it("Skip and Other get the plain LibraOS setup", async () => {
  using _now = setup();
  for (const choice of ["Skip", "Other"]) {
    localStorage.removeItem(WELCOME_ROLE_KEY);
    await using screen = await mountWelcome({ findProjects: false });
    await click(choice);
    expect(localStorage.getItem(WELCOME_ROLE_KEY)).toBe(
      JSON.stringify(choice === "Skip" ? "skipped" : "other"),
    );
    await expect.element(screen.getByText("Connect your apps")).toBeVisible();
    expect(pageText()).not.toContain("Claude Code");
  }
});

it("signed in to LibraOS on the plain setup, Continue finishes setup and opens Connectors", async () => {
  using _now = setup();
  localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify("finance"));
  state.libraosConnected = true;
  await using _screen = await mountWelcome({ findProjects: false });
  await click("Continue to Connectors");
  await vi.waitFor(() =>
    expect(state.navigate).toHaveBeenCalledWith({ to: "/plugins", search: { pane: "connectors" } }),
  );
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.createProject).not.toHaveBeenCalled();
});

it("Engineer keeps the coding setup, and the field can be changed from either page", async () => {
  using _now = setup();
  localStorage.removeItem(WELCOME_ROLE_KEY);
  await using screen = await mountWelcome({ findProjects: false });
  await click("Engineer or developer");
  expect(localStorage.getItem(WELCOME_ROLE_KEY)).toBe(JSON.stringify("engineer"));
  await expect.element(screen.getByText("Claude Code", { exact: true })).toBeVisible();
  expect(pageText()).toContain("Bring in your projects");

  await click("Change your field");
  await click("Operations");
  await expect.element(screen.getByText("Connect your apps")).toBeVisible();
  await click("Change your field");
  await click("Engineer or developer");
  await expect.element(screen.getByText("Claude Code", { exact: true })).toBeVisible();
});

it("an agent's Set up opens the coding setup even when another field is saved, and keeps it", async () => {
  using _now = setup();
  localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify("legal"));
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <WelcomePage
        environmentId={primaryId}
        onDone={state.onDone}
        setupInstanceId={readyClaude.instanceId}
      />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("Claude Code", { exact: true })).toBeVisible();
  expect(pageText()).not.toContain("Connect your apps");
  expect(localStorage.getItem(WELCOME_ROLE_KEY)).toBe(JSON.stringify("legal"));
});

it("a project import shortcut opens the coding setup even when another field is saved", async () => {
  using _now = setup();
  localStorage.setItem(WELCOME_ROLE_KEY, JSON.stringify("sales"));
  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <WelcomePage environmentId={primaryId} onDone={state.onDone} reviewProjects />
    </RegistryContext.Provider>,
  );
  await expect.element(screen.getByText("Claude Code", { exact: true })).toBeVisible();
  expect(pageText()).not.toContain("Connect your apps");
  expect(localStorage.getItem(WELCOME_ROLE_KEY)).toBe(JSON.stringify("sales"));
});

it("a field changed on the page wins over a saved project pick, which is kept", async () => {
  using _now = setup();
  const saved = JSON.stringify({ knownKeys: ["a"], keys: [], optedOut: true });
  localStorage.setItem(welcomeImportSelectionKey(primaryId), saved);
  await using screen = await mountWelcome({ findProjects: false });
  await expect.element(screen.getByText("Claude Code", { exact: true })).toBeVisible();
  await click("Change your field");
  await click("Legal");
  expect(localStorage.getItem(WELCOME_ROLE_KEY)).toBe(JSON.stringify("legal"));
  await expect.element(screen.getByText("Connect your apps")).toBeVisible();
  expect(pageText()).not.toContain("Claude Code");
  expect(localStorage.getItem(welcomeImportSelectionKey(primaryId))).toBe(saved);
});

it("reads no agent history until Find my projects is pressed, which can also allow usage stats", async () => {
  using _now = setup();
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    environment: { platform: { os: "darwin" } },
    settings: { providerInstances: {} },
  });
  await using _screen = await mountWelcome({ findProjects: false });
  expect(pageText()).toContain("Bring in your projects");
  expect(state.scan).not.toHaveBeenCalled();

  await click("Find my projects");
  expect(state.scan).toHaveBeenCalledWith({ environmentId: primaryId });
  expect(state.mutateProviderInstance).toHaveBeenCalledWith({
    environmentId: primaryId,
    input: {
      patch: {},
      providerInstanceMutation: {
        operation: "upsert",
        instanceId: readyClaude.instanceId,
        instance: { driver: readyClaude.driver, usageAccess: "allowed" },
      },
    },
  });
  await pickProjects();
  await vi.waitFor(() => button("Import 2 projects and continue"));
});

it("completes accepted imports when permission is revoked after the final server write", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), [candidate("/projects/first")]);
  const imported = deferred<{ importedCount: number; skippedCount: number }>();
  state.importThreads.mockImplementationOnce(async () =>
    AsyncResult.success(await imported.promise),
  );
  await using _screen = await mountWelcome();
  await pickProjects();
  await start();
  await act(async () => {
    setGrant(primaryId, false);
    imported.resolve({ importedCount: 1, skippedCount: 0 });
    await imported.promise;
  });
  expect(state.createProject).toHaveBeenCalledOnce();
  expect(state.importThreads).toHaveBeenCalledOnce();
  expect(state.completeOnboarding).toHaveBeenCalledOnce();
  expect(state.onDone).toHaveBeenCalledOnce();
});

it("leaves the Settings import with Back or Escape without importing or finishing setup", async () => {
  using _now = setup();
  const onCancel = vi.fn();
  await using _screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <WelcomePage
        environmentId={primaryId}
        onDone={state.onDone}
        onCancel={onCancel}
        reviewProjects
      />
    </RegistryContext.Provider>,
  );
  await vi.waitFor(() => button("Back"));
  await click("Back");
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(onCancel).toHaveBeenCalledTimes(2);
  expect(state.createProject).not.toHaveBeenCalled();
  expect(state.completeOnboarding).not.toHaveBeenCalled();
  expect(state.onDone).not.toHaveBeenCalled();
});

it("waits for a ready agent to start, and Start without an agent still finishes setup", async () => {
  using _now = setup();
  const codex: ServerProvider = {
    ...readyClaude,
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    status: "error",
    auth: { status: "unauthenticated" },
  };
  const missingOpenCode: ServerProvider = {
    ...openCode,
    installed: false,
    status: "error",
    auth: { status: "unknown" },
  };
  const providers = state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>;
  appAtomRegistry.set(providers, [missingOpenCode, codex]);
  await using screen = await mountWelcome({ findProjects: false });
  const rows = screen.getByRole("region", { name: "Agents" }).getByRole("listitem");
  expect(rows.all()).toHaveLength(4);
  const libraos = rows.nth(0);
  await expect.element(libraos.getByText("LibraOS", { exact: true })).toBeVisible();
  await libraos.getByRole("button", { name: "Sign in: LibraOS" }).click();
  expect(state.libraosStart).toHaveBeenCalledOnce();
  const expected = [
    ["Claude Code", "Checking…"],
    ["Codex", "Needs sign-in"],
    ["opencode", "Not installed"],
  ] as const;
  for (const [index, [name, status]] of expected.entries()) {
    const row = rows.nth(index + 1);
    await expect.element(row.getByText(name, { exact: true })).toBeVisible();
    await expect.element(row.getByText(status, { exact: true })).toBeVisible();
  }
  expect(button("Continue").disabled).toBe(true);

  await act(async () =>
    appAtomRegistry.set(providers, [
      missingOpenCode,
      readyClaude,
      { ...codex, auth: { status: "unknown" }, message: "Could not check this CLI." },
    ]),
  );
  await expect.element(rows.nth(1).getByText("Ready", { exact: true })).toBeVisible();
  await expect.element(rows.nth(2).getByText("Could not check this CLI.")).toBeVisible();
  expect(rows.nth(2).getByRole("button", { name: "Sign in: Codex" }).all()).toHaveLength(1);
  await start();
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).not.toHaveBeenCalled();
});

it("imports none by default, and leaves a project a later scan finds unpicked", async () => {
  using _now = setup();
  await using _screen = await mountWelcome();
  expect(startButton().textContent?.trim()).toBe("Continue");
  await pickProjects();
  await vi.waitFor(() =>
    expect(startButton().textContent?.trim()).toBe("Import 2 projects and continue"),
  );
  // Turning on another agent rescans and finds a recent project the user has not seen.
  await act(async () =>
    appAtomRegistry.set(candidatesAtom(), [
      ...appAtomRegistry.get(candidatesAtom()),
      candidate("/projects/third"),
    ]),
  );
  await vi.waitFor(() => expect(pageText()).toContain("Choose from 3 projects"));
  expect(startButton().textContent?.trim()).toBe("Import 2 projects and continue");
});

it("leaves projects already in LibraOS Next out when the box is checked, unless they are all there", async () => {
  using _now = setup();
  const existing = ProjectId.make("existing");
  const justAdded = ProjectId.make("just-added");
  appAtomRegistry.set(projectsAtom(), [
    { id: existing, environmentId: primaryId, workspaceRoot: "/projects/first" },
    // Added a moment ago, so the cached scan does not know it exists yet.
    { id: justAdded, environmentId: primaryId, workspaceRoot: "/projects/second" },
  ]);
  appAtomRegistry.set(candidatesAtom(), [
    candidate("/projects/first", { alreadyImported: true, projectId: existing }),
    candidate("/projects/second"),
    candidate("/projects/third"),
  ]);
  {
    await using _screen = await mountWelcome();
    await pickProjects();
    await vi.waitFor(() => expect(pageText()).toContain("Import 1 project and their threads"));
  }

  // With every project already in AgentD Next, checking the box still picks them.
  appAtomRegistry.set(candidatesAtom(), appAtomRegistry.get(candidatesAtom()).slice(0, 2));
  await using _screen = await mountWelcome();
  await pickProjects();
  await vi.waitFor(() => expect(pageText()).toContain("Import 2 projects and their threads"));
  expect(startButton().disabled).toBe(false);
});

it("installs and signs in to opencode from its row, rechecking after the install command exits", async () => {
  using _now = setup();
  appAtomRegistry.set(
    sessionAtom(primaryId),
    AsyncResult.success(session([AuthOrchestrationOperateScope, AuthTerminalOperateScope])),
  );
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    cwd: "/Users/dev",
    environment: { platform: { os: "darwin" } },
    keybindings: [],
    settings: { providerInstances: {}, projectSettingsOverrides: {} },
  });
  const providers = state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>;
  appAtomRegistry.set(providers, [
    { ...openCode, installed: false, status: "error", auth: { status: "unknown" } },
  ]);
  await using screen = await mountWelcome();
  await vi.waitFor(() => button("Install"));
  await click("Install");
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledOnce());
  expect(state.writeTerminal.mock.calls[0]![0].input.data).toBe("npm install -g opencode-ai");
  const { terminalId } = state.openTerminal.mock.calls[0]![0].input;
  const runningTerminalIds = state.runningTerminalIds as Atom.Writable<ReadonlyArray<string>>;
  const recheck = { environmentId: primaryId, input: { instanceId: openCode.instanceId } };

  await act(async () => appAtomRegistry.set(runningTerminalIds, [terminalId]));
  expect(state.refreshProviders).not.toHaveBeenCalledWith(recheck);
  // The shell stays open at its prompt after the install, so only the command exits.
  await act(async () => appAtomRegistry.set(runningTerminalIds, []));
  expect(state.refreshProviders).toHaveBeenCalledWith(recheck);
  expect(state.closeTerminal).not.toHaveBeenCalled();

  await act(async () =>
    appAtomRegistry.set(providers, [
      { ...openCode, status: "warning", auth: { status: "unknown" } },
    ]),
  );
  await screen.getByRole("button", { name: "Sign in: opencode" }).click();
  await vi.waitFor(() => expect(state.writeTerminal).toHaveBeenCalledTimes(2));
  expect(state.writeTerminal.mock.calls[1]![0].input.data).toBe("opencode auth login");
});

it("keeps the project choice on the page when storage cannot save it", async () => {
  using _now = setup();
  await using _screen = await mountWelcome();
  using _full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  });
  await pickProjects();

  await start();
  await vi.waitFor(() => expect(state.onDone).toHaveBeenCalledOnce());
  expect(state.createProject).toHaveBeenCalledTimes(2);
});

it("keeps other agents behind More agents, even when one of them is ready", async () => {
  using _now = setup();
  const pi = {
    ...readyClaude,
    instanceId: ProviderInstanceId.make("pi"),
    driver: ProviderDriverKind.make("pi"),
  };
  appAtomRegistry.set(state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>, [
    { ...pi, displayName: "Pi" },
  ]);
  await using screen = await mountWelcome();
  const more = screen.getByRole("button", { name: "More agents" });
  await expect.element(more).toHaveAttribute("aria-expanded", "false");
  expect(button("Continue").disabled).toBe(false);
  await more.click();
  await expect.element(screen.getByText("Pi", { exact: true })).toBeVisible();
});

it("lists every endpoint, asks which agents use a gateway, and keeps the Gateway shortcut selected", async () => {
  using _now = setup();
  await using screen = await mountWelcome();
  const firstHeading = screen.getByRole("heading", { name: "Welcome to LibraOS Next" });
  const endpointHeading = screen.getByRole("heading", { name: "Use an API key or gateway" });
  const options = screen.getByRole("list", { name: "Endpoint options" });

  // One footer link; the Engine team server is in Settings.
  expect(screen.getByRole("link", { name: /team/i }).all()).toHaveLength(0);
  await screen.getByRole("link", { name: "Use an API key or custom gateway" }).click();
  await expect.element(endpointHeading).toBeVisible();
  await expect.element(options.getByRole("button").first()).toHaveAccessibleName("LibraOS Gateway");
  expect(options.getByRole("button").elements()).toHaveLength(6);
  for (const name of [
    "LibraOS Gateway",
    "Anthropic API key",
    "OpenAI API key",
    "AWS Bedrock",
    "Ollama",
    "Custom endpoint",
  ]) {
    await expect.element(options.getByRole("button", { name, exact: true })).toBeEnabled();
  }
  await expect.element(screen.getByText("Not available yet")).not.toBeInTheDocument();
  for (const [name, form] of [
    ["Anthropic API key", "Anthropic"],
    ["OpenAI API key", "OpenAI"],
    ["Ollama", "Ollama"],
    ["AWS Bedrock", "AWS Bedrock"],
  ] as const) {
    const option = options.getByRole("button", { name, exact: true });
    await option.click();
    await expect.element(screen.getByRole("form", { name: form })).toBeVisible();
    await option.click();
    await expect.element(screen.getByRole("form", { name: form })).not.toBeInTheDocument();
  }
  await expect
    .element(options.getByRole("button", { name: "LibraOS Gateway" }))
    .toHaveAttribute("aria-pressed", "false");
  await expect.element(options.getByText("Requires a LibraOS account.")).toBeVisible();
  await options.getByRole("button", { name: "Custom endpoint" }).click();
  await expect
    .element(options.getByRole("button", { name: "Custom endpoint" }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByLabelText("Key (optional)")).toHaveAttribute("type", "password");
  const agents = screen.getByRole("group", { name: "Which agents should use this gateway?" });
  await expect.element(agents.getByRole("checkbox", { name: "Codex" })).toBeChecked();
  await expect.element(agents.getByRole("checkbox", { name: "opencode" })).toBeChecked();
  await expect.element(agents.getByRole("checkbox", { name: "Claude Code" })).toBeDisabled();
  await screen.getByRole("radio", { name: "Anthropic" }).click();
  await expect.element(agents.getByRole("checkbox", { name: "Claude Code" })).toBeChecked();
  await expect.element(agents.getByRole("checkbox", { name: "Codex" })).toBeDisabled();
  await screen.getByRole("link", { name: "Back" }).click();
  await expect.element(firstHeading).toBeVisible();

  await screen.getByRole("link", { name: "Use an API key or custom gateway" }).click();
  await expect
    .element(options.getByRole("button", { name: "LibraOS Gateway" }))
    .toHaveAccessibleDescription(/For Claude Code, Codex, opencode, Pi/);
  await options.getByRole("button", { name: "LibraOS Gateway" }).click();
  await screen.getByRole("button", { name: "Sign in with LibraOS" }).click();
  expect(state.libraosStart).toHaveBeenCalledOnce();
  await screen.getByRole("button", { name: "Use an API key instead" }).click();
  await expect
    .element(screen.getByLabelText("LibraOS API key"))
    .toHaveAttribute("type", "password");
  await screen.getByRole("link", { name: "Back" }).click();
  await expect.element(firstHeading).toBeVisible();
});

// The native folder dialog; acquired before mounting because the page reads it on render.
function stubFolderPicker(...paths: Array<string | null>) {
  const pickFolder = vi.fn<() => Promise<string | null>>();
  for (const path of paths) pickFolder.mockResolvedValueOnce(path);
  window.desktopBridge = { pickFolder } as unknown as NonNullable<typeof window.desktopBridge>;
  return Object.assign(pickFolder, {
    [Symbol.dispose]: () => {
      delete window.desktopBridge;
    },
  });
}

it("explains missing projects and adds a folder the scan did not offer", async () => {
  using _now = setup();
  using pickFolder = stubFolderPicker("/elsewhere/notes", "/projects/second");
  await using screen = await mountWelcome();
  const reason = screen.getByText("Linked worktrees count toward their main checkout.");
  expect(reason.query()).toBeNull();
  await screen.getByRole("button", { name: "Why might a project be missing?" }).click();
  await expect.element(reason).toBeVisible();
  await expect
    .element(screen.getByText("Each agent's history is read up to 5,000 conversation files."))
    .toBeVisible();

  await click("Add a folder…");
  await vi.waitFor(() => expect(state.createProject).toHaveBeenCalledOnce());
  expect(pickFolder).toHaveBeenCalledOnce();
  expect(state.createProject).toHaveBeenCalledWith(
    expect.objectContaining({
      environmentId: primaryId,
      input: expect.objectContaining({
        title: "notes",
        workspaceRoot: "/elsewhere/notes",
        createWorkspaceRootIfMissing: false,
      }),
    }),
  );

  // A folder the scan did offer is picked for import with its threads instead.
  await click("Add a folder…");
  await expect
    .element(screen.getByRole("button", { name: "Import 1 project and continue" }))
    .toBeVisible();
  await expect
    .element(
      screen.getByText("Folders that are not git repositories are listed under Other folders."),
    )
    .toBeVisible();
  expect(state.createProject).toHaveBeenCalledOnce();
});

it("explains an empty scan and still lets a folder be added", async () => {
  using _now = setup();
  appAtomRegistry.set(candidatesAtom(), []);
  using _pickFolder = stubFolderPicker("/elsewhere/notes");
  await using screen = await mountWelcome();
  await expect
    .element(screen.getByText("No projects found in your Claude Code history."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Why might a project be missing?" }).click();
  await expect
    .element(screen.getByText("Folders with no recorded conversations are not listed."))
    .toBeVisible();

  await click("Add a folder…");
  await vi.waitFor(() =>
    expect(state.createProject).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ workspaceRoot: "/elsewhere/notes" }),
      }),
    ),
  );
});

it("while a LibraOS sign-in waits, shows only its view: the code, Open LibraOS again and Cancel", async () => {
  using _now = setup();
  state.libraosView = {
    kind: "waiting",
    opened: true,
    signIn: {
      purpose: "connect",
      userCode: "WXYZ-1234",
      verificationUri: "https://console.libraos.com/device",
      verificationUriComplete: "https://console.libraos.com/device?code=WXYZ-1234",
      expiresAt: NOW + 600_000,
    },
  };
  await using screen = await mountWelcome();
  await expect.element(screen.getByRole("heading", { name: "Sign in to LibraOS" })).toBeVisible();
  await expect.element(screen.getByText("WXYZ-1234")).toBeVisible();
  await expect.element(screen.getByText("Waiting for approval…")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Open LibraOS again" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Welcome to LibraOS Next" }).all()).toHaveLength(0);
  expect(screen.getByRole("list", { name: "Endpoint options" }).all()).toHaveLength(0);
});

it("offers a new code once a sign-in code expired", async () => {
  using _now = setup();
  state.libraosView = {
    kind: "failed",
    error: "The sign-in code expired before it was approved.",
    hadCode: true,
  };
  await using screen = await mountWelcome();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("The sign-in code expired before it was approved.");
  await screen.getByRole("button", { name: "Get a new code" }).click();
  expect(state.libraosStart).toHaveBeenCalledOnce();
});

it("lists the setup steps, only the agent required, and lets an optional step be skipped and brought back", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  await using screen = await mountWelcome({ findProjects: false });
  const steps = screen.getByRole("region", { name: "Setup steps" });
  await expect.element(steps.getByText("1 of 6 done")).toBeVisible();
  const agent = steps.getByRole("listitem", { name: "Connect an agent" });
  await expect.element(agent.getByText("Done", { exact: true })).toBeVisible();
  expect(agent.getByRole("button", { name: "Skip: Connect an agent" }).all()).toHaveLength(0);

  const libraos = steps.getByRole("listitem", { name: "Sign in to LibraOS" });
  await expect.element(libraos.getByText(/^Optional\./u)).toBeVisible();
  await libraos.getByRole("button", { name: "Skip: Sign in to LibraOS" }).click();
  await expect.element(libraos.getByText("Skipped", { exact: true })).toBeVisible();
  await libraos.getByRole("button", { name: "Undo skip: Sign in to LibraOS" }).click();
  await expect
    .element(libraos.getByRole("button", { name: "Skip: Sign in to LibraOS" }))
    .toBeVisible();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("keeps a step to do while its setup is not real: rejected key, blocked notifications, a pane only opened", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  state.libraosGateway = { connected: true, refusal: "key revoked" };
  state.notificationMode = "notifications";
  using _permission = vi.spyOn(Notification, "permission", "get").mockReturnValue("denied");
  await using screen = await mountWelcome({ findProjects: false });
  const steps = screen.getByRole("region", { name: "Setup steps" });
  await expect.element(steps.getByText("1 of 6 done")).toBeVisible();

  const libraos = steps.getByRole("listitem", { name: "Sign in to LibraOS" });
  await expect.element(libraos.getByText(/rejected this computer's key/u)).toBeVisible();
  await expect.element(libraos.getByRole("link", { name: "Sign in" })).toBeVisible();

  const notifications = steps.getByRole("listitem", { name: "Allow notifications" });
  await expect.element(notifications.getByText(/blocks them/u)).toBeVisible();
  await expect.element(notifications.getByRole("button", { name: "Allow" })).toBeVisible();

  const skills = steps.getByRole("listitem", { name: "Choose skills" });
  const open = skills.getByRole("link", { name: "Open" });
  open.element().addEventListener("click", (event) => event.preventDefault(), { once: true });
  await open.click();
  expect(skills.element().dataset.status).toBe("todo");
  await skills.getByRole("button", { name: "Mark done: Choose skills" }).click();
  await expect.element(skills.getByText("Done", { exact: true })).toBeVisible();
  await expect.element(steps.getByText("2 of 6 done")).toBeVisible();
  await skills.getByRole("button", { name: "Undo done: Choose skills" }).click();
  await expect
    .element(skills.getByRole("button", { name: "Mark done: Choose skills" }))
    .toBeVisible();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("reads a chosen default agent and a switched-on connector from this computer's settings", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    environment: { platform: { os: "darwin" } },
    settings: {
      providerInstances: {},
      defaultModelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-4-6" },
      mcpServers: {
        off: { enabled: false, transport: { type: "http", url: "https://off.example" } },
      },
    },
  });
  await using screen = await mountWelcome({ findProjects: false });
  const steps = screen.getByRole("region", { name: "Setup steps" });
  const defaultAgent = steps.getByRole("listitem", { name: "Choose a default agent" });
  await expect.element(defaultAgent.getByText("Done", { exact: true })).toBeVisible();
  const connectors = steps.getByRole("listitem", { name: "Connect tools" });
  expect(connectors.element().dataset.status).toBe("todo");
  await expect.element(steps.getByText("2 of 6 done")).toBeVisible();

  appAtomRegistry.set(state.config as Atom.Writable<unknown>, {
    environment: { platform: { os: "darwin" } },
    settings: {
      providerInstances: {},
      defaultModelSelection: null,
      mcpServers: {
        docs: { enabled: true, transport: { type: "http", url: "https://docs.example" } },
      },
    },
  });
  await expect.element(connectors.getByText("Done", { exact: true })).toBeVisible();
  expect(connectors.getByRole("button", { name: "Undo done: Connect tools" }).all()).toHaveLength(
    0,
  );
  await expect
    .element(defaultAgent.getByRole("link", { name: "Choose" }))
    .toHaveAttribute("href", "/settings/general#default-model");
  await expect.element(steps.getByText("2 of 6 done")).toBeVisible();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("reads connectors from the agents' own settings, not a gateway's or an administrator's", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  const connector = (name: string, scope: string, enabled = true) => ({
    name,
    transport: "http",
    url: `https://${name}.example`,
    envNames: [],
    headerNames: [],
    scope,
    enabled,
    toggle: "user",
    removable: scope === "user",
  });
  state.agentConnectors = {
    agents: [
      {
        instanceId: "claudeAgent",
        supported: true,
        connectors: [
          connector("libraos", "gateway"),
          connector("policy", "managed"),
          connector("github", "user", false),
        ],
      },
    ],
  };
  await using screen = await mountWelcome({ findProjects: false });
  const connectors = screen
    .getByRole("region", { name: "Setup steps" })
    .getByRole("listitem", { name: "Connect tools" });
  await expect
    .element(connectors.getByRole("button", { name: "Mark done: Connect tools" }))
    .toBeVisible();
  expect(connectors.element().dataset.status).toBe("todo");
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("counts a connector switched on in an agent's own settings as done, with no Undo", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  state.agentConnectors = {
    agents: [
      {
        instanceId: "claudeAgent",
        supported: true,
        connectors: [
          {
            name: "github",
            transport: "stdio",
            command: "github-mcp",
            envNames: [],
            headerNames: [],
            scope: "user",
            enabled: true,
            toggle: "user",
            removable: true,
          },
        ],
      },
    ],
  };
  await using screen = await mountWelcome({ findProjects: false });
  const connectors = screen
    .getByRole("region", { name: "Setup steps" })
    .getByRole("listitem", { name: "Connect tools" });
  await expect.element(connectors.getByText("Done", { exact: true })).toBeVisible();
  expect(connectors.getByRole("button", { name: "Undo done: Connect tools" }).all()).toHaveLength(
    0,
  );
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("reads skills from the agents: a skill someone added is done, the ones an agent ships are not", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  const providers = state.providers as Atom.Writable<ReadonlyArray<ServerProvider>>;
  const skill = (name: string, scope: string) => ({
    name,
    path: `/skills/${name}/SKILL.md`,
    scope,
    enabled: true,
  });
  appAtomRegistry.set(providers, [{ ...readyClaude, skills: [skill("imagegen", "system")] }]);
  await using screen = await mountWelcome({ findProjects: false });
  const skills = screen
    .getByRole("region", { name: "Setup steps" })
    .getByRole("listitem", { name: "Choose skills" });
  await expect
    .element(skills.getByRole("button", { name: "Mark done: Choose skills" }))
    .toBeVisible();
  expect(skills.element().dataset.status).toBe("todo");

  appAtomRegistry.set(providers, [{ ...readyClaude, skills: [skill("release", "user")] }]);
  await expect.element(skills.getByText("Done", { exact: true })).toBeVisible();
  expect(skills.getByRole("button", { name: "Undo done: Choose skills" }).all()).toHaveLength(0);
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("drops a refused request's message once notifications are allowed in settings and the window comes back", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  state.notificationMode = "notifications";
  let permission: NotificationPermission = "denied";
  using _permission = vi
    .spyOn(Notification, "permission", "get")
    .mockImplementation(() => permission);
  using _request = vi.spyOn(Notification, "requestPermission").mockResolvedValue("denied");
  await using screen = await mountWelcome({ findProjects: false });
  const notifications = screen
    .getByRole("region", { name: "Setup steps" })
    .getByRole("listitem", { name: "Allow notifications" });
  await notifications.getByRole("button", { name: "Allow" }).click();
  await expect.element(notifications.getByText(/then try again/u)).toBeVisible();

  permission = "granted";
  await act(async () => {
    window.dispatchEvent(new Event("focus"));
  });
  await expect.element(notifications.getByText("Done", { exact: true })).toBeVisible();
  expect(notifications.getByText(/try again/u).all()).toHaveLength(0);
  await expect.element(notifications.getByText(/^Optional\./u)).toBeVisible();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("marks notifications done as soon as the permission request is granted, with the mode already on", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  state.notificationMode = "notifications";
  let permission: NotificationPermission = "default";
  using _permission = vi
    .spyOn(Notification, "permission", "get")
    .mockImplementation(() => permission);
  using _request = vi.spyOn(Notification, "requestPermission").mockImplementation(async () => {
    permission = "granted";
    return permission;
  });
  await using screen = await mountWelcome({ findProjects: false });
  const notifications = screen
    .getByRole("region", { name: "Setup steps" })
    .getByRole("listitem", { name: "Allow notifications" });
  expect(notifications.element().dataset.status).toBe("todo");
  await notifications.getByRole("button", { name: "Allow" }).click();
  await expect.element(notifications.getByText("Done", { exact: true })).toBeVisible();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
});

it("keeps every step's explanation readable on a phone-width screen, its buttons below it", async () => {
  using _now = setup();
  localStorage.removeItem(setupStepChoicesKey(primaryId));
  const { innerWidth, innerHeight } = window;
  await page.viewport(360, 800);
  try {
    await using screen = await mountWelcome({ findProjects: false });
    const steps = screen.getByRole("region", { name: "Setup steps" });
    const connectors = steps.getByRole("listitem", { name: "Connect tools" });
    await expect.element(connectors.getByRole("link", { name: "Open" })).toBeVisible();
    const explanation = connectors.getByText(/^Optional\. MCP servers/u).element();
    expect(explanation.getBoundingClientRect().width).toBeGreaterThan(200);
    const open = connectors.getByRole("link", { name: "Open" }).element();
    expect(open.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      explanation.getBoundingClientRect().bottom,
    );
  } finally {
    await page.viewport(innerWidth, innerHeight);
    localStorage.removeItem(setupStepChoicesKey(primaryId));
  }
});

it("passes vertical scrolling over the import list on to the Welcome page", async () => {
  using _now = setup();
  await using _screen = await mountWelcome();
  const review = [...document.querySelectorAll("button")].find((element) =>
    element.textContent?.trim().startsWith("Choose from"),
  );
  if (!review) throw new Error("Missing button: Choose from");
  await act(async () => review.click());

  const list = document.querySelector("fieldset [data-slot=scroll-area-viewport]");
  if (!(list instanceof HTMLElement)) throw new Error("Missing import list");
  expect(getComputedStyle(list).overscrollBehaviorY).toBe("auto");
});
