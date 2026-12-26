import { RegistryContext } from "@effect/atom-react";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  managedCapabilityDenial,
  type ManagedPolicySummary,
} from "@t3tools/contracts/managedPolicy";
import { readRelayRouteFromUrl } from "@t3tools/relay-session/route";
import type { ComponentProps } from "react";
import type * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { render } from "../../../test/render";
import { CreatePairingLink, PairingLinkListRow } from "./AuthorizedClientsSettings";

const localId = EnvironmentId.make("local");
const serviceId = EnvironmentId.make("service");

const state = vi.hoisted(() => ({
  primaryEnvironmentId: null as string | null,
  policiesAtom: null as unknown,
  createPairingCredential: vi.fn(),
}));

vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: (() => state.primaryEnvironmentId) as never,
}));
vi.mock(import("../../state/server"), async (original) => {
  const [actual, { Atom }] = await Promise.all([original(), import("effect/reactivity")]);
  const policiesAtom = Atom.make<ReadonlyMap<string, ManagedPolicySummary>>(new Map());
  state.policiesAtom = policiesAtom;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: Atom.family((environmentId: EnvironmentId) =>
        Atom.make((get) => {
          const managedPolicy = get(policiesAtom).get(environmentId);
          return managedPolicy === undefined ? undefined : { managedPolicy };
        }),
      ) as never,
    },
  };
});
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.createPairingCredential) as never,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: (() => true) as never,
}));

const remoteClientsOff: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop"] },
};

function setup(policies: ReadonlyArray<readonly [EnvironmentId, ManagedPolicySummary]>) {
  state.primaryEnvironmentId = localId;
  appAtomRegistry.set(
    state.policiesAtom as Atom.Writable<ReadonlyMap<string, ManagedPolicySummary>>,
    new Map(policies),
  );
}

const renderHeader = (environmentId: EnvironmentId) =>
  render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <CreatePairingLink
        environmentId={environmentId}
        onPairingLinkCreated={() => {}}
        delegatableScopes={[]}
      />
    </RegistryContext.Provider>,
  );

describe("CreatePairingLink", () => {
  const denial = managedCapabilityDenial(remoteClientsOff, "remoteClients")!;

  it("follows the selected service's policy, not the primary's", async () => {
    setup([[serviceId, remoteClientsOff]]);
    await using screen = await renderHeader(serviceId);

    await expect.element(screen.getByRole("group", { name: denial })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Create link" })).toBeDisabled();
  });

  it("creates the link when Enter is pressed in the client label field", async () => {
    setup([]);
    state.createPairingCredential.mockReset();
    state.createPairingCredential.mockReturnValue(new Promise(() => {}));
    await using screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <CreatePairingLink
          environmentId={localId}
          onPairingLinkCreated={() => {}}
          delegatableScopes={[...AuthStandardClientScopes]}
        />
      </RegistryContext.Provider>,
    );
    await screen.getByRole("button", { name: "Create link" }).click();
    const label = screen.getByPlaceholder("e.g. Living room iPad");
    await expect.element(label).toHaveFocus();
    await userEvent.keyboard("iPad{Enter}");

    await vi.waitFor(() => expect(state.createPairingCredential).toHaveBeenCalledTimes(1));
    expect(state.createPairingCredential).toHaveBeenCalledWith(
      expect.objectContaining({ input: expect.objectContaining({ label: "iPad" }) }),
    );
  });
});

describe("PairingLinkListRow", () => {
  const pairingLink = {
    id: "link-1",
    scopes: [...AuthStandardClientScopes],
    subject: "subject",
    createdAt: "2026-01-01T00:00:00.000Z",
    // Far enough out that the row never expires mid-test.
    expiresAt: "2999-01-01T00:00:00.000Z",
  };

  type RowOptions = {
    endpointUrl: string | null;
    shareOpen: boolean;
    endpoints?: ComponentProps<typeof PairingLinkListRow>["endpoints"];
    relay?: ComponentProps<typeof PairingLinkListRow>["relay"];
  };
  const row = (options: RowOptions) => (
    <PairingLinkListRow
      environmentId={localId}
      servedByEnvironment={false}
      endpointUrl={options.endpointUrl}
      endpoints={options.endpoints ?? []}
      defaultEndpointKey={null}
      pairingLink={pairingLink}
      credential="PAIRCODE"
      relay={options.relay}
      defaultShareOpen={options.shareOpen}
      revokingPairingLinkId={null}
      onRevoke={() => {}}
      canRevoke
    />
  );
  const renderRow = (options: RowOptions) => render(row(options));

  it("confirms a copied pairing code on the button", async () => {
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderRow({ endpointUrl: null, shareOpen: false });

    await screen.getByRole("button", { name: "Copy code" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(write).toHaveBeenCalledWith("PAIRCODE");
  });

  it("confirms only the button whose value was copied", async () => {
    using _write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using screen = await renderRow({
      endpointUrl: "http://192.168.1.5:3773",
      shareOpen: true,
    });

    await screen.getByRole("button", { name: "Copy link" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Copy code only" })).toBeVisible();
  });

  // Upstream's own rule links a plain http address to itself, which a relay route does not need.
  it.each([
    { relayed: true, origin: "https://next.example.test" },
    { relayed: false, origin: "http://192.168.1.42:4780" },
  ])("copies a $origin link for a LAN address (relay: $relayed)", async ({ relayed, origin }) => {
    vi.stubEnv("VITE_HOSTED_APP_URL", "https://next.example.test");
    try {
      using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      await using screen = await renderRow({
        endpointUrl: null,
        shareOpen: true,
        endpoints: [
          {
            id: "desktop-lan:http://192.168.1.42:4780",
            label: "Local network",
            provider: {
              id: "desktop-core",
              label: "Desktop",
              kind: "private-network",
              isAddon: false,
            },
            httpBaseUrl: "http://192.168.1.42:4780",
            wsBaseUrl: "ws://192.168.1.42:4780",
            reachability: "lan",
            compatibility: { hostedHttpsApp: "mixed-content-blocked", desktopApp: "compatible" },
            source: "desktop-core",
            status: "available",
          },
        ],
        relay: relayed
          ? {
              relayUrl: "https://relay.example.test",
              hostId: "0123456789abcdef0123456789abcdef",
              hostKey: "A".repeat(43),
              deviceToken: "device-token",
            }
          : undefined,
      });

      await screen.getByRole("button", { name: "Copy link" }).click();

      await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
      const copied = write.mock.calls[0]![0];
      expect(new URL(copied).origin).toBe(origin);
      expect(readRelayRouteFromUrl(copied)?.deviceToken).toBe(
        relayed ? "device-token" : undefined,
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("opens the share panel once a mounted row becomes the new link and copies without the Clipboard API", async () => {
    using _write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    using execCommand = vi.spyOn(document, "execCommand").mockReturnValue(true);
    const options = { endpointUrl: "http://192.168.1.5:3773", shareOpen: false };
    await using screen = await renderRow(options);
    await expect.element(screen.getByRole("button", { name: "Copy link" })).not.toBeInTheDocument();

    await screen.rerender(row({ ...options, shareOpen: true }));
    await screen.getByRole("button", { name: "Copy link" }).click();

    await expect.element(screen.getByRole("button", { name: "Copied" })).toBeVisible();
    expect(execCommand).toHaveBeenCalledWith("copy");
  });
});
