import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { AgentdStatus } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { Link, useParams } from "@tanstack/react-router";
import { T, useGT, useLocale } from "gt-react";
import { RefreshCwIcon } from "lucide-react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useAgentdCloudAccount } from "~/lib/agentdState";
import { cn } from "~/lib/utils";
import { useProject, useQuietThreadShell } from "~/state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { vcsEnvironment } from "~/state/vcs";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { developerToolsOptional, WELCOME_ROLE_KEY, WelcomeRole } from "~/onboarding/welcomeState";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useAmountsHidden } from "./amounts";
import {
  openAgentdLinkDialog,
  openAgentdSetupDialog,
  useCanSetUpAgentd,
} from "./AgentdSetupDialog";
import {
  machineFailingCheck,
  offerAccountLink,
  onlyGitIdentityMissing,
  onlyToolsNotSetUp,
  workerReadiness,
  type AgentdIndicatorState,
  type WorkerReadiness,
} from "./agentdVisibility.logic";
import { useCloudWorkspaceMachine } from "./cloudWorkers";
import { TASK_WORKERS } from "./startTask.logic";
import { useAgentdState, useWorkerReadinessText, WorkerReadinessNotice } from "./WorkerReadiness";

/** The open thread's environment and project folder; else the primary environment and none. */
function useAgentdIndicatorTarget() {
  const params = useParams({ strict: false });
  const primary = usePrimaryEnvironmentId();
  const target = resolveThreadRouteTarget(params);
  const thread = useQuietThreadShell(target?.kind === "server" ? target.threadRef : null);
  const draft = useComposerDraftStore((store) =>
    target?.kind === "draft" ? store.getDraftSession(target.draftId) : null,
  );
  const source = thread ?? draft;
  const project = useProject(
    source ? scopeProjectRef(source.environmentId, source.projectId) : null,
  );
  return {
    environmentId:
      source?.environmentId ??
      (target?.kind === "server" ? target.threadRef.environmentId : primary),
    cwd: source?.worktreePath ?? project?.workspaceRoot ?? null,
  };
}

/** Whether background workers can start from the open project, judged as Hand to a worker would. */
function useIndicatorReadiness(
  environmentId: EnvironmentId | null,
  cwd: string | null,
  onCloud: boolean,
) {
  const { state, status, refresh } = useAgentdState(environmentId);
  const git = useEnvironmentQuery(
    environmentId === null || cwd === null
      ? null
      : vcsEnvironment.status({ environmentId, input: { cwd } }),
  );
  const isRepo = cwd === null ? undefined : (git.data?.isRepo ?? null);
  return {
    state,
    status,
    readiness: workerReadiness({ engine: state, status, isRepo, onCloud }),
    refresh: () => {
      refresh();
      git.refresh();
    },
  };
}

/** Re-reads what the popover shows, so a fix made elsewhere shows without reloading the window. */
function AgentdRefreshButton({
  environmentId,
  setUp,
  onRefresh,
}: {
  readonly environmentId: EnvironmentId;
  /** Whether the status lines read the LibraOS account, so Refresh reads it again too. */
  readonly setUp: boolean;
  readonly onRefresh: () => void;
}) {
  const account = useAgentdCloudAccount(setUp ? environmentId : null);
  return (
    <Button
      size="xs"
      variant="outline"
      onClick={() => {
        onRefresh();
        account.refresh();
      }}
    >
      <RefreshCwIcon />
      <T>Refresh</T>
    </Button>
  );
}

const DOT_CLASS: Record<WorkerReadiness["kind"], string> = {
  unknown: "bg-muted-foreground/50",
  "setup-required": "bg-warning",
  "setup-failed": "bg-destructive",
  ready: "bg-success",
};

/**
 * Whether the machine's checks fail only on tools setup never offered to this person's field. A
 * Cloud workspace brings its own tools, so one missing there is a failure for everyone.
 */
function useToolsNotOffered(status: AgentdStatus | null, onCloud: boolean): boolean {
  const [role] = useLocalStorage(WELCOME_ROLE_KEY, null, WelcomeRole);
  return (
    !onCloud && status !== null && developerToolsOptional(role) && onlyToolsNotSetUp(status.checks)
  );
}

/** The two things agentd keeps apart: setup on this machine, and the optional LibraOS account. */
export function AgentdStatusLines({
  environmentId,
  state,
  status,
}: {
  readonly environmentId: EnvironmentId;
  readonly state: AgentdIndicatorState;
  readonly status: AgentdStatus | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  // A failing check leaves the engine answering, so the account is read whenever it is set up.
  const asked = status?.setUp === true;
  const account = useAgentdCloudAccount(asked ? environmentId : null).data;
  const failing = status ? machineFailingCheck(status) : null;
  const worker = status?.defaultWorker ? TASK_WORKERS[status.defaultWorker] : null;
  // A Cloud workspace has no terminal of the person's: its check is named, never Engine's detail.
  const onCloud = useCloudWorkspaceMachine(environmentId) !== null;
  // Said by the panel above these lines, as optional.
  const gitIdentityOnly = onCloud && status !== null && onlyGitIdentityMissing(status.checks);
  const toolsNotOffered = useToolsNotOffered(status, onCloud);
  const machine =
    state === "not-installed"
      ? gt`LibraOS Engine is not installed`
      : state === "not-set-up"
        ? gt`not set up`
        : state === "attention" && !gitIdentityOnly && !toolsNotOffered
          ? failing === null
            ? gt`LibraOS Engine did not answer`
            : failing.needed
              ? gt`check failing: ${{ check: (onCloud ? null : failing.check.detail) ?? failing.check.id }}`
              : gt`set up; ${{ check: failing.check.id }} is failing, which the default worker does not need`
          : state === "on" || gitIdentityOnly || toolsNotOffered
            ? worker && !toolsNotOffered
              ? gt`set up, default worker ${{ worker }}`
              : gt`set up`
            : gt`checking…`;
  const linked = account?.supported === true && account.problem !== "setup";
  const amountsHidden = useAmountsHidden();
  const credit =
    account?.balanceUsd == null || amountsHidden
      ? null
      : new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(
          account.balanceUsd,
        );
  const libraos =
    account === null || account === undefined
      ? asked
        ? gt`checking…`
        : gt`not linked (optional): Cloud Workers and reporting need it`
      : linked
        ? credit
          ? gt`linked, Cloud Workers credit ${{ credit }}`
          : gt`linked`
        : gt`not linked (optional): Cloud Workers and reporting need it`;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
      <dt className="font-medium">
        <T>This machine</T>
      </dt>
      <dd className="wrap-anywhere text-muted-foreground">{machine}</dd>
      <dt className="font-medium">
        <T>LibraOS account</T>
      </dt>
      <dd className="wrap-anywhere flex flex-wrap items-center gap-x-1 text-muted-foreground">
        <span>{libraos}</span>
        {offerAccountLink(account) === true ? (
          <Button size="xs" variant="link" onClick={() => openAgentdLinkDialog(environmentId)}>
            <T>Link account</T>
          </Button>
        ) : null}
      </dd>
    </dl>
  );
}

/** Whether the LibraOS account is linked for Cloud Workers; null while unknown or not asked. */
export function useCloudWorkersLinked(environmentId: EnvironmentId | null): boolean | null {
  const account = useAgentdCloudAccount(environmentId).data;
  if (environmentId === null || account === null || account === undefined) return null;
  return account.supported && account.problem !== "setup";
}

/**
 * The sidebar row: the machine the open project runs on, by name, and whether background workers
 * can start there, with the reason and fix one click away.
 */
export function AgentdIndicator() {
  const gt = useGT();
  const { environmentId, cwd } = useAgentdIndicatorTarget();
  const onCloud = useCloudWorkspaceMachine(environmentId) !== null;
  const { state, status, readiness, refresh } = useIndicatorReadiness(environmentId, cwd, onCloud);
  const text = useWorkerReadinessText(readiness, onCloud);
  const [role] = useLocalStorage(WELCOME_ROLE_KEY, null, WelcomeRole);
  const gitIdentity = readiness.kind === "setup-required" && readiness.missing === "git-identity";
  const toolsNotOffered = useToolsNotOffered(status, onCloud);
  // Setup never offered workers to this field, so their absence is not a warning; a failure is.
  const notOffered =
    toolsNotOffered ||
    (readiness.kind === "setup-required" && !gitIdentity && developerToolsOptional(role));
  const optional = gitIdentity || notOffered;
  const label = notOffered ? gt`Background workers: Optional` : text.label;
  const reason = notOffered
    ? gt`Workers run coding tasks in the background. Set them up only if you want them.`
    : text.reason;
  const { environments } = useEnvironments();
  const environment = environments.find((entry) => entry.environmentId === environmentId);
  const machine = environment?.label ?? gt`This computer`;
  const shortState = {
    unknown: null,
    ready: gt`Ready`,
    "setup-failed": optional ? gt`Optional` : gt`Setup failed`,
    "setup-required": optional ? gt`Optional` : gt`Setup required`,
  }[readiness.kind];
  const canSetUp = useCanSetUpAgentd(environmentId);
  if (environmentId === null) return null;

  const rowClass =
    "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-sidebar-foreground outline-hidden ring-ring hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset";

  return (
    <Popover>
      <PopoverTrigger render={<button type="button" aria-label={label} className={rowClass} />}>
        <Tooltip>
          <TooltipTrigger
            render={
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  optional ? DOT_CLASS.unknown : DOT_CLASS[readiness.kind],
                )}
              />
            }
          />
          <TooltipPopup side="top">{reason === null ? label : `${label}. ${reason}`}</TooltipPopup>
        </Tooltip>
        <EnvironmentMachineIcon
          kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
          className="size-3.5 shrink-0 text-sidebar-muted-foreground group-data-[collapsible=icon]:hidden"
        />
        <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
          {machine}
          {shortState === null ? null : (
            <span className="text-sidebar-muted-foreground"> · {shortState}</span>
          )}
        </span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" padding="compact" width="sm">
        <div className="space-y-3">
          <p className="font-medium text-sm">{label}</p>
          {optional ? (
            <p className="text-muted-foreground text-xs">{reason}</p>
          ) : (
            <WorkerReadinessNotice
              environmentId={environmentId}
              readiness={readiness}
              enginePage={false}
              onSetUp={canSetUp ? () => openAgentdSetupDialog(environmentId) : undefined}
            />
          )}
          <AgentdStatusLines environmentId={environmentId} state={state} status={status} />
          <div className="flex flex-wrap gap-2">
            <Button size="xs" variant="outline" render={<Link to="/agentd" />}>
              <T>LibraOS Engine page</T>
            </Button>
            <Button size="xs" variant="outline" render={<Link to="/settings/workers" />}>
              <T>Worker settings</T>
            </Button>
            <AgentdRefreshButton
              environmentId={environmentId}
              setUp={status?.setUp === true}
              onRefresh={refresh}
            />
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
