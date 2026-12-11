import type { EnvironmentId } from "@t3tools/contracts";
import { readRelayRouteFromUrl } from "@t3tools/relay-session/route";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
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
  await using _screen = await render(<PhonePairingCode environmentId={environmentId} />);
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
  await using _screen = await render(<PhonePairingCode environmentId={environmentId} />);
  await expect.element(page.getByText(/A phone cannot reach this computer yet/)).toBeVisible();
  await expect.element(page.getByRole("img")).not.toBeInTheDocument();
});
