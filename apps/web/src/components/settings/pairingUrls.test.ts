import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { resolveDesktopPairingUrl, resolveHostedPairingUrl } from "./pairingUrls";

describe("settings pairing URL helpers", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses direct backend pairing URLs for HTTP endpoints and builds without a hosted app", () => {
    expect(resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBeNull();
    expect(resolveHostedPairingUrl("https://host.example.ts.net:3773", "PAIRCODE")).toBeNull();
    expect(resolveDesktopPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBe(
      "http://192.168.1.44:3773/pair#token=PAIRCODE",
    );
  });

  it("uses hosted pairing URLs for HTTPS endpoints", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.t3.codes");

    expect(resolveHostedPairingUrl("https://host.tailnet.example.ts.net:3773", "PAIRCODE")).toBe(
      "https://preview.t3.codes/pair?host=https%3A%2F%2Fhost.tailnet.example.ts.net%3A3773#token=PAIRCODE",
    );
  });

  it("opens the hosted app for a plain http endpoint when the link carries a relay route", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://next.example.test");

    expect(resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE")).toBeNull();
    const link = resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE", true);
    expect(link).toBe(
      "https://next.example.test/pair?host=http%3A%2F%2F192.168.1.44%3A3773#token=PAIRCODE",
    );
    const url = new URL(link ?? "");
    expect(url.search).not.toContain("PAIRCODE");
    expect(url.pathname).not.toContain("PAIRCODE");
  });

  it("keeps the direct link with a relay route in a build without a hosted app", () => {
    expect(resolveHostedPairingUrl("http://192.168.1.44:3773", "PAIRCODE", true)).toBeNull();
  });
});
