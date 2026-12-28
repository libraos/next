import {
  AgentdCommandError,
  type AgentdFolderTrustInput,
  type AgentdError,
} from "@t3tools/contracts/agentd";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import type { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import type { AgentdBridge } from "./AgentdBridge.ts";

/** `agentd.folderTrust`: trust is asked for and recorded only for the folder of a project here. */
export const projectFolderTrust = Effect.fn("projectFolderTrust")(function* (
  projects: Pick<ProjectStoreV2["Service"], "get">,
  bridge: Pick<AgentdBridge["Service"], "folderTrust">,
  { projectId, trustedFolder }: AgentdFolderTrustInput,
) {
  const project = yield* projects.get(projectId).pipe(
    Effect.map(Option.getOrNull),
    Effect.orElseSucceed(() => null),
  );
  if (project === null)
    return yield* new AgentdCommandError({
      message: "This project is no longer here.",
      notSetUp: false,
    }) satisfies AgentdError;
  return yield* bridge.folderTrust({
    cwd: project.workspaceRoot,
    ...(trustedFolder === undefined ? {} : { trustedFolder }),
  });
});
