import { readRelayRouteFromUrl, setRelayRouteOnUrl } from "@t3tools/relay-session/route";

import { buildPairingUrl, parsePairingUrl } from "../../connection/pairing";

/**
 * The link the pairing form submits. The form splits a scanned or pasted link into address and
 * code, which drops the rest of its fragment; the link's relay route is put back while both are
 * still the link's own, so it never follows an address or code the user typed instead.
 */
export function pairingUrlKeepingRelayRoute(sourceLink: string, host: string, code: string) {
  const pairingUrl = buildPairingUrl(host, code);
  const route = readRelayRouteFromUrl(sourceLink);
  if (route === null || pairingUrl === "") return pairingUrl;
  const source = parsePairingUrl(sourceLink);
  const submitted = parsePairingUrl(pairingUrl);
  if (source.code === "" || source.host !== submitted.host || source.code !== submitted.code) {
    return pairingUrl;
  }
  try {
    return setRelayRouteOnUrl(pairingUrl, route);
  } catch {
    return pairingUrl;
  }
}
