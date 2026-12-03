import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { readRelayRouteFromUrl, setRelayRouteOnUrl } from "@t3tools/relay-session/route";

import { buildHostedPairingUrl, readHostedPairingRequest } from "../../../hostedPairing";

import {
  isBlockedAsMixedContent,
  libraosHostedPairingUrl,
  relayPairingUrl,
} from "./relayPairingLink";

const ROUTE =
  "relay=https%3A%2F%2Frelay.example.test&host=0123456789abcdef0123456789abcdef&hk=" +
  "A".repeat(43) +
  "&dt=cgrd-device";

describe("relayPairingUrl", () => {
  it("keeps a link whose fragment carries a relay route", () => {
    const link = `https://next.example.test/pair?host=http%3A%2F%2F10.0.0.2%3A3773#token=abc&${ROUTE}`;
    expect(relayPairingUrl(` ${link} `)).toBe(link);
  });

  it("ignores a link or address without one", () => {
    expect(relayPairingUrl("http://10.0.0.2:3773/pair#token=abc")).toBeNull();
    expect(relayPairingUrl("10.0.0.2:3773")).toBeNull();
  });
});

describe("isBlockedAsMixedContent", () => {
  it("is true for a plain http host seen from an https page", () => {
    expect(isBlockedAsMixedContent("https://next.example.test/pair", "http://10.0.0.2:3773")).toBe(
      true,
    );
  });

  it("is false for loopback, https hosts and http pages", () => {
    expect(isBlockedAsMixedContent("https://next.example.test/", "http://127.0.0.1:3773")).toBe(
      false,
    );
    expect(isBlockedAsMixedContent("https://next.example.test/", "http://localhost:3773")).toBe(
      false,
    );
    expect(isBlockedAsMixedContent("https://next.example.test/", "https://10.0.0.2:3773")).toBe(
      false,
    );
    expect(isBlockedAsMixedContent("http://next.example.test/", "http://10.0.0.2:3773")).toBe(
      false,
    );
  });
});

describe("libraosHostedPairingUrl", () => {
  const relay = {
    relayUrl: "https://console.example.test",
    hostId: "0123456789abcdef0123456789abcdef",
    hostKey: "A".repeat(43),
    deviceToken: "cgrd-device-secret",
    libraos: true,
  };
  afterEach(() => vi.unstubAllEnvs());

  it("opens the hosted app, with the code and the route only in the fragment", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://next.example.test");
    const link = libraosHostedPairingUrl({
      host: "http://10.0.0.2:3773",
      credential: "pairing-code",
      relay,
    })!;
    const url = new URL(link);
    expect(url.origin).toBe("https://next.example.test");
    expect(url.pathname).toBe("/pair");
    expect(url.searchParams.get("host")).toBe("http://10.0.0.2:3773");
    for (const secret of ["pairing-code", relay.deviceToken]) {
      expect(`${url.pathname}${url.search}`).not.toContain(secret);
    }
    expect(new URLSearchParams(url.hash.slice(1)).get("token")).toBe("pairing-code");
    expect(readRelayRouteFromUrl(link)).toMatchObject({ deviceToken: relay.deviceToken });
    expect(link).not.toContain("libraos");
    // The hosted /pair link this app makes for any computer, with the route added.
    expect(link).toBe(
      setRelayRouteOnUrl(
        buildHostedPairingUrl({ host: "http://10.0.0.2:3773", token: "pairing-code" })!,
        relay,
      ),
    );
    expect(readHostedPairingRequest(url)).toEqual({
      host: "http://10.0.0.2:3773",
      token: "pairing-code",
      label: "",
    });
  });

  it("is null for another relay's route or a build with no hosted app", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://next.example.test");
    const host = "http://10.0.0.2:3773";
    expect(
      libraosHostedPairingUrl({ host, credential: "c", relay: { ...relay, libraos: false } }),
    ).toBeNull();
    expect(libraosHostedPairingUrl({ host, credential: "c", relay: undefined })).toBeNull();
    vi.stubEnv("VITE_HOSTED_APP_URL", "");
    expect(libraosHostedPairingUrl({ host, credential: "c", relay })).toBeNull();
  });
});
