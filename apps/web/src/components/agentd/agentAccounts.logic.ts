import { isLibraosGatewayInstanceId, type ServerProvider } from "@t3tools/contracts";

import { welcomeAgentState } from "../../onboarding/welcomePage.logic";

const KEY_AUTH_TYPES = new Set(["apiKey", "bedrock", "customEndpoint"]);

/**
 * The coding agents whose own sign-in the account menu reports: on, installed and offering in-app
 * sign-in. The LibraOS Gateway's agents run on the LibraOS account instead. Status only; account
 * actions stay in Settings, where each provider's credential sources are handled.
 */
export function agentAccounts(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: Parameters<typeof welcomeAgentState>[1],
  nameOf: (provider: ServerProvider) => string,
) {
  return (providers ?? []).flatMap((provider) => {
    if (isLibraosGatewayInstanceId(provider.instanceId)) return [];
    if (!provider.installed || provider.setup?.canAuthenticate !== true) return [];
    if (welcomeAgentState(provider, settings) === "disabled") return [];
    const { status, endpoint, type } = provider.auth;
    return [
      {
        instanceId: provider.instanceId,
        name: nameOf(provider),
        state:
          endpoint !== undefined || (type !== undefined && KEY_AUTH_TYPES.has(type))
            ? ("configured" as const)
            : status === "authenticated"
              ? ("signedIn" as const)
              : status === "unauthenticated"
                ? ("signedOut" as const)
                : ("unknown" as const),
      },
    ];
  });
}
