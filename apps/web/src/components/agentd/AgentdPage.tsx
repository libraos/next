import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  AgentdHandoffId,
  AgentdNotFoundError,
  type AgentdTaskRow,
} from "@t3tools/contracts/agentd";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import {
  useAgentdApprovals,
  useAgentdCloudAccount,
  useAgentdInbox,
  useAgentdPeople,
  useAgentdStatus,
  useAgentdTask,
  useAgentdTasks,
} from "../../lib/agentdState";
import { useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { buildThreadRouteParams } from "../../threadRoutes";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { openBackgroundTasks } from "../chat/useRightPanelActions";
import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { AgentdNeedsYou, AgentdRead, AgentdSection, AgentdStatusDetails } from "./AgentdPageReads";
import { TaskWaiting } from "./WorkerPermissionMode";
import { AgentdCloudSummary } from "./AgentdPageCloud";
import { AgentdPageWorkers } from "./AgentdPageWorkers";
import { openAgentdSetupDialog, useCanSetUpAgentd } from "./AgentdSetupDialog";
import { AgentdTeamNodeSwitch } from "./AgentdTeamNodeSwitch";
import { shownAgentdTask } from "./AgentdPage.logic";
import { agentdTaskIdFromHash, agentdTaskLink } from "./backgroundTasks.logic";
import { CloudGitHubRefusal } from "./CloudGitHubAccess";
import { CloudTaskCostLink } from "./CloudTaskCost";

const isHandoffId = Schema.is(AgentdHandoffId);
const isAgentdNotFoundError = Schema.is(AgentdNotFoundError);

export function AgentdPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const status = useAgentdStatus(environmentId);
  const canSetUp = useCanSetUpAgentd(environmentId);
  const notFound = isAgentdNotFoundError(status.failure) ? status.failure : null;
  const activeEnvironmentId = status.data?.setUp && notFound === null ? environmentId : null;
  const tasks = useAgentdTasks(activeEnvironmentId);
  const people = useAgentdPeople(activeEnvironmentId, true);
  const approvals = useAgentdApprovals(activeEnvironmentId);
  const inbox = useAgentdInbox(activeEnvironmentId);
  const threads = useVisibleThreadShells(activeEnvironmentId !== null);
  const [selectedTask, setSelectedTask] = useState<{
    id: AgentdHandoffId;
    environmentId: NonNullable<typeof environmentId>;
  } | null>(null);
  // A link to #agentd-task-<id> (an automation's run in Settings) opens that task here.
  const hashId = useLocation({ select: (location) => agentdTaskIdFromHash(location.hash) });
  const linkedId = hashId !== null && isHandoffId(hashId) ? hashId : null;
  const shownTask = shownAgentdTask(linkedId, selectedTask, activeEnvironmentId);
  // A task linked by the hash shows until the hash goes, so picking another one clears it.
  const pickTask = (id: AgentdHandoffId, inEnvironment: NonNullable<typeof environmentId>) => {
    setSelectedTask({ id, environmentId: inEnvironment });
    if (linkedId !== null) void navigate({ to: "/agentd", replace: true });
  };
  const task = useAgentdTask(shownTask?.id ?? null, shownTask?.environmentId ?? null);
  const cloudAccount = useAgentdCloudAccount(activeEnvironmentId);

  const refresh = () => {
    status.refresh();
    tasks.refresh();
    people.refresh();
    approvals.refresh();
    inbox.refresh();
    task.refresh();
    cloudAccount.refresh();
  };

  const openTask = (row: AgentdTaskRow) => {
    if (activeEnvironmentId === null || !isHandoffId(row.id)) return;
    const previous = getAppModalReturnThreadTarget();
    const thread = threads.find(
      (candidate) =>
        candidate.environmentId === activeEnvironmentId && candidate.archivedAt === null,
    );
    const threadRef =
      previous?.kind === "server" && previous.threadRef.environmentId === activeEnvironmentId
        ? previous.threadRef
        : thread
          ? scopeThreadRef(thread.environmentId, thread.id)
          : null;
    if (threadRef === null) {
      pickTask(row.id, activeEnvironmentId);
      return;
    }
    openBackgroundTasks(threadRef);
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      ...agentdTaskLink(row.id),
      replace: true,
    });
  };

  const openTaskId = (id: string) => {
    const row = tasks.data?.find((candidate) => candidate.id === id);
    if (row) openTask(row);
    else if (activeEnvironmentId !== null && isHandoffId(id)) {
      pickTask(id, activeEnvironmentId);
    }
  };

  return (
    <AppRouteModal label={gt`LibraOS Engine`}>
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-3 sm:px-7">
        <h1 className="text-lg font-semibold">
          <T>LibraOS Engine</T>
        </h1>
        <div className="flex items-center gap-2">
          {canRead ? (
            <Button size="sm" variant="outline" onClick={refresh}>
              <RefreshCwIcon />
              <T>Refresh</T>
            </Button>
          ) : null}
          <AppRouteModalClose />
        </div>
      </header>
      <div className="min-h-0 grow overflow-y-auto scrollbar-gutter-both">
        <div className="mx-auto grid max-w-4xl gap-4 p-5 sm:p-7">
          {shownTask !== null ? (
            <AgentdSection id="agentd-task" title={<T>Background task</T>}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setSelectedTask(null);
                  if (linkedId !== null) void navigate({ to: "/agentd", replace: true });
                }}
              >
                <T>Back to LibraOS Engine</T>
              </Button>
              <AgentdRead query={task}>
                {(data) => (
                  <div className="space-y-2 text-sm">
                    <p className="font-medium">{data.title || data.id}</p>
                    {data.goal && data.goal !== data.title ? (
                      <p className="whitespace-pre-wrap break-words">{data.goal}</p>
                    ) : null}
                    <p className="text-muted-foreground">{data.workerState ?? data.state}</p>
                    <CloudTaskCostLink task={data} />
                    {data.workerState === "blocked" && data.startProblemCode === undefined ? (
                      <TaskWaiting task={data} />
                    ) : null}
                    {data.cloud?.githubRefusal ? (
                      <CloudGitHubRefusal
                        environmentId={shownTask.environmentId}
                        reason={data.cloud.githubRefusal}
                        repository={data.project}
                      />
                    ) : data.note ? (
                      <p className="whitespace-pre-wrap break-words">{data.note}</p>
                    ) : null}
                    <p className="text-muted-foreground">
                      <T>Open a session to view this task in Background tasks.</T>
                    </p>
                  </div>
                )}
              </AgentdRead>
            </AgentdSection>
          ) : (
            <>
              <AgentdSection id="agentd-status" title={<T>Status</T>}>
                {environmentId === null ? (
                  <p className="text-sm text-muted-foreground">
                    <T>No environment is connected.</T>
                  </p>
                ) : !canRead ? (
                  <p className="text-sm text-muted-foreground">
                    <T>LibraOS Engine status requires read access to this environment.</T>
                  </p>
                ) : notFound !== null ? (
                  <Alert variant="warning">
                    <AlertTitle>
                      <T>LibraOS Engine not found</T>
                    </AlertTitle>
                    <AlertDescription>
                      <p>{notFound.message}</p>
                      {notFound.bundled ? (
                        <p>
                          <T>
                            LibraOS Next carries its own LibraOS Engine, and it could not be run.
                            Reinstall LibraOS Next to restore it.
                          </T>
                        </p>
                      ) : (
                        <p>
                          <T>
                            Follow the{" "}
                            <a
                              className="underline"
                              href="https://github.com/libraos/engine#installation"
                              target="_blank"
                              rel="noreferrer"
                            >
                              LibraOS Engine install guide
                            </a>
                            , then make sure the binary is on <code>PATH</code> on this environment.
                          </T>
                        </p>
                      )}
                    </AlertDescription>
                  </Alert>
                ) : (
                  <AgentdRead query={status}>
                    {(data) => (
                      <AgentdStatusDetails
                        status={data}
                        environmentId={environmentId}
                        onRepaired={status.refresh}
                        onSetUp={
                          canSetUp && environmentId !== null
                            ? () => openAgentdSetupDialog(environmentId)
                            : undefined
                        }
                        team={
                          activeEnvironmentId !== null ? (
                            <AgentdTeamNodeSwitch
                              environmentId={activeEnvironmentId}
                              openTask={openTaskId}
                            />
                          ) : null
                        }
                      />
                    )}
                  </AgentdRead>
                )}
              </AgentdSection>
              {activeEnvironmentId !== null ? (
                <>
                  <AgentdSection id="agentd-needs-you" title={<T>Needs you</T>}>
                    <AgentdNeedsYou
                      environmentId={activeEnvironmentId}
                      approvals={approvals}
                      inbox={inbox}
                    />
                  </AgentdSection>
                  <AgentdSection id="agentd-workers" title={<T>Workers</T>}>
                    <AgentdPageWorkers tasks={tasks} people={people} open={openTask} />
                  </AgentdSection>
                  <p className="text-sm text-muted-foreground">
                    <T>
                      Cloud workspaces are listed under{" "}
                      <Link className="underline" to="/machines">
                        Machines
                      </Link>
                      .
                    </T>
                  </p>
                  <AgentdSection id="agentd-cloud" title={<T>Cloud Workers</T>}>
                    <AgentdCloudSummary environmentId={activeEnvironmentId} />
                  </AgentdSection>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
    </AppRouteModal>
  );
}
