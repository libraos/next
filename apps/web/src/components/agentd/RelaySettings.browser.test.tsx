import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { LibraosGatewayError } from "@t3tools/contracts/libraosGateway";
import type { ManagedPolicySummary } from "@t3tools/contracts/managedPolicy";
import type { RelayHostRevokeResult, RelayHostStatus } from "@t3tools/contracts/relayHost";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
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
  approve: vi.fn(),
  setOff: vi.fn(),
  setRequireApproval: vi.fn(),
  confirm: vi.fn(),
  signInStart: vi.fn(),
  signInWait: vi.fn(),
  signInCancel: vi.fn(),
  /** The LibraOS status; null while unread, which never asks to sign in. */
  libraos: null as { connected: boolean } | null,
  accountSignIn: vi.fn(),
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
    canChange: state.canRevoke,
    approve: state.approve,
    setOff: state.setOff,
    setRequireApproval: state.setRequireApproval,
  }),
}));
// The code is a credential made by the server; its own test covers it.
vi.mock("./relay/PhonePairingCode", () => ({ PhonePairingCode: () => <p>code to scan</p> }));
vi.mock("../../lib/libraosGatewayState", () => ({
  openLibraosSignInPage: () => {},
  useLibraosGateway: () => ({ data: state.libraos }),
  useLibraosSignIn: () => ({ canChange: true, view: null, start: state.accountSignIn }),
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

const NONE: RelayHostStatus = { relay: null, devices: [], pending: [], requireApproval: false };

const connected: RelayHostStatus = {
  relay: {
    relayUrl: "https://relay.example.com",
    hostId: "host-1",
    online: true,
    notAllowed: false,
    removed: false,
    libraos: false,
    off: false,
  },
  devices: [
    {
      deviceId: "dev-1",
      label: "My phone",
      addedAt: PAIRED,
      lastConnectedAt: PAIRED,
      kind: "paired",
    },
    { deviceId: "dev-2", label: "", addedAt: PAIRED, lastConnectedAt: null, kind: "paired" },
  ],
  pending: [],
  requireApproval: false,
};

type Mocked =
  | "revoke"
  | "approve"
  | "setOff"
  | "setRequireApproval"
  | "confirm"
  | "signInStart"
  | "signInWait"
  | "signInCancel"
  | "accountSignIn";

function setup(overrides: Partial<Omit<typeof state, Mocked>> = {}) {
  Object.assign(state, {
    status: connected,
    error: null,
    isPending: false,
    canRevoke: true,
    policy: undefined,
    libraos: null,
    ...overrides,
  });
  state.accountSignIn.mockReset();
  state.confirm.mockReset().mockResolvedValue(true);
  for (const command of [state.approve, state.setOff, state.setRequireApproval]) {
    command.mockReset().mockResolvedValue(AsyncResult.success(NONE));
  }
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
  setup({ status: NONE });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Remote access is off")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Turn on remote access" })).toBeVisible();
  await expect
    .element(page.getByText("libraos relay connect <relay-url> --token <token>"))
    .toBeVisible();
  await expect.element(page.getByText(/No devices reach this computer/)).toBeVisible();
});

it("signed out of LibraOS, keeps remote access visible with the account message and Sign in", async () => {
  setup({ status: NONE, libraos: { connected: false } });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("code to scan")).toBeVisible();
  await expect.element(page.getByText("This needs a LibraOS account")).toBeVisible();
  await expect
    .element(page.getByText(/reach this computer from anywhere, end-to-end encrypted, through/))
    .toBeVisible();
  await expect
    .element(page.getByText("libraos relay connect <relay-url> --token <token>"))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Turn on remote access" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(state.accountSignIn).toHaveBeenCalledOnce();
  await expect.element(page.getByText(/No devices reach this computer/)).toBeVisible();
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
  setup({ status: NONE });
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
  setup({ status: NONE });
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
  // A sign-in that cannot succeed is not offered again.
  await expect
    .element(page.getByRole("button", { name: "Turn on remote access" }))
    .not.toBeInTheDocument();
});

it("says the plan's computers are in use and links to My computers", async () => {
  setup({ status: NONE });
  state.signInWait.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(
        new LibraosGatewayError({
          message: "Your LibraOS plan's computers are all in use.",
          reason: "too_many_computers",
        }),
      ),
    ),
  );
  await using _screen = await render(<RelaySettings />);
  await page.getByRole("button", { name: "Turn on remote access" }).click();
  await expect.element(page.getByText(/computers are all in use/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open My computers" }))
    .toHaveAttribute("href", "https://console.libraos.com/computers");
  expect(page.getByRole("link", { name: "Open Plans" }).elements()).toHaveLength(0);
  // Once one is removed there, turning it on again can succeed.
  await expect.element(page.getByRole("button", { name: "Turn on remote access" })).toBeVisible();
});

it("links to My computers when another computer of the account has this one's id", async () => {
  setup({ status: NONE });
  state.signInWait.mockResolvedValue(
    AsyncResult.failure(
      Cause.fail(new LibraosGatewayError({ message: "In use.", reason: "environment_in_use" })),
    ),
  );
  await using _screen = await render(<RelaySettings />);
  await page.getByRole("button", { name: "Turn on remote access" }).click();
  await expect.element(page.getByText(/has this computer's id/)).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Open My computers" })).toBeVisible();
});

it("turns LibraOS remote access off and on with a switch, and shows a refused plan", async () => {
  const libraos: RelayHostStatus = {
    ...connected,
    relay: { ...connected.relay!, online: false, notAllowed: true, libraos: true },
  };
  setup({ status: libraos });
  {
    await using _screen = await render(<RelaySettings />);
    await expect.element(page.getByRole("link", { name: "Open Plans" })).toBeVisible();
    await page.getByRole("switch", { name: "Remote access through LibraOS" }).click();
    await vi.waitFor(() =>
      expect(state.setOff).toHaveBeenCalledExactlyOnceWith({ environmentId, input: { off: true } }),
    );
  }
  // Off: it says so, the code is for this network, and the switch turns it on without a sign-in.
  setup({ status: { ...libraos, relay: { ...libraos.relay!, off: true, notAllowed: false } } });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Off", { exact: true })).toBeVisible();
  await page.getByRole("switch", { name: "Remote access through LibraOS" }).click();
  await vi.waitFor(() =>
    expect(state.setOff).toHaveBeenCalledExactlyOnceWith({ environmentId, input: { off: false } }),
  );
  expect(state.signInStart).not.toHaveBeenCalled();
});

it("says LibraOS no longer has this computer, and turns remote access on again", async () => {
  setup({
    status: {
      ...connected,
      relay: { ...connected.relay!, online: false, removed: true, libraos: true },
    },
  });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText("Removed", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/LibraOS no longer has this computer/)).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Turn on remote access" })).toBeVisible();
});

it("lists account phones apart from paired ones, and lets a waiting phone in or not", async () => {
  setup({
    status: {
      relay: { ...connected.relay!, libraos: true },
      devices: [
        {
          deviceId: "acc-1",
          label: "Jo's phone",
          addedAt: PAIRED,
          lastConnectedAt: PAIRED,
          kind: "account",
        },
        connected.devices[0]!,
      ],
      pending: [{ deviceId: "wait-1", label: "Sam's phone", requestedAt: PAIRED }],
      requireApproval: true,
    },
  });
  await using _screen = await render(<RelaySettings />);
  await expect.element(page.getByText(/Signed in to your LibraOS account · added/)).toBeVisible();
  await expect.element(page.getByText(/^Paired /)).toBeVisible();
  await expect.element(page.getByText("Waiting for your approval")).toBeVisible();
  await expect
    .element(page.getByRole("switch", { name: "Ask before a new phone connects" }))
    .toBeChecked();

  await page.getByRole("button", { name: "Approve Sam's phone" }).click();
  await vi.waitFor(() =>
    expect(state.approve).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { deviceId: "wait-1" },
    }),
  );
  await page.getByRole("button", { name: "Decline Sam's phone" }).click();
  await vi.waitFor(() =>
    expect(state.revoke).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { deviceId: "wait-1" },
    }),
  );
  await page.getByRole("switch", { name: "Ask before a new phone connects" }).click();
  await vi.waitFor(() =>
    expect(state.setRequireApproval).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { requireApproval: false },
    }),
  );
});

const REMOTE_CLIENTS_OFF: ManagedPolicySummary = {
  organization: "Example Corp",
  lockedSettings: [],
  limits: { clients: ["desktop", "local-browser"] },
};

it("offers no LibraOS sign-in when the managed policy keeps remote clients out", async () => {
  setup({ status: NONE, policy: REMOTE_CLIENTS_OFF });
  await using _screen = await render(<RelaySettings />);
  await expect
    .element(page.getByText("Example Corp's policy does not allow connecting from other devices."))
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Turn on remote access" }))
    .not.toBeInTheDocument();
  expect(state.signInStart).not.toHaveBeenCalled();
});

it("says the policy keeps a registered relay from connecting, and still lets it be turned off", async () => {
  setup({
    status: { ...connected, relay: { ...connected.relay!, online: false, libraos: true } },
    policy: REMOTE_CLIENTS_OFF,
  });
  await using _screen = await render(<RelaySettings />);
  await expect
    .element(page.getByText("Example Corp's policy does not allow connecting from other devices."))
    .toBeVisible();
  await expect.element(page.getByText("Not allowed")).toBeVisible();
  await expect
    .element(page.getByRole("switch", { name: "Remote access through LibraOS" }))
    .toBeEnabled();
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
        removed: false,
        libraos: false,
        off: false,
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
