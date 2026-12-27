import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import type { AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { hostedThreadLink } from "@t3tools/shared/threadLinks";

import { isQrShareableEndpoint } from "../../settings/ConnectionsSettings.logic";

export type RemoteControlAction = "on" | "off" | "status";

/** `/remote-control`, `/remote-control on|off|status`, as the whole message. */
export function parseRemoteControlCommand(text: string): RemoteControlAction | null {
  const match = /^\/remote-control(?:[^\S\n]+(on|off|status))?\s*$/i.exec(text.trim());
  if (match === null) return null;
  const action = match[1]?.toLowerCase();
  return action === "off" || action === "status" ? action : "on";
}

/** The composer's `/remote-control` command, shown by its command like every other built-in one. */
export function remoteControlSlashItem(description: string) {
  return {
    id: "slash:remote-control",
    type: "slash-command",
    command: "remote-control",
    label: "/remote-control",
    description,
  } as const;
}

/** The scheme the LibraOS phone app opens; apps/mobile's production variant registers it. */
const PHONE_APP_SCHEME = "t3code";

/** Opens the thread in the LibraOS app on a phone that reaches this computer. */
export const phoneThreadLink = (ref: ScopedThreadRef) =>
  `${PHONE_APP_SCHEME}://threads/${encodeURIComponent(ref.environmentId)}/${encodeURIComponent(ref.threadId)}`;

const reachesOnlyThisComputer = (url: string) => {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return true;
  }
};

/**
 * Opens the thread in a browser: the hosted web app when this build has one, which reaches the
 * computer through the relay; else the computer's own address on the network. Null when no other
 * device could open either.
 */
export function webThreadLink(input: {
  readonly ref: ScopedThreadRef;
  readonly hostedAppUrl: string | undefined;
  readonly endpoints: ReadonlyArray<AdvertisedEndpoint>;
  /** The address this client reaches the server at. */
  readonly serverUrl: string | null;
}): string | null {
  if (input.hostedAppUrl !== undefined) return hostedThreadLink(input.ref, input.hostedAppUrl);
  const onNetwork = input.endpoints.find(isQrShareableEndpoint)?.httpBaseUrl;
  const host =
    onNetwork ??
    (input.serverUrl !== null && !reachesOnlyThisComputer(input.serverUrl)
      ? input.serverUrl
      : null);
  if (host === null) return null;
  const path = `/${encodeURIComponent(input.ref.environmentId)}/${encodeURIComponent(input.ref.threadId)}`;
  return new URL(path, host).toString();
}

export type RemoteControlStep =
  /** Nothing to do: show what is. */
  | { readonly kind: "show" }
  /** Switch the LibraOS registration on or off, as the Settings → Phone switch does. */
  | { readonly kind: "switch"; readonly off: boolean }
  /** Not signed in to LibraOS: sign in first; the sign-in turns remote access on. */
  | { readonly kind: "signIn" }
  /** Signed in, but this computer is not registered: approve it in the browser, as Settings does. */
  | { readonly kind: "register" };

/** What running the command does next, from what the server says now. */
export function remoteControlStep(input: {
  readonly action: RemoteControlAction;
  readonly relay: RelayHostStatus["relay"];
  readonly signedIn: boolean;
}): RemoteControlStep {
  const { action, relay } = input;
  if (action === "status") return { kind: "show" };
  // A relay set up with `lnext relay connect` has no switch here, as on the Phone page.
  if (relay !== null && !relay.libraos) return { kind: "show" };
  if (action === "off") {
    return relay !== null && !relay.off ? { kind: "switch", off: true } : { kind: "show" };
  }
  if (relay !== null && !relay.removed) {
    return relay.off ? { kind: "switch", off: false } : { kind: "show" };
  }
  return input.signedIn ? { kind: "register" } : { kind: "signIn" };
}
