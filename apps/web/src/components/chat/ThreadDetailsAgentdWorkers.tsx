import {
  type AgentdApproval,
  type AgentdTaskRow,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, Var, useGT, plural, part } from "gt-react";
import { BotIcon, ListIcon, UserPlusIcon } from "lucide-react";
import { useId } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useAgentdApprovals, useAgentdTasks } from "../../lib/agentdState";
import { buildThreadRouteParams } from "../../threadRoutes";
import { cn } from "../../lib/utils";
import { AgentdApprovalAnswer } from "../agentd/AgentdApprovalAnswer";
import { groupWorkerActivity } from "../agentd/AgentdPage.logic";
import { agentdTaskLink, agentdTasksNeedingApproval } from "../agentd/backgroundTasks.logic";
import { openStartTaskDialog, useCanStartTask } from "../agentd/StartTaskDialog";
import { useCloudRouting } from "../agentd/useCloudRouting";
import { useSshTargets } from "../agentd/sshHosts";
import { LiveDuration } from "./ThreadDetailsBackgroundTasks";
import { ThreadDetailsControl } from "./ThreadDetailsControl";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "./threadDetailsPanelStyles";
import { openBackgroundTasks } from "./useRightPanelActions";

const MAX_WORKERS = 5;

function WorkerRow(props: { row: AgentdTaskRow; needsApproval: boolean; onOpen: () => void }) {
  const { row, needsApproval, onOpen } = props;
  const gt = useGT();
  const blocked = row.workerState === "blocked";
  const startedAt = Date.parse(row.started ?? "");
  const who = [
    row.workerTool,
    row.sshHost !== undefined
      ? gt`SSH host ${{ name: row.sshHost }}`
      : row.runsOn === "local"
        ? null
        : row.workerName,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <ThreadDetailsControl onClick={onOpen} multiline>
      <span
        aria-hidden
        className={cn(
          "mt-1.5 size-1.5 shrink-0 self-start rounded-full",
          blocked || needsApproval ? "bg-warning" : "bg-success",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{row.title || row.id}</span>
        <span className="block truncate text-2xs text-muted-foreground">
          {who ? `${who} · ` : null}
          {needsApproval ? (
            <T>Needs approval</T>
          ) : blocked ? (
            <T>Waiting for input</T>
          ) : (
            <T>Running</T>
          )}
        </span>
      </span>
      {Number.isFinite(startedAt) ? (
        <span className="shrink-0 self-start text-2xs text-muted-foreground tabular-nums">
          <LiveDuration startedAt={startedAt} />
        </span>
      ) : null}
    </ThreadDetailsControl>
  );
}

// Answered here, beside the worker, so a person never has to open the task card to unblock it.
function PendingApprovals(props: {
  readonly approvals: readonly AgentdApproval[];
  readonly environmentId: EnvironmentId;
}) {
  return (
    <ul className="mb-1 space-y-2 px-2.5 ps-6 text-xs">
      {props.approvals.map((approval) => (
        <li key={approval.id} className="space-y-1.5 wrap-anywhere select-text">
          <p className="whitespace-pre-wrap">{approval.text}</p>
          <AgentdApprovalAnswer id={approval.id} environmentId={props.environmentId} />
        </li>
      ))}
    </ul>
  );
}

/** Every agentd worker running now, on this machine, the team and the cloud. */
export function ThreadDetailsAgentdWorkers({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const headingId = useId();
  const navigate = useNavigate();
  const { data: tasks, failure } = useAgentdTasks(threadRef.environmentId);
  const keptHere = useClientSettings((settings) => settings.agentdRunTasksOn);
  const routing = useCloudRouting(threadRef.environmentId);
  // With routing the account's Run tasks on decides, as it does for the chat's own hand-offs.
  const runTasksOn = routing.missingScope
    ? "local"
    : routing.mode === "routing"
      ? routing.route?.setting === "auto"
        ? "cloud"
        : "local"
      : keptHere;
  // Settings' SSH host is Hand to a worker's alone: the chat's own hand-offs follow Run tasks on.
  // Until the host is listed and allowed, Hand to a worker starts tasks on this machine.
  const ssh = useSshTargets(threadRef.environmentId);
  const canStartTask = useCanStartTask(threadRef.environmentId);
  const activity = groupWorkerActivity(tasks ?? [], []);
  const running = [
    ...activity.local,
    ...activity.team.flatMap((node) => node.tasks),
    ...activity.cloud,
  ];
  const approvals = useAgentdApprovals(threadRef.environmentId).data ?? [];
  const needsApproval = agentdTasksNeedingApproval(running, approvals);
  const workers = [
    ...running.filter((row) => needsApproval.has(row.id)),
    ...running.filter((row) => !needsApproval.has(row.id)),
  ];
  const shown = workers.slice(0, MAX_WORKERS);
  const shownIds = new Set(shown.map((row) => row.id));
  const otherApprovals = approvals.filter(
    (approval) => approval.handoff === null || !shownIds.has(approval.handoff),
  );
  const pendingCount = needsApproval.size + otherApprovals.length;

  const openWorker = (row: AgentdTaskRow) => {
    openBackgroundTasks(threadRef);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      ...agentdTaskLink(row.id),
      replace: true,
    });
  };

  return (
    <ThreadDetailsSection
      headingId={headingId}
      title={gt`LibraOS Engine workers`}
      showHeading={false}
    >
      <div>
        <h3 className="mb-1 px-2.5 text-2xs font-medium text-muted-foreground">
          <button
            type="button"
            className="min-h-8 cursor-pointer rounded-sm hover:text-foreground focus-visible:outline-ring"
            onClick={() => void navigate({ to: "/agentd" })}
          >
            <T>LibraOS Engine workers</T>
          </button>
          <span className="ms-1.5 font-normal">
            {runTasksOn === "cloud" ? <T>cloud</T> : <T>this machine</T>}
          </span>
          {pendingCount > 0 ? (
            <span className="ms-1.5 font-normal text-warning">
              {gt`${plural({ count: pendingCount }, { one: part`${{ count: pendingCount }} needs approval`, other: part`${{ count: pendingCount }} need approval` })}`}
            </span>
          ) : null}
        </h3>
        {shown.map((row) => (
          <div key={row.id}>
            <WorkerRow
              row={row}
              needsApproval={needsApproval.has(row.id)}
              onOpen={() => openWorker(row)}
            />
            {needsApproval.has(row.id) ? (
              <PendingApprovals
                approvals={approvals.filter((approval) => approval.handoff === row.id)}
                environmentId={threadRef.environmentId}
              />
            ) : null}
          </div>
        ))}
        {otherApprovals.length > 0 ? (
          <div>
            <p className="px-2.5 pt-1 text-2xs font-medium text-muted-foreground">
              <T>Other tasks waiting for your approval</T>
            </p>
            <PendingApprovals approvals={otherApprovals} environmentId={threadRef.environmentId} />
          </div>
        ) : null}
        {failure !== null ? (
          <div className="px-2.5 text-xs text-muted-foreground">
            {failure._tag === "AgentdNotFoundError" ? (
              <T>LibraOS Engine was not found.</T>
            ) : (
              <T>LibraOS Engine tasks are unavailable.</T>
            )}
          </div>
        ) : tasks === null ? null : workers.length === 0 ? (
          <ThreadDetailsControl tone="muted" onClick={() => void navigate({ to: "/agentd" })}>
            <BotIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <T>No workers running</T>
          </ThreadDetailsControl>
        ) : workers.length > MAX_WORKERS ? (
          <ThreadDetailsControl tone="muted" onClick={() => void navigate({ to: "/agentd" })}>
            <ListIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <T>
              <Var>{workers.length - MAX_WORKERS}</Var> more
            </T>
          </ThreadDetailsControl>
        ) : null}
        {canStartTask ? (
          <ThreadDetailsControl onClick={() => openStartTaskDialog(threadRef)}>
            <UserPlusIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
            <T>Hand to a worker</T>
            {ssh.chosen !== null ? (
              <span className="ms-1.5 text-muted-foreground">
                <T>
                  SSH host <Var>{ssh.chosen.name}</Var>
                </T>
              </span>
            ) : ssh.wanted !== null && runTasksOn === "cloud" ? (
              <span className="ms-1.5 text-muted-foreground">
                <T>this machine</T>
              </span>
            ) : null}
          </ThreadDetailsControl>
        ) : null}
      </div>
    </ThreadDetailsSection>
  );
}
