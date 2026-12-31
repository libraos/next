import type {
  AgentdTask,
  AgentdTaskRow,
  AgentdTaskVerdict,
  AgentdWorkspaceTasks,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { isFailedCheck } from "@t3tools/shared/agentdThreadTask";
import { useEffect, useId, useState } from "react";

import { useAgentdWorkspaceTask, useAgentdWorkspaceTasks } from "../../lib/agentdState";
import { Badge } from "../ui/badge";
import { useAmountsHidden, useReasonText } from "./amounts";
import { TaskBranch } from "./BackgroundTaskCard";
import { WorkspaceError } from "./AgentdWorkspaceAccess";
import {
  finishedAgentdTaskLabel,
  isFinishedAgentdTask,
  runningAgentdTaskLabel,
} from "./backgroundTasks.logic";

const POLL_MS = 5_000;

/** The workspaces that reported tasks; the pane says nothing of "no tasks" while there are some. */
export function useWorkspacesWithTasks(environmentId: EnvironmentId) {
  const query = useAgentdWorkspaceTasks(environmentId);
  return {
    query,
    workspaces: (query.data ?? []).filter((workspace) => workspace.tasks.length > 0),
  };
}

/**
 * Tasks in each workspace, as its Engine last answered: rows are data from a machine tasks run in,
 * shown as text. A saved or unreachable workspace keeps its last read and says so.
 */
export function WorkspaceTasksSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const { query, workspaces } = useWorkspacesWithTasks(environmentId);
  const refresh = query.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tasks inside a workspace change on their own; poll Engine's cached view.
  useEffect(() => {
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
  if (workspaces.length === 0) return null;
  return (
    <>
      {workspaces.map((workspace) => (
        <WorkspaceTasks key={workspace.name} environmentId={environmentId} workspace={workspace} />
      ))}
    </>
  );
}

function WorkspaceTasks({
  environmentId,
  workspace,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspace: AgentdWorkspaceTasks;
}) {
  const open = workspace.tasks.filter((task) => !isFinishedAgentdTask(task.state));
  const finished = workspace.tasks.filter((task) => isFinishedAgentdTask(task.state));
  return (
    <section className="space-y-2" aria-label={workspace.name}>
      <h2 className="text-xs font-medium text-muted-foreground">
        <T>
          In workspace <Var>{workspace.name}</Var>
        </T>
      </h2>
      {workspace.reachable ? null : (
        <p className="text-xs text-muted-foreground" role="status">
          <T>The workspace is saved or can’t be reached. These are the tasks it last reported.</T>
        </p>
      )}
      <ul className="space-y-1.5">
        {[...open, ...finished].map((task) => (
          <WorkspaceTask
            key={task.id}
            environmentId={environmentId}
            workspace={workspace.name}
            task={task}
          />
        ))}
      </ul>
    </section>
  );
}

function WorkspaceTask({
  environmentId,
  workspace,
  task,
}: {
  readonly environmentId: EnvironmentId;
  readonly workspace: string;
  readonly task: AgentdTaskRow;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return (
    <li className="rounded-md border border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-start"
        onClick={() => setOpen((now) => !now)}
      >
        <ChevronRightIcon
          aria-hidden
          className={open ? "size-3.5 shrink-0 rotate-90" : "size-3.5 shrink-0"}
        />
        <span className="min-w-0 flex-1 truncate">{task.title || task.id}</span>
        {task.workerRunning ? (
          <Badge variant="outline">
            <T>Running</T>
          </Badge>
        ) : (
          <Badge variant="outline">{task.state}</Badge>
        )}
      </button>
      {open ? (
        <WorkspaceTaskDetails
          id={detailsId}
          environmentId={environmentId}
          workspace={workspace}
          row={task}
        />
      ) : null}
    </li>
  );
}

/** `workspace task NAME ID --json`, read while the row is open. */
function WorkspaceTaskDetails({
  id,
  environmentId,
  workspace,
  row,
}: {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly workspace: string;
  readonly row: AgentdTaskRow;
}) {
  const query = useAgentdWorkspaceTask(environmentId, { name: workspace, id: row.id });
  const refresh = query.refresh;
  const answer = query.data;
  const settled =
    answer?.kind === "task" && answer.task !== null && isFinishedAgentdTask(answer.task.state);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an open task inside a workspace changes on its own; poll Engine's record of it.
  useEffect(() => {
    if (settled) return;
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh, settled]);
  return (
    <div id={id} className="space-y-1 border-t border-border px-2.5 py-2 text-xs">
      {query.error !== null ? (
        <p role="alert" className="wrap-anywhere text-destructive">
          {query.error}
        </p>
      ) : !query.isSuccess ? (
        <p role="status" className="text-muted-foreground">
          <T>Reading the task…</T>
        </p>
      ) : answer === null ? (
        <p className="text-muted-foreground">
          <T>Update this environment’s LibraOS Next server to see this task’s details.</T>
        </p>
      ) : answer.kind === "error" ? (
        <WorkspaceError error={answer.error} />
      ) : answer.task === null ? (
        <p className="text-muted-foreground">
          <T>The workspace hasn’t reported this task’s details yet.</T>
        </p>
      ) : (
        <>
          <TaskFacts task={answer.task} row={row} />
          {answer.reachable ? null : (
            <p role="status" className="text-muted-foreground">
              <T>The workspace is saved or can’t be reached. This is what it last reported.</T>
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Engine's check result in the page's words; its own text ("passed", "failed: …") never shows. */
function checkOutcome(verdict: AgentdTaskVerdict): "passed" | "failed" | "unverified" {
  if (isFailedCheck(verdict.check)) return "failed";
  return verdict.verdict === "verified" || /^passed\b/u.test(verdict.check ?? "")
    ? "passed"
    : "unverified";
}

function TaskFacts({ task, row }: { readonly task: AgentdTask; readonly row: AgentdTaskRow }) {
  const gt = useGT();
  const resolve = useMessages();
  const locale = useLocale();
  const amountsHidden = useAmountsHidden();
  const reasonText = useReasonText();
  const cost =
    task.costUsd === null || amountsHidden
      ? null
      : new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(task.costUsd);
  const outcome = task.verdict === null ? null : checkOutcome(task.verdict);
  // The list row knows whether its worker runs; the record, read later, has the newer state.
  const state = isFinishedAgentdTask(task.state)
    ? finishedAgentdTaskLabel(task.state, task.verdict, resolve)
    : runningAgentdTaskLabel(
        { ...row, state: task.state, workerState: task.workerState },
        task.budgetState,
        resolve,
      );
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
      <dt className="text-muted-foreground">
        <T>State</T>
      </dt>
      <dd>{state}</dd>
      <dt className="text-muted-foreground">
        <T>Check</T>
      </dt>
      <dd className="wrap-anywhere">
        {task.check === null ? (
          <T>No check</T>
        ) : outcome === null ? (
          <T>
            <code>
              <Var>{task.check}</Var>
            </code>{" "}
            hasn’t run yet
          </T>
        ) : outcome === "passed" ? (
          <T>
            <code>
              <Var>{task.check}</Var>
            </code>
            : passed
          </T>
        ) : outcome === "failed" ? (
          <T>
            <code>
              <Var>{task.check}</Var>
            </code>
            : failed
          </T>
        ) : (
          <T>
            <code>
              <Var>{task.check}</Var>
            </code>
            : not verified
          </T>
        )}
      </dd>
      {task.branch === null ? null : (
        <>
          <dt className="text-muted-foreground">
            <T>Branch</T>
          </dt>
          <dd className="min-w-0">
            <TaskBranch branch={task.branch} />
          </dd>
        </>
      )}
      {cost === null ? null : (
        <>
          <dt className="text-muted-foreground">
            <T>Cost</T>
          </dt>
          <dd>{task.costEstimate ? gt`about ${{ cost }}` : cost}</dd>
        </>
      )}
      {task.note === null ? null : (
        <>
          <dt className="text-muted-foreground">
            <T>Note</T>
          </dt>
          <dd className="wrap-anywhere whitespace-pre-wrap">{reasonText(task.note)}</dd>
        </>
      )}
    </dl>
  );
}
