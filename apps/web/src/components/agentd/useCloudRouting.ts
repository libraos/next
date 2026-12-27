import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useAgentdCloudAccount } from "~/lib/agentdState";
import { useLibraosCredits } from "~/lib/libraosGatewayState";
import { appliedRouteSetting, routingMode } from "./cloudRouting.logic";

/**
 * Whether the account decides where tasks run (Engine places them and Console sends a route
 * block), with the route block, the Cloud Workers account Engine reads and the LibraOS balance.
 * The route's setting is the one applied: This machine when either account says so.
 */
export function useCloudRouting(environmentId: EnvironmentId | null) {
  const account = useAgentdCloudAccount(environmentId);
  const credits = useLibraosCredits(environmentId);
  const signedIn = credits.data?.route ?? null;
  const applied =
    signedIn === null
      ? null
      : appliedRouteSetting({ signedIn: signedIn.setting, engine: account.data?.routeSetting });
  const route =
    signedIn === null || applied === null ? null : { ...signedIn, setting: applied.setting };
  const engineRouting = account.data == null ? null : account.data.routing === true;
  return {
    mode: routingMode({ engineRouting, route }),
    route,
    /** Engine's Cloud Workers account says otherwise than the sign-in: its setting. */
    otherAccount: applied?.otherAccount ?? null,
    account: account.data ?? null,
    credits: credits.data ?? null,
    /** The LibraOS key may not read usage (no budget scope): tasks default to this machine. */
    missingScope: credits.missingScope,
    checkingCredits: credits.isConnectionPending || credits.isPending,
    refreshAccount: account.refresh,
  };
}
