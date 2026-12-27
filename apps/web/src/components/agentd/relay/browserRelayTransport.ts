import { ConnectionTransientError } from "@t3tools/client-runtime/connection";
import { makeRelayRouteKeys, makeRelaySessionTransport } from "@t3tools/client-runtime/relay";
import { browserDeviceSocketFactory } from "@t3tools/relay-session/device";
import type { RelayRefusal } from "@t3tools/relay-session/deviceRouter";
import * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react";

import { m } from "../../../i18n/messages";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { makeBrowserRelayRouteStore } from "./browserRelayRouteStore";

const randomBytes = (length: number) => crypto.getRandomValues(new Uint8Array(length));

/** Relay host labels whose relay or host refused this browser since it last got through, and why. */
export const refusedRelayHostsAtom = Atom.make(
  new Map<string, RelayRefusal>() as ReadonlyMap<string, RelayRefusal>,
).pipe(Atom.keepAlive);

const setRefused = (label: string, refusal: RelayRefusal | null) => {
  const current = appAtomRegistry.get(refusedRelayHostsAtom);
  if ((current.get(label) ?? null) === refusal) return;
  const next = new Map(current);
  if (refusal === null) next.delete(label);
  else next.set(label, refusal);
  appAtomRegistry.set(refusedRelayHostsAtom, next);
};

/** The web and desktop renderer's relay transport; see makeRelaySessionTransport. */
export const browserRelayTransport = makeRelaySessionTransport({
  store: makeBrowserRelayRouteStore(),
  connect: browserDeviceSocketFactory(),
  randomBytes,
  onOpened: (label) => setRefused(label, null),
  onRefused: setRefused,
});

export const browserRelayRouteKeys = makeRelayRouteKeys({
  transport: browserRelayTransport,
  newSecretKey: () => randomBytes(32),
  saveFailed: () =>
    new ConnectionTransientError({
      reason: "remote-unavailable",
      detail: m(msg("Could not save the relay keys in this browser.")),
    }),
});
