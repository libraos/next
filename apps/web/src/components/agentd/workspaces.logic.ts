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

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * Where Open dash shows the dash, which listens on the loopback address of the computer running
 * Engine: a tab of this browser when the page is served from that computer's loopback; the desktop
 * app's system browser, which forwards another computer's port or refuses; else nowhere here, so
 * the page says where it runs.
 */
export function dashOpensIn(input: {
  readonly desktop: boolean;
  /** The environment is this client's primary one. */
  readonly primary: boolean;
  readonly pageHost: string;
}): "tab" | "system" | "elsewhere" {
  if (input.desktop) return "system";
  return input.primary && LOOPBACK.has(input.pageHost) ? "tab" : "elsewhere";
}
