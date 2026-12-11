import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { accountDevicesFromDiscovery } from "./allDevices.ts";
import type { RelayEnvironmentDiscoveryState } from "../relay/discovery.ts";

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
