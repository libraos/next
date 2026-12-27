import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import { expect, it } from "vite-plus/test";

import { relayArrivals } from "./relayArrivals";

const AT = "2026-01-01T10:00:00.000Z";
const device = (deviceId: string, kind: "account" | "paired") => ({
  deviceId,
  label: deviceId,
  addedAt: AT,
  lastConnectedAt: null,
  kind,
});
const ids = (list: ReadonlyArray<{ readonly deviceId: string }>) => list.map((d) => d.deviceId);

it("tells of an account phone once when it first connects, and of a waiting phone even at first look", () => {
  const first: Pick<RelayHostStatus, "devices" | "pending"> = {
    devices: [device("old", "account"), device("paired", "paired")],
    pending: [{ deviceId: "waits", label: "waits", requestedAt: AT }],
  };
  const opened = relayArrivals(null, first);
  expect(ids(opened.connected)).toEqual([]);
  expect(ids(opened.waiting)).toEqual(["waits"]);

  // Approved: it is told of as connected, not as waiting again; a paired device never is.
  const next = relayArrivals(opened.seen, {
    devices: [...first.devices, device("waits", "account"), device("paired-2", "paired")],
    pending: [],
  });
  expect(ids(next.connected)).toEqual(["waits"]);
  expect(ids(next.waiting)).toEqual([]);

  const same = relayArrivals(next.seen, {
    devices: [...first.devices, device("waits", "account")],
    pending: [],
  });
  expect([...ids(same.connected), ...ids(same.waiting)]).toEqual([]);
});
