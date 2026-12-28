import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isRefusedTaskWait } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";

import { readEnvironment } from "../../state/environments";
import { workspaceConnectCommands } from "./workspaceConnect";

// A connected workspace keeps the server it was started with, also after the app was updated, so
// a chat that goes there gets the app's own version first (core#2177).

/** Whether the first server version is older; false when either isn't known. */
const isOlderServer = (there: string | undefined, here: string | undefined) =>
  there !== undefined &&
  here !== undefined &&
  parseSemver(there) !== null &&
  parseSemver(here) !== null &&
  compareSemverVersions(there, here) < 0;

const isOutdated = (engine: EnvironmentId, workspace: EnvironmentId) =>
  isOlderServer(
    readEnvironment(workspace)?.serverConfig?.environment.serverVersion,
    readEnvironment(engine)?.serverConfig?.environment.serverVersion,
  );

/** A chat at work, or what it left running: an update waits for both. */
export const chatRuns = (
  shell: Pick<EnvironmentThreadShell, "runtime" | "pendingBackgroundTasks">,
): boolean =>
  (threadRuntimeIsActive(shell.runtime) && shell.runtime?.status !== "queued") ||
  (shell.pendingBackgroundTasks ?? []).some((task) => !isRefusedTaskWait(task));

const updates = new Map<string, Promise<void>>();

/**
 * Replaces the workspace's server when it is older than this computer's, once for every Send that
 * asks meanwhile. It stays while a chat runs there, and the chat goes to the one that is there
 * when the update fails.
 */
export function updateCloudServer(
  engine: EnvironmentId,
  name: string,
  workspace: EnvironmentId,
  /** Resolves once the workspace is connected again and `current` holds, or not in time. */
  connected: (current: () => boolean) => Promise<unknown>,
): Promise<void> {
  const under = updates.get(name);
  if (under !== undefined) return under;
  if (!isOutdated(engine, workspace)) return Promise.resolve();
  const update = (async () => {
    const answer = await workspaceConnectCommands(engine, name).machine("update");
    if (answer?.kind !== "update" || (answer.server !== "updated" && answer.server !== "current"))
      return;
    // Its connection can still look open, and the config read over it is the old server's.
    await connected(() => !isOutdated(engine, workspace));
  })().finally(() => updates.delete(name));
  updates.set(name, update);
  return update;
}
