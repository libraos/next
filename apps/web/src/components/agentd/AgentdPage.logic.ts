import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { AgentdNode, AgentdTaskRow } from "@t3tools/contracts/agentd";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import type { ThreadRouteTarget } from "../../threadRoutes";

interface TeamActivity {
  name: string | null;
  node: AgentdNode | null;
  tasks: AgentdTaskRow[];
}

export function groupWorkerActivity(rows: readonly AgentdTaskRow[], nodes: readonly AgentdNode[]) {
  const local: AgentdTaskRow[] = [];
  const cloud: AgentdTaskRow[] = [];
  const team = new Map<string | null, TeamActivity>(
    nodes.map((node) => [node.name, { name: node.name, node, tasks: [] }]),
  );
  for (const row of rows) {
    if (row.runsOn === "local") {
      if (row.workerRunning) local.push(row);
    } else if (row.state === "claimed") {
      if (row.runsOn === "cloud") {
        cloud.push(row);
      } else {
        const name = row.workerName ?? null;
        const activity = team.get(name) ?? { name, node: null, tasks: [] };
        activity.tasks.push(row);
        team.set(name, activity);
      }
    }
  }
  return { local, team: [...team.values()], cloud };
}

/**
 * The thread the Engine page opened over, in this environment: a sent thread, or an unsent chat
 * (a draft, found by its route's id) whose project a task or workspace would use.
 */
export function modalReturnThreadRef(
  target: ThreadRouteTarget | null,
  draft: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId } | null,
  environmentId: EnvironmentId,
): ScopedThreadRef | null {
  const threadRef =
    target?.kind === "server"
      ? target.threadRef
      : target?.kind === "draft" && draft !== null
        ? scopeThreadRef(draft.environmentId, draft.threadId)
        : null;
  return threadRef?.environmentId === environmentId ? threadRef : null;
}

/**
 * The task the page shows. A `#agentd-task-<id>` link wins over a row picked earlier, so following
 * a second link while the page stays mounted opens that task, not the one picked before.
 */
export function shownAgentdTask<Id extends string>(
  linkedId: Id | null,
  selected: { readonly id: Id; readonly environmentId: EnvironmentId } | null,
  environmentId: EnvironmentId | null,
): { readonly id: Id; readonly environmentId: EnvironmentId } | null {
  if (linkedId !== null && environmentId !== null) return { id: linkedId, environmentId };
  return selected;
}
