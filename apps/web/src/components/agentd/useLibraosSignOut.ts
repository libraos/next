import { useNavigate } from "@tanstack/react-router";

import {
  openLibraosSignInPage,
  useLibraosGateway,
  useLibraosGatewayCommands,
} from "../../lib/libraosGatewayState";

/**
 * Signs this environment out of LibraOS. A key a sign-in made is revoked in LibraOS first, which
 * the browser approves; a pasted key is only removed here. Either way the Gateway screen opens: it
 * shows the approval that is waiting, or what failed.
 */
export function useLibraosSignOut() {
  const navigate = useNavigate();
  const gateway = useLibraosGateway();
  const { canChange, disconnect, signInStart } = useLibraosGatewayCommands(gateway.environmentId);
  const environmentId = gateway.environmentId;
  const account = gateway.data?.account ?? null;
  return {
    canSignOut: canChange && environmentId !== null && gateway.data?.connected === true,
    signOut: async () => {
      if (environmentId === null) return;
      if (account === null) await disconnect({ environmentId, input: {} });
      else {
        const started = await signInStart({ environmentId, input: { purpose: "revoke" } });
        if (started._tag === "Success")
          openLibraosSignInPage(started.value.verificationUriComplete);
      }
      void navigate({
        to: "/settings/providers",
        search: (search) => ({ ...search, setupEndpoint: "gateway" as const }),
      });
    },
  };
}
