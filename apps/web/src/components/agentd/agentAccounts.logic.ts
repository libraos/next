import { agentAccountActions } from "@t3tools/client-runtime/agentd/provider-account";
import { isLibraosGatewayInstanceId, type ServerProvider } from "@t3tools/contracts";

import type { MessageResolver } from "../../i18n/messages";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { providerAuthLabel } from "../settings/providerStatus";

/**
 * The coding agents whose own account can be signed in, out or switched in the app: on, installed
 * and offering in-app sign-in. The LibraOS Gateway's agents run on the LibraOS account instead.
 */
export function agentAccounts(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: Parameters<typeof welcomeAgentState>[1],
  nameOf: (provider: ServerProvider) => string,
  resolve?: MessageResolver,
) {
  return (providers ?? []).flatMap((provider) => {
    if (isLibraosGatewayInstanceId(provider.instanceId)) return [];
    if (!provider.installed || provider.setup?.canAuthenticate !== true) return [];
    if (welcomeAgentState(provider, settings) === "disabled") return [];
    const status = provider.auth.status;
    const actions = agentAccountActions(provider);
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
        configured: actions.configured,
        /** What the agent runs on instead, such as "Claude API Key", when that is configured. */
        credential: actions.configured ? (providerAuthLabel(provider.auth, resolve) ?? null) : null,
        canSignOut: actions.canSignOut,
      },
    ];
  });
}
