import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { readRelayRouteFromUrl } from "@t3tools/relay-session/route";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../../index.css";
import { render } from "../../../../test/render";

const state = vi.hoisted(() => ({ create: vi.fn(), shown: [] as Array<string> }));

vi.mock("~/state/auth", () => ({ authEnvironment: { createPairingCredential: {} } }));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => state.create }));
vi.mock("~/state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("~/state/environments", () => ({
  useEnvironmentHttpBaseUrl: () => "http://127.0.0.1:3773",
}));
vi.mock("~/state/desktopNetworkAccess", () => ({ desktopNetworkAccessStateAtom: null }));
vi.mock("~/state/query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("../../ui/qr-code", () => ({
  QRCodeSvg: (props: { readonly value: string; readonly title: string }) => {
    state.shown.push(props.value);
    return <svg role="img" aria-label={props.title} />;
  },
}));

import { PhonePairingCode } from "./PhonePairingCode";

const environmentId = "env-1" as EnvironmentId;
const relay = {
  relayUrl: "https://relay.example.com",
  hostId: "host-1",
  hostKey: "host-key",
  deviceToken: "device-token",
  deviceId: "device-1",
};
const NOW = Date.UTC(2026, 0, 1, 10);
const code = (credential: string, endsInMs: number, route?: typeof relay) =>
  AsyncResult.success({
    id: credential,
    credential,
    expiresAt: DateTime.makeUnsafe(NOW + endsInMs),
    ...(route ? { relay: route } : {}),
  });

it("shows a code when it opens, with the relay route, and replaces it before it ends", async () => {
  state.shown.length = 0;
  vi.setSystemTime(NOW);
  // The first code ends soon: its replacement is due half a second from now.
  state.create
    .mockReset()
    .mockResolvedValueOnce(code("first", 30_500, relay))
    .mockResolvedValue(code("second", 300_000, relay));
  await using _screen = await render(
    <PhonePairingCode environmentId={environmentId} relayOn={false} />,
  );
  await expect
    .element(page.getByRole("img", { name: "Code to connect a phone to this computer" }))
    .toBeVisible();
  await expect.element(page.getByText(/connects from anywhere/)).toBeVisible();
  expect(state.create).toHaveBeenCalledWith({
    environmentId,
    input: expect.objectContaining({ label: "Phone" }),
  });
  await vi.waitFor(() => expect(state.shown.at(-1)).toContain("token=second"));
  expect(state.shown[0]).toContain("token=first");
  expect(readRelayRouteFromUrl(state.shown[0] ?? "")).toMatchObject({ hostId: "host-1" });
  expect(state.create).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});

it("says what to turn on when a phone could reach this computer by no route", async () => {
  state.create.mockReset().mockResolvedValue(code("alone", 300_000));
  await using _screen = await render(
    <PhonePairingCode environmentId={environmentId} relayOn={false} />,
  );
  await expect
    .element(page.getByText(/A phone needs remote access or this network to connect/))
    .toBeVisible();
  await expect.element(page.getByRole("img")).not.toBeInTheDocument();
});

it("with remote access on, says LibraOS left the route out this time, not that the phone can't reach", async () => {
  state.create.mockReset().mockResolvedValue(code("alone", 300_000));
  await using _screen = await render(
    <PhonePairingCode environmentId={environmentId} relayOn={true} />,
  );
  await expect
    .element(page.getByText(/LibraOS did not add the route from other networks/))
    .toBeVisible();
  await expect
    .element(page.getByText(/cannot reach|Turn on remote access/))
    .not.toBeInTheDocument();
});

it.each([
  [
    "rate-limited",
    { _tag: "RemoteEnvironmentAuthUndeclaredStatusError", status: 429, requestUrl: "http://x" },
    "Too many codes were made in a short time. Wait a minute, then show a new code.",
  ],
  [
    "refused",
    { _tag: "EnvironmentOperationForbiddenError", message: "forbidden" },
    "This connection cannot add a phone to this computer.",
  ],
  [
    "unanswered",
    {
      _tag: "RemoteEnvironmentAuthFetchError",
      message: "Failed to fetch remote environment endpoint http://127.0.0.1:3773 (TypeError)",
    },
    "This app lost its connection to this computer, so no code was made. Show a new code once it is back.",
  ],
] as const)("says in plain words why no code was made when %s", async (_name, error, text) => {
  state.create.mockReset().mockResolvedValue(AsyncResult.failure(Cause.fail(error)));
  await using _screen = await render(
    <PhonePairingCode environmentId={environmentId} relayOn={true} />,
  );
  await expect.element(page.getByRole("alert")).toHaveTextContent(text);
  await expect.element(page.getByText(/127\.0\.0\.1|Failed to fetch|429/)).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Show a new code" })).toBeVisible();
});
