import { useAtomValue } from "@effect/atom-react";
import { readRelayRouteFromUrl, relayHostLabel } from "@t3tools/relay-session/route";
import { useGT } from "gt-react-native";

import { refusedRelayHostsAtom } from "./relayTransport";

/** Why the relay refused this phone for a pairing link's computer, in words; null when it did not. */
export function useRelayPairingRefusal(pairingUrl: string): string | null {
  const gt = useGT();
  const refused = useAtomValue(refusedRelayHostsAtom);
  const route = pairingUrl === "" ? null : readRelayRouteFromUrl(pairingUrl);
  const label = route === null ? null : relayHostLabel(route.hostId);
  const refusal = label === null ? undefined : refused.get(label);
  if (refusal === "device-limit") {
    return gt`That computer already has as many phones and browsers as your LibraOS plan allows. Remove one in Settings → Phone on that computer, or choose a plan with more.`;
  }
  if (refusal === "not-allowed") {
    return gt`Remote access isn't part of your LibraOS plan, so this phone can't reach that computer through the relay.`;
  }
  return null;
}
