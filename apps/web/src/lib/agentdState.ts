import {
  AuthOrchestrationReadScope,
  type AgentdCloudEstimateInput,
  type AgentdHandoffId,
  type AgentdSkillRef,
  type AgentdTaskOthersInput,
  type AgentdTaskSize,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { rereadQuery } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import { useMessages } from "gt-react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { usePrimaryEnvironment } from "../state/environments";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { agentdEnvironment } from "./agentdEnvironment";

export { agentdEnvironment };

// The primary environment unless one is named; null when it cannot read agentd.
function useAgentdEnvironment(target: EnvironmentId | null | undefined): EnvironmentId | null {
  const primary = usePrimaryEnvironment();
  const environmentId = target === undefined ? (primary?.environmentId ?? null) : target;
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  return canRead ? environmentId : null;
}

export function useAgentdStatus(target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.status({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdTasks(target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.tasks({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdTask(id: AgentdHandoffId | null, target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : agentdEnvironment.task({ environmentId, input: { id } }),
    useMessages(),
  );
}

/** The task's worker log tail while it runs, as a command output view. */
export function useAgentdTaskOutput(id: AgentdHandoffId | null, target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : agentdEnvironment.taskOutput({ environmentId, input: { id } }),
    useMessages(),
  );
}

/** The task read again every few seconds while `id` is not null, for a running task's latest step. */
export function useAgentdLiveTask(id: AgentdHandoffId | null, target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : agentdEnvironment.liveTask({ environmentId, input: { id } }),
    useMessages(),
  );
}

/** The task's last summarised steps and each new one, read only while `id` is not null. */
export function useAgentdTaskProgress(id: AgentdHandoffId | null, target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || id === null
      ? null
      : agentdEnvironment.taskProgress({ environmentId, input: { id } }),
    useMessages(),
  );
}

export function useAgentdApprovals(target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.approvals({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdInbox(target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.inbox({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdPeople(target?: EnvironmentId | null, includeNodes = false) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : agentdEnvironment.people({ environmentId, input: includeNodes ? { includeNodes } : {} }),
    useMessages(),
  );
}

export function useAgentdTeamNode(target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.teamNode({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdEula(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.eula({ environmentId, input: {} }),
    useMessages(),
  );
}

/** Which gateway and model this machine's workers use. */
export function useAgentdWorkerGateway(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.workerGateway({ environmentId, input: {} }),
    useMessages(),
  );
}

/** Engine's worker provider bindings and pending requests, endpoints as origins. */
export function useAgentdWorkerProviders(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.workerProviders({ environmentId, input: {} }),
    useMessages(),
  );
}

/** The environment's `agentd init` run: its phase and output. */
export function useAgentdSetup(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.setup({ environmentId, input: {} }),
    useMessages(),
  );
}

/** The worker permission mode as agentd holds it; the app keeps no copy. */
export function useAgentdPermissionMode(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.permissionMode({ environmentId, input: {} }),
    useMessages(),
  );
}

/** Each takes `{ environmentId, input }`; failures are reported like any other command's. */
export function useAgentdCommands() {
  return {
    startTask: useAtomCommand(agentdEnvironment.startTask),
    retryStart: useAtomCommand(agentdEnvironment.retryStart, { reportFailure: false }),
    stopTask: useAtomCommand(agentdEnvironment.stopTask),
    recheckTask: useAtomCommand(agentdEnvironment.recheckTask, { reportFailure: false }),
    continueTask: useAtomCommand(agentdEnvironment.continueTask, { reportFailure: false }),
    pullTaskBranch: useAtomCommand(agentdEnvironment.pullTaskBranch, { reportFailure: false }),
    setCloudModelSource: useAtomCommand(agentdEnvironment.setCloudModelSource, {
      reportFailure: false,
    }),
    answerApproval: useAtomCommand(agentdEnvironment.answerApproval, { reportFailure: false }),
    setGitIdentity: useAtomCommand(agentdEnvironment.setGitIdentity, { reportFailure: false }),
    connectAgent: useAtomCommand(agentdEnvironment.connectAgent, { reportFailure: false }),
    joinTeam: useAtomCommand(agentdEnvironment.joinTeam),
    setTeamNode: useAtomCommand(agentdEnvironment.setTeamNode),
    cloudConfigure: useAtomCommand(agentdEnvironment.cloudConfigure),
    cloudKeyFileFix: useAtomCommand(agentdEnvironment.cloudKeyFileFix),
    cloudPlanSetup: useAtomCommand(agentdEnvironment.cloudPlanSetup, { reportFailure: false }),
    repairServices: useAtomCommand(agentdEnvironment.repairServices),
    setWorkerGateway: useAtomCommand(agentdEnvironment.setWorkerGateway, { reportFailure: false }),
    workerProviderAction: useAtomCommand(agentdEnvironment.workerProviderAction, {
      reportFailure: false,
    }),
    lowerPermissionMode: useAtomCommand(agentdEnvironment.lowerPermissionMode, {
      reportFailure: false,
    }),
    setMaxWorkers: useAtomCommand(agentdEnvironment.setMaxWorkers, { reportFailure: false }),
  };
}

/** The catalogue's plugins and, for the project named, whether a send runs a before-send hook. */
export function useAgentdPlugins(target: EnvironmentId | null, projectId?: ProjectId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : agentdEnvironment.plugins({
          environmentId,
          input: projectId === null || projectId === undefined ? {} : { projectId },
        }),
    useMessages(),
  );
}

/** The thread's placeholders and the originals they stand for; null while none are known. */
export function useThreadPlaceholders(thread: ScopedThreadRef | null | undefined) {
  const environmentId = useAgentdEnvironment(thread?.environmentId ?? null);
  const query = useEnvironmentQuery(
    environmentId === null || !thread
      ? null
      : agentdEnvironment.placeholders({ environmentId, input: { threadId: thread.threadId } }),
    useMessages(),
  );
  return query.data !== null && Object.keys(query.data).length > 0 ? query.data : null;
}

/** Each fails with a message the caller shows beside the plugin or in the review. */
export function useAgentdPluginCommands() {
  const quiet = { reportFailure: false } as const;
  return {
    install: useAtomCommand(agentdEnvironment.pluginsInstall, quiet),
    remove: useAtomCommand(agentdEnvironment.pluginsRemove, quiet),
    setEnabled: useAtomCommand(agentdEnvironment.pluginsSetEnabled, quiet),
    setup: useAtomCommand(agentdEnvironment.pluginsSetup, quiet),
    setSettings: useAtomCommand(agentdEnvironment.pluginsSetSettings, quiet),
    refresh: useAtomCommand(agentdEnvironment.pluginsRefresh, quiet),
    addSource: useAtomCommand(agentdEnvironment.pluginsAddSource, quiet),
    removeSource: useAtomCommand(agentdEnvironment.pluginsRemoveSource, quiet),
    setDeveloperMode: useAtomCommand(agentdEnvironment.pluginsSetDeveloperMode, quiet),
    addLocal: useAtomCommand(agentdEnvironment.pluginsAddLocal, quiet),
    review: useAtomCommand(agentdEnvironment.beforeSendReview, quiet),
    confirm: useAtomCommand(agentdEnvironment.beforeSendConfirm, quiet),
    discard: useAtomCommand(agentdEnvironment.beforeSendDiscard, quiet),
  };
}

/** The agents' own connectors on the environment, with the project's when one is given. */
export function useAgentdConnectors(target: EnvironmentId | null, projectId: ProjectId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : agentdEnvironment.connectors({
          environmentId,
          input: projectId === null ? {} : { projectId },
        }),
    useMessages(),
  );
}

/** A listed skill's SKILL.md and how its switch works; null input reads nothing. */
export function useAgentdSkillDetail(target: EnvironmentId | null, input: AgentdSkillRef | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || input === null
      ? null
      : agentdEnvironment.skillRead({ environmentId, input }),
    useMessages(),
  );
}

export function useAgentdCustomizeCommands() {
  const quiet = { reportFailure: false } as const;
  return {
    connectorSetEnabled: useAtomCommand(agentdEnvironment.connectorSetEnabled, quiet),
    connectorAdd: useAtomCommand(agentdEnvironment.connectorAdd, quiet),
    connectorRemove: useAtomCommand(agentdEnvironment.connectorRemove, quiet),
    connectorProbe: useAtomCommand(agentdEnvironment.connectorProbe, quiet),
    connectorConnectStart: useAtomCommand(agentdEnvironment.connectorConnectStart, quiet),
    connectorConnectComplete: useAtomCommand(agentdEnvironment.connectorConnectComplete, quiet),
    connectorDisconnect: useAtomCommand(agentdEnvironment.connectorDisconnect, quiet),
    skillSetEnabled: useAtomCommand(agentdEnvironment.skillSetEnabled, quiet),
  };
}

/** The hosted knowledge base as LibraOS Engine holds it now. */
export function useHostedKnowledge(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return {
    environmentId,
    ...useEnvironmentQuery(
      environmentId === null
        ? null
        : agentdEnvironment.hostedKnowledge({ environmentId, input: {} }),
      useMessages(),
    ),
  };
}

export function useHostedKnowledgeCommands() {
  const quiet = { reportFailure: false } as const;
  return {
    preview: useAtomCommand(agentdEnvironment.hostedKnowledgePreview, quiet),
    connect: useAtomCommand(agentdEnvironment.hostedKnowledgeConnect, quiet),
    disconnect: useAtomCommand(agentdEnvironment.hostedKnowledgeDisconnect, quiet),
  };
}

/** The Cloud Workers account alone, with no project: balance, setup and plans. */
export function useAgentdCloudAccount(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : agentdEnvironment.cloudSetup({ environmentId, input: { cwd: null, includeBalance: true } }),
    useMessages(),
  );
}

/** The cloud account through an environment's agentd, the primary's unless one is named. */
export function useAgentdCloudBalance(target?: EnvironmentId | null, enabled = true) {
  const environmentId = useAgentdEnvironment(target);
  const query = useEnvironmentQuery(
    environmentId === null || !enabled
      ? null
      : agentdEnvironment.cloudBalance({
          environmentId,
          input: { cwd: null, includeBalance: true },
        }),
    useMessages(),
  );
  return {
    environmentId,
    data: query.data,
    dataUpdatedAt: query.dataUpdatedAt,
    isPending: query.isPending,
  };
}

export function useAgentdCloudSetup(
  cwd: string | null,
  target: EnvironmentId,
  includeBalance: boolean,
) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || cwd === null
      ? null
      : agentdEnvironment.cloudSetup({ environmentId, input: { cwd, includeBalance } }),
    useMessages(),
  );
}

export function useAgentdCloudGitHub(cwd: string | null, target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : agentdEnvironment.cloudGitHubCheck({ environmentId, input: { cwd } }),
    useMessages(),
  );
}

/** The GitHub repositories Cloud Workers can use; query only for a list Engine truncated. */
export function useAgentdCloudRepos(query: string | null, target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || query === null
      ? null
      : agentdEnvironment.cloudRepos({ environmentId, input: { query } }),
    useMessages(),
  );
}

/** Engine's workspaces, this computer's and the account's others. */
export function useAgentdWorkspaces(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.workspaces({ environmentId, input: {} }),
    useMessages(),
  );
}

/** The person's SSH hosts in this machine's Engine; null while unread or when it can't be read. */
export function useAgentdSshHosts(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.sshHosts({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdWorkspaceDefaults(target: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null
      ? null
      : agentdEnvironment.workspaceDefaults({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useAgentdWorkspaceTasks(target: EnvironmentId) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.workspaceTasks({ environmentId, input: {} }),
    useMessages(),
  );
}

/** Engine's schedules, file and Engine-kept, and whether Engine can draft one. */
export function useAgentdSchedules(target?: EnvironmentId | null) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.schedules({ environmentId, input: {} }),
    useMessages(),
  );
}

/** Engine's schedules read again now, not from the cache; null when they don't arrive in time. */
export function readAgentdSchedulesNow(environmentId: EnvironmentId) {
  return Effect.runPromise(
    rereadQuery(appAtomRegistry, agentdEnvironment.schedules({ environmentId, input: {} })),
  );
}

/** One task in a workspace, while its row is open. */
export function useAgentdWorkspaceTask(
  target: EnvironmentId,
  input: { readonly name: string; readonly id: string },
) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null ? null : agentdEnvironment.workspaceTask({ environmentId, input }),
    useMessages(),
  );
}

/** What recent cloud jobs with this tool cost; null data when Engine has no estimate. */
export function useAgentdCloudEstimate(
  tool: AgentdCloudEstimateInput["tool"] | null,
  target: EnvironmentId | null,
) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || tool === null
      ? null
      : agentdEnvironment.cloudEstimate({ environmentId, input: { tool } }),
    useMessages(),
  );
}

/** Whose key a chosen Cloud Workers key file holds, and whether others can read it. */
export function useAgentdCloudKeyFile(path: string | null, target: EnvironmentId) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || path === null
      ? null
      : agentdEnvironment.cloudKeyFile({ environmentId, input: { path } }),
    useMessages(),
  );
}

/** agentd's estimate for a task of this size and a check suggested from the project's files. */
export function useAgentdTaskDefaults(
  cwd: string | null,
  target: EnvironmentId,
  size: AgentdTaskSize,
) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || cwd === null
      ? null
      : agentdEnvironment.taskDefaults({ environmentId, input: { cwd, size } }),
    useMessages(),
  );
}

/** The Git name and email a local worker's commits in cwd would carry. */
export function useAgentdGitIdentity(cwd: string | null, target: EnvironmentId) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || cwd === null
      ? null
      : agentdEnvironment.gitIdentity({ environmentId, input: { cwd } }),
    useMessages(),
  );
}

/** The check's program a local worker on this host can't run, as Engine's Start would refuse it. */
export function useAgentdCheckProgram(cwd: string | null, check: string, target: EnvironmentId) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || cwd === null || check === ""
      ? null
      : agentdEnvironment.checkProgram({ environmentId, input: { cwd, check } }),
    useMessages(),
  );
}

export function useAgentdTaskOthers(input: AgentdTaskOthersInput | null, target: EnvironmentId) {
  const environmentId = useAgentdEnvironment(target);
  return useEnvironmentQuery(
    environmentId === null || input === null
      ? null
      : agentdEnvironment.taskOthers({ environmentId, input }),
    useMessages(),
  );
}
