import { buildHostedPairingUrl } from "../../hostedPairing";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

export function resolveDesktopPairingUrl(endpointUrl: string, credential: string): string {
  const url = new URL(endpointUrl);
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential).toString();
}

/**
 * The hosted app's `/pair` link for this endpoint. Without a relay only an https endpoint qualifies,
 * since an https page cannot call plain http; a link that carries a relay route reaches the
 * computer through the relay whatever its address.
 */
export function resolveHostedPairingUrl(
  endpointUrl: string,
  credential: string,
  viaRelay = false,
): string | null {
  const url = new URL(endpointUrl);
  if (url.protocol !== "https:" && !viaRelay) {
    return null;
  }

  return buildHostedPairingUrl({
    host: endpointUrl,
    token: credential,
  });
}
