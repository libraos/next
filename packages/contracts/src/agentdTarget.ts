// Imports nothing of this package: settings.ts reads it, and agentd.ts would close a cycle.
import * as Schema from "effect/Schema";

/** Engine's rule for a personal SSH host's name (`env add ssh NAME`). */
export const AGENTD_SSH_HOST_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const AgentdSshHostName = Schema.String.check(Schema.isPattern(AGENTD_SSH_HOST_NAME));

/** Where a task runs besides this machine and Cloud Workers: one of the person's SSH hosts. */
export const AgentdRunTasksTarget = Schema.String.check(
  Schema.isPattern(/^ssh:[a-z0-9][a-z0-9_-]{0,63}$/),
);
export type AgentdRunTasksTarget = typeof AgentdRunTasksTarget.Type;

/** The SSH host a target names, or null for none or a malformed one. */
export function agentdSshHostOfTarget(target: string | null | undefined): string | null {
  if (target === null || target === undefined || !target.startsWith("ssh:")) return null;
  const name = target.slice("ssh:".length);
  return AGENTD_SSH_HOST_NAME.test(name) ? name : null;
}
