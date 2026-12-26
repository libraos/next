import { describe, expect, it } from "vite-plus/test";

<<<<<<< HEAD
import {
  buildHostedPairingUrl,
  hasHostedPairingRequest,
  markHostedPairingSubmitted,
  readHostedPairingRequest,
} from "./hostedPairing";
=======
import { hasHostedPairingRequest, readHostedPairingRequest } from "./hostedPairing";
>>>>>>> upstream/main

describe("hostedPairing", () => {
  it("reads hosted pairing host and query token parameters", () => {
    const url = new URL("https://app.t3.codes/pair?host=100.64.1.2:3773&token=ABCD1234");

    expect(readHostedPairingRequest(url)).toEqual({
      host: "100.64.1.2:3773",
      token: "ABCD1234",
      label: "",
    });
    expect(hasHostedPairingRequest(url)).toBe(true);
  });
<<<<<<< HEAD

  it("prefers hash tokens so generated hosted links do not put credentials in search params", () => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://preview.t3.codes");

    const url = new URL(
      buildHostedPairingUrl({
        host: "https://backend.example.com:3773",
        token: "pairing-token",
        label: "Workstation",
      })!,
    );

    expect(url.origin).toBe("https://preview.t3.codes");
    expect(url.pathname).toBe("/pair");
    expect(url.searchParams.get("host")).toBe("https://backend.example.com:3773");
    expect(url.searchParams.get("label")).toBe("Workstation");
    expect(url.searchParams.has("token")).toBe(false);
    expect(url.hash).toBe("#token=pairing-token");
  });

  // Last: the mark lasts for the page's life.
  it("stays on the pairing page once its token is submitted and stripped", () => {
    const stripped = new URL("https://next.example.test/pair?host=100.64.1.2:3773");
    expect(hasHostedPairingRequest(stripped)).toBe(false);
    markHostedPairingSubmitted();
    expect(hasHostedPairingRequest(stripped)).toBe(true);
  });
=======
>>>>>>> upstream/main
});
