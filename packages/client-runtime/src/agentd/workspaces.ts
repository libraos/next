import type { AgentdWorkspace, AgentdWorkspaceActionInput } from "@t3tools/contracts/agentd";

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

/** A running workspace this computer opened: its terminal can be opened. */
export function workspaceCanOpen(workspace: AgentdWorkspace): boolean {
  return workspace.state === "running" && workspace.localKey;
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

/**
 * How Open dash shows the running dash, which listens on the loopback address of the computer
 * running the server. The server gives its one-time link only to that computer's desktop app,
 * which opens it in the browser. Any other client, a browser on an SSH forward of a loopback page
 * among them, is told where the dash runs and is never shown the link.
 */
export function dashShown(
  answer: { readonly address?: string; readonly signInUrl?: string },
  client: { readonly desktop: boolean; readonly primary: boolean },
):
  | { readonly kind: "browser"; readonly signInUrl: string }
  | { readonly kind: "elsewhere"; readonly address: string | null } {
  if (client.desktop && client.primary && answer.signInUrl !== undefined)
    return { kind: "browser", signInUrl: answer.signInUrl };
  // Older servers send every client the link and no address.
  return { kind: "elsewhere", address: answer.address ?? hostOf(answer.signInUrl) };
}

function hostOf(url: string | undefined): string | null {
  if (url === undefined) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}
