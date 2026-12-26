import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AgentdCommandError,
  type AgentdCloudGitHubRefusal,
  type AgentdStartTaskResult,
  type AgentdTaskDefaults,
  type EnvironmentId,
  checkProgramName,
  libraosOwnerCredits,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { useRef, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { updateClientSettings, useClientSettings, usePrimarySettings } from "~/hooks/useSettings";
import {
  agentdEnvironment,
  useAgentdCheckProgram,
  useAgentdCloudEstimate,
  useAgentdGitIdentity,
  useAgentdStatus,
  useAgentdTaskDefaults,
  useAgentdTasks,
} from "~/lib/agentdState";
import { useNowMinute } from "~/hooks/useNowMinute";
import { formatUpcomingTimestamp } from "~/timestampFormat";
import { useLibraosGatewayConnected } from "~/lib/libraosGatewayState";
import { useProject, useQuietThreadShell } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useDebouncedValue } from "~/state/queries";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useAtomCommand } from "~/state/use-atom-command";
import { vcsEnvironment } from "~/state/vcs";
import { Button } from "../ui/button";
import { useAmountsHidden } from "./amounts";
import { InstallGitHubAppButton, isLibraosJobApi } from "./GitHubAppInstall";
import { CloudCostLines, TaskCapLine } from "./CloudTaskCost";
import { BuyLibraosCreditsButton } from "./LibraosCredits";
import { followCloudKeyFiles } from "./PendingCloudKeyFiles";
import { CloudAllowancePrompt, TaskPlacement } from "./TaskRouting";
import type { useStartTaskCloud } from "./StartTaskCloud";
import {
  autoBudget,
  budgetDollarCap,
  budgetMinutes,
  localBudget,
  workerDollarBudgets,
  prepareTaskFields,
  repairTaskAccept,
  trimTaskAccept,
  storedAcceptLength,
  TASK_ACCEPT_STORED_LIMIT,
  TASK_WORKERS,
  taskBranchProblem,
  taskMissingInputs,
  taskStartProblem,
  type TaskFields,
  type UnavailableCheck,
  unavailableCheckOf,
} from "./startTask.logic";
import { workerReadiness } from "./agentdVisibility.logic";
import { useSettingsWorker, useWorkerDefaults } from "./workerSettings";
import {
  allowancePromptKey,
  allowanceWindow,
  autoTaskBudget,
  isMoneyReason,
  localChanges,
  paidFromCredits,
  placementLine,
  predictPlacement,
  pushChoice,
  shouldShowAllowancePrompt,
  type Placement,
} from "./cloudRouting.logic";
import { useCloudWorkspaceMachine } from "./cloudWorkers";
import { useAgentdState, useWorkerReadinessText, WorkerReadinessNotice } from "./WorkerReadiness";
import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
import { modalReturnThreadRef } from "./AgentdPage.logic";
import { libraosTeamOwner } from "./libraosAccount.logic";
import { memberLimitKind } from "./threadTaskCard.logic";
import { sshTargetValue, sshTaskBudget } from "./sshHosts";
import { keyedStartRefusal, taskStartRequest } from "./taskStartRequests";

const isCommandError = Schema.is(AgentdCommandError);

function startRefusal(result: Parameters<typeof squashAtomCommandFailure>[0]) {
  const failure = squashAtomCommandFailure(result);
  return isCommandError(failure) ? keyedStartRefusal(failure.message) : null;
}

/** The session's project directory, where a task from it runs; a draft thread uses its project's. */
export function useTaskDirectory(threadRef: ScopedThreadRef | null) {
  const thread = useQuietThreadShell(threadRef);
  const draft = useComposerDraftStore((store) =>
    thread || threadRef === null ? null : store.getDraftThreadByRef(threadRef),
  );
  const source = thread ?? draft;
  const project = useProject(
    source ? scopeProjectRef(source.environmentId, source.projectId) : null,
  );
  return { thread, cwd: source?.worktreePath ?? project?.workspaceRoot ?? null };
}

/** The project directory of the thread or unsent chat the Engine page opened over, if in `environmentId`. */
export function useModalReturnDirectory(environmentId: EnvironmentId): string | null {
  const previous = getAppModalReturnThreadTarget();
  const draft = useComposerDraftStore((store) =>
    previous?.kind === "draft" ? store.getDraftSession(previous.draftId) : null,
  );
  return useTaskDirectory(modalReturnThreadRef(previous, draft, environmentId)).cwd;
}

export function useTaskDefaults(
  cwd: string | null,
  environmentId: EnvironmentId,
  size: TaskFields["size"],
): AgentdTaskDefaults | null {
  return useAgentdTaskDefaults(cwd, environmentId, size).data ?? null;
}

/** How a Start overrides the plan's own place: push first (automatic), or this machine. */
export interface TaskStartRoute {
  readonly push?: true;
  readonly local?: true;
  /** The person chose to run it without the check its local worker can't run. */
  readonly noCheck?: true;
}

// Check programs Engine refused for a local worker, by environment and directory: the next draft
// with the same check is flagged before Start, until a Start with it succeeds.
const unavailableChecks = Atom.make<Readonly<Record<string, UnavailableCheck>>>({}).pipe(
  Atom.keepAlive,
  Atom.withLabel("agentd:unavailable-checks"),
);
const unavailableKey = (environmentId: EnvironmentId, cwd: string, command: string) =>
  JSON.stringify([environmentId, cwd, command]);
function rememberUnavailableCheck(key: string, check: UnavailableCheck | null) {
  const current = appAtomRegistry.get(unavailableChecks);
  if (check === null && !(key in current)) return;
  const { [key]: _dropped, ...rest } = current;
  appAtomRegistry.set(unavailableChecks, check === null ? rest : { ...rest, [key]: check });
}

export type TaskStartOutcome =
  /** allowance: Engine kept it here for money the preview didn't foresee; its prompt shows now. */
  | {
      readonly kind: "started";
      readonly task: AgentdStartTaskResult;
      readonly allowance?: boolean;
    }
  | { readonly kind: "offered"; readonly task: AgentdStartTaskResult }
  | {
      readonly kind: "failed";
      readonly error: unknown;
      readonly outcomeUnknown: boolean;
      readonly replaceSubmission: string | null;
      /** A key file of the user's that agentd refused because others can read it. */
      readonly privateFile?: string;
    }
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "github-refused"; readonly reason: AgentdCloudGitHubRefusal }
  /** Claude Code never ran in folder: nothing started until the person trusts it, on this route. */
  | { readonly kind: "untrusted"; readonly folder: string; readonly route: TaskStartRoute };

/**
 * Everything a Start decides for the person: the fields filled from agentd's estimate and the
 * project, a one-line summary, the one problem that stops it, and the Start itself. The task card
 * in the chat and the Start task dialog share it, so both go through the same guarded path.
 */
export function useTaskPlan({
  threadRef,
  cwd,
  fields,
  checkEdited,
  defaults,
  cloud,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly cwd: string | null;
  readonly fields: TaskFields;
  /** The person changed the check, so a suggestion no longer fills an empty one. */
  readonly checkEdited: boolean;
  readonly defaults: AgentdTaskDefaults | null;
  readonly cloud: ReturnType<typeof useStartTaskCloud>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { environmentId } = threadRef;
  const canStart = useAtomValue(agentdEnvironment.startTask.permissionAtom(environmentId));
  const status = useAgentdStatus(environmentId);
  const gatewayConnected = useLibraosGatewayConnected(environmentId);
  const git = useEnvironmentQuery(
    cwd === null ? null : vcsEnvironment.status({ environmentId, input: { cwd } }),
  );
  // A task in a workspace runs on its own checkout there, with the workspace's git identity.
  const inWorkspace = cloud.workspace?.name ?? null;
  const onSshHost = cloud.sshHost;
  // Cloud workers commit as their own account, so only a local Start reads this host's identity.
  const gitIdentity = useAgentdGitIdentity(
    cloud.enabled || cloud.waiting || inWorkspace !== null ? null : cwd,
    environmentId,
  );
  const gitIdentityMissing =
    gitIdentity.data !== null && (gitIdentity.data.name === "" || gitIdentity.data.email === "");
  const refreshBranch = useAtomCommand(vcsEnvironment.refreshLocalStatusForPicker, {
    reportFailure: false,
  });
  const startTask = useAtomCommand(agentdEnvironment.startTask, { reportFailure: false });
  const linkThreadTask = useAtomCommand(agentdEnvironment.linkThreadTask, { reportFailure: false });
  const taskThread = useQuietThreadShell(threadRef);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const workerDefaults = useWorkerDefaults();
  const resolve = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const promptShown = useClientSettings((settings) => settings.agentdAllowancePromptWindow);
  // The task list's subscription runs the server's cloud sync: read only for the plan's limit.
  const countsCloudTasks = cloud.auto && cloud.routing.route?.maxRunning != null;
  const tasks = useAgentdTasks(countsCloudTasks ? environmentId : null).data;
  const now = useNowMinute();

  const estimate = defaults?.estimate ?? null;
  // This machine's model prices say nothing of a workspace's Engine, which holds its own budget.
  // In a workspace the worker follows the agent Settings starts sessions with, not Engine's default.
  const settingsWorker = useSettingsWorker(environmentId, taskThread?.projectId ?? null);
  const workerFromSettings =
    inWorkspace !== null && fields.worker === null && settingsWorker !== null;
  const worker =
    fields.worker ??
    (workerFromSettings ? settingsWorker : null) ??
    status.data?.defaultWorker ??
    null;
  const localPrices = workerDollarBudgets(worker, status.data?.dollarBudgets ?? null);
  const dollarBudgets = inWorkspace === null ? localPrices : null;
  const maxWorkers = status.data?.maxWorkers ?? null;
  const local = autoBudget({
    estimate,
    defaultMinutes: null,
    balanceUsd: null,
    fallback: workerDefaults.budget,
  });
  // The suggested check comes from this checkout and says nothing about another repository.
  const suggestedCheck = cloud.enabled && cloud.picked !== null ? "" : (defaults?.check ?? "");
  // A workspace's default is minutes only, which its Engine holds with or without prices.
  const defaultBudget = localBudget(local, inWorkspace === null ? localPrices : false);
  const filled: TaskFields = {
    ...fields,
    budget: fields.budget.trim() || defaultBudget,
    check: checkEdited || fields.check.trim() !== "" ? fields.check : suggestedCheck,
  };
  // What an edit starts from: the budget stays as typed, so the default stays a default.
  const editable: TaskFields = { ...filled, budget: fields.budget };
  const validation = prepareTaskFields(filled, { dollarBudgets });
  const branch = git.data && inWorkspace === null ? taskBranchProblem(git.data) : null;
  // Where Engine would place an automatic task, shown before Start; Engine decides at Start.
  const route = cloud.routing.route;
  const account = cloud.routing.account;
  const changes = localChanges(git.data ?? null);
  const cloudTool = worker === "claude" || worker === "codex" ? worker : null;
  const placementInput =
    cloud.auto && route !== null
      ? {
          route,
          cloudSignedIn: account === null ? null : account.supported && account.problem !== "setup",
          origin: cloud.checkoutUnknown ? undefined : cloud.origin,
          githubReady: cloud.githubReady,
          changes,
          cloudWorker: cloudTool !== null,
          runningCloudTasks: (tasks ?? []).filter(
            (row) => row.runsOn === "cloud" && row.state === "claimed",
          ).length,
        }
      : null;
  const placement =
    placementInput === null ? null : predictPlacement({ ...placementInput, push: false });
  const window = allowanceWindow(account?.plan);
  const nowMs = Date.parse(now);
  const until =
    window?.resetsAt == null
      ? null
      : formatUpcomingTimestamp(window.resetsAt, timestampFormat, nowMs, undefined, resolve) ||
        null;
  const placementText = placement === null ? null : placementLine(placement, { until }, resolve);
  // An automatic Start sends the budget the person typed, never the local default's dollars.
  const autoSentBudget = autoTaskBudget(fields.budget, defaultBudget);
  // An automatic task Engine would send to the cloud runs on its worker's tool.
  const autoCloud =
    placement?.placement === "cloud" && cloudTool !== null ? { tool: cloudTool } : null;
  const pushOffer = placement?.reason === "local_changes" ? pushChoice(changes) : null;
  // Where Push and run in cloud would go once the commits are on GitHub.
  const pushPlacement =
    placementInput !== null && pushOffer === "push"
      ? predictPlacement({ ...placementInput, push: true })
      : null;
  const pushTool = pushPlacement?.placement === "cloud" ? cloudTool : null;
  // Read as the cloud Start opens, again only for another tool; Start never waits on it.
  const cloudEstimate = useAgentdCloudEstimate(
    cloud.enabled ? cloud.tool : (autoCloud?.tool ?? pushTool),
    environmentId,
  );
  // Credits pay the cap asked for. Engine lowers a plan's to what its allowance has left, and with
  // none asked uses the account's own, neither of which Next can read.
  const autoCloudCost = (funding: Placement["funding"]) => ({
    cap: funding === "credits" ? budgetDollarCap(autoSentBudget) : null,
    estimate: cloudEstimate.data ?? null,
  });
  const pushCost =
    pushTool !== null && pushPlacement !== null ? autoCloudCost(pushPlacement.funding) : null;
  // Engine places a task only while the account runs tasks on Cloud Workers first: This machine
  // starts it here unrouted, whatever account Engine's own key would read.
  const routed = cloud.auto && route?.setting === "auto";
  // Explicit cloud never falls back: an account its allowance or credits can't cover says so.
  const moneyReason = cloud.auto
    ? (placement?.reason ?? null)
    : cloud.enabled && route !== null && !route.eligible && isMoneyReason(route.reason)
      ? route.reason
      : null;
  const promptKey = allowancePromptKey(window, new Date(nowMs));
  // Engine's own refusal at Start (another task took the allowance after the preview).
  const [lateMoney, setLateMoney] = useState<string | null>(null);
  // A team member can't upgrade or buy: the team's admin does, so the prompt isn't theirs.
  const accountMember = route?.member === true;
  const predictedPrompt =
    moneyReason !== null &&
    !accountMember &&
    shouldShowAllowancePrompt(moneyReason, promptKey, promptShown)
      ? { reason: moneyReason, key: promptKey, until }
      : null;
  const allowancePrompt =
    predictedPrompt ??
    (lateMoney === null ? null : { reason: lateMoney, key: promptKey, until: null });
  // What stops a team member's cloud task is the owner's to fix (their limit, or the team's pool):
  // they are told whom to ask, never to buy or upgrade.
  const memberKind =
    route?.member === true
      ? memberLimitKind(
          cloud.auto
            ? (placement?.reason ?? null)
            : cloud.enabled && !route.eligible
              ? route.reason
              : null,
        )
      : null;
  const teamOwner = libraosTeamOwner(route?.admin);
  const memberNote =
    memberKind === "member_limit"
      ? teamOwner === null
        ? gt`Your limit on your team’s plan is reached. Ask your team’s owner to raise it.`
        : gt`Your limit on your team’s plan is reached. Ask your team’s owner, ${{ owner: teamOwner }}, to raise it.`
      : memberKind === "team_pool" && cloud.enabled
        ? teamOwner === null
          ? gt`Your team’s Cloud Workers allowance is used up. Ask your team’s owner if the team needs more.`
          : gt`Your team’s Cloud Workers allowance is used up. Ask your team’s owner, ${{ owner: teamOwner }}, if the team needs more.`
        : null;
  // Checked before anything starts: the engine, the worker's sign-in and the repository.
  const engine = useAgentdState(environmentId).state;
  const onCloud = useCloudWorkspaceMachine(environmentId) !== null;
  const readiness = workerReadiness({
    engine,
    onCloud,
    status: status.data,
    worker,
    // The workspace's Engine says when its worker can't run there. An automatic task Engine would
    // send to Cloud Workers is held to the same checks as one sent there by choice. On an SSH host
    // Engine sends a model key of its own, so this machine's sign-in doesn't apply either.
    placement:
      cloud.enabled || cloud.waiting || autoCloud !== null
        ? "cloud"
        : inWorkspace !== null
          ? "workspace"
          : onSshHost !== null
            ? "ssh"
            : "local",
    isRepo: cwd === null ? undefined : (git.data?.isRepo ?? null),
  });
  const readinessText = useWorkerReadinessText(readiness, onCloud);
  // With no worker named, the form's own "Choose a worker" says it; the person can pick one here.
  const readinessBlocks =
    readiness.kind === "setup-failed" ||
    (readiness.kind === "setup-required" &&
      !(readiness.missing === "sign-in" && readiness.worker === null));
  const readinessProblem = readinessBlocks ? readinessText.reason : null;

  const amountsHidden = useAmountsHidden();
  const money = (amount: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(amount);
  const branchReason = (problem: ReturnType<typeof taskBranchProblem>) => {
    switch (problem) {
      case "not-repo":
        return gt`The working directory is not a Git repository.`;
      case "detached":
        return gt`Check out a named branch in this working directory first.`;
      case "protected":
      case null:
        return null;
    }
  };
  const noPricesReason = gt`LibraOS Engine on this machine has no model prices, so it cannot hold a dollar limit. Use minutes, such as 60m.`;
  const problemKind = taskStartProblem({
    cloud: cloud.enabled,
    balanceUsd: cloud.setup?.balanceUsd ?? null,
    creditProblem: cloud.setup?.problem === "credit",
    modelAccess: cloud.modelAccess,
    planProblem: cloud.planProblem,
    gatewayProblem: cloud.gatewayProblem,
    signedIn: cloud.signedIn,
    gatewayConnected,
    worker,
    hasDirectory: cwd !== null,
    branch,
    gitIdentityMissing,
  });
  const missingLabels = {
    goal: gt({ context: "an input a task still needs before it can start" })`goal`,
    check: gt({ context: "an input a task still needs before it can start" })`check command`,
    worker: gt({ context: "an input a task still needs before it can start" })`worker`,
    budget: gt({ context: "an input a task still needs before it can start" })`valid budget`,
    directory: gt({
      context: "an input a task still needs before it can start",
    })`working directory`,
    repository: gt({ context: "an input a task still needs before it can start" })`Git repository`,
    "git-identity": gt({
      context: "an input a task still needs before it can start",
    })`Git name and email`,
  } as const;
  const missingKeys = taskMissingInputs({
    cloud: cloud.enabled || cloud.waiting,
    goal: validation.goal,
    check: validation.check,
    budgetValid: cloud.enabled ? cloud.budgetValid : validation.budget === null,
    worker,
    hasDirectory: cwd !== null,
    problem: problemKind,
  });
  // What stops Start before any input: named beside it too, not only in the notice above.
  const readinessNeed = !readinessBlocks
    ? null
    : readiness.kind === "setup-failed"
      ? readiness.check === undefined
        ? gt({
            context: "an input a task still needs before it can start",
          })`an answer from LibraOS Engine`
        : readiness.check.detail
          ? gt({
              context: "an input a task still needs before it can start",
            })`a fix for LibraOS Engine’s “${{ detail: readiness.check.detail }}”`
          : gt({
              context: "an input a task still needs before it can start",
            })`a passing LibraOS Engine check`
      : readiness.kind !== "setup-required"
        ? null
        : readiness.missing === "repository" || readiness.missing === "git-identity"
          ? missingKeys.includes(readiness.missing)
            ? null
            : missingLabels[readiness.missing]
          : readiness.missing === "sign-in" && readiness.worker
            ? gt({
                context: "an input a task still needs before it can start",
              })`${{ worker: TASK_WORKERS[readiness.worker] }} sign-in`
            : gt({
                context: "an input a task still needs before it can start",
              })`LibraOS Engine setup`;
  const missingItems = [
    ...(readinessNeed === null ? [] : [readinessNeed]),
    ...missingKeys.map((key) => missingLabels[key]),
  ];
  const missing =
    missingItems.length === 0
      ? null
      : gt`Still needed: ${{
          items: new Intl.ListFormat(locale, { type: "unit", style: "short" }).format(missingItems),
        }}`;
  const repositoryReason = gt`The repository owner must install the Cloud Workers GitHub App on this repository.`;
  const problem = (() => {
    // Cloud was asked for: local checks such as the branch gate say nothing about it.
    // A routed dialog (or one with workspaces) has Run on, not the older checkbox.
    if (
      cloud.waiting &&
      cloud.unreachable &&
      (cloud.mode === "routing" || cloud.workspaces.length > 0)
    )
      return cloud.checkoutUnknown
        ? gt`Couldn’t read this checkout’s origin for Cloud Workers. Retry, or choose Edit and set Run on to This machine to run this task here.`
        : gt`Couldn’t reach LibraOS Engine to check Cloud Workers. Retry, or choose Edit and set Run on to This machine to run this task here.`;
    if (cloud.waiting && cloud.unreachable)
      return cloud.checkoutUnknown
        ? gt`Couldn’t read this checkout’s origin for Cloud Workers. Retry, or choose Edit and turn off Run in the cloud to run this task here.`
        : gt`Couldn’t reach LibraOS Engine to check Cloud Workers. Retry, or choose Edit and turn off Run in the cloud to run this task here.`;
    if (readinessProblem !== null) return readinessProblem;
    // On an SSH host the only model access is a key Engine sends; without one Engine refuses it.
    const sshModel =
      onSshHost === null || worker === null ? undefined : cloud.sshModelMissing[worker];
    if (sshModel !== undefined)
      return gt`A task on SSH host ${{ name: onSshHost?.name ?? "" }} needs a model key LibraOS Engine can send: ${{ fix: sshModel }}`;
    switch (problemKind) {
      case "no-directory":
        return gt`This session has no project working directory.`;
      case "balance":
        return gt`There is not enough LibraOS credit for Cloud Workers.`;
      case "sign-in":
        return gt`Sign in to LibraOS or connect the LibraOS Gateway to use LibraOS models.`;
      case "subscription":
        return cloud.plan === "codex"
          ? gt`Set up your ChatGPT plan, or choose another model access.`
          : gt`Set up your Claude plan, or choose another model access.`;
      case "gateway": {
        const name = cloud.gatewayName ?? gt`this session’s gateway`;
        return gt`A cloud worker can’t use ${{ name }}. Choose other model access, or run the task on this computer.`;
      }
      case "worker":
        return gt`Choose a worker. The default is set in LibraOS Engine.`;
      case "not-repo":
      case "detached":
        return branchReason(problemKind);
      case "git-identity":
        return gt`Git has no name or email on this computer, so a worker can’t commit its work.`;
      case null:
        break;
    }
    if (!cloud.enabled && validation.budget === "no-prices") return noPricesReason;
    if (cloud.enabled && memberNote !== null) return memberNote;
    if (cloud.enabled && moneyReason !== null)
      return moneyReason === "no_credit"
        ? gt`There aren’t enough LibraOS credits for Cloud Workers. Buy credits, or run this task on this machine.`
        : gt`Your plan’s Cloud Workers allowance is used up. Upgrade, buy credits, or run this task on this machine.`;
    if (cloud.enabled && cloud.setup?.problem === "setup")
      return cloud.setup.keyRejected === true
        ? gt`LibraOS rejected this machine’s Cloud Workers key. Replace it to run tasks in the cloud.`
        : gt`Cloud Workers aren’t set up. Check the cloud configuration and account key file.`;
    if (cloud.enabled && cloud.setup?.problem === "repository") return repositoryReason;
    if (cloud.enabled && cloud.repositoryProblem === "invalid")
      return gt`Enter the repository as OWNER/REPO.`;
    if (cloud.enabled && cloud.repositoryProblem === "entering")
      return gt`Press Enter to use the repository you typed.`;
    if (cloud.enabled && cloud.repositoryProblem === "server-outdated")
      return gt`Update this environment’s LibraOS Next server to choose another repository.`;
    if (
      cloud.enabled &&
      cloud.repositoryProblem === "missing" &&
      !cloud.reposLoading &&
      cloud.listReason === null
    )
      return gt`Choose the GitHub repository this cloud task runs on.`;
    if (!cloud.enabled && cwd !== null && git.error) return git.error;
    return null;
  })();
  const checkingTask = cloud.enabled
    ? cloud.checkingBalance
    : cloud.waiting ||
      readiness.kind === "unknown" ||
      (cwd !== null && inWorkspace === null && (git.data === null || gitIdentity.isPending));
  const checking = cloud.checkingPlacement || checkingTask;

  // A local dollar limit is promised only when agentd can hold it. An automatic task bound for the
  // cloud, now or once pushed, promises the budget Start sends, without the local default's dollars.
  const toCloud = autoCloud !== null || pushCost !== null;
  // On an SSH host Start sends the minutes only, so the summary promises no dollar cap.
  const sentBudget = toCloud
    ? autoSentBudget
    : onSshHost !== null
      ? (sshTaskBudget(validation.input.budget) ?? "")
      : validation.input.budget;
  const sentDollars = toCloud || validation.budget === null ? budgetDollarCap(sentBudget) : null;
  const sentMinutes =
    cloud.enabled || cloud.waiting ? Number(cloud.minutes) || null : budgetMinutes(sentBudget);
  // Still asked for the cloud while its probe is unanswered: the cap is the cloud's, not the local one.
  const capText =
    cloud.enabled || cloud.waiting
      ? money(Number(cloud.dollars) || 0)
      : sentDollars === null
        ? null
        : money(sentDollars);
  const budgetPart =
    capText !== null && !amountsHidden
      ? gt`budget up to ${{ cap: capText }}`
      : sentMinutes !== null
        ? gt`time limit ${{ minutes: sentMinutes }} min`
        : null;
  // A workspace's worker uses the workspace's model access, not this machine's gateway.
  const models = cloud.enabled
    ? cloud.modelAccess === "libraos"
      ? gt`LibraOS models`
      : cloud.modelAccess === "subscription"
        ? cloud.plan === "codex"
          ? gt`your ChatGPT plan`
          : gt`your Claude plan`
        : cloud.choice === "gateway"
          ? gt`your gateway ${{ name: cloud.gatewayName ?? "" }}`
          : gt`your API key`
    : gatewayConnected && inWorkspace === null
      ? gt`LibraOS models`
      : null;
  const summary = [
    inWorkspace === null ? null : gt`Workspace ${{ name: inWorkspace }}`,
    onSshHost === null ? null : gt`SSH host ${{ name: onSshHost.name }}`,
    cloud.enabled || cloud.waiting
      ? gt`Cloud Workers`
      : worker === null
        ? null
        : TASK_WORKERS[worker],
    budgetPart,
    models,
    validation.input.check ? gt`check: ${{ check: validation.input.check }}` : gt`no check`,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  // A cloud Start says what it stops at and what recent cloud jobs cost; the local estimate isn't
  // theirs.
  const cloudCost =
    cloud.enabled || cloud.waiting
      ? {
          cap: cloud.budgetValid ? Number(cloud.dollars) : null,
          estimate: cloud.enabled ? (cloudEstimate.data ?? null) : null,
        }
      : autoCloud !== null
        ? autoCloudCost(placement?.funding ?? null)
        : null;
  // Push and run in cloud's cost lines sit beside its button; the local estimate isn't theirs, nor
  // a workspace's, whose summary names its budget.
  const estimateLine =
    cloudCost !== null || pushCost !== null || inWorkspace !== null || amountsHidden
      ? null
      : capText === null
        ? onSshHost !== null
          ? gt`No dollar limit: a task on an SSH host counts minutes only.`
          : dollarBudgets === false
            ? gt`No dollar limit: LibraOS Engine on this machine has no model prices.`
            : gt`No dollar limit: the budget names only minutes.`
        : estimate === null
          ? gt`Budget up to ${{ cap: capText }} (LibraOS Engine has no estimate for similar tasks yet).`
          : gt`Budget up to ${{ cap: capText }} (similar tasks cost ${{ low: money(estimate.low) }}–${{ high: money(estimate.high) }}).`;

  const defaultBranch = branch === "protected" ? (git.data?.refName ?? null) : null;
  const whereLine =
    cloud.enabled ||
    cloud.waiting ||
    inWorkspace !== null ||
    onSshHost !== null ||
    defaultBranch === null
      ? null
      : gt`Runs on a new branch in its own worktree, from ${{ branch: defaultBranch }}.`;

  // Only this machine's worker is probed; a workspace's or the cloud's runs elsewhere.
  const checkHere = !cloud.enabled && !cloud.waiting && inWorkspace === null;
  const program = checkHere ? checkProgramName(validation.input.check) : "";
  const checkKey =
    program === "" || cwd === null ? null : unavailableKey(environmentId, cwd, program);
  const knownUnavailable = useAtomValue(unavailableChecks);
  const probedCheck = useDebouncedValue(program === "" ? "" : validation.input.check.trim(), 300);
  const probed = useAgentdCheckProgram(checkHere ? cwd : null, probedCheck, environmentId).data;
  // The probe answers before any Start; Engine's own refusal covers what the probe can't tell.
  // A completed probe of this program overrides what Engine refused earlier: a fixed PATH shows.
  const probedHere = probed?.command === program ? probed : null;
  const unavailableCheck: UnavailableCheck | null =
    checkKey === null
      ? null
      : probedHere !== null
        ? probedHere.kind === "available"
          ? null
          : { command: probedHere.command, kind: probedHere.kind, message: probedHere.message }
        : (knownUnavailable[checkKey] ?? null);

  const readyBesideCheck =
    canStart &&
    problem === null &&
    !checking &&
    validation.goal === null &&
    validation.accept === null &&
    !cloud.waiting &&
    (cloud.enabled ? cloud.input !== null : validation.budget === null && !validation.issue);
  const ready =
    readyBesideCheck &&
    (validation.check === null || (cloud.enabled && validation.check === "required"));
  // Start stays open beside the flag: Engine checks again, and a fixed PATH lets it start.
  const readyWithoutCheck = readyBesideCheck && unavailableCheck !== null;

  async function run(
    replacing: string | null,
    trustClaudeFolder: boolean,
    route: TaskStartRoute,
  ): Promise<TaskStartOutcome> {
    if (cwd === null)
      return { kind: "refused", reason: gt`This session has no project working directory.` };
    if (readinessProblem !== null) return { kind: "refused", reason: readinessProblem };
    if (cloud.waiting)
      return {
        kind: "refused",
        reason: gt`Couldn’t reach LibraOS Engine to check Cloud Workers.`,
      };
    if (!cloud.enabled && inWorkspace === null) {
      const current = await refreshBranch({ environmentId, input: { cwd, omitResult: false } });
      if (current._tag === "Failure") {
        return {
          kind: "failed",
          error: squashAtomCommandFailure(current),
          outcomeUnknown: false,
          replaceSubmission: null,
        };
      }
      const reason =
        "omitted" in current.value ? null : branchReason(taskBranchProblem(current.value));
      if (reason !== null) return { kind: "refused", reason };
    }
    const { goal, accept, check } = validation.input;
    const sshBudget = onSshHost === null ? null : sshTaskBudget(validation.input.budget);
    if (onSshHost !== null && sshBudget === null)
      return {
        kind: "refused",
        reason: gt`A task on an SSH host needs a budget in minutes, such as 60m.`,
      };
    const inside = inWorkspace !== null &&
      worker !== null && {
        ...validation.input,
        cwd,
        worker,
        workspace: inWorkspace,
        // Engine finds the workspace's checkout of this repository; else the workspace's own.
        ...(cloud.origin === null ? {} : { repository: cloud.origin }),
      };
    // A task for an SSH host is never routed: Engine refuses a target together with routing.
    const automatic = routed && route.local !== true && onSshHost === null;
    const here = worker !== null && {
      ...validation.input,
      ...(route.noCheck === true ? { check: null } : {}),
      cwd,
      worker,
      ...(automatic
        ? {
            where: "auto" as const,
            budget: autoSentBudget,
            ...(route.push === true ? { push: true } : {}),
          }
        : {}),
    };
    const input =
      inWorkspace !== null
        ? inside
        : cloud.enabled
          ? cloud.input && {
              goal,
              accept,
              check: check || null,
              cwd,
              cloud:
                replacing === null ? cloud.input : { ...cloud.input, replaceSubmission: replacing },
            }
          : here && {
              ...here,
              ...(trustClaudeFolder ? { trustClaudeFolder } : {}),
              ...(onSshHost !== null && sshBudget !== null
                ? { target: sshTargetValue(onSshHost), budget: sshBudget }
                : {}),
            };
    if (!input) return { kind: "refused", reason: gt`LibraOS Engine could not start the task.` };
    // The prompt was in view for this Start: once per window, not again on the next task.
    if (predictedPrompt !== null) recordAllowanceWindow();
    // Engine may push, bill a cloud job or start a workspace's worker before its answer is lost:
    // Start again on the same task is then the same request, answered with the first one's task.
    const keyed = inWorkspace !== null || (automatic && !cloud.enabled);
    const send = async () => {
      if (!keyed || "cloud" in input) return startTask({ environmentId, input });
      const task = {
        ...validation.input,
        budget: fields.budget.trim(),
        ...(route.noCheck === true ? { check: null } : {}),
        cwd,
        worker,
        workspace: inWorkspace,
      };
      const { request, answered } = taskStartRequest(environmentId, task, input);
      const sent = await startTask({
        environmentId,
        input: { ...request, ...(trustClaudeFolder ? { trustClaudeFolder } : {}) },
      });
      if (sent._tag === "Success") answered(null);
      else {
        const failure = squashAtomCommandFailure(sent);
        if (isCommandError(failure)) answered(failure.message);
      }
      return sent;
    };
    let result = await send();
    // The first Start's task was made and cancelled, so nothing of it runs: this one is new.
    if (result._tag === "Failure" && startRefusal(result) === "cancelled") result = await send();
    // What Engine said of this check on this machine flags it beside the field until it runs.
    const checked = inWorkspace === null && !cloud.enabled && route.noCheck !== true;
    const noted = (error: unknown) => {
      const found = checked ? unavailableCheckOf(error) : null;
      if (found !== null)
        rememberUnavailableCheck(unavailableKey(environmentId, cwd, found.command), found);
    };
    if (checked && result._tag === "Success" && result.value.started && checkKey !== null)
      rememberUnavailableCheck(checkKey, null);
    if (result._tag === "Success" && !result.value.started) noted(result.value.note);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      noted(failure);
      if (isCommandError(failure) && failure.cloudGitHubRefusal !== undefined)
        return { kind: "github-refused", reason: failure.cloudGitHubRefusal };
      if (isCommandError(failure) && failure.untrustedFolder !== undefined)
        return { kind: "untrusted", folder: failure.untrustedFolder, route };
      if (isCommandError(failure) && failure.wrongKeyFile !== undefined)
        return {
          kind: "refused",
          reason:
            failure.wrongKeyFile === "openai"
              ? gt`The file in the OpenAI key field holds an Anthropic key, so nothing was submitted. Put each key file in its own provider’s field.`
              : gt`The file in the Anthropic key field holds an OpenAI key, so nothing was submitted. Put each key file in its own provider’s field.`,
        };
      if (keyed && startRefusal(result) === "changed")
        return {
          kind: "refused",
          reason: gt`An earlier Start of this task reached LibraOS Engine. Check Background tasks before starting it again.`,
        };
      return {
        kind: "failed",
        error: failure,
        outcomeUnknown: isCommandError(failure) && failure.outcomeUnknown === true,
        replaceSubmission: isCommandError(failure) ? (failure.replaceSubmission ?? null) : null,
        ...(isCommandError(failure) && failure.privateFile !== undefined
          ? { privateFile: failure.privateFile }
          : {}),
      };
    }
    // The thread it was handed from shows its card and hears when it ends.
    if (taskThread !== null)
      void linkThreadTask({
        environmentId,
        input: { id: result.value.id, threadId: threadRef.threadId },
      });
    // A recorded task the cloud refused keeps the last paths that worked.
    if (cloud.enabled && cloud.input !== null && result.value.started) cloud.remember(cloud.input);
    const late = result.value.placement === "local" ? result.value.routeReason : undefined;
    if (
      result.value.started &&
      predictedPrompt === null &&
      !accountMember &&
      shouldShowAllowancePrompt(late, promptKey, promptShown)
    ) {
      setLateMoney(late ?? null);
      recordAllowanceWindow();
      return { kind: "started", task: result.value, allowance: true };
    }
    if (result.value.started) return { kind: "started", task: result.value };
    // An earlier submission's task carries none of this Start's paths.
    if (cloud.enabled && cloud.input !== null && result.value.earlier !== true)
      followCloudKeyFiles(environmentId, result.value.id, cloud.input);
    return { kind: "offered", task: result.value };
  }

  function recordAllowanceWindow() {
    void updateClientSettings({ agentdAllowancePromptWindow: promptKey });
  }

  function dismissAllowancePrompt() {
    setLateMoney(null);
    recordAllowanceWindow();
  }

  /** One Start at a time; null while one is running. trustClaudeFolder answers an untrusted one. */
  function start(
    replacing: string | null = null,
    trustClaudeFolder = false,
    route: TaskStartRoute = {},
  ): Promise<TaskStartOutcome | null> {
    if (startingRef.current || cloud.checkingPlacement) return Promise.resolve(null);
    startingRef.current = true;
    setStarting(true);
    return run(cloud.enabled ? replacing : null, trustClaudeFolder, route)
      .catch((error: unknown): TaskStartOutcome => ({
        kind: "failed",
        error,
        outcomeUnknown: false,
        replaceSubmission: null,
      }))
      .finally(() => {
        startingRef.current = false;
        setStarting(false);
      });
  }

  return {
    environmentId,
    readiness,
    readinessBlocks,
    canStart,
    dollarBudgets,
    maxWorkers,
    noPricesReason,
    filled,
    editable,
    validation,
    worker,
    workerFromSettings,
    branch,
    gatewayConnected,
    git,
    gitIdentity,
    gitIdentityMissing,
    problem,
    // Cloud Workers spend the same LibraOS balance the Gateway does.
    needsCredits: problemKind === "balance",
    needsGitHubApp: problem === repositoryReason && isLibraosJobApi(cloud.setup?.setupUrl),
    missing,
    checking,
    checkingPlacement: cloud.checkingPlacement,
    summary,
    estimateLine,
    /** A team member sees no amount, only that the dollars in the budget stop the task. */
    capHidden: amountsHidden && pushCost === null && capText !== null,
    cloudCost,
    whereLine,
    autoBudget: autoTaskBudget("", defaultBudget),
    placement,
    placementText,
    pushOffer,
    pushCost,
    allowancePrompt,
    dismissAllowancePrompt,
    /** An automatic task stays here at a team member's own limit; explicit cloud says it as its problem. */
    memberNote: cloud.enabled ? null : memberNote,
    route,
    paidFromCredits: paidFromCredits(cloud.routing.credits),
    planOverage: libraosOwnerCredits(cloud.routing.credits)?.plan?.overage ?? null,
    ready,
    /** The check's program this machine's worker can't run, as Engine said at an earlier Start. */
    unavailableCheck,
    readyWithoutCheck,
    starting,
    startingRef,
    start,
  };
}

/**
 * Beside the check: its program isn't available to this machine's worker, with Engine's whole
 * refusal (the PATH it searched) folded below, and a Start that runs without the check.
 */
export function UnavailableCheckNotice({
  check,
  id,
  starting,
  canStartWithoutCheck,
  onEdit,
  onStartWithoutCheck,
}: {
  readonly check: UnavailableCheck;
  readonly id?: string;
  readonly starting: boolean;
  /** Everything but the check is ready, so a Start without it can go. */
  readonly canStartWithoutCheck: boolean;
  readonly onEdit: () => void;
  readonly onStartWithoutCheck: () => void;
}) {
  const gt = useGT();
  return (
    <div id={id} role="alert" className="space-y-1.5 text-xs">
      <p className="wrap-anywhere text-destructive-foreground">
        {check.kind === "file"
          ? gt`The check runs ${{ command: check.command }}, which isn’t an executable file. The check command must be available to the worker on this machine. Edit the check, or start without one.`
          : gt`The check runs ${{ command: check.command }}, which the worker on this machine can’t find on its PATH. The check command must be available to the worker on this machine. Edit the check, or start without one.`}
      </p>
      <details className="text-muted-foreground">
        <summary className="cursor-pointer">
          <T>Full message from LibraOS Engine</T>
        </summary>
        <pre className="wrap-anywhere mt-1 whitespace-pre-wrap font-mono">{check.message}</pre>
      </details>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={starting} onClick={onEdit}>
          <T>Edit check</T>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={starting || !canStartWithoutCheck}
          onClick={onStartWithoutCheck}
        >
          <T>Start without a check</T>
        </Button>
      </div>
    </div>
  );
}

/** The one-line summary of a Start, the estimate behind its budget, and what stops it. */
export function TaskPlanSummary({
  plan,
  onStart,
}: {
  readonly plan: Pick<
    ReturnType<typeof useTaskPlan>,
    | "summary"
    | "estimateLine"
    | "capHidden"
    | "cloudCost"
    | "whereLine"
    | "problem"
    | "checkingPlacement"
    | "needsCredits"
    | "needsGitHubApp"
    | "environmentId"
    | "readiness"
    | "readinessBlocks"
    | "placementText"
    | "placement"
    | "pushOffer"
    | "pushCost"
    | "allowancePrompt"
    | "dismissAllowancePrompt"
    | "memberNote"
    | "route"
    | "planOverage"
    | "ready"
    | "starting"
  >;
  /** Starts with a route the summary offers (push first, or this machine). */
  readonly onStart?: ((route: TaskStartRoute) => void) | undefined;
}) {
  const blocked = plan.readinessBlocks;
  return (
    <div className="min-w-0 space-y-1">
      {plan.checkingPlacement ? (
        <p role="status" className="text-muted-foreground text-xs">
          <T>Checking your LibraOS account…</T>
        </p>
      ) : null}
      <TaskPlacement
        placementText={plan.placementText}
        pushOffer={plan.pushOffer}
        pushCost={plan.pushCost}
        setupNeeded={plan.placement?.reason === "not_signed_in"}
        disabled={!plan.ready || plan.starting}
        onStart={onStart}
      />
      {plan.memberNote !== null ? (
        <p className="text-muted-foreground text-xs">{plan.memberNote}</p>
      ) : null}
      {plan.allowancePrompt !== null ? (
        <CloudAllowancePrompt
          environmentId={plan.environmentId}
          prompt={plan.allowancePrompt}
          route={plan.route}
          overage={plan.planOverage}
          onDismiss={plan.dismissAllowancePrompt}
        />
      ) : null}
      <p className="wrap-anywhere text-sm">{plan.summary}</p>
      {plan.cloudCost !== null ? (
        <CloudCostLines cap={plan.cloudCost.cap} estimate={plan.cloudCost.estimate} />
      ) : plan.estimateLine !== null ? (
        <p className="text-muted-foreground text-xs">{plan.estimateLine}</p>
      ) : plan.capHidden ? (
        <TaskCapLine />
      ) : null}
      {plan.whereLine !== null ? (
        <p className="wrap-anywhere text-muted-foreground text-xs">{plan.whereLine}</p>
      ) : null}
      {blocked || plan.readiness.kind === "ready" ? (
        <WorkerReadinessNotice environmentId={plan.environmentId} readiness={plan.readiness} />
      ) : null}
      {plan.problem !== null && !blocked ? (
        <p role="alert" className="text-destructive-foreground text-xs">
          {plan.problem}
        </p>
      ) : null}
      {plan.needsGitHubApp && !blocked ? <InstallGitHubAppButton /> : null}
      {plan.needsCredits && !blocked ? (
        <BuyLibraosCreditsButton environmentId={plan.environmentId} variant="outline" />
      ) : null}
    </div>
  );
}

/**
 * Criteria agentd would refuse as too long to store whole: why, and a repaired draft to review
 * before Start. Their full text moves into the goal when it has room; otherwise they are trimmed in
 * place, and `onRepair` gets how many were cut.
 */
export function TaskAcceptRepair({
  plan,
  cloud,
  disabled,
  onRepair,
}: {
  readonly plan: Pick<ReturnType<typeof useTaskPlan>, "editable" | "validation">;
  /** A cloud job can't read agentd's brief file, so a longer goal is no repair there. */
  readonly cloud: boolean;
  readonly disabled: boolean;
  readonly onRepair: (fields: TaskFields, trimmed: number | null) => void;
}) {
  const gt = useGT();
  if (plan.validation.accept !== "too-long") return null;
  const accept = plan.validation.input.accept;
  const repaired = cloud ? null : repairTaskAccept(plan.editable);
  const trim = repaired === null ? trimTaskAccept(plan.editable) : null;
  const values = {
    count: accept.length,
    length: storedAcceptLength(accept),
    limit: TASK_ACCEPT_STORED_LIMIT,
  };
  return (
    <div role="alert" className="min-w-0 space-y-1.5 text-xs">
      <p className="text-destructive-foreground">
        {cloud
          ? gt`The ${{ count: values.count }} acceptance criteria take ${{ length: values.length }} characters, more than the ${{ limit: values.limit }} LibraOS Engine stores whole. A cloud task can’t read the full text from a file, so shorten the criteria, or trim them to fit: the longest are cut short and the cut text is dropped.`
          : repaired === null
            ? gt`The ${{ count: values.count }} acceptance criteria take ${{ length: values.length }} characters, more than the ${{ limit: values.limit }} LibraOS Engine stores whole, and the goal has no room for their full text. Shorten the criteria or the goal, or trim the criteria to fit: the longest are cut short and the cut text is dropped.`
            : gt`The ${{ count: values.count }} acceptance criteria take ${{ length: values.length }} characters, more than the ${{ limit: values.limit }} LibraOS Engine stores whole. Shorten them to fit: each keeps its full text in the goal, which the worker reads first.`}
      </p>
      {repaired !== null ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => onRepair(repaired, null)}
        >
          <T>Shorten to fit</T>
        </Button>
      ) : trim !== null ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => onRepair(trim.fields, trim.trimmed)}
        >
          <T>Trim to fit</T>
        </Button>
      ) : null}
    </div>
  );
}
