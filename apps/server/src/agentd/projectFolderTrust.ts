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
  bridge: Pick<AgentdBridge["Service"], "folderTrust" | "trustedCheckout">,
  { projectId, trustedFolder }: AgentdFolderTrustInput,
  /** Registers the checkout with Engine; null for a session that may not change Engine's Settings. */
  addCheckout: ((dir: string) => Effect.Effect<void, AgentdError>) | null,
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
  const answer = yield* bridge.folderTrust({
    cwd: project.workspaceRoot,
    ...(trustedFolder === undefined ? {} : { trustedFolder }),
  });
  if (answer.untrustedFolder !== null || addCheckout === null) return answer;
  // Engine trusts a registered checkout by itself, so only one the person already trusts is sent.
  // Its app can take half a minute to start, and an older Engine has no such action.
  yield* bridge.trustedCheckout(project.workspaceRoot).pipe(
    Effect.flatMap((checkout) => (checkout === null ? Effect.void : addCheckout(checkout))),
    Effect.catchCause((cause) => Effect.logDebug("project not registered with Engine", { cause })),
    Effect.forkDetach,
  );
  return answer;
});
