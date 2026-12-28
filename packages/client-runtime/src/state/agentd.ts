import type {
  AgentdCloudEstimateInput,
  AgentdCloudReposInput,
  AgentdFolderGitInput,
  AgentdFolderTrust,
  AgentdFolderTrustInput,
  AgentdWorkspaceTaskInput,
  AgentdTaskProgress,
} from "@t3tools/contracts/agentd";
import type { AgentdFolderSync, AgentdFolderSyncEvent } from "@t3tools/contracts/agentdFolderSync";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Atom from "effect/reactivity/Atom";
import { type M, msg } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as Persistence from "../platform/persistence.ts";
import { request } from "../rpc/client.ts";
import { applyCommandOutputFrame, EMPTY_COMMAND_OUTPUT } from "./commandOutput.ts";
import {
  createAtomCommandScheduler,
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** What a server that predates `tag` stands for: it answers the request as unknown. */
export const whenUnknownRequest =
  <B>(tag: string, fallback: B) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A | B, E, R> =>
    effect.pipe(
      Effect.catchDefect((defect) =>
        defect === `Unknown request tag: ${tag}` ? Effect.succeed(fallback) : Effect.die(defect),
      ),
    );

/** How many of a task's progress steps a client keeps: the card lists the last ones only. */
export const TASK_PROGRESS_LIMIT = 100;

export const EMPTY_TASK_PROGRESS: AgentdTaskProgress = { state: null, events: [] };

/** Adds a frame's new steps to those held, in order, keeping the last TASK_PROGRESS_LIMIT. */
export function applyTaskProgressFrame(
  held: AgentdTaskProgress,
  frame: AgentdTaskProgress,
): AgentdTaskProgress {
  const last = held.events.at(-1)?.seq ?? -1;
  const added = frame.events.filter((event) => event.seq > last);
  return {
    state: frame.state,
    events:
      added.length === 0 ? held.events : [...held.events, ...added].slice(-TASK_PROGRESS_LIMIT),
  };
}

/** The folders a client shows, after one more event of `agentdSubscribeFolderSync`. */
export function applyFolderSyncEvent(
  held: ReadonlyArray<AgentdFolderSync>,
  event: AgentdFolderSyncEvent,
): ReadonlyArray<AgentdFolderSync> {
  if (event.kind === "folders") return event.folders;
  if (event.kind === "forgotten")
    return held.filter((folder) => folder.folderId !== event.folderId);
  if (event.kind === "status")
    return held.map((folder) =>
      folder.folderId === event.folderId ? { ...folder, status: event.status } : folder,
    );
  const { folder } = event;
  return held.some((each) => each.folderId === folder.folderId)
    ? held.map((each) => (each.folderId === folder.folderId ? folder : each))
    : [...held, folder];
}

/**
 * agentd on one environment: its status, its tasks and their output, and the commands that start
 * and stop them. agentd keeps the truth; these atoms only read it and ask it to act.
 */
export function createAgentdEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Persistence.EnvironmentCacheStore | R, E>,
) {
  const scheduler = createAtomCommandScheduler();
  const status = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:agentd:status",
    tag: WS_METHODS.agentdStatus,
    staleTimeMs: 30_000,
  });
  const task = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:agentd:task",
    tag: WS_METHODS.agentdTask,
    staleTimeMs: 5_000,
  });
  const tasks = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:agentd:tasks",
    tag: WS_METHODS.agentdSubscribeTasks,
    idleTtlMs: 0,
  });
  // Approvals have no stream: a change in the task list, such as a worker report, rereads them.
  const approvals = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:agentd:approvals",
    tag: WS_METHODS.agentdApprovals,
    staleTimeMs: 5_000,
    refreshTrigger: ({ environmentId }) => tasks({ environmentId, input: {} }),
  });
  const inbox = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:agentd:inbox",
    tag: WS_METHODS.agentdInbox,
    staleTimeMs: 5_000,
  });
  const plugins = createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:agentd:plugins",
    tag: WS_METHODS.agentdPluginsList,
    staleTimeMs: 30_000,
  });
  return {
    status,
    plugins,
    pluginsInstall: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-install",
      tag: WS_METHODS.agentdPluginsInstall,
      scheduler,
    }),
    pluginsRemove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-remove",
      tag: WS_METHODS.agentdPluginsRemove,
      scheduler,
    }),
    pluginsSetup: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-setup",
      tag: WS_METHODS.agentdPluginsSetup,
      scheduler,
    }),
    pluginsSetSettings: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-set-settings",
      tag: WS_METHODS.agentdPluginsSetSettings,
      scheduler,
    }),
    pluginsRefresh: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-refresh",
      tag: WS_METHODS.agentdPluginsRefresh,
      scheduler,
    }),
    pluginsAddSource: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-add-source",
      tag: WS_METHODS.agentdPluginsAddSource,
      scheduler,
    }),
    pluginsRemoveSource: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-remove-source",
      tag: WS_METHODS.agentdPluginsRemoveSource,
      scheduler,
    }),
    pluginsSetDeveloperMode: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-set-developer-mode",
      tag: WS_METHODS.agentdPluginsSetDeveloperMode,
      scheduler,
    }),
    pluginsAddLocal: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-add-local",
      tag: WS_METHODS.agentdPluginsAddLocal,
      scheduler,
    }),
    pluginsSetEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:plugins-set-enabled",
      tag: WS_METHODS.agentdPluginsSetEnabled,
      scheduler,
    }),
    // Customize: the agents' own connectors and skills. The listing needs maintain access.
    connectors: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:connectors",
      tag: WS_METHODS.agentdCustomizeConnectorsList,
      staleTimeMs: 30_000,
    }),
    connectorSetEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-set-enabled",
      tag: WS_METHODS.agentdCustomizeConnectorSetEnabled,
      scheduler,
    }),
    connectorAdd: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-add",
      tag: WS_METHODS.agentdCustomizeConnectorAdd,
      scheduler,
    }),
    connectorRemove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-remove",
      tag: WS_METHODS.agentdCustomizeConnectorRemove,
      scheduler,
    }),
    connectorProbe: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-probe",
      tag: WS_METHODS.agentdCustomizeConnectorProbe,
      scheduler,
    }),
    connectorConnectStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-connect-start",
      tag: WS_METHODS.agentdCustomizeConnectorConnectStart,
      scheduler,
    }),
    connectorConnectComplete: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-connect-complete",
      tag: WS_METHODS.agentdCustomizeConnectorConnectComplete,
      scheduler,
    }),
    connectorDisconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connector-disconnect",
      tag: WS_METHODS.agentdCustomizeConnectorDisconnect,
      scheduler,
    }),
    skillRead: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:skill-read",
      tag: WS_METHODS.agentdCustomizeSkillRead,
      staleTimeMs: 30_000,
    }),
    skillSetEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:skill-set-enabled",
      tag: WS_METHODS.agentdCustomizeSkillSetEnabled,
      scheduler,
    }),
    beforeSendReview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:before-send-review",
      tag: WS_METHODS.agentdBeforeSendReview,
      scheduler,
    }),
    beforeSendConfirm: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:before-send-confirm",
      tag: WS_METHODS.agentdBeforeSendConfirm,
      scheduler,
    }),
    beforeSendDiscard: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:before-send-discard",
      tag: WS_METHODS.agentdBeforeSendDiscard,
      scheduler,
    }),
    // A thread's placeholders and their originals; it grows only when a review is confirmed.
    placeholders: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:placeholders",
      tag: WS_METHODS.agentdPlaceholders,
      staleTimeMs: 30_000,
    }),
    tasks,
    task,
    taskOutput: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agentd:task-output",
      tag: WS_METHODS.agentdSubscribeTaskOutput,
      idleTtlMs: 0,
      transform: (frames) =>
        frames.pipe(Stream.scan(() => EMPTY_COMMAND_OUTPUT, applyCommandOutputFrame)),
    }),
    // The same read, repeated while a card shows a running cloud task, for its latest step.
    liveTask: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:live-task",
      tag: WS_METHODS.agentdTask,
      idleTtlMs: 0,
      staleTimeMs: 5_000,
      refreshIntervalMs: 5_000,
    }),
    // Read only while a card lists a task's progress: each reader keeps a server poll alive.
    taskProgress: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agentd:task-progress",
      tag: WS_METHODS.agentdSubscribeTaskProgress,
      idleTtlMs: 0,
      transform: (frames) =>
        frames.pipe(Stream.scan(() => EMPTY_TASK_PROGRESS, applyTaskProgressFrame)),
    }),
    approvals,
    inbox,
    people: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:people",
      tag: WS_METHODS.agentdPeople,
      staleTimeMs: 30_000,
    }),
    startTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:start-task",
      tag: WS_METHODS.agentdStartTask,
      scheduler,
    }),
    retryStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:retry-start",
      tag: WS_METHODS.agentdRetryStart,
      scheduler,
    }),
    folderTrust: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-trust",
      tag: WS_METHODS.agentdFolderTrust,
      scheduler,
    }),
    stopTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:stop-task",
      tag: WS_METHODS.agentdStopTask,
      scheduler,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(
            task({ environmentId: target.environmentId, input: { id: target.input.id } }),
          ),
        ),
    }),
    recheckTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:recheck-task",
      tag: WS_METHODS.agentdRecheckTask,
      scheduler,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(
            task({ environmentId: target.environmentId, input: { id: target.input.id } }),
          ),
        ),
    }),
    continueTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:continue-task",
      tag: WS_METHODS.agentdContinueTask,
      scheduler,
    }),
    linkThreadTask: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:link-thread-task",
      tag: WS_METHODS.agentdLinkThreadTask,
      scheduler,
    }),
    pullTaskBranch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:pull-task-branch",
      tag: WS_METHODS.agentdPullTaskBranch,
      scheduler,
    }),
    setCloudModelSource: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:set-cloud-model-source",
      tag: WS_METHODS.agentdSetCloudModelSource,
      scheduler,
    }),
    // Settled either way: an answer that lapsed or was answered elsewhere leaves the list too.
    answerApproval: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:answer-approval",
      tag: WS_METHODS.agentdAnswerApproval,
      scheduler,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(approvals({ environmentId: target.environmentId, input: {} })),
        ),
    }),
    connectAgent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:connect-agent",
      tag: WS_METHODS.agentdConnectAgent,
      scheduler,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(status({ environmentId: target.environmentId, input: {} })),
        ),
    }),
    joinTeam: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:join-team",
      tag: WS_METHODS.agentdJoinTeam,
      scheduler,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(status({ environmentId: target.environmentId, input: {} })),
        ),
    }),
    cloudSetup: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-setup",
      tag: WS_METHODS.agentdCloudSetup,
      staleTimeMs: 0,
    }),
    // The LibraOS account for the Usage page and the model picker: read when one opens, at most
    // once a minute.
    cloudBalance: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-balance",
      tag: WS_METHODS.agentdCloudSetup,
      staleTimeMs: 60_000,
    }),
    // The caller refreshes its own cloud setup reads: they are keyed by a working directory.
    cloudConfigure: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:cloud-configure",
      tag: WS_METHODS.agentdCloudConfigure,
      scheduler,
    }),
    cloudGitHubCheck: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-github-check",
      tag: WS_METHODS.agentdCloudGitHubCheck,
      staleTimeMs: 0,
    }),
    cloudRepos: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-repos",
      staleTimeMs: 60_000,
      // A server older than the list also drops a chosen repository from Start: only an update
      // lets the task run anywhere but the checkout's origin.
      execute: (input: AgentdCloudReposInput) =>
        request(WS_METHODS.agentdCloudRepos, input).pipe(
          whenUnknownRequest(WS_METHODS.agentdCloudRepos, { state: "server_outdated" } as const),
        ),
    }),
    // What recent cloud jobs cost, read as a Start view opens. A server older than the read has no
    // estimate to give, like an Engine without `cloud estimate`.
    cloudEstimate: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-estimate",
      staleTimeMs: 10 * 60_000,
      execute: (input: AgentdCloudEstimateInput) =>
        request(WS_METHODS.agentdCloudEstimate, input).pipe(
          whenUnknownRequest(WS_METHODS.agentdCloudEstimate, null),
        ),
    }),
    // Engine answers from a cache under 10 seconds old, so the page's poll asks the gateway at
    // most every other time. A server older than the list has no Workspaces section.
    workspaces: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:workspaces",
      staleTimeMs: 5_000,
      execute: (_input: Record<string, never>) =>
        request(WS_METHODS.agentdWorkspaces, {}).pipe(
          whenUnknownRequest(WS_METHODS.agentdWorkspaces, { state: "unsupported" } as const),
        ),
    }),
    // Engine reads inside a running workspace at most every 10 seconds and never wakes a saved one.
    workspaceTasks: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:workspace-tasks",
      staleTimeMs: 5_000,
      execute: (_input: Record<string, never>) =>
        request(WS_METHODS.agentdWorkspaceTasks, {}).pipe(
          whenUnknownRequest(WS_METHODS.agentdWorkspaceTasks, []),
        ),
    }),
    // One workspace task opened in Background tasks; Engine reads inside at most every 5 seconds
    // while it is open, and never wakes a saved workspace. Null: a server older than the read.
    workspaceTask: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:workspace-task",
      staleTimeMs: 5_000,
      execute: (input: AgentdWorkspaceTaskInput) =>
        request(WS_METHODS.agentdWorkspaceTask, input).pipe(
          whenUnknownRequest(WS_METHODS.agentdWorkspaceTask, null),
        ),
    }),
    // Engine caches this gateway read; it opens no connection to a workspace.
    workspaceDefaults: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:workspace-defaults",
      staleTimeMs: 30_000,
      execute: (_input: Record<string, never>) =>
        request(WS_METHODS.agentdWorkspaceDefaults, {}).pipe(
          whenUnknownRequest(WS_METHODS.agentdWorkspaceDefaults, { state: "unsupported" } as const),
        ),
    }),
    workspaceGatewayKey: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-gateway-key",
      tag: WS_METHODS.agentdWorkspaceGatewayKey,
    }),
    workspaceAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-action",
      tag: WS_METHODS.agentdWorkspaceAction,
    }),
    // Engine's schedules, read each time: the app keeps no copy. A server older than Automations
    // lists none and says nothing of drafting.
    schedules: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:schedules",
      staleTimeMs: 5_000,
      execute: (_input: Record<string, never>) =>
        request(WS_METHODS.agentdSchedules, {}).pipe(
          whenUnknownRequest(WS_METHODS.agentdSchedules, { state: "unsupported" } as const),
        ),
    }),
    scheduleAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:schedule-action",
      tag: WS_METHODS.agentdScheduleAction,
    }),
    workspaceAgentAccess: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-agent-access",
      tag: WS_METHODS.agentdWorkspaceAgentAccess,
    }),
    workspaceAgentAccessDisclosure: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-agent-access-disclosure",
      tag: WS_METHODS.agentdWorkspaceAgentAccessDisclosure,
    }),
    workspacePorts: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-ports",
      tag: WS_METHODS.agentdWorkspacePorts,
    }),
    workspaceMachine: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-machine",
      tag: WS_METHODS.agentdWorkspaceMachine,
    }),
    workspaceSession: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-session",
      tag: WS_METHODS.agentdWorkspaceSession,
    }),
    workspaceCredential: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:workspace-credential",
      tag: WS_METHODS.agentdWorkspaceCredential,
    }),
    cloudGitHubConnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:cloud-github-connect",
      tag: WS_METHODS.agentdCloudGitHubConnect,
      scheduler,
    }),
    cloudGitHubWait: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:cloud-github-wait",
      tag: WS_METHODS.agentdCloudGitHubWait,
    }),
    cloudKeyFile: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-key-file",
      tag: WS_METHODS.agentdCloudKeyFile,
      idleTtlMs: 0,
      staleTimeMs: 0,
    }),
    // The caller refreshes its cloud setup read, which reports the plan as agentd now sees it.
    cloudPlanSetup: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:cloud-plan-setup",
      tag: WS_METHODS.agentdCloudPlanSetup,
      scheduler,
    }),
    cloudKeyFileFix: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:cloud-key-file-fix",
      tag: WS_METHODS.agentdCloudKeyFileFix,
      scheduler,
    }),
    repairServices: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:repair-services",
      tag: WS_METHODS.agentdRepairServices,
      scheduler,
    }),
    cloudReview: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:cloud-review",
      tag: WS_METHODS.agentdCloudReview,
      idleTtlMs: 0,
      staleTimeMs: 0,
    }),
    taskDefaults: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:task-defaults",
      tag: WS_METHODS.agentdTaskDefaults,
      staleTimeMs: 60_000,
    }),
    folderGit: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:agentd:folder-git",
      staleTimeMs: 5_000,
      // While Git is missing, so that one installed meanwhile is noticed.
      refreshIntervalMs: 15_000,
      isFinal: ({ needsGit }) => !needsGit,
      execute: (input: AgentdFolderGitInput) =>
        request(WS_METHODS.agentdFolderGit, input).pipe(
          whenUnknownRequest(WS_METHODS.agentdFolderGit, { needsGit: false }),
        ),
    }),
    gitIdentity: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:git-identity",
      tag: WS_METHODS.agentdGitIdentity,
      idleTtlMs: 0,
      staleTimeMs: 0,
    }),
    checkProgram: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:check-program",
      tag: WS_METHODS.agentdCheckProgram,
      idleTtlMs: 0,
      staleTimeMs: 0,
    }),
    setGitIdentity: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:set-git-identity",
      tag: WS_METHODS.agentdSetGitIdentity,
      scheduler,
    }),
    // Read on demand: it runs agentd's local self-check over this machine's ledger and logs.
    selfcheck: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:selfcheck",
      tag: WS_METHODS.agentdSelfcheck,
      idleTtlMs: 0,
      staleTimeMs: 0,
    }),
    selfcheckSend: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:selfcheck-send",
      tag: WS_METHODS.agentdSelfcheckSend,
      scheduler,
    }),
    taskOthers: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:task-others",
      tag: WS_METHODS.agentdTaskOthers,
      idleTtlMs: 0,
      staleTimeMs: 0,
    }),
    teamNode: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agentd:team-node",
      tag: WS_METHODS.agentdSubscribeTeamNode,
      idleTtlMs: 0,
    }),
    setTeamNode: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:set-team-node",
      tag: WS_METHODS.agentdSetTeamNode,
      scheduler,
    }),
    teamNodeForeground: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:team-node-foreground",
      tag: WS_METHODS.agentdTeamNodeForeground,
      scheduler,
    }),
    workerGateway: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:worker-gateway",
      tag: WS_METHODS.agentdWorkerGateway,
      staleTimeMs: 30_000,
    }),
    setWorkerGateway: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:set-worker-gateway",
      tag: WS_METHODS.agentdSetWorkerGateway,
      scheduler,
    }),
    workerProviders: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:worker-providers",
      tag: WS_METHODS.agentdWorkerProviders,
      staleTimeMs: 30_000,
    }),
    workerProviderAction: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:worker-provider-action",
      tag: WS_METHODS.agentdWorkerProviderAction,
      scheduler,
    }),
    // The hosted knowledge base, as agentd's doctor reads it: on, off, or why not.
    hostedKnowledge: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:hosted-knowledge",
      tag: WS_METHODS.agentdHostedKnowledgeStatus,
      staleTimeMs: 60_000,
    }),
    hostedKnowledgePreview: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:hosted-knowledge-preview",
      tag: WS_METHODS.agentdHostedKnowledgePreview,
      scheduler,
    }),
    hostedKnowledgeConnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:hosted-knowledge-connect",
      tag: WS_METHODS.agentdHostedKnowledgeConnect,
      scheduler,
    }),
    hostedKnowledgeDisconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:hosted-knowledge-disconnect",
      tag: WS_METHODS.agentdHostedKnowledgeDisconnect,
      scheduler,
    }),
    // A folder outside Git, copied to a workspace and kept in step (core#2185).
    folderSync: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agentd:folder-sync",
      tag: WS_METHODS.agentdSubscribeFolderSync,
      transform: (events) =>
        events.pipe(
          Stream.scan((): ReadonlyArray<AgentdFolderSync> => [], applyFolderSyncEvent),
          // Without the scan's own start: an empty list says that no folder has a copy.
          Stream.drop(1),
        ),
    }),
    folderSyncCheck: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-sync-check",
      tag: WS_METHODS.agentdFolderSyncCheck,
      scheduler,
    }),
    folderSyncStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-sync-start",
      tag: WS_METHODS.agentdFolderSyncStart,
      scheduler,
    }),
    folderSyncBringUpToDate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-sync-bring-up-to-date",
      tag: WS_METHODS.agentdFolderSyncBringUpToDate,
      scheduler,
    }),
    folderSyncUndo: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-sync-undo",
      tag: WS_METHODS.agentdFolderSyncUndo,
      scheduler,
    }),
    folderSyncAnswerDeletion: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-sync-answer-deletion",
      tag: WS_METHODS.agentdFolderSyncAnswerDeletion,
      scheduler,
    }),
    folderSyncForget: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:folder-sync-forget",
      tag: WS_METHODS.agentdFolderSyncForget,
      scheduler,
    }),
    eula: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:eula",
      tag: WS_METHODS.agentdEula,
      staleTimeMs: 300_000,
    }),
    acceptEula: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:accept-eula",
      tag: WS_METHODS.agentdAcceptEula,
      scheduler,
    }),
    setup: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:agentd:setup",
      tag: WS_METHODS.agentdSubscribeSetup,
      idleTtlMs: 0,
    }),
    setupStart: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:setup-start",
      tag: WS_METHODS.agentdSetupStart,
      scheduler,
    }),
    permissionMode: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:agentd:permission-mode",
      tag: WS_METHODS.agentdPermissionMode,
      staleTimeMs: 30_000,
    }),
    lowerPermissionMode: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:lower-permission-mode",
      tag: WS_METHODS.agentdLowerPermissionMode,
      scheduler,
    }),
    setMaxWorkers: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:set-max-workers",
      tag: WS_METHODS.agentdSetMaxWorkers,
      scheduler,
      onSettled: (target, registry) =>
        Effect.sync(() =>
          registry.refresh(status({ environmentId: target.environmentId, input: {} })),
        ),
    }),
    // A backup of this computer's agentd memory, encrypted to the asking device's public key.
    backupCreate: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:agentd:backup-create",
      tag: WS_METHODS.agentdBackupCreate,
      scheduler,
    }),
  };
}

/**
 * After projects were added: one question for the folders Claude Code still needs trust for, so
 * their first task doesn't stop at it. Nothing is asked where the server has nothing to ask or
 * can't say; the task's card asks then.
 */
export async function askProjectsTrust(input: {
  readonly projectIds: ReadonlyArray<ProjectId>;
  /** The server's `agentd.folderTrust`; null when it failed. */
  readonly folderTrust: (input: AgentdFolderTrustInput) => Promise<AgentdFolderTrust | null>;
  readonly confirm: (question: {
    readonly title: string;
    readonly message: string;
  }) => Promise<boolean>;
  /** Tells the person their yes was not saved, so tasks there still wait. */
  readonly notSaved: (notice: { readonly title: string; readonly message: string }) => void;
  readonly m: M;
}): Promise<void> {
  const { projectIds, folderTrust, confirm, notSaved, m } = input;
  const untrusted = new Map<string, ProjectId>();
  for (const projectId of projectIds) {
    const folder = (await folderTrust({ projectId }))?.untrustedFolder ?? null;
    if (folder !== null) untrusted.set(folder, projectId);
  }
  if (untrusted.size === 0) return;
  const folders = [...untrusted.keys()].join("\n");
  const confirmed = await confirm({
    title: m(msg("Let Claude Code work in this project?")),
    message: m(
      msg`${{ folders }}\n\nWorkers can then read, change and run files there, and tasks start without asking again. Trust it only if you trust its contents.`,
    ),
  });
  if (!confirmed) return;
  let saved = true;
  for (const [trustedFolder, projectId] of untrusted) {
    const answer = await folderTrust({ projectId, trustedFolder });
    if (answer === null || answer.untrustedFolder !== null) saved = false;
  }
  if (!saved)
    notSaved({
      title: m(msg("Could not save that Claude Code may work here")),
      message: m(msg("A task’s card asks again when it needs this.")),
    });
}
