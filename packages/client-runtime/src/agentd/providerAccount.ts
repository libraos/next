import type { ServerProvider } from "@t3tools/contracts";

const KEY_AUTH_TYPES = new Set(["apiKey", "bedrock", "customEndpoint"]);

/**
 * Whether the agent runs on a key or endpoint set up outside its sign-in (an API key in its
 * environment, a custom gateway, Bedrock). Signing in or out changes only the CLI's own login,
 * which that credential overrides, so the account actions would report changes that never apply.
 * A provider that says it can sign out (a key its own login stored) keeps them.
 */
function usesConfiguredCredential(auth: ServerProvider["auth"]): boolean {
  if (auth.canLogout === true) return false;
  return auth.endpoint !== undefined || (auth.type !== undefined && KEY_AUTH_TYPES.has(auth.type));
}

/**
 * The account actions an agent's Account row offers, in web Settings, the account menu and both
 * mobile apps' Settings.
 */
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
