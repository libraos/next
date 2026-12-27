import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react";

import { useLibraosGateway } from "../../lib/libraosGatewayState";
import { enterpriseRefusesDraftModel } from "./cloudGateway.logic";

/**
 * Why a new draft can't send its model yet: the LibraOS agent no longer runs it on Enterprise. The
 * Gateway's status is read only for such a draft.
 */
export function useEnterpriseDraftModelBlock(
  environmentId: EnvironmentId,
  provider: Pick<ServerProvider, "instanceId" | "models"> | undefined,
  model: string,
  threadStarted: boolean,
): string | null {
  const gt = useGT();
  const draft = { threadStarted, provider, model };
  const enabled = enterpriseRefusesDraftModel({ ...draft, enterprise: true });
  const enterprise = useLibraosGateway(environmentId, enabled).data?.enterprise;
  return enterpriseRefusesDraftModel({ ...draft, enterprise })
    ? gt`On the Enterprise plan, this model runs only in its matching agent. Choose it there, or choose another model.`
    : null;
}
