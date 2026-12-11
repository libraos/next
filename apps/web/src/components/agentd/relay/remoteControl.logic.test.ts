import type { EnvironmentId, RelayHostStatus, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "../../chat/composerSlashCommandSearch";
import {
  phoneThreadLink,
  remoteControlModeOf,
  remoteControlSlashItems,
  remoteControlStep,
} from "./remoteControl.logic";

const relay = (
  overrides: Partial<NonNullable<RelayHostStatus["relay"]>> = {},
): RelayHostStatus["relay"] => ({
  relayUrl: "https://relay.example",
  hostId: "host-1",
  online: true,
  notAllowed: false,
  removed: false,
  libraos: true,
  off: false,
  ...overrides,
});

describe("remoteControlStep", () => {
  it("signs in first where the computer has no LibraOS relay, or LibraOS dropped it", () => {
    expect(remoteControlStep(null, "on")).toBe("sign-in");
    expect(remoteControlStep(relay({ removed: true }), "on")).toBe("sign-in");
  });

  it("turns remote access on and off the way Settings → Phone does", () => {
    expect(remoteControlStep(relay({ off: true }), "on")).toBe("turn-on");
    expect(remoteControlStep(relay(), "on")).toBe("show");
    expect(remoteControlStep(relay(), "off")).toBe("turn-off");
    expect(remoteControlStep(relay({ off: true }), "off")).toBe("show");
    expect(remoteControlStep(null, "off")).toBe("show");
  });

  it("leaves a relay connected by hand alone", () => {
    expect(remoteControlStep(relay({ libraos: false }), "off")).toBe("show");
    expect(remoteControlStep(relay({ libraos: false, removed: true }), "on")).toBe("show");
  });

  it("only shows the status for /remote-control status", () => {
    expect(remoteControlStep(null, "status")).toBe("show");
    expect(remoteControlStep(relay({ off: true }), "status")).toBe("show");
  });
});

describe("/remote-control in the composer menu", () => {
  const items = remoteControlSlashItems({ on: "on", off: "off", status: "status" });

  it("offers on, off and status, found by typing /remote", () => {
    const found = searchSlashCommandItems(
      slashCommandItemsForPromptPosition(items, true),
      "remote",
    );
    expect(found.map((item) => item.label)).toEqual([
      "/remote-control",
      "/remote-control off",
      "/remote-control status",
    ]);
    expect(
      found.map((item) => item.type === "slash-command" && remoteControlModeOf(item.command)),
    ).toEqual(["on", "off", "status"]);
  });

  it("works mid-message too, since it sends nothing to the agent", () => {
    expect(slashCommandItemsForPromptPosition(items, false)).toHaveLength(3);
  });
});

it("links the phone app to this thread", () => {
  expect(phoneThreadLink("env 1" as EnvironmentId, "thread-1" as ThreadId)).toBe(
    "t3code://threads/env%201/thread-1",
  );
});
