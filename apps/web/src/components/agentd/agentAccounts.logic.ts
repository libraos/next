import { isLibraosGatewayInstanceId, type ServerProvider } from "@t3tools/contracts";

import type { MessageResolver } from "../../i18n/messages";
import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { providerAuthLabel } from "../settings/providerStatus";

const KEY_AUTH_TYPES = new Set(["apiKey", "bedrock", "customEndpoint"]);

/**
 * Whether the agent runs on a key or endpoint set up outside its sign-in (an API key in its
 * environment, a custom gateway, Bedrock). Signing in or out changes only the CLI's own login,
 * which that credential overrides, so the account actions would report changes that never apply.
 * A provider that says it can sign out (a Console login's managed key) keeps them.
 */
function usesConfiguredCredential(auth: ServerProvider["auth"]): boolean {
  if (auth.canLogout === true) return false;
  return auth.endpoint !== undefined || (auth.type !== undefined && KEY_AUTH_TYPES.has(auth.type));
}

/** The account actions an agent's Account row offers, in Settings and in the account menu. */
export function agentAccountActions(provider: Pick<ServerProvider, "auth" | "setup">) {
  const configured = usesConfiguredCredential(provider.auth);
  return {
    configured,
    canSignIn: !configured && provider.setup?.canAuthenticate !== false,
    canSignOut:
      !configured &&
      provider.auth.status === "authenticated" &&
      (provider.auth.canLogout ?? provider.setup?.canAuthenticate) === true,
  };
}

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
