import { readRelayRouteFromUrl } from "@t3tools/relay-session/route";
import { describe, expect, it } from "vite-plus/test";

import { pairingUrlKeepingRelayRoute } from "./pairingLinkRelay";

const ROUTE = {
  relayUrl: "https://relay.example.test",
  hostId: "0123456789abcdef0123456789abcdef",
  hostKey: "A".repeat(43),
  deviceToken: "device-token",
};
const LINK = `http://192.0.2.1:3773/pair#token=one-time&relay=${encodeURIComponent(
  ROUTE.relayUrl,
)}&host=${ROUTE.hostId}&hk=${ROUTE.hostKey}&dt=${ROUTE.deviceToken}`;

describe("pairingUrlKeepingRelayRoute", () => {
  it("keeps the link's relay route when its address and code are submitted", () => {
    const submitted = pairingUrlKeepingRelayRoute(
      ` ${LINK}\n`,
      "http://192.0.2.1:3773",
      "one-time",
    );
    expect(readRelayRouteFromUrl(submitted)).toEqual(ROUTE);
    expect(new URLSearchParams(new URL(submitted).hash.slice(1)).get("token")).toBe("one-time");
    expect(new URL(submitted).origin).toBe("http://192.0.2.1:3773");
  });

  it("drops the relay route once the address or the code is not the link's", () => {
    for (const [host, code] of [
      ["http://192.0.2.2:3773", "one-time"],
      ["http://192.0.2.1:3773", "typed-code"],
    ] as const) {
      const submitted = pairingUrlKeepingRelayRoute(LINK, host, code);
      expect(readRelayRouteFromUrl(submitted)).toBeNull();
      expect(new URLSearchParams(new URL(submitted).hash.slice(1)).get("token")).toBe(code);
    }
  });

  it("builds the plain link when the source carries no relay route", () => {
    expect(
      pairingUrlKeepingRelayRoute(
        "http://192.0.2.1:3773/pair#token=one-time",
        "http://192.0.2.1:3773",
        "one-time",
      ),
    ).toBe("http://192.0.2.1:3773/#token=one-time");
    expect(pairingUrlKeepingRelayRoute("", "192.0.2.1:3773", "one-time")).toBe(
      "http://192.0.2.1:3773/#token=one-time",
    );
  });
});
