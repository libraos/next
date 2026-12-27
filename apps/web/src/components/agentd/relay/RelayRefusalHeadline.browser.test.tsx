import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  type ConnectionCatalogEntry,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { relayBaseUrl, relayHostLabel } from "@t3tools/relay-session/route";
import * as Option from "effect/Option";
import { expect, it } from "vite-plus/test";

import { render } from "../../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../../rpc/atomRegistry";
import { refusedRelayHostsAtom } from "./browserRelayTransport";
import { RelayRefusalHeadline } from "./RelayRefusalHeadline";

const HOST_ID = "0123456789abcdef0123456789abcdef";

const entryAt = (httpBaseUrl: string): ConnectionCatalogEntry => {
  const target = new BearerConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Laptop",
    connectionId: "connection-1",
  });
  return {
    target,
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: target.connectionId,
        environmentId: target.environmentId,
        label: target.label,
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace("https", "wss"),
      }),
    ),
    enabled: true,
  };
};

const show = (entry: ConnectionCatalogEntry) =>
  render(
    <AppAtomRegistryProvider>
      <RelayRefusalHeadline entry={entry}>Connection lost</RelayRefusalHeadline>
    </AppAtomRegistryProvider>,
  );

it("shows the plan message, not a lost connection, when the relay refused this browser for its plan", async () => {
  appAtomRegistry.set(
    refusedRelayHostsAtom,
    new Map([[relayHostLabel(HOST_ID)!, "not-allowed" as const]]),
  );
  await using screen = await show(entryAt(relayBaseUrl({ hostId: HOST_ID })));
  await expect.element(screen.getByText(/isn't included in your LibraOS plan/)).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open Plans" }))
    .toHaveAttribute("href", "https://console.libraos.com/plans");
  await expect.element(screen.getByText("Connection lost")).not.toBeInTheDocument();
});

it("keeps the usual headline for another refusal or a direct address", async () => {
  appAtomRegistry.set(
    refusedRelayHostsAtom,
    new Map([[relayHostLabel(HOST_ID)!, "unauthorized" as const]]),
  );
  {
    await using screen = await show(entryAt(relayBaseUrl({ hostId: HOST_ID })));
    await expect.element(screen.getByText("Connection lost")).toBeVisible();
  }
  appAtomRegistry.set(
    refusedRelayHostsAtom,
    new Map([[relayHostLabel(HOST_ID)!, "not-allowed" as const]]),
  );
  await using screen = await show(entryAt("https://laptop.example.test"));
  await expect.element(screen.getByText("Connection lost")).toBeVisible();
});
