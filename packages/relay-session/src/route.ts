/** What a device needs to reach a host through a relay; it travels in the pairing link's fragment. */
export interface RelayRoute {
  /** The relay's HTTPS base URL. */
  readonly relayUrl: string;
  readonly hostId: string;
  /** The host's static X25519 key, base64url. */
  readonly hostKey: string;
  readonly deviceToken: string;
}

const FRAGMENT_KEYS = {
  relayUrl: "relay",
  hostId: "host",
  hostKey: "hk",
  deviceToken: "dt",
} as const satisfies Record<keyof RelayRoute, string>;

/** Adds the route to the link's fragment, keeping what is there, so it never reaches a server log. */
export const setRelayRouteOnUrl = (pairingUrl: string, route: RelayRoute): string => {
  const url = new URL(pairingUrl);
  const fragment = new URLSearchParams(url.hash.slice(1));
  for (const [field, key] of Object.entries(FRAGMENT_KEYS)) {
    fragment.set(key, route[field as keyof RelayRoute]);
  }
  url.hash = fragment.toString();
  return url.toString();
};

/**
 * The hosted web app's `/pair` link for a computer on the LibraOS Console's relay: the computer's
 * address in the query, its pairing code and the route only in the fragment. Settings and
 * `libraos pair` both share this one, so a link opens the same way from either.
 */
export const hostedRelayPairingUrl = (input: {
  readonly hostedAppUrl: string;
  readonly host: string;
  readonly credential: string;
  readonly route: RelayRoute;
}): string => {
  const url = new URL("/pair", input.hostedAppUrl);
  url.searchParams.set("host", input.host);
  url.hash = new URLSearchParams([["token", input.credential]]).toString();
  return setRelayRouteOnUrl(url.toString(), input.route);
};

/** The link without its relay route, so the device token does not stay in a browser's history. */
export const stripRelayRouteFromUrl = (pairingUrl: string): string => {
  const url = new URL(pairingUrl);
  const fragment = new URLSearchParams(url.hash.slice(1));
  for (const key of Object.values(FRAGMENT_KEYS)) fragment.delete(key);
  url.hash = fragment.toString();
  return url.toString();
};

/** The WebSocket subprotocol of every connection to the relay. */
export const RELAY_SUBPROTOCOL = "libraos-relay.1";

/**
 * The device token as one more offered subprotocol, for sockets that cannot send headers
 * (browsers). The relay selects only RELAY_SUBPROTOCOL, so the token is never sent back, and it
 * never reads a token from the URL.
 */
export const relayTokenProtocol = (token: string): string => `libraos-relay.token.${token}`;

/**
 * The relay closes every socket of a person whose plans don't include remote access with this
 * code. Pairing again does not help; an admin turning it on does, at any time.
 */
export const RELAY_CLOSE_NOT_ALLOWED = 4405;

/**
 * The relay closes a device's first connection with this code when its computer already has as
 * many devices as the plan allows. Removing one of them, or a plan with more, lets it in.
 */
export const RELAY_CLOSE_DEVICE_LIMIT = 4406;

/**
 * On a session the relay announced as an account device's, the host answers a POST here itself,
 * inside the encrypted session: a one-time pairing credential and its direct (LAN) addresses.
 */
export const RELAY_ACCOUNT_SESSION_PATH = "/.relay/v1/account-session";

/**
 * The host answers a DELETE here itself: the device that asks, over its own session, is removed
 * from the host and at the relay.
 */
export const RELAY_OWN_DEVICE_PATH = "/.relay/v1/device";

/** The route in a pairing link's fragment, or null when the link carries none or only part of it. */
export const readRelayRouteFromUrl = (pairingUrl: string): RelayRoute | null => {
  let fragment: URLSearchParams;
  try {
    fragment = new URLSearchParams(new URL(pairingUrl.trim()).hash.slice(1));
  } catch {
    return null;
  }
  const relayUrl = fragment.get(FRAGMENT_KEYS.relayUrl) ?? "";
  const hostId = fragment.get(FRAGMENT_KEYS.hostId) ?? "";
  const hostKey = fragment.get(FRAGMENT_KEYS.hostKey) ?? "";
  const deviceToken = fragment.get(FRAGMENT_KEYS.deviceToken) ?? "";
  if (relayHostLabel(hostId) === null || hostKey === "" || deviceToken === "") return null;
  try {
    // The device token travels on every connection, so plain http only on the same machine.
    const url = new URL(relayUrl);
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) return null;
  } catch {
    return null;
  }
  return { relayUrl, hostId, hostKey, deviceToken };
};

// Reserved by RFC 2606, so a request that escapes the relay transport fails instead of reaching
// a real host.
const RELAY_ORIGIN_SUFFIX = ".relay.invalid";
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host id as a DNS label, or null when it cannot be one; such a host is reached only directly. */
export const relayHostLabel = (hostId: string): string | null => {
  const label = hostId.toLowerCase();
  return HOST_LABEL.test(label) ? label : null;
};

/**
 * The address a client uses for a host it reaches through the relay. Nothing resolves it: the
 * device's relay transport carries every request to it inside the host's encrypted session.
 */
export const relayBaseUrl = (route: Pick<RelayRoute, "hostId">): string =>
  `https://${relayOriginHost(route.hostId)}/`;

/** The host name of relayBaseUrl, which the host also presents to its server as the request's host. */
export const relayOriginHost = (hostId: string): string => {
  const label = relayHostLabel(hostId);
  if (label === null) throw new Error("This relay host id cannot be an address.");
  return `${label}${RELAY_ORIGIN_SUFFIX}`;
};

/** The host label of an address made by relayBaseUrl (http, https, ws or wss), or null for any other. */
export const relayHostLabelOfUrl = (url: string): string | null => {
  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!hostname.endsWith(RELAY_ORIGIN_SUFFIX)) return null;
  const label = hostname.slice(0, -RELAY_ORIGIN_SUFFIX.length);
  return HOST_LABEL.test(label) ? label : null;
};

/** The WebSocket URL a device opens to reach the host through the relay. */
export const relayDeviceEndpoint = (route: Pick<RelayRoute, "relayUrl" | "hostId">): string => {
  const url = new URL(route.relayUrl);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/relay/v1/device`;
  url.search = new URLSearchParams([["host", route.hostId]]).toString();
  url.hash = "";
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url.toString();
};
