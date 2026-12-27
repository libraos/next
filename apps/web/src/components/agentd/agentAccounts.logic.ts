import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import { PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts/model";
import type { ServerProvider } from "@t3tools/contracts/server";

import { welcomeAgentState } from "../../onboarding/welcomePage.logic";

const KEY_AUTH_TYPES = new Set(["apiKey", "bedrock", "customEndpoint"]);

/**
 * The coding agents whose own sign-in the account menu reports: on, installed and offering in-app
 * sign-in, outside the LibraOS Gateway. Status only. Named by kind ("Codex 2" when several), never
 * by display name: the Add ChatGPT account dialog saves a typed account name there.
 */
export function agentAccounts(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: Parameters<typeof welcomeAgentState>[1],
) {
  const listed = (providers ?? []).flatMap((provider) => {
    if (isLibraosGatewayInstanceId(provider.instanceId)) return [];
    if (!provider.installed || provider.setup?.canAuthenticate !== true) return [];
    if (welcomeAgentState(provider, settings) === "disabled") return [];
    const { status, endpoint, type } = provider.auth;
    return [
      {
        instanceId: provider.instanceId,
        kind: PROVIDER_DISPLAY_NAMES[provider.driver] ?? String(provider.driver),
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
  const perKind = new Map<string, number>();
  for (const { kind } of listed) perKind.set(kind, (perKind.get(kind) ?? 0) + 1);
  const seen = new Map<string, number>();
  return listed.map(({ kind, ...agent }) => {
    const ordinal = (seen.get(kind) ?? 0) + 1;
    seen.set(kind, ordinal);
    return { ...agent, name: perKind.get(kind) === 1 ? kind : `${kind} ${ordinal}` };
  });
}
