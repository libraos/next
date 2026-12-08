import type { AgentdTaskRow, AgentdWorkspaceTasks, EnvironmentId } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { useEffect } from "react";

import { useAgentdWorkspaceTasks } from "../../lib/agentdState";
import { Badge } from "../ui/badge";
import { isFinishedAgentdTask } from "./backgroundTasks.logic";

const POLL_MS = 5_000;

/**
 * Tasks in each workspace, as its Engine last answered: rows are data from a machine tasks run in,
 * shown as text. A saved or unreachable workspace keeps its last read and says so.
 */
export function WorkspaceTasksSection({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const query = useAgentdWorkspaceTasks(environmentId);
  const refresh = query.refresh;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tasks inside a workspace change on their own; poll Engine's cached view.
  useEffect(() => {
    const timer = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
  const workspaces = (query.data ?? []).filter((workspace) => workspace.tasks.length > 0);
  if (workspaces.length === 0) return null;
  return (
    <>
      {workspaces.map((workspace) => (
        <WorkspaceTasks key={workspace.name} workspace={workspace} />
      ))}
    </>
  );
}

function WorkspaceTasks({ workspace }: { readonly workspace: AgentdWorkspaceTasks }) {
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
          <WorkspaceTask key={task.id} task={task} />
        ))}
      </ul>
    </section>
  );
}

function WorkspaceTask({ task }: { readonly task: AgentdTaskRow }) {
  return (
    <li className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
      <span className="min-w-0 flex-1 truncate">{task.title || task.id}</span>
      {task.workerRunning ? (
        <Badge variant="outline">
          <T>Running</T>
        </Badge>
      ) : (
        <Badge variant="outline">{task.state}</Badge>
      )}
    </li>
  );
}
