import { useAtomValue } from "@effect/atom-react";
import { minuteTick, secondTick, toServerClock } from "@t3tools/client-runtime/clock";
import type {
  AgentdApproval,
  AgentdRunsOn,
  AgentdTask,
  AgentdTaskRow,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { waitsForParentTask } from "@t3tools/shared/agentdThreadTask";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { msg, T, useGT, useLocale, useMessages, Var } from "gt-react";
import { CheckIcon } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  agentdEnvironment,
  useAgentdApprovals,
  useAgentdCommands,
  useAgentdTask,
} from "../../lib/agentdState";
import { tickTextContent } from "../../lib/tickTextContent";
import { cn } from "../../lib/utils";
import { formatEnvironmentQueryError } from "../../state/query";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { useAmountsHidden, useReasonText } from "./amounts";
import { AgentdApprovalAnswer } from "./AgentdApprovalAnswer";
import { AgentdTaskOutput } from "./AgentdTaskOutput";
import { TaskWaiting } from "./WorkerPermissionMode";
import {
  BackgroundTaskCard,
  type BackgroundTaskCardLink,
  TaskBranch,
  TaskDetail,
} from "./BackgroundTaskCard";
import { CloudGitHubRefusal } from "./CloudGitHubAccess";
import { CloudTaskCostLink } from "./CloudTaskCost";
import { CloudTaskReviewActions } from "./CloudTaskReview";
import { GitHubAppNeeded, InstallGitHubAppButton, useLibraosJobApi } from "./GitHubAppInstall";
import {
  agentdTaskAnchor,
  agentdTaskApprovals,
  agentdTaskBudgetUse,
  type AgentdTaskBudgetTone,
  finishedAgentdTaskCheck,
  finishedAgentdTaskLabel,
  isStuckAgentdTask,
  queuedAgentdTaskReason,
  queueBlockLabel,
  queuedAgentdTaskWait,
  runningAgentdTaskLabel,
  workerName,
} from "./backgroundTasks.logic";
import { RefusedStartNotice } from "./RefusedStart";
import { StartQueuedTaskMenu } from "./StartQueuedTaskMenu";
import { canContinueLocally, placementLabel, routeReasonText } from "./cloudRouting.logic";
import { toastManager } from "../ui/toast";
import { budgetDollarLimit, budgetMinutes } from "./startTask.logic";
import { isFailedStart } from "./threadTaskCard.logic";

function AgentdTaskLocation({ location }: { readonly location: AgentdRunsOn }) {
  switch (location) {
    case "local":
      return <T>Local worker</T>;
    case "team":
      return <T>Team node</T>;
    case "cloud":
      return <T>Cloud Worker</T>;
  }
}

function TaskDuration(props: {
  readonly started: string | null;
  readonly ended: string | null;
  readonly live: boolean;
}) {
  const resolve = useMessages();
  const started = Date.parse(props.started ?? "");
  const ended = Date.parse(props.ended ?? "");
  if (!Number.isFinite(started) || (!props.live && !Number.isFinite(ended))) {
    return (
      <span>
        <T>Duration unavailable</T>
      </span>
    );
  }
  const format = (now: number) => formatDuration(Math.max(0, now - started), resolve);
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="tabular-nums" />}>
        {props.live ? <span ref={tickTextContent(format, true)} /> : format(ended)}
      </TooltipTrigger>
      <TooltipPopup>
        {props.live ? (
          <T>Time since the task started</T>
        ) : (
          <T>Time from task start to last update</T>
        )}
      </TooltipPopup>
    </Tooltip>
  );
}

function QueueWait({
  created,
  environmentId,
}: {
  readonly created: string | null;
  readonly environmentId: EnvironmentId;
}) {
  const resolve = useMessages();
  const minute = useNowMinute();
  const now = toServerClock(environmentId, Date.parse(`${minute}Z`));
  const { label, long } = queuedAgentdTaskWait(created, now, resolve);
  return (
    <>
      {label === null ? null : <span className="italic">{label}</span>}
      {long ? (
        <Badge variant="secondary">
          <T>Waiting a long time</T>
        </Badge>
      ) : null}
    </>
  );
}

function useUsdFormat() {
  const locale = useLocale();
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  });
}

function FinishedLocalTaskDetails({ task }: { readonly task: AgentdTask }) {
  const usd = useUsdFormat();
  const amountsHidden = useAmountsHidden();
  const costUsd = task.costUsd ?? task.planCostUsd ?? null;
  return (
    <>
      <TaskDetail label={<T>Branch</T>}>
        {task.branch ? <TaskBranch branch={task.branch} /> : <T>Unavailable</T>}
      </TaskDetail>
      {amountsHidden ? null : (
        <TaskDetail
          label={
            task.planCostUsd !== undefined ? (
              task.costEstimate ? (
                <T>Estimated plan total</T>
              ) : (
                <T>Plan total</T>
              )
            ) : task.costEstimate ? (
              <T>Estimated cost</T>
            ) : (
              <T>Cost</T>
            )
          }
        >
          {costUsd === null ? <T>Unavailable</T> : usd.format(costUsd)}
        </TaskDetail>
      )}
    </>
  );
}

const BUDGET_TONE: Record<AgentdTaskBudgetTone, string> = {
  progress: "bg-primary",
  warning: "bg-warning",
  success: "bg-success",
  failure: "bg-destructive",
};

/** The task's elapsed time, ticking each second while it runs. */
function useElapsedMs(task: AgentdTask | null, live: boolean): number {
  const now = useSyncExternalStore(
    (listener) => (live ? secondTick.subscribe(listener) : () => {}),
    () => (live ? Math.floor(Date.now() / 1000) * 1000 : 0),
  );
  const started = Date.parse(task?.started ?? "");
  if (!Number.isFinite(started)) return 0;
  const ended = live ? now : Date.parse(task?.updated ?? "");
  return Number.isFinite(ended) ? Math.max(0, ended - started) : 0;
}

function TaskBudgetBar(props: {
  readonly task: AgentdTask;
  readonly finished: boolean;
  readonly elapsedMs: number;
}) {
  const gt = useGT();
  const { task, finished, elapsedMs } = props;
  const use = agentdTaskBudgetUse({
    budget: task.budget,
    elapsedMs,
    costUsd: task.costUsd ?? task.planCostUsd ?? null,
    finished,
    state: task.state,
    verdict: task.verdict,
    budgetState: task.budgetState,
  });
  if (use === null) return null;
  const percent = Math.round(use.fraction * 100);
  return (
    <span className="flex basis-full items-center gap-1.5 pt-0.5">
      <span
        role="progressbar"
        aria-label={gt`Budget used`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-muted"
      >
        <span
          className={`block h-full rounded-full ${BUDGET_TONE[use.tone]}`}
          style={{ width: `${percent}%` }}
        />
      </span>
      {use.tone === "success" ? (
        <CheckIcon aria-hidden="true" className="size-3 shrink-0 text-success" />
      ) : null}
    </span>
  );
}

function TaskBudgetDetails(props: {
  readonly task: AgentdTask;
  readonly elapsedMs: number;
  readonly showReport: boolean;
}) {
  const locale = useLocale();
  const resolve = useMessages();
  const { task, elapsedMs, showReport } = props;
  const amountsHidden = useAmountsHidden();
  const minutes = budgetMinutes(task.budget);
  const dollarLimit = budgetDollarLimit(task.budget);
  if (!minutes && !dollarLimit) return null;
  const dollars = amountsHidden ? null : dollarLimit;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "USD" });
  const used = formatDuration(elapsedMs, resolve);
  return (
    <dl className="space-y-2 wrap-anywhere select-text">
      <div hidden={!minutes && !dollars}>
        <dt className="font-medium">
          <T>Budget used</T>
        </dt>
        <dd className="text-muted-foreground tabular-nums">
          {minutes ? (
            <span className="block">
              <T>
                Time: <Var>{used}</Var> of <Var>{minutes}</Var> min
              </T>
            </span>
          ) : null}
          {dollars ? (
            <span className="block">
              {task.costUsd === null ? (
                <T>
                  Budget: <Var>{money.format(dollars)}</Var>
                </T>
              ) : task.costEstimate ? (
                <T>
                  Estimated cost: <Var>{money.format(task.costUsd)}</Var> of{" "}
                  <Var>{money.format(dollars)}</Var>
                </T>
              ) : (
                <T>
                  Cost: <Var>{money.format(task.costUsd)}</Var> of{" "}
                  <Var>{money.format(dollars)}</Var>
                </T>
              )}
            </span>
          ) : null}
        </dd>
      </div>
      {showReport && task.report ? (
        <div>
          <dt className="font-medium">
            <T>Latest report</T>
          </dt>
          <dd className="whitespace-pre-wrap text-muted-foreground">{task.report}</dd>
        </div>
      ) : null}
    </dl>
  );
}

function FinishedTaskDetails({ task }: { readonly task: AgentdTask }) {
  const resolve = useMessages();
  const check =
    task.planTasks === undefined
      ? finishedAgentdTaskCheck(task.state, task.verdict, resolve)
      : null;
  return (
    <div className="space-y-2 wrap-anywhere select-text">
      {check ? (
        <div>
          <p className={cn("font-medium", check.failed ? "text-destructive" : "text-warning")}>
            {check.text}
          </p>
          {check.failing ? (
            <p className="font-mono whitespace-pre-wrap text-muted-foreground">{check.failing}</p>
          ) : null}
        </div>
      ) : null}
      <dl>
        <dt className="font-medium">
          <T>Check result</T>
        </dt>
        <dd className="whitespace-pre-wrap text-muted-foreground">
          {task.verdict?.check ?? <T>No check result was recorded.</T>}
        </dd>
      </dl>
    </div>
  );
}

function StuckTaskDetails({ task }: { readonly task: AgentdTask }) {
  const reasonText = useReasonText();
  const report = task.report ?? (task.note === null ? null : reasonText(task.note));
  return (
    <dl className="space-y-2 wrap-anywhere select-text">
      <div>
        <dt className="font-medium">
          <T>Check result</T>
        </dt>
        <dd className="whitespace-pre-wrap text-muted-foreground">
          {task.verdict?.check ?? <T>No check result was recorded.</T>}
        </dd>
      </div>
      {report ? (
        <div>
          <dt className="font-medium">
            <T>Latest report</T>
          </dt>
          <dd className="whitespace-pre-wrap text-muted-foreground">{report}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/** An automatic cloud task out of budget goes on on this machine, from the job's branch. */
function ContinueLocallyButton(props: {
  readonly id: string;
  readonly environmentId: EnvironmentId;
}) {
  const { environmentId, id } = props;
  const gt = useGT();
  const resolve = useMessages();
  const reasonText = useReasonText();
  const canContinue = useAtomValue(agentdEnvironment.continueTask.permissionAtom(environmentId));
  const { continueTask } = useAgentdCommands();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canContinue) return null;

  const run = async () => {
    setPending(true);
    setError(null);
    const result = await continueTask({ environmentId, input: { id } });
    setPending(false);
    if (result._tag === "Failure") {
      setError(formatEnvironmentQueryError(result.cause, resolve));
      return;
    }
    toastManager.add(
      result.value.started
        ? {
            type: "success",
            title: gt`Started task ${{ taskId: result.value.id }} on this machine.`,
          }
        : {
            type: "info",
            title: gt`Task ${{ taskId: result.value.id }} is offered on this machine.`,
            ...(result.value.note === null ? {} : { description: result.value.note }),
          },
    );
  };

  return (
    <>
      <Button size="xs" variant="outline" disabled={pending} onClick={run}>
        {pending ? <T>Starting…</T> : <T>Continue on this machine</T>}
      </Button>
      {error ? (
        <p
          className="basis-full wrap-anywhere text-xs whitespace-pre-wrap text-destructive"
          role="alert"
        >
          <T>
            Continue on this machine: <Var>{reasonText(error)}</Var>
          </T>
        </p>
      ) : null}
    </>
  );
}

export function RecheckTaskButton(props: {
  readonly id: string;
  readonly environmentId: EnvironmentId;
}) {
  const { environmentId, id } = props;
  const resolve = useMessages();
  const canRecheck = useAtomValue(agentdEnvironment.recheckTask.permissionAtom(environmentId));
  const { recheckTask } = useAgentdCommands();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!canRecheck) return null;

  const recheck = async () => {
    setPending(true);
    setError(null);
    const result = await recheckTask({ environmentId, input: { id } });
    setPending(false);
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, resolve));
  };

  return (
    <>
      <Button size="xs" variant="ghost" disabled={pending} onClick={recheck}>
        {pending ? <T>Running check…</T> : <T>Re-run check</T>}
      </Button>
      {error ? (
        <p
          className="basis-full wrap-anywhere text-xs whitespace-pre-wrap text-destructive"
          role="alert"
        >
          <T>
            Re-run check: <Var>{error}</Var>
          </T>
        </p>
      ) : null}
    </>
  );
}

function TaskApprovals(props: {
  readonly approvals: readonly AgentdApproval[];
  readonly environmentId: EnvironmentId;
}) {
  return (
    <div className="space-y-1 wrap-anywhere select-text">
      <p className="font-medium">
        <T>Waiting for your approval</T>
      </p>
      <ul className="divide-y divide-border/60">
        {props.approvals.map((approval) => (
          <li key={approval.id} className="space-y-1.5 py-1.5">
            <p className="whitespace-pre-wrap">{approval.text}</p>
            <AgentdApprovalAnswer id={approval.id} environmentId={props.environmentId} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StopTaskButton(props: {
  readonly id: string;
  readonly title: string;
  readonly environmentId: EnvironmentId;
  /** A thread's task card says Cancel: the task may not have started yet. */
  readonly cancel?: boolean;
}) {
  const { environmentId, id, title, cancel = false } = props;
  const gt = useGT();
  const resolve = useMessages();
  const canStop = useAtomValue(agentdEnvironment.stopTask.permissionAtom(environmentId));
  const { stopTask } = useAgentdCommands();
  const [status, setStatus] = useState<"idle" | "pending" | "requested">("idle");
  const [error, setError] = useState<string | null>(null);
  if (!canStop) return null;

  const stop = async () => {
    setStatus("pending");
    setError(null);
    const confirmed = await requestConfirmDialog(
      cancel ? gt`Cancel this task?\n${{ title }}` : gt`Stop this background task?\n${{ title }}`,
      { variant: "destructive" },
    );
    if (confirmed !== true) {
      setStatus("idle");
      return;
    }
    const result = await stopTask({
      environmentId,
      input: { id, reason: "Stopped from LibraOS Next" },
    });
    if (result._tag === "Failure") {
      setError(formatEnvironmentQueryError(result.cause, resolve));
      setStatus("idle");
      return;
    }
    setStatus("requested");
  };

  return (
    <>
      <Button size="xs" variant="ghost-destructive" disabled={status !== "idle"} onClick={stop}>
        {status === "requested" ? (
          cancel ? (
            <T>Cancel requested</T>
          ) : (
            <T>Stop requested</T>
          )
        ) : cancel ? (
          <T>Cancel</T>
        ) : (
          <T>Stop</T>
        )}
      </Button>
      {error ? (
        <p className="max-w-32 wrap-anywhere text-xs text-destructive" role="alert">
          <T>
            Couldn&apos;t stop task: <Var>{error}</Var>
          </T>
        </p>
      ) : null}
    </>
  );
}

export function useAgentdTaskDetails(
  row: AgentdTaskRow,
  environmentId: EnvironmentId | null,
  refreshQueue = false,
) {
  const { data, error, refresh } = useAgentdTask(row.id, environmentId);
  const task = data?.state === row.state ? data : null;
  const snapshot = JSON.stringify([
    row.state,
    row.updated,
    row.workerState,
    row.workerRunning,
    row.cloudState,
    row.cloudUsd,
  ]);
  const lastSnapshot = useRef(data !== null && task === null ? null : snapshot);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh bridge-only fields when the live list changes for this task
  useEffect(() => {
    if (lastSnapshot.current === snapshot) return;
    lastSnapshot.current = snapshot;
    refresh();
  }, [refresh, snapshot]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- worker availability can change independently of the handoff row
  useEffect(() => {
    if (refreshQueue) return minuteTick.subscribe(refresh);
  }, [refreshQueue, refresh]);

  return { task, error };
}

function CloudState({ state }: { readonly state: string | null }) {
  switch (state) {
    case "submitting":
      return <T>Submitting</T>;
    case "queued":
      return <T>Queued</T>;
    case "running":
      return <T>Running</T>;
    case "settling":
      return <T>Settling</T>;
    case "completed":
      return <T>Completed</T>;
    case "failed":
      return <T>Failed</T>;
    case "failed_verification":
      return <T>Failed verification</T>;
    case "cancelled":
      return <T>Stopped</T>;
    case "budget_exceeded":
      return <T>Budget exceeded</T>;
    // Engine's own states: its submits stopped (parked until unparked), or the Job API refused.
    case "needs_attention":
      return <T>Not submitted</T>;
    case "refused":
      return <T>Refused</T>;
    default:
      return state ?? <T>Status unavailable</T>;
  }
}

export function AgentdCloudTaskSummary({
  row,
  task,
}: {
  readonly row: AgentdTaskRow;
  readonly task: AgentdTask | null;
}) {
  const cloud = task?.cloud;
  const state = row.cloudState ?? cloud?.state ?? row.workerState;
  return (
    <>
      <Badge variant="secondary">
        <AgentdTaskLocation location="cloud" />
      </Badge>
      <span className="font-medium text-foreground">
        <CloudState state={state} />
      </span>
      {cloud?.modelAccess === "subscription" ? (
        <span>
          {cloud.plan === "codex" ? (
            <T>Your ChatGPT subscription</T>
          ) : (
            <T>Your Claude subscription</T>
          )}
        </span>
      ) : cloud?.modelAccess === "byok" ? (
        <span>
          {cloud.endpoint === undefined ? (
            <T>Your API key</T>
          ) : (
            <T>
              Your gateway <Var>{cloud.endpoint}</Var>
            </T>
          )}
        </span>
      ) : cloud?.modelAccess === "libraos" ? (
        <span>LibraOS</span>
      ) : null}
    </>
  );
}

/** A cloud task's costs and branch, as `TaskDetail` pairs for a `TaskDetailList`. */
export function AgentdCloudTaskDetails({
  row,
  task,
}: {
  readonly row: AgentdTaskRow;
  readonly task: AgentdTask | null;
}) {
  const usd = useUsdFormat();
  const amountsHidden = useAmountsHidden();
  const cloud = task?.cloud;
  const total = amountsHidden ? null : (row.cloudUsd ?? cloud?.totalUsd);
  const branch = task?.branch ?? row.branch;
  return (
    <>
      {cloud?.workerUsd != null && !amountsHidden ? (
        <TaskDetail label={<T>Worker cost</T>}>{usd.format(cloud.workerUsd)}</TaskDetail>
      ) : null}
      {cloud?.modelAccess === "subscription" ? (
        <TaskDetail label={<T>Inference</T>}>
          {cloud.plan === "codex" ? (
            <T>Billed to your ChatGPT plan</T>
          ) : (
            <T>Billed to your Claude plan</T>
          )}
        </TaskDetail>
      ) : cloud?.modelAccess === "byok" ? (
        <TaskDetail label={<T>Inference</T>}>
          {cloud.endpoint === undefined ? (
            <T>Billed by your provider</T>
          ) : (
            <T>
              Billed by your gateway <Var>{cloud.endpoint}</Var>
            </T>
          )}
        </TaskDetail>
      ) : cloud?.inferenceUsd != null && !amountsHidden ? (
        <TaskDetail label={<T>Inference</T>}>{usd.format(cloud.inferenceUsd)}</TaskDetail>
      ) : null}
      {total != null ? (
        <TaskDetail label={<T>Total (LibraOS)</T>}>{usd.format(total)}</TaskDetail>
      ) : null}
      {branch ? (
        <TaskDetail label={<T>Branch</T>}>
          <TaskBranch branch={branch} />
        </TaskDetail>
      ) : null}
    </>
  );
}

/**
 * A cloud job the LibraOS GitHub App couldn't reach the repository for: the install button where
 * `repository` is undefined (the row's actions), else why it is needed. Another Job API's App is
 * its own, so the task's note alone says what to do.
 */
function GitHubAppMissing({
  environmentId,
  repository,
}: {
  readonly environmentId: EnvironmentId;
  readonly repository?: string | null;
}) {
  if (!useLibraosJobApi(environmentId)) return null;
  return repository === undefined ? (
    <InstallGitHubAppButton />
  ) : (
    <GitHubAppNeeded repository={repository} install={false} />
  );
}

export function AgentdBackgroundTaskRow(props: {
  readonly row: AgentdTaskRow;
  readonly environmentId: EnvironmentId;
  readonly section: "running" | "queued" | "waiting" | "finished";
  readonly link?: BackgroundTaskCardLink | null;
}) {
  const { row, environmentId, section } = props;
  const queued = section === "queued";
  const finished = section === "finished";
  const live = section === "running";
  const gt = useGT();
  const resolve = useMessages();
  const reasonText = useReasonText();
  const { task, error } = useAgentdTaskDetails(row, environmentId, queued);
  const pending = useAgentdApprovals(environmentId).data;
  const approvals = finished || !pending ? [] : agentdTaskApprovals(pending, row.id);

  const title = task?.goal?.trim() || row.title || gt`Untitled task`;
  const worker = workerName(task?.workerTool ?? row.workerTool);
  // Engine's placement on the row still says where a routed task runs when its details fail.
  const location =
    task?.runsOn ??
    (row.runsOn === "cloud" ? row.runsOn : row.placement === "local" ? "local" : null);
  const cloud = location === "cloud";
  const pickup = task?.queuePickup;
  const parked = !finished && !cloud ? task?.parked : undefined;
  const parkAction = parked ? task?.parkAction : undefined;
  const queueBlock = task?.queueBlock;
  // Engine holds it for a cause the person can clear, so it can be started from here too.
  const refused =
    task?.startProblemCode !== undefined && !waitsForParentTask(task.startProblemCode);
  const status = { ...row, workerState: row.workerState ?? task?.workerState ?? null };
  const elapsedMs = useElapsedMs(queued ? null : task, live && task?.started != null);
  const showBudget = task !== null && !cloud && (!finished || task.started !== null);
  const stuck = section === "waiting" && task !== null && isStuckAgentdTask(task);
  const githubRefusal = task?.cloud?.githubRefusal;
  // Engine's routing: where it placed the task, and why it stayed here.
  const placement = task?.placement ?? row.placement;
  const routeReason = routeReasonText(task?.routeReason ?? row.routeReason, {}, resolve);
  return (
    <BackgroundTaskCard
      id={agentdTaskAnchor(row.id)}
      link={props.link ?? null}
      title={title}
      summary={
        <>
          {cloud ? (
            <AgentdCloudTaskSummary row={row} task={task} />
          ) : (
            <span className="font-medium text-foreground">
              {finished
                ? finishedAgentdTaskLabel(
                    row.state,
                    task?.verdict ?? null,
                    resolve,
                    task?.planTasks !== undefined,
                  )
                : parked || approvals.length > 0
                  ? resolve(msg("Waiting for a person"))
                  : runningAgentdTaskLabel(status, task?.budgetState ?? null, resolve)}
            </span>
          )}
          {queued ? (
            task || worker !== null ? (
              <span className="wrap-anywhere">
                {queueBlock && pickup !== "recipient"
                  ? queueBlockLabel(queueBlock, resolve)
                  : queuedAgentdTaskReason(worker, pickup, resolve)}
              </span>
            ) : null
          ) : !finished && (!cloud || worker !== null) ? (
            <span>{worker ?? <T>Agent unknown</T>}</span>
          ) : null}
          {parked ? <span className="wrap-anywhere">{reasonText(parked)}</span> : null}
          {parkAction === "unpark" ? (
            <span className="wrap-anywhere">
              <span>
                <T>Release this task in a LibraOS Engine terminal.</T>
              </span>{" "}
              <code>libraos-engine handoff unpark {row.id}</code>
            </span>
          ) : parkAction === "approval" ? (
            <span>
              <T>Check the LibraOS Engine Inbox for a command approval.</T>
            </span>
          ) : null}
          {location === null || cloud || (queued && pickup) ? null : placement === "local" ? (
            <span className="wrap-anywhere">
              {routeReason === null
                ? placementLabel("local", resolve)
                : `${placementLabel("local", resolve)} · ${routeReason}`}
            </span>
          ) : (
            <span>
              <AgentdTaskLocation location={location} />
            </span>
          )}
          {queued ? (
            <QueueWait
              created={task?.queuedSince ?? task?.created ?? task?.started ?? row.started}
              environmentId={environmentId}
            />
          ) : (finished && task?.started != null) || (live && (task !== null || error !== null)) ? (
            <TaskDuration
              started={task?.started ?? null}
              ended={task?.updated ?? null}
              live={live}
            />
          ) : null}
          {cloud && task?.note && githubRefusal === undefined ? (
            <span className="basis-full wrap-anywhere text-destructive">
              {reasonText(task.note)}
            </span>
          ) : null}
          {showBudget ? (
            <TaskBudgetBar task={task} finished={finished} elapsedMs={elapsedMs} />
          ) : null}
        </>
      }
      details={
        cloud ? (
          <AgentdCloudTaskDetails row={row} task={task} />
        ) : finished && task ? (
          <FinishedLocalTaskDetails task={task} />
        ) : null
      }
      notice={
        githubRefusal === undefined ? (
          task !== null && !cloud && isFailedStart(status, task) ? (
            <RefusedStartNotice row={status} task={task} environmentId={environmentId} />
          ) : null
        ) : (
          <CloudGitHubRefusal
            environmentId={environmentId}
            reason={githubRefusal}
            repository={task?.project ?? row.project ?? null}
          />
        )
      }
      action={
        !finished ? (
          <>
            {(queued || ((parked || refused) && row.state === "offered" && !row.workerRunning)) &&
            task?.startFolder &&
            parkAction === undefined &&
            task.queueBlock === undefined &&
            (parked || refused || worker === null) &&
            pickup !== "recipient" &&
            pickup !== "remote" ? (
              <StartQueuedTaskMenu
                id={row.id}
                environmentId={environmentId}
                cwd={task.startFolder}
                force={Boolean(parked)}
              />
            ) : null}
            {stuck && task.check !== null ? (
              <RecheckTaskButton id={row.id} environmentId={environmentId} />
            ) : null}
            {cloud ? <CloudTaskCostLink task={task} /> : null}
            <StopTaskButton id={row.id} title={title} environmentId={environmentId} />
          </>
        ) : cloud ? (
          <>
            {task?.cloud?.problem === "repository" ? (
              <GitHubAppMissing environmentId={environmentId} />
            ) : null}
            {canContinueLocally({ ...row, placement: task?.placement ?? row.placement }) ? (
              <ContinueLocallyButton id={row.id} environmentId={environmentId} />
            ) : null}
            <CloudTaskReviewActions row={row} task={task} environmentId={environmentId} />
            <CloudTaskCostLink task={task} />
          </>
        ) : null
      }
    >
      {error ? (
        <p className="text-destructive" role="alert">
          <T>
            Couldn&apos;t load task details: <Var>{error}</Var>
          </T>
        </p>
      ) : null}
      {!finished && !cloud && task?.startProblem !== undefined ? (
        <dl className="wrap-anywhere select-text">
          <dt className="font-medium">
            <T>Why it didn’t start</T>
          </dt>
          <dd className="whitespace-pre-wrap text-muted-foreground">{task.startProblem}</dd>
        </dl>
      ) : null}
      {approvals.length > 0 ? (
        <TaskApprovals approvals={approvals} environmentId={environmentId} />
      ) : null}
      {task &&
      !cloud &&
      !finished &&
      task.workerState === "blocked" &&
      task.startProblemCode === undefined ? (
        <TaskWaiting task={task} />
      ) : null}
      {showBudget ? (
        <TaskBudgetDetails task={task} elapsedMs={elapsedMs} showReport={!finished && !stuck} />
      ) : null}
      {stuck ? <StuckTaskDetails task={task} /> : null}
      {finished && task?.cloud?.problem === "repository" ? (
        <GitHubAppMissing
          environmentId={environmentId}
          repository={task.project ?? row.project ?? null}
        />
      ) : null}
      {finished ? (
        task ? (
          <FinishedTaskDetails task={task} />
        ) : error === null ? (
          <T>Loading task details…</T>
        ) : null
      ) : (
        <AgentdTaskOutput
          id={task?.hasLog || (task === null && !queued) ? row.id : null}
          environmentId={environmentId}
        />
      )}
    </BackgroundTaskCard>
  );
}
