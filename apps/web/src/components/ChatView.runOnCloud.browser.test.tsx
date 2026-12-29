import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ConnectionTransientError,
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
  type ConnectionCatalogEntry,
  connectionRouteId,
  connectionRoutes,
} from "@t3tools/client-runtime/connection";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdWorkspace,
  AgentdWorkspaceActionInput,
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialInput,
  AgentdWorkspaceError,
} from "@t3tools/contracts/agentd";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  type OrchestrationV2ShellStreamItem,
  ORCHESTRATION_V2_WS_METHODS,
} from "@t3tools/contracts/orchestrationV2";
import type { ProjectMutation } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; importing it here
// keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { createNewThreadHandler } from "~/hooks/useHandleNewThread";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { environmentCatalog } from "~/connection/catalog";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { agentdEnvironment } from "~/lib/agentdState";
import {
  libraosGatewayQueries,
  libraosTeamCommands,
  useLibraosGatewayCommands,
} from "~/lib/libraosGatewayState";
import { libraosAccountKey } from "~/lib/libraosGatewayState.logic";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject } from "~/state/entities";
import { readEnvironment } from "~/state/environments";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope, readEnvironmentScopeDenied } from "~/state/session";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { fakeFolderSync, folderState } from "../../test/fakeFolderSync";
import { act, render, stubGlobal } from "../../test/render";
import {
  chooseCloud,
  confirmCloud,
  leaveFilesHere,
  setRunOnTarget,
  startRunOn,
  useRunOnStore,
} from "./agentd/cloudRun";
import { CloudAccountKeeper, readSignedInKey } from "./agentd/cloudAccounts";
import { useCloudGatewayStore } from "./agentd/cloudGateway";
import { forgetCloudMachine, markCloudMachine } from "./agentd/cloudMachines";
import {
  CloudReconnectKeeper,
  dictatedSend,
  useCloudWakeStore,
  watchQueuedSend,
} from "./agentd/cloudWake";
import { keepFolderAnswer, settleFolderPlan } from "./agentd/folderSync";
import { AgentdWorkspaceRoutesCleanup } from "./agentd/AgentdWorkspaceRoutesCleanup";
import {
  connectWorkspaceMachine,
  workspaceConnectCommands,
  workspaceRoute,
} from "./agentd/workspaceConnect";
import { setGitHubSignIn } from "./agentd/workspaceGitHub";

// Machines a test took offline, as a saved workspace's is: its session ends and connecting fails.
const machines = vi.hoisted(() => ({
  offline: new Set<string>(),
  drop: new Map<string, () => void>(),
  /** Whether a machine answers at one of the addresses it is saved with here. */
  answers: (_entry: ConnectionCatalogEntry): boolean => true,
  // Set once this file's imports are in: the mock below runs while they load.
  unavailable: (): ConnectionTransientError => {
    throw new Error("not set yet");
  },
}));

// Provider instances a machine leaves out of its config, by environment id.
const hiddenProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());

// Provider instances a machine lists as unavailable, as while it loads them on startup.
const unavailableProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());

// Each new thread's first message by the machine it went to: the fake socket serves them all alike.
const launchedOn = vi.hoisted(
  () => [] as Array<{ machine: string; text: string; instance: string; model: string }>,
);

// The socket is the only fake layer. Each connection is the machine it was added as, all served
// by the same fake socket.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  // Built only when a machine fails: the app connects while this file's imports still load.
  const unavailable = () => Effect.failSync(() => machines.unavailable());
  const driver: FakeDriver = {
    ...fakeDriver,
    connect: (entry) =>
      machines.offline.has(entry.target.environmentId) || !machines.answers(entry)
        ? unavailable()
        : fakeDriver.connect(entry).pipe(
            Effect.map((lease) => {
              const { environmentId, label } = entry.target;
              const dropped = Promise.withResolvers<void>();
              machines.drop.set(environmentId, dropped.resolve);
              const hidden = hiddenProviders.get(environmentId) ?? [];
              const own = (config: ServerConfig) => ({
                ...config,
                environment: {
                  ...config.environment,
                  environmentId,
                  label,
                  // Prepares worktrees, so a new thread can go to several models at once.
                  capabilities: {
                    ...config.environment.capabilities,
                    requiredWorktreeBootstrap: true,
                  },
                },
                settings: {
                  ...config.settings,
                  providerInstances: Object.fromEntries(
                    Object.entries(config.settings.providerInstances).filter(
                      ([id]) => !hidden.includes(id),
                    ),
                  ),
                },
                providers: config.providers
                  .filter(
                    (provider) =>
                      !hiddenProviders.get(environmentId)?.includes(provider.instanceId),
                  )
                  .map((provider) =>
                    unavailableProviders.get(environmentId)?.includes(provider.instanceId)
                      ? {
                          ...provider,
                          enabled: false,
                          availability: "unavailable" as const,
                          status: "error" as const,
                          models: [],
                          unavailableReason: "Loading",
                        }
                      : provider,
                  ),
              });
              const subscribeServerConfig = () =>
                Stream.map(lease.session.subscribeServerConfig(), (event) =>
                  event.type === "snapshot" ? { ...event, config: own(event.config) } : event,
                );
              const client = new Proxy(lease.session.client, {
                get: (original, key) =>
                  key === WS_METHODS.subscribeServerConfig
                    ? subscribeServerConfig
                    : key === ORCHESTRATION_V2_WS_METHODS.launchThread
                      ? (
                          input: {
                            readonly initialMessage: { readonly text: string };
                            readonly modelSelection: {
                              readonly instanceId: string;
                              readonly model: string;
                            };
                          },
                          ...rest: ReadonlyArray<unknown>
                        ) => {
                          launchedOn.push({
                            machine: environmentId,
                            text: input.initialMessage.text,
                            instance: input.modelSelection.instanceId,
                            model: input.modelSelection.model,
                          });
                          return Reflect.apply(Reflect.get(original, key), original, [
                            input,
                            ...rest,
                          ]);
                        }
                      : Reflect.get(original, key),
              });
              return {
                ...lease,
                prepared: { ...lease.prepared, environmentId, label },
                session: {
                  ...lease.session,
                  client,
                  initialConfig: Effect.map(lease.session.initialConfig, own),
                  subscribeServerConfig,
                  closed: Effect.promise(() => dropped.promise).pipe(Effect.andThen(unavailable())),
                },
              };
            }),
          ),
  };
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, driver) };
});

// The Browser panel needs the desktop app's web view; Send there first puts the annotation in the draft.
vi.mock("./preview/PreviewPanel", () => ({
  PreviewPanel: ({
    threadRef,
    onSendAnnotation,
  }: Parameters<typeof import("./preview/PreviewPanel").PreviewPanel>[0]) => {
    const send = () => {
      const annotation = {
        id: "annotation",
        pageUrl: "https://example.test/",
        pageTitle: "Example",
        comment: "Make this wider",
        elements: [],
        regions: [{ id: "one", rect: { x: 10, y: 10, width: 80, height: 40 } }],
        strokes: [],
        styleChanges: [],
        screenshot: null,
        createdAt: "2026-12-20T00:00:00.000Z",
      };
      useComposerDraftStore.getState().addPreviewAnnotation(threadRef, annotation);
      onSendAnnotation?.(annotation, null);
    };
    return <button onClick={send}>Send annotation</button>;
  },
}));

machines.unavailable = () =>
  new ConnectionTransientError({ reason: "remote-unavailable", detail: "Workspace saved" });

// The one fake machine is also the cloud workspace: Cloud's thread starts in its home folder.
const HOME = ProjectId.make("project-home");
const ACCOUNT = "me@example.com";

/** Engine's word that new workspaces open on LibraOS Cloud, as with no gateway of the person's own. */
const opensOnLibraosCloud = () =>
  answerRpc(WS_METHODS.agentdWorkspaceDefaults, () =>
    Effect.succeed({
      state: "read",
      provider: "cloud",
      credential: "account",
      gateway: "https://console.example.com",
      agreementAccepted: true,
      availableUsd: null,
      pricePerHour: 0.15,
      limitPerDay: null,
      limitPerMonth: null,
      currency: "USD",
      canOpen: true,
      reason: null,
    }),
  );

/** This computer signed in to LibraOS on the account named `workspace`. */
const signedIn = (email: string, workspace: string) =>
  answerRpc(WS_METHODS.libraosGatewayStatus, () =>
    Effect.succeed({
      connected: true,
      models: [],
      agentd: null,
      account: { email, workspace },
      signIn: null,
      notice: null,
    }),
  );

/**
 * LibraOS Engine with one running workspace, held here as `machine` (by default this same
 * machine). `connected` holds Engine's answer about that connection, so the Send waits on it.
 */
function cloudWorkspace(connected: Promise<void>, machine: EnvironmentId = ENVIRONMENT_ID) {
  const workspace: AgentdWorkspace = {
    name: "cloud",
    state: "running",
    localKey: true,
    pricePerHour: 0.15,
    limitPerDay: 2,
    limitPerMonth: 20,
    currency: "USD",
    repo: null,
    problem: null,
    limitReached: null,
    spentToday: 0,
    spentMonth: 0,
  };
  const launches: unknown[] = [];
  const control = {
    listFails: false,
    /** What GitHub refuses the workspace; null when it has the sign-in the repository needs. */
    github: null as "github_sign_in_needed" | "github_no_access" | null,
    /** Engine's answer to the app's ask for the workspace's LibraOS key waits for this. */
    keyAsked: Promise.resolve(),
    /** What giving the key does to the machine, as its server starting again with the agents. */
    giveKey: () => {},
  };
  const stack = new DisposableStack();
  stack.use(signedIn(ACCOUNT, "Me"));
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaces, () =>
      Effect.sync(() =>
        control.listFails
          ? { state: "failed", error: { code: "failed", message: "Temporary outage" } }
          : { state: "listed", workspaces: [workspace] },
      ),
    ),
  );
  stack.use(opensOnLibraosCloud());
  const machineActions: string[] = [];
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, (input: { readonly action: string }) => {
      machineActions.push(input.action);
      if (input.action === "gateway")
        return Effect.promise(() => control.keyAsked).pipe(
          Effect.map(() => {
            control.giveKey();
            return { kind: "gateway", name: workspace.name, gateway: "given" };
          }),
        );
      return Effect.promise(() => connected).pipe(
        Effect.as({ kind: "status", name: workspace.name, environmentId: machine }),
      );
    }),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceAction, (input: AgentdWorkspaceActionInput) =>
      Effect.succeed(
        input.action !== "checkout"
          ? { kind: "workspace", workspace }
          : control.github === null
            ? { kind: "checked_out", name: input.name, repo: input.repo }
            : { kind: "error", error: { code: control.github, message: "gh auth login" } },
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.filesystemBrowse, () =>
      Effect.succeed({ parentPath: "/workspace/home", entries: [] }),
    ),
  );
  stack.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (input: unknown) => {
      launches.push(input);
      return Effect.never;
    }),
  );
  stack.defer(() => {
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
    useCloudGatewayStore.setState({ provisions: {}, queued: {}, returned: {} });
    localStorage.removeItem("libraos:run-on-cloud:v1");
    // A later test's machine at the same id is no Cloud workspace unless it says so.
    forgetCloudMachine(workspace.name);
  });
  return { control, launches, machineActions, [Symbol.dispose]: () => stack.dispose() };
}

function newDraft(name: string, projectId = PROJECT_ID, branch: string | null = null) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make(name);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, projectId), draftId, {
      threadId: ThreadId.make(`thread-${name}`),
      envMode: "local",
      ...(branch === null ? {} : { branch }),
    });
  return draftId;
}

async function mount(draftId: DraftId) {
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using stack = new AsyncDisposableStack();
  // AppRoot brings its own router.
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  // On a loaded host the projects arrive seconds after the composer, past waitFor's default.
  await vi.waitFor(() => expect(readProject(scopeProjectRef(ENVIRONMENT_ID, HOME))).toBeTruthy(), {
    timeout: 10_000,
  });
  return stack.move();
}

const pickCloud = (draftId: DraftId) =>
  act(() => {
    chooseCloud(draftId, ACCOUNT);
    confirmCloud({ perDay: 2, perMonth: 20 });
    // The folder has no Git remote, which a Send would ask about first (core#2183).
    leaveFilesHere(draftId);
  });

async function type(text: string) {
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{End}");
  await cdp().send("Input.insertText", { text });
  await vi.waitFor(() => expect(composerText()).toContain(text.trim()));
}

const composerText = () => page.getByTestId("composer-editor").element().textContent;

const projectOf = (draftId: DraftId) =>
  useComposerDraftStore.getState().getDraftSession(draftId)?.projectId;

const connecting = (draftId: DraftId) =>
  vi.waitFor(() => expect(useRunOnStore.getState().progress[draftId]?.step).toBe("connect"));

it("drops a Cloud send when Run on changes before the workspace is ready", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  const connected = Promise.withResolvers<void>();
  using cloud = cloudWorkspace(connected.promise);
  const draftId = newDraft("run-on-moved");
  await using _app = await mount(draftId);

  await pickCloud(draftId);
  await type("Original request");
  // What Send does for a draft whose Run on is Cloud, keeping the run to wait for.
  const run = startRunOn({
    draftId,
    engine: ENVIRONMENT_ID,
    source: readProject(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))!,
    send: { selection: null, sentTo: { choice: null, models: [] } },
  });
  await connecting(draftId);
  // What picking this machine in Run on does; the person then goes on typing for it.
  await act(() => setRunOnTarget(draftId, null));
  await type(" LOCAL-ONLY-EDIT");
  await act(async () => {
    connected.resolve();
    await run;
  });

  expect(projectOf(draftId)).toBe(PROJECT_ID);
  expect(useRunOnStore.getState()).toMatchObject({ progress: {}, resend: null });
  expect(cloud.launches).toHaveLength(0);

  // Cloud chosen again and sent, the draft goes there as it now stands.
  await pickCloud(draftId);
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(JSON.stringify(cloud.launches[0])).toContain("Original request LOCAL-ONLY-EDIT");
  expect(JSON.stringify(cloud.launches[0])).toContain(HOME);
});

it("keeps edits made while the workspace gets ready for another Send", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  const connected = Promise.withResolvers<void>();
  using cloud = cloudWorkspace(connected.promise);
  const draftId = newDraft("run-on-edited");
  await using _app = await mount(draftId);

  await pickCloud(draftId);
  await type("Original request");
  await userEvent.keyboard("{Enter}");
  await connecting(draftId);
  await type(" UNFINISHED");
  connected.resolve();

  await expect
    .element(
      page.getByText("Draft changed while preparing this message. Review it and send again."),
    )
    .toBeVisible();
  expect(projectOf(draftId)).toBe(HOME);
  expect(cloud.launches).toHaveLength(0);
  expect(composerText()).toBe("Original request UNFINISHED");

  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(JSON.stringify(cloud.launches[0])).toContain("Original request UNFINISHED");
  expect(JSON.stringify(cloud.launches[0])).toContain(HOME);
});

/** The desktop app, where Run on offers Cloud; set once the app is up, as its shell reads it. */
function desktopApp() {
  return stubGlobal(
    "desktopBridge",
    new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "getLocalEnvironmentBootstraps") return () => [];
          if (name === "getLocalEnvironmentEnabled") return () => true;
          if (name === "getWindowZoomFactor") return () => 1;
          if (typeof name === "string" && name.startsWith("on")) return () => () => {};
          return undefined;
        },
      },
    ),
  );
}

/** A Git repository, so the narrow composer folds Run on into its run-context menu. */
function gitRepository() {
  const local = {
    isRepo: true,
    hasPrimaryRemote: false,
    isDefaultRef: true,
    refName: "main",
    hasWorkingTreeChanges: false,
    workingTree: { files: [], insertions: 0, deletions: 0 },
  };
  return answerRpc(WS_METHODS.subscribeVcsStatus, () =>
    Stream.concat(Stream.make({ _tag: "snapshot", local, remote: null }), Stream.never),
  );
}

// The wide strip has its own Run on; a narrow one folds it into the run-context menu, which names
// the machine only while it can change. Both list this computer as Local.
const choice = (name: string) =>
  name === "Local"
    ? page.getByRole("menuitemradio", { name: /^Local/ })
    : page.getByRole("menuitemradio", { name, exact: true });
const PICKERS = {
  wide: {
    trigger: () => page.getByRole("button", { name: "Run on" }),
    option: choice,
    here: "Render scenarios",
  },
  compact: {
    trigger: () =>
      page.elementLocator(
        document.querySelector('[data-composer-shortcut="composer.host composer.workspace"]')!,
      ),
    option: choice,
    here: "Current checkout",
  },
} as const;

async function mountWithPicker(draftId: DraftId, layout: keyof typeof PICKERS) {
  await page.viewport(layout === "wide" ? 1400 : 420, 900);
  await using stack = new AsyncDisposableStack();
  if (layout === "compact") stack.use(gitRepository());
  stack.use(await mount(draftId));
  stack.use(desktopApp());
  // Render again now that the desktop bridge is there, with Engine's workspaces read.
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, { envMode: "worktree" }),
  );
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, { envMode: "local" }),
  );
  await act(() =>
    appAtomRegistry.refresh(
      agentdEnvironment.workspaces({ environmentId: ENVIRONMENT_ID, input: {} }),
    ),
  );
  const picker = PICKERS[layout];
  await picker.trigger().click();
  await picker.option("Cloud").click();
  await page.getByRole("button", { name: "Use Cloud" }).click();
  await expect.element(picker.trigger()).toHaveTextContent("Cloud");
  // As in pickCloud above: the question of core#2183 is answered.
  await act(() => leaveFilesHere(draftId));
  const app = stack.move();
  return { picker, [Symbol.asyncDispose]: () => app.disposeAsync() };
}

const launchText = (launch: unknown) => JSON.stringify(launch);

it.each(["wide", "compact"] as const)(
  "after a failed workspace list, Run on still reads Cloud, and picking this machine sends here (%s)",
  async (layout) => {
    using _environment = installFakeEnvironment([], {
      extraProjects: [{ id: HOME, title: "home" }],
    });
    using cloud = cloudWorkspace(Promise.resolve());
    const draftId = newDraft(`run-on-outage-${layout}`);
    await using app = await mountWithPicker(draftId, layout);

    await type("First message");
    cloud.control.listFails = true;
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(/^Temporary outage /)).toBeVisible();
    // Send would retry Cloud, so Run on says Cloud, not this machine.
    await expect.element(app.picker.trigger()).toHaveTextContent("Cloud");

    await app.picker.trigger().click();
    await app.picker.option("Local").click();
    await expect.element(app.picker.trigger()).toHaveTextContent(app.picker.here);
    expect(useRunOnStore.getState()).toMatchObject({ targets: {}, progress: {} });

    cloud.control.listFails = false;
    await type(" for this computer");
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(launchText(cloud.launches[0])).toContain("First message for this computer");
    expect(launchText(cloud.launches[0])).toContain(PROJECT_ID);
    expect(launchText(cloud.launches[0])).not.toContain(HOME);
    expect(projectOf(draftId)).toBe(PROJECT_ID);
  },
);

it("Retry after a failed workspace list gets Cloud ready, and only a new Send starts the thread there", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  using cloud = cloudWorkspace(Promise.resolve());
  const draftId = newDraft("run-on-outage-retry");
  await using _app = await mountWithPicker(draftId, "wide");

  await type("Cloud request");
  cloud.control.listFails = true;
  await userEvent.keyboard("{Enter}");
  await expect
    .element(
      page.getByText(
        "Temporary outage Your message wasn’t sent. Choose Retry, then press Send again once your workspace is ready.",
      ),
    )
    .toBeVisible();

  cloud.control.listFails = false;
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await vi.waitFor(() => {
    expect(projectOf(draftId)).toBe(HOME);
    expect(useRunOnStore.getState()).toMatchObject({ targets: {}, progress: {}, resend: null });
  });
  expect(cloud.launches).toHaveLength(0);
  expect(composerText()).toBe("Cloud request");

  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(launchText(cloud.launches[0])).toContain("Cloud request");
  expect(launchText(cloud.launches[0])).toContain(HOME);
});

// The workspace as its own machine, with no project yet: a GitHub draft is checked out there, and
// one with no repository starts in its home folder.
const CLOUD = EnvironmentId.make("environment-cloud");
const WIDGET = ProjectId.make("project-widget");
const widgetIdentity = {
  canonicalKey: "github.com/alice/widget",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/alice/widget.git",
  },
} as const;
const widget = { id: WIDGET, title: "widget", repositoryIdentity: widgetIdentity };

/** Saves a route to a machine, as pairing does: the first one adds the machine. */
const saveRoute = (
  environmentId: EnvironmentId,
  label: string,
  connectionId: string,
  origin = window.location.origin,
) => {
  const base = { environmentId, label, connectionId };
  return runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget(base),
      profile: new BearerConnectionProfile({
        ...base,
        httpBaseUrl: origin,
        wsBaseUrl: origin.replace(/^http/, "ws"),
      }),
      credential: new BearerConnectionCredential({ token: "fake-test-only" }),
    }),
    { reportFailure: false },
  );
};

/** Adds a machine served by the same fake socket, and waits for it to connect. */
async function addMachine(
  environmentId: EnvironmentId,
  label: string,
  connectionId = "in-memory-test",
) {
  const registered = await saveRoute(environmentId, label, connectionId);
  expect(registered._tag).toBe("Success");
  await vi.waitFor(() =>
    expect(readEnvironment(environmentId)?.connection.phase).toBe("connected"),
  );
  return {
    [Symbol.asyncDispose]: async () => {
      machines.offline.delete(environmentId);
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, environmentId, {
        reportFailure: false,
      });
    },
  };
}

/**
 * Adds the workspace as a machine. It answers a project's creation at once, while the project
 * reaches this app through the live updates, which the server batches: unless it is to come
 * first, it comes only when the test calls `publish`.
 */
async function freshCloudMachine(projectFirst: boolean) {
  const AT = "2026-12-15T19:12:28.000Z";
  const update = Promise.withResolvers<OrchestrationV2ShellStreamItem>();
  const created = Promise.withResolvers<OrchestrationProjectShell>();
  await using stack = new AsyncDisposableStack();
  stack.use(
    answerRpc(ORCHESTRATION_V2_WS_METHODS.subscribeShell, () =>
      Stream.concat(
        Stream.fromIterable<OrchestrationV2ShellStreamItem>([
          {
            kind: "snapshot",
            snapshot: {
              schemaVersion: 1,
              snapshotSequence: 1,
              projects: [],
              threads: [],
              archivedThreads: [],
            },
          },
          { kind: "synchronized" },
        ]),
        Stream.concat(Stream.fromEffect(Effect.promise(() => update.promise)), Stream.never),
      ),
    ),
  );
  const publish = async (project: OrchestrationProjectShell) => {
    update.resolve({ kind: "project.updated", sequence: 2, project });
    await vi.waitFor(() => expect(readProject(scopeProjectRef(CLOUD, project.id))).toBeTruthy());
  };
  stack.use(
    answerRpc(WS_METHODS.projectsMutate, (input: ProjectMutation) => {
      if (input.type !== "project.create") return Effect.never;
      // As the server first sends it: the repository identity follows once resolved.
      const project: OrchestrationProjectShell = {
        id: input.projectId,
        title: input.title,
        workspaceRoot: input.workspaceRoot,
        repositoryIdentity: null,
        defaultModelSelection: null,
        scripts: [],
        createdAt: AT,
        updatedAt: AT,
      };
      created.resolve(project);
      const answer = { ...project, deletedAt: null };
      return projectFirst
        ? Effect.promise(() => publish(project).then(() => answer))
        : Effect.succeed(answer);
    }),
  );
  const branches: unknown[] = [];
  stack.use(
    answerRpc(WS_METHODS.vcsRefreshStatus, () =>
      Effect.succeed({ isRepo: true, refName: "main", hasWorkingTreeChanges: false }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.vcsSwitchRef, (input: { readonly refName: string }) => {
      branches.push(input.refName);
      return Effect.succeed({ refName: input.refName.replace(/^origin\//, "") });
    }),
  );
  stack.use(await addMachine(CLOUD, "Cloud"));
  const machine = stack.move();
  return {
    created: created.promise,
    publish,
    branches,
    [Symbol.asyncDispose]: () => machine.disposeAsync(),
  };
}

it.each([
  { draft: "GitHub", branch: null, order: "project first" },
  { draft: "GitHub", branch: null, order: "answer first" },
  { draft: "GitHub", branch: "topic", order: "project first" },
  { draft: "GitHub", branch: "topic", order: "answer first" },
  { draft: "home", branch: null, order: "project first" },
  { draft: "home", branch: null, order: "answer first" },
] as const)(
  "the first Send starts one thread in a new $draft project on Cloud, branch $branch ($order)",
  async ({ draft, branch, order }) => {
    using _environment = installFakeEnvironment([], {
      extraProjects: [{ id: HOME, title: "home" }, widget],
    });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    const draftId = newDraft(
      `run-on-new-${draft}-${branch}-${order.replace(" ", "-")}`,
      draft === "GitHub" ? WIDGET : PROJECT_ID,
      branch,
    );
    await using _app = await mount(draftId);
    await using machine = await freshCloudMachine(order === "project first");

    await pickCloud(draftId);
    await type("First message");
    await userEvent.keyboard("{Enter}");
    const created = await machine.created;
    expect(created.workspaceRoot).toBe(
      draft === "GitHub" ? "/workspace/home/src/widget" : "/workspace/home",
    );
    if (order === "answer first") {
      await act(async () => {
        await machine.created;
      });
      // Not on the project yet, so not sent.
      expect(projectOf(draftId)).not.toBe(created.id);
      expect(cloud.launches).toHaveLength(0);
      await act(() => machine.publish(created));
    }

    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({
      projectId: created.id,
      initialMessage: { text: "First message" },
      workspaceStrategy: branch === null ? { type: "root" } : { type: "root", branch },
    });
    expect(machine.branches).toEqual(branch === null ? [] : [`origin/${branch}`]);
    expect(useComposerDraftStore.getState().getDraftSession(draftId)).toMatchObject({
      environmentId: CLOUD,
      projectId: created.id,
      branch,
    });
    expect(page.getByText("Choose a project first").elements()).toHaveLength(0);
  },
);

/** GitHub's sign-in inside the workspace: each try shows its code, then ends as the test says. */
function gitHubSignIns() {
  const asked: string[] = [];
  let ended = Promise.withResolvers<AgentdWorkspaceCredential>();
  const refused = (code: AgentdWorkspaceError["code"]) =>
    ({ kind: "error", error: { code, message: "Engine's words" } }) as const;
  const answer = answerRpc(
    WS_METHODS.agentdWorkspaceCredential,
    ({ item, action, attempt }: AgentdWorkspaceCredentialInput) => {
      if (!action.startsWith("signIn"))
        return Effect.succeed({ kind: "state", state: "not_set", reason: null, here: null });
      asked.push([item, action, attempt].filter(Boolean).join(" "));
      if (action === "signIn") {
        ended = Promise.withResolvers();
        return Effect.succeed({ kind: "gitHubCode", attempt: ATTEMPT, userCode: "ABCD-1234" });
      }
      if (action === "signInCancel") ended.resolve(refused("github_cancelled"));
      return Effect.promise(() => ended.promise);
    },
  );
  return {
    asked,
    end: (how: AgentdWorkspaceCredential | AgentdWorkspaceError["code"]) =>
      act(async () => {
        ended.resolve(typeof how === "string" ? refused(how) : how);
        await ended.promise;
      }),
    [Symbol.dispose]: () => {
      answer[Symbol.dispose]();
      setGitHubSignIn(ENVIRONMENT_ID, "cloud", null);
    },
  };
}
const ATTEMPT = "7b0f3f0e-5d4c-4a55-8f43-0d2f0c5a9b11";
const SIGNED_IN = { kind: "gitHubSignedIn", login: "ana-example" } as const;
const button = (name: string) => page.getByRole("button", { name, exact: true });

/** A message sent to Cloud for a private repository, which the workspace can't read yet. */
async function sentForPrivateRepository(name: string, stack: AsyncDisposableStack) {
  stack.use(installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }, widget] }));
  const cloud = stack.use(cloudWorkspace(Promise.resolve(), CLOUD));
  cloud.control.github = "github_sign_in_needed";
  const gitHub = stack.use(gitHubSignIns());
  const draftId = newDraft(name, WIDGET);
  stack.use(await mount(draftId));
  const machine = stack.use(await freshCloudMachine(true));
  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Not sent yet: Cloud needs a GitHub sign-in")).toBeVisible();
  return { cloud, gitHub, machine, draftId };
}

it("signs the workspace in to GitHub from the chat, and the held message then goes out once (core#2180)", async () => {
  await using stack = new AsyncDisposableStack();
  const { cloud, gitHub, machine } = await sentForPrivateRepository("run-on-private", stack);
  await expect.element(page.getByText(/gh auth/)).not.toBeInTheDocument();

  await button("Sign in to GitHub").click();
  await expect
    .element(page.getByText("Enter this one-time code on GitHub: ABCD-1234"))
    .toBeVisible();
  await expect.element(button("Copy code")).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open GitHub" }))
    .toHaveAttribute("href", "https://github.com/login/device");

  // Each way it ends without a sign-in says so, and leaves the button to try again.
  await button("Cancel sign-in").click();
  await expect.element(page.getByText(/The GitHub sign-in was cancelled/)).toBeVisible();
  for (const [code, words] of [
    ["github_declined", /declined on GitHub/],
    ["github_code_expired", /code ran out/],
    ["not_running", /Workspace cloud isn’t running/],
  ] as const) {
    await button("Sign in to GitHub").click();
    await expect.element(button("Copy code")).toBeVisible();
    await gitHub.end(code);
    await expect.element(page.getByText(words)).toBeVisible();
  }
  expect(cloud.launches).toHaveLength(0);

  // Signed in, to an account that can't open it: the repository is named, and another can sign in.
  cloud.control.github = "github_no_access";
  await button("Sign in to GitHub").click();
  await expect.element(button("Copy code")).toBeVisible();
  await gitHub.end(SIGNED_IN);
  await expect.element(page.getByText("Not sent yet: Cloud can’t open alice/widget")).toBeVisible();
  expect(cloud.launches).toHaveLength(0);

  cloud.control.github = null;
  await button("Sign in as another account").click();
  await expect.element(button("Copy code")).toBeVisible();
  await gitHub.end(SIGNED_IN);
  expect((await machine.created).workspaceRoot).toBe("/workspace/home/src/widget");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ initialMessage: { text: "First message" } });
  expect(gitHub.asked.filter((each) => each === "github-token signIn")).toHaveLength(6);
  expect(gitHub.asked).toContain(`github-token signInCancel ${ATTEMPT}`);
});

it("opens Machines at the workspace's GitHub sign-in, and the held message goes on from there (core#2180)", async () => {
  await using stack = new AsyncDisposableStack();
  stack.use(
    answerRpc(WS_METHODS.agentdStatus, () =>
      Effect.succeed({ version: "9.9.9", ok: true, setUp: true, teamServer: null, checks: [] }),
    ),
  );
  const { cloud, gitHub } = await sentForPrivateRepository("run-on-private-machines", stack);
  // An earlier test's app asked before anything answered it.
  await act(() =>
    appAtomRegistry.refresh(agentdEnvironment.status({ environmentId: ENVIRONMENT_ID, input: {} })),
  );
  await page.getByRole("link", { name: "Open Machines" }).click();
  const machines = page.getByRole("dialog", { name: "Machines" });
  await expect.element(machines.getByText("Git identity")).toBeVisible();
  await expect.element(machines.getByRole("heading", { name: "GitHub" })).toBeInViewport();
  await machines.getByRole("button", { name: "Sign in to GitHub" }).click();
  await expect.element(machines.getByText("ABCD-1234")).toBeVisible();
  cloud.control.github = null;
  await gitHub.end(SIGNED_IN);
  await expect.element(machines.getByText("Signed in to GitHub as ana-example")).toBeVisible();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
});

it("Retry looks again after a sign-in made some other way (core#2180)", async () => {
  await using stack = new AsyncDisposableStack();
  const { cloud } = await sentForPrivateRepository("run-on-private-retry", stack);
  cloud.control.github = null;
  await button("Retry").click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
});

it("keeps the model sent with when the workspace lacks its provider, says so, and sends nothing else", async () => {
  using _environment = installFakeEnvironment([], {
    extraProjects: [{ id: HOME, title: "home" }],
    providers: [CODEX_PROVIDER, CLAUDE_PROVIDER],
  });
  // As a workspace without the LibraOS Gateway agents (core#2069): Claude is on this machine only.
  hiddenProviders.set(CLOUD, ["claudeAgent"]);
  using _hidden = { [Symbol.dispose]: () => hiddenProviders.delete(CLOUD) };
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const draftId = newDraft("run-on-missing-provider");
  useComposerDraftStore
    .getState()
    .setModelSelection(
      draftId,
      { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-4-6" },
      { explicit: true },
    );
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);

  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;

  await expect.element(page.getByText("Claude isn’t on Cloud")).toBeVisible();
  await expect
    .element(page.getByText(/This thread keeps Claude Opus 4\.6 and won’t switch/))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Retry" })).toBeVisible();
  // The draft is on the workspace with the model it was sent with, and nothing went out.
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(CLOUD);
  expect(
    useComposerDraftStore.getState().getComposerDraft(draftId)?.modelSelectionByProvider[
      ProviderInstanceId.make("claudeAgent")
    ]?.model,
  ).toBe("claude-opus-4-6");
  expect(cloud.launches).toHaveLength(0);
  // The composer shows the chosen model, never the workspace's own provider in its place.
  const picker = () =>
    document.querySelector("[data-chat-provider-model-picker]")?.getAttribute("aria-label") ?? "";
  await vi.waitFor(() => expect(picker()).toContain("Claude Opus 4.6"));
  expect(picker()).not.toContain("GPT");
  await userEvent.keyboard("{Enter}");
  expect(cloud.launches).toHaveLength(0);
});

it("uses a held workspace as it is, whatever model is sent with: the Send gets it its LibraOS key", async () => {
  using _environment = installFakeEnvironment([], { extraProjects: [{ id: HOME, title: "home" }] });
  using cloud = cloudWorkspace(Promise.resolve());
  const draftId = newDraft("run-on-held-without-gateway");
  await using _app = await mount(draftId);
  for (const selection of [
    { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
    { instanceId: ProviderInstanceId.make("libraosClaude"), model: "fable" },
  ]) {
    await pickCloud(draftId);
    await type("First message");
    await act(() =>
      startRunOn({
        draftId,
        engine: ENVIRONMENT_ID,
        source: readProject(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))!,
        send: { selection, sentTo: { choice: null, models: [selection] } },
      }),
    );
  }
  // No Connect again, which would pair the machine again.
  expect(cloud.machineActions).toEqual(["status", "status"]);
});

// A thread on a Cloud workspace the gateway saved while idle: the machine inside stopped.
const SAVED_THREAD = threadWithHistory("thread-on-cloud", 1);

/**
 * Engine's list with workspace `cloud` as the gateway has it, connected here as `machine` (null:
 * not connected here, as for any machine that isn't a workspace). Each wake waits for `woken`.
 */
function savedCloudWorkspace(machine: EnvironmentId | null) {
  const control = {
    state: "saved" as AgentdWorkspace["state"],
    wakes: [] as AgentdWorkspaceActionInput[],
    /** The wake registers the workspace again, so its machine answers once this app has paired. */
    registeredAgain: false,
    woken: Promise.withResolvers<{ readonly refused: string } | null>(),
  };
  const workspace = (): AgentdWorkspace => ({
    name: "cloud",
    state: control.state,
    localKey: true,
    pricePerHour: 0.15,
    limitPerDay: 2,
    limitPerMonth: 20,
    currency: "USD",
    repo: null,
    problem: null,
    limitReached: null,
    spentToday: 0,
    spentMonth: 0,
    ...(machine === null ? {} : { environmentId: machine }),
  });
  const stack = new DisposableStack();
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaces, () =>
      Effect.sync(() => ({ state: "listed", workspaces: [workspace()] })),
    ),
  );
  stack.use(opensOnLibraosCloud());
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceAction, (input: AgentdWorkspaceActionInput) => {
      control.wakes.push(input);
      return Effect.promise(() => control.woken.promise).pipe(
        Effect.map((answer) => {
          if (answer !== null)
            return { kind: "error", error: { code: "limit_reached", message: answer.refused } };
          // As the server does after a wake: the machine inside starts again.
          control.state = "running";
          if (control.registeredAgain)
            return { kind: "workspace", workspace: workspace(), registeredAgain: true };
          if (machine !== null) machines.offline.delete(machine);
          return { kind: "workspace", workspace: workspace() };
        }),
      );
    }),
  );
  stack.defer(() => useCloudWakeStore.setState({ wakes: {}, queued: {} }));
  return { control, [Symbol.dispose]: () => stack.dispose() };
}

/**
 * The machines' answers to what this connection may do, all from the one fake origin: as served,
 * none yet (`hold`, as from a workspace not reached since the app started), or without operate.
 */
function hostSessions() {
  const fakeFetch = globalThis.fetch;
  let answer: "served" | "held" | "without-operate" = "served";
  let held = Promise.withResolvers<void>();
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.pathname !== "/api/auth/session" || answer === "served") return fakeFetch(input, init);
    if (answer === "held") {
      await held.promise;
      return fakeFetch(input, init);
    }
    const session = (await (await fakeFetch(input, init)).json()) as { scopes: string[] };
    return Response.json({
      ...session,
      scopes: session.scopes.filter((scope) => scope !== AuthOrchestrationOperateScope),
    });
  };
  const serve = () => {
    answer = "served";
    held.resolve();
    held = Promise.withResolvers<void>();
  };
  return {
    hold: () => void (answer = "held"),
    withoutOperate: () => void (answer = "without-operate"),
    serve,
    [Symbol.dispose]: () => {
      serve();
      globalThis.fetch = fakeFetch;
    },
  };
}

/**
 * The thread on its machine, which then goes offline as the gateway saves the workspace.
 * `beforeMachine` runs once this app's own machine has said what this connection may do, and
 * `whileConnected` before the workspace's goes offline; a `machine` no earlier test used has no
 * answer kept from one, as after the app starts.
 */
async function mountSavedThread({
  label = "Cloud",
  machine = CLOUD,
  connectionId,
  beforeMachine = () => {},
  whileConnected = async () => {},
  goesOffline = true,
}: {
  readonly label?: string;
  readonly machine?: EnvironmentId;
  readonly connectionId?: string | undefined;
  readonly beforeMachine?: () => void;
  readonly whileConnected?: () => Promise<void>;
  readonly goesOffline?: boolean;
} = {}) {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  await using stack = new AsyncDisposableStack();
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${machine}/${SAVED_THREAD.id}`] }),
  );
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await vi.waitFor(() =>
    expect(readEnvironmentScope(ENVIRONMENT_ID, AuthOrchestrationOperateScope)).toBe(true),
  );
  beforeMachine();
  stack.use(await addMachine(machine, label, connectionId));
  await expect.element(page.getByText("Answer 0 for thread-on-cloud.")).toBeVisible();
  await whileConnected();
  if (!goesOffline) return Object.assign(stack.move(), { router });
  machines.offline.add(machine);
  machines.drop.get(machine)?.();
  await vi.waitFor(() => expect(readEnvironment(machine)?.connection.phase).not.toBe("connected"));
  // The list as this test's gateway has it, not as an earlier test's left it.
  await act(() =>
    appAtomRegistry.refresh(
      agentdEnvironment.workspaces({ environmentId: ENVIRONMENT_ID, input: {} }),
    ),
  );
  return Object.assign(stack.move(), { router });
}

const sentTexts = () => JSON.stringify(dispatchedCommands());

it("shows a saved workspace's thread as saved, and Wake brings its machine back", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(CLOUD);
  await using _app = await mountSavedThread();

  await expect.element(page.getByText("Saved while idle")).toBeVisible();
  await expect
    .element(page.getByText("Your files are kept. Send a message or Wake to continue."))
    .toBeVisible();
  expect(page.getByText("Cloud is reconnecting").elements()).toHaveLength(0);

  await page.getByRole("button", { name: "Wake", exact: true }).click();
  await expect.element(page.getByText("Waking…")).toBeVisible();
  expect(cloud.control.wakes).toEqual([{ name: "cloud", action: "wake" }]);

  cloud.control.woken.resolve(null);
  await vi.waitFor(() => expect(useCloudWakeStore.getState().wakes).toEqual({}));
  expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
  expect(page.getByText("Waking…").elements()).toHaveLength(0);
  expect(page.getByText("Saved while idle").elements()).toHaveLength(0);
});

it("a Wake that registered the workspace again connects this app to it (core#2268)", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(CLOUD);
  cloud.control.registeredAgain = true;
  const asked: unknown[] = [];
  using _machine = answerRpc(WS_METHODS.agentdWorkspaceMachine, (input: { action: string }) =>
    Effect.sync(() => {
      if (input.action !== "connect")
        return { kind: "status", name: "cloud", environmentId: CLOUD, relayHostId: "0".repeat(32) };
      asked.push(input);
      machines.offline.delete(CLOUD);
      return { kind: "error", error: { code: "failed", message: "stand-in for its pairing link" } };
    }),
  );
  await using _app = await mountSavedThread();
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  cloud.control.woken.resolve(null);
  await vi.waitFor(() => expect(asked).toEqual([{ name: "cloud", action: "connect" }]));
  await vi.waitFor(() => expect(useCloudWakeStore.getState().wakes).toEqual({}));
  expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
});

it("unsent text in a Cloud chat stays when registering the workspace again fails, when the retry moves it, and when it gets a new identity (core#2268)", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using _cloud = savedCloudWorkspace(CLOUD);
  const [oldHost, failedHost, newHost, otherHost] = ["a", "b", "c", "d"].map((digit) =>
    digit.repeat(32),
  );
  const old = workspaceRoute(CLOUD, oldHost)!;
  // What the server answers after the failed try: the host it revoked, not the one saved here.
  const failed = [{ environmentId: CLOUD, relayHostId: failedHost }];
  const dropped = Promise.withResolvers<unknown>();
  using _machine = answerRpc(
    WS_METHODS.agentdWorkspaceMachine,
    (input: { action: string; removed?: unknown }) =>
      Effect.sync(() => {
        if (input.action !== "routes")
          return { kind: "status", name: "cloud", environmentId: null };
        if (input.removed !== undefined) dropped.resolve(input.removed);
        return { kind: "routes", routes: input.removed ? [] : failed, pending: false };
      }),
  );
  await using _app = await mountSavedThread({ connectionId: old.routeId });
  const thread = scopeThreadRef(CLOUD, SAVED_THREAD.id);
  await act(() => useComposerDraftStore.getState().setPrompt(thread, "Unsent notes"));
  const state = () => ({
    draft: useComposerDraftStore.getState().getComposerDraft(thread)?.prompt,
    routes: connectionRoutes(readEnvironment(CLOUD)!.entry).map(({ target }) =>
      connectionRouteId(target),
    ),
  });

  using _bridge = stubGlobal("desktopBridge", { getClientPlatform: () => "linux" });
  await using _cleanup = await render(
    <AppAtomRegistryProvider>
      <AgentdWorkspaceRoutesCleanup />
    </AppAtomRegistryProvider>,
  );
  expect(await dropped.promise).toEqual(failed);
  expect(state()).toEqual({ draft: "Unsent notes", routes: [old.routeId] });

  const reconnect = (
    previous: typeof old,
    { environmentId, routeId }: typeof old,
    host: string,
    replacedHostIds?: string[],
  ) =>
    connectWorkspaceMachine({
      name: "cloud",
      previous,
      onSignIn: () => {},
      commands: {
        ...workspaceConnectCommands(ENVIRONMENT_ID, "cloud"),
        machine: async () => ({
          kind: "connected",
          name: "cloud",
          environmentId,
          pairingUrl: `https://${host}.relay.invalid/pair#token=PAIRCODE123&relay=https%3A%2F%2Fconsole.example&host=${host}&hk=KEY&dt=lrd_x`,
          ...(replacedHostIds === undefined ? {} : { replacedHostIds }),
        }),
        pair: () => saveRoute(environmentId, "Cloud", routeId, `https://${host}.relay.invalid`),
      },
    });
  const next = workspaceRoute(CLOUD, newHost)!;
  expect(await reconnect(old, next, newHost!, [oldHost!])).toEqual({
    kind: "connected",
    environmentId: CLOUD,
  });
  expect(state()).toEqual({ draft: "Unsent notes", routes: [next.routeId] });

  // Another account's computer took its id: the server names no host to give up.
  const renewed = EnvironmentId.make("environment-cloud-renewed");
  await using _renewed = {
    [Symbol.asyncDispose]: async () => {
      markCloudMachine(CLOUD, "cloud");
      await runAtomCommand(appAtomRegistry, environmentCatalog.remove, renewed, {
        reportFailure: false,
      });
    },
  };
  expect(await reconnect(next, workspaceRoute(renewed, otherHost)!, otherHost!)).toEqual({
    kind: "connected",
    environmentId: renewed,
  });
  expect(readEnvironment(renewed)).not.toBeNull();
  expect(state()).toEqual({ draft: "Unsent notes", routes: [next.routeId] });
});

it("Retry now wakes a Cloud workspace the gateway saved since the list was read", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(CLOUD);
  cloud.control.state = "running";
  await using _app = await mountSavedThread();

  await expect.element(page.getByText("Cloud is reconnecting")).toBeVisible();
  cloud.control.state = "saved";
  await page.getByRole("button", { name: "Retry now", exact: true }).click();
  await vi.waitFor(() => expect(cloud.control.wakes).toEqual([{ name: "cloud", action: "wake" }]));
  await expect.element(page.getByText("Waking…")).toBeVisible();

  cloud.control.woken.resolve(null);
  await vi.waitFor(() => expect(useCloudWakeStore.getState().wakes).toEqual({}));
  expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
});

it("Send wakes a saved workspace, shows the message queued, and sends it once it is back", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(CLOUD);
  await using _app = await mountSavedThread();
  await expect.element(page.getByText("Saved while idle")).toBeVisible();

  await type("Pick up where we left off");
  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await expect
    .element(page.getByText("Your message is queued and sends once your workspace is back."))
    .toBeVisible();
  expect(cloud.control.wakes).toEqual([{ name: "cloud", action: "wake" }]);
  expect(sentTexts()).not.toContain("Pick up where we left off");

  cloud.control.woken.resolve(null);
  await vi.waitFor(() => expect(sentTexts()).toContain("Pick up where we left off"));
  await vi.waitFor(() => expect(composerText()).toBe(""));
  expect(page.getByText("Waking…").elements()).toHaveLength(0);
});

const FIRST = { email: "first@example.com", workspace: "Acme", accountId: "acc_acme" };
const SECOND = { ...FIRST, email: "second@example.com" };

/** The account menu's Sign out, and Sign in again once it is approved in the browser. */
function AccountMenu() {
  const { disconnect, signInWait } = useLibraosGatewayCommands(ENVIRONMENT_ID);
  const target = { environmentId: ENVIRONMENT_ID, input: {} };
  return (
    <>
      <button onClick={() => void disconnect(target)}>Sign out here</button>
      <button onClick={() => void signInWait(target)}>Sign in again here</button>
    </>
  );
}

/**
 * A chat on the first person's connected workspace, and LibraOS Engine's list of it by the key it
 * holds (core#2181). The workspace itself runs all along. `start` says who is signed in as the app
 * opens, and what else holds then.
 */
async function firstPersonsChat({
  machine = CLOUD,
  ...start
}: {
  readonly machine?: EnvironmentId;
  readonly signedIn: typeof FIRST;
  readonly outage?: boolean;
  /** The machine was connected by a version that kept no account with it. */
  readonly older?: boolean;
  /** The chat's last answer was interrupted, so it offers Resume. */
  readonly interrupted?: boolean;
  readonly listed?: Promise<void>;
  /** The address the machine is saved with here. */
  readonly connectionId?: string;
}) {
  await using stack = new AsyncDisposableStack();
  const runs = start.interrupted
    ? SAVED_THREAD.runs.map((run) => ({ ...run, status: "interrupted" as const }))
    : SAVED_THREAD.runs;
  stack.use(installFakeEnvironment([{ ...SAVED_THREAD, runs }], { acceptCommands: true }));
  const now = {
    signedIn: start.signedIn as typeof FIRST | null,
    /** The gateway doesn't answer LibraOS Engine. */
    outage: start.outage === true,
    /** LibraOS Engine can't make its list at all. */
    listFails: false,
    lists: 0,
    /** The team that Switch team goes to. */
    team: { ...FIRST, workspace: "Other", accountId: "acc_other" },
    /** Its key was set by hand, and stays through any sign-in. */
    keyByHand: false,
    /** The workspace while LibraOS Engine reaches it. */
    state: "running" as AgentdWorkspace["state"],
    /** LibraOS Engine lists nothing before this is done, and LibraOS names no account. */
    listed: start.listed ?? Promise.resolve(),
    read: Promise.resolve(),
  };
  const status = () => ({
    connected: now.signedIn !== null,
    models: [],
    agentd: null,
    account: now.signedIn,
    signIn: null,
    notice: null,
  });
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.map(
        Effect.promise(() => now.read),
        status,
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaces, () =>
      Effect.map(
        Effect.promise(() => now.listed),
        () => {
          now.lists += 1;
          if (now.listFails)
            return { state: "failed", error: { code: "failed", message: "Timed out" } };
          const theirs = now.signedIn === FIRST;
          const reached = !now.outage && (theirs || now.keyByHand);
          const workspace = {
            name: "cloud",
            state: reached ? now.state : "unreachable",
            localKey: true,
            pricePerHour: null,
            limitPerDay: null,
            limitPerMonth: null,
            currency: "USD",
            repo: null,
            problem: now.outage ? "The computing gateway did not answer" : null,
            limitReached: null,
            spentToday: null,
            spentMonth: null,
            environmentId: machine,
            ...(start.older
              ? {}
              : {
                  connectedWith: {
                    email: FIRST.email,
                    accountId: FIRST.accountId,
                    signedIn: theirs,
                    workspace: theirs ? FIRST.workspace : null,
                  },
                }),
            ...(reached || now.outage
              ? {}
              : { unmanaged: now.signedIn === null ? "no_key" : "missing" }),
          } satisfies AgentdWorkspace;
          return { state: "listed", workspaces: [workspace] };
        },
      ),
    ),
  );
  stack.use(opensOnLibraosCloud());
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayDisconnect, () =>
      Effect.sync(() => {
        now.signedIn = null;
        return status();
      }),
    ),
  );
  stack.use(answerRpc(WS_METHODS.libraosGatewaySignInWait, () => Effect.sync(status)));
  stack.use(
    answerRpc(WS_METHODS.libraosGatewaySwitchTeam, () =>
      Effect.sync(() => {
        now.signedIn = now.team;
        return {
          account: {
            accountId: now.team.accountId,
            name: now.team.workspace,
            role: "member",
            group: "member",
            billingOnly: false,
            canUseModels: true,
            plan: "Team",
            status: "ok",
            current: true,
          },
        };
      }),
    ),
  );
  const signIn = (account: typeof FIRST | null) =>
    act(() => {
      now.signedIn = account;
      appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
    });
  // The tests after this one share the page, and with it who was last read as signed in.
  stack.defer(async () => {
    now.read = Promise.resolve();
    await signIn(null);
    await vi.waitFor(() => expect(readSignedInKey()).not.toContain(FIRST.email));
  });
  const remembered = () => localStorage.getItem("libraos:cloud-machine-accounts:v1") ?? "";
  markCloudMachine(machine, "cloud");
  stack.defer(() => {
    forgetCloudMachine("cloud");
    localStorage.removeItem("libraos:cloud-machine-accounts:v1");
    window.dispatchEvent(new StorageEvent("storage", { key: "libraos:cloud-machine-accounts:v1" }));
    useCloudWakeStore.setState({ wakes: {}, queued: {} });
  });
  const { router } = stack.use(
    await mountSavedThread({
      machine,
      connectionId: start.connectionId,
      whileConnected: async () => {
        await signIn(now.signedIn);
        await act(() =>
          appAtomRegistry.refresh(
            agentdEnvironment.workspaces({ environmentId: ENVIRONMENT_ID, input: {} }),
          ),
        );
      },
      goesOffline: false,
    }),
  );
  // The app was drawn before it was the desktop app, whose root has this one.
  stack.use(
    await render(
      <AppAtomRegistryProvider>
        <CloudAccountKeeper engine={ENVIRONMENT_ID} />
        <CloudReconnectKeeper engine={ENVIRONMENT_ID} />
        <AccountMenu />
      </AppAtomRegistryProvider>,
      { router: false },
    ),
  );
  const opened = stack.move();
  // Drawn after the app, so out of the pointer's reach.
  const press = (name: string) =>
    act(() => (page.getByRole("button", { name }).element() as HTMLElement).click());
  return {
    now,
    signIn,
    signOut: () => press("Sign out here"),
    /** A new sign-in approved, by default as the same person. */
    signInAgain: async (account = now.signedIn) => {
      now.signedIn = account;
      await press("Sign in again here");
    },
    switchTeam: () =>
      runAtomCommand(appAtomRegistry, libraosTeamCommands.switchTeam, {
        environmentId: ENVIRONMENT_ID,
        input: { accountId: now.team.accountId },
      }),
    remembered,
    router,
    phase: () => readEnvironment(machine)?.connection.phase,
    send: page.getByRole("button", { name: "Submit message", exact: true }),
    whose: page.getByText("This chat is in another account’s cloud workspace"),
    queued: () => Object.values(useCloudWakeStore.getState().queued),
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}
it("a message in the first person's chat isn't sent once another one signed in, and goes out when they are back (core#2181)", async () => {
  await using chat = await firstPersonsChat({ signedIn: FIRST });
  const { now, signIn, phase, send } = chat;
  await vi.waitFor(() => expect(chat.remembered()).toContain(FIRST.email));
  await type("Only in my own workspace");

  // Sent before LibraOS Engine has said whose the workspace is.
  const listing = Promise.withResolvers<void>();
  now.listed = listing.promise;
  await signIn(SECOND);
  await send.click();
  expect(phase()).toBe("connected");
  listing.resolve();
  await expect.element(chat.whose).toBeVisible();
  await vi.waitFor(() => expect(phase()).toBe("available"));
  expect(composerText()).toContain("Only in my own workspace");
  expect(sentTexts()).not.toContain("Only in my own workspace");
  expect(page.getByText("Answer 0 for thread-on-cloud.").elements()).toHaveLength(1);
  expect(page.getByText(/is offline/).elements()).toHaveLength(0);

  await signIn(FIRST);
  await vi.waitFor(() => expect(phase()).toBe("connected"));
  await send.click();
  await vi.waitFor(() => expect(sentTexts()).toContain("Only in my own workspace"));
});

it.for(["switching teams", "signing out"] as const)(
  "a message right after %s isn't sent to the workspace of the account before, though who is signed in isn't read again yet (core#2181)",
  async (change) => {
    await using chat = await firstPersonsChat({ signedIn: FIRST });
    const { now } = chat;
    await vi.waitFor(() => expect(chat.remembered()).toContain(FIRST.email));
    await type("Not for the first one");
    const read = Promise.withResolvers<void>();
    const listing = Promise.withResolvers<void>();
    using _answered = { [Symbol.dispose]: () => [read, listing].forEach((each) => each.resolve()) };
    Object.assign(now, { read: read.promise, listed: listing.promise });
    // Sent before it, and only waiting for the composer by now.
    const waiting = watchQueuedSend(
      scopeThreadRef(CLOUD, SAVED_THREAD.id),
      Atom.make(null),
      () => [],
      () => {},
    );
    await (change === "signing out" ? chat.signOut() : chat.switchTeam());
    await vi.waitFor(() => expect(now.signedIn).not.toBe(FIRST));
    await vi.waitFor(() => expect(readSignedInKey()).not.toBe(libraosAccountKey(FIRST)));
    expect(waiting()).toBe("edited");
    await chat.send.click();
    await vi.waitFor(() => expect(chat.queued()).toHaveLength(1));
    expect(chat.phase()).toBe("connected");
    listing.resolve();
    await expect.element(chat.whose).toBeVisible();
    await vi.waitFor(() => expect(chat.queued()).toHaveLength(0));
    expect(sentTexts()).not.toContain("Not for the first one");
    expect(composerText()).toContain("Not for the first one");
  },
);

it("in an outage, a message in a chat of an account this app never saw waits until LibraOS Engine can say whose the workspace is (core#2181)", async () => {
  const listing = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => listing.resolve() };
  // As after an update from a version that kept no account: no earlier test used this machine.
  await using chat = await firstPersonsChat({
    machine: EnvironmentId.make("environment-cloud-before-update"),
    signedIn: SECOND,
    outage: true,
    listed: listing.promise,
  });
  const { now, send } = chat;
  expect(chat.remembered()).toBe("");
  await type("From the second");
  // LibraOS Engine still waits for the gateway.
  await send.click();
  await vi.waitFor(() => expect(chat.queued()).toHaveLength(1));
  expect(sentTexts()).not.toContain("From the second");
  listing.resolve();
  await expect.element(chat.whose).toBeVisible();
  await expect.element(page.getByText("Sign in as first@example.com to go on.")).toBeVisible();
  // It can't tell, so the machine stays as it is, and another Send asks again.
  expect(chat.phase()).toBe("connected");
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(chat.queued()).toHaveLength(0));
  expect(sentTexts()).not.toContain("From the second");
  expect(composerText()).toContain("From the second");

  // The gateway's key was set by hand, so it is theirs to use after all.
  Object.assign(now, { outage: false, keyByHand: true });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toContain("From the second"));
  expect(chat.remembered()).toBe("");
});

const NEW_ADDRESS = "https://cloud-again.test";

/**
 * The first person's chat with unsent text, on a workspace that LibraOS has at `NEW_ADDRESS` once
 * it is registered again (core#2268). `endSignIn` drops the address saved here, as LibraOS does
 * when the sign-in that registered it ends: from then on the machine answers only at the new one,
 * which this app has once it has really paired there.
 */
async function chatWithDroppedAddress(name: string, account = FIRST) {
  await using stack = new AsyncDisposableStack();
  const machine = EnvironmentId.make(`environment-cloud-${name}`);
  const oldHost = "a".repeat(32);
  const old = workspaceRoute(machine, oldHost)!;
  const dropped = new Set<string>();
  let refused = 0;
  machines.answers = (entry) => {
    if (entry.target.environmentId !== machine) return true;
    const routes = connectionRoutes(entry);
    const answers = routes.some(({ target }) => !dropped.has(connectionRouteId(target)));
    if (!answers) refused += 1;
    return answers;
  };
  stack.defer(() => void (machines.answers = () => true));
  const server = {
    asked: [] as string[],
    /** What stands in the way of a Connect; `signIn`: the browser has to approve it. */
    refuses: null as "signIn" | string | null,
    /** A Connect answers once this is done, or once it is approved in the browser. */
    connects: Promise.resolve(),
    approved: Promise.resolve(),
  };
  const connected = () => ({
    kind: "connected",
    name: "cloud",
    environmentId: machine,
    pairingUrl: `${NEW_ADDRESS}/pair#token=PAIRCODE123`,
    replacedHostIds: [oldHost],
  });
  const status = { kind: "status", name: "cloud", environmentId: machine, relayHostId: oldHost };
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, ({ action }: { readonly action: string }) => {
      if (action === "status") return Effect.succeed(status);
      server.asked.push(action);
      return Effect.map(
        Effect.promise(() => (action === "await" ? server.approved : server.connects)),
        () => {
          if (server.refuses === null || action === "await") return connected();
          return server.refuses === "signIn"
            ? {
                kind: "signIn",
                name: "cloud",
                userCode: "ABCD-1234",
                verificationUriComplete: "https://console.example/device",
                expiresAt: 4_102_444_800_000,
              }
            : { kind: "error", error: { code: "failed", message: server.refuses } };
        },
      );
    }),
  );
  const fakeFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.href);
    if (url.origin !== NEW_ADDRESS) return fakeFetch(input, init);
    if (url.pathname === "/oauth/token")
      return Response.json({
        access_token: "fake-test-only",
        issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "orchestration:read",
      });
    const answer = await fakeFetch(`${window.location.origin}${url.pathname}`);
    if (url.pathname !== "/.well-known/t3/environment") return answer;
    return Response.json({ ...((await answer.json()) as object), environmentId: machine });
  };
  stack.defer(() => void (globalThis.fetch = fakeFetch));
  const pages: string[] = [];
  stack.use(stubGlobal("open", (url: string) => (pages.push(url), null)));
  const chat = stack.use(
    await firstPersonsChat({ machine, signedIn: account, connectionId: old.routeId }),
  );
  await type("Unsent notes");
  const drops = async () => {
    machines.drop.get(machine)?.();
    await vi.waitFor(() => expect(chat.phase()).toBe("reconnecting"));
  };
  const opened = stack.move();
  return {
    ...chat,
    server,
    pages,
    machine,
    drops,
    /** Its next tries failed too, after which one that is to be connected again would be. */
    keepsFailing: async () => {
      for (let tries = 0; tries < 3; tries += 1) {
        const before = refused;
        await runAtomCommand(appAtomRegistry, environmentCatalog.retryNow, machine, {
          reportFailure: false,
        });
        await vi.waitFor(() => expect(refused).toBeGreaterThan(before));
      }
    },
    endSignIn: async () => {
      dropped.add(old.routeId);
      await drops();
      await expect.element(page.getByText("Cloud is reconnecting")).toBeVisible();
      await expect.element(button("Environment disconnected")).toBeDisabled();
    },
    unsent: () =>
      useComposerDraftStore.getState().getComposerDraft(scopeThreadRef(machine, SAVED_THREAD.id))
        ?.prompt,
    routes: () =>
      connectionRoutes(readEnvironment(machine)!.entry).map(({ target }) =>
        connectionRouteId(target),
      ),
    /** Back at the new address alone, and the text that waited in the open chat goes out. */
    sendsAgain: async () => {
      await vi.waitFor(() => expect(chat.phase()).toBe("connected"), { timeout: 10_000 });
      expect(composerText()).toBe("Unsent notes");
      await chat.send.click();
      await vi.waitFor(() => expect(sentTexts()).toContain("Unsent notes"));
    },
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it("signing in again connects the person's running workspace again by itself, once: the open chat keeps its unsent text and can send (core#2268)", async () => {
  await using chat = await chatWithDroppedAddress("signed-in-again");
  const { server } = chat;
  await chat.endSignIn();
  expect(server.asked).toEqual([]);

  const connects = Promise.withResolvers<void>();
  server.connects = connects.promise;
  await chat.signInAgain();
  await expect.element(page.getByText("Reconnecting…", { exact: true })).toBeVisible();
  await vi.waitFor(() => expect(server.asked).toEqual(["connect"]), { timeout: 10_000 });
  // Not before this app has paired with the new address.
  expect(chat.phase()).toBe("reconnecting");
  // A Send's own Connect meanwhile joins it.
  const joined = connectWorkspaceMachine({
    name: "cloud",
    commands: workspaceConnectCommands(ENVIRONMENT_ID, "cloud"),
    previous: null,
    onSignIn: () => {},
  });
  connects.resolve();
  expect(await joined).toEqual({ kind: "connected", environmentId: chat.machine });
  await chat.sendsAgain();
  expect(chat.routes()).toEqual([`bearer:${chat.machine}:${NEW_ADDRESS}`]);
  expect(page.getByText("Reconnecting…", { exact: true }).elements()).toHaveLength(0);

  // That sign-in is done with: a dropped connection comes back by the plain retry alone.
  await chat.drops();
  await vi.waitFor(() => expect(chat.phase()).toBe("connected"));
  expect(server.asked).toEqual(["connect"]);
});

it("Retry now connects a running workspace that doesn't answer any more, and says why when it can't; a dropped connection only retries (core#2268)", async () => {
  await using chat = await chatWithDroppedAddress("retry-now");
  const { server } = chat;
  const retry = page.getByRole("button", { name: "Retry now", exact: true });

  // Only the connection dropped, and it is back as the retry asks for it.
  machines.offline.add(chat.machine);
  await chat.drops();
  await expect.element(retry).toBeVisible();
  const before = chat.now.lists;
  machines.offline.delete(chat.machine);
  await retry.click();
  await vi.waitFor(() => expect(chat.phase()).toBe("connected"));
  await vi.waitFor(() => expect(chat.now.lists).toBeGreaterThan(before));
  await vi.waitFor(() => expect(useCloudWakeStore.getState().wakes).toEqual({}));
  expect(server.asked).toEqual([]);

  await chat.endSignIn();
  server.refuses = "Your LibraOS plan’s computers are all in use.";
  await retry.click();
  await expect.element(page.getByText("Could not reconnect environment")).toBeVisible();
  await expect.element(page.getByText(server.refuses)).toBeVisible();
  expect(composerText()).toBe("Unsent notes");

  server.refuses = null;
  await page.getByRole("button", { name: "Reconnect", exact: true }).click();
  await chat.sendsAgain();
  expect(server.asked).toEqual(["connect", "connect"]);
});

it("a sign-in opens no browser page for the workspace: Retry now does, and shows the code to compare (core#2268)", async () => {
  await using chat = await chatWithDroppedAddress("needs-browser");
  const { server, pages } = chat;
  await chat.endSignIn();
  server.refuses = "signIn";
  await chat.signInAgain();
  await vi.waitFor(() => expect(server.asked).toEqual(["connect"]), { timeout: 10_000 });
  await expect.element(page.getByText("Cloud is reconnecting")).toBeVisible();
  expect(pages).toEqual([]);

  const approved = Promise.withResolvers<void>();
  server.approved = approved.promise;
  await page.getByRole("button", { name: "Retry now", exact: true }).click();
  await expect.element(page.getByText("ABCD-1234")).toBeVisible();
  expect(server.asked).toEqual(["connect", "connect", "await"]);
  expect(pages).toEqual(["https://console.example/device"]);
  approved.resolve();
  await chat.sendsAgain();
});

it.each([
  { whose: "a saved workspace", name: "saved", now: { state: "saved" }, account: FIRST },
  // Its key was set by hand, so LibraOS Engine lists it as one it can manage.
  { whose: "another account's", name: "others", now: { keyByHand: true }, account: SECOND },
] as const)(
  "signing in again neither wakes nor connects $whose (core#2268)",
  async ({ name, now, account }) => {
    await using chat = await chatWithDroppedAddress(`stays-${name}`);
    const woken: unknown[] = [];
    using _wake = answerRpc(WS_METHODS.agentdWorkspaceAction, (input: unknown) => {
      woken.push(input);
      return Effect.never;
    });
    await chat.endSignIn();
    Object.assign(chat.now, now);
    const before = chat.now.lists;
    await chat.signInAgain(account);
    await vi.waitFor(() => expect(chat.now.lists).toBeGreaterThan(before));
    await chat.keepsFailing();
    expect([chat.server.asked, woken]).toEqual([[], []]);
    expect(useCloudWakeStore.getState().wakes).toEqual({});
    expect(chat.unsent()).toBe("Unsent notes");
  },
);

it("a machine switched off in Environments while a sign-in connects it again stays off (core#2268)", async () => {
  await using chat = await chatWithDroppedAddress("switched-off");
  const { server } = chat;
  await chat.endSignIn();
  const connects = Promise.withResolvers<void>();
  server.connects = connects.promise;
  await chat.signInAgain();
  await vi.waitFor(() => expect(server.asked).toEqual(["connect"]), { timeout: 10_000 });
  await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.setEnabled,
    { environmentId: chat.machine, enabled: false },
    { reportFailure: false },
  );
  connects.resolve();
  await vi.waitFor(() => expect(useCloudWakeStore.getState().wakes).toEqual({}));
  expect(readEnvironment(chat.machine)?.entry.enabled).toBe(false);
  expect(chat.unsent()).toBe("Unsent notes");
});

const COULD_NOT_CHECK = /couldn’t check which cloud workspaces are yours/;
/** Send, asked and refused: the message is still in the box. */
async function staysInTheBox(chat: { readonly queued: () => unknown[] }, text: string) {
  await vi.waitFor(() => expect(chat.queued()).toHaveLength(0));
  expect(sentTexts()).not.toContain(text);
  expect(composerText()).toContain(text);
}

it("a message held while LibraOS Engine makes its first list stays held when that fails, until a list says whose the workspace is (core#2181)", async () => {
  const listing = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => listing.resolve() };
  await using chat = await firstPersonsChat({
    machine: EnvironmentId.make("environment-cloud-list-fails"),
    signedIn: SECOND,
    listed: listing.promise,
  });
  const { now, send } = chat;
  expect(chat.remembered()).toBe("");
  now.listFails = true;
  await type("Only once it is known");
  await send.click();
  await vi.waitFor(() => expect(chat.queued()).toHaveLength(1));
  listing.resolve();
  await staysInTheBox(chat, "Only once it is known");
  await expect.element(page.getByText(COULD_NOT_CHECK)).toBeVisible();
  // Nothing is being read any more, and the next Send asks again.
  const before = now.lists;
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(now.lists).toBeGreaterThan(before));
  await staysInTheBox(chat, "Only once it is known");

  // The gateway's key was set by hand, so it is theirs to use after all.
  Object.assign(now, { listFails: false, keyByHand: true });
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toContain("Only once it is known"));
  expect(page.getByText(COULD_NOT_CHECK).elements()).toHaveLength(0);
});

it("a message right after a switch to another team of the same name isn't sent to the first one's workspace, also while LibraOS Engine can't list (core#2181)", async () => {
  await using chat = await firstPersonsChat({
    machine: EnvironmentId.make("environment-cloud-same-name"),
    signedIn: FIRST,
  });
  const { now, send } = chat;
  await vi.waitFor(() => expect(chat.remembered()).toContain(FIRST.email));
  const listing = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => listing.resolve() };
  Object.assign(now, {
    team: { ...FIRST, accountId: "acc_other_acme" },
    listed: listing.promise,
    listFails: true,
  });
  expect((await chat.switchTeam())._tag).toBe("Success");
  await type("For the other Acme");
  await send.click();
  await vi.waitFor(() => expect(chat.queued()).toHaveLength(1));
  listing.resolve();
  await staysInTheBox(chat, "For the other Acme");
  await expect.element(chat.whose).toBeVisible();
  // Who is signed in is read again by now, and that says the same name.
  await vi.waitFor(() =>
    expect(appAtomRegistry.get(libraosGatewayQueries.answeredAccount(ENVIRONMENT_ID))).toBeNull(),
  );
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await staysInTheBox(chat, "For the other Acme");

  now.listFails = false;
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(chat.phase()).toBe("available"));
  await staysInTheBox(chat, "For the other Acme");
});

it.for(["switching teams", "signing out"] as const)(
  "after %s nothing is sent to a workspace connected before the app kept accounts, neither before LibraOS Engine lists again nor after (core#2181)",
  async (change) => {
    await using chat = await firstPersonsChat({
      machine: EnvironmentId.make(`environment-cloud-older-${change.length}`),
      signedIn: FIRST,
      older: true,
    });
    const { now, send } = chat;
    // While the first one is signed in, it is used as before.
    await type("From the first");
    await send.click();
    await vi.waitFor(() => expect(sentTexts()).toContain("From the first"));
    await vi.waitFor(() => expect(composerText()).toBe(""));
    expect(chat.remembered()).toBe("");
    const listing = Promise.withResolvers<void>();
    using _answered = { [Symbol.dispose]: () => listing.resolve() };
    now.listed = listing.promise;
    await (change === "signing out" ? chat.signOut() : chat.switchTeam());
    await vi.waitFor(() => expect(now.signedIn).not.toBe(FIRST));
    await type("Not for the first one");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(chat.queued()).toHaveLength(1));
    listing.resolve();
    await staysInTheBox(chat, "Not for the first one");
    await vi.waitFor(() => expect(chat.phase()).toBe("available"));
    if (change === "signing out") await expect.element(chat.whose).toBeVisible();
    await userEvent.click(page.getByTestId("composer-editor"));
    await userEvent.keyboard("{Enter}");
    await staysInTheBox(chat, "Not for the first one");
  },
);

it("Send on a Browser annotation keeps it and the text in the message box while the workspace may be another account's (core#2181)", async () => {
  const machine = EnvironmentId.make("environment-cloud-annotation");
  await using chat = await firstPersonsChat({ machine, signedIn: FIRST });
  const { now } = chat;
  await vi.waitFor(() => expect(chat.remembered()).toContain(FIRST.email));
  now.outage = true;
  await chat.signIn(SECOND);
  await vi.waitFor(() => expect(readSignedInKey()).toBe(libraosAccountKey(SECOND)));
  const thread = scopeThreadRef(machine, SAVED_THREAD.id);
  await act(() => useRightPanelStore.getState().openBrowser(thread, "tab"));
  await type("Only for the second");
  await page.getByRole("button", { name: "Send annotation" }).click();
  await expect.element(chat.whose).toBeVisible();
  await staysInTheBox(chat, "Only for the second");
  const annotations = () =>
    useComposerDraftStore.getState().getComposerDraft(thread)?.previewAnnotations ?? [];
  expect(annotations()).toHaveLength(1);
  expect(chat.phase()).toBe("connected");

  // The gateway's key was set by hand, so it is theirs to use after all.
  Object.assign(now, { outage: false, keyByHand: true });
  await chat.send.click();
  await vi.waitFor(() => expect(sentTexts()).toContain("Only for the second"));
  await vi.waitFor(() => expect(annotations()).toHaveLength(0));
});

it("Resume and a dictated message wait too until it is known whose the workspace is (core#2181)", async () => {
  const machine = EnvironmentId.make("environment-cloud-resume");
  await using chat = await firstPersonsChat({ machine, signedIn: FIRST, interrupted: true });
  const { now } = chat;
  const resume = page.getByRole("button", { name: "Resume thread" });
  await vi.waitFor(() => expect(chat.remembered()).toContain(FIRST.email));
  now.outage = true;
  await chat.signIn(SECOND);
  await vi.waitFor(() => expect(readSignedInKey()).toBe(libraosAccountKey(SECOND)));
  const resumed = () => sentTexts().includes("manualContinuationOfRunId");
  await resume.click();
  await expect.element(chat.whose).toBeVisible();
  expect(resumed()).toBe(false);

  const thread = scopeThreadRef(machine, SAVED_THREAD.id);
  const dictated: string[] = [];
  const say = dictatedSend(thread, machine, (text: string) => dictated.push(text));
  const asked = now.lists;
  say("while it is in doubt");
  await vi.waitFor(() => expect(now.lists).toBeGreaterThan(asked));

  // The gateway's key was set by hand, so it is theirs to use after all.
  Object.assign(now, { outage: false, keyByHand: true });
  say("once it is known");
  await vi.waitFor(() => expect(dictated).toEqual(["once it is known"]));
  await resume.click();
  await vi.waitFor(() => expect(resumed()).toBe(true));
});

it("a message held for a folder's copy isn't sent once another account signed in, neither with Send anyway nor from a chat the person left (core#2181, core#2185)", async () => {
  const machine = EnvironmentId.make("environment-cloud-folder");
  await using chat = await firstPersonsChat({ machine, signedIn: FIRST });
  const { now, send } = chat;
  const elsewhere = newDraft("folder-elsewhere");
  using folder = fakeFolderSync([
    folderState(ProjectId.make("project-client-docs"), scopeProjectRef(machine, PROJECT_ID)),
  ]);
  const othersSignIn = async () => {
    now.outage = true;
    await chat.signIn(SECOND);
    await vi.waitFor(() => expect(readSignedInKey()).toBe(libraosAccountKey(SECOND)));
  };
  await vi.waitFor(() => expect(chat.remembered()).toContain(FIRST.email));
  folder.control.ready = false;
  await type("Only for the first");
  await send.click();
  const sendAnyway = page.getByRole("button", { name: "Send anyway" });
  await expect.element(sendAnyway).toBeVisible();
  await othersSignIn();
  await sendAnyway.click();
  await expect.element(chat.whose).toBeVisible();
  await staysInTheBox(chat, "Only for the first");

  now.outage = false;
  await chat.signIn(FIRST);
  await expect.element(chat.whose).not.toBeInTheDocument();
  const upToDate = Promise.withResolvers<void>();
  Object.assign(folder.control, { ready: true, upToDate: upToDate.promise });
  const steps = folder.calls.length;
  await send.click();
  await vi.waitFor(() => expect(folder.calls).toHaveLength(steps + 1));
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: elsewhere } }));
  const answer = page.getByText("Answer 0 for thread-on-cloud.");
  await expect.element(answer).not.toBeInTheDocument();
  await othersSignIn();
  const asked = now.lists;
  upToDate.resolve();
  await vi.waitFor(() => expect(now.lists).toBeGreaterThan(asked));
  await act(() => chat.router.history.back());
  await expect.element(chat.whose).toBeVisible();
  await staysInTheBox(chat, "Only for the first");
});

it("a Browser annotation waits until the folder's changes are in its copy, as any message does (core#2185)", async () => {
  const machine = EnvironmentId.make("environment-cloud-folder-annotation");
  await using chat = await firstPersonsChat({ machine, signedIn: FIRST });
  using folder = fakeFolderSync([
    folderState(ProjectId.make("project-client-docs"), scopeProjectRef(machine, PROJECT_ID)),
  ]);
  folder.control.ready = false;
  const thread = scopeThreadRef(machine, SAVED_THREAD.id);
  await act(() => useRightPanelStore.getState().openBrowser(thread, "tab"));
  await type("Take the price from quote.txt");
  await page.getByRole("button", { name: "Send annotation" }).click();
  const sendAnyway = page.getByRole("button", { name: "Send anyway" });
  await expect.element(sendAnyway).toBeVisible();
  await staysInTheBox(chat, "Take the price from quote.txt");
  await sendAnyway.click();
  await vi.waitFor(() => expect(sentTexts()).toContain("Take the price from quote.txt"));
  const { previewAnnotations = [] } =
    useComposerDraftStore.getState().getComposerDraft(thread) ?? {};
  expect(previewAnnotations).toEqual([]);
});

it("a yes to copying a folder to Cloud doesn't count for the account just switched to, also before who is signed in is read again (core#2181, core#2185)", async () => {
  const machine = EnvironmentId.make("environment-cloud-folder-answer");
  await using chat = await firstPersonsChat({ machine, signedIn: FIRST });
  using _folders = fakeFolderSync();
  const project = scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID);
  keepFolderAnswer(readProject(project)!, "copy");
  expect(await settleFolderPlan(project, false)).toEqual({ kind: "copy", ask: null });
  const read = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => read.resolve() };
  chat.now.read = read.promise;
  expect((await chat.switchTeam())._tag).toBe("Success");
  expect(await settleFolderPlan(project, false)).toMatchObject({
    kind: "copy",
    ask: { allowed: true },
  });
});

// Saved workspaces this app hasn't heard from since it started: no earlier test used their ids.
const NOT_READ = EnvironmentId.make("environment-cloud-not-read");
const REFUSING = EnvironmentId.make("environment-cloud-refusing");

it("Send wakes a saved workspace whose machine hasn't said what this connection may do, and sends once it has", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(NOT_READ);
  using sessions = hostSessions();
  await using _app = await mountSavedThread({ machine: NOT_READ, beforeMachine: sessions.hold });
  await expect.element(page.getByText("Saved while idle")).toBeVisible();
  expect(readEnvironmentScope(NOT_READ, AuthOrchestrationOperateScope)).toBe(false);
  expect(readEnvironmentScopeDenied(NOT_READ, AuthOrchestrationOperateScope)).toBe(false);

  await type("Pick up after the restart");
  const send = page.getByRole("button", { name: "Submit message", exact: true });
  await expect.element(send).toBeEnabled();
  await send.click();
  await expect
    .element(page.getByText("Your message is queued and sends once your workspace is back."))
    .toBeVisible();
  expect(cloud.control.wakes).toEqual([{ name: "cloud", action: "wake" }]);

  // Up again, but its host hasn't answered yet: the message waits for it.
  cloud.control.woken.resolve(null);
  await vi.waitFor(() =>
    expect(Object.values(useCloudWakeStore.getState().queued)).toEqual([
      { environmentId: NOT_READ, back: true },
    ]),
  );
  expect(readEnvironment(NOT_READ)?.connection.phase).toBe("connected");
  expect(sentTexts()).not.toContain("Pick up after the restart");

  sessions.serve();
  await vi.waitFor(() => expect(sentTexts()).toContain("Pick up after the restart"));
  await vi.waitFor(() => expect(composerText()).toBe(""));
  expect(useCloudWakeStore.getState().queued).toEqual({});
});

it("a saved workspace whose machine said this connection cannot change threads keeps Send off and never wakes", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(REFUSING);
  using sessions = hostSessions();
  await using _app = await mountSavedThread({
    machine: REFUSING,
    beforeMachine: sessions.withoutOperate,
    whileConnected: () =>
      vi.waitFor(() =>
        expect(readEnvironmentScopeDenied(REFUSING, AuthOrchestrationOperateScope)).toBe(true),
      ),
  });
  sessions.serve();
  await expect.element(page.getByText("Saved while idle")).toBeVisible();

  await type("Change something");
  await expect
    .element(page.getByRole("button", { name: "This connection cannot change threads." }))
    .toBeDisabled();
  await userEvent.keyboard("{Enter}");
  expect(useCloudWakeStore.getState().queued).toEqual({});
  expect(cloud.control.wakes).toEqual([]);
  expect(composerText()).toBe("Change something");
  expect(sentTexts()).not.toContain("Change something");
});

// The models a new thread on a saved workspace is sent with: GPT-5.5, or Fable 5.2 with `models`.
const GPT = { instance: "codex", model: "gpt-5.5" } as const;
const FABLE = { instance: "libraosClaude", model: "claude-fable-5-2" } as const;

/** A model's row in the open picker, which opens on the agent in use: this presses the model's. */
async function pickerOption(name: "Fable 5.2" | "GPT-5.5") {
  await page
    .getByRole("toolbar", { name: "Agents" })
    .getByRole("button", { name: name === "Fable 5.2" ? "LibraOS Gateway" : "Codex", exact: true })
    .click();
  return page
    .getByRole("option", { name: name === "Fable 5.2" ? /Fable 5\.2/ : /GPT-5\.5/ })
    .first();
}

// A LibraOS agent on this computer and the build box; the workspace gets it with its key.
const LIBRAOS_CLAUDE = {
  ...CLAUDE_PROVIDER,
  instanceId: "libraosClaude",
  displayName: "Claude · LibraOS",
  models: [{ slug: "claude-fable-5-2", name: "Fable 5.2", isCustom: false, capabilities: null }],
};

/**
 * A new thread on a saved workspace's project, as after a restart (no earlier test used its id), and
 * a build box with the same repository. With `models` the workspace lacks the LibraOS agent until
 * `giveKey` (core#2078); with `branch` the thread starts from it, so it can go to several models;
 * with `elsewhere` it starts on the build box's copy of the project instead.
 */
async function newThreadOnSavedWorkspace({
  id,
  models,
  branch = null,
  elsewhere = false,
}: {
  readonly id: string;
  readonly models: boolean;
  readonly branch?: string | null;
  readonly elsewhere?: boolean;
}) {
  const saved = EnvironmentId.make(`environment-cloud-left-${id}`);
  const other = EnvironmentId.make(`environment-build-box-${id}`);
  await using stack = new AsyncDisposableStack();
  stack.use(
    installFakeEnvironment([SAVED_THREAD], {
      extraProjects: [widget],
      acceptCommands: true,
      providers: [CODEX_PROVIDER, LIBRAOS_CLAUDE],
      settings: { providerInstances: { libraosClaude: { driver: "claudeAgent", enabled: true } } },
    }),
  );
  const cloud = stack.use(savedCloudWorkspace(saved));
  const sessions = stack.use(hostSessions());
  const giveKey = Promise.withResolvers<void>();
  if (models) hiddenProviders.set(saved, ["libraosClaude"]);
  stack.defer(() => {
    giveKey.resolve();
    hiddenProviders.delete(saved);
    unavailableProviders.delete(saved);
    forgetCloudMachine("cloud");
    useCloudGatewayStore.setState({ provisions: {}, queued: {}, returned: {} });
    useRunOnStore.setState({ targets: {}, progress: {}, resend: null, confirming: null });
    localStorage.removeItem("libraos:run-on-cloud:v1");
  });
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, (input: { readonly action: string }) =>
      input.action === "gateway"
        ? Effect.promise(() => giveKey.promise).pipe(
            Effect.map(() => {
              hiddenProviders.delete(saved);
              machines.drop.get(saved)?.();
              return { kind: "gateway", name: "cloud", gateway: "given" };
            }),
          )
        : Effect.succeed({ kind: "status", name: "cloud", environmentId: saved }),
    ),
  );
  if (branch !== null) {
    stack.use(
      answerRpc(WS_METHODS.subscribeVcsStatus, () =>
        Stream.concat(
          Stream.make({
            _tag: "snapshot",
            local: {
              isRepo: true,
              hasPrimaryRemote: false,
              isDefaultRef: true,
              refName: branch,
              hasWorkingTreeChanges: false,
              workingTree: { files: [], insertions: 0, deletions: 0 },
            },
            remote: null,
          }),
          Stream.never,
        ),
      ),
    );
    stack.use(
      answerRpc(WS_METHODS.workspaceLayoutCommands, () => Effect.succeed({ commands: [] })),
    );
  }
  stack.use(answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, () => Effect.never));
  launchedOn.length = 0;
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await page.viewport(1400, 900);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/"] }));
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await vi.waitFor(() =>
    expect(readEnvironmentScope(ENVIRONMENT_ID, AuthOrchestrationOperateScope)).toBe(true),
  );
  stack.use(await addMachine(other, "Build box"));
  await vi.waitFor(() => {
    expect(readEnvironmentScope(other, AuthOrchestrationOperateScope)).toBe(true);
    expect(readProject(scopeProjectRef(other, WIDGET))).toBeTruthy();
  });
  sessions.hold();
  stack.use(await addMachine(saved, "Cloud"));
  await vi.waitFor(() => expect(readProject(scopeProjectRef(saved, WIDGET))).toBeTruthy());
  let draftId: DraftId | null = null;
  await act(async () => {
    draftId =
      (
        await createNewThreadHandler(router)(scopeProjectRef(elsewhere ? other : saved, WIDGET), {
          envMode: "local",
          ...(branch === null ? {} : { branch }),
        })
      )?.draftId ?? null;
  });
  if (draftId === null) throw new Error("No draft opened");
  const opened: DraftId = draftId;
  const draftOn = () => useComposerDraftStore.getState().getDraftSession(opened)?.environmentId;
  expect(draftOn()).toBe(elsewhere ? other : saved);
  machines.offline.add(saved);
  machines.drop.get(saved)?.();
  await vi.waitFor(() => expect(readEnvironment(saved)?.connection.phase).not.toBe("connected"));
  // Engine says it is the workspace's machine, which lacks the LibraOS agent (core#2078).
  if (models) markCloudMachine(saved, "cloud");
  // A model the person picked: the same on both machines, so a move alone is no edit.
  useComposerDraftStore
    .getState()
    .setModelSelection(
      opened,
      models
        ? { instanceId: ProviderInstanceId.make("libraosClaude"), model: "claude-fable-5-2" }
        : { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
      { explicit: true },
    );
  await act(() =>
    appAtomRegistry.refresh(
      agentdEnvironment.workspaces({ environmentId: ENVIRONMENT_ID, input: {} }),
    ),
  );
  if (elsewhere)
    await vi.waitFor(() =>
      expect(page.getByTestId("composer-editor").element().getAttribute("contenteditable")).toBe(
        "true",
      ),
    );
  else await expect.element(page.getByText("Saved while idle")).toBeVisible();
  const app = stack.move();
  return {
    saved,
    other,
    cloud,
    sessions,
    giveKey: () => giveKey.resolve(),
    opened,
    draftOn,
    router,
    [Symbol.asyncDispose]: () => app.disposeAsync(),
  };
}

/**
 * Send, then wait until the Send is queued at `id`: while the workspace wakes, once it is back but
 * before its host has answered, or (with `models`) while it gets its LibraOS models.
 */
async function sendAndQueue(
  app: Awaited<ReturnType<typeof newThreadOnSavedWorkspace>>,
  id: "waking" | "back" | "models",
) {
  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await expect
    .element(page.getByText("Your message is queued and sends once your workspace is back."))
    .toBeVisible();
  if (id === "waking") return;
  app.cloud.control.woken.resolve(null);
  await vi.waitFor(() =>
    expect(Object.values(useCloudWakeStore.getState().queued)).toEqual([
      { environmentId: app.saved, back: true },
    ]),
  );
  if (id === "back") return;
  // Back and allowed: the Send now waits for the workspace's LibraOS model.
  app.sessions.serve();
  await expect
    .element(
      page.getByText(
        "Your message is queued and sends with the model you chose once they are there.",
      ),
    )
    .toBeVisible();
  expect(useCloudWakeStore.getState().queued).toEqual({});
  expect(Object.values(useCloudGatewayStore.getState().queued)).toEqual([
    { environmentId: app.saved, ready: false },
  ]);
}

/** The workspace comes back, its host answers and it gets its LibraOS key. */
async function workspaceReady(app: Awaited<ReturnType<typeof newThreadOnSavedWorkspace>>) {
  app.cloud.control.woken.resolve(null);
  app.sessions.serve();
  app.giveKey();
  await vi.waitFor(() => {
    expect(readEnvironmentScope(app.saved, AuthOrchestrationOperateScope)).toBe(true);
    expect(useCloudWakeStore.getState().wakes).toEqual({});
    expect(useCloudGatewayStore.getState().provisions).toEqual({});
    expect(useCloudWakeStore.getState().queued).toEqual({});
    expect(useCloudGatewayStore.getState().queued).toEqual({});
  });
}

it.each([
  { when: "while it wakes", id: "waking" },
  { when: "once it is back, before its host has answered", id: "back" },
  { when: "while it gets its LibraOS models", id: "models" },
] as const)(
  "a new thread's queued Send stays with its saved workspace: Run on → another machine $when drops it, and only a new Send goes there",
  async ({ id }) => {
    await using app = await newThreadOnSavedWorkspace({ id, models: id === "models" });
    await type("Only for the saved workspace");
    await sendAndQueue(app, id);

    await page.getByRole("button", { name: "Run on", exact: true }).click();
    await page.getByRole("menuitem", { name: /^Other machines/ }).click();
    await page.getByRole("menuitemradio", { name: /Build box/ }).click();
    await vi.waitFor(() => expect(app.draftOn()).toBe(app.other));
    expect(useCloudWakeStore.getState().queued).toEqual({});
    expect(useCloudGatewayStore.getState().queued).toEqual({});

    // Nothing goes anywhere without a new Send.
    await workspaceReady(app);
    const send = page.getByRole("button", { name: "Submit message", exact: true });
    await expect.element(send).toBeEnabled();
    expect(launchedOn).toEqual([]);
    expect(composerText()).toBe("Only for the saved workspace");

    await send.click();
    await vi.waitFor(() =>
      expect(launchedOn).toEqual([
        {
          machine: app.other,
          text: "Only for the saved workspace",
          ...(id === "models" ? FABLE : GPT),
        },
      ]),
    );
  },
);

it.each([
  { when: "while it wakes", id: "waking" },
  { when: "once it is back, before its host has answered", id: "back" },
  { when: "while it gets its LibraOS models", id: "models" },
] as const)(
  "a queued Send goes only to the models it was sent to: adding one $when keeps the message for a new Send",
  async ({ id }) => {
    const models = id === "models";
    await using app = await newThreadOnSavedWorkspace({
      id: `models-added-${id}`,
      models,
      branch: "main",
    });
    const text = "Only for the model I chose";
    await type(text);
    await sendAndQueue(app, id);

    // Shift-click adds a second model to the one the Send went to.
    await userEvent.click(document.querySelector("[data-chat-provider-model-picker]")!);
    await (await pickerOption(models ? "GPT-5.5" : "Fable 5.2")).click({ modifiers: ["Shift"] });
    await userEvent.keyboard("{Escape}");

    await workspaceReady(app);
    const changed = page.getByText(
      "Draft changed while preparing this message. Review it and send again.",
    );
    await vi.waitFor(() =>
      expect(changed.elements().length > 0 || launchedOn.length > 0).toBe(true),
    );
    expect(launchedOn).toEqual([]);
    await expect.element(changed).toBeVisible();
    expect(composerText()).toBe(text);

    // A new Send goes to both, now that the person sent it to both.
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() =>
      expect(launchedOn).toEqual(
        (models ? [FABLE, GPT] : [GPT, FABLE]).map((sent) => ({
          machine: app.saved,
          text,
          ...sent,
        })),
      ),
    );
  },
);

it.each([
  { change: "its text edited", edit: true },
  { change: "another model picked", picked: FABLE },
  { change: "Run on → Cloud chosen", cloud: true },
  { change: "its project changed", project: true },
  { change: "its host refusing", refused: true },
  {
    change: "its host refusing, with a LibraOS model the workspace lacks",
    refused: true,
    models: true,
  },
] as const)(
  "a queued Send goes out only as it was sent: $change while the workspace wakes keeps the message for a new Send",
  async (input) => {
    const { change } = input;
    const models = "models" in input;
    await using app = await newThreadOnSavedWorkspace({
      id: `queued-${change.replaceAll(/\W+/g, "-")}`,
      models,
    });
    let text = "Only as I sent it";
    await type(text);
    await sendAndQueue(app, "waking");

    if ("edit" in input) {
      await type(" and more");
      text = "Only as I sent it and more";
    }
    if ("picked" in input) {
      await userEvent.click(document.querySelector("[data-chat-provider-model-picker]")!);
      await (await pickerOption("Fable 5.2")).click();
      await userEvent.keyboard("{Escape}");
    }
    if ("cloud" in input) await pickCloud(app.opened);
    if ("project" in input)
      await act(() =>
        useComposerDraftStore.getState().setDraftThreadContext(app.opened, {
          projectRef: scopeProjectRef(app.saved, PROJECT_ID),
        }),
      );
    // A new place or Run on choice drops it at once; any other change once it is back.
    if ("cloud" in input || "project" in input)
      expect(useCloudWakeStore.getState().queued).toEqual({});

    if ("refused" in input) {
      app.sessions.withoutOperate();
      app.cloud.control.woken.resolve(null);
      await vi.waitFor(() => {
        expect(readEnvironmentScopeDenied(app.saved, AuthOrchestrationOperateScope)).toBe(true);
        expect(useCloudWakeStore.getState().queued).toEqual({});
      });
      await expect
        .element(page.getByRole("button", { name: "This connection cannot change threads." }))
        .toBeDisabled();
      expect(useCloudGatewayStore.getState().queued).toEqual({});
      expect(launchedOn).toEqual([]);
      expect(composerText()).toBe(text);
      return;
    }
    await workspaceReady(app);
    const send = page.getByRole("button", { name: "Submit message", exact: true });
    await expect.element(send).toBeEnabled();
    if ("edit" in input || "picked" in input)
      await expect
        .element(
          page.getByText("Draft changed while preparing this message. Review it and send again."),
        )
        .toBeVisible();
    expect(launchedOn).toEqual([]);
    expect(composerText()).toBe(text);

    // A new Send goes out once, as the composer now stands.
    await send.click();
    await vi.waitFor(() =>
      expect(launchedOn).toEqual([
        { machine: app.saved, text, ...("picked" in input ? input.picked : GPT) },
      ]),
    );
  },
);

it.each([
  { when: "while it wakes", id: "waking", models: false },
  { when: "while it gets its LibraOS models", id: "models", models: true },
] as const)(
  "a queued Send goes only to the model it was sent with: its provider back but not ready $when keeps the message for a new Send",
  async ({ id, models }) => {
    await using app = await newThreadOnSavedWorkspace({ id: `unavailable-${id}`, models });
    const sentWith = models ? FABLE : GPT;
    const text = "Only for the model I chose";
    await type(text);
    await sendAndQueue(app, id);

    // The workspace lists the provider but not ready yet, as a server does while it loads it.
    unavailableProviders.set(app.saved, [sentWith.instance]);
    await workspaceReady(app);
    const notSent = page.getByText(
      "The model you chose isn’t available on your cloud workspace right now, so your message wasn’t sent. Choose a model and send again.",
    );
    await vi.waitFor(() =>
      expect(notSent.elements().length > 0 || launchedOn.length > 0).toBe(true),
    );
    expect(launchedOn).toEqual([]);
    await expect.element(notSent).toBeVisible();
    expect(composerText()).toBe(text);

    // Once it is ready, a new Send goes with the model chosen.
    unavailableProviders.delete(app.saved);
    machines.drop.get(app.saved)?.();
    await vi.waitFor(() =>
      expect(
        appAtomRegistry
          .get(serverEnvironment.providersValueAtom(app.saved))
          ?.find((provider) => provider.instanceId === sentWith.instance)?.availability,
      ).not.toBe("unavailable"),
    );
    await vi.waitFor(() => expect(readEnvironment(app.saved)?.connection.phase).toBe("connected"));
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() => expect(launchedOn).toEqual([{ machine: app.saved, text, ...sentWith }]));
  },
);

it.each([
  { when: "its provider back but not ready", sentWith: GPT, unavailable: true },
  {
    when: "its provider back but not ready, the other way round",
    sentWith: FABLE,
    unavailable: true,
  },
  {
    when: "its provider back but not ready, from another machine's draft",
    sentWith: GPT,
    unavailable: true,
    elsewhere: true,
  },
  { when: "a second model added while it wakes", sentWith: GPT, added: FABLE },
  { when: "another model picked while it wakes", sentWith: GPT, picked: FABLE },
  { when: "its provider ready", sentWith: GPT },
  { when: "its provider ready, and its host answering last", sentWith: GPT, grantLast: true },
  { when: "its host refusing", sentWith: GPT, refused: true },
] as const)(
  "Run on → Cloud on a saved workspace sends only to the models it was sent to, once its host allows it: $when",
  async (input) => {
    const { when, sentWith } = input;
    const unavailable = "unavailable" in input;
    const added = "added" in input ? input.added : null;
    const picked = "picked" in input ? input.picked : null;
    await using app = await newThreadOnSavedWorkspace({
      id: `run-on-${when.replaceAll(/\W+/g, "-")}`,
      models: false,
      branch: added === null ? null : "main",
      elsewhere: "elsewhere" in input,
    });
    if (sentWith === FABLE)
      useComposerDraftStore
        .getState()
        .setModelSelection(
          app.opened,
          { instanceId: ProviderInstanceId.make(FABLE.instance), model: FABLE.model },
          { explicit: true },
        );
    // Engine's status of the workspace's machine, which Run on waits for once it is woken.
    const status = Promise.withResolvers<void>();
    using _status = answerRpc(WS_METHODS.agentdWorkspaceMachine, () =>
      Effect.promise(() => status.promise).pipe(
        Effect.as({ kind: "status", name: "cloud", environmentId: app.saved }),
      ),
    );
    // Cloud chosen again in Run on: its steps take the Send, not the wake's queue.
    await pickCloud(app.opened);
    const text = "Only for the model I chose";
    await type(text);
    const picker = () => document.querySelector("[data-chat-provider-model-picker]")!;
    expect(picker().getAttribute("aria-label")).toContain(
      sentWith === FABLE ? "Fable 5.2" : "GPT-5.5",
    );
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() =>
      expect(app.cloud.control.wakes).toEqual([{ name: "cloud", action: "wake" }]),
    );
    expect(useCloudWakeStore.getState().queued).toEqual({});
    if (added !== null || picked !== null) {
      await userEvent.click(picker());
      await (await pickerOption("Fable 5.2")).click(added === null ? {} : { modifiers: ["Shift"] });
      await userEvent.keyboard("{Escape}");
    }
    // The workspace lists the provider but not ready yet, as a server does while it loads it.
    if (unavailable) unavailableProviders.set(app.saved, [sentWith.instance]);
    if ("refused" in input) app.sessions.withoutOperate();
    else if (!("grantLast" in input)) app.sessions.serve();
    app.cloud.control.woken.resolve(null);
    await vi.waitFor(() => expect(app.cloud.control.state).toBe("running"));
    await runAtomCommand(appAtomRegistry, environmentCatalog.retryNow, app.saved, {
      reportFailure: false,
    });
    // Back with its providers, and (unless it answers last) its host's answer, before Run on goes on.
    await vi.waitFor(() => {
      expect(readEnvironment(app.saved)?.connection.phase).toBe("connected");
      if ("refused" in input)
        expect(readEnvironmentScopeDenied(app.saved, AuthOrchestrationOperateScope)).toBe(true);
      else if (!("grantLast" in input))
        expect(readEnvironmentScope(app.saved, AuthOrchestrationOperateScope)).toBe(true);
    });
    status.resolve();

    if ("refused" in input) {
      // The refusal ends the Send: the draft stays on the workspace, and Send says why.
      await vi.waitFor(() => {
        expect(app.draftOn()).toBe(app.saved);
        expect(useRunOnStore.getState()).toMatchObject({ progress: {}, resend: null });
      });
      await expect
        .element(page.getByRole("button", { name: "This connection cannot change threads." }))
        .toBeDisabled();
      expect(launchedOn).toEqual([]);
      expect(composerText()).toBe(text);
      expect(useCloudGatewayStore.getState().queued).toEqual({});
      return;
    }

    if ("grantLast" in input) {
      // The project is there and the draft on it, but the host hasn't said what it may do.
      await vi.waitFor(() => {
        expect(app.draftOn()).toBe(app.saved);
        expect(useRunOnStore.getState().progress[app.opened]?.step ?? "send").toBe("send");
      });
      expect(launchedOn).toEqual([]);
      app.sessions.serve();
    }
    if (!unavailable && added === null && picked === null) {
      // One Send, one launch, with the model it was sent with.
      await vi.waitFor(() =>
        expect(launchedOn).toEqual([{ machine: app.saved, text, ...sentWith }]),
      );
      return;
    }

    const notSent = page.getByText(
      unavailable
        ? "The model you chose isn’t available on your cloud workspace right now, so your message wasn’t sent. Choose a model and send again."
        : "Draft changed while preparing this message. Review it and send again.",
    );
    await vi.waitFor(() =>
      expect(notSent.elements().length > 0 || launchedOn.length > 0).toBe(true),
    );
    expect(launchedOn).toEqual([]);
    await expect.element(notSent).toBeVisible();
    expect(composerText()).toBe(text);
    // The model picked meanwhile stays: the one sent with isn't put back over it.
    if (picked !== null) expect(picker().getAttribute("aria-label")).toContain("Fable 5.2");

    // Only a new Send goes out: to both once the person sent to both, to the model picked since,
    // else once it is ready.
    if (unavailable) {
      unavailableProviders.delete(app.saved);
      machines.drop.get(app.saved)?.();
      await vi.waitFor(() =>
        expect(
          appAtomRegistry
            .get(serverEnvironment.providersValueAtom(app.saved))
            ?.find((provider) => provider.instanceId === sentWith.instance)?.availability,
        ).not.toBe("unavailable"),
      );
      await vi.waitFor(() =>
        expect(readEnvironment(app.saved)?.connection.phase).toBe("connected"),
      );
    }
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() =>
      expect(launchedOn).toEqual(
        (picked === null ? [sentWith, ...(added === null ? [] : [added])] : [picked]).map(
          (sent) => ({
            machine: app.saved,
            text,
            ...sent,
          }),
        ),
      ),
    );
  },
);

it.each([
  { when: "unchanged", sentWith: GPT, now: GPT, away: false },
  { when: "unchanged, after leaving the failed draft", sentWith: GPT, now: GPT, away: true },
  { when: "another model and text chosen in the failed draft", sentWith: GPT, now: FABLE },
  {
    when: "another model and text chosen after leaving the failed draft",
    sentWith: GPT,
    now: FABLE,
    away: true,
  },
  {
    when: "another model and text chosen after leaving the failed draft, the other way round",
    sentWith: FABLE,
    now: GPT,
    away: true,
  },
  { when: "Send pressed while Retry wakes it", sentWith: GPT, now: GPT, sendWhileWaking: true },
] as const)(
  "Run on → Cloud's Retry after a failed wake only wakes the workspace: nothing goes out until a new Send, which takes the text and model in the composer then ($when)",
  async (input) => {
    const { when, sentWith, now } = input;
    await using app = await newThreadOnSavedWorkspace({
      id: `retry-${when.replaceAll(/\W+/g, "-")}`,
      models: false,
    });
    const picker = () => document.querySelector("[data-chat-provider-model-picker]")!;
    const pickerShows = (model: typeof GPT | typeof FABLE) =>
      expect(picker().getAttribute("aria-label")).toContain(
        model === FABLE ? "Fable 5.2" : "GPT-5.5",
      );
    if (sentWith === FABLE)
      useComposerDraftStore
        .getState()
        .setModelSelection(
          app.opened,
          { instanceId: ProviderInstanceId.make(FABLE.instance), model: FABLE.model },
          { explicit: true },
        );
    // Engine's status of the workspace's machine, which Run on waits for once it is woken.
    const status = Promise.withResolvers<void>();
    using _status = answerRpc(WS_METHODS.agentdWorkspaceMachine, () =>
      Effect.promise(() => status.promise).pipe(
        Effect.as({ kind: "status", name: "cloud", environmentId: app.saved }),
      ),
    );
    await pickCloud(app.opened);
    await type("First request");
    pickerShows(sentWith);
    const send = page.getByRole("button", { name: "Submit message", exact: true });
    await send.click();
    await vi.waitFor(() => expect(app.cloud.control.wakes).toHaveLength(1));
    app.cloud.control.woken.resolve({ refused: "Daily limit reached" });
    await expect
      .element(
        page.getByText(
          "Daily limit reached Your message wasn’t sent. Choose Retry, then press Send again once your workspace is ready.",
        ),
      )
      .toBeVisible();
    app.cloud.control.woken = Promise.withResolvers();
    if ("away" in input && input.away) {
      await act(() =>
        app.router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: app.other, threadId: SAVED_THREAD.id },
        }),
      );
      await expect.element(page.getByText("Answer 0 for thread-on-cloud.")).toBeVisible();
      await act(() =>
        app.router.navigate({ to: "/draft/$draftId", params: { draftId: app.opened } }),
      );
      await vi.waitFor(() => expect(composerText()).toBe("First request"));
    }
    let text = "First request";
    if (now !== sentWith) {
      // With the failure still shown, the person picks another model and rewrites the message.
      await userEvent.click(picker());
      await (await pickerOption(now === FABLE ? "Fable 5.2" : "GPT-5.5")).click();
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => pickerShows(now));
      text = "New prompt for the visible model";
      await userEvent.click(page.getByTestId("composer-editor"));
      await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
      await cdp().send("Input.insertText", { text });
      await vi.waitFor(() => expect(composerText()).toBe(text));
    }

    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await vi.waitFor(() => expect(app.cloud.control.wakes).toHaveLength(2));
    // A Send while Retry's steps run is the Send that goes out once they are done.
    if ("sendWhileWaking" in input) await send.click();
    app.sessions.serve();
    app.cloud.control.woken.resolve(null);
    await vi.waitFor(() => expect(app.cloud.control.state).toBe("running"));
    await runAtomCommand(appAtomRegistry, environmentCatalog.retryNow, app.saved, {
      reportFailure: false,
    });
    await vi.waitFor(() => {
      expect(readEnvironment(app.saved)?.connection.phase).toBe("connected");
      expect(readEnvironmentScope(app.saved, AuthOrchestrationOperateScope)).toBe(true);
    });
    status.resolve();
    if ("sendWhileWaking" in input) {
      await vi.waitFor(() => expect(launchedOn).toEqual([{ machine: app.saved, text, ...now }]));
      return;
    }

    // The workspace is back and the draft on it, as the person left it, and nothing went out.
    await vi.waitFor(() => {
      expect(app.draftOn()).toBe(app.saved);
      expect(useRunOnStore.getState()).toMatchObject({ targets: {}, progress: {}, resend: null });
    });
    expect(launchedOn).toEqual([]);
    expect(composerText()).toBe(text);
    pickerShows(now);

    // Send then goes out once, with the text and the model now in the composer.
    await send.click();
    await vi.waitFor(() => expect(launchedOn).toEqual([{ machine: app.saved, text, ...now }]));
    expect(app.cloud.control.wakes).toHaveLength(2);
  },
);

it("a refused wake shows the gateway's reason and keeps the message in the composer; Wake then only wakes, and a new Send sends it", async () => {
  // Their own account. An earlier test's sign-in outlives it, and with no role known sees no amount.
  using _status = signedIn(ACCOUNT, "Me");
  using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
    Effect.succeed({
      availableUsd: 10,
      heldUsd: 0,
      enforced: true,
      amountsUsd: [],
      creditsUrl: "https://console.libraos.com/credits",
      plan: null,
      route: null,
    }),
  );
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(CLOUD);
  await using _app = await mountSavedThread();
  await act(() => {
    appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
    appAtomRegistry.refresh(libraosGatewayQueries.credits(ENVIRONMENT_ID));
  });
  await expect.element(page.getByText("Saved while idle")).toBeVisible();

  await type("Run the tests");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Waking…")).toBeVisible();
  cloud.control.woken.resolve({ refused: "Today's spending limit of $2.00 is reached." });

  await expect.element(page.getByText("Couldn’t wake your cloud workspace")).toBeVisible();
  await expect
    .element(
      page.getByText(
        "Today's spending limit of $2.00 is reached. Nothing was sent. Choose Wake, then press Send again once your workspace is back.",
      ),
    )
    .toBeVisible();
  expect(composerText()).toBe("Run the tests");
  expect(sentTexts()).not.toContain("Run the tests");
  expect(readEnvironment(CLOUD)?.connection.phase).not.toBe("connected");
  expect(useCloudWakeStore.getState().queued).toEqual({});

  // Wake brings it back and sends nothing; Send then sends the message once.
  cloud.control.woken = Promise.withResolvers();
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  cloud.control.woken.resolve(null);
  await vi.waitFor(() => expect(useCloudWakeStore.getState().wakes).toEqual({}));
  expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
  expect(cloud.control.wakes).toHaveLength(2);
  expect(sentTexts()).not.toContain("Run the tests");
  expect(composerText()).toBe("Run the tests");

  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await vi.waitFor(() => expect(sentTexts()).toContain("Run the tests"));
  expect(
    dispatchedCommands().filter((command) => JSON.stringify(command).includes("Run the tests")),
  ).toHaveLength(1);
  expect(cloud.control.wakes).toHaveLength(2);
});

it("another offline machine, such as an SSH host, keeps the reconnecting banner and never wakes", async () => {
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(null);
  await using _app = await mountSavedThread({ label: "Build box" });

  await expect.element(page.getByText("Build box is reconnecting")).toBeVisible();
  expect(page.getByText("Saved while idle").elements()).toHaveLength(0);
  await page.getByRole("button", { name: "Retry now", exact: true }).click();

  await type("Hello");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Not connected: message not sent")).toBeVisible();
  expect(cloud.control.wakes).toEqual([]);
  expect(sentTexts()).not.toContain("Hello");
});

// Last in the file: who is signed in outlives the test.
it("a team member reads a refused wake without the limit's amount", async () => {
  using _status = signedIn("inv@example.com", "Seat team");
  using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
    Effect.succeed({
      member: true,
      admin: { name: "Ada", email: "ada@example.com" },
      plan: { name: "Team", memberLimit: null },
    }),
  );
  using _teams = answerRpc(WS_METHODS.libraosGatewayTeamAccounts, () =>
    Effect.succeed({
      accounts: [
        {
          accountId: "acc_seat",
          name: "Seat team",
          role: "member",
          group: "member",
          billingOnly: false,
          canUseModels: true,
          plan: "Team",
          status: "ok",
          current: true,
        },
      ],
    }),
  );
  using _environment = installFakeEnvironment([SAVED_THREAD], { acceptCommands: true });
  using cloud = savedCloudWorkspace(CLOUD);
  await using _app = await mountSavedThread();
  // The app's reads outlive one test: another one's account may still be here.
  await act(() => appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID)));
  await expect.element(page.getByText("Saved while idle")).toBeVisible();
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  cloud.control.woken.resolve({ refused: "Today's spending limit of $2.00 is reached." });

  await expect
    .element(
      page.getByText(
        "Today's spending limit is reached. Nothing was sent. Choose Wake, then press Send again once your workspace is back.",
      ),
    )
    .toBeVisible();
});
