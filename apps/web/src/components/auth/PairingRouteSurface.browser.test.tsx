import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({ connect: vi.fn(), relayLink: null as string | null }));

vi.mock("../../connection/onboarding", () => ({ connectPairing: {} }));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.connect }));
vi.mock("../../environments/primary", () => ({
  peekPairingTokenFromUrl: () => null,
  stripPairingTokenFromUrl: () => undefined,
  submitServerAuthCredential: () => Promise.resolve(),
}));
vi.mock("../../hostedPairing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../hostedPairing")>()),
  markHostedPairingSubmitted: () => undefined,
  readHostedPairingRequest: () => ({ host: "backend.example.com", token: "one-time", label: "" }),
}));

vi.mock("../agentd/relay/relayPairingLink", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agentd/relay/relayPairingLink")>()),
  relayPairingUrl: () => state.relayLink,
  stripRelayRouteFromLocation: () => undefined,
}));

import { relayHostLabel } from "@t3tools/relay-session/route";
import * as Cause from "effect/Cause";

import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import { refusedRelayHostsAtom } from "../agentd/relay/browserRelayTransport";
import { HostedPairingRouteSurface } from "./PairingRouteSurface";

it("sends a link's pairing token only after the user confirms the backend", async () => {
  window.localStorage.removeItem("libraos.trustedPairingBackends");
  state.connect.mockReset();
  state.relayLink = null;
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
  await using screen = await render(<HostedPairingRouteSurface />);

  await expect.element(screen.getByText("https://backend.example.com")).toBeVisible();
  expect(state.connect).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Add backend" }).click();
  await vi.waitFor(() =>
    expect(state.connect).toHaveBeenCalledExactlyOnceWith({
      host: "backend.example.com",
      pairingCode: "one-time",
    }),
  );
});

it("pairs without asking again with a backend this browser already added", async () => {
  window.localStorage.removeItem("libraos.trustedPairingBackends");
  state.relayLink = null;
  state.connect.mockReset();
  state.connect.mockResolvedValue(AsyncResult.success(undefined));
  {
    await using screen = await render(<HostedPairingRouteSurface />);
    await screen.getByRole("button", { name: "Add backend" }).click();
    await expect.element(screen.getByText("Backend paired")).toBeVisible();
  }
  state.connect.mockClear();
  await using screen = await render(<HostedPairingRouteSurface />);
  await expect.element(screen.getByText("Backend paired")).toBeVisible();
  expect(state.connect).toHaveBeenCalledExactlyOnceWith({
    host: "backend.example.com",
    pairingCode: "one-time",
  });
  await expect.element(screen.getByRole("button", { name: "Add backend" })).not.toBeInTheDocument();
  window.localStorage.removeItem("libraos.trustedPairingBackends");
});

it("says the plan lacks remote access when the relay refused the link's computer for it", async () => {
  const hostId = "0123456789abcdef0123456789abcdef";
  state.relayLink =
    `https://next.example.test/pair?host=backend.example.com#token=one-time&relay=` +
    `https%3A%2F%2Fconsole.example.test&host=${hostId}&hk=${"A".repeat(43)}&dt=cgrd-device`;
  state.connect.mockReset();
  state.connect.mockImplementation(async () => {
    appAtomRegistry.set(refusedRelayHostsAtom, new Map([[relayHostLabel(hostId)!, "not-allowed"]]));
    return AsyncResult.failure(Cause.fail(new Error("Network request failed")));
  });
  await using screen = await render(
    <AppAtomRegistryProvider>
      <HostedPairingRouteSurface />
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("button", { name: "Add backend" }).click();
  await expect.element(screen.getByText(/isn't included in your LibraOS plan/)).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open Plans" }))
    .toHaveAttribute("href", "https://console.libraos.com/plans");
  await expect
    .element(screen.getByText(/Neither the backend nor its relay/))
    .not.toBeInTheDocument();
});
