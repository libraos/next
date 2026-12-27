import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/**
 * Whether a project of a workspace is the whole copy of a project here (core#2185). A chat that
 * moves there leaves its files to the folder's sync; `FolderSync` answers it, and without that no
 * folder has a copy.
 */
export const IsFolderCopy = Context.Reference<
  (input: {
    readonly projectId: ProjectId;
    readonly environmentId: EnvironmentId;
    readonly copyProjectId: ProjectId;
  }) => Effect.Effect<boolean>
>("t3/agentd/folderSync/IsFolderCopy", { defaultValue: () => () => Effect.succeed(false) });
