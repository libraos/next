import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ConnectionTransientError,
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AgentdCommandError,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  EnvironmentId,
  type LibraosCompanyGateway,
  type LibraosGatewayStatus,
  type ModelSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2ShellStreamItem,
  ORCHESTRATION_V2_WS_METHODS,
  ProjectId,
  type ProjectMutation,
  ProviderInstanceId,
  type ServerConfig,
  ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; importing it here
// keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { environmentCatalog } from "~/connection/catalog";
import { agentdEnvironment } from "~/lib/agentdState";
import { libraosGatewayQueries } from "~/lib/libraosGatewayState";
import { getRouter } from "~/router";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject } from "~/state/entities";
import { readEnvironment, readEnvironmentProviders } from "~/state/environments";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { act, render, stubGlobal } from "../../test/render";
import { chooseCloud, confirmCloud, useRunOnStore } from "./agentd/cloudRun";
import { CloudGatewayKeeper, useCloudGatewayStore } from "./agentd/cloudGateway";
import { forgetCloudMachine, markCloudMachine } from "./agentd/cloudMachines";
import { reconnect, useCloudWakeStore } from "./agentd/cloudWake";
import { readCompanyCloud, settleCompanyCloud } from "./agentd/companyCloud";
import { sidebarTabForProject } from "~/sidebarTabStore";

// Machines a test took offline, as a saved workspace's is: its session ends and connecting fails.
const machines = vi.hoisted(() => ({
  offline: new Set<string>(),
  drop: new Map<string, () => void>(),
  // Set once this file's imports are in: the mock below runs while they load.
  unavailable: (): ConnectionTransientError => {
    throw new Error("not set yet");
  },
}));

// Provider instances a machine leaves out of its config, by environment id.
const hiddenProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());
// Provider instances a machine has but isn't signed in to, by environment id.
const signedOutProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());

// Provider instances a machine lists as unavailable, as while it loads them on startup.
const loadingProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());
// The model a machine's new threads start with, by environment id; else the fake server's own.
const defaultModels = vi.hoisted(() => new Map<string, ModelSelection | null>());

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
      machines.offline.has(entry.target.environmentId)
        ? unavailable()
        : fakeDriver.connect(entry).pipe(
            Effect.map((lease) => {
              const { environmentId, label } = entry.target;
              const dropped = Promise.withResolvers<void>();
              machines.drop.set(environmentId, dropped.resolve);
              const hidden = hiddenProviders.get(environmentId) ?? [];
              const own = (config: ServerConfig) => ({
                ...config,
                environment: { ...config.environment, environmentId, label },
                settings: {
                  ...config.settings,
                  defaultModelSelection: defaultModels.has(environmentId)
                    ? (defaultModels.get(environmentId) ?? null)
                    : config.settings.defaultModelSelection,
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
                    loadingProviders.get(environmentId)?.includes(provider.instanceId)
                      ? { ...provider, availability: "unavailable" as const }
                      : provider,
                  )
                  .map((provider) =>
                    signedOutProviders.get(environmentId)?.includes(provider.instanceId)
                      ? {
                          ...provider,
                          status: "error" as const,
                          auth: { status: "unauthenticated" as const },
                          setup: { canAuthenticate: true, canInstall: false },
                        }
                      : provider,
                  ),
              });
              const subscribeServerConfig = () =>
                Stream.map(lease.session.subscribeServerConfig(), (event) =>
                  event.type === "snapshot" ? { ...event, config: own(event.config) } : event,
                );
              // A machine without the Gateway's agents has no key: its Gateway reads signed out.
              const noKey = () =>
                Effect.succeed({
                  connected: false,
                  models: [],
                  agentd: null,
                  refusal: null,
                  account: null,
                  signIn: null,
                  notice: null,
                });
              const client = new Proxy(lease.session.client, {
                get: (original, key) =>
                  key === WS_METHODS.subscribeServerConfig
                    ? subscribeServerConfig
                    : key === WS_METHODS.libraosGatewayStatus && hidden.includes("libraosClaude")
                      ? noKey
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

machines.unavailable = () =>
  new ConnectionTransientError({ reason: "remote-unavailable", detail: "Workspace saved" });

// This file's own browser page: these cases and the Run on ones in ChatView.runOnCloud didn't
// settle in one page. The one fake machine is also the cloud workspace: Cloud's thread starts in its home folder.
const HOME = ProjectId.make("project-home");
/** One with a remote, which another machine can have too. */
const WIDGET = {
  id: ProjectId.make("project-widget"),
  title: "widget",
  repositoryIdentity: {
    canonicalKey: "github.com/alice/widget",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/alice/widget.git",
    },
  },
} as const;
const ACCOUNT = "me@example.com";
const AGREEMENT = {
  version: "3.5",
  text: "# End User Agreement\n\nVersion 3.5 of November 13, 2026.\n\nYou may use LibraOS Engine.",
  sha256: "a".repeat(64),
};
const ENGINE_REFUSAL =
  "accept this release's agreement on this device first (libraos-core eula, then libraos-core eula --accept DIGEST)";

/**
 * LibraOS Engine with one running workspace, held here as `machine` (by default this same
 * machine). `connected` holds Engine's answer about that connection, so the Send waits on it.
 */
function cloudWorkspace(connected: Promise<void>, machine: EnvironmentId = ENVIRONMENT_ID) {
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
    ...(control.ownGateway ? { ownGateway: { origin: null } } : {}),
    ...(control.state === "saved" ? { environmentId: machine } : {}),
  });
  const launches: unknown[] = [];
  const accepts: string[] = [];
  const agreed = () => control.agreement === "3.5";
  const canOpen = () => agreed() || control.agreementAtOpen;
  const opensOnGateway = () => control.newOnes === "gateway" || control.ownGateway;
  const control = {
    /** The gateway set in Engine now, for `newOnes: "gateway"`. */
    address: "https://gateway.example.com",
    listFails: false,
    state: "running" as AgentdWorkspace["state"],
    /** Where new workspaces open: where this one is, the person's own gateway, or not said. */
    newOnes: "here" as "here" | "gateway" | "unread",
    /** Engine's other workspaces. */
    others: [] as AgentdWorkspace[],
    /** The workspace isn't there: Cloud has to open one. */
    none: false,
    /** The version of Engine's agreement accepted on this computer; it carries 3.5 (core#2161). */
    agreement: "3.5" as string | null,
    /** Engine says it needs the agreement only as it opens a workspace. */
    agreementAtOpen: false,
    /** Engine doesn't record an acceptance. */
    acceptFails: false,
    /** Engine's list says the workspace was opened on the person's own gateway (core#2138). */
    ownGateway: false,
    /** What the app's ask for the workspace's LibraOS key answers: `workspace` on its own gateway. */
    gateway: "given" as "given" | "workspace",
    /** Engine's answer to the app's ask for the workspace's LibraOS key waits for this. */
    keyAsked: Promise.resolve(),
    /** What giving the key does to the machine, as its server starting again with the agents. */
    giveKey: () => {},
  };
  const stack = new DisposableStack();
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.succeed({
        connected: true,
        models: [],
        agentd: null,
        account: { email: ACCOUNT, workspace: "Me" },
        signIn: null,
        notice: null,
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaces, () =>
      Effect.sync(() =>
        control.listFails
          ? { state: "failed", error: { code: "failed", message: "Temporary outage" } }
          : {
              state: "listed",
              workspaces: [...(control.none ? [] : [workspace()]), ...control.others],
            },
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceDefaults, () =>
      Effect.sync(() =>
        control.newOnes === "unread"
          ? { state: "unsupported" }
          : {
              state: "read",
              provider: opensOnGateway() ? "gateway" : "cloud",
              credential: opensOnGateway() ? "key_file" : "account",
              gateway: control.address,
              agreementAccepted: agreed(),
              availableUsd: null,
              pricePerHour: 0.15,
              limitPerDay: null,
              limitPerMonth: null,
              currency: "USD",
              canOpen: canOpen(),
              reason: canOpen() ? null : "eula_not_accepted",
            },
      ),
    ),
  );
  stack.use(answerRpc(WS_METHODS.agentdEula, () => Effect.succeed(AGREEMENT)));
  stack.use(
    answerRpc(WS_METHODS.agentdAcceptEula, ({ sha256 }: { readonly sha256: string }) =>
      Effect.suspend(() => {
        accepts.push(sha256);
        if (control.acceptFails)
          return Effect.fail(new AgentdCommandError({ message: "refused", notSetUp: false }));
        control.agreement = "3.5";
        return Effect.void;
      }),
    ),
  );
  const machineActions: string[] = [];
  const actions: string[] = [];
  const opens: AgentdWorkspaceActionInput[] = [];
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, (input: { readonly action: string }) => {
      machineActions.push(input.action);
      if (input.action === "gateway")
        return Effect.promise(() => control.keyAsked).pipe(
          Effect.map(() => {
            control.giveKey();
            return { kind: "gateway", name: "cloud", gateway: control.gateway, restarted: true };
          }),
        );
      return Effect.promise(() => connected).pipe(
        Effect.as({ kind: "status", name: "cloud", environmentId: machine }),
      );
    }),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceAction, (input: AgentdWorkspaceActionInput) =>
      Effect.sync(() => {
        actions.push(input.action);
        if (input.action === "open" && !agreed())
          return { kind: "error", error: { code: "eula_not_accepted", message: ENGINE_REFUSAL } };
        if (input.action === "open") {
          const opened = { ...workspace(), name: input.name, state: "running" as const };
          control.others.push(
            opensOnGateway() ? { ...opened, ownGateway: { origin: null } } : opened,
          );
          opens.push(input);
          return { kind: "workspace", workspace: control.others.at(-1) };
        }
        if (input.action === "wake") {
          control.state = "running";
          machines.offline.delete(machine);
        }
        return input.action === "checkout"
          ? { kind: "checked_out", name: input.name, repo: input.repo }
          : { kind: "workspace", workspace: workspace() };
      }),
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
    useCloudWakeStore.setState({ wakes: {}, queued: {} });
    localStorage.removeItem("libraos:run-on-cloud:v1");
    // A later test's machine at the same id is no Cloud workspace unless it says so.
    forgetCloudMachine("cloud");
  });
  return {
    control,
    launches,
    accepts,
    machineActions,
    actions,
    opens,
    [Symbol.dispose]: () => stack.dispose(),
  };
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
  await using stack = new AsyncDisposableStack();
  await openApp(draftId, stack);
  return stack.move();
}

async function openApp(draftId: DraftId, stack: AsyncDisposableStack) {
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  // AppRoot brings its own router.
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await vi.waitFor(() => expect(readProject(scopeProjectRef(ENVIRONMENT_ID, HOME))).toBeTruthy());
  return router;
}

const pickCloud = (draftId: DraftId) =>
  act(() => {
    chooseCloud(draftId, ACCOUNT);
    confirmCloud({ perDay: 2, perMonth: 20 });
  });

async function type(text: string) {
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{End}");
  await cdp().send("Input.insertText", { text });
  await vi.waitFor(() => expect(composerText()).toContain(text.trim()));
}

const composerText = () => page.getByTestId("composer-editor").element().textContent;

// The workspace as its own machine, with no project yet: a draft with no repository starts in its
// home folder.
const CLOUD = EnvironmentId.make("environment-cloud");

/** Adds a machine served by the same fake socket, and waits for it to connect. */
async function addMachine(environmentId: EnvironmentId, label: string) {
  const base = { environmentId, label, connectionId: "in-memory-test" };
  const registered = await runAtomCommand(
    appAtomRegistry,
    environmentCatalog.register,
    new BearerConnectionRegistration({
      target: new BearerConnectionTarget(base),
      profile: new BearerConnectionProfile({
        ...base,
        httpBaseUrl: window.location.origin,
        wsBaseUrl: window.location.origin.replace(/^http/, "ws"),
      }),
      credential: new BearerConnectionCredential({ token: "fake-test-only" }),
    }),
    { reportFailure: false },
  );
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

const LIBRAOS_CLAUDE = {
  ...CLAUDE_PROVIDER,
  instanceId: "libraosClaude",
  displayName: "Claude · LibraOS",
  models: [{ slug: "claude-fable-5-2", name: "Fable 5.2", isCustom: false, capabilities: null }],
};

/** This computer with LibraOS models; the workspace without them, as one connected before core#2069. */
async function workspaceWithoutGateway() {
  const environment = installFakeEnvironment([], {
    extraProjects: [{ id: HOME, title: "home" }],
    providers: [CODEX_PROVIDER, LIBRAOS_CLAUDE],
    // As the Gateway configures its agents on this computer; the workspace has none of them.
    settings: { providerInstances: { libraosClaude: { driver: "claudeAgent", enabled: true } } },
  });
  hiddenProviders.set(CLOUD, ["libraosClaude"]);
  return {
    [Symbol.dispose]: () => {
      hiddenProviders.delete(CLOUD);
      signedOutProviders.delete(CLOUD);
      environment[Symbol.dispose]();
    },
  };
}

/** Giving the key starts the workspace's server again, now with the LibraOS agents. */
const keyStartsAgents = () => {
  hiddenProviders.delete(CLOUD);
  machines.drop.get(CLOUD)?.();
};

const pickerLabel = () =>
  document.querySelector("[data-chat-provider-model-picker]")?.getAttribute("aria-label") ?? "";

// First: after some of the tests below, a project added later no longer reaches this computer.
it("Auto balance in the wide composer leaves the company's Cloud (core#2165)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.newOnes = "gateway";
  await using draft = await enterpriseDraft("company-auto", { setUp: "here" }, undefined, {
    projectId: WIDGET.id,
    loadBalancing: true,
  });
  const other = EnvironmentId.make("environment-other");
  await using _other = await addMachine(other, "Other");
  await vi.waitFor(() => expect(readProject(scopeProjectRef(other, WIDGET.id))).toBeTruthy());
  const { innerWidth, innerHeight } = window;
  await page.viewport(1400, 900);
  const runOn = page.getByRole("button", { name: "Run on" });
  const onCloud = page.getByRole("menuitemradio", { name: "Cloud", exact: true });
  await runOn.click();
  await expect.element(onCloud).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: "Auto balance" }).click();
  await runOn.click();
  await expect.element(onCloud).toHaveAttribute("aria-checked", "false");
  await userEvent.keyboard("{Escape}");
  await page.viewport(innerWidth, innerHeight);
  expect(useRunOnStore.getState().choices[draft.draftId]).toEqual({ kind: "here" });
});

it("offers this computer's LibraOS models on a Cloud workspace without them; Send gets it its key, then sends with that model", async () => {
  using _environment = await workspaceWithoutGateway();
  // Codex on the workspace isn't signed in: a subscription signs in on each machine.
  signedOutProviders.set(CLOUD, ["codex"]);
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const keyAsked = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => keyAsked.resolve() };
  cloud.control.keyAsked = keyAsked.promise;
  cloud.control.giveKey = keyStartsAgents;
  const draftId = newDraft("run-on-gateway-key");
  useComposerDraftStore
    .getState()
    .setModelSelection(
      draftId,
      { instanceId: ProviderInstanceId.make("libraosClaude"), model: "claude-fable-5-2" },
      { explicit: true },
    );
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);

  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await vi.waitFor(() => expect(cloud.machineActions).toContain("gateway"));
  // On the workspace now, with the LibraOS model chosen and the key on its way: nothing sent yet.
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(CLOUD);
  await expect.element(page.getByText("Getting LibraOS models ready on Cloud…")).toBeVisible();
  await expect
    .element(
      page.getByText(
        "Your message is queued and sends with the model you chose once they are there.",
      ),
    )
    .toBeVisible();
  expect(page.getByText("LibraOS models aren’t on Cloud yet").elements()).toHaveLength(0);
  await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
  expect(cloud.launches).toHaveLength(0);

  // The picker offers this computer's LibraOS models beside the workspace's own, and Codex's tab
  // says the workspace needs its own sign-in for a subscription. The workspace's Gateway reads
  // signed out until its key comes, but the person is signed in here: no sign-in is asked.
  await userEvent.click(document.querySelector("[data-chat-provider-model-picker]")!);
  await expect.element(page.getByRole("option", { name: /Fable 5\.2/ }).first()).toBeVisible();
  expect(document.querySelector("[data-model-picker-content] [data-libraos-account-needed]")).toBe(
    null,
  );
  await page
    .getByRole("toolbar", { name: "Agents" })
    .getByRole("button", { name: "Codex", exact: true })
    .click();
  await expect
    .element(
      page.getByText(
        "Codex isn’t signed in on Cloud, your cloud workspace. A subscription signs in on each machine, so sign in there too, or choose a LibraOS model.",
      ),
    )
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Sign in on Cloud" })).toBeVisible();
  await userEvent.keyboard("{Escape}");

  keyAsked.resolve();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({
    initialMessage: { text: "First message" },
    modelSelection: { instanceId: "libraosClaude", model: "claude-fable-5-2" },
  });
  expect(cloud.machineActions.filter((action) => action === "gateway")).toHaveLength(1);
  expect(page.getByText("Getting LibraOS models ready on Cloud…").elements()).toHaveLength(0);
});

it("a Cloud workspace reached without the LibraOS Gateway gets its key once, and again only when reached without it", async () => {
  using _environment = await workspaceWithoutGateway();
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.giveKey = keyStartsAgents;
  const draftId = newDraft("run-on-gateway-keeper");
  await using _app = await mount(draftId);
  markCloudMachine(CLOUD, "cloud");
  await using _keeper = await render(
    <AppAtomRegistryProvider>
      <CloudGatewayKeeper engine={ENVIRONMENT_ID} />
    </AppAtomRegistryProvider>,
    { router: false },
  );
  await using _machine = await addMachine(CLOUD, "Cloud");
  const hasAgents = () =>
    readEnvironmentProviders(CLOUD)?.some((each) => each.instanceId === "libraosClaude");
  /** The relay drops and the app reaches the workspace again. */
  const reachAgain = async () => {
    machines.drop.get(CLOUD)?.();
    await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).not.toBe("connected"));
    await act(() => reconnect(CLOUD));
    await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected"));
  };

  await vi.waitFor(() => expect(cloud.machineActions).toEqual(["gateway"]));
  await vi.waitFor(() => expect(hasAgents()).toBe(true));
  // Reached again with its LibraOS agents: nothing is asked.
  await reachAgain();
  await vi.waitFor(() => expect(hasAgents()).toBe(true));
  expect(cloud.machineActions).toEqual(["gateway"]);
  // Its key revoked meanwhile: reached again without the agents, it is asked for again.
  hiddenProviders.set(CLOUD, ["libraosClaude"]);
  await reachAgain();
  await vi.waitFor(() => expect(cloud.machineActions).toEqual(["gateway", "gateway"]));
});

const FABLE = {
  instanceId: ProviderInstanceId.make("libraosClaude"),
  model: "claude-fable-5-2",
};
const OWN_DEFAULT = {
  instanceId: ProviderInstanceId.make("gw-workspace-claude"),
  model: "claude-haiku-5-5",
};
const WORKSPACE_CLAUDE = {
  ...CLAUDE_PROVIDER,
  instanceId: OWN_DEFAULT.instanceId,
  displayName: "Claude Code · Workspace",
  models: [{ slug: OWN_DEFAULT.model, name: "Haiku 5.5", isCustom: true, capabilities: null }],
};

/**
 * This computer's new threads start with a LibraOS model; the workspace takes its models from the
 * person's own gateway (core#2138), whose agent it lists at once or only with `arrive`.
 */
function workspaceOnOwnGateway({
  listed,
  scratch = false,
}: {
  readonly listed: boolean;
  /** The draft's project is each machine's No project folder. */
  readonly scratch?: boolean;
}) {
  const environment = installFakeEnvironment([], {
    extraProjects: [{ id: HOME, title: "home" }, WIDGET],
    ...(scratch ? { scratchWorkspaceRoot: "/workspace/render" } : {}),
    providers: [CODEX_PROVIDER, LIBRAOS_CLAUDE, WORKSPACE_CLAUDE],
    settings: {
      defaultModelSelection: FABLE,
      providerInstances: {
        libraosClaude: { driver: "claudeAgent", enabled: true },
        "gw-workspace-claude": { driver: "claudeAgent", enabled: true },
      },
    },
  });
  hiddenProviders.set(ENVIRONMENT_ID, ["gw-workspace-claude"]);
  const arrive = () => {
    hiddenProviders.set(CLOUD, ["libraosClaude"]);
    defaultModels.set(CLOUD, OWN_DEFAULT);
    machines.drop.get(CLOUD)?.();
  };
  if (listed) arrive();
  else {
    hiddenProviders.set(CLOUD, ["libraosClaude", "gw-workspace-claude"]);
    defaultModels.set(CLOUD, null);
  }
  return {
    arrive,
    [Symbol.dispose]: () => {
      hiddenProviders.delete(ENVIRONMENT_ID);
      hiddenProviders.delete(CLOUD);
      defaultModels.delete(CLOUD);
      loadingProviders.delete(CLOUD);
      environment[Symbol.dispose]();
    },
  };
}

const pick = (draftId: DraftId, model: ModelSelection) =>
  act(() => useComposerDraftStore.getState().setModelSelection(draftId, model, { explicit: true }));

/** A new thread's draft already on the connected workspace, showing its LibraOS default. */
async function draftOnWorkspace(name: string) {
  await using stack = new AsyncDisposableStack();
  const draftId = newDraft(name);
  stack.use(await mount(draftId));
  markCloudMachine(CLOUD, "cloud");
  stack.use(await addMachine(CLOUD, "Cloud"));
  await vi.waitFor(() => expect(readProject(scopeProjectRef(CLOUD, HOME))).toBeTruthy());
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, {
      projectRef: scopeProjectRef(CLOUD, HOME),
      environmentSelection: "manual",
      loadBalancedEnvironmentId: null,
    }),
  );
  await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
  return stack.move();
}

const NOT_SENT =
  "Cloud uses your own gateway, so your message wasn’t sent. Choose one of that gateway’s models, then send again.";
const sending = () =>
  [
    "Sending…",
    "Getting LibraOS models ready on Cloud…",
    "LibraOS models aren’t on Cloud yet",
  ].filter((text) => document.body.innerText.includes(text));

it.for(["listed", "late", "saved"] as const)(
  "with no model picked, Run on Cloud sends once to the default of a workspace on its own gateway (%s)",
  async (when) => {
    using environment = workspaceOnOwnGateway({ listed: when !== "late" });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    cloud.control.ownGateway = true;
    if (when === "saved") cloud.control.state = "saved";
    const draftId = newDraft(`own-gateway-default-${when}`);
    await using _app = await mount(draftId);
    await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
    await using machine = await freshCloudMachine(true);

    await pickCloud(draftId);
    await type("First message");
    await userEvent.keyboard("{Enter}");
    await machine.created;
    if (when === "late") {
      await expect.element(page.getByText("Waiting for your own gateway’s models…")).toBeVisible();
      expect(cloud.launches).toHaveLength(0);
      environment.arrive();
      await act(() => reconnect(CLOUD));
    }
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({
      initialMessage: { text: "First message" },
      modelSelection: OWN_DEFAULT,
    });
    expect(cloud.actions.includes("wake")).toBe(when === "saved");
    // Its LibraOS models are never asked for.
    expect(cloud.machineActions).not.toContain("gateway");
  },
);

it.for(["listed", "late", "saved"] as const)(
  "a picked LibraOS model goes back to the box on a workspace on its own gateway; one of its models then sends once (%s)",
  async (when) => {
    using environment = workspaceOnOwnGateway({ listed: when !== "late" });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    cloud.control.ownGateway = true;
    if (when === "saved") cloud.control.state = "saved";
    const draftId = newDraft(`own-gateway-picked-${when}`);
    await using _app = await mount(draftId);
    await using machine = await freshCloudMachine(true);
    await pick(draftId, FABLE);

    await pickCloud(draftId);
    await type("First message");
    await userEvent.keyboard("{Enter}");
    await machine.created;
    if (when === "late") {
      await expect.element(page.getByText("Waiting for your own gateway’s models…")).toBeVisible();
      environment.arrive();
      await act(() => reconnect(CLOUD));
    }
    await expect.element(page.getByText(NOT_SENT)).toBeVisible();
    expect(sending()).toEqual([]);
    expect(composerText()).toContain("First message");
    expect(pickerLabel()).toContain("claude-fable-5-2");
    expect(cloud.launches).toHaveLength(0);

    // Choosing a model there ends the reason and sends nothing on its own; Send then goes out once.
    await pick(draftId, OWN_DEFAULT);
    await vi.waitFor(() => expect(page.getByText(NOT_SENT).elements()).toHaveLength(0));
    expect(cloud.launches).toHaveLength(0);
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({
      initialMessage: { text: "First message" },
      modelSelection: OWN_DEFAULT,
    });
  },
);

it("a queued Send its workspace's own gateway can't take keeps its reason once that gateway's models arrive", async () => {
  using environment = workspaceOnOwnGateway({ listed: false });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const keyAsked = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => keyAsked.resolve() };
  Object.assign(cloud.control, {
    gateway: "workspace",
    keyAsked: keyAsked.promise,
    giveKey: environment.arrive,
  });
  const draftId = newDraft("own-gateway-queued");
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);
  await pick(draftId, FABLE);

  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await expect.element(page.getByText("Getting LibraOS models ready on Cloud…")).toBeVisible();
  keyAsked.resolve();
  await expect.element(page.getByText(NOT_SENT)).toBeVisible();
  expect(readEnvironmentProviders(CLOUD)?.map((each) => each.instanceId)).toContain(
    OWN_DEFAULT.instanceId,
  );
  expect(sending()).toEqual([]);
  expect(composerText()).toContain("First message");
  expect(cloud.launches).toHaveLength(0);

  // It stays until dismissed, and nothing takes its place.
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await vi.waitFor(() =>
    expect(page.getByText("LibraOS models don’t run on Cloud").elements()).toHaveLength(0),
  );
  expect(cloud.launches).toHaveLength(0);
});

it("with no model picked, a Send queued for LibraOS models goes once to the default of the workspace's own gateway", async () => {
  using environment = workspaceOnOwnGateway({ listed: false });
  defaultModels.set(CLOUD, FABLE);
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, { gateway: "workspace", giveKey: environment.arrive });
  await using _app = await draftOnWorkspace("own-gateway-queued-default");
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({
    initialMessage: { text: "First message" },
    modelSelection: OWN_DEFAULT,
  });
  expect(cloud.machineActions).toContain("gateway");
});

it("with no model picked, a Send that wakes a workspace now on its own gateway goes once to that gateway's default", async () => {
  using environment = workspaceOnOwnGateway({ listed: false });
  // Saved while it still had LibraOS models; it comes back on the person's own gateway, whose
  // agent its server first has to load.
  hiddenProviders.set(CLOUD, ["gw-workspace-claude"]);
  defaultModels.set(CLOUD, FABLE);
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  await using _app = await draftOnWorkspace("own-gateway-woken");
  cloud.control.state = "saved";
  machines.offline.add(CLOUD);
  loadingProviders.set(CLOUD, [OWN_DEFAULT.instanceId]);
  environment.arrive();
  await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).not.toBe("connected"));
  await act(() =>
    appAtomRegistry.refresh(
      agentdEnvironment.workspaces({ environmentId: ENVIRONMENT_ID, input: {} }),
    ),
  );
  await expect.element(page.getByText("Saved while idle")).toBeVisible();
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => {
    expect(cloud.actions).toEqual(["wake"]);
    expect(useCloudWakeStore.getState().wakes).toEqual({});
    expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
  });
  expect(cloud.launches).toHaveLength(0);
  loadingProviders.delete(CLOUD);
  machines.drop.get(CLOUD)?.();
  await act(() => reconnect(CLOUD));
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({
    initialMessage: { text: "First message" },
    modelSelection: OWN_DEFAULT,
  });
});

it("with no model picked, a LibraOS default still goes along to a LibraOS Cloud workspace", async () => {
  using _environment = workspaceOnOwnGateway({ listed: false });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.giveKey = () => {
    hiddenProviders.set(CLOUD, ["gw-workspace-claude"]);
    machines.drop.get(CLOUD)?.();
  };
  const draftId = newDraft("libraos-default");
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);
  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: FABLE });
});

const LIBRAOS_CLOUD = EnvironmentId.make("environment-libraos-cloud");

/** Engine's answers as this test has them now, as Settings reads them after a change. */
const readEngineAgain = () =>
  act(() => {
    const target = { environmentId: ENVIRONMENT_ID, input: {} };
    appAtomRegistry.refresh(agentdEnvironment.workspaces(target));
    appAtomRegistry.refresh(agentdEnvironment.workspaceDefaults(target));
  });

/** What this computer kept of Cloud when it last used LibraOS Cloud's workspace. */
const rememberLibraosCloud = () => {
  markCloudMachine(LIBRAOS_CLOUD, "cloud");
  localStorage.setItem(
    "libraos:run-on-cloud:v1",
    JSON.stringify({ [ACCOUNT]: { perDay: 2, perMonth: 20, workspace: "cloud" } }),
  );
};

it("with an own gateway set, Run on Cloud opens a workspace there and leaves the remembered LibraOS Cloud one saved (core#2145)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, { newOnes: "gateway", state: "saved" });
  const draftId = newDraft("own-gateway-beside-libraos-cloud");
  await using _app = await mount(draftId);
  await readEngineAgain();
  await using _old = await addMachine(LIBRAOS_CLOUD, "LibraOS sandbox");
  rememberLibraosCloud();
  await using machine = await freshCloudMachine(true);
  const labels = () => [LIBRAOS_CLOUD, CLOUD].map((id) => readEnvironment(id)?.label);
  // It was Cloud before the gateway was set; Cloud is no machine here until one opens there.
  await vi.waitFor(() => expect(labels()[0]).toBe("cloud"));

  await act(() => chooseCloud(draftId, ACCOUNT));
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.opens).toMatchObject([{ name: "cloud-2", action: "open" }]);
  expect(cloud.actions).not.toContain("wake");
  expect(cloud.launches[0]).toMatchObject({ modelSelection: OWN_DEFAULT });
  await vi.waitFor(() => expect(labels()).toEqual(["cloud", "Cloud"]));

  // Removing the gateway's key brings LibraOS Cloud's workspace back as Cloud.
  cloud.control.newOnes = "here";
  await readEngineAgain();
  await vi.waitFor(() => expect(labels()).toEqual(["Cloud", "cloud-2"]));
});

it("keeps the draft and says why when where new workspaces open can't be read; nothing is woken or opened (core#2145)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, { newOnes: "unread", state: "saved" });
  const draftId = newDraft("own-gateway-unread");
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);

  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText(/couldn’t say where new cloud workspaces open.*Settings → Workspaces/))
    .toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.actions).toEqual([]);

  // Retry asks again.
  cloud.control.newOnes = "gateway";
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await machine.created;
  await vi.waitFor(() => expect(cloud.opens).toMatchObject([{ name: "cloud-2" }]));
  expect(cloud.actions).toEqual(["open"]);
  expect(cloud.launches).toHaveLength(0);
});

/** The desktop app, where Cloud can be run on; set once the app is up, as its shell reads it. */
const desktopApp = () =>
  stubGlobal(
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

/**
 * Signed in to an Enterprise account. `gateway.setUp` says where its company gateway stands on this
 * computer; without `gateway` the account is on none.
 */
async function enterpriseDraft(
  name: string,
  gateway: Pick<LibraosCompanyGateway, "setUp"> | null,
  /** LibraOS says where the account stands once this is done. */
  answered: Promise<void> = Promise.resolve(),
  more: {
    /** What the plans said, when not Enterprise. */
    readonly plans?: Pick<LibraosGatewayStatus, "enterprise" | "enterpriseUnread">;
    readonly projectId?: ProjectId;
    readonly loadBalancing?: boolean;
  } = {},
) {
  await using app = new AsyncDisposableStack();
  const router = await openApp(newDraft(`${name}-before`, HOME), app);
  const readAgain = () =>
    act(() => {
      appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
      appAtomRegistry.refresh(libraosGatewayQueries.credits(ENVIRONMENT_ID));
    });
  const stack = app.use(new DisposableStack());
  stack.use(desktopApp());
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.succeed({
        connected: true,
        models: [],
        agentd: null,
        account: { email: ACCOUNT, workspace: "Acme" },
        enterprise: true,
        ...more.plans,
        signIn: null,
        notice: null,
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayCredits, () =>
      Effect.map(
        Effect.promise(() => answered),
        () => ({
          member: true,
          admin: { name: null, email: null },
          plan: { name: "Enterprise", memberLimit: null },
          route: null,
          ...(gateway === null
            ? {}
            : {
                gateway: {
                  url: "https://gateway.example.com",
                  message: "Model use for your team is on your company gateway.",
                  workspaceLimits: { perDay: 50, perMonth: 400 },
                  ...gateway,
                },
              }),
        }),
      ),
    ),
  );
  stack.defer(() => {
    useRunOnStore.setState({ choices: {} });
    localStorage.removeItem("libraos:run-on-choices:v1");
    localStorage.removeItem("libraos:company-gateway:v1");
  });
  app.defer(async () => {
    stack.dispose();
    await readAgain();
  });
  await readAgain();
  // Opened now, as the chat reads what app it is in when it is drawn.
  const draftId = newDraft(name, more.projectId);
  if (more.loadBalancing)
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      loadBalancingEnabled: true,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
  await act(() => router.navigate({ to: "/draft/$draftId", params: { draftId } }));
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const opened = app.move();
  return { draftId, [Symbol.asyncDispose]: () => opened.disposeAsync() };
}

const COMPANY_LIMITS = [
  { per: "day", usd: 50 },
  { per: "month", usd: 400 },
];

it("the first message after an Enterprise sign-in waits for the company gateway, then goes to Cloud with its limits and no price to confirm (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const gateway: { setUp: NonNullable<LibraosCompanyGateway["setUp"]> } = { setUp: "pending" };
  await using _draft = await enterpriseDraft("company-first-message", gateway);
  await using machine = await freshCloudMachine(true);

  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("Setting up your company gateway on this computer…"))
    .toBeVisible();
  expect(cloud.actions).toEqual([]);
  expect(cloud.launches).toHaveLength(0);

  // The server has set the key in LibraOS Engine.
  cloud.control.newOnes = "gateway";
  gateway.setUp = "here";
  const project = await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({
    initialMessage: { text: "First message" },
    modelSelection: OWN_DEFAULT,
  });
  expect(JSON.stringify(cloud.launches[0])).toContain(project.id);
  expect(cloud.opens).toMatchObject([{ action: "open", limits: COMPANY_LIMITS }]);
  expect(useRunOnStore.getState().confirming).toBeNull();
});

it("says why when LibraOS Engine can't take the company gateway, and sends nothing from this computer (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  // Set up as far as LibraOS says, while Engine still opens workspaces on LibraOS Cloud.
  await using _draft = await enterpriseDraft("company-not-in-engine", { setUp: "here" });
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText(/Your company gateway isn’t set up on this computer yet/))
    .toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.actions).toEqual([]);
  expect(cloud.launches).toHaveLength(0);
});

it("a chat for the company gateway goes out though this computer has no model to run it, once LibraOS says where it runs (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  hiddenProviders.set(ENVIRONMENT_ID, ["codex", "libraosClaude", "gw-workspace-claude"]);
  const answered = Promise.withResolvers<void>();
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.newOnes = "gateway";
  await using _draft = await enterpriseDraft(
    "company-no-models-here",
    { setUp: "here" },
    answered.promise,
  );
  await using machine = await freshCloudMachine(true);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Asking LibraOS where your chats run…")).toBeVisible();
  expect(cloud.launches).toHaveLength(0);
  answered.resolve();
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: OWN_DEFAULT });
});

it("a chat the person put on this computer stays there, and is remembered (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.newOnes = "gateway";
  await using draft = await enterpriseDraft("company-chosen-here", { setUp: "here" });
  // The wide strip has its own Run on; the page keeps its size for the tests after this one.
  const { innerWidth, innerHeight } = window;
  await page.viewport(1400, 900);
  await page.getByRole("button", { name: "Run on" }).click();
  await expect
    .element(page.getByRole("menuitemradio", { name: "Cloud", exact: true }))
    .toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: /^Local/ }).click();
  await page.viewport(innerWidth, innerHeight);
  expect(localStorage.getItem("libraos:run-on-choices:v1")).toContain(draft.draftId);
  await type("Stay here");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(JSON.stringify(cloud.launches[0])).toContain(PROJECT_ID);
  expect(cloud.actions).toEqual([]);
});

it("an Enterprise account on no company gateway sends from this computer, as before (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  await using _draft = await enterpriseDraft("enterprise-without-gateway", null);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: FABLE });
  expect(JSON.stringify(cloud.launches[0])).toContain(PROJECT_ID);
  expect(cloud.actions).toEqual([]);
});

/** As a person's first choice of Cloud: from the menu, then its price and limits. */
async function chooseCloudInRunOn() {
  const { innerWidth, innerHeight } = window;
  await page.viewport(1400, 900);
  await page.getByRole("button", { name: "Run on" }).click();
  await page.getByRole("menuitemradio", { name: "Cloud", exact: true }).click();
  await expect
    .element(page.getByText("The workspace costs $0.15 an hour while it runs."))
    .toBeVisible();
  await page.getByRole("button", { name: "Use Cloud" }).click();
  await expect.element(page.getByRole("button", { name: "Run on" })).toHaveTextContent("Cloud");
  await page.viewport(innerWidth, innerHeight);
}

/** A new chat on Cloud with no workspace yet, whose Send waits for Engine's agreement. */
async function sendNeedingAgreement(name: string, on: "company gateway" | "LibraOS Cloud") {
  await using stack = new AsyncDisposableStack();
  stack.use(workspaceOnOwnGateway({ listed: true }));
  const cloud = stack.use(cloudWorkspace(Promise.resolve(), CLOUD));
  cloud.control.none = true;
  cloud.control.agreement = null;
  if (on === "company gateway") {
    cloud.control.newOnes = "gateway";
    stack.use(await enterpriseDraft(name, { setUp: "here" }));
  } else {
    // The person's own account, which confirms the price: one whose role isn't known sees none.
    stack.use(
      answerRpc(WS_METHODS.libraosGatewayCredits, () =>
        Effect.succeed({
          availableUsd: 10,
          heldUsd: 0,
          enforced: true,
          amountsUsd: [],
          creditsUrl: "https://console.libraos.com/credits",
          plan: null,
          route: null,
        }),
      ),
    );
    const router = await openApp(newDraft(`${name}-before`, HOME), stack);
    await act(() => appAtomRegistry.refresh(libraosGatewayQueries.credits(ENVIRONMENT_ID)));
    stack.use(desktopApp());
    const draftId = newDraft(name);
    await act(() => router.navigate({ to: "/draft/$draftId", params: { draftId } }));
    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    await chooseCloudInRunOn();
  }
  stack.use(await freshCloudMachine(true));
  const send = async (text: string) => {
    await type(text);
    await userEvent.keyboard("{Enter}");
  };
  const opened = stack.move();
  return { cloud, send, [Symbol.asyncDispose]: () => opened.disposeAsync() };
}

const agreementText = () => page.getByRole("document", { name: /End User Agreement/ });
const acceptButton = () => page.getByRole("button", { name: "Accept and continue" });
const expectNoCommands = () =>
  expect(document.body.textContent).not.toMatch(/libraos-(core|engine)|--accept|[0-9a-f]{64}/i);

it.for(["company gateway", "LibraOS Cloud"] as const)(
  "a Send to the %s shows the agreement it needs before a workspace is opened, and goes out once after Accept (core#2161)",
  async (on) => {
    await using chat = await sendNeedingAgreement(`agreement-${on.replace(" ", "-")}`, on);
    const { cloud } = chat;
    await chat.send("First message");
    await expect.element(agreementText().getByText(/^Version 3\.5 of/)).toBeVisible();
    expectNoCommands();
    // The Enter that sent the message, held or pressed again, is no click on Accept.
    await userEvent.keyboard("{Enter}");
    await expect.element(agreementText()).toBeVisible();
    expect(composerText()).toBe("First message");
    expect(cloud.actions).toEqual([]);
    expect(cloud.accepts).toEqual([]);

    await userEvent.dblClick(acceptButton());
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({ initialMessage: { text: "First message" } });
    expect(cloud.accepts).toEqual([AGREEMENT.sha256]);
    expect(cloud.opens).toHaveLength(1);
    expect(useRunOnStore.getState()).toMatchObject({ progress: {}, resend: null });
    expect(cloud.launches).toHaveLength(1);
  },
);

it("Not now accepts nothing and keeps the message, with a button that opens a newer agreement again (core#2161)", async () => {
  await using chat = await sendNeedingAgreement("agreement-declined", "company gateway");
  const { cloud } = chat;
  cloud.control.agreement = "3.4";
  await chat.send("First message");
  await expect.element(agreementText()).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect.element(agreementText()).not.toBeInTheDocument();
  await expect
    .element(page.getByText("Not sent: Cloud needs you to accept the LibraOS Engine agreement"))
    .toBeVisible();
  expectNoCommands();
  expect(composerText()).toBe("First message");
  expect(cloud.accepts).toEqual([]);
  expect(cloud.actions).toEqual([]);

  // An edited message goes out as sent again, not as it was.
  await chat.send(", edited");
  await expect.element(agreementText()).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect.element(agreementText()).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Read the agreement" }).click();
  await acceptButton().click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ initialMessage: { text: "First message, edited" } });
  expect(cloud.accepts).toEqual([AGREEMENT.sha256]);
  expect(cloud.opens).toHaveLength(1);
});

it("an acceptance LibraOS Engine doesn't record opens and sends nothing, and can be tried again (core#2161)", async () => {
  await using chat = await sendNeedingAgreement("agreement-not-recorded", "company gateway");
  const { cloud } = chat;
  cloud.control.acceptFails = true;
  await chat.send("First message");
  await acceptButton().click();
  await expect.element(page.getByText(/^Your acceptance couldn’t be saved/)).toBeVisible();
  expectNoCommands();
  expect(cloud.actions).toEqual([]);
  expect(cloud.launches).toHaveLength(0);
  cloud.control.acceptFails = false;
  await acceptButton().click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.opens).toHaveLength(1);
});

it("asks for the agreement too when LibraOS Engine names it only as it opens a workspace (core#2161)", async () => {
  await using chat = await sendNeedingAgreement("agreement-at-open", "LibraOS Cloud");
  const { cloud } = chat;
  cloud.control.agreementAtOpen = true;
  await chat.send("First message");
  await expect.element(agreementText()).toBeVisible();
  expectNoCommands();
  expect(cloud.opens).toHaveLength(0);
  await acceptButton().click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.opens).toHaveLength(1);
});

it("a chat moved to another project while the agreement waits opens nothing until it is sent again (core#2161)", async () => {
  await using chat = await sendNeedingAgreement("agreement-moved", "LibraOS Cloud");
  const { cloud } = chat;
  await chat.send("First message");
  await page.getByRole("button", { name: "Not now" }).click();
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(DraftId.make("agreement-moved"), {
      projectRef: scopeProjectRef(ENVIRONMENT_ID, HOME),
    }),
  );
  await page.getByRole("button", { name: "Read the agreement" }).click();
  await acceptButton().click();
  await vi.waitFor(() => expect(useRunOnStore.getState().progress).toEqual({}));
  expect(cloud.accepts).toHaveLength(1);
  expect(cloud.actions).toEqual([]);
  expect(composerText()).toBe("First message");
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.opens).toHaveLength(1);
});

it("a No project chat sent to the company gateway stays one there (core#2165)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true, scratch: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.newOnes = "gateway";
  await using _draft = await enterpriseDraft("company-no-project", { setUp: "here" });
  await using machine = await freshCloudMachine(true);
  const noProject = { ...readProject(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID))! };
  const there = ProjectId.make("project-no-project-there");
  using _scratch = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
    Effect.promise(() => machine.publish({ ...noProject, id: there })).pipe(
      Effect.as({ projectId: there }),
    ),
  );
  await type("Just a question");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(JSON.stringify(cloud.launches[0])).toContain(there);
  expect(
    sidebarTabForProject(
      readProject(scopeProjectRef(CLOUD, there)),
      readEnvironment(CLOUD)?.serverConfig?.scratchWorkspaceRoot,
    ),
  ).toBe("chat");
});

it.for([
  ["didn't say Enterprise", { enterprise: false, enterpriseUnread: false }],
  ["couldn't be read", { enterprise: false, enterpriseUnread: true }],
] as const)(
  "a chat goes to the company gateway LibraOS names though the plans %s (core#2165)",
  async ([, plans]) => {
    using _environment = workspaceOnOwnGateway({ listed: true });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    cloud.control.newOnes = "gateway";
    const answered = Promise.withResolvers<void>();
    await using _draft = await enterpriseDraft(
      `company-plans-${plans.enterpriseUnread ? "unread" : "wrong"}`,
      { setUp: "here" },
      answered.promise,
      { plans },
    );
    await using _machine = await freshCloudMachine(true);
    if (!plans.enterpriseUnread) {
      answered.resolve();
      await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
    }
    await type("First message");
    await userEvent.keyboard("{Enter}");
    if (plans.enterpriseUnread) {
      await expect.element(page.getByText("Asking LibraOS where your chats run…")).toBeVisible();
      expect(cloud.launches).toHaveLength(0);
      answered.resolve();
    }
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.opens).toMatchObject([{ limits: COMPANY_LIMITS }]);
  },
);

it("opens, wakes and sends nothing on another gateway than the company's (core#2165)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, {
    newOnes: "gateway",
    ownGateway: true,
    state: "saved",
    address: "https://personal.example.com",
  });
  await using _draft = await enterpriseDraft("company-other-gateway", { setUp: "here" });
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText(/is set to another gateway than your company’s/))
    .toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.actions).toEqual([]);
  expect(cloud.launches).toHaveLength(0);
});

it.for(["company gateway", "LibraOS Cloud"] as const)(
  "Cloud chosen before LibraOS answered waits for whose limits it gets: %s (core#2165)",
  async (on) => {
    const company = on === "company gateway";
    using _environment = workspaceOnOwnGateway({ listed: company });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    cloud.control.none = true;
    if (company) cloud.control.newOnes = "gateway";
    const answered = Promise.withResolvers<void>();
    await using draft = await enterpriseDraft(
      `cloud-chosen-early-${company}`,
      company ? { setUp: "here" } : null,
      answered.promise,
    );
    await using _machine = await freshCloudMachine(true);
    await vi.waitFor(() => expect(readCompanyCloud().state).toBe("unread"));
    // A person's own limits from before confirm nothing for the company's, nor stand in for them.
    if (company)
      localStorage.setItem(
        "libraos:run-on-cloud:v1",
        JSON.stringify({ [ACCOUNT]: { perDay: 2, perMonth: 20 } }),
      );
    await act(() => chooseCloud(draft.draftId, ACCOUNT));
    expect(useRunOnStore.getState().confirming).toBeNull();
    await type("On Cloud, please");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Asking LibraOS where your chats run…")).toBeVisible();
    expect(cloud.opens).toEqual([]);
    answered.resolve();
    if (company) {
      await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
      expect(cloud.opens).toMatchObject([{ limits: COMPANY_LIMITS }]);
      return;
    }
    // Their own Cloud has a price they never saw: nothing goes out before they confirm it.
    await expect.element(page.getByText("Run threads in the cloud")).toBeVisible();
    expect(cloud.opens).toEqual([]);
    expect(cloud.launches).toHaveLength(0);
    await page.getByRole("button", { name: "Use Cloud" }).click();
    expect(composerText()).toBe("On Cloud, please");
    await userEvent.click(page.getByTestId("composer-editor"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(cloud.opens).toMatchObject([
        {
          limits: [
            { per: "day", usd: 2 },
            { per: "month", usd: 20 },
          ],
        },
      ]),
    );
  },
);

it("a chat sent as the person signs in again waits, though there was no gateway before (core#2165)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.newOnes = "gateway";
  localStorage.setItem(
    "libraos:company-gateway:v1",
    JSON.stringify({ [`company-gateway\n${ACCOUNT}\nAcme`]: null }),
  );
  const answered = Promise.withResolvers<void>();
  await using _draft = await enterpriseDraft(
    "company-signed-in-again",
    { setUp: "here" },
    answered.promise,
  );
  await using _machine = await freshCloudMachine(true);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("Asking LibraOS where your chats run…")).toBeVisible();
  expect(cloud.launches).toHaveLength(0);
  answered.resolve();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.opens).toMatchObject([{ limits: COMPANY_LIMITS }]);
});

it("asks LibraOS again only after a wait while the gateway is being set up (core#2165)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using _cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  await using _draft = await enterpriseDraft("company-polled", { setUp: "pending" });
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("pending"));
  using timeouts = vi.spyOn(window, "setTimeout");
  // The page behind it sets timers of its own, so only the one set right after an ask counts.
  const timersAtAsk: number[] = [];
  await settleCompanyCloud(
    () => timersAtAsk.push(timeouts.mock.calls.length),
    () => timersAtAsk.length < 2,
  );
  expect(timersAtAsk).toHaveLength(2);
  expect(timeouts.mock.calls[timersAtAsk[1]!]?.[1]).toBe(2_000);
});

it("a Send that waited at the agreement asks for new terms once the company gateway is gone (core#2165)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, { none: true, agreement: null, newOnes: "gateway" });
  const gateway: { setUp?: "here" } = { setUp: "here" };
  await using _draft = await enterpriseDraft("agreement-gateway-gone", gateway);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await page.getByRole("button", { name: "Not now" }).click();
  // Removed in Settings meanwhile: workspaces open on the person's own LibraOS Cloud now.
  delete gateway.setUp;
  cloud.control.newOnes = "here";
  await page.getByRole("button", { name: "Read the agreement" }).click();
  await acceptButton().click();
  await expect.element(page.getByText("Run threads in the cloud")).toBeVisible();
  expect(cloud.accepts).toHaveLength(1);
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByText(/changed while it waited for you/)).toBeVisible();
  await expect
    .element(page.getByText("Couldn’t start the thread in your cloud workspace"))
    .toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.opens).toEqual([]);
  expect(cloud.launches).toHaveLength(0);
});

it("an empty agreement can't be accepted, only read again (core#2165)", async () => {
  await using chat = await sendNeedingAgreement("agreement-empty", "company gateway");
  let text = " ";
  using _blank = answerRpc(WS_METHODS.agentdEula, () =>
    Effect.sync(() => ({ ...AGREEMENT, text })),
  );
  await act(() =>
    appAtomRegistry.refresh(agentdEnvironment.eula({ environmentId: ENVIRONMENT_ID, input: {} })),
  );
  await chat.send("First message");
  await expect
    .element(page.getByText("Couldn’t read the agreement from LibraOS Engine."))
    .toBeVisible();
  await expect.element(acceptButton()).not.toBeInTheDocument();
  text = AGREEMENT.text;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.element(agreementText().getByText(/^Version 3\.5 of/)).toBeVisible();
  await expect.element(acceptButton()).toBeEnabled();
  expect(chat.cloud.accepts).toEqual([]);
});

it("a draft discarded at the agreement ends its wait (core#2165)", async () => {
  await using chat = await sendNeedingAgreement("agreement-discarded", "company gateway");
  await chat.send("First message");
  await page.getByRole("button", { name: "Not now" }).click();
  const draftId = DraftId.make("agreement-discarded");
  expect(useRunOnStore.getState().progress[draftId]).toBeDefined();
  await act(() => useComposerDraftStore.getState().clearDraftThread(draftId));
  expect(useRunOnStore.getState().progress[draftId]).toBeUndefined();
  expect(chat.cloud.actions).toEqual([]);
});
