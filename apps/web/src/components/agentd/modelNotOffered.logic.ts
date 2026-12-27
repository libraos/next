import { AGENT_NOT_ALLOWED_CODE, MODEL_NOT_OFFERED_CODE } from "@t3tools/contracts/libraosGateway";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import type { UnifiedSettings } from "@t3tools/contracts/settings";
import { latestExecutedRun } from "@t3tools/shared/orchestrationV2ThreadError";

import { getAppModelOptionsForInstance, listsGatewayModels } from "../../modelSelection";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { agentName, cloudModelName } from "./cloudSwitch.logic";

/**
 * The agent's models are the LibraOS plan's to decide. An agent on the person's own keys can run
 * models it doesn't list for the whole machine, such as a project's own, so its list refuses none.
 */
const planDecides = ({ driverKind, instanceId, snapshot }: ProviderInstanceEntry) =>
  // Antigravity lists its own catalog on LibraOS too, and has a send block of its own.
  driverKind !== "antigravity" && listsGatewayModels(instanceId, snapshot);

const listRead = ({ driverKind, snapshot, status }: ProviderInstanceEntry) =>
  status === "ready" &&
  snapshot.modelsIncomplete !== true &&
  // Pi is also "ready" when it could not list its models; its sign-in isn't known then either.
  (driverKind !== "pi" || snapshot.auth.status !== "unknown");

/** The thread's last run when its server refused it because the agent doesn't run its model. */
export const refusedModelRun = (
  lastErrorCode: string | null | undefined,
  runs: ReadonlyArray<OrchestrationV2Run>,
): Pick<OrchestrationV2Run, "modelSelection"> | null =>
  lastErrorCode === AGENT_NOT_ALLOWED_CODE || lastErrorCode === MODEL_NOT_OFFERED_CODE
    ? latestExecutedRun(runs)
    : null;

/**
 * What a chat's agent doesn't run any more, as after a change of plan; null when it runs it, or
 * when nobody can say. `certain` is the picker's "Unavailable" from a list that was read. A refused
 * run says it too while the list still has the model, but the next one may go through.
 */
export function modelNotOffered(input: {
  readonly settings: UnifiedSettings;
  readonly entry: ProviderInstanceEntry | undefined;
  readonly model: string;
  readonly refusedRun: ReturnType<typeof refusedModelRun>;
}): { readonly model: string; readonly agent: string; readonly certain: boolean } | null {
  const { settings, entry, model, refusedRun } = input;
  if (entry === undefined || !planDecides(entry)) return null;
  const row = getAppModelOptionsForInstance(settings, entry, model, {
    keepHiddenSelection: true,
  }).find((option) => option.slug === model);
  const certain = row?.isUnavailable === true && listRead(entry);
  const refused =
    refusedRun?.modelSelection.instanceId === entry.instanceId &&
    refusedRun.modelSelection.model === model;
  if (!certain && !refused) return null;
  return { model: cloudModelName(row?.name ?? model), agent: agentName(entry.snapshot), certain };
}
