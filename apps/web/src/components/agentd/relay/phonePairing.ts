import { resolveDirectPairingUrl } from "@t3tools/client-runtime/environment-access";
import type { AuthPairingRelayRoute } from "@t3tools/contracts/auth";
import type { AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import { setRelayRouteOnUrl } from "@t3tools/relay-session/route";
import { isLoopbackHost } from "@t3tools/shared/preview";

import { libraosHostedPairingUrl } from "./relayPairingLink";

/** Never offer loopback URLs as QR targets; scanning devices would connect to themselves. */
export const isQrShareableEndpoint = (endpoint: AdvertisedEndpoint) =>
  endpoint.status !== "unavailable" && endpoint.reachability !== "loopback";

const reachesOnlyThisComputer = (url: string) => {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return true;
  }
};

/**
 * The link a phone scans to reach this computer: an address on this network when the computer
 * advertises one, with the relay route in the fragment when remote access is on, so the phone
 * uses this network where it can and the relay elsewhere. Null when a phone could reach neither.
 */
export const phonePairingUrl = (input: {
  readonly endpoints: ReadonlyArray<AdvertisedEndpoint>;
  /** The address this client reaches the server at. */
  readonly serverUrl: string | null;
  readonly credential: string;
  readonly relay: AuthPairingRelayRoute | undefined;
}): string | null => {
  const onNetwork = input.endpoints.find(isQrShareableEndpoint)?.httpBaseUrl;
  const host =
    onNetwork ??
    (input.serverUrl !== null &&
    (input.relay !== undefined || !reachesOnlyThisComputer(input.serverUrl))
      ? input.serverUrl
      : null);
  if (host === null) return null;
  const direct = resolveDirectPairingUrl(host, input.credential);
  return (
    libraosHostedPairingUrl({ host, credential: input.credential, relay: input.relay }) ??
    (input.relay === undefined ? direct : setRelayRouteOnUrl(direct, input.relay))
  );
};

export type PairingCodeFailure = "tooMany" | "notAllowed" | "unreachable" | "failed";

const tagOf = (error: unknown) =>
  typeof error === "object" && error !== null && "_tag" in error ? error._tag : undefined;

/**
 * Why this computer made no code, in the words the Phone page uses; never the request's own text,
 * which names an address and a transport error rather than what to do.
 */
export const pairingCodeFailure = (error: unknown): PairingCodeFailure => {
  const tag = tagOf(error);
  if (
    tag === "RemoteEnvironmentAuthUndeclaredStatusError" &&
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 429
  ) {
    return "tooMany";
  }
  if (
    tag === "EnvironmentOperationForbiddenError" ||
    tag === "EnvironmentScopeRequiredError" ||
    tag === "EnvironmentAuthInvalidError" ||
    tag === "EnvironmentHttpForbiddenError" ||
    tag === "EnvironmentHttpUnauthorizedError"
  ) {
    return "notAllowed";
  }
  if (tag === "RemoteEnvironmentAuthFetchError" || tag === "RemoteEnvironmentAuthTimeoutError") {
    return "unreachable";
  }
  return "failed";
};
