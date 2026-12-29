import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import {
  ConnectionTransientError,
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  BearerConnectionTarget,
} from "@t3tools/client-runtime/connection";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AgentdCommandError,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceError,
} from "@t3tools/contracts/agentd";
import { AgentdFolderSyncError } from "@t3tools/contracts/agentdFolderSync";
import { EnvironmentId, MessageId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  type LibraosCompanyGateway,
  LibraosGatewayError,
  type LibraosGatewayStatus,
} from "@t3tools/contracts/libraosGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import {
  type OrchestrationV2ShellStreamItem,
  ORCHESTRATION_V2_WS_METHODS,
} from "@t3tools/contracts/orchestrationV2";
import { ThreadHandoffError } from "@t3tools/contracts/peerLink";
import type { ProjectMutation } from "@t3tools/contracts/project";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; importing it here
// keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, subscribeMovedComposerDrafts, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { environmentCatalog } from "~/connection/catalog";
import { agentdEnvironment } from "~/lib/agentdState";
import { libraosGatewayQueries, libraosTeamCommands } from "~/lib/libraosGatewayState";
import { getRouter } from "~/router";
import { AppAtomRegistryProvider, appAtomRegistry } from "~/rpc/atomRegistry";
import { readProject, readThreadShell } from "~/state/entities";
import { readEnvironment, readEnvironmentProviders } from "~/state/environments";
import {
  CLAUDE_PROVIDER,
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  findRemote,
  installFakeEnvironment,
  replaceProject,
  setThreadBusy,
  setThreadHandoff,
  threadWithHistory,
  type FakeDriver,
  publishFolderSyncs,
} from "../../test/fakeEnvironment";
import { fakeFolderSync, folderState } from "../../test/fakeFolderSync";
import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { draftFanoutSelectionsAtom } from "./chat/chatViewSend";
import {
  chooseCloud,
  confirmCloud,
  goOn,
  leaveFilesHere,
  setRunOnTarget,
  useRunOnStore,
  writeCloudAccount,
} from "./agentd/cloudRun";
import { CloudAccountKeeper, isInDoubt } from "./agentd/cloudAccounts";
import { FolderCloudSettings } from "./agentd/FolderCloudSettings";
import { readCloudFiles } from "./agentd/cloudFiles";
import { CloudGatewayKeeper, useCloudGatewayStore } from "./agentd/cloudGateway";
import {
  forgetCloudMachine,
  machineWorkspacesAtom,
  markCloudMachine,
} from "./agentd/cloudMachines";
import { reconnect, useCloudWakeStore, watchQueuedSend } from "./agentd/cloudWake";
import { readCompanyCloud, settleCompanyCloud } from "./agentd/companyCloud";
import { companyAccount } from "./agentd/companyCloud.logic";
import { readModelsOffOn } from "./agentd/localModels";
import { cancelCloudSwitch, openCloudSwitch, useCloudSwitchStore } from "./agentd/cloudSwitch";
import { renewOwnGatewayKey } from "./agentd/ownGatewayDefault";
import { sidebarTabForProject } from "~/sidebarTabStore";
import { threadHandoffDialog } from "~/state/threadHandoff";
import { environmentThreadShells } from "~/state/threads";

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

// Whose subscription a machine's own Claude Code and Codex are signed in to, by environment id.
const subscriptions = vi.hoisted(() => new Map<string, string>());

// Provider instances a machine lists as unavailable, as while it loads them on startup.
const loadingProviders = vi.hoisted(() => new Map<string, ReadonlyArray<string>>());
// The server version a machine runs, when it is one from before files went along (core#2177).
const olderServers = vi.hoisted(() => new Map<string, string>());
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
                environment: {
                  ...config.environment,
                  environmentId,
                  label,
                  ...(olderServers.has(environmentId)
                    ? { serverVersion: olderServers.get(environmentId)! }
                    : {
                        capabilities: {
                          ...config.environment.capabilities,
                          threadImportFiles: true,
                        },
                      }),
                },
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
                      ? {
                          ...provider,
                          enabled: false,
                          availability: "unavailable" as const,
                          status: "error" as const,
                          models: [],
                        }
                      : provider,
                  )
                  .map((provider) =>
                    subscriptions.has(environmentId) &&
                    ["claudeAgent", "codex"].includes(provider.instanceId)
                      ? {
                          ...provider,
                          auth: {
                            status: "authenticated" as const,
                            email: subscriptions.get(environmentId)!,
                          },
                          setup: { canAuthenticate: true, canInstall: false },
                        }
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
/** The remote of `PROJECT_ID` where a new chat is for the company's Cloud, its default there. */
const RENDER_REMOTE = {
  canonicalKey: "github.com/alice/render",
  locator: {
    source: "git-remote",
    remoteName: "origin",
    remoteUrl: "https://github.com/alice/render.git",
  },
} as const;
/** Folders whose server hasn't looked for a Git remote yet, until `findRemote`. */
const DOCUMENTS = {
  "a remote": { id: ProjectId.make("project-documents"), title: "documents" },
  none: { id: ProjectId.make("project-letters"), title: "letters" },
} as const;
/** One the workspace has no copy of yet; its checkout there is the folder the title names. */
const PRIVATE = {
  id: ProjectId.make("project-private"),
  title: "home/src/private",
  repositoryIdentity: {
    canonicalKey: "",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/alice/private.git",
    },
  },
} as const;
/** Its copy in a workspace whose server never told this app the Git remote. */
const PRIVATE_COPY = { id: ProjectId.make("project-private-copy"), title: PRIVATE.title };
/** Two forks of one repository, by their owners. */
const forkOf = (owner: string) => ({
  id: ProjectId.make(`project-fork-${owner}`),
  title: `${owner}/fork`,
  repositoryIdentity: {
    canonicalKey: "github.com/central/fork",
    locator: {
      source: "git-remote" as const,
      remoteName: "upstream",
      remoteUrl: "https://github.com/central/fork.git",
    },
    origin: {
      canonicalKey: `github.com/${owner}/fork`,
      remoteUrl: `https://github.com/${owner}/fork.git`,
    },
  },
});
const BOBS_FORK = forkOf("bob");
const ALICES_FORK = forkOf("alice");
const CHECKOUTS_KEY = "libraos:cloud-checkouts:v1";
/** This app had the first workspace check `PRIVATE_COPY` out. */
const checkedOutCopy = () =>
  localStorage.setItem(
    CHECKOUTS_KEY,
    JSON.stringify({ [`${CLOUD}:${PRIVATE_COPY.id}`]: "alice/private" }),
  );
const ACCOUNT = "me@example.com";
const AGREEMENT = {
  version: "3.5",
  text: "# End User Agreement\n\nVersion 3.5 of November 13, 2026.\n\nYou may use LibraOS Engine.",
  sha256: "a".repeat(64),
};
const ENGINE_REFUSAL =
  "accept this release's agreement on this device first (libraos-core eula, then libraos-core eula --accept DIGEST)";

const ENGINE_OLDER = {
  kind: "error",
  error: { code: "engine_older", message: "Update LibraOS Engine." },
} as const;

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
    newOnes: "here" as "here" | "gateway" | "unread" | "nowhere",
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
    /** Why the gateway doesn't let the workspace wake, in its own words. */
    wakeRefused: null as string | null,
    /** What GitHub refuses the workspace. */
    github: null as "github_sign_in_needed" | "github_no_access" | null,
    /** Engine's list says the workspace was opened on the person's own gateway (core#2138). */
    ownGateway: false,
    /** What the app's ask for the workspace's LibraOS key answers: `workspace` on its own gateway. */
    gateway: "given" as "given" | "workspace",
    /** Engine's answer to the app's ask for the workspace's LibraOS key waits for this. */
    keyAsked: Promise.resolve(),
    /** What giving the key does to the machine, as its server starting again with the agents. */
    giveKey: () => {},
    /** Engine's answer to a new key for its own gateway; one older than the command by default. */
    renewKey: (): AgentdWorkspaceActionResult => ENGINE_OLDER,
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
              provider: opensOnGateway() || control.newOnes === "nowhere" ? "gateway" : "cloud",
              credential: opensOnGateway()
                ? "key_file"
                : control.newOnes === "nowhere"
                  ? "none"
                  : "account",
              gateway: control.newOnes === "nowhere" ? null : control.address,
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
        if (input.action === "renewKey") return control.renewKey();
        if (input.action === "wake" && control.wakeRefused !== null)
          return { kind: "error", error: { code: "limit_reached", message: control.wakeRefused } };
        if (input.action === "wake") {
          control.state = "running";
          machines.offline.delete(machine);
        }
        if (input.action === "checkout" && control.github !== null)
          return { kind: "error", error: { code: control.github, message: "Engine's words" } };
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
    // As another tab's change: what the last chat ran on isn't the next test's default.
    window.dispatchEvent(new StorageEvent("storage", { key: "libraos:run-on-cloud:v1" }));
    // A later test's machine at the same id is no Cloud workspace unless it says so.
    forgetCloudMachine("cloud");
    forgetCloudMachine("cloud-2");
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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

// Early too: its chat is on a project added later.
it.for(["served", "not all served"] as const)(
  "several LibraOS models at once go to the company gateway as the same ones: %s (core#2179)",
  async (on) => {
    const served = on === "served";
    const name = `company-several-${served}`;
    const picked = [OPUS, served ? ASTRA : { ...ASTRA, model: "gpt-5.4" }];
    using _status = answerRpc(WS_METHODS.subscribeVcsStatus, () =>
      Stream.concat(
        Stream.make({
          _tag: "snapshot",
          local: {
            isRepo: true,
            hasPrimaryRemote: false,
            isDefaultRef: true,
            refName: "main",
            hasWorkingTreeChanges: false,
            workingTree: { files: [], insertions: 0, deletions: 0 },
          },
          remote: null,
        }),
        Stream.never,
      ),
    );
    using _layout = answerRpc(WS_METHODS.workspaceLayoutCommands, () =>
      Effect.succeed({ commands: [] }),
    );
    await using chat = await companyDraft(name, "none", { projectId: WIDGET.id, several: true });
    await act(() =>
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(chat.draftId, { envMode: "worktree", branch: "main" }),
    );
    await act(() => appAtomRegistry.set(fanoutOf(ENVIRONMENT_ID, name), picked));
    await chat.send("First message");
    if (!served) {
      await expect
        .element(page.getByText("Your company gateway doesn’t have GPT-5.4"))
        .toBeVisible();
      expect(composerText()).toBe("First message");
      expect(chat.cloud.launches).toHaveLength(0);
      return;
    }
    await vi.waitFor(() => expect(chat.cloud.launches).toHaveLength(2));
    expect(
      chat.cloud.launches.map((launch) => (launch as { modelSelection: unknown }).modelSelection),
    ).toMatchObject([OPUS_THERE, ASTRA_THERE]);
  },
);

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

// A company gateway that also has the model this computer shows by default.
const FABLE_THERE = { ...OWN_DEFAULT, model: FABLE.model };
const COMPANY = [
  {
    ...WORKSPACE_CLAUDE,
    models: [...WORKSPACE_CLAUDE.models, { ...LIBRAOS_CLAUDE.models[0]!, isCustom: true }],
  },
];

interface Agent {
  readonly instanceId: string;
  readonly driver: string;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string }>;
}

/**
 * This computer's new threads start with a LibraOS model; the workspace takes its models from the
 * person's own gateway (core#2138), whose agent it lists at once or only with `arrive`.
 */
function workspaceOnOwnGateway({
  listed,
  scratch = false,
  here = [CODEX_PROVIDER, LIBRAOS_CLAUDE],
  there,
  remote = there !== undefined && !scratch,
  unread,
  several = false,
  more = [],
}: {
  readonly listed: boolean;
  /** The draft's project is each machine's No project folder. */
  readonly scratch?: boolean;
  /** This computer's agents, and those of the workspace's gateway. */
  readonly here?: ReadonlyArray<Agent>;
  readonly there?: ReadonlyArray<Agent>;
  /** The draft's project has a Git remote, as Cloud needs to get its files (core#2183). */
  readonly remote?: boolean;
  /** One more project, whose server hasn't looked yet whether it has one. */
  readonly unread?: Pick<OrchestrationProjectShell, "id" | "title"> | undefined;
  /** Machines prepare worktrees, so a new chat can go to several models at once. */
  readonly several?: boolean;
  /** Projects that every machine has too. */
  readonly more?: ReadonlyArray<Pick<OrchestrationProjectShell, "id" | "title">>;
}) {
  const libraos = here.map((each) => each.instanceId).filter((id) => id.startsWith("libraos"));
  const agentsThere = there ?? [WORKSPACE_CLAUDE];
  const gateway = agentsThere.map((each) => each.instanceId);
  const environment = installFakeEnvironment([], {
    extraProjects: [{ id: HOME, title: "home" }, WIDGET, ...more, ...(unread ? [unread] : [])],
    ...(remote ? { repositoryIdentity: RENDER_REMOTE } : {}),
    ...(unread ? { unreadFolder: unread.id } : {}),
    ...(scratch ? { scratchWorkspaceRoot: "/workspace/render" } : {}),
    capabilities: { requiredWorktreeBootstrap: several },
    providers: [...here, ...agentsThere],
    settings: {
      defaultModelSelection: FABLE,
      // The address of the company gateway in `enterpriseDraft`: without such an account, it is one
      // the person set up.
      customGateways: [
        { id: "workspace", name: "Acme", url: "https://gateway.example.com", format: "both" },
      ],
      providerInstances: Object.fromEntries([
        ...here.map(({ instanceId, driver }) => [instanceId, { driver, enabled: true }]),
        // As its server keeps a gateway's models.
        ...agentsThere.map(({ instanceId, driver, models }) => [
          instanceId,
          { driver, enabled: true, config: { customModels: models } },
        ]),
      ]),
    },
  });
  hiddenProviders.set(ENVIRONMENT_ID, gateway);
  const arrive = () => {
    hiddenProviders.set(CLOUD, libraos);
    defaultModels.set(CLOUD, OWN_DEFAULT);
    machines.drop.get(CLOUD)?.();
  };
  if (listed) arrive();
  else {
    hiddenProviders.set(CLOUD, [...libraos, ...gateway]);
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
    expect(pickerLabel()).toContain("Claude Fable 5.2");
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

/** Its key for its own gateway ended, and Engine puts in a new one: the gateway's agents come. */
const keyRenewed = (arrive: () => void) => (): AgentdWorkspaceActionResult => {
  arrive();
  void act(() => reconnect(CLOUD));
  return { kind: "key", renewed: true };
};
const renewals = (cloud: { readonly actions: ReadonlyArray<string> }) =>
  cloud.actions.filter((action) => action === "renewKey").length;

it("a running workspace whose key for its own gateway ended gets a new one, and the Send goes out once (core#2209)", async () => {
  using environment = workspaceOnOwnGateway({ listed: false });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.ownGateway = true;
  cloud.control.renewKey = keyRenewed(environment.arrive);
  const draftId = newDraft("own-gateway-key-ended");
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);
  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: OWN_DEFAULT });
  expect(renewals(cloud)).toBe(1);
  expect(cloud.actions).not.toContain("wake");
});

it("when its gateway's models still don't come, says what to do, and Retry asks for the key again (core#2209)", async () => {
  using environment = workspaceOnOwnGateway({ listed: false });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.ownGateway = true;
  const draftId = newDraft("own-gateway-key-retry");
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);
  await pickCloud(draftId);
  // The wait for the models ends at once.
  const { setTimeout } = window;
  let waits = false;
  using _timeouts = vi
    .spyOn(window, "setTimeout")
    .mockImplementation(((run: () => void, ms?: number) =>
      setTimeout(run, ms === 90_000 && !waits ? 0 : ms)) as typeof window.setTimeout);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await expect
    .element(
      page.getByText(
        /^The models on Cloud haven’t appeared yet\. If Retry doesn’t help, save the workspace on Machines, then wake it\./,
      ),
    )
    .toBeVisible();
  // An Engine without the command is no error of its own.
  expect(page.getByText(ENGINE_OLDER.error.message).elements()).toHaveLength(0);
  expect(renewals(cloud)).toBe(1);
  expect(cloud.launches).toHaveLength(0);

  waits = true;
  cloud.control.renewKey = keyRenewed(environment.arrive);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await vi.waitFor(() => expect(renewals(cloud)).toBe(2));
  await vi.waitFor(() =>
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(CLOUD),
  );
  expect(composerText()).toContain("First message");
});

it("a Send queued on a workspace whose key for its own gateway ended gets it a new one first (core#2209)", async () => {
  using environment = workspaceOnOwnGateway({ listed: false });
  defaultModels.set(CLOUD, FABLE);
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.gateway = "workspace";
  cloud.control.renewKey = keyRenewed(environment.arrive);
  await using _app = await draftOnWorkspace("own-gateway-key-queued");
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: OWN_DEFAULT });
  expect(renewals(cloud)).toBe(1);
});

it("a workspace gets a new key only once LibraOS Engine says that it is theirs (core#2209)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: false });
  defaultModels.set(CLOUD, FABLE);
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  await using _app = await draftOnWorkspace("own-gateway-key-untold");
  cloud.control.listFails = true;
  await readEngineAgain();
  await vi.waitFor(() => expect(isInDoubt(CLOUD)).toBe(true));
  await act(() => renewOwnGatewayKey(CLOUD));
  expect(renewals(cloud)).toBe(0);
  cloud.control.listFails = false;
  await act(() => renewOwnGatewayKey(CLOUD));
  expect(renewals(cloud)).toBe(1);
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

  await pickCloud(draftId);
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
/** The pages the desktop app was asked to open in the browser. */
const openedPages = vi.fn(async (_url: string) => true);
const desktopApp = () =>
  stubGlobal(
    "desktopBridge",
    new Proxy(
      {},
      {
        get(_target, name) {
          if (name === "openExternal") return openedPages;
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
/** What of the company gateway LibraOS answers, which a test can change. */
type GatewayAnswer = {
  -readonly [
    K in "setUp" | "needsSignIn" | "ownChoice" | "usageCounted"
  ]?: LibraosCompanyGateway[K];
} & {
  /** The owner turned off LibraOS models on the team's computers, which stands beside it. */
  localModels?: false;
};

async function enterpriseDraft(
  name: string,
  gateway: GatewayAnswer | null,
  /** LibraOS says where the account stands once this is done, asked for at each read. */
  answered: Promise<void> | (() => Promise<void>) = Promise.resolve(),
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
        Effect.promise(() => (typeof answered === "function" ? answered() : answered)),
        () => ({
          member: true,
          admin: { name: null, email: null },
          plan: { name: "Enterprise", memberLimit: null },
          route: null,
          ...(gateway?.localModels === false ? { localModels: false } : {}),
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
  return { draftId, router, [Symbol.asyncDispose]: () => opened.disposeAsync() };
}

const COMPANY_LIMITS = [
  { per: "day", usd: 50 },
  { per: "month", usd: 400 },
];

it("the first message after an Enterprise sign-in waits for the company gateway, then goes to Cloud with its limits and no price to confirm (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
    modelSelection: FABLE_THERE,
  });
  expect(JSON.stringify(cloud.launches[0])).toContain(project.id);
  expect(cloud.opens).toMatchObject([{ action: "open", limits: COMPANY_LIMITS }]);
  expect(useRunOnStore.getState().confirming).toBeNull();
});

it("says why when LibraOS Engine can't take the company gateway, and sends nothing from this computer (core#2155)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  stack.use(workspaceOnOwnGateway({ listed: true, there: COMPANY }));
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
      projectRef: scopeProjectRef(ENVIRONMENT_ID, WIDGET.id),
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
  using _environment = workspaceOnOwnGateway({ listed: true, scratch: true, there: COMPANY });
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
    using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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

const PERSONAL_GATEWAY = "https://personal.example.com";
const OWN_KEY = { origin: PERSONAL_GATEWAY, change: "cfg-1" };

/** A chat put on Cloud while the person's own choice keeps the company gateway off (core#2211). */
async function ownChoiceChat(name: string, holds: "a key" | "none") {
  await using stack = new AsyncDisposableStack();
  stack.use(workspaceOnOwnGateway({ listed: true, there: COMPANY }));
  const cloud = stack.use(cloudWorkspace(Promise.resolve(), CLOUD));
  cloud.control.none = true;
  Object.assign(cloud.control, { newOnes: "gateway", address: PERSONAL_GATEWAY });
  if (holds === "none") cloud.control.newOnes = "nowhere";
  const gateway: GatewayAnswer = { ownChoice: true };
  const taken: unknown[] = [];
  const server = { refuses: null as AgentdWorkspaceError | null };
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceGatewayKey, (input: unknown) =>
      Effect.sync(() => {
        taken.push(input);
        if (server.refuses !== null) return { kind: "error", error: server.refuses };
        if (holds === "a key" && !("replace" in (input as object)))
          return { kind: "held", key: OWN_KEY };
        Object.assign(cloud.control, {
          newOnes: "gateway",
          address: "https://gateway.example.com",
        });
        delete gateway.ownChoice;
        gateway.setUp = "here";
        return { kind: "done" };
      }),
    ),
  );
  const { draftId } = stack.use(await enterpriseDraft(name, gateway));
  await vi.waitFor(() => expect(readCompanyCloud()).toMatchObject({ ownChoice: true }));
  const machine = stack.use(await freshCloudMachine(true));
  await act(() => chooseCloud(draftId, ACCOUNT));
  // The company sets the limits, so there is no price to confirm yet.
  expect(useRunOnStore.getState().confirming).toBeNull();
  await type("First message");
  await userEvent.keyboard("{Enter}");
  const opened = stack.move();
  return {
    cloud,
    taken,
    server,
    machine,
    draftId,
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}
const companyButton = () => page.getByRole("button", { name: "Use your company gateway" });
const OWN_KEY_SET = "Not sent yet: your own gateway key is set on this computer";

it("a Send on Cloud says that the person's own gateway key is in the way, and goes out on the company gateway once they agreed to lose it (core#2211)", async () => {
  await using chat = await ownChoiceChat("own-key-replaced", "a key");
  const { cloud, taken, server, machine } = chat;
  await expect.element(page.getByText(OWN_KEY_SET)).toBeVisible();
  expect(composerText()).toBe("First message");

  // Asked first, with the gateway named; No changes nothing.
  await companyButton().click();
  await expect.element(page.getByText(/personal\.example\.com/)).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
  const ask = { action: "company" };
  expect(taken).toEqual([ask]);

  // LibraOS Engine refuses: it says so, and the message still waits.
  await companyButton().click();
  await expect.element(page.getByRole("button", { name: "Replace key" })).toBeVisible();
  server.refuses = { code: "failed", message: "A workspace is being opened." };
  await page.getByRole("button", { name: "Replace key" }).click();
  await expect.element(page.getByText(/A workspace is being opened\./)).toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.actions).toEqual([]);

  server.refuses = null;
  await page.getByRole("button", { name: "Replace key" }).click();
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  const yes = { action: "company", replace: OWN_KEY };
  expect(taken).toEqual([ask, ask, yes, yes]);
  expect(cloud.opens).toMatchObject([{ action: "open", limits: COMPANY_LIMITS }]);
  expect(cloud.launches[0]).toMatchObject({ initialMessage: { text: "First message" } });
});

it("that Send can also go to the person's own gateway, whose key stays (core#2211)", async () => {
  await using chat = await ownChoiceChat("own-key-kept", "a key");
  const { cloud, taken, machine } = chat;
  await expect.element(page.getByText(OWN_KEY_SET)).toBeVisible();
  await page.getByRole("button", { name: "Use your own gateway" }).click();
  // Its price and limits are the person's, confirmed as for any other Cloud of theirs.
  await page.getByRole("button", { name: "Use Cloud" }).click();
  expect(composerText()).toBe("First message");
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.opens).toMatchObject([
    {
      action: "open",
      limits: [
        { per: "day", usd: 2 },
        { per: "month", usd: 20 },
      ],
    },
  ]);
  expect(taken).toEqual([]);
});

it("a key set in a terminal since LibraOS was asked is named too, and the next Send asks about it (core#2211)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, { none: true, newOnes: "gateway", address: PERSONAL_GATEWAY });
  const gateway: GatewayAnswer = { setUp: "here" };
  await using _draft = await enterpriseDraft("own-key-in-terminal", gateway);
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
  delete gateway.setUp;
  gateway.ownChoice = true;
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText(/^You set or removed the gateway on this computer yourself/))
    .toBeVisible();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect.element(page.getByText(OWN_KEY_SET)).toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.actions).toEqual([]);
  expect(cloud.launches).toHaveLength(0);
});

it("a Send on Cloud after the company gateway was removed sets it again without a question (core#2211)", async () => {
  await using chat = await ownChoiceChat("company-gateway-removed", "none");
  const { cloud, taken, machine } = chat;
  await expect
    .element(page.getByText("Not sent yet: your company gateway was removed from this computer"))
    .toBeVisible();
  await companyButton().click();
  await machine.created;
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(taken).toEqual([{ action: "company" }]);
});

const FIRST = { email: "first@example.com", workspace: "Acme", accountId: "acc_acme" };
const SECOND = { ...FIRST, email: "second@example.com" };
/** Another team of the first person, and one more with the first one's name. */
const OTHER_TEAM = { ...FIRST, workspace: "Other", accountId: "acc_other" };
const SAME_NAME = { ...FIRST, accountId: "acc_other_acme" };
/** The machine of the workspace the second person gets. */
const SECOND_CLOUD = EnvironmentId.make("environment-cloud-2");

/**
 * Two people of one account who sign in to this app in turn (core#2181), and what LibraOS Engine
 * lists then: a workspace the key it holds now has no part in is unreachable, `missing`, and still
 * the first one's. `signIn` is the account menu's; null signs out, which takes the key out too.
 */
async function twoPeople(
  cloud: ReturnType<typeof cloudWorkspace>,
  /** The gateway's key was set by hand, so LibraOS Engine holds it through any sign-in. */
  keyByHand = false,
) {
  await using stack = new AsyncDisposableStack();
  type Person = typeof FIRST;
  let signedIn: Person | null = FIRST;
  let removed: string | null = null;
  let signInWaits: LibraosGatewayStatus["signIn"] = null;
  let outage = false;
  let listed = Promise.resolve();
  let statusRead = Promise.resolve();
  const rows: Array<{
    readonly name: string;
    readonly of: Person;
    readonly machine: EnvironmentId;
  }> = [{ name: "cloud", of: FIRST, machine: CLOUD }];
  /** LibraOS Engine has no key for what the account signed in now has either. */
  let noKey = false;
  const row = ({ name, of, machine }: (typeof rows)[number]): AgentdWorkspace => ({
    name,
    state:
      name !== removed && (keyByHand || (of === signedIn && !noKey)) ? "running" : "unreachable",
    localKey: true,
    pricePerHour: null,
    limitPerDay: 50,
    limitPerMonth: 400,
    currency: "USD",
    repo: null,
    problem: null,
    limitReached: null,
    spentToday: null,
    spentMonth: null,
    ownGateway: { origin: null },
    environmentId: machine,
    connectedWith: {
      email: of.email,
      accountId: of.accountId,
      signedIn: of === signedIn,
      workspace: of === signedIn ? of.workspace : null,
    },
    ...(name !== removed && (keyByHand || (of === signedIn && !noKey) || outage)
      ? {}
      : { unmanaged: signedIn === null || noKey ? "no_key" : "missing" }),
  });
  stack.use(
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.map(
        Effect.promise(() => statusRead),
        () => ({
          connected: signedIn !== null,
          models: [],
          agentd: null,
          account: signedIn,
          enterprise: signedIn !== null,
          signIn: signInWaits,
          notice: null,
        }),
      ),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaces, () =>
      Effect.map(
        Effect.promise(() => listed),
        () => ({ state: "listed", workspaces: rows.map(row) }),
      ),
    ),
  );
  const asked: string[] = [];
  stack.use(
    answerRpc(
      WS_METHODS.agentdWorkspaceMachine,
      ({ name, action }: { readonly name: string; readonly action: string }) =>
        Effect.sync(() => {
          asked.push(`${action} ${name}`);
          const machine = rows.find((each) => each.name === name)?.machine ?? null;
          if (action === "link") return { kind: "linked", name, environmentId: machine };
          return { kind: "status", name, environmentId: machine };
        }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceAction, (input: AgentdWorkspaceActionInput) =>
      Effect.sync(() => {
        asked.push(
          [input.action, input.name, ...(input.action === "checkout" ? [input.repo] : [])].join(
            " ",
          ),
        );
        if (input.action === "open")
          rows.push({ name: input.name, of: signedIn!, machine: SECOND_CLOUD });
        if (input.action === "checkout")
          return cloud.control.github === null
            ? { kind: "checked_out", name: input.name, repo: input.repo }
            : { kind: "error", error: { code: cloud.control.github, message: "Engine's words" } };
        const workspace = rows.find((each) => each.name === input.name)!;
        return { kind: "workspace", workspace: row(workspace) };
      }),
    ),
  );
  cloud.control.newOnes = "gateway";
  hiddenProviders.set(SECOND_CLOUD, hiddenProviders.get(CLOUD) ?? []);
  defaultModels.set(SECOND_CLOUD, OWN_DEFAULT);
  const readAccount = () =>
    act(() => {
      appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
      appAtomRegistry.refresh(libraosGatewayQueries.credits(ENVIRONMENT_ID));
    });
  stack.defer(() => {
    hiddenProviders.delete(SECOND_CLOUD);
    defaultModels.delete(SECOND_CLOUD);
    forgetCloudMachine("cloud-2");
    localStorage.removeItem("libraos:cloud-machine-accounts:v1");
    localStorage.removeItem(CHECKOUTS_KEY);
  });
  await readAccount();
  await readEngineAgain();
  // The app was drawn before it was the desktop app, whose root has this one.
  stack.use(
    await render(
      <AppAtomRegistryProvider>
        <CloudAccountKeeper engine={ENVIRONMENT_ID} />
      </AppAtomRegistryProvider>,
      { router: false },
    ),
  );
  const opened = stack.move();
  return {
    /** Every command LibraOS Engine got, but for its answers of what is connected. */
    commands: () => asked.filter((each) => !each.startsWith("status ")),
    /** The gateway doesn't answer, so LibraOS Engine can't say what it holds for the key. */
    gatewayAnswers: async (answers: boolean) => {
      outage = !answers;
      await readEngineAgain();
    },
    /** The person signed in opened one more, and Cloud last ran there. */
    openAnother: async (name: string) => {
      rows.push({ name, of: signedIn!, machine: SECOND_CLOUD });
      markCloudMachine(SECOND_CLOUD, name);
      const place = { kind: "gateway", origin: "https://gateway.example.com" } as const;
      writeCloudAccount(readCompanyCloud().account!, { used: { name, place } });
      await readEngineAgain();
    },
    /** Removed elsewhere, as in LibraOS Console: the gateway no longer knows it. */
    remove: async (name: string) => {
      removed = name;
      await readEngineAgain();
    },
    /** LibraOS Engine lists nothing before this is done. */
    listsAfter: (held: Promise<void>) => {
      listed = held;
    },
    signIn: async (person: Person | null) => {
      signedIn = person;
      await readAccount();
    },
    /** LibraOS Engine has the key of the account signed in now, or none for it yet. */
    engineHasKey: async (has: boolean) => {
      noKey = !has;
      await readEngineAgain();
    },
    /** The server's side of a sign-in started in the app, as the browser approves it. */
    deviceSignIn: () => {
      const approvals: Array<PromiseWithResolvers<Person | "other team">> = [];
      const disposables = new DisposableStack();
      const signIn = {
        purpose: "connect" as const,
        userCode: "ABCD-EFGH",
        verificationUri: "https://console.libraos.com/device",
        verificationUriComplete: "https://console.libraos.com/device?user_code=ABCD-EFGH",
        expiresAt: Number.MAX_SAFE_INTEGER,
      };
      disposables.use(
        answerRpc(WS_METHODS.libraosGatewaySignInStart, () =>
          Effect.sync(() => {
            approvals.push(Promise.withResolvers());
            return (signInWaits = signIn);
          }),
        ),
      );
      disposables.use(
        answerRpc(WS_METHODS.libraosGatewaySignInWait, () =>
          Effect.promise(() => approvals.at(-1)!.promise).pipe(
            Effect.flatMap((person) => {
              signInWaits = null;
              if (person === "other team")
                return Effect.fail(
                  new LibraosGatewayError({ message: "Refused.", code: "other_account" }),
                );
              signedIn = person;
              return Effect.succeed({
                connected: true,
                models: [],
                agentd: null,
                account: person,
                enterprise: true,
                signIn: null,
                notice: null,
              });
            }),
          ),
        ),
      );
      return {
        started: () => approvals.length,
        approve: (person: Person | "other team") => approvals.at(-1)!.resolve(person),
        [Symbol.dispose]: () => disposables.dispose(),
      };
    },
    /** Switch team, done; who is signed in is read again only once `read` is. */
    switchTeam: async (team: Person, read: Promise<void>) => {
      statusRead = read;
      using _switches = answerRpc(WS_METHODS.libraosGatewaySwitchTeam, () =>
        Effect.sync(() => {
          signedIn = team;
          return {
            account: {
              accountId: team.accountId,
              name: team.workspace,
              role: "member",
              group: "member",
              billingOnly: false,
              canUseModels: true,
              plan: "Enterprise",
              status: "ok",
              current: true,
            },
          };
        }),
      );
      const switched = await runAtomCommand(
        appAtomRegistry,
        libraosTeamCommands.switchTeam,
        { environmentId: ENVIRONMENT_ID, input: { accountId: team.accountId } },
        { reportFailure: false },
      );
      expect(switched._tag).toBe("Success");
    },
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

/** What each of them last ran a new chat on in Cloud. */
function lastUsedModels(models: ReadonlyArray<readonly [typeof FIRST, ModelSelection]>) {
  const key = "libraos:run-on-cloud:v1";
  const accounts = models.map(([account, selection]) => [
    companyAccount(account),
    { perDay: 50, perMonth: 400, model: selection },
  ]);
  localStorage.setItem(key, JSON.stringify(Object.fromEntries(accounts)));
  window.dispatchEvent(new StorageEvent("storage", { key }));
}

/** The first person's new chat on their connected Cloud, and the second one of their account. */
async function chatOnFirstCloud(
  name: string,
  answered?: () => Promise<void>,
  gateway: GatewayAnswer = { setUp: "here" },
  /** Its project there: one with a Git remote, unless another is named. */
  on: ProjectId = WIDGET.id,
) {
  await using stack = new AsyncDisposableStack();
  stack.use(
    workspaceOnOwnGateway({
      listed: true,
      here: ENTERPRISE_HERE,
      there: ENTERPRISE_THERE,
      more: [PRIVATE, PRIVATE_COPY, BOBS_FORK, ALICES_FORK],
      scratch: on === HOME,
    }),
  );
  // As its server starts new threads: on the first model of the gateway.
  defaultModels.set(CLOUD, FABLE_THERE);
  const cloud = stack.use(cloudWorkspace(Promise.resolve(), CLOUD));
  const { draftId } = stack.use(await enterpriseDraft(name, gateway, answered));
  const people = stack.use(await twoPeople(cloud));
  stack.use(await addMachine(CLOUD, "Cloud"));
  markCloudMachine(CLOUD, "cloud");
  const there = scopeProjectRef(CLOUD, on);
  await vi.waitFor(() => expect(readProject(there)).toBeTruthy());
  await vi.waitFor(() =>
    expect(localStorage.getItem("libraos:cloud-machine-accounts:v1")).toContain(FIRST.email),
  );
  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, {
      projectRef: there,
      environmentSelection: "manual",
      loadBalancedEnvironmentId: null,
    }),
  );
  lastUsedModels([
    [FIRST, OWN_DEFAULT],
    [SECOND, ASTRA_THERE],
  ]);
  await vi.waitFor(() => expect(pickerLabel()).toContain("Haiku 5.5"));
  const opened = stack.move();
  return {
    draftId,
    cloud,
    people,
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it.for([
  ["", false],
  [" sent before LibraOS and LibraOS Engine have said anything of them", true],
] as const)(
  "a new chat on the first person's Cloud%s goes to the second one's own workspace, with their model (core#2181)",
  async ([, atOnce]) => {
    let account = Promise.resolve();
    await using chat = await chatOnFirstCloud(`company-second-person-${atOnce}`, () => account);
    const { cloud, people, draftId } = chat;
    await using _second = await addMachine(SECOND_CLOUD, "Cloud of the second");
    const answers = Promise.withResolvers<void>();
    using _answered = { [Symbol.dispose]: () => answers.resolve() };
    if (atOnce) {
      account = answers.promise;
      people.listsAfter(answers.promise);
      // Their company gateway is known here from before, but LibraOS Engine has no key of theirs yet.
      localStorage.setItem(
        "libraos:company-gateway:v1",
        JSON.stringify({
          [companyAccount(SECOND)]: {
            perDay: 50,
            perMonth: 400,
            origin: "https://gateway.example.com",
          },
        }),
      );
    }
    await people.signIn(SECOND);
    // Theirs on this computer, until they have a workspace: none of what the first one's has.
    await vi.waitFor(() => expect(pickerLabel()).toContain("GPT-6.3 Astra"));
    await openPicker();
    await expect.element(page.getByRole("option", { name: /GPT-5\.4/ }).first()).toBeVisible();
    expect(pickerRows()).not.toContain("Haiku 5.5");
    await userEvent.keyboard("{Escape}");

    await type("Hello from the second");
    await userEvent.keyboard("{Enter}");
    if (atOnce) {
      await expect.element(page.getByText("Asking LibraOS where your chats run…")).toBeVisible();
      expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
      expect(cloud.launches).toHaveLength(0);
      answers.resolve();
    }
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({ modelSelection: ASTRA_THERE });
    expect(people.commands()).toEqual(["open cloud-2"]);
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(
      SECOND_CLOUD,
    );
  },
);

it.for([
  ["the team is switched", OTHER_TEAM],
  ["the team is switched to one of the same name", SAME_NAME],
] as const)(
  "a new chat sent as soon as %s waits for LibraOS to say who is signed in, then goes to that team's own workspace (core#2181)",
  async ([, team]) => {
    await using chat = await chatOnFirstCloud(`company-${team.accountId}`);
    const { cloud, people, draftId } = chat;
    await using _other = await addMachine(SECOND_CLOUD, "Cloud of the other team");
    const read = Promise.withResolvers<void>();
    using _answered = { [Symbol.dispose]: () => read.resolve() };
    await people.switchTeam(team, read.promise);
    await type("Only for the other team");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Asking LibraOS where your chats run…")).toBeVisible();
    expect(cloud.launches).toHaveLength(0);
    expect(people.commands()).toEqual([]);
    read.resolve();
    // Asked again every two seconds.
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1), { timeout: 5_000 });
    expect(people.commands()).toEqual(["open cloud-2"]);
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(
      SECOND_CLOUD,
    );
  },
);

// A project whose copy is in a workspace that isn't the person's, or is gone (core#2191).

it.for([
  ["the remote it names", PRIVATE.id],
  ["the repository this app had checked out there", PRIVATE_COPY.id],
] as const)(
  "a new chat from another account's copy of a project gets its repository in the person's own workspace, by %s (core#2191)",
  async ([, project]) => {
    await using chat = await chatOnFirstCloud(
      `company-others-${project}`,
      undefined,
      undefined,
      project,
    );
    const { cloud, people, draftId } = chat;
    if (project === PRIVATE_COPY.id) checkedOutCopy();
    await using _second = await addMachine(SECOND_CLOUD, "Cloud of the second");
    cloud.control.github = "github_sign_in_needed";
    await people.signIn(SECOND);
    await type("Change the price");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByText("Not sent yet: Cloud needs a GitHub sign-in"))
      .toBeVisible();
    expect(cloud.launches).toHaveLength(0);
    cloud.control.github = null;
    await act(() => goOn(draftId));
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(people.commands()).toEqual([
      "open cloud-2",
      "checkout cloud-2 alice/private",
      "checkout cloud-2 alice/private",
    ]);
    // At the checkout's folder there.
    expect(cloud.launches[0]).toMatchObject({ projectId: PRIVATE.id });
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(
      SECOND_CLOUD,
    );
    expect(JSON.parse(localStorage.getItem(CHECKOUTS_KEY)!)).toMatchObject({
      [`${SECOND_CLOUD}:${PRIVATE.id}`]: "alice/private",
    });
  },
);

it("a project on this computer with the same name and folder doesn't tell the repository of another account's: the chat asks, and goes without a project though its remote is found then (core#2196)", async () => {
  await using chat = await chatOnFirstCloud(
    "company-others-same-name",
    undefined,
    undefined,
    PRIVATE_COPY.id,
  );
  const { cloud, people } = chat;
  await using _second = await addMachine(SECOND_CLOUD, "Cloud of the second");
  await people.signIn(SECOND);
  await type("Change the price");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("Not sent yet: this project is in another account’s cloud workspace"))
    .toBeVisible();
  expect(composerText()).toBe("Change the price");
  expect(people.commands()).toEqual([]);
  expect(cloud.launches).toHaveLength(0);

  checkedOutCopy();
  await page.getByRole("button", { name: "Send without a project", exact: true }).click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(people.commands()).toEqual(["open cloud-2"]);
  expect(cloud.launches[0]).toMatchObject({ projectId: HOME });
});

it("another fork of the same repository in the person's workspace isn't taken for the project's (core#2196)", async () => {
  await using chat = await chatOnFirstCloud(
    "company-others-fork",
    undefined,
    undefined,
    ALICES_FORK.id,
  );
  const { cloud, people } = chat;
  await using _second = await addMachine(SECOND_CLOUD, "Cloud of the second");
  await people.signIn(SECOND);
  await type("Change the price");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ projectId: ALICES_FORK.id });
});

it("Cloud picked for a project that is on that workspace already uses it as it is, with no checkout (core#2196)", async () => {
  await using chat = await chatOnFirstCloud(
    "company-own-again",
    undefined,
    undefined,
    PRIVATE_COPY.id,
  );
  const { cloud, people, draftId } = chat;
  checkedOutCopy();
  cloud.control.github = "github_sign_in_needed";
  await act(() =>
    setRunOnTarget(draftId, { kind: "cloud", account: companyAccount(FIRST), company: true }),
  );
  await type("Change the price");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ projectId: PRIVATE_COPY.id });
  expect(people.commands()).toEqual([]);
});

it.for([
  ["another account's", "this project is in another account’s cloud workspace"],
  ["a removed", "this project’s cloud workspace can’t be used from here now"],
  ["a removed and forgotten", "this project’s cloud workspace can’t be used from here now"],
  ["another of the person's own", "this project is in another of your cloud workspaces"],
] as const)(
  "a new chat from a project that only %s workspace has opens and sends nothing, and goes on without a project when the person says so (core#2191)",
  async ([whose, line]) => {
    await using chat = await chatOnFirstCloud(
      `company-only-${whose.length}`,
      undefined,
      undefined,
      HOME,
    );
    const { cloud, people, draftId } = chat;
    await using _next = await addMachine(SECOND_CLOUD, "Another Cloud");
    // Each machine's No project folder.
    using _scratch = answerRpc(WS_METHODS.projectsEnsureScratch, () =>
      Effect.succeed({ projectId: PROJECT_ID }),
    );
    const own = whose === "another of the person's own";
    if (own) await people.openAnother("cloud-2");
    else if (whose === "another account's") await people.signIn(SECOND);
    else await people.remove("cloud");
    // As once another workspace has its name.
    if (whose === "a removed and forgotten") await act(() => forgetCloudMachine("cloud"));
    await type("Change the price");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText(`Not sent yet: ${line}`)).toBeVisible();
    expect(composerText()).toBe("Change the price");
    expect(people.commands()).toEqual([]);
    expect(cloud.launches).toHaveLength(0);
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(CLOUD);

    await type(" in a new quote");
    await page.getByRole("button", { name: "Send without a project", exact: true }).click();
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(people.commands()).toEqual(own ? [] : ["open cloud-2"]);
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(
      SECOND_CLOUD,
    );
    expect(cloud.launches[0]).toMatchObject({
      projectId: PROJECT_ID,
      initialMessage: { text: "Change the price in a new quote" },
    });
  },
);

// The same where that project is the copy of a folder on this computer (core#2185).

/** A new chat in the copy of `home` in the first person's workspace, and what its server copies. */
async function chatInFirstCopy(name: string) {
  await using stack = new AsyncDisposableStack();
  const server = stack.use(fakeFolderSync());
  const copied = (workspace: string, machine: EnvironmentId) =>
    folderState(HOME, scopeProjectRef(machine, HOME), { workspace });
  server.control.start = ({ workspace }) => {
    const machine = workspace === "cloud" ? CLOUD : SECOND_CLOUD;
    const folder = copied(workspace, machine);
    server.set(folder);
    return { folderId: folder.folderId, environmentId: machine, projectId: HOME };
  };
  const chat = stack.use(await chatOnFirstCloud(name, undefined, undefined, HOME));
  await act(() => server.set(copied("cloud", CLOUD)));
  stack.use(await addMachine(SECOND_CLOUD, "Another Cloud"));
  const opened = stack.move();
  return { ...chat, server, [Symbol.asyncDispose]: () => opened.disposeAsync() };
}
const place = (draftId: DraftId) =>
  useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId;

it("another account's copy of a folder gets nothing of this one: a chat in it isn't sent, and one in the folder goes to a copy of its own once the person agrees (core#2185, core#2191)", async () => {
  await using chat = await chatInFirstCopy("folder-others-copy");
  const { cloud, people, draftId, server } = chat;
  await people.signIn(SECOND);
  // The server lists only the folders of who is signed in.
  await act(() => publishFolderSyncs([]));
  await type("Change the price");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("Not sent yet: this project is in another account’s cloud workspace"))
    .toBeVisible();
  expect(people.commands()).toEqual([]);

  await act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, {
      projectRef: scopeProjectRef(ENVIRONMENT_ID, HOME),
      environmentSelection: "manual",
      loadBalancedEnvironmentId: null,
    }),
  );
  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await page.getByRole("button", { name: "Copy to Cloud", exact: true }).click();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(server.starts).toEqual([{ projectId: HOME, workspace: "cloud-2" }]);
  expect(people.commands()).toEqual(["open cloud-2"]);
  expect(place(draftId)).toBe(SECOND_CLOUD);
});

it.for([
  ["runs in that copy, though Cloud last ran in another workspace", "own"],
  ["gets a new copy of the folder once the workspace was removed", "removed"],
] as const)("a new chat in the person's own copy of a folder %s (core#2185)", async ([, copy]) => {
  await using chat = await chatInFirstCopy(`folder-own-copy-${copy}`);
  const { cloud, people, draftId, server } = chat;
  if (copy === "own") await people.openAnother("cloud-2");
  else await people.remove("cloud");
  await type("Change the price");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ projectId: HOME });
  expect(people.commands()).toEqual(copy === "own" ? [] : ["open cloud-2"]);
  expect(server.starts).toEqual(copy === "own" ? [] : [{ projectId: HOME, workspace: "cloud-2" }]);
  expect(place(draftId)).toBe(copy === "own" ? CLOUD : SECOND_CLOUD);
  expect(server.calls.at(-1)).toBe("up to date");
});

/** What the server answers after a switch: nothing is set up for that team (core#2188). */
async function switchedToOther(name: string) {
  await using stack = new AsyncDisposableStack();
  const gateway: GatewayAnswer = { setUp: "here" };
  const chat = stack.use(await chatOnFirstCloud(name, undefined, gateway));
  const signIn = stack.use(chat.people.deviceSignIn());
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
  delete gateway.setUp;
  gateway.needsSignIn = true;
  await chat.people.switchTeam(OTHER_TEAM, Promise.resolve());
  await expect.element(page.getByText("Cloud needs a sign-in for Other")).toBeVisible();
  const opened = stack.move();
  return {
    ...chat,
    signIn,
    /** Approved for the team, whose company gateway the server then sets up. */
    approve: () => {
      delete gateway.needsSignIn;
      gateway.setUp = "here";
      signIn.approve(OTHER_TEAM);
    },
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

it("after a switch to a team with nothing set up, the message box asks for its sign-in, and the message goes out after it (core#2188)", async () => {
  await using chat = await switchedToOther("company-sign-in");
  const { cloud, people, draftId, signIn } = chat;
  await using _other = await addMachine(SECOND_CLOUD, "Cloud of the other team");
  await type("For the other team");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("Not sent yet: Cloud needs a sign-in for Other"))
    .toBeVisible();
  expect(composerText()).toBe("For the other team");

  const start = () => page.getByRole("button", { name: "Sign in", exact: true }).click();
  await start();
  await expect.element(page.getByText("ABCD-EFGH")).toBeVisible();
  expect(openedPages).toHaveBeenCalledWith(
    "https://console.libraos.com/device?user_code=ABCD-EFGH",
  );
  // Approved in the browser for the team they were in before: nothing changes, and it says so.
  signIn.approve("other team");
  await expect.element(page.getByText("You approved another team, not Other")).toBeVisible();
  expect(people.commands()).toEqual([]);
  expect(cloud.launches).toHaveLength(0);

  await page.getByRole("button", { name: "Try again" }).click();
  await vi.waitFor(() => expect(signIn.started()).toBe(2));
  await expect.element(page.getByText("ABCD-EFGH")).toBeVisible();
  chat.approve();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1), { timeout: 5_000 });
  expect(JSON.stringify(cloud.launches[0])).toContain("For the other team");
  expect(people.commands()).toEqual(["open cloud-2"]);
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(
    SECOND_CLOUD,
  );
});

it("a message that waits for a team's sign-in goes out from this computer once that is chosen, and to no team's workspace (core#2188)", async () => {
  await using chat = await switchedToOther("company-sign-in-here");
  const { cloud, people, draftId } = chat;
  await type("Not in the cloud");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(/^Not sent yet/)).toBeVisible();
  await act(() => {
    setRunOnTarget(draftId, null);
    useComposerDraftStore.getState().setDraftThreadContext(draftId, {
      projectRef: scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID),
      environmentSelection: "manual",
      loadBalancedEnvironmentId: null,
    });
  });
  await expect.element(page.getByText(/needs a sign-in for Other/)).not.toBeInTheDocument();
  expect(composerText()).toBe("Not in the cloud");
  expect(cloud.launches).toHaveLength(0);
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ projectId: PROJECT_ID });
  expect(people.commands()).toEqual([]);
});

it("a message that waits for a team's sign-in isn't sent for the team switched to instead (core#2188)", async () => {
  await using chat = await switchedToOther("company-sign-in-switched");
  const { cloud, people } = chat;
  await type("Only for Other");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(/^Not sent yet/)).toBeVisible();
  await people.switchTeam(FIRST, Promise.resolve());
  await expect.element(page.getByText(/changed while it waited for you/)).toBeVisible();
  expect(composerText()).toBe("Only for Other");
  expect(people.commands()).toEqual([]);
  expect(cloud.launches).toHaveLength(0);
});

it("the returning owner's machine stays offline until LibraOS Engine has their key (core#2188)", async () => {
  const gateway: GatewayAnswer = { setUp: "here" };
  await using chat = await chatOnFirstCloud("company-owner-returns", undefined, gateway);
  const { people, draftId } = chat;
  // It stays on that workspace, whoever is signed in.
  await act(() => useRunOnStore.setState({ choices: { [draftId]: { kind: "here" } } }));
  const phase = () => readEnvironment(CLOUD)?.connection.phase;
  await people.signIn(null);
  await vi.waitFor(() => expect(phase()).toBe("available"));
  await people.engineHasKey(false);
  await people.signIn(FIRST);
  await vi.waitFor(() =>
    expect(appAtomRegistry.get(machineWorkspacesAtom)).toMatchObject([
      { unmanaged: "no_key", connectedWith: { signedIn: true } },
    ]),
  );
  // Long enough for a connection to come up, which takes a few updates of the page.
  for (let i = 0; i < 5; i += 1) await act(async () => undefined);
  expect(phase()).toBe("available");
  await expect.element(page.getByText("Your cloud workspace isn’t ready yet")).toBeVisible();
  // It only comes with a sign-in for that team, as after a switch back to it.
  delete gateway.setUp;
  gateway.needsSignIn = true;
  await people.signIn(FIRST);
  await expect.element(page.getByText("Cloud needs a sign-in for Acme")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  delete gateway.needsSignIn;
  gateway.setUp = "here";
  await people.signIn(FIRST);
  await people.engineHasKey(true);
  await vi.waitFor(() => expect(phase()).toBe("connected"));
});

it("a team of the same name shows none of the model the first one last used (core#2188)", async () => {
  await using chat = await chatOnFirstCloud("company-same-name-model");
  const { people } = chat;
  lastUsedModels([[FIRST, ASTRA_THERE]]);
  await vi.waitFor(() => expect(pickerLabel()).toContain("GPT-6.3 Astra"));
  await people.switchTeam(SAME_NAME, Promise.resolve());
  await vi.waitFor(() => expect(readCompanyCloud()).toMatchObject({ state: "here" }));
  await vi.waitFor(() => expect(pickerLabel()).not.toContain("GPT-6.3 Astra"));
});

it.for(["sign-in", "team switch"] as const)(
  "steps started before a %s open nothing for the account after it, and leave the chat as it was (core#2181)",
  async (change) => {
    await using chat = await chatOnFirstCloud(`company-switched-meanwhile-${change.length}`);
    const { cloud, people, draftId } = chat;
    const here = { projectRef: scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID) };
    await act(() => useComposerDraftStore.getState().setDraftThreadContext(draftId, here));
    const lists = Promise.withResolvers<void>();
    const read = Promise.withResolvers<void>();
    using _answered = { [Symbol.dispose]: () => [lists, read].forEach((each) => each.resolve()) };
    people.listsAfter(lists.promise);
    await type("From the first");
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("Starting your cloud workspace…")).toBeVisible();
    // The switch counts from its own answer, before who is signed in is read again.
    if (change === "sign-in") await people.signIn(SECOND);
    else await people.switchTeam(OTHER_TEAM, read.promise);
    const now = companyAccount(change === "sign-in" ? SECOND : OTHER_TEAM);
    await vi.waitFor(() => expect(readCompanyCloud().account).toBe(now));
    lists.resolve();
    await expect.element(page.getByText(/changed while it waited for you/)).toBeVisible();
    expect(people.commands()).toEqual([]);
    expect(cloud.launches).toHaveLength(0);
    expect(composerText()).toBe("From the first");
    expect(useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId).toBe(
      ENVIRONMENT_ID,
    );
    // Nor is what the first one last used picked for the second.
    if (change === "sign-in")
      await vi.waitFor(() => expect(pickerLabel()).toContain("GPT-6.3 Astra"));
  },
);

it("a Send held until LibraOS Engine says that the workspace is theirs again goes out with the model it showed (core#2181)", async () => {
  let account = Promise.resolve();
  await using chat = await chatOnFirstCloud("company-back-at-once", () => account);
  const { cloud, people, draftId } = chat;
  // It stays on that workspace, whoever is signed in.
  await act(() => useRunOnStore.setState({ choices: { [draftId]: { kind: "here" } } }));
  await people.signIn(SECOND);
  await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).toBe("available"));

  const lists = Promise.withResolvers<void>();
  const says = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => [lists, says].forEach((each) => each.resolve()) };
  people.listsAfter(lists.promise);
  account = says.promise;
  await people.signIn(FIRST);
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("unread"));
  const shown = pickerLabel();
  await type("Mine again");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(Object.values(useCloudWakeStore.getState().queued)).toHaveLength(1),
  );
  // Only now is it known that what they last used is their default there.
  says.resolve();
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
  expect(cloud.launches).toHaveLength(0);
  expect(pickerLabel()).toBe(shown);
  lists.resolve();
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(shown).toContain("Fable 5.2");
  expect(cloud.launches[0]).toMatchObject({ modelSelection: FABLE_THERE });
  expect(people.commands()).toEqual([]);
});

it("after a sign-out or a switch the first person's Cloud is disconnected and says whose it is, and is back with them (core#2181)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  await using draft = await enterpriseDraft("company-switch-back", { setUp: "here" });
  await using people = await twoPeople(cloud);
  await using _first = await addMachine(CLOUD, "Cloud");
  markCloudMachine(CLOUD, "cloud");
  const phase = () => readEnvironment(CLOUD)?.connection.phase;
  const unmanaged = () =>
    appAtomRegistry.get(machineWorkspacesAtom).map((workspace) => workspace.unmanaged);
  const home = scopeProjectRef(CLOUD, HOME);
  await vi.waitFor(() => expect(readProject(home)).toBeTruthy());
  await act(() => {
    setRunOnTarget(draft.draftId, null);
    useComposerDraftStore.getState().setDraftThreadContext(draft.draftId, {
      projectRef: home,
      environmentSelection: "manual",
      loadBalancedEnvironmentId: null,
    });
  });
  const whose = page.getByText("This chat is in another account’s cloud workspace");
  const signInAs = page.getByText("Sign in as first@example.com (Acme) to go on.");
  await vi.waitFor(() =>
    expect(localStorage.getItem("libraos:cloud-machine-accounts:v1")).toContain(FIRST.email),
  );
  expect(whose.elements()).toHaveLength(0);

  for (const next of [null, SECOND]) {
    await people.signIn(next);
    await vi.waitFor(() => expect(phase()).toBe("available"));
    await expect.element(whose).toBeVisible();
    await expect.element(signInAs).toBeVisible();
    // Still switched on, so what it has stays listed.
    expect(readEnvironment(CLOUD)?.entry.enabled).toBe(true);
    expect(readProject(home)).toBeTruthy();
  }
  await type("Not for them");
  await userEvent.keyboard("{Enter}");
  expect(composerText()).toBe("Not for them");
  expect(cloud.launches).toHaveLength(0);
  // An outage doesn't make it theirs.
  await people.gatewayAnswers(false);
  await vi.waitFor(() => expect(unmanaged()).toEqual([undefined]));
  expect(phase()).toBe("available");
  await expect.element(signInAs).toBeVisible();
  await people.gatewayAnswers(true);

  await people.signIn(FIRST);
  await vi.waitFor(() => expect(phase()).toBe("connected"));
  await expect.element(whose).not.toBeInTheDocument();
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(people.commands()).toEqual([]);
});

it.for(["LibraOS Engine", "LibraOS"] as const)(
  "a workspace on a gateway key set by hand stays in use through another sign-in; a Send held until %s answers goes out with the model it showed (core#2181)",
  async (held) => {
    // Once LibraOS Engine cleared it for someone, their next Send isn't held.
    const next = { ...FIRST, email: `after-${held.length}@example.com` };
    const answers = Promise.withResolvers<void>();
    let account = Promise.resolve();
    using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
    using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
    await using draft = await enterpriseDraft(`own-key-second-${held}`, null, () => account);
    await using people = await twoPeople(cloud, true);
    using _answered = { [Symbol.dispose]: () => answers.resolve() };
    await using _first = await addMachine(CLOUD, "Cloud");
    markCloudMachine(CLOUD, "cloud");
    const home = scopeProjectRef(CLOUD, HOME);
    await vi.waitFor(() => expect(readProject(home)).toBeTruthy());
    await vi.waitFor(() =>
      expect(localStorage.getItem("libraos:cloud-machine-accounts:v1")).toContain(FIRST.email),
    );
    await act(() =>
      useComposerDraftStore.getState().setDraftThreadContext(draft.draftId, {
        projectRef: home,
        environmentSelection: "manual",
        loadBalancedEnvironmentId: null,
      }),
    );
    if (held === "LibraOS Engine") {
      await pick(draft.draftId, FABLE);
      people.listsAfter(answers.promise);
    } else account = answers.promise;
    await people.signIn(next);
    await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
    await type("Still my gateway");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect([
        ...Object.values(useCloudWakeStore.getState().queued),
        ...Object.values(useRunOnStore.getState().progress),
      ]).toHaveLength(1),
    );
    expect(cloud.launches).toHaveLength(0);
    answers.resolve();
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
    expect(cloud.launches[0]).toMatchObject({ modelSelection: FABLE_THERE });
    expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
    expect(useComposerDraftStore.getState().getDraftSession(draft.draftId)?.environmentId).toBe(
      CLOUD,
    );
    expect(people.commands()).toEqual([]);
  },
);

it.for(["company gateway", "LibraOS Cloud"] as const)(
  "Cloud chosen before LibraOS answered waits for whose limits it gets: %s (core#2165)",
  async (on) => {
    const company = on === "company gateway";
    using _environment = workspaceOnOwnGateway({ listed: company, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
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

// The model of a new chat for the company gateway (core#2179).

const model = (slug: string, name: string, effort: "medium" | "high" | null = null) => ({
  slug,
  name,
  isCustom: false,
  capabilities:
    effort === null
      ? null
      : {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: ["low", "medium", "high"].map((id) => ({
                id,
                label: id[0]!.toUpperCase() + id.slice(1),
                ...(id === effort ? { isDefault: true } : {}),
              })),
            },
          ],
        },
});
const OPUS = { ...FABLE, model: "claude-opus-5-6" };
const OPUS_THERE = { ...OWN_DEFAULT, model: OPUS.model };
const ASTRA = { instanceId: ProviderInstanceId.make("libraosCodex"), model: "gpt-6.3-astra" };
const ASTRA_THERE = { ...ASTRA, instanceId: ProviderInstanceId.make("gw-workspace-codex") };
const LOW = [{ id: "reasoningEffort", value: "low" }];
const ENTERPRISE_HERE = [
  {
    ...CODEX_PROVIDER,
    instanceId: ASTRA.instanceId,
    displayName: "Codex · LibraOS",
    models: [model(ASTRA.model, "GPT-6.3 Astra", "medium"), model("gpt-5.4", "GPT-5.4")],
  },
  { ...LIBRAOS_CLAUDE, models: [...LIBRAOS_CLAUDE.models, model(OPUS.model, "Opus 5.6")] },
];
/** The gateway lists its dearest model first, which its workspace then starts new threads with. */
const ENTERPRISE_THERE = [
  {
    ...WORKSPACE_CLAUDE,
    models: [
      model(FABLE.model, "Fable 5.2"),
      model(OPUS.model, "Opus 5.6"),
      ...WORKSPACE_CLAUDE.models,
    ],
  },
  {
    ...CODEX_PROVIDER,
    instanceId: ASTRA_THERE.instanceId,
    displayName: "Codex · Workspace",
    models: [model(ASTRA.model, "GPT-6.3 Astra", "high")],
  },
];
const [, CODEX_THERE] = ENTERPRISE_THERE;

/** A new chat for the company gateway, whose workspace is open, asleep or not there yet. */
async function companyDraft(
  name: string,
  workspace: "none" | "asleep" | "connected",
  more: {
    readonly there?: ReadonlyArray<Agent>;
    readonly projectId?: ProjectId;
    readonly remote?: boolean;
    readonly unread?: Pick<OrchestrationProjectShell, "id" | "title">;
    readonly several?: boolean;
    readonly here?: ReadonlyArray<Agent>;
    readonly gateway?: GatewayAnswer;
  } = {},
) {
  await using stack = new AsyncDisposableStack();
  stack.use(
    workspaceOnOwnGateway({
      listed: true,
      here: more.here ?? ENTERPRISE_HERE,
      there: more.there ?? ENTERPRISE_THERE,
      remote: more.remote ?? true,
      unread: more.unread,
      several: more.several ?? false,
    }),
  );
  defaultModels.set(CLOUD, FABLE_THERE);
  const cloud = stack.use(cloudWorkspace(Promise.resolve(), CLOUD));
  Object.assign(cloud.control, { newOnes: "gateway", none: workspace === "none" });
  cloud.control.ownGateway = workspace !== "none";
  if (workspace === "asleep") cloud.control.state = "saved";
  const draft = stack.use(
    await enterpriseDraft(
      name,
      more.gateway ?? { setUp: "here" },
      undefined,
      more.projectId === undefined ? {} : { projectId: more.projectId },
    ),
  );
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
  const machine =
    workspace === "connected"
      ? stack.use(await addMachine(CLOUD, "Cloud"))
      : stack.use(await freshCloudMachine(true));
  if (workspace === "connected") {
    markCloudMachine(CLOUD, "cloud");
    await readEngineAgain();
  }
  const send = async (text: string) => {
    await type(text);
    await userEvent.keyboard("{Enter}");
  };
  const sent = async (modelSelection: ModelSelection, count = 1) => {
    await vi.waitFor(() => expect(cloud.launches).toHaveLength(count));
    expect(cloud.launches.at(-1)).toMatchObject({ modelSelection });
  };
  const opened = stack.move();
  return {
    ...draft,
    cloud,
    machine,
    send,
    sent,
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

/** What the open picker lists, by name. */
const pickerRows = () =>
  [...document.querySelectorAll("[data-model-picker-content] [role=option]")]
    .map((row) => row.textContent ?? "")
    .join("\n");
const openPicker = () =>
  userEvent.click(document.querySelector("[data-chat-provider-model-picker]")!);

it("with the workspace connected, a new chat lists the company gateway's models and shows the one it runs, then what was last used (core#2179)", async () => {
  await using chat = await companyDraft("company-models-connected", "connected");
  // LibraOS's own default, not the workspace's: that is the gateway's first and dearest.
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await openPicker();
  await expect.element(page.getByRole("option", { name: /Haiku 5\.5/ }).first()).toBeVisible();
  expect(pickerRows()).toContain("Fable 5.2");
  expect(document.body.textContent).not.toContain("GPT-5.4");
  await page
    .getByRole("option", { name: /Haiku 5\.5/ })
    .first()
    .click();
  await vi.waitFor(() => expect(pickerLabel()).toContain("Haiku 5.5"));
  await userEvent.keyboard("{Escape}");
  await chat.send("First message");
  await chat.sent(OWN_DEFAULT);

  const next = newDraft("company-models-next", WIDGET.id);
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: next } }));
  await vi.waitFor(() => expect(pickerLabel()).toContain("Haiku 5.5"));
});

it.for(["none", "asleep", "connected"] as const)(
  "with nothing picked, a chat for the company gateway runs the model it shows (workspace: %s) (core#2179)",
  async (workspace) => {
    await using chat = await companyDraft(`company-shown-${workspace}`, workspace);
    await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
    await chat.send("First message");
    await chat.sent(OPUS_THERE);
    expect(chat.cloud.actions.includes("wake")).toBe(workspace === "asleep");
    expect(chat.cloud.opens).toHaveLength(workspace === "none" ? 1 : 0);
  },
);

it.for(["none", "asleep", "connected"] as const)(
  "a LibraOS model picked for the company gateway goes out once as the same model with its effort (workspace: %s) (core#2179)",
  async (workspace) => {
    await using chat = await companyDraft(`company-picked-${workspace}`, workspace);
    await pick(chat.draftId, { ...ASTRA, options: LOW });
    await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
    await chat.send("First message");
    await chat.sent({ ...ASTRA_THERE, options: LOW });
    expect(page.getByText(/so your message wasn’t sent/).elements()).toHaveLength(0);
  },
);

it("a model goes out with the effort it was shown at, also when the gateway starts it at another (core#2179)", async () => {
  await using chat = await companyDraft("company-shown-effort", "none");
  await pick(chat.draftId, ASTRA);
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Medium/));
  await chat.send("First message");
  await chat.sent({ ...ASTRA_THERE, options: [{ id: "reasoningEffort", value: "medium" }] });
});

/** The connected workspace is saved: its machine goes offline, and the app keeps what it last read. */
async function saveWorkspace(control: { state: AgentdWorkspace["state"] }) {
  control.state = "saved";
  machines.offline.add(CLOUD);
  machines.drop.get(CLOUD)?.();
  await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).not.toBe("connected"));
  await readEngineAgain();
}

const moveToWorkspace = (draftId: DraftId) =>
  act(() =>
    useComposerDraftStore.getState().setDraftThreadContext(draftId, {
      projectRef: scopeProjectRef(CLOUD, HOME),
      environmentSelection: "manual",
      loadBalancedEnvironmentId: null,
    }),
  );

it("a new chat on the company gateway's own workspace shows what it runs, also when its Send wakes that (core#2179)", async () => {
  await using chat = await companyDraft("company-on-workspace", "connected");
  await moveToWorkspace(chat.draftId);
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  // Back again, its server first has to load the agent.
  loadingProviders.set(CLOUD, [OPUS_THERE.instanceId]);
  await saveWorkspace(chat.cloud.control);
  await expect.element(page.getByText("Saved while idle")).toBeVisible();
  await chat.send("First message");
  await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected"));
  expect(chat.cloud.launches).toHaveLength(0);
  loadingProviders.delete(CLOUD);
  await readMachineAgain(CLOUD);
  await chat.sent(OPUS_THERE);
  expect(chat.cloud.actions).toEqual(["wake"]);
});

it("a list read before the workspace went to sleep refuses no model: the Send wakes it, then says what is missing (core#2179)", async () => {
  await using chat = await companyDraft("company-stale-list", "connected");
  await pick(chat.draftId, { ...ASTRA, model: "gpt-5.4" });
  const missing = page.getByText("Your company gateway doesn’t have GPT-5.4");
  await expect.element(missing).toBeVisible();
  await saveWorkspace(chat.cloud.control);
  await expect.element(missing).not.toBeInTheDocument();
  await chat.send("First message");
  await vi.waitFor(() => expect(chat.cloud.actions).toEqual(["wake"]));
  await act(() => reconnect(CLOUD));
  await expect.element(missing).toBeVisible();
  expect(composerText()).toBe("First message");
  expect(chat.cloud.launches).toHaveLength(0);
});

/** The machine lists the agent, but hasn't loaded it. */
const agentStillLoads = async (environmentId: EnvironmentId, { instanceId }: ModelSelection) => {
  loadingProviders.set(environmentId, [instanceId]);
  await readMachineAgain(environmentId);
  await vi.waitFor(() =>
    expect(
      readEnvironmentProviders(environmentId)?.find((each) => each.instanceId === instanceId)
        ?.availability,
    ).toBe("unavailable"),
  );
};

it.for(["for the workspace", "on the workspace"] as const)(
  "a picked model stays while its agent loads after a reconnect, and nothing else runs (chat %s) (core#2182)",
  async (where) => {
    await using chat = await companyDraft(`company-pick-loads-${where.length}`, "connected");
    const onIt = where === "on the workspace";
    if (onIt) await moveToWorkspace(chat.draftId);
    await pick(chat.draftId, { ...ASTRA_THERE, options: LOW });
    await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
    await agentStillLoads(CLOUD, ASTRA_THERE);
    await chat.send("First message");
    if (onIt)
      await expect
        .element(page.getByText(/GPT-6\.3 Astra isn’t ready on Cloud yet/i))
        .toBeVisible();
    expect(pickerLabel()).toMatch(/Astra/i);
    expect(composerText()).toBe("First message");
    expect(chat.cloud.launches).toHaveLength(0);

    loadingProviders.delete(CLOUD);
    await readMachineAgain(CLOUD);
    if (onIt) await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await chat.sent({ ...ASTRA_THERE, options: LOW });
  },
);

it("a Send with a picked model while the workspace is disconnected never runs a fallback as that comes back with the agent still loading (core#2182)", async () => {
  await using chat = await companyDraft("company-pick-reconnects", "connected");
  await moveToWorkspace(chat.draftId);
  await pick(chat.draftId, { ...ASTRA_THERE, options: LOW });
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
  loadingProviders.set(CLOUD, [ASTRA_THERE.instanceId]);
  await saveWorkspace(chat.cloud.control);
  await chat.send("First message");
  await vi.waitFor(() =>
    expect(
      readEnvironmentProviders(CLOUD)?.find((each) => each.instanceId === ASTRA_THERE.instanceId)
        ?.availability,
    ).toBe("unavailable"),
  );
  expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected");
  // Another Send while it waits starts nothing else either.
  await userEvent.click(page.getByTestId("composer-editor"));
  await userEvent.keyboard("{Enter}");
  expect(pickerLabel()).toMatch(/Astra/i);
  expect(composerText()).toBe("First message");
  expect(chat.cloud.launches).toHaveLength(0);

  loadingProviders.delete(CLOUD);
  await readMachineAgain(CLOUD);
  await chat.sent({ ...ASTRA_THERE, options: LOW });
});

it.for([
  ["this computer", ENVIRONMENT_ID, "new", "ready"],
  ["the workspace", CLOUD, "new", "unavailable"],
  ["this computer", ENVIRONMENT_ID, "started", "ready"],
  ["the workspace", CLOUD, "started", "unavailable"],
] as const)(
  "a queued Send to the workspace goes by the agents there: the agent still loads on %s (%s, %s chat) (core#2182)",
  async ([, loadsOn, chatIs, end]) => {
    await using chat = await companyDraft(`company-queued-loads-${chatIs}-${end}`, "connected");
    using _loading = { [Symbol.dispose]: () => loadingProviders.delete(ENVIRONMENT_ID) };
    await moveToWorkspace(chat.draftId);
    await pick(chat.draftId, ASTRA_THERE);
    // Both machines list the agent, so that reading the wrong one shows.
    hiddenProviders.set(ENVIRONMENT_ID, []);
    await agentStillLoads(loadsOn, ASTRA_THERE);
    const finish = watchQueuedSend(
      chatIs === "new" ? chat.draftId : scopeThreadRef(CLOUD, ThreadId.make("company-started")),
      Atom.make(null),
      () => [ASTRA_THERE],
      () => {},
    );
    expect(finish()).toBe(end);
  },
);

it("a Send from this computer to the workspace goes out though its agent still loads here (core#2182)", async () => {
  await using chat = await companyDraft("company-source-loads", "connected");
  using _loading = { [Symbol.dispose]: () => loadingProviders.delete(ENVIRONMENT_ID) };
  await pick(chat.draftId, { ...ASTRA, options: LOW });
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
  // This computer lists the agent the Send goes to as well, so that reading its list shows.
  hiddenProviders.set(ENVIRONMENT_ID, []);
  await agentStillLoads(ENVIRONMENT_ID, ASTRA_THERE);
  await chat.send("First message");
  await chat.sent({ ...ASTRA_THERE, options: LOW });
});

/** Holds the wait for the workspace's models, until `end` lets it run out. */
function modelsWait() {
  const { setTimeout } = window;
  const waits: Array<() => void> = [];
  const spy = vi.spyOn(window, "setTimeout").mockImplementation(((run: () => void, ms?: number) => {
    if (ms === 30_000) waits.push(run);
    return setTimeout(run, ms);
  }) as typeof window.setTimeout);
  return {
    end: async (draftId: DraftId) => {
      await vi.waitFor(() =>
        expect(useRunOnStore.getState().progress[draftId]?.step).toBe("models"),
      );
      await vi.waitFor(() => expect(waits.length).toBeGreaterThan(0));
      await act(() => {
        for (const run of waits.splice(0)) run();
      });
    },
    [Symbol.dispose]: () => spy.mockRestore(),
  };
}

it.for([
  ["this computer's", ASTRA],
  ["the workspace's", ASTRA_THERE],
] as const)(
  "a Send whose model still loads on the workspace as the wait ends stays in the box, and goes out once it has (picked as %s) (core#2182)",
  async ([, picked]) => {
    await using chat = await companyDraft(`company-wait-ends-${picked.instanceId}`, "connected");
    await pick(chat.draftId, { ...picked, options: LOW });
    await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
    await agentStillLoads(CLOUD, ASTRA_THERE);
    using wait = modelsWait();
    await chat.send("First message");
    await wait.end(chat.draftId);
    await expect
      .element(page.getByText(/isn’t available on your cloud workspace right now/))
      .toBeVisible();
    await expect.element(page.getByText(/GPT-6\.3 Astra isn’t ready on Cloud yet/i)).toBeVisible();
    expect(useRunOnStore.getState().progress[chat.draftId]).toBeUndefined();
    expect(composerText()).toBe("First message");
    expect(chat.cloud.launches).toHaveLength(0);

    loadingProviders.delete(CLOUD);
    await readMachineAgain(CLOUD);
    await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
    expect(page.getByText(/Your company gateway doesn’t have/).elements()).toHaveLength(0);
    await page.getByRole("button", { name: "Submit message", exact: true }).click();
    await chat.sent({ ...ASTRA_THERE, options: LOW });
  },
);

it("a Send whose chat was left as the wait ended goes out on the way back, once its model has loaded (core#2182)", async () => {
  await using chat = await companyDraft("company-wait-ends-left", "connected");
  const open = (draftId: DraftId) =>
    act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId } }));
  await pick(chat.draftId, { ...ASTRA, options: LOW });
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
  await agentStillLoads(CLOUD, ASTRA_THERE);
  using wait = modelsWait();
  await chat.send("First message");
  await vi.waitFor(() =>
    expect(useRunOnStore.getState().progress[chat.draftId]?.step).toBe("models"),
  );
  await open(newDraft("company-wait-ends-other", WIDGET.id));
  await vi.waitFor(() => expect(composerText()).toBe(""));
  await wait.end(chat.draftId);
  await vi.waitFor(() =>
    expect(useRunOnStore.getState().progress[chat.draftId]?.step).toBe("send"),
  );
  loadingProviders.delete(CLOUD);
  await readMachineAgain(CLOUD);
  expect(chat.cloud.launches).toHaveLength(0);
  await open(chat.draftId);
  await chat.sent({ ...ASTRA_THERE, options: LOW });
  expect(page.getByText(/Your company gateway doesn’t have/).elements()).toHaveLength(0);
});

const lastUsedCompanyModel = (selection: ModelSelection) =>
  act(() =>
    writeCloudAccount(readCompanyCloud().account!, {
      limits: { perDay: 50, perMonth: 400 },
      model: selection,
    }),
  );

it("a model last used that only the company gateway has shows and runs while the workspace's list isn't known (core#2182)", async () => {
  await using chat = await companyDraft("company-last-used-asleep", "asleep");
  await lastUsedCompanyModel(OWN_DEFAULT);
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/Haiku 5\.5/));
  await chat.send("First message");
  await chat.sent(OWN_DEFAULT);
});

it("a model last used stays shown while its agent loads on the connected workspace (core#2182)", async () => {
  await using chat = await companyDraft("company-last-used-loads", "connected");
  await lastUsedCompanyModel(ASTRA_THERE);
  await vi.waitFor(() => expect(pickerLabel()).toContain("GPT-6.3 Astra"));
  loadingProviders.set(CLOUD, [ASTRA_THERE.instanceId]);
  await readMachineAgain(CLOUD);
  await chat.send("First message");
  expect(pickerLabel()).toMatch(/Astra/i);
  expect(chat.cloud.launches).toHaveLength(0);
  loadingProviders.delete(CLOUD);
  await readMachineAgain(CLOUD);
  await chat.sent(ASTRA_THERE);
});

it("a model last used that the company gateway no longer has isn't replaced unseen (core#2182)", async () => {
  await using chat = await companyDraft("company-last-used-gone", "asleep", {
    there: [{ ...WORKSPACE_CLAUDE, models: [model(OPUS.model, "Opus 5.6")] }],
  });
  await lastUsedCompanyModel(OWN_DEFAULT);
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/Haiku 5\.5/));
  await chat.send("First message");
  await expect
    .element(page.getByText("Your company gateway doesn’t have Claude Haiku 5.5"))
    .toBeVisible();
  expect(composerText()).toBe("First message");
  expect(chat.cloud.launches).toHaveLength(0);
});

it("a chat on the workspace isn't refused by a list from before it went to sleep: its Send wakes it and asks (core#2182)", async () => {
  await using chat = await companyDraft("company-stale-list-there", "connected");
  await moveToWorkspace(chat.draftId);
  await pick(chat.draftId, { ...ASTRA, model: "gpt-5.4" });
  const missing = page.getByText("Your company gateway doesn’t have GPT-5.4");
  await expect.element(missing).toBeVisible();
  await saveWorkspace(chat.cloud.control);
  await expect.element(missing).not.toBeInTheDocument();
  await chat.send("First message");
  await vi.waitFor(() => expect(chat.cloud.actions).toEqual(["wake"]));
  await act(() => reconnect(CLOUD));
  await expect.element(missing).toBeVisible();
  expect(composerText()).toBe("First message");
  expect(chat.cloud.launches).toHaveLength(0);
});

const HELD = "Your message wasn’t sent. Choose another model, then send again.";

it("a picked model the company gateway doesn't have keeps the message, says which, and another one then goes out (core#2179)", async () => {
  await using chat = await companyDraft("company-picked-missing", "none");
  await pick(chat.draftId, { ...ASTRA, model: "gpt-5.4" });
  await chat.send("First message");
  await expect.element(page.getByText("Your company gateway doesn’t have GPT-5.4")).toBeVisible();
  await expect.element(page.getByText(HELD)).toBeVisible();
  expect(composerText()).toBe("First message");
  expect(pickerLabel()).toContain("GPT-5.4");
  expect(chat.cloud.launches).toHaveLength(0);

  await openPicker();
  await page
    .getByRole("option", { name: /Opus 5\.6/ })
    .first()
    .click();
  await vi.waitFor(() => expect(page.getByText(HELD).elements()).toHaveLength(0));
  await userEvent.keyboard("{Escape}");
  expect(chat.cloud.launches).toHaveLength(0);
  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await chat.sent(OPUS_THERE);
});

it("a model only shown that the company gateway doesn't have isn't replaced unseen: its first one shows for the next Send (core#2179)", async () => {
  await using chat = await companyDraft("company-shown-missing", "none", {
    there: [WORKSPACE_CLAUDE, CODEX_THERE!],
  });
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await chat.send("First message");
  await expect.element(page.getByText("Your company gateway doesn’t have Opus 5.6")).toBeVisible();
  expect(composerText()).toBe("First message");
  await vi.waitFor(() => expect(pickerLabel()).toContain("Haiku 5.5"));
  expect(chat.cloud.launches).toHaveLength(0);
  await page.getByRole("button", { name: "Submit message", exact: true }).click();
  await chat.sent(OWN_DEFAULT);
});

it("a model picked from the company gateway's list is the same LibraOS model once the chat runs on this computer (core#2179)", async () => {
  await using chat = await companyDraft("company-back-here", "connected");
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await pick(chat.draftId, { ...ASTRA_THERE, options: LOW });
  await act(() => setRunOnTarget(chat.draftId, null));
  await vi.waitFor(() => expect(pickerLabel()).toMatch(/GPT-6\.3 Astra.*Low/));
  await chat.send("Stay here");
  await chat.sent({ ...ASTRA, options: LOW });
  expect(chat.cloud.actions).toEqual([]);
});

const fanoutOf = (environmentId: EnvironmentId, draft: string) =>
  draftFanoutSelectionsAtom(
    scopedThreadKey(scopeThreadRef(environmentId, ThreadId.make(`thread-${draft}`))),
  );

it("a LibraOS model picked for a workspace on the person's own gateway goes out as that gateway's (core#2179)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  cloud.control.ownGateway = true;
  const draftId = newDraft("own-gateway-same-model");
  await using _app = await mount(draftId);
  await using _machine = await freshCloudMachine(true);
  await pick(draftId, FABLE);
  await pickCloud(draftId);
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: FABLE_THERE });
});

// Continue in Cloud (core#2172): an existing chat of this computer moves to the workspace.

// A folder of documents, which Cloud can't open: it gets a project's files through Git (core#2183).

const FILES_STAY = "Runs on this computer, because Cloud can’t open the files in this folder.";
const ASKS = "Not sent yet: this folder’s files stay on this computer";
const button = (name: string) => page.getByRole("button", { name, exact: true });

it("a chat in a folder with no Git remote runs where its files are, though Cloud is the company's default, and says so (core#2183)", async () => {
  await using chat = await companyDraft("company-folder", "connected", { remote: false });
  await expect.element(page.getByText(FILES_STAY)).toBeVisible();
  // This computer's own default, not the company gateway's.
  await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
  const { innerWidth, innerHeight } = window;
  await page.viewport(1400, 900);
  await button("Run on").click();
  await expect
    .element(page.getByRole("menuitemradio", { name: /^Local/ }))
    .toHaveAttribute("aria-checked", "true");
  await userEvent.keyboard("{Escape}");
  await page.viewport(innerWidth, innerHeight);
  await chat.send("Change the price in quote.txt");
  await chat.sent(FABLE);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(PROJECT_ID);
  expect(chat.cloud.actions).toEqual([]);
});

it("Cloud picked for such a folder asks before it sends, and Run on this computer sends what the box shows then with the same model (core#2183)", async () => {
  await using chat = await companyDraft("company-folder-here", "connected", { remote: false });
  await act(() => chooseCloud(chat.draftId, ACCOUNT));
  await expect.element(page.getByText(FILES_STAY)).not.toBeInTheDocument();
  await pick(chat.draftId, { ...ASTRA_THERE, options: LOW });
  await chat.send("Change the price");
  await expect.element(page.getByText(ASKS)).toBeVisible();
  await type(" in quote.txt");
  expect(chat.cloud.launches).toHaveLength(0);
  await button("Run on this computer").click();
  await chat.sent({ ...ASTRA, options: LOW });
  expect(chat.cloud.launches[0]).toMatchObject({
    initialMessage: { text: "Change the price in quote.txt" },
  });
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(PROJECT_ID);
  expect(chat.cloud.actions).toEqual([]);
  expect(useRunOnStore.getState().choices[chat.draftId]).toEqual({ kind: "here" });
});

it("a model only the company gateway has isn't replaced once such a chat runs on this computer: the message stays in the box (core#2183)", async () => {
  await using chat = await companyDraft("company-folder-model", "connected", { remote: false });
  await act(() => chooseCloud(chat.draftId, ACCOUNT));
  await pick(chat.draftId, OWN_DEFAULT);
  await chat.send("Change the price");
  await button("Run on this computer").click();
  await expect
    .element(page.getByText(/^The model you chose isn’t available on that machine right now/))
    .toBeVisible();
  expect(composerText()).toBe("Change the price");
  expect(useRunOnStore.getState().progress).toEqual({});
  expect(chat.cloud.launches).toHaveLength(0);
});

it("Send without the files goes to Cloud, and isn't asked again when a step fails first (core#2183)", async () => {
  await using chat = await companyDraft("company-folder-cloud", "none", { remote: false });
  await act(() => chooseCloud(chat.draftId, ACCOUNT));
  await chat.send("Write a poem");
  await expect.element(page.getByText(ASKS)).toBeVisible();
  expect(chat.cloud.actions).toEqual([]);
  chat.cloud.control.listFails = true;
  await button("Send without the files").click();
  await expect.element(page.getByText(/^Temporary outage/)).toBeVisible();
  chat.cloud.control.listFails = false;
  await button("Retry").click();
  await vi.waitFor(() => expect(chat.cloud.opens).toHaveLength(1));
  await vi.waitFor(() => expect(useRunOnStore.getState().progress).toEqual({}));
  expect(chat.cloud.launches).toHaveLength(0);
  await button("Submit message").click();
  await chat.sent(OPUS_THERE);
  expect(page.getByText(ASKS).elements()).toHaveLength(0);
});

it("asks the same of an account without a company gateway (core#2183)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const draftId = newDraft("own-folder");
  await using _app = await mount(draftId);
  await using machine = await freshCloudMachine(true);
  expect(page.getByText(FILES_STAY).elements()).toHaveLength(0);
  await act(() => {
    chooseCloud(draftId, ACCOUNT);
    confirmCloud({ perDay: 2, perMonth: 20 });
  });
  await type("Write a poem");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(ASKS)).toBeVisible();
  expect(cloud.machineActions).toEqual([]);
  await button("Send without the files").click();
  const home = await machine.created;
  expect(home.workspaceRoot).toBe("/workspace/home");
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
});

// The same folder where this computer's server can copy it to the workspace (core#2185).

const DOCS_COPY = scopeProjectRef(CLOUD, HOME);
/**
 * The server copies the draft's folder to the workspace's `home` project, unless it says why not.
 * `listedAfter`: its list of copies reaches the app this many milliseconds after the answer.
 */
function copyingServer(refuse?: () => AgentdFolderSyncError | null, listedAfter = 0) {
  const server = fakeFolderSync();
  server.control.start = ({ projectId }) => {
    const refused = refuse?.() ?? null;
    if (refused !== null) return refused;
    const folder = folderState(projectId, DOCS_COPY);
    if (listedAfter === 0) server.set(folder);
    else window.setTimeout(() => server.set(folder), listedAfter);
    return { folderId: folder.folderId, ...DOCS_COPY };
  };
  return server;
}
const copyDialog = () => page.getByRole("dialog", { name: "Copy client-docs to Cloud?" });

it("a folder outside Git goes to Cloud as a copy: it asks once and says what stays, then sends there with the folder up to date (core#2185)", async () => {
  // Longer than a message takes that waits for nothing.
  using server = copyingServer(undefined, 400);
  await using chat = await companyDraft("folder-copy", "connected", { remote: false });
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  expect(page.getByText(FILES_STAY).elements()).toHaveLength(0);
  await chat.send("Change the price in quote.txt");
  await expect.element(copyDialog().getByText("12 files, 3.24 MB")).toBeVisible();
  await expect
    .element(copyDialog().getByText("Files that can hold passwords or keys: .env"))
    .toBeVisible();
  expect(server.calls).not.toContain("start");
  expect(chat.cloud.launches).toHaveLength(0);
  await button("Copy to Cloud").click();
  await chat.sent(OPUS_THERE);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(HOME);
  expect(server.calls.filter((call) => call !== "check")).toEqual(["start", "up to date"]);
});

it("Run on this computer in that question sends from the folder, and its next chats stay there without a word (core#2185)", async () => {
  using server = copyingServer();
  await using chat = await companyDraft("folder-here", "connected", { remote: false });
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await chat.send("Change the price in quote.txt");
  await copyDialog().getByRole("button", { name: "Run on this computer" }).click();
  // The model it showed as they chose, not this computer's own default (core#2187).
  await chat.sent(OPUS);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(PROJECT_ID);
  expect(server.calls).not.toContain("start");
  const next = newDraft("folder-here-next");
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: next } }));
  await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
  expect(page.getByText(FILES_STAY).elements()).toHaveLength(0);
  await chat.send("And the date");
  await chat.sent(FABLE, 2);
  expect(server.calls).not.toContain("start");
});

it("a folder too large to copy runs on this computer and says why (core#2185)", async () => {
  using server = copyingServer();
  server.control.check = { allowed: false, name: "client-docs", refusal: "too_large" };
  await using chat = await companyDraft("folder-too-large", "connected", { remote: false });
  await expect
    .element(
      page.getByText(
        "Runs on this computer, because this folder is over the 50 MB Cloud can take.",
      ),
    )
    .toBeVisible();
  await chat.send("Change the price in quote.txt");
  await chat.sent(FABLE);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(PROJECT_ID);
  expect(chat.cloud.actions).toEqual([]);
});

it("a copy that can't be made keeps the message and says why, and Try again sends it once it can (core#2185)", async () => {
  let refused: AgentdFolderSyncError | null = new AgentdFolderSyncError({
    reason: "workspace_older",
    message: "The server's words.",
  });
  using server = copyingServer(() => refused);
  await using chat = await companyDraft("folder-not-copied", "connected", { remote: false });
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await chat.send("Change the price in quote.txt");
  await button("Copy to Cloud").click();
  await expect
    .element(page.getByText("Not sent yet: couldn’t copy this folder to Cloud"))
    .toBeVisible();
  await expect
    .element(page.getByText(/^Your workspace still runs an older LibraOS Next/))
    .toBeVisible();
  expect(composerText()).toBe("Change the price in quote.txt");
  expect(button("Send without the files").elements()).toHaveLength(0);
  expect(chat.cloud.launches).toHaveLength(0);
  refused = null;
  await button("Try again").click();
  await chat.sent(OPUS_THERE);
  expect(server.calls.filter((call) => call === "start")).toHaveLength(2);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(HOME);
});

it.for(["a remote", "none"] as const)(
  "a Send waits until this computer has looked for the folder's Git remote, and finds %s (core#2183)",
  async (found) => {
    await using chat = await companyDraft(`company-folder-unread-${found === "none"}`, "none", {
      unread: DOCUMENTS[found],
      projectId: DOCUMENTS[found].id,
    });
    await chat.send("First message");
    await expect
      .element(page.getByText("Checking whether Cloud can open the files in this folder…"))
      .toBeVisible();
    expect(page.getByText(FILES_STAY).elements()).toHaveLength(0);
    expect(chat.cloud.actions).toEqual([]);
    expect(chat.cloud.launches).toHaveLength(0);
    await act(() => findRemote(found === "none" ? null : PRIVATE.repositoryIdentity));
    if (found === "none") {
      await chat.sent(FABLE);
      expect(JSON.stringify(chat.cloud.launches[0])).toContain(DOCUMENTS.none.id);
      expect(chat.cloud.actions).toEqual([]);
      return;
    }
    // The model it showed as it was sent.
    await chat.sent(FABLE_THERE);
    expect(chat.cloud.opens).toMatchObject([{ repo: "alice/private" }]);
    expect(chat.cloud.actions).toEqual(["open", "checkout"]);
  },
);

it("Run on this computer in that question sends with the model that was shown, also when nobody picked one (core#2187)", async () => {
  await using chat = await companyDraft("company-folder-shown", "connected", { remote: false });
  await act(() => chooseCloud(chat.draftId, ACCOUNT));
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await chat.send("Change the price");
  await button("Run on this computer").click();
  // Not this computer's own default, Fable 5.2.
  await chat.sent(OPUS);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(PROJECT_ID);
});

it("a Send that waits for both the account and the folder goes out from here when there is no company gateway (core#2187)", async () => {
  const folder = DOCUMENTS["a remote"];
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY, unread: folder });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  const account = Promise.withResolvers<void>();
  using _answered = { [Symbol.dispose]: () => account.resolve() };
  await using _draft = await enterpriseDraft("company-both-unread", null, account.promise, {
    projectId: folder.id,
  });
  expect(readCompanyCloud().state).toBe("unread");
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(page.getByText("Checking whether Cloud can open the files in this folder…"))
    .toBeVisible();
  await act(() => account.resolve());
  await vi.waitFor(() => expect(readCompanyCloud().state).toBe("none"));
  expect(cloud.launches).toHaveLength(0);
  await act(() => findRemote(PRIVATE.repositoryIdentity));
  await vi.waitFor(() => expect(cloud.launches).toHaveLength(1));
  expect(cloud.launches[0]).toMatchObject({ modelSelection: FABLE });
  expect(JSON.stringify(cloud.launches[0])).toContain(folder.id);
  expect(cloud.actions).toEqual([]);
});

it("a project added where a folder's was removed waits for its own look at the folder (core#2187)", async () => {
  const added = ProjectId.make("project-letters-clone");
  await using chat = await companyDraft("company-folder-replaced", "none", {
    unread: DOCUMENTS.none,
    projectId: DOCUMENTS.none.id,
  });
  await act(() => findRemote(null));
  await expect.element(page.getByText(FILES_STAY)).toBeVisible();
  await act(() => replaceProject(DOCUMENTS.none.id, added));
  await vi.waitFor(() => expect(readProject(scopeProjectRef(ENVIRONMENT_ID, added))).toBeTruthy());
  const next = newDraft("company-folder-replaced-next", added);
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: next } }));
  await expect.element(page.getByText(FILES_STAY)).not.toBeInTheDocument();
  await chat.send("First message");
  await expect
    .element(page.getByText("Checking whether Cloud can open the files in this folder…"))
    .toBeVisible();
  expect(chat.cloud.launches).toHaveLength(0);
  await act(() => findRemote(PRIVATE.repositoryIdentity));
  await chat.sent(FABLE_THERE);
  expect(chat.cloud.opens).toMatchObject([{ repo: "alice/private" }]);
});

const NEEDS_GIT =
  "Runs on this computer, because Cloud needs Git for this project and Git isn’t installed here.";
const ASKS_FOR_GIT = "Not sent yet: Cloud needs Git for this project";

it("a project in Git on a computer without Git runs there and says why, and goes to Cloud once Git is installed (core#2187)", async () => {
  const folder = DOCUMENTS["a remote"];
  let needsGit = true;
  const looks: unknown[] = [];
  using _git = answerRpc(WS_METHODS.agentdFolderGit, (input) =>
    Effect.sync(() => {
      looks.push(input);
      return { needsGit };
    }),
  );
  // An earlier test's answer for this folder is still fresh.
  const cwd = `/workspace/${folder.title}`;
  await act(() =>
    appAtomRegistry.refresh(
      agentdEnvironment.folderGit({ environmentId: ENVIRONMENT_ID, input: { cwd } }),
    ),
  );
  await using chat = await companyDraft("company-needs-git", "none", {
    unread: folder,
    projectId: folder.id,
  });
  await expect.element(page.getByText(NEEDS_GIT)).toBeVisible();
  expect(looks[0]).toEqual({ cwd });
  await chat.send("First message");
  await chat.sent(FABLE);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(folder.id);

  // Cloud picked for the next one: it asks, and looks again at each Send.
  const next = newDraft("company-needs-git-next", folder.id);
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: next } }));
  await act(() => chooseCloud(next, ACCOUNT));
  await chat.send("Second message");
  await expect.element(page.getByText(ASKS_FOR_GIT)).toBeVisible();
  await expect.element(button("Run on this computer")).toBeVisible();
  expect(chat.cloud.launches).toHaveLength(1);
  needsGit = false;
  await button("Submit message").click();
  await expect
    .element(page.getByText("Checking whether Cloud can open the files in this folder…"))
    .toBeVisible();
  await act(() => findRemote(PRIVATE.repositoryIdentity));
  await chat.sent(OPUS_THERE, 2);
  expect(chat.cloud.opens).toMatchObject([{ repo: "alice/private" }]);
});

it("the project's settings offer a copy in Cloud for a folder outside Git, and not for a repository this computer can't read (core#2185, core#2187)", async () => {
  using _server = copyingServer();
  using _git = answerRpc(WS_METHODS.agentdFolderGit, () => Effect.succeed({ needsGit: true }));
  const folder = DOCUMENTS["a remote"];
  // An earlier test's answer for this folder is still fresh.
  const input = { cwd: `/workspace/${folder.title}` };
  await act(() =>
    appAtomRegistry.refresh(agentdEnvironment.folderGit({ environmentId: ENVIRONMENT_ID, input })),
  );
  await using _chat = await companyDraft("company-folder-settings", "connected", {
    remote: false,
    unread: folder,
  });
  const settingsOf = (projectId: ProjectId) => {
    const project = readProject(scopeProjectRef(ENVIRONMENT_ID, projectId))!;
    return render(
      <AppAtomRegistryProvider>
        <FolderCloudSettings
          members={[{ ...project, physicalProjectKey: projectId, environmentLabel: null }]}
        />
      </AppAtomRegistryProvider>,
      { router: false },
    );
  };
  const offer = page.getByRole("switch", { name: "Start new chats in Cloud" });
  {
    await using _settings = await settingsOf(PROJECT_ID);
    await expect.element(offer).toBeVisible();
  }
  await using _settings = await settingsOf(folder.id);
  await vi.waitFor(() =>
    expect(readCloudFiles(scopeProjectRef(ENVIRONMENT_ID, folder.id))).toBe("needsGit"),
  );
  await expect.element(offer).not.toBeInTheDocument();
});

it("when nobody can say whether Cloud can open the folder, the message can still go out from here (core#2187)", async () => {
  await using chat = await companyDraft("company-folder-unsaid", "none", {
    unread: DOCUMENTS.none,
    projectId: DOCUMENTS.none.id,
  });
  // The wait for its server ends at once.
  const { setTimeout } = window;
  using _timeouts = vi
    .spyOn(window, "setTimeout")
    .mockImplementation(((run: () => void, ms?: number) =>
      setTimeout(run, ms === 20_000 ? 0 : ms)) as typeof window.setTimeout);
  await chat.send("First message");
  await expect.element(page.getByText(/couldn’t check yet whether Cloud can open/)).toBeVisible();
  await expect.element(button("Retry")).toBeVisible();
  await button("Run on this computer").click();
  await chat.sent(FABLE);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(DOCUMENTS.none.id);
  expect(chat.cloud.actions).toEqual([]);
});

const MODELS_OFF = "Your team’s owner turned off LibraOS models on this computer.";
const REFUSED_OFF =
  "Your team's Enterprise plan's model use is on your company gateway: https://gateway.example.com. Your team's owner turned off LibraOS models on this computer. Continue this chat in Cloud.";
const readBalanceAgain = () =>
  act(() => appAtomRegistry.refresh(libraosGatewayQueries.credits(ENVIRONMENT_ID)));
const balanceFailed = () =>
  AsyncResult.isFailure(appAtomRegistry.get(libraosGatewayQueries.credits(ENVIRONMENT_ID)));

it("with LibraOS models turned off here a new chat starts in Cloud, though this computer was chosen before, which still runs the person's own account (cloud#1043)", async () => {
  const gateway: GatewayAnswer = { setUp: "here" };
  await using chat = await companyDraft("models-off", "connected", {
    here: [...ENTERPRISE_HERE, { ...CLAUDE_PROVIDER, models: WORKSPACE_CLAUDE.models }],
    gateway,
  });
  await act(() => setRunOnTarget(chat.draftId, null));
  await vi.waitFor(() => expect(pickerLabel()).toContain("Fable 5.2"));
  const { innerWidth, innerHeight } = window;
  await page.viewport(1400, 900);
  await button("Run on").click();
  const local = page.getByRole("menuitemradio", { name: /^Local/ });
  const cloud = page.getByRole("menuitemradio", { name: "Cloud", exact: true });
  await expect.element(local).toHaveAttribute("aria-checked", "true");
  expect(page.getByText(MODELS_OFF).elements()).toHaveLength(0);
  await userEvent.keyboard("{Escape}");

  // The owner turns them off while the app runs.
  gateway.localModels = false;
  await readBalanceAgain();
  await vi.waitFor(() => expect(pickerLabel()).toContain("Opus 5.6"));
  await button("Run on").click();
  await expect.element(cloud).toHaveAttribute("aria-checked", "true");
  await expect.element(local.getByText(MODELS_OFF)).toBeVisible();

  // Chosen all the same: nothing is sent with a LibraOS model, nor with one nobody picked.
  await userEvent.keyboard("{Escape}");
  await act(() => setRunOnTarget(chat.draftId, null));
  const notice = page.getByRole("alert").filter({ hasText: MODELS_OFF });
  await expect.element(notice).toBeVisible();
  await chat.send("Fix the parser");
  expect(composerText()).toBe("Fix the parser");
  expect(chat.cloud.launches).toHaveLength(0);

  await notice.getByRole("button", { name: "Choose model" }).click();
  await expect
    .element(page.getByRole("option", { name: /Fable 5\.2/ }).first())
    .toHaveAttribute("aria-disabled", "true");
  await userEvent.keyboard("{Escape}");
  await pick(chat.draftId, OWN_CLAUDE);
  await expect.element(notice).not.toBeInTheDocument();
  await button("Submit message").click();
  await chat.sent(OWN_CLAUDE);
  expect(JSON.stringify(chat.cloud.launches[0])).toContain(PROJECT_ID);
  expect(chat.cloud.actions).toEqual([]);

  // The next one is for Cloud again, until they are on again.
  const next = newDraft("models-off-next");
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: next } }));
  await chat.send("And its tests");
  await vi.waitFor(() => expect(chat.cloud.launches).toHaveLength(2));
  expect(JSON.stringify(chat.cloud.launches[1])).not.toContain('"instanceId":"libraos');
  expect(chat.cloud.launches[1]).toMatchObject({
    modelSelection: { instanceId: expect.stringContaining("gw-workspace-") },
  });
  await page.viewport(innerWidth, innerHeight);
});

it("a folder whose chats stayed on this computer is asked about again while LibraOS models are off here, and the message waits (cloud#1043)", async () => {
  using server = copyingServer();
  const gateway: GatewayAnswer = { setUp: "here" };
  await using chat = await companyDraft("models-off-folder", "connected", {
    remote: false,
    gateway,
  });
  await chat.send("Change the price in quote.txt");
  await copyDialog().getByRole("button", { name: "Run on this computer" }).click();
  await chat.sent(OPUS);

  gateway.localModels = false;
  await readBalanceAgain();
  const next = newDraft("models-off-folder-next");
  await act(() => chat.router.navigate({ to: "/draft/$draftId", params: { draftId: next } }));
  await chat.send("And the date");
  await copyDialog().getByRole("button", { name: "Run on this computer" }).click();
  const notice = page.getByRole("alert").filter({ hasText: MODELS_OFF });
  await expect.element(notice).toBeVisible();
  expect(composerText()).toBe("And the date");
  expect(chat.cloud.launches).toHaveLength(1);

  await notice.getByRole("button", { name: "Run in Cloud" }).click();
  await expect.element(notice).not.toBeInTheDocument();
  await button("Submit message").click();
  await button("Copy to Cloud").click();
  await vi.waitFor(() => expect(chat.cloud.launches).toHaveLength(2));
  expect(JSON.stringify(chat.cloud.launches[1])).toContain(HOME);
  expect(server.calls).toContain("start");
});

it("while LibraOS models are off here, a gateway key of the person's own no longer keeps a new chat here: its Send asks (cloud#1043)", async () => {
  using _environment = workspaceOnOwnGateway({ listed: true, there: COMPANY });
  using cloud = cloudWorkspace(Promise.resolve(), CLOUD);
  Object.assign(cloud.control, { newOnes: "gateway", address: PERSONAL_GATEWAY });
  await using _draft = await enterpriseDraft("models-off-own-key", {
    ownChoice: true,
    localModels: false,
  });
  await vi.waitFor(() => expect(readCompanyCloud()).toMatchObject({ ownChoice: true }));
  await type("First message");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText(OWN_KEY_SET)).toBeVisible();
  expect(composerText()).toBe("First message");
  expect(cloud.launches).toHaveLength(0);
});

const PI_HERE = {
  ...CODEX_PROVIDER,
  instanceId: "libraosPi",
  driver: "pi",
  displayName: "Pi · LibraOS",
  models: ["libraos/qwen/qwen3-coder", "libraos/anthropic/claude-haiku-5-5"].map((slug) => ({
    slug,
    name: slug,
    isCustom: false,
    capabilities: null,
  })),
};
/** An agent whose first check isn't done, so it lists nothing yet. */
const OPENCODE_UNREAD = {
  ...PI_HERE,
  instanceId: "libraosOpencode",
  driver: "opencode",
  displayName: "OpenCode · LibraOS",
  installed: false,
  status: "warning",
  auth: { status: "unknown" },
  models: [],
};
const PI_THERE = {
  ...PI_HERE,
  instanceId: "gw-workspace-pi",
  displayName: "Pi · Workspace",
  models: [
    { slug: "gw_workspace/qwen3-coder", name: "Qwen3 Coder", isCustom: true, capabilities: null },
  ],
};
const HAIKU_HERE = {
  instanceId: ProviderInstanceId.make("libraosClaude"),
  model: "claude-haiku-5-5",
};
const MOVED = ThreadId.make("thread:import:0123456789abcdef0123456789abcdef");

/** Ends the machine's connection and makes it again, so everything of it is read anew. */
async function readMachineAgain(environmentId: EnvironmentId) {
  const phase = () => readEnvironment(environmentId)?.connection.phase;
  machines.drop.get(environmentId)?.();
  await vi.waitFor(() => expect(phase()).not.toBe("connected"));
  await act(() => reconnect(environmentId));
  await vi.waitFor(() => expect(phase()).toBe("connected"));
}

type Answer = () => Effect.Effect<unknown, ThreadHandoffError>;
/** A move whose answer was lost: what its server says of the chat itself is all there is. */
const lostReply = (chat: ThreadId, handoff: Parameters<typeof setThreadHandoff>[1]) =>
  Effect.sync(() => setThreadHandoff(chat, handoff)).pipe(
    Effect.andThen(
      Effect.fail(new ThreadHandoffError({ reason: "failed", message: "Lost.", confirming: true })),
    ),
  );
const inPi = (model: string) => ({ instanceId: ProviderInstanceId.make("libraosPi"), model });
const OWN_CLAUDE = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-haiku-5-5",
};
const OWN_CHATGPT = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" };
/** Each test's own chat: its model, and its project when it isn't a No project chat. */
const CHATS: Readonly<Record<string, readonly [ModelSelection, ProjectId?]>> = {
  plain: [HAIKU_HERE, WIDGET.id],
  qwen: [inPi("libraos/qwen/qwen3-coder")],
  "claude-in-pi": [inPi("libraos/anthropic/claude-haiku-5-5")],
  missing: [FABLE],
  own: [OWN_CLAUDE],
  "own-chatgpt": [OWN_CHATGPT],
  "no-project": [HAIKU_HERE],
  "no-remote": [HAIKU_HERE, HOME],
  private: [HAIKU_HERE, PRIVATE.id],
  letters: [HAIKU_HERE, DOCUMENTS.none.id],
  gone: [inPi("libraos/anthropic/claude-opus-5-6")],
  offered: [inPi("libraos/qwen/qwen3-coder")],
  refused: [inPi("libraos/qwen/qwen3-coder")],
  "off-pi": [inPi("libraos/qwen/qwen3-coder")],
  "off-own": [OWN_CLAUDE],
  "off-refused": [HAIKU_HERE],
  "off-before": [HAIKU_HERE],
  unread: [
    {
      instanceId: ProviderInstanceId.make("libraosOpencode"),
      model: "libraos/openai/gpt-6.3-astra",
    },
  ],
};

/**
 * Chats of this computer, for an account on its company gateway, with the workspace connected.
 * `answers` are the link's and the move's; every step taken is in `steps`.
 */
async function companyChats() {
  await using stack = new AsyncDisposableStack();
  const environment = installFakeEnvironment(
    Object.entries(CHATS).map(([name, [model, projectId]]) => ({
      ...threadWithHistory(name, 1, model),
      ...(projectId === undefined ? {} : { projectId }),
      ...(name === "refused" ? { lastErrorCode: "model_not_offered" } : {}),
      ...(name === "off-refused" || name === "off-before"
        ? { lastErrorCode: "model_use_on_gateway", lastError: REFUSED_OFF }
        : {}),
      // Later than any read of the plan here.
      ...(name === "off-refused"
        ? {
            runs: threadWithHistory(name, 1, model).runs.map((run) => ({
              ...run,
              completedAt: DateTime.makeUnsafe("2099-01-01T00:00:00.000Z"),
            })),
          }
        : {}),
    })),
    {
      extraProjects: [{ id: HOME, title: "home" }, WIDGET, PRIVATE, DOCUMENTS.none],
      unreadFolder: DOCUMENTS.none.id,
      scratchWorkspaceRoot: "/workspace/render",
      providers: [
        CODEX_PROVIDER,
        { ...CLAUDE_PROVIDER, models: LIBRAOS_CLAUDE.models.concat(WORKSPACE_CLAUDE.models) },
        { ...LIBRAOS_CLAUDE, models: LIBRAOS_CLAUDE.models.concat(WORKSPACE_CLAUDE.models) },
        PI_HERE,
        OPENCODE_UNREAD,
        WORKSPACE_CLAUDE,
        PI_THERE,
      ],
      settings: {
        customGateways: [
          {
            id: "workspace",
            name: "Workspace",
            url: "https://gateway.example.com",
            format: "both",
            modelAgents: { "claude-haiku-5-5": ["claude"], "qwen3-coder": ["codex", "pi"] },
          },
        ],
        providerInstances: Object.fromEntries(
          [
            ["libraosClaude", "claudeAgent"],
            ["libraosPi", "pi"],
            ["libraosOpencode", "opencode"],
            ["gw-workspace-claude", "claudeAgent"],
            ["gw-workspace-pi", "pi"],
          ].map(([id, driver]) => [id, { driver, enabled: true }]),
        ),
      },
      capabilities: { peerLinks: true, threadHandoffBlocked: true },
      acceptCommands: true,
    },
  );
  hiddenProviders.set(ENVIRONMENT_ID, ["gw-workspace-claude", "gw-workspace-pi"]);
  hiddenProviders.set(CLOUD, ["libraosClaude", "libraosPi", "libraosOpencode"]);
  stack.defer(() => {
    hiddenProviders.clear();
    signedOutProviders.clear();
    loadingProviders.clear();
    subscriptions.clear();
    olderServers.clear();
    environment[Symbol.dispose]();
  });
  const cloud = stack.use(cloudWorkspace(Promise.resolve(), CLOUD));
  cloud.control.newOnes = "gateway";
  cloud.control.ownGateway = true;
  const linked: Answer = () =>
    Effect.succeed({ kind: "linked", name: "cloud", environmentId: CLOUD });
  // As while the chat's turn runs: it moves later, and the app stays where it is.
  const waits: Answer = () =>
    Effect.succeed({
      state: "pending",
      handoffId: "handoff-1",
      environmentId: CLOUD,
      label: "Cloud",
    });
  const unanswered: Answer = () => Effect.die("no update was expected");
  const answers = { link: linked, start: waits, update: unanswered };
  const steps: string[] = [];
  const moves: unknown[] = [];
  stack.use(
    answerRpc(WS_METHODS.agentdWorkspaceMachine, (input: { readonly action: string }) =>
      Effect.suspend(() => {
        steps.push(input.action);
        return input.action === "link" || input.action === "update"
          ? answers[input.action]()
          : Effect.succeed({ kind: "status", name: "cloud", environmentId: CLOUD });
      }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.threadHandoffStart, (input: unknown) =>
      Effect.suspend(() => {
        steps.push("move");
        moves.push(input);
        return answers.start();
      }),
    ),
  );
  stack.use(answerRpc(WS_METHODS.threadHandoffAdopt, () => Effect.succeed({})));
  stack.use(
    answerRpc(WS_METHODS.threadHandoffStays, () =>
      Effect.succeed({ olderMessages: false, attachments: false }),
    ),
  );
  stack.use(
    answerRpc(WS_METHODS.projectsEnsureScratch, () => Effect.succeed({ projectId: PROJECT_ID })),
  );
  const gateway: GatewayAnswer = { setUp: "here", usageCounted: true };
  const { router } = stack.use(await enterpriseDraft("switch-draft", gateway));
  // An earlier test can leave this computer's updates ended: read again, it lists these chats.
  await readMachineAgain(ENVIRONMENT_ID);
  await vi.waitFor(() =>
    expect(
      readThreadShell({ environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("plain") }),
    ).toBeTruthy(),
  );
  stack.use(await addMachine(CLOUD, "Cloud"));
  markCloudMachine(CLOUD, "cloud");
  const opened = stack.move();
  return {
    cloud,
    gateway,
    answers,
    steps,
    moves,
    path: () => router.state.location.pathname,
    goTo: (environmentId: EnvironmentId, chat: string) =>
      act(() =>
        router.navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId, threadId: chat },
        }),
      ),
    open: (chat: string) =>
      act(() => openCloudSwitch({ environmentId: ENVIRONMENT_ID, threadId: ThreadId.make(chat) })),
    /** Whose subscription each machine's own agents are signed in to. */
    signedInAs: async (accounts: ReadonlyMap<EnvironmentId, string>) => {
      const changed = [ENVIRONMENT_ID, CLOUD].filter(
        (id) => accounts.get(id) !== subscriptions.get(id),
      );
      subscriptions.clear();
      for (const [id, email] of accounts) subscriptions.set(id, email);
      await Promise.all(changed.map(readMachineAgain));
      await vi.waitFor(() => {
        for (const [id, email] of accounts)
          expect(
            readEnvironmentProviders(id)?.find(({ instanceId }) => instanceId === "claudeAgent")
              ?.auth.email,
          ).toBe(email);
      });
    },
    /** The workspace's own sign-ins, as its server says them once it is read again. */
    signedOutThere: async (instances: ReadonlyArray<string>) => {
      signedOutProviders.set(CLOUD, instances);
      await readMachineAgain(CLOUD);
      await vi.waitFor(() =>
        expect(
          (readEnvironmentProviders(CLOUD) ?? []).flatMap((provider) =>
            provider.auth.status === "unauthenticated" ? [provider.instanceId] : [],
          ),
        ).toEqual(instances),
      );
    },
    reset: async () => {
      await act(() => cancelCloudSwitch());
      Object.assign(answers, { link: linked, start: waits, update: unanswered });
      Object.assign(cloud.control, {
        listFails: false,
        none: false,
        agreement: "3.5",
        others: [],
        state: "running",
        wakeRefused: null,
        github: null,
      });
      for (const list of [steps, moves, cloud.opens, cloud.launches]) list.length = 0;
    },
    [Symbol.asyncDispose]: () => opened.disposeAsync(),
  };
}

const HAIKU_THERE = OWN_DEFAULT;
const continueButton = () => page.getByRole("button", { name: "Continue in Cloud" });
/** The row under the message box. */
const strip = () =>
  page.elementLocator(document.querySelector("[data-slot=composer-context-strip]")!);
const dialog = () => page.getByRole("dialog", { name: "Continue in Cloud" });
const confirm = () => userEvent.click(dialog().getByRole("button", { name: "Continue in Cloud" }));
const GONE = "Claude Opus 5.6 no longer runs in Pi on your plan";
const goneNotice = () => page.getByRole("alert").filter({ hasText: GONE });
const clearText = (chat: string) =>
  act(() =>
    useComposerDraftStore
      .getState()
      .setPrompt({ environmentId: ENVIRONMENT_ID, threadId: ThreadId.make(chat) }, ""),
  );
const messagesSent = () =>
  dispatchedCommands().filter((command) => command.type === "message.dispatch");
const LIMIT = /Your cloud workspace already has as many devices as your plan allows/;

type CompanyChats = Awaited<ReturnType<typeof companyChats>>;
const moved = async (chats: CompanyChats, modelSelection: ModelSelection, count = 1) => {
  await vi.waitFor(() => expect(chats.moves).toHaveLength(count));
  // The person writes the next message: a quiet move starts nothing there.
  expect(chats.moves.at(-1)).toMatchObject({ environmentId: CLOUD, quiet: { modelSelection } });
  expect(chats.cloud.launches).toEqual([]);
};

/** Says why, keeps the chat here, and a next try goes on without a second workspace. */
const afterFailure = async (chats: CompanyChats, at: "workspace" | "link" | "move") => {
  const works = { ...chats.answers };
  if (at === "link")
    chats.answers.link = () =>
      Effect.succeed({
        kind: "error",
        error: { code: "too_many_devices", message: "Engine's words." },
      });
  if (at === "move")
    chats.answers.start = () =>
      Effect.fail(new ThreadHandoffError({ reason: "failed", message: "It stopped." }));
  chats.cloud.control.listFails = at === "workspace";
  await chats.open("no-project");
  await confirm();
  await expect
    .element(dialog().getByText("The chat didn’t move. You can go on with it here."))
    .toBeVisible();
  const why = { workspace: /Temporary outage/, link: LIMIT, move: /It stopped/ }[at];
  await expect.element(dialog().getByText(why)).toBeVisible();
  expect(chats.moves).toHaveLength(at === "move" ? 1 : 0);

  const before = chats.moves.length;
  Object.assign(chats.answers, works);
  chats.cloud.control.listFails = false;
  await userEvent.click(dialog().getByRole("button", { name: "Retry" }));
  await moved(chats, HAIKU_THERE, before + 1);
  expect(chats.cloud.opens).toEqual([]);
};

const FLOWS: Readonly<Record<string, (chats: CompanyChats) => Promise<void>>> = {
  "keeps a chat in Pi there on an open model, and says nothing of the plan": async (chats) => {
    await chats.open("qwen");
    await expect.element(dialog()).toBeVisible();
    await expect.element(dialog().getByText(/of your plan/)).not.toBeInTheDocument();
    await confirm();
    await moved(chats, {
      instanceId: ProviderInstanceId.make("gw-workspace-pi"),
      model: "gw_workspace/qwen3-coder",
    });
  },

  "goes on in Claude Code with a chat in Pi on a Claude model, and says so first": async (
    chats,
  ) => {
    await chats.open("claude-in-pi");
    await expect
      .element(dialog().getByText(/Your company runs Haiku 5\.5 in Claude Code/))
      .toBeVisible();
    await confirm();
    await moved(chats, HAIKU_THERE);
  },

  "asks for one of the gateway's models when it lacks the chat's": async (chats) => {
    await chats.open("missing");
    await expect.element(dialog().getByText(/Fable 5\.2 isn’t available in Cloud/)).toBeVisible();
    await expect
      .element(dialog().getByRole("button", { name: "Continue in Cloud" }))
      .toBeDisabled();
    await expect.element(dialog().getByText(/of your plan/)).not.toBeInTheDocument();
    await userEvent.click(dialog().getByRole("combobox", { name: "Model to go on with" }));
    await userEvent.click(page.getByRole("option", { name: /Haiku 5\.5/ }));
    await expect.element(dialog().getByText(/Uses less of your plan/)).toBeVisible();
    await confirm();
    await moved(chats, HAIKU_THERE);
  },

  "goes on with company models from the person's own account unless they choose it": async (
    chats,
  ) => {
    await chats.open("own");
    await expect.element(dialog().getByRole("radio", { name: /Company models/ })).toBeChecked();
    await confirm();
    await moved(chats, HAIKU_THERE);
    await expect.element(dialog()).not.toBeInTheDocument();

    await chats.open("own");
    await userEvent.click(dialog().getByRole("radio", { name: /My own account/ }));
    await confirm();
    await moved(chats, OWN_CLAUDE, 2);
  },

  "signs the workspace in to the person's account in place, and moves nothing until then": async (
    chats,
  ) => {
    await chats.signedOutThere(["claudeAgent"]);
    using _state = answerRpc(WS_METHODS.providerAuthSubscribe, () =>
      Stream.concat(
        Stream.succeed({
          instanceId: "claudeAgent",
          phase: "idle",
          flowId: null,
          authorizationUrl: null,
          expiresAt: null,
          message: null,
        }),
        Stream.never,
      ),
    );
    const started: unknown[] = [];
    using _start = answerRpc(WS_METHODS.providerAuthStart, (input: unknown) => {
      started.push(input);
      return Effect.never;
    });
    const chooseOwn = async () => {
      await chats.open("own");
      await userEvent.click(dialog().getByRole("radio", { name: /My own account/ }));
      await confirm();
      await expect.element(dialog().getByRole("button", { name: "Sign in" })).toBeVisible();
    };
    // Closed: nothing moves.
    await chooseOwn();
    await userEvent.click(dialog().getByRole("button", { name: "Cancel", exact: true }));
    await expect.element(dialog()).not.toBeInTheDocument();
    expect(chats.moves).toEqual([]);

    // Not finished: company models are beside it.
    await chooseOwn();
    await userEvent.click(dialog().getByRole("button", { name: "Use company models" }));
    await moved(chats, HAIKU_THERE);

    await chooseOwn();
    await userEvent.click(dialog().getByRole("button", { name: "Sign in" }));
    // The vendor's own flow, in the workspace; nothing of this computer's sign-in goes along.
    await vi.waitFor(() =>
      expect(started).toEqual([{ instanceId: "claudeAgent", callbackMode: expect.any(String) }]),
    );
    expect(chats.moves).toHaveLength(1);
    await chats.signedOutThere([]);
    await moved(chats, OWN_CLAUDE, 2);
  },

  "signs in to ChatGPT there, and moves nothing while the sign-in fails": async (chats) => {
    await chats.signedOutThere(["codex"]);
    using _state = answerRpc(WS_METHODS.providerAuthSubscribe, () =>
      Stream.concat(
        Stream.succeed({
          instanceId: "codex",
          phase: "failed",
          flowId: null,
          authorizationUrl: null,
          expiresAt: null,
          message: "The sign-in took too long.",
        }),
        Stream.never,
      ),
    );
    await chats.open("own-chatgpt");
    await userEvent.click(dialog().getByRole("radio", { name: /My own account/ }));
    await confirm();
    await expect
      .element(dialog().getByText("Sign in to your ChatGPT account in your workspace."))
      .toBeVisible();
    await expect.element(dialog().getByText("The sign-in took too long.")).toBeVisible();
    await expect.element(dialog().getByRole("button", { name: "Retry sign-in" })).toBeVisible();
    await expect
      .element(dialog().getByRole("button", { name: "Use company models" }))
      .toBeVisible();
    expect(chats.moves).toEqual([]);
    await chats.signedOutThere([]);
    await moved(chats, OWN_CHATGPT);
  },

  "after a failure to read the workspaces": (chats) => afterFailure(chats, "workspace"),
  "after a failure to link": (chats) => afterFailure(chats, "link"),
  "after a failure to move": (chats) => afterFailure(chats, "move"),

  "Cancel before the move leaves the chat as it was, also when the step under way ends later":
    async (chats) => {
      const linking = Promise.withResolvers<void>();
      const answer = chats.answers.link;
      chats.answers.link = () => Effect.promise(() => linking.promise).pipe(Effect.flatMap(answer));
      await chats.open("no-project");
      await confirm();
      await expect
        .element(dialog().getByText("Linking this computer to your workspace…"))
        .toBeVisible();
      await userEvent.click(dialog().getByRole("button", { name: "Cancel", exact: true }));
      await act(async () => {
        linking.resolve();
        await linking.promise;
      });
      await expect.element(dialog()).not.toBeInTheDocument();
      expect(chats.moves).toEqual([]);
    },

  "refuses a project Cloud can't get, before anything is opened": async (chats) => {
    await chats.open("no-remote");
    await expect
      .element(dialog().getByText(/^This chat works on the files in this folder/))
      .toBeVisible();
    expect(dialog().getByRole("button", { name: "Continue in Cloud" }).elements()).toHaveLength(0);
    expect(chats.steps).toEqual([]);
  },

  "takes a folder outside Git along as a copy, and moves the chat into the copy's project (core#2185)":
    async (chats) => {
      using server = copyingServer();
      const checked = Promise.withResolvers<void>();
      server.control.checked = checked.promise;
      await chats.open("no-remote");
      // Chosen before it was known what goes: the person sees that first.
      await confirm();
      await expect
        .element(dialog().getByText("Checking whether Cloud can open the files in this folder…"))
        .toBeVisible();
      checked.resolve();
      await expect.element(dialog().getByText("12 files, 3.24 MB")).toBeVisible();
      expect(server.starts).toEqual([]);
      expect(chats.steps).toEqual([]);
      await confirm();
      await moved(chats, HAIKU_THERE);
      expect(chats.moves.at(-1)).toMatchObject({ projectId: DOCS_COPY.projectId });
      expect(server.calls.filter((call) => call !== "check")).toEqual(["start", "up to date"]);
    },

  "says the same, with nothing to retry, when that is found only after Continue (core#2187)":
    async (chats) => {
      await chats.open("letters");
      await confirm();
      await expect
        .element(dialog().getByText("Checking whether Cloud can open the files in this folder…"))
        .toBeVisible();
      await act(() => findRemote(null));
      await expect
        .element(dialog().getByText(/^This chat works on the files in this folder/))
        .toBeVisible();
      await expect
        .element(dialog().getByRole("button", { name: "Close", exact: true }).last())
        .toBeVisible();
      expect(dialog().getByRole("button", { name: "Retry" }).elements()).toHaveLength(0);
      expect(dialog().getByRole("alert").elements()).toHaveLength(0);
      expect(chats.steps).toEqual([]);
    },

  "asks for the agreement before it opens a workspace, and leaves a waiting move to the chat's notice":
    async (chats) => {
      chats.cloud.control.none = true;
      chats.cloud.control.agreement = null;
      const before = chats.path();
      await chats.open("no-project");
      await confirm();
      await expect.element(agreementText()).toBeVisible();
      expect(chats.cloud.opens).toEqual([]);
      await userEvent.click(acceptButton());
      await moved(chats, HAIKU_THERE);
      expect(chats.cloud.opens).toMatchObject([{ action: "open", limits: COMPANY_LIMITS }]);
      await expect.element(dialog()).not.toBeInTheDocument();
      expect(chats.path()).toBe(before);
    },

  "tries again the move that failed: Continue in Cloud, or Continue on another machine": async (
    chats,
  ) => {
    using _options = answerRpc(WS_METHODS.threadHandoffOptions, () =>
      Effect.succeed({ scratch: true, options: [] }),
    );
    const failed = {
      state: "failed",
      environmentId: CLOUD,
      label: "Cloud",
      lastError: "English for an agent.",
    } as const;
    const chat = ThreadId.make("no-project");
    act(() => setThreadHandoff(chat, { ...failed, handoffId: "manual" }));
    await chats.goTo(ENVIRONMENT_ID, "no-project");
    await expect.element(page.getByText("English for an agent.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    expect(useCloudSwitchStore.getState().open).toBeNull();
    expect(appAtomRegistry.get(threadHandoffDialog.atom)).toMatchObject({
      threadRef: { threadId: chat },
    });
    await act(() => appAtomRegistry.set(threadHandoffDialog.atom, null));

    act(() =>
      setThreadHandoff(chat, { ...failed, handoffId: "cloud", quiet: true, unanswered: true }),
    );
    await expect
      .element(page.getByText(/^Cloud didn’t answer\. The chat is still here/))
      .toBeVisible();
    await expect.element(page.getByText("English for an agent.")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.element(dialog()).toBeVisible();
    act(() => setThreadHandoff(chat, undefined));
  },

  "says that the plan took the chat's model from its agent, keeps the message, and offers Cloud or another model (core#2205)":
    async (chats) => {
      const { innerWidth, innerHeight } = window;
      await page.viewport(1280, 900);
      await chats.goTo(ENVIRONMENT_ID, "gone");
      await expect.element(goneNotice()).toBeVisible();
      await type("Go on with this");
      await expect.element(button(GONE)).toBeDisabled();
      const gone = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("gone") };
      const file = new File(["png"], "plan.png", { type: "image/png" });
      const image = {
        type: "image",
        id: "gone-image",
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: "data:image/png;base64,",
        file,
      } as const;
      await act(() => useComposerDraftStore.getState().addImage(gone, image));
      await userEvent.keyboard("{Enter}");
      expect(composerText()).toBe("Go on with this");
      expect(useComposerDraftStore.getState().getComposerDraft(gone)?.images).toMatchObject([
        { id: image.id },
      ]);
      expect(messagesSent()).toEqual([]);
      await act(() => useComposerDraftStore.getState().removeImage(gone, image.id));
      await expect
        .element(goneNotice().getByRole("button", { name: "Choose model" }))
        .toBeVisible();
      await userEvent.click(goneNotice().getByRole("button", { name: "Continue in Cloud" }));
      await expect.element(dialog()).toBeVisible();
      await act(() => cancelCloudSwitch());

      // Signed out, the chat can't go to Cloud.
      {
        using _signedOut = answerRpc(WS_METHODS.libraosGatewayStatus, () =>
          Effect.succeed({
            connected: false,
            models: [],
            agentd: null,
            account: null,
            signIn: null,
            notice: null,
          }),
        );
        await act(() => appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID)));
        await expect
          .element(goneNotice().getByRole("button", { name: "Continue in Cloud" }))
          .not.toBeInTheDocument();
        await userEvent.click(goneNotice().getByRole("button", { name: "Choose model" }));
        await userEvent.click(page.getByRole("option", { name: /qwen3-coder/ }));
        // The picker stays open on the model's effort.
        await userEvent.keyboard("{Escape}");
        await expect.element(goneNotice()).not.toBeInTheDocument();
        expect(composerText()).toBe("Go on with this");
        await expect.element(button("Submit message")).toBeEnabled();
      }
      await act(() => appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID)));

      // Never held back: a model still listed, a list not read yet, and a refusal while it is listed.
      for (const chat of ["offered", "unread", "refused"]) {
        await chats.goTo(ENVIRONMENT_ID, chat);
        await expect.element(page.getByText(`Answer 0 for ${chat}.`)).toBeVisible();
        const said = page.getByText("qwen3-coder no longer runs in Pi on your plan");
        if (chat === "refused") await expect.element(said).toBeVisible();
        else expect(page.getByText(/no longer runs in/).elements()).toHaveLength(0);
        await type(`Go on with ${chat}`);
        await userEvent.keyboard("{Enter}");
        await vi.waitFor(() => expect(messagesSent().at(-1)).toMatchObject({ threadId: chat }));
      }
      await page.viewport(innerWidth, innerHeight);
    },

  "shows the button only on this computer's chats of a company account, and opens the moved chat":
    async (chats) => {
      // The setting that keeps the strip is off: the button is there on its own.
      await chats.goTo(ENVIRONMENT_ID, "plain");
      await expect.element(continueButton()).toBeVisible();
      expect(strip().element().textContent).toBe("Continue in Cloud");
      // Keeps the strip with Run on under a started chat, as the setting does.
      act(() =>
        __setClientSettingsForTests({
          ...DEFAULT_CLIENT_SETTINGS,
          persistComposerContextStrip: true,
          onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
        }),
      );
      await vi.waitFor(() => expect(strip().element().textContent).not.toBe("Continue in Cloud"), {
        timeout: 5_000,
      });
      {
        using _signedOut = answerRpc(WS_METHODS.libraosGatewayStatus, () =>
          Effect.succeed({
            connected: false,
            models: [],
            agentd: null,
            account: null,
            signIn: null,
            notice: null,
          }),
        );
        await act(() => appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID)));
        await expect.element(continueButton()).not.toBeInTheDocument();
      }
      await act(() => appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID)));
      await expect.element(continueButton()).toBeVisible();
      await chats.goTo(CLOUD, "plain");
      await vi.waitFor(() => expect(chats.path()).toBe(`/${CLOUD}/plain`));
      await expect.element(continueButton()).not.toBeInTheDocument();
      await chats.goTo(ENVIRONMENT_ID, "plain");

      // The answer is lost, and the chat's own news says where it went.
      chats.answers.start = () =>
        lostReply(ThreadId.make("plain"), {
          state: "departed",
          handoffId: "handoff-1",
          environmentId: CLOUD,
          label: "Cloud",
          threadId: MOVED,
        });
      await userEvent.click(continueButton());
      await expect
        .element(
          dialog().getByText(
            "This chat continues in Cloud with its messages and files. It can’t move back to this computer yet.",
          ),
        )
        .toBeVisible();
      await expect
        .element(dialog().getByText("Uses less of your plan than on this computer."))
        .toBeVisible();
      await confirm();
      await vi.waitFor(() => expect(chats.path()).toBe(`/${CLOUD}/${encodeURIComponent(MOVED)}`));
      expect(chats.moves).toEqual([
        {
          threadId: "plain",
          environmentId: CLOUD,
          projectId: WIDGET.id,
          quiet: { modelSelection: HAIKU_THERE },
        },
      ]);
      expect(chats.steps.filter((step) => step === "link")).toHaveLength(1);
      expect(useCloudSwitchStore.getState().open).toBeNull();
    },
  "takes the text of messages not sent yet to the message box in Cloud, and says why a chat stayed (core#2258)":
    async (chats) => {
      const chat = ThreadId.make("claude-in-pi");
      const from = { environmentId: ENVIRONMENT_ID, threadId: chat };
      const there = { environmentId: CLOUD, threadId: ThreadId.make("own") };
      const draft = (ref: typeof from) =>
        useComposerDraftStore.getState().getComposerDraft(ref)?.prompt ?? "";
      const waiting = (id: string, text: string, attached = false) => ({
        messageId: MessageId.make(id),
        text,
        attached,
      });
      let queued = [
        waiting("q1", "First, run the tests"),
        waiting("q2", "Then look at this: [plan.png](t3-context://v1/image/image_1)", true),
      ];
      using _stays = answerRpc(WS_METHODS.threadHandoffStays, () =>
        Effect.sync(() => ({ olderMessages: false, attachments: false, queued })),
      );
      const move = { environmentId: CLOUD, label: "Cloud" } as const;
      await chats.open(chat);
      await expect
        .element(dialog().getByText(/^This chat has 2 messages that haven’t been sent yet/))
        .toBeVisible();
      await expect.element(dialog().getByText("First, run the tests")).toBeVisible();
      await expect.element(dialog().getByText("Then look at this: plan.png")).toBeVisible();
      await expect.element(dialog().getByText(/^Attached images, files and quotes/)).toBeVisible();
      await userEvent.click(dialog().getByRole("button", { name: "Cancel", exact: true }));
      expect(chats.steps).toEqual([]);

      // One is sent while the chat moves: it stays, in the person's words, and nothing is copied.
      const { start } = chats.answers;
      chats.answers.start = () =>
        Effect.fail(
          new ThreadHandoffError({
            reason: "refused",
            code: "message_sent",
            message: "English for an agent.",
          }),
        );
      await chats.open(chat);
      await confirm();
      await expect
        .element(dialog().getByText(/^A message was sent in this chat in the meantime/))
        .toBeVisible();
      await expect.element(dialog().getByText("English for an agent.")).not.toBeInTheDocument();
      expect(chats.moves.at(-1)).toMatchObject({ quiet: { queued: ["q1", "q2"] } });
      expect(draft(there)).toBe("");
      expect(draft(from)).toBe("");

      // Retry shows what is queued now. The reply is still being written, so the chat moves later,
      // and a message taken out of the queue before then doesn't go along.
      queued = [waiting("q2", "Then look at this"), waiting("q3", "And say what you found")];
      chats.answers.start = start;
      await userEvent.click(dialog().getByRole("button", { name: "Retry" }));
      await expect.element(dialog().getByText("And say what you found")).toBeVisible();
      expect(chats.moves).toHaveLength(1);
      await confirm();
      await moved(chats, HAIKU_THERE, 2);
      expect(chats.moves.at(-1)).toMatchObject({ quiet: { queued: ["q2", "q3"] } });
      await expect.element(dialog()).not.toBeInTheDocument();
      act(() => setThreadHandoff(chat, { ...move, state: "pending", handoffId: "handoff-1" }));
      expect(draft(there)).toBe("");
      act(() => useComposerDraftStore.getState().setPrompt(from, "Written here, not queued"));
      queued = queued.slice(1);
      act(() =>
        setThreadHandoff(chat, {
          ...move,
          state: "departed",
          handoffId: "handoff-1",
          threadId: there.threadId,
        }),
      );
      await vi.waitFor(() =>
        expect(draft(there)).toBe("And say what you found\n\nWritten here, not queued"),
      );
      expect(draft(from)).toBe("");
      act(() => useComposerDraftStore.getState().clearComposerContent(there));

      // Moved at once, the chat opens there with the text in its message box, and sends nothing.
      act(() => setThreadHandoff(chat, undefined));
      chats.answers.start = () =>
        lostReply(chat, {
          ...move,
          state: "departed",
          handoffId: "handoff-2",
          threadId: there.threadId,
        });
      await chats.open(chat);
      await expect
        .element(dialog().getByText(/^This chat has a message that hasn’t been sent yet/))
        .toBeVisible();
      const sent = messagesSent().length;
      await confirm();
      await vi.waitFor(() => expect(chats.path()).toBe(`/${CLOUD}/own`));
      await vi.waitFor(() => expect(composerText()).toBe("And say what you found"));
      expect(messagesSent()).toHaveLength(sent);
      expect(chats.cloud.launches).toEqual([]);
      act(() => useComposerDraftStore.getState().clearComposerContent(there));

      // A refusal this app doesn't know, and one whose reason only the server has.
      act(() => setThreadHandoff(chat, undefined));
      for (const [code, says] of [
        ["from_a_newer_server", "The chat couldn’t be moved to Cloud."],
        ["git_state", /has to change before the chat moves/],
      ] as const) {
        chats.answers.start = () =>
          Effect.fail(
            new ThreadHandoffError({ reason: "refused", code, message: "Resolve a.ts first." }),
          );
        await chats.open(chat);
        await confirm();
        await expect.element(dialog().getByText(says)).toBeVisible();
        await expect.element(dialog().getByText("Resolve a.ts first.")).toBeVisible();
      }
    },

  "learns of the owner's switch within a minute while a chat is open, both ways and with nothing refused, and asks for no other account (cloud#1043)":
    async (chats) => {
      const { innerWidth, innerHeight } = window;
      await page.viewport(1280, 900);
      const notice = page.getByRole("alert").filter({ hasText: MODELS_OFF });
      await chats.goTo(CLOUD, "own");
      await expect.element(page.getByText("Answer 0 for own.")).toBeVisible();
      {
        using _timers = fakeTimers({ shouldAdvanceTime: true });
        const aMinute = () => act(() => vi.advanceTimersByTimeAsync(60_000));
        await chats.goTo(ENVIRONMENT_ID, "off-pi");
        await expect.element(page.getByText("Answer 0 for off-pi.")).toBeVisible();
        await type("Take this along");
        await expect.element(button("Submit message")).toBeEnabled();
        chats.gateway.localModels = false;
        await aMinute();
        await expect.element(notice).toBeVisible();
        await expect.element(button(MODELS_OFF)).toBeDisabled();
        expect(composerText()).toBe("Take this along");

        delete chats.gateway.localModels;
        await aMinute();
        await expect.element(button("Submit message")).toBeEnabled();
        expect(notice.elements()).toHaveLength(0);
        await clearText("off-pi");

        // On the person's own account too: its picker lists the LibraOS models.
        await chats.goTo(ENVIRONMENT_ID, "off-own");
        await expect.element(page.getByText("Answer 0 for off-own.")).toBeVisible();
        chats.gateway.localModels = false;
        await aMinute();
        await vi.waitFor(() => expect(readModelsOffOn()).toBe(ENVIRONMENT_ID));
        delete chats.gateway.localModels;
        await aMinute();
        await vi.waitFor(() => expect(readModelsOffOn()).toBeNull());

        let reads = 0;
        using _team = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
          Effect.sync(() => {
            reads += 1;
            return {
              member: true,
              admin: { name: null, email: null },
              plan: { name: "Team", memberLimit: null },
              route: null,
            };
          }),
        );
        await readBalanceAgain();
        await vi.waitFor(() => expect(readCompanyCloud().state).toBe("none"));
        const before = reads;
        await aMinute();
        await aMinute();
        expect(reads).toBe(before);
      }
      await readBalanceAgain();
      await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
      await page.viewport(innerWidth, innerHeight);
    },

  "says that LibraOS models are off on this computer, keeps the message and takes it to Cloud, until they are on again (cloud#1043)":
    async (chats) => {
      const { innerWidth, innerHeight } = window;
      await page.viewport(1280, 900);
      const notice = page.getByRole("alert").filter({ hasText: MODELS_OFF });
      const sent = () => messagesSent().length;
      // Allowed, or said nothing of: nothing new, also of a refusal from before LibraOS said so.
      for (const chat of ["off-pi", "off-before"]) {
        await chats.goTo(ENVIRONMENT_ID, chat);
        await expect.element(page.getByText(`Answer 0 for ${chat}.`)).toBeVisible();
        await vi.waitFor(() => expect(page.getByText(MODELS_OFF).elements()).toHaveLength(0));
      }

      chats.gateway.localModels = false;
      await readBalanceAgain();
      const before = sent();
      await chats.goTo(ENVIRONMENT_ID, "off-pi");
      await expect.element(notice).toBeVisible();
      await type("Go on with this");
      await expect.element(button(MODELS_OFF)).toBeDisabled();
      await userEvent.keyboard("{Enter}");
      expect(composerText()).toBe("Go on with this");
      expect(sent()).toBe(before);

      // The person's own account goes on here.
      await chats.goTo(ENVIRONMENT_ID, "off-own");
      await expect.element(page.getByText("Answer 0 for off-own.")).toBeVisible();
      expect(notice.elements()).toHaveLength(0);
      await type("Go on here");
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(messagesSent().at(-1)).toMatchObject({ threadId: "off-own" }));

      // On again, without a new sign-in: the message goes out from here.
      delete chats.gateway.localModels;
      await readBalanceAgain();
      await chats.goTo(ENVIRONMENT_ID, "off-pi");
      await expect.element(button("Submit message")).toBeEnabled();
      expect(notice.elements()).toHaveLength(0);
      expect(composerText()).toBe("Go on with this");

      chats.gateway.localModels = false;
      await readBalanceAgain();
      // As the app does from its start.
      await using follow = new AsyncDisposableStack();
      follow.defer(
        subscribeMovedComposerDrafts({
          registry: appAtomRegistry,
          threadShellAtom: environmentThreadShells.quietThreadShellAtom,
          threadRefsAtom: environmentThreadShells.threadRefsAtom,
          catalogValueAtom: environmentCatalog.catalogValueAtom,
        }),
      );
      await userEvent.click(notice.getByRole("button", { name: "Continue in Cloud" }));
      chats.answers.start = () =>
        lostReply(ThreadId.make("off-pi"), {
          state: "departed",
          handoffId: "handoff-off",
          environmentId: CLOUD,
          label: "Cloud",
          threadId: ThreadId.make("own"),
        });
      await confirm();
      await vi.waitFor(() => expect(chats.path()).toBe(`/${CLOUD}/own`));
      await vi.waitFor(() => expect(composerText()).toBe("Go on with this"));
      expect(messagesSent().filter(({ threadId }) => threadId === "off-pi")).toEqual([]);
      const there = { environmentId: CLOUD, threadId: ThreadId.make("own") };
      await act(() => useComposerDraftStore.getState().setPrompt(there, ""));
      delete chats.gateway.localModels;
      await readBalanceAgain();
      await page.viewport(innerWidth, innerHeight);
    },

  "gives a refusal the same words and the same way on before the plan says it, holds the next message, and reads the plan again (cloud#1043)":
    async (chats) => {
      const { innerWidth, innerHeight } = window;
      await page.viewport(1280, 900);
      const notice = page.getByRole("alert").filter({ hasText: MODELS_OFF });
      let reads = 0;
      const answer = Promise.withResolvers<void>();
      {
        // Its answer is on the way: only the refusal says it yet.
        using _balance = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
          Effect.suspend(() => {
            reads += 1;
            return Effect.andThen(
              Effect.promise(() => answer.promise),
              Effect.fail(new LibraosGatewayError({ message: "Not now." })),
            );
          }),
        );
        await chats.goTo(ENVIRONMENT_ID, "off-refused");
        await expect.element(notice).toBeVisible();
        await vi.waitFor(() => expect(reads).toBe(1));
        // LibraOS's own English words aren't shown beside it.
        expect(page.getByText(/is on your company gateway/).elements()).toHaveLength(0);
        await userEvent.click(notice.getByRole("button", { name: "Continue in Cloud" }));
        await expect.element(dialog()).toBeVisible();
        await act(() => cancelCloudSwitch());
        await type("Keep this");
        const held = async () => {
          await expect.element(button(MODELS_OFF)).toBeDisabled();
          await userEvent.keyboard("{Enter}");
          expect(composerText()).toBe("Keep this");
        };
        await held();
        // Nor does a read that fails take the refusal back.
        answer.resolve();
        await vi.waitFor(() => expect(balanceFailed()).toBe(true));
        await held();
        expect(messagesSent().filter(({ threadId }) => threadId === "off-refused")).toEqual([]);
      }
      {
        // LibraOS says since that they are on.
        using _later = vi
          .spyOn(Date, "now")
          .mockReturnValue(Date.parse("2099-01-02T00:00:00.000Z"));
        await readBalanceAgain();
        await expect.element(button("Submit message")).toBeEnabled();
        expect(notice.elements()).toHaveLength(0);
        expect(composerText()).toBe("Keep this");
      }
      await clearText("off-refused");
      await readBalanceAgain();
      await page.viewport(innerWidth, innerHeight);
    },
};

async function runFlows(flows: typeof FLOWS) {
  await using chats = await companyChats();
  for (const [flow, run] of Object.entries(flows)) {
    await chats.reset();
    await run(chats).catch((cause: unknown) => {
      throw new Error(`${flow}: ${cause instanceof Error ? cause.message : String(cause)}`, {
        cause,
      });
    });
  }
}

/** What a move asks, checks and says around its steps. */
const FOLLOW_UPS: typeof FLOWS = {
  "says which other account the workspace is signed in to, and goes on with it only when told":
    async (chats) => {
      const accounts = new Map([
        [ENVIRONMENT_ID, "work@example.test"],
        [CLOUD, "personal@example.test"],
      ]);
      await chats.signedInAs(accounts);
      const chooseOwn = async () => {
        await chats.open("own");
        await userEvent.click(dialog().getByRole("radio", { name: /My own account/ }));
        await confirm();
        await expect
          .element(dialog().getByText(/signed in to another Claude account than this computer/))
          .toBeVisible();
      };
      await chooseOwn();
      await expect.element(dialog().getByText("personal@example.test")).toBeVisible();
      await expect.element(dialog().getByText("work@example.test")).toBeVisible();
      // Upstream's provider settings moved "Change account" into this account menu.
      await expect.element(dialog().getByRole("button", { name: "Manage account" })).toBeVisible();
      expect(chats.moves).toEqual([]);
      await userEvent.click(dialog().getByRole("button", { name: "Go on with this account" }));
      await moved(chats, OWN_CLAUDE);
      await expect.element(dialog()).not.toBeInTheDocument();

      // Changed there to the one this computer uses: it goes on by itself.
      await chooseOwn();
      await chats.signedInAs(new Map(accounts).set(CLOUD, "work@example.test"));
      await moved(chats, OWN_CLAUDE, 2);
      await chats.signedInAs(new Map());
    },

  "checks a picked model again on Retry, and says a failed link in the person's words": async (
    chats,
  ) => {
    const { link } = chats.answers;
    chats.answers.link = () =>
      Effect.succeed({ kind: "error", error: { code: "unreachable", message: "Offline for now" } });
    await chats.open("missing");
    await userEvent.click(dialog().getByRole("combobox", { name: "Model to go on with" }));
    await userEvent.click(page.getByRole("option", { name: /Haiku 5\.5/ }));
    await confirm();
    await expect
      .element(dialog().getByText("Your cloud workspace didn’t answer. Try again in a moment."))
      .toBeVisible();
    await expect.element(dialog().getByText("Offline for now")).not.toBeInTheDocument();
    chats.answers.link = link;
    loadingProviders.set(CLOUD, ["gw-workspace-claude"]);
    await readMachineAgain(CLOUD);
    await userEvent.click(dialog().getByRole("button", { name: "Retry" }));
    await expect.element(dialog().getByText(/Fable 5\.2 isn’t available in Cloud/)).toBeVisible();
    expect(chats.moves).toEqual([]);
    loadingProviders.clear();
    await readMachineAgain(CLOUD);
  },

  "gets a running workspace whose key for the company's gateway ended a new one first (core#2209)":
    async (chats) => {
      const hidden = hiddenProviders.get(CLOUD)!;
      hiddenProviders.set(CLOUD, [...hidden, "gw-workspace-claude", "gw-workspace-pi"]);
      await readMachineAgain(CLOUD);
      const { control, actions } = chats.cloud;
      actions.length = 0;
      control.renewKey = keyRenewed(() => {
        hiddenProviders.set(CLOUD, hidden);
        machines.drop.get(CLOUD)?.();
      });
      await chats.open("no-project");
      await confirm();
      await moved(chats, HAIKU_THERE);
      expect(actions).toEqual(["renewKey"]);
      control.renewKey = () => ENGINE_OLDER;
    },

  "after a lost reply, checks where the chat is until its server knows": async (chats) => {
    const chat = ThreadId.make("no-project");
    const { start } = chats.answers;
    const move = { handoffId: "lost", environmentId: CLOUD, label: "Cloud" } as const;
    chats.answers.start = () =>
      lostReply(chat, { ...move, state: "departing", confirmingImport: true });
    await chats.open("no-project");
    await confirm();
    await expect.element(dialog().getByText("Checking whether the chat arrived…")).toBeVisible();
    await expect.element(dialog().getByText(/The chat didn’t move/)).not.toBeInTheDocument();
    act(() =>
      setThreadHandoff(chat, {
        ...move,
        state: "failed",
        lastError: "English for an agent.",
        quiet: true,
        unanswered: true,
      }),
    );
    await expect
      .element(dialog().getByText("The chat didn’t move. You can go on with it here."))
      .toBeVisible();
    await expect
      .element(dialog().getByText("Your cloud workspace didn’t answer. Try again in a moment."))
      .toBeVisible();
    chats.answers.start = start;
    await userEvent.click(dialog().getByRole("button", { name: "Retry" }));
    await moved(chats, HAIKU_THERE, 2);
    act(() => setThreadHandoff(chat, undefined));
  },

  "signs the workspace in to GitHub in place, then goes on by itself, once (core#2180)": async (
    chats,
  ) => {
    const asked: string[] = [];
    let ended = Promise.withResolvers<unknown>();
    using _signIn = answerRpc(
      WS_METHODS.agentdWorkspaceCredential,
      ({ action }: { readonly action: string }) => {
        asked.push(action);
        if (action === "signIn") {
          ended = Promise.withResolvers();
          const attempt = "7b0f3f0e-5d4c-4a55-8f43-0d2f0c5a9b11";
          return Effect.succeed({ kind: "gitHubCode", attempt, userCode: "ABCD-1234" });
        }
        if (action === "signInCancel")
          ended.resolve({ kind: "error", error: { code: "github_cancelled", message: "Over" } });
        return Effect.promise(() => ended.promise);
      },
    );
    const { control } = chats.cloud;
    const signIn = async (name: string) => {
      await userEvent.click(dialog().getByRole("button", { name }));
      await expect.element(dialog().getByText("ABCD-1234")).toBeVisible();
    };
    const signedIn = () =>
      act(async () => {
        ended.resolve({ kind: "gitHubSignedIn", login: "ana-example" });
        await ended.promise;
      });
    control.github = "github_sign_in_needed";
    await chats.open("private");
    await confirm();
    await expect.element(dialog().getByText(/it can’t get alice\/private/)).toBeVisible();
    await expect
      .element(dialog().getByRole("link", { name: "Open Machines" }))
      .toHaveAttribute("href", "/machines#github-cloud");

    // Cancel ends the sign-in inside too, and the chat stays.
    await signIn("Sign in to GitHub");
    await userEvent.click(dialog().getByRole("button", { name: "Cancel", exact: true }));
    await expect.element(dialog()).not.toBeInTheDocument();
    await vi.waitFor(() => expect(asked).toEqual(["signIn", "signInWait", "signInCancel"]));

    await chats.open("private");
    await confirm();
    await signIn("Sign in to GitHub");
    control.github = "github_no_access";
    await signedIn();
    await expect.element(dialog().getByText(/can’t open alice\/private/)).toBeVisible();
    expect(chats.moves).toEqual([]);
    await signIn("Sign in as another account");
    control.github = null;
    await signedIn();
    await moved(chats, HAIKU_THERE);
    expect(chats.moves).toMatchObject([{ projectId: PRIVATE.id }]);
  },

  "says before the move what a long chat, or one with large files, leaves here": async (chats) => {
    using _stays = answerRpc(WS_METHODS.threadHandoffStays, () =>
      Effect.succeed({ olderMessages: true, attachments: true }),
    );
    await chats.open("qwen");
    await expect.element(dialog().getByText(/only its newest messages go along/)).toBeVisible();
    await expect
      .element(dialog().getByText(/Some images or files of this chat can’t go along/))
      .toBeVisible();
  },

  "moves a chat to a workspace of the person signed in now, not to the one before them (core#2181)":
    async (chats) => {
      await using people = await twoPeople(chats.cloud);
      await using _second = await addMachine(SECOND_CLOUD, "Cloud of the second");
      hiddenProviders.set(SECOND_CLOUD, ["libraosClaude", "libraosPi"]);
      await readMachineAgain(SECOND_CLOUD);
      await people.signIn(SECOND);
      await vi.waitFor(() => expect(readCompanyCloud().state).toBe("here"));
      await chats.open("plain");
      // Another switch while it is under way ends it: neither one's workspace gets the chat.
      const lists = Promise.withResolvers<void>();
      people.listsAfter(lists.promise);
      await confirm();
      await expect.element(dialog().getByText("Starting your cloud workspace…")).toBeVisible();
      await people.signIn(FIRST);
      await vi.waitFor(() => expect(readCompanyCloud().account).toContain(FIRST.email));
      lists.resolve();
      await expect.element(dialog().getByText(/changed while it waited for you/)).toBeVisible();
      expect(chats.moves).toHaveLength(0);
      expect(people.commands()).toEqual([]);
      await people.signIn(SECOND);
      await vi.waitFor(() => expect(readCompanyCloud().account).toContain(SECOND.email));
      await dialog().getByRole("button", { name: "Retry" }).click();
      await vi.waitFor(() => expect(chats.moves).toHaveLength(1));
      expect(chats.moves[0]).toMatchObject({ environmentId: SECOND_CLOUD });
      expect(people.commands()).toEqual(["open cloud-2", "link cloud-2"]);
      await people.signIn(FIRST);
      await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected"));
    },

  "waits for the sign-in with the team switched to, then moves the chat to its workspace (core#2188)":
    async (chats) => {
      const { gateway } = chats;
      await using people = await twoPeople(chats.cloud);
      using signIn = people.deviceSignIn();
      await using _other = await addMachine(SECOND_CLOUD, "Cloud of the other team");
      hiddenProviders.set(SECOND_CLOUD, ["libraosClaude", "libraosPi"]);
      await readMachineAgain(SECOND_CLOUD);
      using _back = {
        [Symbol.dispose]: () => {
          delete gateway.needsSignIn;
          gateway.setUp = "here";
        },
      };
      delete gateway.setUp;
      gateway.needsSignIn = true;
      await people.switchTeam(OTHER_TEAM, Promise.resolve());
      await vi.waitFor(() => expect(readCompanyCloud().state).toBe("signIn"));
      await chats.open("plain");
      await confirm();
      await expect.element(dialog().getByText("Cloud needs a sign-in for Other")).toBeVisible();
      await dialog().getByRole("button", { name: "Sign in", exact: true }).click();
      await expect.element(dialog().getByText("ABCD-EFGH")).toBeVisible();
      expect(chats.moves).toHaveLength(0);
      expect(people.commands()).toEqual([]);
      delete gateway.needsSignIn;
      gateway.setUp = "here";
      signIn.approve(OTHER_TEAM);
      await vi.waitFor(() => expect(chats.moves).toHaveLength(1), { timeout: 5_000 });
      expect(chats.moves[0]).toMatchObject({ environmentId: SECOND_CLOUD });
      expect(people.commands()).toEqual(["open cloud-2", "link cloud-2"]);
      await people.signIn(FIRST);
      await vi.waitFor(() => expect(readEnvironment(CLOUD)?.connection.phase).toBe("connected"));
    },

  "updates an older workspace first, once, and goes on with it when that fails (core#2177)": async (
    chats,
  ) => {
    using _stays = answerRpc(WS_METHODS.threadHandoffStays, () =>
      Effect.succeed({ olderMessages: false, attachments: false, files: true }),
    );
    olderServers.set(CLOUD, "0.0.1");
    await readMachineAgain(CLOUD);
    chats.answers.update = () =>
      Effect.succeed({ kind: "error", error: { code: "failed", message: "No room." } });
    await chats.open("no-project");
    // No chat runs there, so it is updated and the files are expected to go along.
    await expect.element(dialog()).toBeVisible();
    const stay = () =>
      dialog().getByText(/^The images and files of this chat stay on this computer/);
    await expect.element(stay()).not.toBeInTheDocument();
    const other = ThreadId.make("plain");
    act(() => setThreadBusy(other, true));
    await expect.element(stay()).toBeVisible();
    act(() => setThreadBusy(other, false));
    await expect.element(stay()).not.toBeInTheDocument();
    await confirm();
    await moved(chats, HAIKU_THERE);

    await chats.reset();
    chats.answers.update = () =>
      Effect.promise(async () => {
        olderServers.delete(CLOUD);
        void readMachineAgain(CLOUD);
        return { kind: "update", name: "cloud", server: "updated" };
      });
    await chats.open("no-project");
    await confirm();
    await moved(chats, HAIKU_THERE);
    // The move waits for the new server, and nothing asks it to update again.
    expect(chats.steps.filter((step) => step !== "status")).toEqual(["update", "link", "move"]);
    expect(readEnvironment(CLOUD)?.serverConfig?.environment.capabilities.threadImportFiles).toBe(
      true,
    );
  },

  "names no amount to a team member whose workspace may not wake": async (chats) => {
    using _teams = answerRpc(WS_METHODS.libraosGatewayTeamAccounts, () =>
      Effect.succeed({
        accounts: [
          {
            accountId: "acc_seat",
            name: "Acme",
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
    Object.assign(chats.cloud.control, {
      state: "saved",
      wakeRefused: "Today's spending limit of $2.00 is reached.",
    });
    await chats.open("no-project");
    await confirm();
    await expect.element(dialog().getByText("Today's spending limit is reached.")).toBeVisible();
    await expect.element(dialog().getByText(/\$/)).not.toBeInTheDocument();
    expect(chats.moves).toEqual([]);
  },
};

// Many flows in one test: each step keeps its own limit, a busy runner needs more for them all.
const FLOWS_TIMEOUT = 60_000;

// Before the next one: this page draws no app after one with a started chat.
it(
  "Continue in Cloud checks accounts, models and a lost reply (core#2174)",
  () => runFlows(FOLLOW_UPS),
  FLOWS_TIMEOUT,
);

// One mounted app for them all: this page doesn't draw it again after one with a started chat.
it(
  "Continue in Cloud moves a chat of this computer to the workspace (core#2172)",
  () => runFlows(FLOWS),
  FLOWS_TIMEOUT,
);
