import { agentdSshHostOfTarget, type AgentdSshHost, type EnvironmentId } from "@t3tools/contracts";

import { useClientSettings } from "~/hooks/useSettings";
import { useAgentdSshHosts } from "~/lib/agentdState";

/** The SSH hosts tasks may run on, and the one Settings → Workers chose on this machine. */
export interface SshTargets {
  /** This Engine can run tasks on SSH hosts (it has `env`). */
  readonly supported: boolean;
  readonly hosts: ReadonlyArray<AgentdSshHost>;
  /** The chosen host, when Engine still lists it. */
  readonly chosen: AgentdSshHost | null;
  /** A chosen host Engine no longer lists: tasks run on this machine instead. */
  readonly missing: string | null;
  /** The host Settings chose, listed or not: until it is found, tasks stay on this machine. */
  readonly wanted: string | null;
  /** The chosen host the team's SSH policy refuses, and why: tasks run on this machine. */
  readonly refused: { readonly name: string; readonly why: string } | null;
  /** Per agent CLI, why a task on an SSH host would have no model key (Engine's fix). */
  readonly modelMissing: Readonly<Record<string, string>>;
}

export function sshTargets(
  read: {
    readonly supported: boolean;
    readonly hosts: ReadonlyArray<AgentdSshHost>;
    readonly modelMissing?: Readonly<Record<string, string>>;
  } | null,
  target: string | null,
): SshTargets {
  const supported = read?.supported === true;
  const hosts = supported && read !== null ? read.hosts : [];
  const name = agentdSshHostOfTarget(target);
  const listed = hosts.find((host) => host.name === name) ?? null;
  // A host the policy refuses is never chosen: the task would be refused at its start.
  const chosen = listed !== null && listed.refused === null ? listed : null;
  const refused =
    listed !== null && listed.refused !== null ? { name: listed.name, why: listed.refused } : null;
  // Unread yet, nothing is said; the task still starts on this machine until the list arrives.
  const missing = name !== null && listed === null && read !== null ? name : null;
  const modelMissing = supported && read?.modelMissing !== undefined ? read.modelMissing : {};
  return { supported, hosts, chosen, missing, wanted: name, refused, modelMissing };
}

export function useSshTargets(environmentId: EnvironmentId | null): SshTargets {
  const read = useAgentdSshHosts(environmentId).data ?? null;
  const target = useClientSettings((settings) => settings.agentdRunTasksTarget);
  return sshTargets(read, target);
}

/** `ssh:NAME`, the value a select and the start input carry. */
export const sshTargetValue = (host: Pick<AgentdSshHost, "name">) => `ssh:${host.name}`;

/** user@host, with the port when it isn't 22. */
export function sshHostAddress(host: AgentdSshHost): string {
  const at = host.user === "" ? host.host : `${host.user}@${host.host}`;
  return host.port === 22 ? at : `${at}:${host.port}`;
}

/**
 * A task on an SSH host counts minutes only: Engine can't read its tokens back, so it refuses a
 * dollar cap there. Null when the budget has no minutes.
 */
export function sshTaskBudget(budget: string): string | null {
  const minutes = budget
    .split(",")
    .map((part) => part.trim())
    .find((part) => /^\d{1,4}m$/.test(part));
  return minutes ?? null;
}
