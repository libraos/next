import type { AgentdWorkspace, AgentdWorkspaceActionInput } from "@t3tools/contracts";

const WARN_AT = 0.85;

/** Spending against the workspace's limit: the day's when it has one, else the month's. */
export function workspaceBudget(workspace: AgentdWorkspace): {
  readonly period: "day" | "month";
  readonly spent: number;
  readonly limit: number;
  readonly warn: boolean;
} | null {
  const daily = workspace.limitPerDay !== null;
  const period = daily ? "day" : "month";
  const limit = daily ? workspace.limitPerDay : workspace.limitPerMonth;
  const spent = daily ? workspace.spentToday : workspace.spentMonth;
  if (limit === null || spent === null) return null;
  const warn = workspace.limitReached !== null || spent >= limit * WARN_AT;
  return { period, spent, limit, warn };
}

const CHANGING = new Set<AgentdWorkspace["state"]>(["creating", "starting", "saving", "waking"]);

/** What the card offers. A workspace the limit saved stays saved until the limit allows more. */
export function workspaceActions(
  workspace: AgentdWorkspace,
): ReadonlyArray<AgentdWorkspaceActionInput["action"]> {
  if (!workspace.localKey || CHANGING.has(workspace.state)) return [];
  if (workspace.state === "running") return ["stop", "rm"];
  if (workspace.state === "saved") return ["wake", "rm"];
  return ["rm"];
}

/**
 * How often the page reads the list again. Engine answers from a cache at most 10 seconds old, so
 * a change made elsewhere (a CLI stop, the gateway saving at the limit) shows within about 20.
 */
export function workspacePollMs(
  workspaces: ReadonlyArray<AgentdWorkspace>,
  acting: boolean,
): number {
  return acting || workspaces.some((workspace) => CHANGING.has(workspace.state)) ? 5_000 : 10_000;
}
