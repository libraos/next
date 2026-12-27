import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";

type Param = string | string[] | undefined;

function first(value: Param): string | null {
  const head = Array.isArray(value) ? value[0] : value;
  return head === undefined || head.trim().length === 0 ? null : head;
}

/**
 * The terminal route of a LibraOS Engine workspace's SSH session (`agentd.workspaceSession`). The
 * server runs it under a terminal id of its own that belongs to no thread, so the terminal screen
 * stands it in for the thread and project: attaching with the session's own cwd and no worktree
 * keeps the running `workspace ssh` instead of restarting the shell.
 */
export function workspaceTerminalTarget(params: {
  readonly environmentId?: Param;
  readonly threadId?: Param;
  readonly workspace?: Param;
  readonly cwd?: Param;
}) {
  const environmentId = first(params.environmentId);
  const threadId = first(params.threadId);
  const name = first(params.workspace);
  const cwd = first(params.cwd);
  if (environmentId === null || threadId === null || name === null || cwd === null) return null;
  return {
    thread: {
      environmentId: EnvironmentId.make(environmentId),
      id: ThreadId.make(threadId),
      worktreePath: null,
    },
    project: { title: name, workspaceRoot: cwd },
  } as const;
}
