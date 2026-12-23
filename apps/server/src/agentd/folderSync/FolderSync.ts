import {
  type AgentdFolderSyncAnswerDeletionInput,
  type AgentdFolderSyncBroughtUpToDate,
  type AgentdFolderSyncCheck,
  type AgentdFolderSyncCheckInput,
  type AgentdFolderSyncDeletionAnswered,
  AgentdFolderSyncError,
  type AgentdFolderSyncEvent,
  type AgentdFolderSyncFolderInput,
  type AgentdFolderSyncStarted,
  type AgentdFolderSyncStartInput,
  type AgentdFolderSyncUndoInput,
  type AgentdFolderSyncUndone,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

/**
 * Keeps folders of this computer that aren't in Git in step with their copies in the person's
 * cloud workspace (core#2185). This server owns the state and reaches the workspace over its
 * one-way link; the workspace gets nothing it could reach this computer with.
 */
export class FolderSync extends Context.Service<
  FolderSync,
  {
    /** Whether a project's folder can be copied, and what would go. */
    readonly check: (
      input: AgentdFolderSyncCheckInput,
    ) => Effect.Effect<AgentdFolderSyncCheck, AgentdFolderSyncError>;
    /**
     * Copies a project's folder to a workspace, or finds the copy it has there. `localSessionId`:
     * the desktop app's own session on this computer, the only one that may link a workspace.
     */
    readonly start: (
      input: AgentdFolderSyncStartInput,
      localSessionId: string | null,
    ) => Effect.Effect<AgentdFolderSyncStarted, AgentdFolderSyncError>;
    /** Before a message: sends what changed here and saves what waits there. */
    readonly bringUpToDate: (
      input: AgentdFolderSyncFolderInput,
    ) => Effect.Effect<AgentdFolderSyncBroughtUpToDate, AgentdFolderSyncError>;
    /** The folders of the account signed in now, then each change. */
    readonly subscribe: Stream.Stream<AgentdFolderSyncEvent>;
    readonly undo: (
      input: AgentdFolderSyncUndoInput,
    ) => Effect.Effect<AgentdFolderSyncUndone, AgentdFolderSyncError>;
    readonly answerDeletion: (
      input: AgentdFolderSyncAnswerDeletionInput,
    ) => Effect.Effect<AgentdFolderSyncDeletionAnswered, AgentdFolderSyncError>;
    /** Ends the sync; both sides keep their files. */
    readonly forget: (
      input: AgentdFolderSyncFolderInput,
    ) => Effect.Effect<void, AgentdFolderSyncError>;
  }
>()("t3/agentd/folderSync/FolderSync") {}

const notYet = Effect.fn("FolderSync.notYet")(function* () {
  return yield* new AgentdFolderSyncError({
    reason: "failed",
    message: "This isn’t available yet.",
  });
});

export const layer = Layer.succeed(
  FolderSync,
  FolderSync.of({
    check: notYet,
    start: notYet,
    bringUpToDate: notYet,
    subscribe: Stream.make({ kind: "folders", folders: [] } as const),
    undo: notYet,
    answerDeletion: notYet,
    forget: notYet,
  }),
);
