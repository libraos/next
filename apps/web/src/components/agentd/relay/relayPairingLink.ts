import {
  hostedRelayPairingUrl,
  readRelayRouteFromUrl,
  stripRelayRouteFromUrl,
} from "@t3tools/relay-session/route";
import type { AuthPairingRelayRoute } from "@t3tools/contracts/auth";

import { configuredHostedAppUrl } from "../../../hostedPairing";

/**
 * The pairing link itself when its fragment carries a relay route, so pairing may go through the
 * relay when the link's own address does not answer (another network, or plain http from an
 * https page). Null for any other text, which is paired by host and code as before.
 */
export const relayPairingUrl = (text: string): string | null => {
  const trimmed = text.trim();
  return readRelayRouteFromUrl(trimmed) === null ? null : trimmed;
};

/** Takes the relay route out of the address bar; its device token is a credential. */
export const stripRelayRouteFromLocation = () => {
  const current = window.location.href;
  if (readRelayRouteFromUrl(current) === null) return;
  window.history.replaceState(
    window.history.state,
    document.title,
    stripRelayRouteFromUrl(current),
  );
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether a page at pageUrl cannot reach hostOrigin at all: an https page may not call plain http,
 * except on loopback. Such a host is reachable from there only through a relay.
 */
export const isBlockedAsMixedContent = (pageUrl: string, hostOrigin: string): boolean => {
  try {
    const page = new URL(pageUrl);
    const host = new URL(hostOrigin);
    return (
      page.protocol === "https:" && host.protocol === "http:" && !LOOPBACK_HOSTS.has(host.hostname)
    );
  } catch {
    return false;
  }
};

/**
 * A link that opens the hosted web app when the route is the LibraOS Console's relay: the hosted
 * app reaches this computer from any network through it. The code and the route stay in the
 * fragment. Null when the route is another relay's or this build configures no hosted app.
 */
export const libraosHostedPairingUrl = (input: {
  readonly host: string;
  readonly credential: string;
  readonly relay: AuthPairingRelayRoute | undefined;
}): string | null => {
  const hostedAppUrl = configuredHostedAppUrl();
  if (input.relay?.libraos !== true || input.host === "" || hostedAppUrl === undefined) return null;
  return hostedRelayPairingUrl({
    hostedAppUrl,
    host: input.host,
    credential: input.credential,
    route: input.relay,
  });
};
