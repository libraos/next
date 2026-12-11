import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import {
  accountDevicesFromDiscovery,
  deriveAllDevices,
  type AccountDevice,
  type ScannedDevice,
} from "./allDevices.ts";
import type { RelayEnvironmentDiscoveryState } from "../relay/discovery.ts";

const scanned = (overrides: Partial<ScannedDevice> = {}): ScannedDevice => ({
  environmentId: "env-studio",
  hostId: "host-studio",
  name: "Studio Mac",
  online: true,
  route: "lan",
  ...overrides,
});

const account = (overrides: Partial<AccountDevice> = {}): AccountDevice => ({
  environmentId: "env-studio",
  hostId: "host-studio",
  name: "Studio Mac",
  online: true,
  ...overrides,
});

describe("deriveAllDevices", () => {
  it("deriveAllDevices merges a scanned and an account entry for one host into one row, LAN preferred", () => {
    const rows = deriveAllDevices(
      [scanned({ route: "lan" })],
      [account({ name: "Studio Mac (account)" })],
      new Map([["env-studio", [{ id: "ws-1", name: "build-box" }]]]),
    );

    expect(rows).toEqual([
      {
        environmentId: "env-studio",
        hostId: "host-studio",
        name: "Studio Mac",
        online: true,
        route: "lan",
        workspaces: [{ id: "ws-1", name: "build-box" }],
        scanned: true,
        account: true,
      },
    ]);
  });

  it("matches an account entry to a scanned one by relay host id when the ids differ", () => {
    const rows = deriveAllDevices(
      [scanned({ environmentId: "env-a", route: "relay" })],
      [account({ environmentId: "env-b" })],
      new Map(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ environmentId: "env-a", route: "relay", account: true });
  });

  it("keeps the account's reason for a computer the scanned route cannot reach", () => {
    const rows = deriveAllDevices(
      [scanned({ online: false, route: null })],
      [account({ online: false, unavailableReason: "offline" })],
      new Map(),
    );
    expect(rows).toEqual([
      expect.objectContaining({ online: false, route: null, unavailableReason: "offline" }),
    ]);
  });

  it("lists account-only and scanned-only computers, online ones first, then by name", () => {
    const rows = deriveAllDevices(
      [scanned({ environmentId: "env-z", hostId: undefined, name: "Zeta", route: "lan" })],
      [
        account({ environmentId: "env-l", hostId: "host-l", name: "Laptop", online: false }),
        account({ environmentId: "env-o", hostId: "host-o", name: "Office Linux" }),
      ],
      new Map(),
    );
    expect(rows.map((row) => [row.name, row.online, row.route, row.unavailableReason])).toEqual([
      ["Office Linux", true, null, undefined],
      ["Zeta", true, "lan", undefined],
      ["Laptop", false, null, "offline"],
    ]);
  });
});

describe("accountDevicesFromDiscovery", () => {
  const endpoint = {
    httpBaseUrl: "https://console.example.com/relay/v1",
    wsBaseUrl: "wss://console.example.com/relay/v1",
    providerKind: "cloudflare_tunnel" as const,
  };
  const record = (environmentId: string, label: string) => ({
    environmentId: environmentId as never,
    label,
    endpoint,
    linkedAt: "2026-12-11T00:00:00.000Z",
  });

  it("maps the account listing's availability to online and a reason", () => {
    const state: RelayEnvironmentDiscoveryState = {
      environments: new Map([
        [
          "env-on",
          {
            environment: record("env-on", "On"),
            availability: "online",
            status: Option.none(),
            error: Option.none(),
          },
        ],
        [
          "env-off",
          {
            environment: record("env-off", "Off"),
            availability: "offline",
            status: Option.none(),
            error: Option.none(),
          },
        ],
        [
          "env-checking",
          {
            environment: record("env-checking", "Checking"),
            availability: "checking",
            status: Option.none(),
            error: Option.none(),
          },
        ],
      ]),
      listed: true,
      refreshing: false,
      offline: false,
      error: Option.none(),
    };
    expect(accountDevicesFromDiscovery(state)).toEqual([
      { environmentId: "env-on", name: "On", online: true },
      { environmentId: "env-off", name: "Off", online: false, unavailableReason: "offline" },
      { environmentId: "env-checking", name: "Checking", online: false },
    ]);
  });
});
