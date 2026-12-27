import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import type { AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import { describe, expect, it } from "vite-plus/test";

import {
  parseRemoteControlCommand,
  phoneThreadLink,
  remoteControlStep,
  webThreadLink,
} from "./remoteControl.logic";

const ref = { environmentId: "env 1" as EnvironmentId, threadId: "thread-1" as ThreadId };
const libraos = (over: Partial<NonNullable<RelayHostStatus["relay"]>> = {}) => ({
  relayUrl: "https://console.example",
  hostId: "host-1",
  online: true,
  notAllowed: false,
  removed: false,
  libraos: true,
  off: false,
  ...over,
});

describe("parseRemoteControlCommand", () => {
  it("reads the command only as the whole message", () => {
    expect(parseRemoteControlCommand("/remote-control")).toBe("on");
    expect(parseRemoteControlCommand("  /remote-control on ")).toBe("on");
    expect(parseRemoteControlCommand("/remote-control OFF")).toBe("off");
    expect(parseRemoteControlCommand("/remote-control status")).toBe("status");
    expect(parseRemoteControlCommand("/remote-control please")).toBeNull();
    expect(parseRemoteControlCommand("/remote-control\noff")).toBeNull();
    expect(parseRemoteControlCommand("run /remote-control")).toBeNull();
    expect(parseRemoteControlCommand("/remote-controller")).toBeNull();
  });
});

describe("remoteControlStep", () => {
  it("switches a LibraOS registration as the Phone page's switch does", () => {
    expect(
      remoteControlStep({ action: "on", relay: libraos({ off: true }), signedIn: true }),
    ).toEqual({ kind: "switch", off: false });
    expect(remoteControlStep({ action: "off", relay: libraos(), signedIn: true })).toEqual({
      kind: "switch",
      off: true,
    });
    expect(remoteControlStep({ action: "on", relay: libraos(), signedIn: true })).toEqual({
      kind: "show",
    });
    expect(
      remoteControlStep({ action: "off", relay: libraos({ off: true }), signedIn: true }),
    ).toEqual({ kind: "show" });
  });

  it("signs in first when not signed in, and registers a signed-in computer", () => {
    expect(remoteControlStep({ action: "on", relay: null, signedIn: false })).toEqual({
      kind: "signIn",
    });
    expect(remoteControlStep({ action: "on", relay: null, signedIn: true })).toEqual({
      kind: "register",
    });
    expect(
      remoteControlStep({ action: "on", relay: libraos({ removed: true }), signedIn: true }),
    ).toEqual({ kind: "register" });
  });

  it("only shows for status, and leaves a hand-set relay alone", () => {
    expect(remoteControlStep({ action: "status", relay: null, signedIn: false })).toEqual({
      kind: "show",
    });
    expect(
      remoteControlStep({ action: "status", relay: libraos({ off: true }), signedIn: true }),
    ).toEqual({ kind: "show" });
    for (const action of ["on", "off"] as const) {
      expect(
        remoteControlStep({ action, relay: libraos({ libraos: false }), signedIn: false }),
      ).toEqual({ kind: "show" });
    }
  });
});

describe("thread links", () => {
  it("opens the thread in the phone app", () => {
    expect(phoneThreadLink(ref)).toBe("t3code://threads/env%201/thread-1");
  });

  it("opens the thread on the web through the hosted app, else the network address", () => {
    const lan: AdvertisedEndpoint = {
      id: "desktop-lan:http://192.168.1.5:3773",
      label: "Local network",
      provider: { id: "desktop-core", label: "Desktop", kind: "private-network", isAddon: false },
      httpBaseUrl: "http://192.168.1.5:3773/",
      wsBaseUrl: "ws://192.168.1.5:3773/",
      reachability: "lan",
      compatibility: { hostedHttpsApp: "mixed-content-blocked", desktopApp: "compatible" },
      source: "desktop-core",
      status: "available",
    };
    expect(
      webThreadLink({
        ref,
        hostedAppUrl: "https://app.example",
        endpoints: [lan],
        serverUrl: null,
      }),
    ).toBe("https://app.example/threads/env%201/thread-1");
    expect(webThreadLink({ ref, hostedAppUrl: undefined, endpoints: [lan], serverUrl: null })).toBe(
      "http://192.168.1.5:3773/env%201/thread-1",
    );
    expect(
      webThreadLink({
        ref,
        hostedAppUrl: undefined,
        endpoints: [],
        serverUrl: "http://127.0.0.1:3773",
      }),
    ).toBeNull();
  });
});
