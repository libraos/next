import type { EnvironmentId } from "@t3tools/contracts";

import { useAgentdCloudAccount } from "~/lib/agentdState";
import { useLibraosCredits } from "~/lib/libraosGatewayState";
import { routingMode } from "./cloudRouting.logic";

/**
 * Whether the account decides where tasks run (Engine places them and Console sends a route
 * block), with the route block, the Cloud Workers account Engine reads and the LibraOS balance.
 */
export function useCloudRouting(environmentId: EnvironmentId | null) {
  const account = useAgentdCloudAccount(environmentId);
  const credits = useLibraosCredits(environmentId);
  const route = credits.data?.route ?? null;
  const engineRouting = account.data == null ? null : account.data.routing === true;
  return {
    mode: routingMode({ engineRouting, route }),
    route,
    account: account.data ?? null,
    credits: credits.data ?? null,
    refreshAccount: account.refresh,
  };
}
