import {
  AgentdCloudBudget,
  AgentdCloudKeyFile,
  AgentdGitHubRepository,
  chmodPrivateCommand,
  customGatewayIdOfInstance,
  EnvironmentAuthorizationError,
  PRIMARY_LOCAL_ENVIRONMENT_ID,
  type AgentdCloudPlan,
  type AgentdCloudGitHubRefusal,
  type AgentdRunTasksOn,
  type AgentdCloudTaskInput,
  type AgentdTaskEstimate,
  type EnvironmentId,
  type ExecutionEnvironmentPlatformOs,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale, Var } from "gt-react";
import { useId, useState, type ReactNode } from "react";
import type { AgentdSshHost, AgentdWorkspace } from "@t3tools/contracts";

import { useClientSettings } from "~/hooks/useSettings";
import { useCustomGateways } from "~/lib/customGatewayState";
import {
  agentdEnvironment,
  useAgentdCloudKeyFile,
  useAgentdCloudSetup,
  useAgentdCommands,
  useAgentdWorkspaces,
} from "~/lib/agentdState";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  useEnvironment,
  useEnvironmentProviders,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { CommandBlock } from "../CommandBlock";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { useAmountsHidden } from "./amounts";
import { ClaudeTokenPaste, CodexSignInUse } from "./CloudPlanSetup";
import { CloudWorkersSetup } from "./CloudWorkersSetup";
import { CloudGitHubAccess, useCloudGitHubAccess } from "./CloudGitHubAccess";
import {
  CloudRepositoryField,
  CloudRepositoryPicker,
  CloudReposUnavailable,
  useCloudRepos,
} from "./CloudRepositoryPicker";
import { GitHubAppNeeded, isLibraosJobApi } from "./GitHubAppInstall";
import { LibraosAccountNeeded, useLibraosSignedOut } from "./LibraosSignIn";
import { rememberCloudKeyFiles } from "./rememberKeyFiles";
import {
  autoBudget,
  budgetDollars,
  budgetMinutes,
  cloudGitHubProblem,
  cloudJobTool,
  cloudPlanProblem,
  type CloudModelChoice,
  defaultCloudPlan,
  entryCloudRoute,
  entryModelAccess,
  gatewayCloudProblem,
  type GatewayCloudProblem,
  goalAsksBeyondCloudReach,
  keyFileProblem,
  type KeyFileProblem,
  looksLikeKey,
  modelAccessChoices,
} from "./startTask.logic";
import { useWorkerDefaults } from "./workerSettings";
import { sshHostAddress, useSshTargets } from "./sshHosts";
import { defaultTaskWhere, type TaskWhere } from "./cloudRouting.logic";
import { useCloudRouting } from "./useCloudRouting";
import { useModelBilling } from "./ModelBillingLine";

const validBudget = Schema.is(AgentdCloudBudget);
const validPath = Schema.is(AgentdCloudKeyFile);
const isRepository = Schema.is(AgentdGitHubRepository);
const isAuthorizationError = Schema.is(EnvironmentAuthorizationError);
type CloudInput = AgentdCloudTaskInput["cloud"];
type KeyPath = string | null;
type KeyField = "anthropic" | "openai" | "claude" | "codex";

/** The path a field holds: "" when empty, null when it isn't a path (or is the key itself). */
function keyPath(value: string): KeyPath {
  const path = value.trim();
  if (looksLikeKey(path)) return null;
  return path === "" || validPath(path) ? path : null;
}

export function useStartTaskCloud(
  cwd: string | null,
  environmentId: EnvironmentId,
  {
    estimate,
    gatewayConnected,
    runOn,
    modelInstanceId = null,
    listRepositories = true,
    onRepositoryInput,
  }: {
    readonly estimate: Pick<AgentdTaskEstimate, "high"> | null;
    readonly gatewayConnected: boolean;
    /** Where the person asked this task to run; else Settings → Workers chooses. */
    readonly runOn?: AgentdRunTasksOn | undefined;
    /** The session's model entry, which a cloud task follows as its route where it can. */
    readonly modelInstanceId?: ProviderInstanceId | null | undefined;
    /** Read the repositories to choose from; a form that offers only the origin skips it. */
    readonly listRepositories?: boolean;
    /** The person chose or started typing a repository. */
    readonly onRepositoryInput?: () => void;
  },
) {
  const workerDefaults = useWorkerDefaults();
  const canFixKeyFile = useAtomValue(
    agentdEnvironment.cloudKeyFileFix.permissionAtom(environmentId),
  );
  const canSetUpPlan = useAtomValue(agentdEnvironment.cloudPlanSetup.permissionAtom(environmentId));
  // With routing the account decides (auto) unless the person picks a place; else Settings →
  // Workers' choice kept here, which the checkbox overrides per task.
  const routing = useCloudRouting(environmentId);
  const [chosenWhere, chooseWhere] = useState<TaskWhere | null>(runOn ?? null);
  // Workspaces this computer can reach; one chosen runs the task there, so it is no cloud choice.
  const workspaceList = useAgentdWorkspaces(environmentId).data;
  const workspaces =
    workspaceList?.state === "listed"
      ? workspaceList.workspaces.filter((workspace) => workspace.localKey)
      : [];
  const [chosenWorkspace, chooseWorkspace] = useState<string | null>(null);
  const workspace = workspaces.find((entry) => entry.name === chosenWorkspace) ?? null;
  // Settings' SSH host unless the person asked for a place or picks another; undefined: Settings.
  const ssh = useSshTargets(environmentId);
  const [chosenSshHost, chooseSshHost] = useState<string | null | undefined>(
    runOn === undefined ? undefined : null,
  );
  const sshHost =
    chosenSshHost === undefined
      ? ssh.chosen
      : (ssh.hosts.find((host) => host.name === chosenSshHost && host.refused === null) ?? null);
  // A chosen host not (yet) listed runs the task here, never by routing that may send it away.
  const sshFallback = chosenSshHost === undefined && ssh.wanted !== null;
  const selectedWhere =
    workspace !== null || sshHost !== null
      ? "local"
      : (chosenWhere ??
        (sshFallback
          ? "local"
          : defaultTaskWhere(
              routing.mode,
              workerDefaults.runTasksOn,
              undefined,
              routing.missingScope,
            )));
  const checkingPlacement =
    routing.checkingCredits &&
    (selectedWhere === "auto" || (selectedWhere === "cloud" && chosenWhere === null));
  const where = checkingPlacement ? "local" : selectedWhere;
  const auto = routing.mode === "routing" && where === "auto";
  const requested = where === "cloud";
  const setWhere = (next: TaskWhere) => {
    chooseWorkspace(null);
    chooseSshHost(null);
    chooseWhere(next);
  };
  const setWorkspace = (name: string) => {
    chooseWorkspace(name);
    chooseSshHost(null);
    chooseWhere("local");
  };
  const setSshHost = (name: string) => {
    chooseWorkspace(null);
    chooseSshHost(name);
    chooseWhere("local");
  };
  const setRequested = (checked: boolean) => setWhere(checked ? "cloud" : "local");
  const availability = useAgentdCloudSetup(cwd, environmentId, false);
  const probed = availability.data;
  // A checkout without a GitHub origin reads the account too: the task names its repository.
  const billing = useAgentdCloudSetup(
    requested &&
      probed?.supported === true &&
      probed.unreachable !== true &&
      probed.checkoutUnknown !== true
      ? cwd
      : null,
    environmentId,
    true,
  );
  const setup = requested ? (billing.data ?? availability.data) : availability.data;
  const amountsHidden = useAmountsHidden();
  const [chosenAccess, setModelAccess] = useState<CloudModelChoice | null>(null);
  const [enteredDollars, setDollars] = useState<string | null>(null);
  const [enteredMinutes, setMinutes] = useState<string | null>(null);
  // Each field keeps its own text: switching model access or plan never moves a path to another.
  const remembered = useClientSettings((settings) => settings.agentdCloudKeyFiles[environmentId]);
  const [texts, setTexts] = useState<Partial<Record<KeyField, string>>>({});
  const keyText = (field: KeyField) =>
    texts[field] ??
    (field === "anthropic" || field === "openai" ? (remembered?.[field] ?? "") : "");
  const setKeyText = (field: KeyField, value: string) =>
    setTexts((current) => ({ ...current, [field]: value }));
  const anthropicKey = keyPath(keyText("anthropic"));
  const openaiKey = keyPath(keyText("openai"));
  const claudeFile = keyPath(keyText("claude"));
  const codexFile = keyPath(keyText("codex"));
  const [chosenPlan, setPlan] = useState<AgentdCloudPlan | null>(null);
  // Signed in: agentd read the LibraOS account with its cloud key, whether or not it gave a
  // balance (a key without the budget scope reads none); an older server says so by the balance.
  const signedIn =
    billing.data != null &&
    billing.data.problem !== "setup" &&
    (billing.data.accountRead === true ||
      billing.data.balanceUsd !== null ||
      billing.data.balanceText !== null);
  const sessionProvider =
    useEnvironmentProviders()
      .get(environmentId)
      ?.find((provider) => provider.instanceId === modelInstanceId) ?? null;
  const sessionGatewayId =
    modelInstanceId == null ? null : customGatewayIdOfInstance(modelInstanceId);
  const sessionRoute = entryCloudRoute(
    useModelBilling(environmentId, sessionProvider),
    sessionGatewayId !== null,
  );
  // Subscription is only ever the person's own choice, never the filled-in default. "gateway" is
  // offered only while the session is on a custom gateway.
  const choice =
    (chosenAccess === "gateway" && sessionGatewayId === null ? null : chosenAccess) ??
    entryModelAccess(sessionRoute, signedIn, gatewayConnected);
  const modelAccess = choice === "gateway" ? "byok" : choice;
  const gateways = useCustomGateways(requested && sessionGatewayId !== null ? environmentId : null);
  const sessionGateway =
    sessionGatewayId === null
      ? null
      : (gateways.data?.gateways.find((gateway) => gateway.id === sessionGatewayId) ?? null);
  // A list this connection can't read leaves the server to refuse; it checks the same rules.
  const gatewayProblem: GatewayCloudProblem | null =
    choice === "gateway" && gateways.data != null ? gatewayCloudProblem(sessionGateway) : null;
  const gatewayReady =
    choice === "gateway" &&
    (gateways.error !== null || (gateways.data != null && gatewayProblem === null));
  const subscription = billing.data?.subscription ?? null;
  const plan = chosenPlan ?? defaultCloudPlan(subscription);
  const planFile = plan === "codex" ? codexFile : claudeFile;
  const planProblem =
    modelAccess === "subscription" ? cloudPlanProblem(subscription, plan, Boolean(planFile)) : null;
  const filled = autoBudget({
    estimate,
    defaultMinutes: budgetMinutes(setup?.defaultBudget),
    // The balance would show as the cap it lowers.
    balanceUsd: amountsHidden ? null : (setup?.balanceUsd ?? null),
    fallback: workerDefaults.budget,
  });
  const dollars = enteredDollars ?? budgetDollars(filled.dollars);
  const minutes = enteredMinutes ?? String(filled.minutes);
  const budget = `${minutes === "" ? "" : `${minutes}m,`}$${dollars}`;
  const budgetValid = validBudget(budget);
  const byok = choice === "byok" && requested;
  const anthropicCheck = useAgentdCloudKeyFile(
    byok && anthropicKey ? anthropicKey : null,
    environmentId,
  );
  const openaiCheck = useAgentdCloudKeyFile(byok && openaiKey ? openaiKey : null, environmentId);
  const verdict = (check: typeof anthropicCheck) =>
    check.data ??
    (check.error === null
      ? null
      : isAuthorizationError(check.failure)
        ? ("not-permitted" as const)
        : ("failed" as const));
  const passes = (problem: KeyFileProblem | null) => problem === null || problem === "unchecked";
  const keyProblems = {
    anthropic: anthropicKey ? keyFileProblem("anthropic", verdict(anthropicCheck)) : null,
    openai: openaiKey ? keyFileProblem("openai", verdict(openaiCheck)) : null,
  };
  const keysValid =
    choice === "gateway"
      ? gatewayReady
      : modelAccess === "subscription"
        ? planFile !== null && planProblem === null
        : modelAccess !== "byok" ||
          (anthropicKey !== null &&
            openaiKey !== null &&
            Boolean(anthropicKey || openaiKey) &&
            passes(keyProblems.anthropic) &&
            passes(keyProblems.openai));
  // git didn't answer for the origin: as unknown as agentd not answering, never "no GitHub".
  const checkoutUnknown = availability.error === null && setup?.checkoutUnknown === true;
  const unreachable = availability.error !== null || setup?.unreachable === true || checkoutUnknown;
  const enabled = requested && setup?.supported === true && !unreachable;
  // Asked for the cloud explicitly while agentd hasn't said whether it can: never fall back to a
  // local run. An automatic task is Engine's to place, here when the cloud can't take it.
  const waiting = requested && (unreachable || availability.data == null);
  const checkingBalance = enabled && billing.data === null && billing.error === null;
  const listed = listRepositories && enabled && !checkingBalance && setup.problem !== "setup";
  const repos = useCloudRepos(listed ? environmentId : null);
  const reposLoading =
    listRepositories &&
    enabled &&
    (checkingBalance || (listed && repos.data === null && repos.error === null));
  const repoList = repos.data?.state === "listed" ? repos.data : null;
  // A Next server older than the list drops a chosen repository from Start and runs the origin.
  const serverOutdated = repos.data?.state === "server_outdated";
  // The list's reason (GitHub not connected or revoked, no App) holds for any repository chosen.
  const listReason = repoList?.reason ?? null;
  // What the person chose, or committed in the field; null runs on the checkout's origin.
  const [chosenRepository, chooseRepository] = useState<string | null>(null);
  // The field's text until Enter, leaving it or Use commits it: a prefix such as octo/s is valid too.
  // It holds Start and keeps the field in view until used, even if the list comes back meanwhile.
  const [entry, setRepositoryEntry] = useState<string | null>(null);
  const origin = setup?.project ?? null;
  const chosen = chosenRepository?.trim() ?? null;
  // An explicit choice stays the destination whatever the list says later: Engine's access check
  // decides, and nothing switches the task back to the origin unasked.
  const repository =
    chosen === null
      ? origin
      : serverOutdated
        ? sameRepository(chosen, origin)
          ? origin
          : null
        : isRepository(chosen)
          ? chosen
          : null;
  const picked =
    repository !== null && repository.toLowerCase() !== origin?.toLowerCase() ? repository : null;
  const repositoryProblem =
    entry !== null
      ? "entering"
      : repository !== null
        ? null
        : serverOutdated
          ? "server-outdated"
          : chosen !== null && chosen !== ""
            ? "invalid"
            : "missing";
  // The checkout's GitHub access says nothing about another repository chosen from the list. An
  // automatic task reads it too: Engine keeps a task here while GitHub isn't ready for it.
  const checkGitHub =
    (enabled &&
      setup.githubAvailable === true &&
      !checkingBalance &&
      setup.problem !== "setup" &&
      origin !== null &&
      picked === null) ||
    (auto &&
      probed?.githubAvailable === true &&
      origin !== null &&
      routing.account !== null &&
      routing.account.problem !== "setup");
  const github = useCloudGitHubAccess(cwd, checkGitHub ? environmentId : null);
  const githubProblem = cloudGitHubProblem(checkGitHub, github);
  const legacyGitHub = setup?.githubAvailable !== true || github.data?.state === "unsupported";
  const input: CloudInput | null =
    enabled &&
    !checkingBalance &&
    repository !== null &&
    entry === null &&
    githubProblem === null &&
    listReason === null &&
    budgetValid &&
    keysValid &&
    (setup.problem === null ||
      setup.problem === "balance" ||
      (setup.problem === "repository" && picked !== null))
      ? {
          budget,
          modelAccess,
          ...(choice === "byok" && anthropicKey ? { anthropicKeyFile: anthropicKey } : {}),
          ...(choice === "byok" && openaiKey ? { openaiKeyFile: openaiKey } : {}),
          ...(choice === "gateway" && sessionGatewayId !== null
            ? { gateway: sessionGatewayId }
            : {}),
          ...(modelAccess === "subscription" ? { plan } : {}),
          // Typed or chosen, even as the origin, it is pinned: the server re-reads the origin. An
          // outdated server would drop it, so it gets none.
          ...(chosen === null || serverOutdated ? {} : { project: repository }),
          ...(modelAccess === "subscription" && planFile
            ? plan === "codex"
              ? { codexAuthFile: planFile }
              : { claudeTokenFile: planFile }
            : {}),
        }
      : null;
  const refresh = () => {
    availability.refresh();
    billing.refresh();
  };
  const refreshGitHub = () => {
    repos.refresh();
    github.refresh();
  };
  const refreshKeyFiles = () => {
    anthropicCheck.refresh();
    openaiCheck.refresh();
  };
  const tool = cloudJobTool({
    modelAccess,
    plan,
    anthropicKey: choice === "byok" && Boolean(anthropicKey),
    openaiKey: choice === "byok" && Boolean(openaiKey),
    gatewayFormat: choice === "gateway" ? (sessionGateway?.format ?? null) : null,
  });
  const remember = (submitted: CloudInput) => rememberCloudKeyFiles(environmentId, submitted);
  const setRepository = (next: string) => {
    onRepositoryInput?.();
    setRepositoryEntry(null);
    chooseRepository(next);
  };
  const enterRepository = (text: string) => {
    onRepositoryInput?.();
    setRepositoryEntry(text);
  };
  const commitRepository = () => {
    if (entry !== null) setRepository(entry);
  };
  const githubReady =
    !checkGitHub || github.data === null || github.error !== null
      ? null
      : github.data.state === "ready"
        ? true
        : github.data.state === "unsupported" || github.data.state === "connected"
          ? null
          : false;
  return {
    mode: routing.mode,
    routing,
    where,
    setWhere,
    workspaces,
    workspace,
    setWorkspace,
    sshHosts: ssh.hosts,
    sshHost,
    sshModelMissing: ssh.modelMissing,
    setSshHost,
    auto,
    githubReady,
    // The App missing on the checkout's origin is no problem for another repository chosen.
    setup: picked !== null && setup?.problem === "repository" ? { ...setup, problem: null } : setup,
    requested,
    enabled,
    waiting,
    signedIn,
    checkingPlacement,
    checkingBalance,
    github,
    githubProblem,
    legacyGitHub,
    repos,
    repoList,
    reposLoading,
    listReason,
    origin,
    picked,
    repository,
    serverOutdated,
    repositoryText: entry ?? chosenRepository ?? origin ?? "",
    repositoryProblem,
    setRepository,
    enterRepository,
    commitRepository,
    refreshGitHub,
    setRequested,
    modelAccess,
    choice,
    setModelAccess,
    sessionRoute,
    sessionGatewayId,
    sessionGateway,
    gatewayName: sessionGateway?.name ?? null,
    gatewayProblem,
    tool,
    dollars,
    setDollars,
    minutes,
    setMinutes,
    budgetValid,
    input,
    keyText,
    setKeyText,
    keyProblems,
    refreshKeyFiles,
    canFixKeyFile,
    canSetUpPlan,
    remember,
    unreachable,
    checkoutUnknown,
    subscription,
    plan,
    setPlan,
    planProblem,
    claudeFile,
    codexFile,
    refresh,
    environmentId,
  };
}

/**
 * Run on: automatic (the account decides), this machine, Cloud Workers (which never falls back),
 * one of the workspaces this computer can reach, or one of the person's SSH hosts.
 */
function WhereChoice({
  cloud,
  disabled,
  describedBy,
  offersCloud = true,
}: {
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly disabled: boolean;
  readonly describedBy: string;
  readonly offersCloud?: boolean;
}) {
  const gt = useGT();
  const id = useId();
  const routing = cloud.mode === "routing";
  // The account read the LibraOS Engine page shows: no account key means no Cloud Workers here.
  const account = cloud.routing.account;
  const cloudNotSetUp =
    account !== null &&
    account.supported &&
    account.unreachable !== true &&
    account.problem === "setup";
  const signedOut = useLibraosSignedOut(cloud.environmentId);
  const workspaceLabel = (workspace: AgentdWorkspace) => {
    switch (workspace.state) {
      case "saved":
      case "saving":
        return gt`Workspace ${{ name: workspace.name }} (saved: Start wakes it)`;
      case "saved_at_limit":
        return gt`Workspace ${{ name: workspace.name }} (saved at its spending limit)`;
      case "unreachable":
        return gt`Workspace ${{ name: workspace.name }} (can’t be reached)`;
      default:
        return gt`Workspace ${{ name: workspace.name }}`;
    }
  };
  const items: Record<string, string> = {
    ...(routing ? { auto: gt`Automatic` } : {}),
    local: gt`This machine`,
    ...(offersCloud
      ? {
          cloud: cloudNotSetUp ? gt`Cloud Workers (not set up on this machine)` : gt`Cloud Workers`,
        }
      : {}),
    ...Object.fromEntries(
      cloud.workspaces.map((workspace) => [
        `workspace:${workspace.name}`,
        workspaceLabel(workspace),
      ]),
    ),
    ...Object.fromEntries(
      cloud.sshHosts.map((host) => [`ssh:${host.name}`, gt`SSH host ${{ name: host.name }}`]),
    ),
  };
  const value =
    cloud.workspace !== null
      ? `workspace:${cloud.workspace.name}`
      : cloud.sshHost !== null
        ? `ssh:${cloud.sshHost.name}`
        : cloud.where;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        <T>Run on</T>
      </Label>
      <Select
        value={value}
        items={items}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next !== "string") return;
          if (next.startsWith("workspace:")) cloud.setWorkspace(next.slice("workspace:".length));
          else if (next.startsWith("ssh:")) cloud.setSshHost(next.slice("ssh:".length));
          else if (next === "auto" || next === "local" || next === "cloud") cloud.setWhere(next);
        }}
      >
        <SelectTrigger id={id} aria-describedby={describedBy}>
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {Object.entries(items).map(([key, label]) => (
            <SelectItem
              key={key}
              value={key}
              disabled={key === "cloud" && cloudNotSetUp && value !== "cloud"}
            >
              {label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {offersCloud && cloudNotSetUp && signedOut ? (
        <LibraosAccountNeeded
          environmentId={cloud.environmentId}
          reason={
            <T>
              Cloud Workers run your tasks on LibraOS machines, so they go on while this computer is
              off or busy.
            </T>
          }
        />
      ) : null}
    </div>
  );
}

function WorkerLocation({
  id,
  cloud,
  workspace = null,
  sshHost = null,
}: {
  readonly id: string;
  readonly cloud: boolean;
  readonly workspace?: string | null;
  readonly sshHost?: AgentdSshHost | null;
}) {
  return (
    <p id={id} className="text-xs text-muted-foreground">
      {sshHost !== null ? (
        <T>
          Runs on <Var>{sshHostAddress(sshHost)}</Var>. LibraOS Engine sends it the repository and
          brings the commits back here. Its budget counts minutes only.
        </T>
      ) : workspace !== null ? (
        <T>
          Runs in workspace <Var>{workspace}</Var>, in its own checkout of this repository, and uses
          the workspace’s sign-ins.
        </T>
      ) : cloud ? (
        <T>Runs on a remote cloud machine and uses its resources.</T>
      ) : (
        <T>Runs on this computer and uses its resources.</T>
      )}
    </p>
  );
}

export function StartTaskGitHubAccess({
  cloud,
  id,
}: {
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly id?: string | undefined;
}) {
  return (
    <CloudGitHubAccess
      access={cloud.github.data}
      problem={cloud.githubProblem}
      environmentId={cloud.environmentId}
      refresh={cloud.github.refresh}
      id={id}
    />
  );
}

/** Whether two OWNER/REPO names are the same repository; GitHub ignores their case. */
export function sameRepository(a: string | null, b: string | null): boolean {
  return a !== null && b !== null && a.toLowerCase() === b.toLowerCase();
}

export function useStartTaskGitHubRefusal(cloud: ReturnType<typeof useStartTaskCloud>) {
  const [refusal, setRefusal] = useState<{
    readonly reason: AgentdCloudGitHubRefusal;
    /** The repository the refused Start was sent to: it says nothing about another. */
    readonly repository: string | null;
    readonly checkedAt: number;
    readonly recorded: boolean;
  } | null>(null);
  // A newer answer from what vouches for the destination lifts the refusal: the origin's own
  // check for the checkout's repository, the list for one chosen from it.
  const source = cloud.picked === null ? cloud.github : cloud.repos;
  const active =
    cloud.enabled &&
    refusal !== null &&
    sameRepository(refusal.repository, cloud.repository) &&
    (refusal.recorded ||
      source.error !== null ||
      cloud.legacyGitHub ||
      source.dataUpdatedAt <= refusal.checkedAt);
  return {
    reason: active ? refusal.reason : null,
    repository: active ? refusal.repository : null,
    blocksStart: active && !cloud.legacyGitHub,
    clear: () => setRefusal(null),
    report: (reason: AgentdCloudGitHubRefusal, recorded = false) => {
      setRefusal({
        reason,
        repository: cloud.repository,
        checkedAt: source.dataUpdatedAt,
        recorded,
      });
    },
  };
}

export function StartTaskCloud({
  cloud,
  disabled,
  goal,
  githubId,
  showGitHubAccess = true,
}: {
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly disabled: boolean;
  readonly goal: string;
  readonly githubId?: string | undefined;
  readonly showGitHubAccess?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const id = useId();
  const amountsHidden = useAmountsHidden();
  const { setup, modelAccess } = cloud;
  if (cloud.unreachable) {
    const picker =
      cloud.mode === "routing" || cloud.workspaces.length > 0 || cloud.sshHosts.length > 0;
    return (
      <div className="space-y-1.5">
        {picker ? (
          <WhereChoice cloud={cloud} disabled={disabled} describedBy={`${id}-where ${id}-down`} />
        ) : (
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-enabled`}
              checked={cloud.requested}
              disabled={disabled}
              aria-describedby={`${id}-where ${id}-down`}
              onCheckedChange={(checked) => cloud.setRequested(checked)}
            />
            <Label htmlFor={`${id}-enabled`}>
              <T>Run in the cloud</T>
            </Label>
          </div>
        )}
        <WorkerLocation
          id={`${id}-where`}
          cloud={cloud.requested}
          workspace={cloud.workspace?.name ?? null}
          sshHost={cloud.sshHost}
        />
        <div className="flex items-center gap-2">
          <p id={`${id}-down`} role="status" className="text-xs text-muted-foreground">
            {cloud.checkoutUnknown ? (
              !cloud.requested ? (
                <T>Couldn’t read this checkout’s origin.</T>
              ) : picker ? (
                <T>
                  Couldn’t read this checkout’s origin. Retry, or set Run on to This machine to run
                  this task here.
                </T>
              ) : (
                <T>
                  Couldn’t read this checkout’s origin. Retry, or turn off Run in the cloud to run
                  this task here.
                </T>
              )
            ) : cloud.requested && picker ? (
              <T>
                Couldn’t reach LibraOS Engine. Retry, or set Run on to This machine to run this task
                here.
              </T>
            ) : cloud.requested ? (
              <T>
                Couldn’t reach LibraOS Engine. Retry, or turn off Run in the cloud to run this task
                here.
              </T>
            ) : (
              <T>Couldn’t reach LibraOS Engine.</T>
            )}
          </p>
          <Button variant="outline" size="xs" disabled={disabled} onClick={cloud.refresh}>
            <T>Retry</T>
          </Button>
        </div>
      </div>
    );
  }
  if (!setup?.supported) {
    if (cloud.waiting) return null;
    const location = (
      <WorkerLocation
        id={`${id}-where`}
        cloud={false}
        workspace={cloud.workspace?.name ?? null}
        sshHost={cloud.sshHost}
      />
    );
    // No Cloud Workers here: the picker still offers the workspaces and SSH hosts.
    return cloud.workspaces.length > 0 || cloud.sshHosts.length > 0 ? (
      <div className="space-y-1.5">
        <WhereChoice
          cloud={cloud}
          disabled={disabled}
          describedBy={`${id}-where`}
          offersCloud={false}
        />
        {location}
      </div>
    ) : (
      location
    );
  }
  const whereChoice =
    cloud.mode === "routing" || cloud.workspaces.length > 0 || cloud.sshHosts.length > 0 ? (
      <WhereChoice cloud={cloud} disabled={disabled} describedBy={`${id}-where`} />
    ) : (
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${id}-enabled`}
          checked={cloud.enabled}
          onCheckedChange={(checked) => {
            cloud.setRequested(checked);
          }}
          disabled={disabled || cloud.unreachable}
          aria-describedby={`${id}-where`}
        />
        <Label htmlFor={`${id}-enabled`}>
          <T>Run in the cloud</T>
        </Label>
      </div>
    );
  const balance =
    setup.balanceUsd === null || amountsHidden
      ? null
      : new Intl.NumberFormat(locale, {
          style: "currency",
          currency: "USD",
        }).format(setup.balanceUsd);
  const gatewayName = cloud.gatewayName ?? gt`this session’s gateway`;
  const modelAccessItems = {
    libraos: "LibraOS",
    byok: gt`Your API key`,
    subscription: gt`Your subscription`,
    gateway: gt`Your gateway (${{ name: gatewayName }})`,
  };
  const subscriptionChoice = modelAccessChoices(cloud.subscription)[2];
  const libraosApp = isLibraosJobApi(setup.setupUrl);
  const githubNamesRepository =
    showGitHubAccess && cloud.githubProblem === null && cloud.github.data?.state === "ready";
  const repoList = cloud.repoList;
  // The list's own reason, with its Connect or Install step, stands in for the same one on the origin.
  const reposExplain = repoList?.reason != null;
  const typing = cloud.repositoryProblem === "entering";

  return (
    <div className="space-y-3">
      {whereChoice}
      {cloud.auto ? (
        <p id={`${id}-where`} className="text-xs text-muted-foreground">
          <T>
            LibraOS sends it to a Cloud Worker when your account and this task allow, and runs it
            here otherwise.
          </T>
        </p>
      ) : (
        <WorkerLocation
          id={`${id}-where`}
          cloud={cloud.enabled}
          workspace={cloud.workspace?.name ?? null}
          sshHost={cloud.sshHost}
        />
      )}
      {cloud.enabled ? (
        <div className="space-y-3 rounded-lg border border-border p-3">
          {cloud.origin === null && !cloud.serverOutdated ? (
            <p className="text-xs text-muted-foreground">
              <T>
                This checkout’s origin isn’t a GitHub repository. Choose the GitHub repository the
                task runs on.
              </T>
            </p>
          ) : null}
          {repoList !== null && !typing ? (
            <CloudRepositoryPicker
              environmentId={cloud.environmentId}
              list={repoList}
              value={cloud.repository ?? ""}
              origin={cloud.origin}
              disabled={disabled}
              onValueChange={cloud.setRepository}
              onConnected={cloud.refreshGitHub}
              id={reposExplain ? githubId : undefined}
            />
          ) : cloud.reposLoading && !typing ? (
            cloud.origin === null || githubNamesRepository ? null : (
              <p className="text-xs text-muted-foreground">
                <T>
                  Cloud repository: <Var>{cloud.origin}</Var>
                </T>
              </p>
            )
          ) : cloud.serverOutdated && !typing ? (
            <div role="status" className="space-y-1 text-xs text-muted-foreground">
              {cloud.repository === null || githubNamesRepository ? null : (
                <p>
                  <T>
                    Cloud repository: <Var>{cloud.repository}</Var>
                  </T>
                </p>
              )}
              <p>
                {cloud.origin === null ? (
                  <T>
                    This checkout’s origin isn’t a GitHub repository. Update this environment’s
                    LibraOS Next server to choose the GitHub repository the task runs on.
                  </T>
                ) : (
                  <T>Update this environment’s LibraOS Next server to choose another repository.</T>
                )}
              </p>
            </div>
          ) : (
            <>
              <CloudRepositoryField
                value={cloud.repositoryText}
                invalid={cloud.repositoryProblem === "invalid"}
                entering={cloud.repositoryProblem === "entering"}
                disabled={disabled}
                onValueChange={cloud.enterRepository}
                onCommit={cloud.commitRepository}
              />
              {cloud.repos.error !== null ? (
                <CloudReposUnavailable onRetry={cloud.repos.refresh} />
              ) : null}
            </>
          )}
          {showGitHubAccess && !reposExplain ? (
            <StartTaskGitHubAccess cloud={cloud} id={githubId} />
          ) : null}
          <p className="text-xs text-muted-foreground">
            {cloud.picked === null ? (
              <T>
                A cloud task delivers a branch in this repository, which you open with Review
                changes. It cannot open or comment on issues or pull requests, or reach other
                repositories.
              </T>
            ) : (
              <T>
                A cloud task delivers a branch in <Var>{cloud.picked}</Var>. Review changes opens it
                only from a checkout of that repository. It cannot open or comment on issues or pull
                requests, or reach other repositories.
              </T>
            )}
          </p>
          {libraosApp && cloud.legacyGitHub && setup.problem !== "repository" ? (
            <GitHubAppNeeded repository={cloud.repository} />
          ) : null}
          {goalAsksBeyondCloudReach(goal) ? (
            <Alert variant="warning">
              <AlertDescription>
                <T>
                  This goal asks for an issue, a pull request or a comment. A cloud task cannot do
                  that and would fail after using its budget.
                </T>
              </AlertDescription>
              <AlertAction>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={disabled}
                  onClick={() => cloud.setRequested(false)}
                >
                  <T>Run on this computer</T>
                </Button>
              </AlertAction>
            </Alert>
          ) : null}
          {cloud.checkingBalance ? (
            <p role="status" className="text-xs text-muted-foreground">
              <T>Checking LibraOS credit…</T>
            </p>
          ) : balance !== null ? (
            <p className="text-xs">
              <T>
                Available LibraOS credit: <Var>{balance}</Var>
              </T>
            </p>
          ) : setup.balanceText && !amountsHidden ? (
            <p className="whitespace-pre-wrap break-words text-xs">{setup.balanceText}</p>
          ) : setup.problem === "setup" ? (
            <div className="space-y-2">
              {setup.keyRejected === true ? null : (
                <p role="alert" className="text-xs">
                  <T>
                    Cloud Workers aren’t set up. Check the cloud configuration and account key file.
                  </T>
                </p>
              )}
              <CloudWorkersSetup
                environmentId={cloud.environmentId}
                canConfigure={setup.canConfigure}
                setupNeedsUpgrade={setup.setupNeedsUpgrade}
                setupUrl={setup.setupUrl}
                keyRejected={setup.keyRejected}
                onConfigured={cloud.refresh}
              />
            </div>
          ) : setup.problem === "repository" ? (
            libraosApp ? (
              <GitHubAppNeeded repository={setup.project} alert />
            ) : (
              <p role="alert" className="text-xs">
                <T>
                  The repository owner must install the Cloud Workers GitHub App on this repository.
                </T>
              </p>
            )
          ) : setup.problem === "credit" ? (
            <p role="alert" className="text-xs">
              <T>There is not enough LibraOS credit.</T>
            </p>
          ) : amountsHidden ? null : (
            <p className="text-xs text-muted-foreground">
              <T>LibraOS balance unavailable.</T>
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-cap`}>
                <T>Dollar cap (USD)</T>
              </Label>
              <Input
                id={`${id}-cap`}
                value={cloud.dollars}
                inputMode="decimal"
                maxLength={7}
                disabled={disabled}
                required
                aria-describedby={cloud.budgetValid ? undefined : `${id}-budget-hint`}
                onChange={(event) => cloud.setDollars(event.target.value.trim())}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-minutes`}>
                <T>Time limit in minutes (optional)</T>
              </Label>
              <Input
                id={`${id}-minutes`}
                value={cloud.minutes}
                inputMode="numeric"
                maxLength={4}
                disabled={disabled}
                onChange={(event) => cloud.setMinutes(event.target.value.trim())}
              />
            </div>
          </div>
          {!cloud.budgetValid ? (
            <p id={`${id}-budget-hint`} className="text-xs text-muted-foreground">
              <T>Enter a positive dollar cap and, if needed, a positive time limit.</T>
            </p>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-model`}>
              <T>Model access</T>
            </Label>
            <Select
              value={cloud.choice}
              items={modelAccessItems}
              disabled={disabled}
              onValueChange={(value) => {
                if (
                  value === "libraos" ||
                  value === "byok" ||
                  value === "subscription" ||
                  value === "gateway"
                ) {
                  cloud.setModelAccess(value);
                }
              }}
            >
              <SelectTrigger id={`${id}-model`}>
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="libraos">LibraOS</SelectItem>
                <SelectItem value="byok">
                  <T>Your API key</T>
                </SelectItem>
                <SelectItem value="subscription" disabled={subscriptionChoice.disabled}>
                  {subscriptionChoice.disabled ? (
                    <T>Your subscription (needs LibraOS Engine v0.1.14 or later)</T>
                  ) : (
                    <T>Your subscription</T>
                  )}
                </SelectItem>
                {cloud.sessionGatewayId === null ? null : (
                  <SelectItem value="gateway">{modelAccessItems.gateway}</SelectItem>
                )}
              </SelectPopup>
            </Select>
          </div>
          {cloud.sessionRoute === "local" && modelAccess !== "subscription" ? (
            <p data-session-route="local" className="text-xs text-muted-foreground">
              <T>
                This session’s model bills your subscription, and that sign-in stays on this
                computer. A Cloud Worker uses the model access chosen here.
              </T>
            </p>
          ) : null}
          {cloud.choice === "gateway" ? (
            <GatewayAccess cloud={cloud} name={gatewayName} />
          ) : modelAccess === "subscription" ? (
            <SubscriptionPlan cloud={cloud} disabled={disabled} />
          ) : modelAccess === "byok" ? (
            <ByokKeyFiles cloud={cloud} disabled={disabled} />
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>Worker time and inference are both billed to LibraOS credits.</T>
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** Why a cloud worker can't use the session's gateway, said before anything is sent. */
function gatewayRefusal(
  gt: ReturnType<typeof useGT>,
  problem: GatewayCloudProblem,
  name: string,
): string {
  const reasons = {
    "not-https": gt`${{ name }} doesn’t use https, so a cloud worker can’t send its key to it. Choose other model access, or run the task on this computer.`,
    port: gt`${{ name }} isn’t on port 443, the only port a cloud worker can reach. Choose other model access, or run the task on this computer.`,
    credentials: gt`${{ name }}’s URL holds a user name, password or query, which a cloud worker can’t carry. Remove it in Providers, or choose other model access.`,
    private: gt`${{ name }} is on a private network, which a cloud worker can’t reach. Choose other model access, or run the task on this computer.`,
    "no-key": gt`${{ name }} has no key saved. Add its key in Providers, or choose other model access.`,
    missing: gt`This session’s gateway is no longer in Providers. Choose other model access.`,
  } satisfies Record<GatewayCloudProblem, string>;
  return reasons[problem];
}

/** The session's custom gateway as a cloud task's model access, or why a Cloud Worker can't use it. */
function GatewayAccess({
  cloud,
  name,
}: {
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly name: string;
}) {
  const gt = useGT();
  const problem = cloud.gatewayProblem;
  if (problem === null)
    return (
      <p data-gateway-access="ready" className="text-xs text-muted-foreground">
        {gt`The cloud worker uses ${{ name }} with its key from this computer, kept in memory only for this task. LibraOS bills worker time; your gateway bills inference.`}
      </p>
    );
  return (
    <p role="alert" data-gateway-access={problem} className="text-xs">
      {gatewayRefusal(gt, problem, name)}
    </p>
  );
}

const KEY_FILE_HOME = {
  windows: "C:\\Users\\<you>\\.config\\",
  darwin: "/Users/<you>/.config/",
  linux: "/home/<you>/.config/",
  unknown: "/",
} satisfies Record<ExecutionEnvironmentPlatformOs, string>;

function ByokKeyFiles({
  cloud,
  disabled,
}: {
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly disabled: boolean;
}) {
  const id = useId();
  const environment = useEnvironment(cloud.environmentId);
  const primaryId = usePrimaryEnvironmentId();
  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  const pickFiles =
    bridge?.pickFiles &&
    cloud.environmentId === primaryId &&
    bridge
      .getLocalEnvironmentBootstraps()
      .some(
        (bootstrap) =>
          bootstrap.id === PRIMARY_LOCAL_ENVIRONMENT_ID &&
          bootstrap.runningDistro === null &&
          bootstrap.httpBaseUrl !== null,
      )
      ? bridge.pickFiles
      : undefined;
  const home = KEY_FILE_HOME[environment?.serverConfig?.environment.platform.os ?? "unknown"];

  return (
    <>
      <div id={id} className="space-y-1 text-xs text-muted-foreground">
        <p>
          <T>
            Enter at least one absolute key file path on this environment’s machine. Do not paste
            the API key itself.
          </T>
        </p>
        <p>
          <T>Save the key on its own line in a text file, then choose that file.</T>
        </p>
      </div>
      <ByokKeyFile
        field="anthropic"
        label={<T>Anthropic key file path</T>}
        placeholder={home + "anthropic.key"}
        helpId={id}
        disabled={disabled}
        cloud={cloud}
        pickFiles={pickFiles}
      />
      <ByokKeyFile
        field="openai"
        label={<T>OpenAI key file path</T>}
        placeholder={home + "openai.key"}
        helpId={id}
        disabled={disabled}
        cloud={cloud}
        pickFiles={pickFiles}
      />
      <p className="text-xs text-muted-foreground">
        <T>
          Worker time is billed to LibraOS credits. Your provider bills inference separately; it
          isn’t covered by this dollar cap.
        </T>
      </p>
    </>
  );
}

function ByokKeyFile({
  field,
  label,
  placeholder,
  helpId,
  disabled,
  cloud,
  pickFiles,
}: {
  readonly field: "anthropic" | "openai";
  readonly label: ReactNode;
  readonly placeholder: string;
  readonly helpId: string;
  readonly disabled: boolean;
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly pickFiles: (() => Promise<string | null>) | undefined;
}) {
  const id = useId();
  const [picking, setPicking] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const { cloudKeyFileFix } = useAgentdCommands();
  const text = cloud.keyText(field);
  const isKey = looksLikeKey(text);
  const problem = cloud.keyProblems[field];
  const path = text.trim();
  const errorId = id + "-error";

  const fixPermissions = async () => {
    setFixing(true);
    setFixError(null);
    const result = await cloudKeyFileFix({
      environmentId: cloud.environmentId,
      input: { path },
    });
    setFixing(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setFixError(failure instanceof Error ? failure.message : null);
    }
    cloud.refreshKeyFiles();
  };

  return (
    <div className="space-y-1.5">
      <Label id={id + "-label"} htmlFor={id}>
        {label}
      </Label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            nativeInput
            id={id}
            value={text}
            placeholder={placeholder}
            disabled={disabled || picking}
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            aria-describedby={isKey || problem !== null ? helpId + " " + errorId : helpId}
            aria-invalid={
              keyPath(text) === null ||
              (problem !== null && problem !== "checking" && problem !== "unchecked")
            }
            onChange={(event) => cloud.setKeyText(field, event.target.value)}
          />
        </div>
        {pickFiles ? (
          <Button
            variant="outline"
            disabled={disabled || picking}
            aria-labelledby={id + "-browse " + id + "-label"}
            onClick={async () => {
              setPicking(true);
              const selected = await pickFiles().catch(() => null);
              setPicking(false);
              if (selected !== null) cloud.setKeyText(field, selected);
            }}
          >
            <span id={id + "-browse"}>
              <T>Browse…</T>
            </span>
          </Button>
        ) : null}
      </div>
      {isKey ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          <T>This looks like the key itself. Save it in a file and choose that file.</T>
        </p>
      ) : problem === "anthropic-key" ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          <T>This is an Anthropic key; choose it under Anthropic key file.</T>
        </p>
      ) : problem === "openai-key" ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          <T>This is an OpenAI key; choose it under OpenAI key file.</T>
        </p>
      ) : problem === "open-to-others" ? (
        <div id={errorId} role="alert" className="space-y-1.5 text-xs text-destructive">
          <p>
            <T>
              <Var>{path}</Var> can be read by other users. Run{" "}
              <Var>{chmodPrivateCommand(path)}</Var>, then try again.
            </T>
          </p>
          <div className="flex items-center gap-2">
            {cloud.canFixKeyFile ? (
              <Button
                variant="outline"
                size="xs"
                disabled={disabled || fixing}
                onClick={fixPermissions}
              >
                <T>Fix permissions</T>
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="xs"
              disabled={disabled || fixing}
              onClick={cloud.refreshKeyFiles}
            >
              <T>Check again</T>
            </Button>
          </div>
          {fixError ? <p>{fixError}</p> : null}
        </div>
      ) : problem === "unreadable" ? (
        <div id={errorId} role="alert" className="space-y-1.5 text-xs text-destructive">
          <p>
            <T>
              Couldn’t read <Var>{path}</Var> on this environment’s machine. Check the path and that
              your account can read the file.
            </T>
          </p>
          <Button variant="outline" size="xs" disabled={disabled} onClick={cloud.refreshKeyFiles}>
            <T>Check again</T>
          </Button>
        </div>
      ) : problem === "check-failed" ? (
        <div id={errorId} role="alert" className="flex items-center gap-2 text-xs text-destructive">
          <p>
            <T>Couldn’t check this key file.</T>
          </p>
          <Button variant="outline" size="xs" disabled={disabled} onClick={cloud.refreshKeyFiles}>
            <T>Retry</T>
          </Button>
        </div>
      ) : problem === "unchecked" ? (
        <p id={errorId} role="status" className="text-xs text-muted-foreground">
          <T>
            This connection can’t read files on this environment’s machine, so LibraOS Engine checks
            the key file when you start.
          </T>
        </p>
      ) : problem === "checking" ? (
        <p id={errorId} role="status" className="text-xs text-muted-foreground">
          <T>Checking this key file…</T>
        </p>
      ) : null}
    </div>
  );
}

const PLAN_COMMANDS = { claude: "claude setup-token", codex: "codex login" } as const;

/** The plan under "Your subscription", its credential as agentd reports it, and how to set it up. */
function SubscriptionPlan({
  cloud,
  disabled,
}: {
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const id = useId();
  const { plan, subscription, planProblem } = cloud;
  const codexSupported = subscription?.codex.supported === true;
  const planItems = {
    claude: gt`Claude (Claude Code)`,
    codex: codexSupported ? gt`ChatGPT (Codex)` : gt`ChatGPT (Codex): needs a newer LibraOS Engine`,
  };
  const state = subscription?.[plan] ?? null;
  const expires =
    state?.expiresAbout == null
      ? null
      : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(`${state.expiresAbout}T00:00:00Z`),
        );
  const field = plan === "codex" ? "codex" : "claude";
  const text = cloud.keyText(field);
  const file = keyPath(text);
  // A plan agentd has set up needs no file: the optional one stays folded until asked for.
  const [differentFile, setDifferentFile] = useState<Record<KeyField, boolean>>({
    anthropic: false,
    openai: false,
    claude: false,
    codex: false,
  });
  const folded =
    state?.configured === true && planProblem === null && text === "" && !differentFile[field];
  // A server from before plan setup takes no paste and finds no sign-in.
  const settable = cloud.canSetUpPlan && subscription?.planSetup === true;
  const signIn =
    plan === "codex" && planProblem === "not-set-up" && settable
      ? (subscription?.codexSignIn ?? null)
      : null;
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-plan`}>
          <T>Plan</T>
        </Label>
        <Select
          value={plan}
          items={planItems}
          disabled={disabled}
          onValueChange={(value) => {
            if (value === "claude" || (value === "codex" && codexSupported)) cloud.setPlan(value);
          }}
        >
          <SelectTrigger id={`${id}-plan`}>
            <SelectValue />
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="claude">{planItems.claude}</SelectItem>
            <SelectItem value="codex" disabled={!codexSupported}>
              {planItems.codex}
            </SelectItem>
          </SelectPopup>
        </Select>
      </div>
      <div role={planProblem === null ? undefined : "alert"} className="space-y-1.5 text-xs">
        {planProblem === "agentd" ? (
          <p>
            {plan === "codex" ? (
              <T>
                Needs a newer LibraOS Engine. Run libraos-engine upgrade to use your ChatGPT plan.
              </T>
            ) : (
              <T>
                Needs a newer LibraOS Engine. Run libraos-engine upgrade to use your Claude plan.
              </T>
            )}
          </p>
        ) : planProblem === "windows" ? (
          <p>
            <T>
              Setting up a subscription from this app isn’t available on Windows yet: LibraOS Engine
              can’t keep the sign-in file private there.
            </T>
          </p>
        ) : signIn !== null ? (
          <>
            <p>
              <T>Your ChatGPT plan isn’t set up for Cloud Workers.</T>
            </p>
            <CodexSignInUse
              environmentId={cloud.environmentId}
              file={signIn}
              disabled={disabled}
              onUsed={cloud.refresh}
            />
          </>
        ) : planProblem === "not-set-up" || planProblem === "invalid" ? (
          <>
            <p>
              {plan === "codex" ? (
                planProblem === "invalid" ? (
                  <T>LibraOS Engine can’t use your ChatGPT sign-in. Sign in again in a terminal:</T>
                ) : (
                  <T>Your ChatGPT plan isn’t set up for Cloud Workers. Sign in in a terminal:</T>
                )
              ) : planProblem === "invalid" ? (
                <T>
                  Your Claude token is missing, expired or not valid. Make a new one in a terminal:
                </T>
              ) : (
                <T>Your Claude plan isn’t set up for Cloud Workers. Make a token in a terminal:</T>
              )}
            </p>
            <CommandBlock command={PLAN_COMMANDS[plan]} />
            {plan === "claude" && settable ? (
              <ClaudeTokenPaste
                environmentId={cloud.environmentId}
                disabled={disabled}
                onSaved={cloud.refresh}
              />
            ) : (
              <p className="text-muted-foreground">
                {plan === "codex" ? (
                  <T>
                    Then enter the absolute path of Codex’s auth.json on that machine below (in the
                    .codex folder of its home folder, or in CODEX_HOME), or set it once with
                    libraos-engine config set cloud.codex_auth_file PATH. Run libraos-engine config
                    set in a terminal, then reopen this dialog.
                  </T>
                ) : (
                  <T>
                    Save the token alone in a private file (chmod 600), then enter its path below,
                    or set it once with libraos-engine config set cloud.claude_token_file PATH. Come
                    back to this dialog when it’s saved.
                  </T>
                )}
              </p>
            )}
          </>
        ) : state?.configured && file === "" ? (
          <p className="text-muted-foreground">
            {plan === "codex" ? (
              <T>Using the ChatGPT sign-in LibraOS Engine has set up.</T>
            ) : expires === null ? (
              <T>Using the Claude token LibraOS Engine has set up.</T>
            ) : (
              <T>
                Using the Claude token LibraOS Engine has set up. It runs out about{" "}
                <Var>{expires}</Var>.
              </T>
            )}
          </p>
        ) : null}
      </div>
      {planProblem === "agentd" ? null : folded ? (
        <Button
          variant="link"
          size="xs"
          disabled={disabled}
          onClick={() => setDifferentFile((current) => ({ ...current, [field]: true }))}
        >
          {plan === "codex" ? <T>Use a different auth.json</T> : <T>Use a different token file</T>}
        </Button>
      ) : (
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-plan-file`}>
            {plan === "codex" ? (
              <T>ChatGPT auth.json path (optional)</T>
            ) : (
              <T>Claude token file path (optional)</T>
            )}
          </Label>
          <Input
            key={field}
            id={`${id}-plan-file`}
            value={text}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            aria-invalid={file === null}
            onChange={(event) => cloud.setKeyText(field, event.target.value)}
          />
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {plan === "codex" ? (
          <T>Billed to your ChatGPT plan. Worker time is billed to LibraOS credits.</T>
        ) : (
          <T>Billed to your Claude plan. Worker time is billed to LibraOS credits.</T>
        )}
      </p>
    </div>
  );
}
