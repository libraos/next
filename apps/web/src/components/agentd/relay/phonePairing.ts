import type { AdvertisedEndpoint, AuthPairingRelayRoute } from "@t3tools/contracts";
import { setRelayRouteOnUrl } from "@t3tools/relay-session/route";
import { isLoopbackHost } from "@t3tools/shared/preview";

import { isQrShareableEndpoint } from "../../settings/ConnectionsSettings.logic";
import { resolveDesktopPairingUrl } from "../../settings/pairingUrls";
import { libraosHostedPairingUrl } from "./relayPairingLink";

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
  const direct = resolveDesktopPairingUrl(host, input.credential);
  return (
    libraosHostedPairingUrl({ host, credential: input.credential, relay: input.relay }) ??
    (input.relay === undefined ? direct : setRelayRouteOnUrl(direct, input.relay))
  );
};
