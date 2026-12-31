import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { AgentdHandoffId, AgentdProgressEvent } from "@t3tools/contracts/agentd";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AgentdHandoffOffer } from "@t3tools/shared/agentdHandoffOffer";
import { isUntrustedProblem } from "@t3tools/shared/agentdThreadTask";
import { useNavigate } from "@tanstack/react-router";
import { msg, T, useGT, useMessages, Var, plural, part } from "gt-react";
import { BotIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { use, useEffect, useRef, useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { requestConfirmDialog } from "../../confirmDialog";
import { useNowMinute } from "../../hooks/useNowMinute";
import {
  agentdEnvironment,
  useAgentdApprovals,
  useAgentdCommands,
  useAgentdLiveTask,
  useAgentdTask,
  useAgentdTaskProgress,
  useAgentdTasks,
} from "../../lib/agentdState";
import { useThreadStructureValue } from "../../state/entities";
import { formatEnvironmentQueryError } from "../../state/query";
import { LiveDuration } from "../chat/ThreadDetailsBackgroundTasks";
import { DiffStatLabel } from "../chat/DiffStatLabel";
import { TimelineRowCtx, type TimelineRow } from "../chat/timelineRowContext";
import { Button } from "../ui/button";
import { useAmountsHidden, useReasonText } from "./amounts";
import { RecheckTaskButton, StopTaskButton } from "./AgentdBackgroundTaskRow";
import { useOpenBackgroundTask } from "./backgroundTaskReveal";
import {
  agentdTaskApprovals,
  finishedAgentdTaskLabel,
  isFinishedAgentdTask,
  queuedAgentdTaskWait,
  runningAgentdTaskLabel,
} from "./backgroundTasks.logic";
import { placementLine } from "./cloudRouting.logic";
import { CloudTaskReviewDialog } from "./CloudTaskReview";
import { ExternalLinkButton } from "./GitHubAppInstall";
import { InstallAgentHint, RefusedStartReason, RetryStartButton } from "./RefusedStart";
import { budgetWithoutDollars } from "./startTask.logic";
import { useTaskDirectory } from "./taskPlan";
import {
  adminLabel,
  latestProgress,
  memberLimitKind,
  threadTaskFailedCheck,
  progressLine,
  statusFromTask,
  threadTaskChanges,
  threadTaskFixes,
  threadTaskPhase,
  threadTaskPlacement,
  threadTaskProgressLine,
  threadTaskStartProblem,
  type ThreadTaskFix,
} from "./threadTaskCard.logic";
import { useCloudRouting } from "./useCloudRouting";

/** The card under the agent's handoff_offer, or Hand to a worker's notice, in a thread's timeline. */
export function ThreadTaskTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "agentd-task" }>;
}) {
  const ctx = use(TimelineRowCtx);
  if (ctx.threadRef === null) return null;
  return (
    <div className="min-w-0 px-1">
      <ThreadTaskCard
        threadRef={ctx.threadRef}
        offer={row.offer}
        canOperate={ctx.canOperateThread}
      />
    </div>
  );
}

const NO_WAITS: NonNullable<ThreadStructure["thread"]["agentdTaskWaits"]> = [];
/** Null until the thread is loaded, which is no word that a wait is over. */
const selectWaitingTasks = (structure: ThreadStructure | null) =>
  structure === null ? null : (structure.thread.agentdTaskWaits ?? NO_WAITS);

const FINAL_COST_READS_MS = [10_000, 90_000];

function money(amount: number) {
  return `US$${amount.toFixed(2)}`;
}

export function ThreadTaskCard({
  threadRef,
  offer,
  canOperate,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly offer: AgentdHandoffOffer;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const openBackgroundTask = useOpenBackgroundTask();
  const { environmentId } = threadRef;
  const id = offer.id as AgentdHandoffId;
  const rows = useAgentdTasks(environmentId).data;
  const listed = rows?.find((row) => row.id === id) ?? null;
  const { data: task, refresh } = useAgentdTask(id, environmentId);
  const status = listed ?? (task === null ? null : statusFromTask(task));
  const snapshot = JSON.stringify([
    listed?.state,
    listed?.updated,
    listed?.workerState,
    listed?.workerRunning,
    listed?.cloudState,
    listed?.cloudUsd,
    // A plan's total moves with its tasks, not with its own row.
    rows?.flatMap((row) => (task?.planTasks?.includes(row.id) ? [row.state, row.updated] : [])),
  ]);
  const lastSnapshot = useRef(snapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- verdict, cost and branch are read from Engine again when its list says the task moved
  useEffect(() => {
    if (lastSnapshot.current === snapshot) return;
    lastSnapshot.current = snapshot;
    refresh();
  }, [lastSnapshot, refresh, snapshot]);
  // A plan's last cost comes with its last task, whether or not its root was closed.
  const closed =
    (listed !== null && isFinishedAgentdTask(listed.state)) ||
    (task?.planTasks?.every((planTask) =>
      rows?.some((row) => row.id === planTask && isFinishedAgentdTask(row.state)),
    ) ??
      false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Engine prices a run's last request on a pass up to a minute after the task ends, and the list doesn't move for it
  useEffect(() => {
    if (!closed) return;
    const timers = FINAL_COST_READS_MS.map((delay) => setTimeout(refresh, delay));
    return () => timers.forEach(clearTimeout);
  }, [refresh, closed]);

  const routing = useCloudRouting(environmentId);
  // Engine stamps `created` on the host; the tick is UTC without its zone.
  const now = toServerClock(environmentId, Date.parse(`${useNowMinute()}Z`));
  const { data: approvals, refresh: refreshApprovals } = useAgentdApprovals(environmentId);
  const asked = agentdTaskApprovals(approvals ?? [], id).map((approval) => approval.id);
  // Approvals are read again only when Engine's task list changes, so the thread's mark goes first:
  // the ones read before it was cleared are answered, and only another adds a wait.
  const marks = useThreadStructureValue(threadRef, selectWaitingTasks);
  const mark = marks?.find((wait) => wait.id === id)?.reason ?? null;
  const markedApproval = mark === "approval";
  const [settled, setSettled] = useState({ markedApproval, ids: asked.slice(0, 0) });
  if (marks !== null && settled.markedApproval !== markedApproval)
    setSettled({ markedApproval, ids: markedApproval ? [] : asked });
  const approvalPending =
    markedApproval || asked.some((approval) => !settled.ids.includes(approval));
  const phase = threadTaskPhase(status, task, now, approvalPending);
  // The card's own reads say it waits and the thread does not: they can be from before its end.
  const unconfirmed = marks !== null && mark === null && phase === "waiting";
  const waitSnapshot = JSON.stringify([mark, unconfirmed]);
  const lastWaitSnapshot = useRef(JSON.stringify([mark, false]));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- approvals and the task are read from Engine again when the thread's mark changes or does not bear them out
  useEffect(() => {
    if (lastWaitSnapshot.current === waitSnapshot) return;
    lastWaitSnapshot.current = waitSnapshot;
    refresh();
    refreshApprovals();
  }, [lastWaitSnapshot, refresh, refreshApprovals, waitSnapshot]);
  const placement = threadTaskPlacement(offer, status, routing.route);
  const reason = placement?.reason ?? null;
  const member = offer.member === true || routing.route?.member === true;
  const startProblem = threadTaskStartProblem(task);
  const failedCheck = threadTaskFailedCheck(task?.verdict?.check);
  const branch = task?.branch ?? status?.branch ?? null;
  const [retryError, setRetryError] = useState<string | null>(null);
  const fixes = threadTaskFixes({
    phase,
    reason,
    member,
    offer,
    route: routing.route,
    startProblem,
    startProblemCode: task?.startProblemCode,
    retryError,
    check: task?.check ?? null,
    branch,
  });
  const untrusted = fixes.some((fix) => fix.kind === "trust-folder");
  // Time spent waiting for a worker, never shown as time spent working.
  const wait =
    phase === "not-started"
      ? queuedAgentdTaskWait(task?.created ?? null, now, resolve).label
      : null;
  const admin = member
    ? adminLabel(
        offer.adminName ?? routing.route?.admin?.name,
        offer.adminEmail ?? routing.route?.admin?.email,
      )
    : null;
  const memberKind = member ? memberLimitKind(reason) : null;
  const ended = phase === "ended";
  const stopped = phase === "stopped";
  // Engine may still hold an ended task open (a worker that exited): Stop closes it.
  const finished = status !== null && isFinishedAgentdTask(status.state);
  const amountsHidden = useAmountsHidden();
  const reasonText = useReasonText();
  const costUsd = amountsHidden
    ? null
    : (task?.cloud?.totalUsd ?? task?.costUsd ?? status?.cloudUsd ?? null);
  const planCostUsd = amountsHidden ? null : (task?.planCostUsd ?? null);
  const cap = amountsHidden ? budgetWithoutDollars(task?.budget) : task?.budget;
  const startedAt = Date.parse(task?.started ?? status?.started ?? "");
  const title = task?.title || task?.goal || status?.title || gt`Task handed to a worker`;
  const pullRequest = task?.cloud?.pullRequest?.url ?? null;
  const { cwd } = useTaskDirectory(threadRef);
  const [reviewing, setReviewing] = useState(false);
  const changes = threadTaskChanges(phase, task);

  // A running cloud task is read again every few seconds while its card shows, for Engine's latest step.
  const live = useAgentdLiveTask(!ended && status?.runsOn === "cloud" ? id : null, environmentId);
  const known = latestProgress(live.data?.progress, task?.progress);
  const [showProgress, setShowProgress] = useState(false);
  const steps = useAgentdTaskProgress(showProgress && known !== null ? id : null, environmentId);
  const events = steps.data?.events ?? [];
  const progress = threadTaskProgressLine(phase, latestProgress(known, events.at(-1)), resolve);

  return (
    <section
      aria-label={gt`Task handed to a worker`}
      data-agentd-task={id}
      data-phase={phase}
      className="flex min-w-0 items-start gap-2 rounded-lg border border-border/60 bg-muted/30 p-2.5 text-xs outline-none focus:border-ring focus:ring-1 focus:ring-inset focus:ring-ring"
    >
      <BotIcon aria-hidden className="mt-1 size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{title}</p>
            <p className="text-muted-foreground">
              {placement === null ? (
                <T>Waiting for LibraOS Engine to place it</T>
              ) : (
                placementLine(placement, {}, resolve)
              )}
              {cap ? (
                <>
                  {" · "}
                  <T>
                    cap <Var>{cap}</Var>
                  </T>
                </>
              ) : null}
            </p>
          </div>
          {!finished && canOperate ? (
            <StopTaskButton id={id} title={title} environmentId={environmentId} cancel />
          ) : null}
        </div>

        <p className="flex flex-wrap gap-x-2 text-muted-foreground" data-testid="thread-task-state">
          <span>
            {status === null || phase === "starting"
              ? gt`Starting…`
              : finished
                ? finishedAgentdTaskLabel(
                    status.state,
                    task?.verdict ?? null,
                    resolve,
                    task?.planTasks !== undefined,
                  )
                : stopped
                  ? failedCheck === null
                    ? gt`Worker stopped`
                    : gt`Check failed`
                  : phase === "not-started"
                    ? untrusted
                      ? gt`Needs attention`
                      : gt`Not started`
                    : ended && status.runsOn === "cloud"
                      ? gt`Cloud job ended: ${{ state: status.cloudState ?? "" }}`
                      : phase === "waiting"
                        ? resolve(msg("Waiting for a person"))
                        : runningAgentdTaskLabel(status, task?.budgetState ?? null, resolve)}
          </span>
          {wait === null ? null : <span>{wait}</span>}
          {!ended && !stopped && phase !== "not-started" && Number.isFinite(startedAt) ? (
            <LiveDuration startedAt={startedAt} />
          ) : null}
          {costUsd !== null ? <span>{money(costUsd)}</span> : null}
          {planCostUsd !== null ? (
            <span>
              <T>
                Plan total <Var>{money(planCostUsd)}</Var>
              </T>
            </span>
          ) : null}
          {ended && task?.verdict?.check && task.planTasks === undefined ? (
            <span>
              <T>
                check <Var>{task.verdict.check}</Var>
              </T>
            </span>
          ) : null}
          {(ended || stopped) && branch ? <span className="font-mono">{branch}</span> : null}
        </p>

        {progress !== null ? (
          <p className="truncate text-muted-foreground" data-testid="thread-task-progress">
            {progress}
          </p>
        ) : null}
        {known !== null ? (
          <div className="space-y-1">
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={showProgress}
              onClick={() => setShowProgress((shown) => !shown)}
            >
              {showProgress ? <ChevronDownIcon aria-hidden /> : <ChevronRightIcon aria-hidden />}
              {showProgress ? <T>Hide progress</T> : <T>Show progress</T>}
            </Button>
            {showProgress ? (
              steps.error !== null ? (
                <p role="alert" className="wrap-anywhere text-destructive">
                  {steps.error}
                </p>
              ) : (
                <TaskProgressList events={events} />
              )
            ) : null}
          </div>
        ) : null}

        {phase === "not-started" ? (
          <p className="text-warning-foreground" data-testid="thread-task-refused">
            <RefusedStartReason
              environmentId={environmentId}
              code={untrusted ? "folder_not_trusted" : task?.startProblemCode}
              worker={task?.workerTool ?? null}
            />
          </p>
        ) : null}
        {stopped && (failedCheck ?? startProblem) ? (
          <p className="wrap-anywhere text-warning-foreground" data-testid="thread-task-check">
            {failedCheck ??
              (task?.startProblemCode !== undefined || isUntrustedProblem(startProblem) ? (
                <RefusedStartReason
                  environmentId={environmentId}
                  code={task?.startProblemCode ?? "folder_not_trusted"}
                  worker={task?.workerTool ?? null}
                />
              ) : (
                reasonText(startProblem ?? "")
              ))}
          </p>
        ) : null}
        {phase === "waiting" && task?.waitingFor ? (
          <p className="wrap-anywhere text-warning-foreground">{task.waitingFor}</p>
        ) : null}

        {memberKind !== null ? (
          <p className="text-muted-foreground" data-testid="thread-task-member">
            {memberKind === "member_limit" ? (
              admin === null ? (
                <T>
                  Your own limit on the team’s Cloud Workers allowance is reached. Ask your team
                  admin to raise it. This task runs on this machine.
                </T>
              ) : (
                <T>
                  Your own limit on the team’s Cloud Workers allowance is reached. Ask your team
                  admin, <Var>{admin}</Var>, to raise it. This task runs on this machine.
                </T>
              )
            ) : admin === null ? (
              <T>
                Your team’s Cloud Workers allowance is used up. Ask your team admin to raise it.
                This task runs on this machine.
              </T>
            ) : (
              <T>
                Your team’s Cloud Workers allowance is used up. Ask your team admin,{" "}
                <Var>{admin}</Var>, to raise it. This task runs on this machine.
              </T>
            )}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-1.5">
          {changes !== null ? (
            <Button
              size="xs"
              variant="outline"
              disabled={cwd === null}
              aria-label={gt`Review changes: ${{ additions: changes.additions }} additions, ${{ deletions: changes.deletions }} deletions in ${plural({ count: changes.files }, { one: part`${{ count: changes.files }} file`, other: part`${{ count: changes.files }} files` })}`}
              onClick={() => setReviewing(true)}
            >
              <DiffStatLabel
                additions={changes.additions}
                deletions={changes.deletions}
                layout="inline"
              />
              <span aria-hidden>
                {gt`· ${plural({ count: changes.files }, { one: part`${{ count: changes.files }} file`, other: part`${{ count: changes.files }} files` })}`}
              </span>
            </Button>
          ) : null}
          {reviewing && cwd !== null ? (
            <CloudTaskReviewDialog
              id={id}
              branch={branch}
              cwd={cwd}
              environmentId={environmentId}
              onClose={() => setReviewing(false)}
            />
          ) : null}
          {ended && pullRequest ? (
            <ExternalLinkButton href={pullRequest}>
              <T>Open PR</T>
            </ExternalLinkButton>
          ) : null}
          {ended && branch && canOperate ? (
            <PullToLocalButton threadRef={threadRef} id={id} />
          ) : null}
          {ended && branch && canOperate ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() =>
                useComposerDraftStore
                  .getState()
                  .setPrompt(threadRef, gt`Continue task ${{ id }} on its branch ${{ branch }}: `)
              }
            >
              <T>Continue</T>
            </Button>
          ) : null}
          {canOperate
            ? fixes.map((fix) => (
                <FixButton
                  key={fix.kind}
                  fix={fix}
                  threadRef={threadRef}
                  id={id}
                  worker={task?.workerTool ?? null}
                  onRetryError={setRetryError}
                />
              ))
            : null}
          <Button size="xs" variant="ghost" onClick={() => openBackgroundTask(threadRef, { id })}>
            <T>Details</T>
          </Button>
        </div>
      </div>
    </section>
  );
}

/** The run's last steps, newest at the bottom, kept in view unless the person scrolled up. */
function TaskProgressList({ events }: { readonly events: ReadonlyArray<AgentdProgressEvent> }) {
  const gt = useGT();
  const resolve = useMessages();
  const list = useRef<HTMLOListElement>(null);
  const pinned = useRef(true);
  const newest = events.at(-1)?.seq ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the list's DOM node to a step Engine just added
  useEffect(() => {
    const node = list.current;
    if (newest === null || node === null || !pinned.current) return;
    node.scrollTop = node.scrollHeight;
  }, [newest]);
  if (events.length === 0) {
    return (
      <p className="text-muted-foreground">
        <T>No progress yet.</T>
      </p>
    );
  }
  return (
    <ol
      ref={list}
      aria-label={gt`Task progress`}
      onScroll={(event) => {
        const node = event.currentTarget;
        pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8;
      }}
      className="max-h-40 space-y-0.5 overflow-y-auto rounded-md border border-border/60 bg-background/60 p-1.5 font-mono"
    >
      {events.map((event) => (
        <li key={event.seq} className="wrap-anywhere">
          {progressLine(event, resolve)}
        </li>
      ))}
    </ol>
  );
}

function FixButton({
  fix,
  threadRef,
  id,
  worker,
  onRetryError,
}: {
  readonly fix: ThreadTaskFix;
  readonly threadRef: ScopedThreadRef;
  readonly id: AgentdHandoffId;
  readonly worker: string | null;
  readonly onRetryError: (error: string | null) => void;
}) {
  const navigate = useNavigate();
  switch (fix.kind) {
    case "upgrade":
      return (
        <ExternalLinkButton href={fix.url}>
          <T>Upgrade</T>
        </ExternalLinkButton>
      );
    case "buy-credits":
      return fix.url === null ? (
        <Button size="xs" variant="outline" onClick={() => void navigate({ to: "/agentd" })}>
          <T>Buy credits</T>
        </Button>
      ) : (
        <ExternalLinkButton href={fix.url}>
          <T>Buy credits</T>
        </ExternalLinkButton>
      );
    case "overage":
      return (
        <ExternalLinkButton href={fix.url}>
          <T>Turn on overage</T>
        </ExternalLinkButton>
      );
    case "set-up-cloud":
      return (
        <Button size="xs" variant="outline" onClick={() => void navigate({ to: "/agentd" })}>
          <T>Set up Cloud Workers</T>
        </Button>
      );
    case "install-agent":
      return <InstallAgentHint />;
    case "trust-folder":
      return (
        <RetryStartButton
          environmentId={threadRef.environmentId}
          id={id}
          worker={worker}
          trust
          onError={onRetryError}
        />
      );
    case "retry":
      return (
        <RetryStartButton
          environmentId={threadRef.environmentId}
          id={id}
          worker={worker}
          onError={onRetryError}
        />
      );
    case "recheck":
      return <RecheckTaskButton id={id} environmentId={threadRef.environmentId} />;
    case "pull":
      return <PullToLocalButton threadRef={threadRef} id={id} />;
  }
}

/**
 * Brings the task's branch into the thread's checkout, asking first over uncommitted work. An
 * uploaded task's changes are applied onto the working tree instead; Check out the branch is the
 * alternative for a branch that is in the checkout, and is offered when applying conflicts.
 */
function PullToLocalButton({
  threadRef,
  id,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly id: AgentdHandoffId;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const { environmentId } = threadRef;
  const canPull = useAtomValue(agentdEnvironment.pullTaskBranch.permissionAtom(environmentId));
  const { pullTaskBranch } = useAgentdCommands();
  const { cwd } = useTaskDirectory(threadRef);
  const inCheckout = useAgentdTask(id, environmentId).data?.resultLocation === "checkout";
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [offerCheckout, setOfferCheckout] = useState(false);
  if (!canPull || cwd === null) return null;

  const pull = async (overUncommitted: boolean): Promise<void> => {
    setPending(true);
    setMessage(null);
    setOfferCheckout(false);
    const result = await pullTaskBranch({ environmentId, input: { id, cwd, overUncommitted } });
    setPending(false);
    if (result._tag === "Failure") {
      setMessage(formatEnvironmentQueryError(result.cause, resolve));
      return;
    }
    const { outcome, conflicts } = result.value;
    const branch = result.value.branch ?? "";
    switch (outcome) {
      case "uncommitted": {
        const confirmed = await requestConfirmDialog(
          gt`This checkout has uncommitted changes. Bring in ${{ branch }} anyway? Only a fast-forward is tried, so your changes stay as they are.`,
        );
        if (confirmed === true) return pull(true);
        return;
      }
      case "merged":
        setMessage(gt`${{ branch }} is in this checkout now.`);
        return;
      case "applied":
        setMessage(
          gt`The task’s changes are in this checkout now, uncommitted. Your branch and your own changes are as they were.`,
        );
        return;
      case "current":
      case "checked-out":
        setMessage(gt`This checkout already has ${{ branch }}.`);
        return;
      case "conflict":
        // Only applying an uploaded task's changes names conflicts: its branch is here to check out.
        if (conflicts === undefined) {
          setMessage(
            gt`${{ branch }} could not be brought in without a conflict; merge it by hand.`,
          );
          return;
        }
        setOfferCheckout(true);
        setMessage(
          conflicts.length === 0
            ? gt`Nothing was applied: the task’s changes conflict with this checkout.`
            : gt`Nothing was applied: ${plural({ count: conflicts.length }, { one: part`${{ files: conflicts.join(", ") }} conflicts`, other: part`${{ files: conflicts.join(", ") }} conflict` })} with your changes.`,
        );
        return;
      case "no-branch":
        setMessage(gt`This task has no branch to bring in.`);
        return;
    }
  };

  const checkout = async (): Promise<void> => {
    setPending(true);
    setMessage(null);
    const result = await pullTaskBranch({
      environmentId,
      input: { id, cwd, overUncommitted: false, checkout: true },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setMessage(formatEnvironmentQueryError(result.cause, resolve));
      return;
    }
    const branch = result.value.branch ?? "";
    switch (result.value.outcome) {
      case "checked-out":
      case "current":
        setOfferCheckout(false);
        setMessage(gt`${{ branch }} is checked out in this checkout now.`);
        return;
      case "uncommitted":
        setMessage(
          gt`This checkout has uncommitted changes. Commit or stash them, then check out ${{ branch }}.`,
        );
        return;
      case "conflict":
        setMessage(
          gt`${{ branch }} would replace files this checkout ignores; check it out by hand.`,
        );
        return;
      case "no-branch":
        setMessage(gt`This task has no branch to bring in.`);
        return;
    }
  };

  return (
    <>
      <Button size="xs" variant="outline" disabled={pending} onClick={() => void pull(false)}>
        <T>Pull to local</T>
      </Button>
      {message ? (
        <span role="status" className="wrap-anywhere text-muted-foreground">
          {message}
        </span>
      ) : null}
      {inCheckout || offerCheckout ? (
        <Button size="xs" variant="outline" disabled={pending} onClick={() => void checkout()}>
          <T>Check out the branch</T>
        </Button>
      ) : null}
    </>
  );
}
