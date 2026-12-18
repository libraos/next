import { isLibraosGatewayInstanceId, type ServerProvider } from "@t3tools/contracts";

import { welcomeAgentState } from "../../onboarding/welcomePage.logic";

/**
 * The coding agents whose own account can be signed in, out or switched in the app: on, installed
 * and offering in-app sign-in. The LibraOS Gateway's agents run on the LibraOS account instead.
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
    const status = provider.auth.status;
    return [
      {
        instanceId: provider.instanceId,
        name: nameOf(provider),
        state:
          status === "authenticated"
            ? ("signedIn" as const)
            : status === "unauthenticated"
              ? ("signInRequired" as const)
              : ("unknown" as const),
        email: status === "authenticated" ? (provider.auth.email ?? null) : null,
        // As the provider's Account row decides it.
        canSignOut:
          status === "authenticated" &&
          (provider.auth.canLogout ?? provider.setup?.canAuthenticate) === true,
      },
    ];
  });
}
