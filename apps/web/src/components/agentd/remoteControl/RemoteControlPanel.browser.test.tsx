import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { LibraosGatewayStatus } from "@t3tools/contracts/libraosGateway";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../../index.css";
import { render } from "../../../../test/render";

const state = vi.hoisted(() => ({
  status: null as RelayHostStatus | null,
  gateway: null as LibraosGatewayStatus | null,
  signInView: null as null | { kind: "done" } | { kind: "starting" },
  setOff: vi.fn(),
  signInStart: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("../../../lib/relayHostState", () => ({
  useRelayHostStatus: () => ({
    data: state.status,
    error: null,
    isPending: state.status === null,
    refresh: state.refresh,
  }),
  useRelayHostCommands: () => ({ canChange: true, setOff: state.setOff }),
}));
vi.mock("../../../lib/libraosGatewayState", () => ({
  openLibraosSignInPage: () => {},
  useLibraosGateway: () => ({ data: state.gateway, error: null }),
  useLibraosSignIn: () => ({
    canChange: true,
    view: state.signInView,
    start: state.signInStart,
    cancel: () => {},
    finish: () => {},
  }),
  useLibraosGatewayCommands: () => ({
    canChange: true,
    signInStart: vi.fn(),
    signInWait: vi.fn(),
    signInCancel: vi.fn(),
  }),
}));
vi.mock("../../../state/managedPolicy", () => ({ useManagedPolicy: () => undefined }));
vi.mock("../../../state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../state/environments")>()),
  useEnvironmentHttpBaseUrl: () => "http://127.0.0.1:3773",
}));

import { RemoteControlPanel } from "./RemoteControlPanel";

const environmentId = "env-1" as EnvironmentId;
const threadId = "thread-1" as ThreadId;

const relay = (over: Partial<NonNullable<RelayHostStatus["relay"]>> = {}): RelayHostStatus => ({
  relay: {
    relayUrl: "https://console.example",
    hostId: "host-1",
    online: true,
    notAllowed: false,
    removed: false,
    libraos: true,
    off: false,
    ...over,
  },
  devices: [],
  pending: [],
  requireApproval: false,
});
const OFF: RelayHostStatus = { relay: null, devices: [], pending: [], requireApproval: false };

const gateway = (signedIn: boolean): LibraosGatewayStatus => ({
  connected: signedIn,
  models: [],
  agentd: null,
  account: signedIn ? { email: "ada@example.com", workspace: "" } : null,
  signIn: null,
  notice: null,
});

function setup(input: { status: RelayHostStatus; signedIn: boolean }) {
  state.status = input.status;
  state.gateway = gateway(input.signedIn);
  state.signInView = null;
  state.setOff.mockReset().mockResolvedValue(AsyncResult.success(input.status));
  state.signInStart.mockReset();
  state.refresh.mockReset();
}

it("turns remote access on as the Phone switch does, and shows the code and link to this thread", async () => {
  setup({ status: relay({ off: true, online: false }), signedIn: true });
  await using screen = await render(
    <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="on" />,
  );
  await vi.waitFor(() =>
    expect(state.setOff).toHaveBeenCalledWith({ environmentId, input: { off: false } }),
  );

  state.status = relay();
  await screen.rerender(
    <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="on" />,
  );
  await expect.element(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect.element(page.getByText("ada@example.com")).toBeVisible();
  await expect
    .element(page.getByRole("img", { name: "Code to open this thread on a phone" }))
    .toBeVisible();
  await expect.element(page.getByText("t3code://threads/env-1/thread-1")).toBeVisible();
  expect(state.setOff).toHaveBeenCalledOnce();
});

it("only shows the state for status, and turns it off for off", async () => {
  setup({ status: relay(), signedIn: true });
  {
    await using _screen = await render(
      <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="status" />,
    );
    await expect.element(page.getByText("Connected", { exact: true })).toBeVisible();
    expect(state.setOff).not.toHaveBeenCalled();
  }
  await using _screen = await render(
    <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="off" />,
  );
  await vi.waitFor(() =>
    expect(state.setOff).toHaveBeenCalledWith({ environmentId, input: { off: true } }),
  );
});

it("asks to sign in first, and goes on once signed in", async () => {
  setup({ status: OFF, signedIn: false });
  await using screen = await render(
    <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="on" />,
  );
  await expect.element(page.getByText(/Sign in to LibraOS first/)).toBeVisible();
  await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(state.signInStart).toHaveBeenCalledOnce();

  // The sign-in registered this computer, with remote access off as chosen earlier here.
  state.signInView = { kind: "done" };
  state.gateway = gateway(true);
  state.status = relay({ off: true, online: false });
  await screen.rerender(
    <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="on" />,
  );
  await vi.waitFor(() => expect(state.refresh).toHaveBeenCalled());
  await vi.waitFor(() =>
    expect(state.setOff).toHaveBeenCalledWith({ environmentId, input: { off: false } }),
  );
});

it("offers the browser approval Settings → Phone offers to a signed-in computer not registered", async () => {
  setup({ status: OFF, signedIn: true });
  await using _screen = await render(
    <RemoteControlPanel environmentId={environmentId} threadId={threadId} action="on" />,
  );
  await expect.element(page.getByText("Remote access is off")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Turn on remote access" })).toBeVisible();
  expect(state.setOff).not.toHaveBeenCalled();
});
