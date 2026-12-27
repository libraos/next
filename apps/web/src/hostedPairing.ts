import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";

import { getPairingTokenFromUrl, setPairingTokenOnUrl } from "@t3tools/shared/remote";

export interface HostedPairingRequest {
  readonly host: string;
  readonly token: string;
  readonly label: string;
}

export type HostedAppChannel = "latest" | "nightly";

/** Undefined unless the build sets VITE_HOSTED_APP_URL: this build has no default hosted app. */
export function configuredHostedAppUrl(): string | undefined {
  return import.meta.env.VITE_HOSTED_APP_URL?.trim() || DEFAULT_HOSTED_APP_URL;
}

function configuredBackendUrl(): string {
  return import.meta.env.VITE_HTTP_URL?.trim() || import.meta.env.VITE_WS_URL?.trim() || "";
}

function configuredHostedAppChannel(): HostedAppChannel | null {
  const channel = import.meta.env.VITE_HOSTED_APP_CHANNEL?.trim().toLowerCase();
  return channel === "latest" || channel === "nightly" ? channel : null;
}

function originFromUrl(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

export function isHostedStaticApp(url?: URL): boolean {
  if (configuredBackendUrl()) {
    return false;
  }

  if (configuredHostedAppChannel()) {
    return true;
  }

  if (url === undefined && (typeof window === "undefined" || window.location === undefined)) {
    return false;
  }

  const hostedAppUrl = configuredHostedAppUrl();
  const hostedOrigin = hostedAppUrl === undefined ? null : originFromUrl(hostedAppUrl);
  return hostedOrigin !== null && (url ?? new URL(window.location.href)).origin === hostedOrigin;
}

export function readHostedPairingRequest(url: URL = new URL(window.location.href)) {
  const host = url.searchParams.get("host")?.trim() ?? "";
  const token = getPairingTokenFromUrl(url)?.trim() ?? "";
  const label = url.searchParams.get("label")?.trim() ?? "";

  if (!host || !token) {
    return null;
  }

  return {
    host,
    token,
    label,
  } satisfies HostedPairingRequest;
}

// The /pair page takes its one-time token out of the address before it pairs, and the router
// reads the address again then; this keeps the page up to show how pairing ended.
let hostedPairingSubmitted = false;

export function markHostedPairingSubmitted(): void {
  hostedPairingSubmitted = true;
}

export function hasHostedPairingRequest(url: URL = new URL(window.location.href)): boolean {
  return hostedPairingSubmitted || readHostedPairingRequest(url) !== null;
}

/** The hosted app's `/pair` link for a backend, whatever its address; null without a hosted app. */
export function buildHostedPairingUrl(input: {
  readonly host: string;
  readonly token: string;
  readonly label?: string | null;
}): string | null {
  const hostedAppUrl = configuredHostedAppUrl();
  if (hostedAppUrl === undefined) return null;
  const url = new URL("/pair", hostedAppUrl);
  url.searchParams.set("host", input.host);

  const label = input.label?.trim();
  if (label) {
    url.searchParams.set("label", label);
  }

  return setPairingTokenOnUrl(url, input.token).toString();
}

export function buildHostedChannelSelectionUrl(input: {
  readonly channel: HostedAppChannel;
}): string {
  // Only the hosted app offers this, so without a configured URL it is the current origin.
  const url = new URL("/__t3code/channel", configuredHostedAppUrl() ?? window.location.origin);
  url.searchParams.set("channel", input.channel);
  return url.toString();
}

// A browser asks before it adds a backend once: a pairing link anyone can send must not
// connect this browser to their computer unasked. After the person has added a backend
// here, later links to it (the same relay host and host key, or the same direct origin)
// pair without asking again. A relay host that presents a different key is asked anew.
const TRUSTED_BACKENDS_KEY = "libraos.trustedPairingBackends";

export function trustedBackendId(
  origin: string | null,
  relayRoute: { readonly hostId: string; readonly hostKey: string } | null,
): string | null {
  if (relayRoute !== null) return `relay:${relayRoute.hostId}:${relayRoute.hostKey}`;
  return origin === null ? null : `direct:${origin}`;
}

function readTrustedBackends(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(TRUSTED_BACKENDS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function isTrustedBackend(id: string | null): boolean {
  return id !== null && readTrustedBackends().includes(id);
}

export function rememberTrustedBackend(id: string | null): void {
  if (id === null) return;
  try {
    const ids = readTrustedBackends().filter((v) => v !== id);
    window.localStorage.setItem(TRUSTED_BACKENDS_KEY, JSON.stringify([id, ...ids].slice(0, 50)));
  } catch {
    // Without storage the browser asks again next time.
  }
}
