import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import { describe, expect, it } from "vite-plus/test";

import {
  buildPairingUrl,
  extractPairingUrlFromQrPayload,
  pairingUrlToSubmit,
  isLoopbackPairingUrl,
  parsePairingUrl,
} from "./pairing";

describe("isLoopbackPairingUrl", () => {
  it.each([
    ["http://127.0.0.1:3773/#token=a", true],
    ["http://localhost:3773/pair#token=a", true],
    ["http://[::1]:3773/#token=a", true],
    ["http://192.168.1.20:3773/#token=a", false],
    ["https://box.tailnet.ts.net/#token=a", false],
    ["not a url", false],
  ])("%s → %s", (url, loopback) => {
    expect(isLoopbackPairingUrl(url)).toBe(loopback);
  });
});

describe("buildPairingUrl", () => {
  it("uses HTTP for a schemeless IP address", () => {
    expect(buildPairingUrl("192.168.1.100:3773", "pairing-token")).toBe(
      "http://192.168.1.100:3773/#token=pairing-token",
    );
  });

  it("keeps HTTPS as the default for a schemeless hostname", () => {
    expect(buildPairingUrl("remote.example.com", "pairing-token")).toBe(
      "https://remote.example.com/#token=pairing-token",
    );
  });

  it("pairs with the address's own origin when the address carries a query", () => {
    const pairingUrl = buildPairingUrl(
      "https://remote.example.com/?host=https%3A%2F%2Fother.example.com",
      "pairing-token",
    );

    expect(pairingUrl).toBe("https://remote.example.com/#token=pairing-token");
    expect(resolveRemotePairingTarget({ pairingUrl })).toEqual({
      credential: "pairing-token",
      httpBaseUrl: "https://remote.example.com/",
      wsBaseUrl: "wss://remote.example.com/",
    });
  });
});

describe("extractPairingUrlFromQrPayload", () => {
  it.each(["t3code", "t3code-dev", "t3code-preview", "t3nitro", "t3nitro-dev"])(
    "unwraps %s:// deep links that carry an encoded pairing url",
    (scheme) => {
      expect(
        extractPairingUrlFromQrPayload(
          `${scheme}://pair?pairingUrl=https%3A%2F%2Fremote.example.com%2Fpair%23token%3Dpairing-token`,
        ),
      ).toBe("https://remote.example.com/pair#token=pairing-token");
    },
  );
});

describe("parsePairingUrl", () => {
  it("reads hosted pairing links into backend host fields", () => {
    expect(
      parsePairingUrl(
        "https://app.t3.codes/pair?host=https%3A%2F%2Fdesktop.tailnet.ts.net%2F#token=pairing-token",
      ),
    ).toEqual({
      host: "https://desktop.tailnet.ts.net",
      code: "pairing-token",
    });
  });
});

describe("pairingUrlToSubmit", () => {
  const scanned =
    "https://desktop.example.com/pair#token=pairing-token&relay=https%3A%2F%2Frelay.example.com";

  it("keeps the scanned link, with what it says about the relay, while the fields are unchanged", () => {
    expect(pairingUrlToSubmit(scanned, "https://desktop.example.com", "pairing-token")).toBe(
      scanned,
    );
  });

  it("keeps a hosted link whose address the form shows in another spelling", () => {
    const hosted =
      "https://app.example.com/pair?host=Box.Example.com%2Ft3#token=pairing-token&relay=https%3A%2F%2Frelay.example.com";
    const { host, code } = parsePairingUrl(hosted);
    expect(host).toBe("Box.Example.com/t3");
    expect(pairingUrlToSubmit(hosted, host, code)).toBe(hosted);
  });

  it("builds the link from the fields once either was edited", () => {
    expect(pairingUrlToSubmit(scanned, "https://other.example.com", "pairing-token")).toBe(
      "https://other.example.com/#token=pairing-token",
    );
    expect(pairingUrlToSubmit(scanned, "https://desktop.example.com", "typed")).toBe(
      "https://desktop.example.com/#token=typed",
    );
    expect(pairingUrlToSubmit("", "https://desktop.example.com", "typed")).toBe(
      "https://desktop.example.com/#token=typed",
    );
  });
});
