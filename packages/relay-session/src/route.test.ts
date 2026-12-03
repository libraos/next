import { describe, expect, it } from "vite-plus/test";

import {
  hostedRelayPairingUrl,
  readRelayRouteFromUrl,
  relayBaseUrl,
  relayDeviceEndpoint,
  relayHostLabelOfUrl,
  type RelayRoute,
  setRelayRouteOnUrl,
  stripRelayRouteFromUrl,
} from "./route.ts";

const ROUTE: RelayRoute = {
  relayUrl: "https://relay.example.test",
  hostId: "0123456789abcdef0123456789abcdef",
  hostKey: "A".repeat(43),
  deviceToken: "device-token",
};

describe("relay route", () => {
  it("reads back the route a pairing link carries", () => {
    const url = setRelayRouteOnUrl("https://computer.example.test/pair#token=one-time", ROUTE);
    expect(readRelayRouteFromUrl(url)).toEqual(ROUTE);
    expect(readRelayRouteFromUrl("https://computer.example.test/pair#token=one-time")).toBeNull();
  });

  it("refuses a plain http relay unless it is on this machine", () => {
    const remote = setRelayRouteOnUrl("https://c.example.test/pair#token=t", {
      ...ROUTE,
      relayUrl: "http://relay.example.test",
    });
    const local = setRelayRouteOnUrl("https://c.example.test/pair#token=t", {
      ...ROUTE,
      relayUrl: "http://127.0.0.1:8787",
    });
    expect(readRelayRouteFromUrl(remote)).toBeNull();
    expect(readRelayRouteFromUrl(local)?.relayUrl).toBe("http://127.0.0.1:8787");
  });

  it("names a host by an address only the relay transport carries", () => {
    const base = relayBaseUrl(ROUTE);
    expect(base).toBe(`https://${ROUTE.hostId}.relay.invalid/`);
    expect(relayHostLabelOfUrl(`${base}api/x`)).toBe(ROUTE.hostId);
    expect(relayHostLabelOfUrl(base.replace("https", "wss"))).toBe(ROUTE.hostId);
    expect(relayHostLabelOfUrl("https://computer.example.test/")).toBeNull();
    expect(relayDeviceEndpoint(ROUTE)).toBe(
      `wss://relay.example.test/relay/v1/device?host=${ROUTE.hostId}`,
    );
  });

  it("strips the route from a link and keeps the rest of its fragment", () => {
    const routed = setRelayRouteOnUrl("https://hosted.example/pair?host=h#token=one-time", ROUTE);
    expect(stripRelayRouteFromUrl(routed)).toBe(
      "https://hosted.example/pair?host=h#token=one-time",
    );
    expect(stripRelayRouteFromUrl(routed)).not.toContain(ROUTE.deviceToken);
  });

  it("links the hosted app with the code and the route only in the fragment", () => {
    const link = hostedRelayPairingUrl({
      hostedAppUrl: "https://next.example.test/",
      host: "http://10.0.0.2:3773",
      credential: "one-time",
      route: ROUTE,
    });
    const url = new URL(link);
    expect(`${url.origin}${url.pathname}`).toBe("https://next.example.test/pair");
    expect([...url.searchParams]).toEqual([["host", "http://10.0.0.2:3773"]]);
    expect(new URLSearchParams(url.hash.slice(1)).get("token")).toBe("one-time");
    expect(readRelayRouteFromUrl(link)).toEqual(ROUTE);
    for (const secret of ["one-time", ROUTE.deviceToken]) {
      expect(`${url.pathname}${url.search}`).not.toContain(secret);
    }
  });
});
