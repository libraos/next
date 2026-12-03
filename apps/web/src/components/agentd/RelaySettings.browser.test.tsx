import {
  LibraosGatewayError,
  type EnvironmentId,
  type ManagedPolicySummary,
  type RelayHostRevokeResult,
  type RelayHostStatus,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  status: null as RelayHostStatus | null,
  error: null as string | null,
  isPending: false,
  canRevoke: true,
  policy: undefined as ManagedPolicySummary | undefined,
  revoke: vi.fn(),
  disconnect: vi.fn(),
  confirm: vi.fn(),
  signInStart: vi.fn(),
  signInWait: vi.fn(),
  signInCancel: vi.fn(),
}));

vi.mock("../../lib/relayHostState", () => ({
  useRelayHostStatus: () => ({
    data: state.status,
    error: state.error,
    isPending: state.isPending,
    refresh: () => {},
  }),
  useRelayHostCommands: () => ({
    canRevoke: state.canRevoke,
    revokeDevice: state.revoke,
    canDisconnect: state.canRevoke,
    disconnect: state.disconnect,
  }),
}));
vi.mock("../../lib/libraosGatewayState", () => ({
  openLibraosSignInPage: () => {},
  useLibraosGatewayCommands: () => ({
    canChange: true,
    signInStart: state.signInStart,
    signInWait: state.signInWait,
    signInCancel: state.signInCancel,
  }),
}));
vi.mock("../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../state/environments")>()),
  usePrimaryEnvironmentId: () => "env-1",
}));
vi.mock("../../state/managedPolicy", () => ({ useManagedPolicy: () => state.policy }));
vi.mock("../../confirmDialog", () => ({ requestConfirmDialog: state.confirm }));
vi.mock("./LibraosPlans", () => ({
  SeeLibraosPlansButton: () => <button type="button">See plans</button>,
}));

import { RelaySettings } from "./RelaySettings";

const environmentId = "env-1" as EnvironmentId;
const PAIRED = "2026-01-01T10:00:00.000Z";

const connected: RelayHostStatus = {
  relay: {
    relayUrl: "https://relay.example.com",
    hostId: "host-1",
    online: true,
    notAllowed: false,
    libraos: false,
  },
  devices: [
    { deviceId: "dev-1", label: "My phone", addedAt: PAIRED, lastConnectedAt: PAIRED },
    { deviceId: "dev-2", label: "", addedAt: PAIRED, lastConnectedAt: null },
  ],
};

type Mocked = "revoke" | "disconnect" | "confirm" | "signInStart" | "signInWait" | "signInCancel";

function setup(overrides: Partial<Omit<typeof state, Mocked>> = {}) {
  Object.assign(state, {
    status: connected,
    error: null,
    isPending: false,
    canRevoke: true,
    policy: undefined,
    ...overrides,
  });
  state.confirm.mockReset().mockResolvedValue(true);
  state.disconnect.mockReset().mockResolvedValue(AsyncResult.success({ relay: null, devices: [] }));
  state.signInStart.mockReset().mockResolvedValue(
    AsyncResult.success({
      purpose: "relay",
      userCode: "ABCD-EFGH",
      verificationUri: "https://console.example/device",
      verificationUriComplete: "https://console.example/device?code=ABCD-EFGH",
      expiresAt: Date.UTC(2026, 0, 1, 10, 10),
    }),
  );
  state.signInWait.mockReset();
  state.signInCancel.mockReset();
  state.revoke.mockReset().mockResolvedValue(
    AsyncResult.success({
      keyRemoved: true,
      relayFailure: null,
      status: { ...connected, devices: connected.devices.slice(1) },
    } satisfies RelayHostRevokeResult),
  );
}

it("shows the relay, its connection and each relay device with when it last connected", async () => {
  setup();
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("https://relay.example.com")).toBeVisible();
  await expect.element(page.getByText("Host id host-1")).toBeVisible();
  await expect.element(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect.element(page.getByText("My phone")).toBeVisible();
  await expect.element(page.getByText(/Last connected/)).toBeVisible();
  await expect.element(page.getByText("Unnamed device")).toBeVisible();
  await expect.element(page.getByText(/Not connected since it was paired/)).toBeVisible();
});

it("says how to turn the relay on when this computer has none", async () => {
  setup({ status: { relay: null, devices: [] } });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Remote access is off")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Turn on remote access" })).toBeVisible();
  await expect
    .element(page.getByText("lnext relay connect <relay-url> --token <token>"))
    .toBeVisible();
  await expect.element(page.getByText(/No devices are paired through the relay/)).toBeVisible();
});

it("revokes a device only after the person confirms", async () => {
  setup();
  await using _screen = await render(<RelaySettings />);
  state.confirm.mockResolvedValueOnce(false);
  await page.getByRole("button", { name: "Revoke My phone" }).click();
  await vi.waitFor(() => expect(state.confirm).toHaveBeenCalledOnce());
  expect(state.revoke).not.toHaveBeenCalled();

  await page.getByRole("button", { name: "Revoke My phone" }).click();
  await vi.waitFor(() =>
    expect(state.revoke).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { deviceId: "dev-1" },
    }),
  );
});

it("says so when the relay could not drop a device whose key is gone", async () => {
  setup();
  state.revoke.mockResolvedValue(
    AsyncResult.success({
      keyRemoved: true,
      relayFailure: "The relay did not revoke the device (HTTP 500).",
      status: connected,
    } satisfies RelayHostRevokeResult),
  );
  await using _screen = await render(<RelaySettings />);
  await page.getByRole("button", { name: "Revoke My phone" }).click();
  const notice = page.getByText(/the relay did not drop it: .*HTTP 500/);
  await expect.element(notice).toBeVisible();
  await expect.element(notice).toHaveAttribute("role", "alert");
});

it("offers no Revoke to a session that cannot change access, and nothing to one that cannot read it", async () => {
  setup({ canRevoke: false });
  {
    await using _screen = await render(<RelaySettings />);
    await expect.element(page.getByText("My phone")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /Revoke/ })).not.toBeInTheDocument();
  }
  setup({ status: null });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText(/cannot view this computer's relay/)).toBeVisible();
  await expect.element(page.getByText("My phone")).not.toBeInTheDocument();
});

it("turns on remote access with a LibraOS sign-in for the relay", async () => {
  setup({ status: { relay: null, devices: [] } });
  let finish: (value: unknown) => void = () => {};
  state.signInWait.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await using _screen = await render(<RelaySettings />);
  await page.getByRole("button", { name: "Turn on remote access" }).click();
  await expect.element(page.getByText("ABCD-EFGH")).toBeVisible();
  expect(state.signInStart).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { purpose: "relay" },
  });
  finish(AsyncResult.success({ account: null }));
  await expect.element(page.getByText("ABCD-EFGH")).not.toBeInTheDocument();
});

it("shows the plan message with Plans when the account's plan has no remote access", async () => {
  setup({ status: { relay: null, devices: [] } });
  state.signInWait.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(
        new LibraosGatewayError({
          message: "Remote access isn't included in your LibraOS plan.",
          reason: "relay_not_allowed",
        }),
      ),
    ),
  );
  await using _screen = await render(<RelaySettings />);
  await page.getByRole("button", { name: "Turn on remote access" }).click();
  await expect.element(page.getByText(/isn't included in your LibraOS plan/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open Plans" }))
    .toHaveAttribute("href", "https://console.libraos.com/plans");
});

it("turns off LibraOS remote access after the person confirms, and shows a refused plan", async () => {
  const libraos: RelayHostStatus = {
    ...connected,
    relay: { ...connected.relay!, online: false, notAllowed: true, libraos: true },
  };
  setup({ status: libraos });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Remote access through LibraOS")).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Open Plans" })).toBeVisible();
  await page.getByRole("button", { name: "Turn off" }).click();
  await vi.waitFor(() =>
    expect(state.disconnect).toHaveBeenCalledExactlyOnceWith({ environmentId, input: {} }),
  );
});

const REMOTE_CLIENTS_OFF: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop", "local-browser"] },
};

it("offers no LibraOS sign-in when the managed policy keeps remote clients out", async () => {
  setup({ status: { relay: null, devices: [] }, policy: REMOTE_CLIENTS_OFF });
  await using _screen = await render(<RelaySettings />);
  await expect
    .element(page.getByText("Example Corp's policy does not allow connecting from other devices."))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Turn on remote access" }))
    .not.toBeInTheDocument();
  expect(state.signInStart).not.toHaveBeenCalled();
});

it("says the policy keeps a registered relay off, and still lets it be turned off", async () => {
  setup({
    status: { ...connected, relay: { ...connected.relay!, online: false, libraos: true } },
    policy: REMOTE_CLIENTS_OFF,
  });
  await using _screen = await render(<RelaySettings />);
  await expect
    .element(page.getByText("Example Corp's policy does not allow connecting from other devices."))
    .toBeVisible();
  await expect.element(page.getByText("Not allowed")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Turn off" })).toBeVisible();
});

it("offers the plans when the relay refuses this computer for its plans", async () => {
  setup({
    status: {
      ...connected,
      relay: {
        relayUrl: "https://relay.example.com",
        hostId: "host-1",
        online: false,
        notAllowed: true,
        libraos: false,
      },
    },
  });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Not allowed", { exact: true })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "See plans" })).toBeVisible();
});

it("offers no plans while the relay connection is allowed", async () => {
  setup();
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Connected", { exact: true })).toBeVisible();
  expect(page.getByRole("button", { name: "See plans" }).elements()).toHaveLength(0);
});
