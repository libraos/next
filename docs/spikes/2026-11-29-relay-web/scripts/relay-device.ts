/// <reference types="node" />
// oxlint-disable effecttsgo/global-console -- Prints the relay smoke test results directly from a standalone Node script.
// A device (what the phone app does) reaching a host only through libraos-relay.1.
// Usage: node relay-device.ts '<pairing url with relay route>'
// Opens the Noise tunnel with the link's one-time code, then GETs the host's environment
// descriptor and pairs (POST /api/auth/bootstrap) through the tunnel.
import * as NodeModule from "node:module";

import {
  openRelayTunnel,
  type DeviceSocket,
} from "../../../../packages/relay-session/src/device.ts";
import { generateKeyPair } from "../../../../packages/relay-session/src/noise.ts";
import {
  readRelayRouteFromUrl,
  relayBaseUrl,
} from "../../../../packages/relay-session/src/route.ts";
import { getPairingTokenFromUrl } from "../../../../packages/shared/src/remote.ts";

const require = NodeModule.createRequire(
  new URL("../../../../apps/server/package.json", import.meta.url),
);
const { WebSocket } = require("undici") as {
  readonly WebSocket: new (
    url: string,
    options: { readonly protocols: string[]; readonly headers: Readonly<Record<string, string>> },
  ) => DeviceSocket;
};

const link = process.argv[2]!;
const route = readRelayRouteFromUrl(link);
if (route === null) throw new Error("link has no relay route");
const pairingCode = getPairingTokenFromUrl(new URL(link)) ?? undefined;
console.log("route", { relayUrl: route.relayUrl, hostId: route.hostId, base: relayBaseUrl(route) });

const tunnel = await openRelayTunnel({
  route,
  deviceKeys: generateKeyPair(),
  ...(pairingCode ? { pairingCode } : {}),
  connect: (url, protocols, { headers }) =>
    new WebSocket(url, { protocols: [...protocols], headers }),
});
console.log("tunnel open:", tunnel.isOpen());

const base = relayBaseUrl(route);
const descriptor = await tunnel.fetch(new URL("/.well-known/t3/environment", base).toString());
console.log(
  "GET /.well-known/t3/environment ->",
  descriptor.status,
  (await descriptor.text()).slice(0, 200),
);
tunnel.close();
process.exit(0);
