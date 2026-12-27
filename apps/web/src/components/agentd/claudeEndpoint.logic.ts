import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";
import type { ServerProvider } from "@t3tools/contracts/server";

const ANTHROPIC_API_HOST = "api.anthropic.com";

/**
 * The host a Claude agent sends its requests to when that is neither Anthropic's API nor LibraOS
 * Gateway: a relay that speaks Anthropic's format may serve another model behind it.
 */
export function claudeThirdPartyEndpointHost(
  provider: Pick<ServerProvider, "driver"> & {
    readonly auth: Pick<ServerProvider["auth"], "endpoint">;
  },
): string | null {
  if (provider.driver !== "claudeAgent") return null;
  const endpoint = URL.parse(provider.auth.endpoint ?? "");
  if (endpoint === null || endpoint.hostname === "") return null;
  if (endpoint.hostname === ANTHROPIC_API_HOST || endpoint.origin === libraosGatewayOrigin()) {
    return null;
  }
  return endpoint.host;
}
