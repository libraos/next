/// <reference types="node" />
// oxlint-disable effecttsgo/global-console, effecttsgo/global-fetch -- This standalone benchmark prints results and compares the relay with Node's direct HTTP transport.
// A phone-style device through libraos-relay.1, timed: tunnel open, then round trips of
// GET /.well-known/t3/environment via the relay and direct.
// Usage: <pairing url on stdin> node relay-latency.ts <direct-host-url> [samples]
// The link comes on stdin, never argv: it carries a relay device token.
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

const direct = process.argv[2]!;
const samples = Number(process.argv[3] ?? 10);
let link = "";
for await (const chunk of process.stdin) link += chunk;
link = link.trim();
const route = readRelayRouteFromUrl(link);
if (route === null) throw new Error("link has no relay route");
const pairingCode = getPairingTokenFromUrl(new URL(link)) ?? undefined;
console.log("route", { relayUrl: route.relayUrl, hostId: route.hostId, base: relayBaseUrl(route) });

const ms = (start: number) => Math.round((performance.now() - start) * 10) / 10;
const opening = performance.now();
const tunnel = await openRelayTunnel({
  route,
  deviceKeys: generateKeyPair(),
  ...(pairingCode ? { pairingCode } : {}),
  connect: (url, protocols, { headers }) =>
    new WebSocket(url, { protocols: [...protocols], headers }),
});
console.log("tunnel open:", tunnel.isOpen(), "in", ms(opening), "ms");

const path = "/.well-known/t3/environment";
const first = await tunnel.fetch(new URL(path, relayBaseUrl(route)).toString());
console.log(`GET ${path} ->`, first.status, (await first.text()).slice(0, 120));

const time = async (get: () => Promise<Response>) => {
  const runs: number[] = [];
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const response = await get();
    await response.arrayBuffer();
    if (response.status !== 200) throw new Error(`status ${response.status}`);
    runs.push(ms(start));
  }
  const sorted = [...runs].sort((a, b) => a - b);
  return {
    runs,
    median: sorted[Math.floor(sorted.length / 2)],
    min: sorted[0],
    max: sorted.at(-1),
  };
};
console.log(
  "relay ",
  JSON.stringify(await time(() => tunnel.fetch(new URL(path, relayBaseUrl(route)).toString()))),
);
console.log("direct", JSON.stringify(await time(() => fetch(new URL(path, direct)))));
tunnel.close();
process.exit(0);
