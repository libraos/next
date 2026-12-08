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
 * Where Open dash shows the dash, which listens on Engine's loopback. Another computer's is never
 * forwarded here: this browser would send its localhost cookies into the workspace. Linux's
 * launcher shows its arguments to other accounts, so the one-time link is shown to copy.
 */
export function dashOpensIn(input: {
  /** The desktop app's platform (`process.platform`); null on the web. */
  readonly desktop: string | null;
  /** The environment is this client's primary one. */
  readonly primary: boolean;
  readonly pageHost: string;
}): "tab" | "system" | "copy" | "elsewhere" {
  if (!input.primary) return "elsewhere";
  if (input.desktop !== null)
    return input.desktop === "darwin" || input.desktop === "win32" ? "system" : "copy";
  return LOOPBACK.has(input.pageHost) ? "tab" : "elsewhere";
}
