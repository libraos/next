import { describe, expect, it } from "vite-plus/test";

import {
  browserDeviceSocketFactory,
  type DeviceSocket,
  type DeviceSocketAuth,
  openRelayTunnel,
  RelayTunnelError,
} from "./device.ts";
import { createRelayRouter, RELAY_PENDING_APPROVAL_CODE } from "./deviceRouter.ts";
import { generateKeyPair } from "./noise.ts";
import { RELAY_SUBPROTOCOL, relayBaseUrl, type RelayRoute } from "./route.ts";
import { SessionCloseCode } from "./session.ts";

const ROUTE: RelayRoute = {
  relayUrl: "https://relay.example.test",
  hostId: "0123456789abcdef0123456789abcdef",
  hostKey: "A".repeat(43),
  deviceToken: "cgrd-device_token-1",
};

const closedSocket = (code = 4401): DeviceSocket => {
  const socket: DeviceSocket = {
    binaryType: "",
    readyState: 3,
    onopen: null,
    onmessage: null,
    onclose: null,
    onerror: null,
    send: () => {},
    close: () => {},
  };
  // The relay refuses at once, so the tunnel ends without a handshake.
  queueMicrotask(() => socket.onclose?.({ code, reason: "refused" }));
  return socket;
};

describe("relay device socket", () => {
  it("offers the token as a header and as a subprotocol, never in the URL", async () => {
    const calls: Array<{ url: string; protocols: ReadonlyArray<string>; auth: DeviceSocketAuth }> =
      [];
    const opening = openRelayTunnel({
      route: ROUTE,
      deviceKeys: generateKeyPair(),
      connect: (url, protocols, auth) => {
        calls.push({ url, protocols, auth });
        return closedSocket();
      },
    });
    await expect(opening).rejects.toMatchObject({ failure: "unauthorized" });
    expect(calls).toEqual([
      {
        url: `wss://relay.example.test/relay/v1/device?host=${ROUTE.hostId}`,
        protocols: [RELAY_SUBPROTOCOL],
        auth: {
          headers: { authorization: `Bearer ${ROUTE.deviceToken}` },
          tokenProtocol: `libraos-relay.token.${ROUTE.deviceToken}`,
        },
      },
    ]);
    expect(calls[0]!.url).not.toContain(ROUTE.deviceToken);
  });

  it("opens a browser's socket with the token after the relay subprotocol", () => {
    const opened: Array<{ url: string; protocols: Array<string> }> = [];
    function FakeBrowserWebSocket(url: string, protocols: Array<string>) {
      opened.push({ url, protocols });
    }
    browserDeviceSocketFactory(FakeBrowserWebSocket as never)(
      "wss://relay/x",
      [RELAY_SUBPROTOCOL],
      {
        headers: { authorization: "Bearer t" },
        tokenProtocol: "libraos-relay.token.t",
      },
    );
    expect(opened).toEqual([
      { url: "wss://relay/x", protocols: [RELAY_SUBPROTOCOL, "libraos-relay.token.t"] },
    ]);
  });

  it("fails as unauthorized when the browser refuses the token as a subprotocol", async () => {
    const opening = openRelayTunnel({
      route: { ...ROUTE, deviceToken: "not a token" },
      deviceKeys: generateKeyPair(),
      connect: () => {
        throw new SyntaxError("The subprotocol is invalid.");
      },
    });
    await expect(opening).rejects.toBeInstanceOf(RelayTunnelError);
    await expect(opening).rejects.toMatchObject({ failure: "unauthorized" });
  });

  it("reports a computer that already has as many devices as the plan allows", async () => {
    const refused: Array<string> = [];
    const router = createRelayRouter({
      load: async () => ({ route: ROUTE, deviceSecretKey: generateKeyPair().secretKey }),
      onPaired: () => {},
      onRefused: (_label, reason) => refused.push(reason),
      connect: () => closedSocket(4406),
      randomBytes: (length) => new Uint8Array(length),
    });
    const fetchViaRelay = router.fetch(() => Promise.reject(new Error("not the relay")));
    await expect(fetchViaRelay(`${relayBaseUrl(ROUTE)}/api/x`)).rejects.toThrow();
    expect(refused).toEqual(["device-limit"]);
  });

  it("answers a request with pending_approval while the computer waits to approve this device", async () => {
    const refused: Array<string> = [];
    const router = createRelayRouter({
      load: async () => ({ route: ROUTE, deviceSecretKey: generateKeyPair().secretKey }),
      onPaired: () => {},
      onRefused: (_label, reason) => refused.push(reason),
      connect: () => closedSocket(SessionCloseCode.PENDING_APPROVAL),
      randomBytes: () => generateKeyPair().secretKey,
    });
    const response = await router.fetch(() => Promise.reject(new Error("not the relay")))(
      `${relayBaseUrl(ROUTE)}.relay/v1/account-session`,
      { method: "POST" },
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ code: RELAY_PENDING_APPROVAL_CODE });
    // Waiting is not a refusal: the saved route stays and the next try opens a new tunnel.
    expect(refused).toEqual([]);
  });
});
