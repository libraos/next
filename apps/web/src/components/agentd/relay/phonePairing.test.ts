import type { AuthPairingRelayRoute } from "@t3tools/contracts/auth";
import type { AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import { readRelayRouteFromUrl } from "@t3tools/relay-session/route";
import { expect, it } from "vite-plus/test";

import { phonePairingUrl } from "./phonePairing";

const relay = {
  relayUrl: "https://relay.example.com",
  hostId: "host-1",
  hostKey: "host-key",
  deviceToken: "device-token",
  deviceId: "device-1",
} as AuthPairingRelayRoute;
const lan = {
  id: "lan",
  httpBaseUrl: "http://192.168.1.20:3773",
  status: "available",
  reachability: "lan",
} as unknown as AdvertisedEndpoint;
const LOCAL = "http://127.0.0.1:3773";

it("uses this network's address, with the relay route when remote access is on", () => {
  const onNetwork = phonePairingUrl({
    endpoints: [lan],
    serverUrl: LOCAL,
    credential: "c0de",
    relay: undefined,
  });
  expect(onNetwork).toBe("http://192.168.1.20:3773/pair#token=c0de");

  const both = phonePairingUrl({ endpoints: [lan], serverUrl: LOCAL, credential: "c0de", relay });
  expect(both?.startsWith("http://192.168.1.20:3773/pair#")).toBe(true);
  expect(readRelayRouteFromUrl(both ?? "")).toMatchObject({ hostId: "host-1" });
});

it("goes through the relay alone when no address here is reachable, and gives none without either", () => {
  const relayOnly = phonePairingUrl({ endpoints: [], serverUrl: LOCAL, credential: "c0de", relay });
  expect(readRelayRouteFromUrl(relayOnly ?? "")).toMatchObject({ hostId: "host-1" });
  expect(
    phonePairingUrl({ endpoints: [], serverUrl: LOCAL, credential: "c0de", relay: undefined }),
  ).toBeNull();
  // A browser that reached the server at a network address can hand that address on.
  expect(
    phonePairingUrl({
      endpoints: [],
      serverUrl: "http://192.168.1.20:3773",
      credential: "c0de",
      relay: undefined,
    }),
  ).toBe("http://192.168.1.20:3773/pair#token=c0de");
});
