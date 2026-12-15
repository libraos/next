import { useGT } from "gt-react";

import { useLibraosGateway, useLibraosGatewayCommands } from "../../lib/libraosGatewayState";
import { toastManager } from "../ui/toast";

/**
 * Signs this environment out of LibraOS: its key and remote access are removed here and nothing is
 * revoked in LibraOS, so signing in again goes on with the same account. Revoking a key for good
 * is Disconnect on the Gateway screen, or Console.
 */
export function useLibraosSignOut() {
  const gt = useGT();
  const gateway = useLibraosGateway();
  const { canChange, disconnect } = useLibraosGatewayCommands(gateway.environmentId);
  const environmentId = gateway.environmentId;
  return {
    canSignOut: canChange && environmentId !== null && gateway.data?.connected === true,
    signOut: async () => {
      if (environmentId === null) return;
      const result = await disconnect({ environmentId, input: {} });
      toastManager.add(
        result._tag === "Success"
          ? { type: "success", title: gt`Signed out of LibraOS` }
          : { type: "error", title: gt`Could not sign out of LibraOS` },
      );
    },
  };
}
