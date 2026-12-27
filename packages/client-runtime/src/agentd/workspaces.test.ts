import type { AgentdWorkspace } from "@t3tools/contracts/agentd";
import { describe, expect, it } from "vite-plus/test";

import {
  dashShown,
  workspaceActions,
  workspaceBudget,
  workspaceCanOpen,
  workspacePollMs,
} from "./workspaces.ts";

const DEV: AgentdWorkspace = {
  name: "dev",
  state: "running",
  repo: null,
  problem: null,
  spentToday: 4,
  spentMonth: 30,
  limitPerDay: 20,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: 0.42,
  currency: "USD",
  localKey: true,
};

describe("workspaceBudget", () => {
  it("measures the day's spending against a daily limit", () => {
    expect(workspaceBudget(DEV)).toEqual({ period: "day", spent: 4, limit: 20, warn: false });
  });

  it("warns from 85% of the limit", () => {
    expect(workspaceBudget({ ...DEV, spentToday: 16.9 })?.warn).toBe(false);
    expect(workspaceBudget({ ...DEV, spentToday: 17 })?.warn).toBe(true);
  });

  it("uses the month when that is the only limit, and none without a figure for it", () => {
    expect(workspaceBudget({ ...DEV, limitPerDay: null, limitPerMonth: 300 })).toEqual({
      period: "month",
      spent: 30,
      limit: 300,
      warn: false,
    });
    expect(workspaceBudget({ ...DEV, spentToday: null })).toBeNull();
    expect(workspaceBudget({ ...DEV, limitPerDay: null })).toBeNull();
  });

  it("is full at a reached limit, and never divides by a zero limit", () => {
    expect(workspaceBudget({ ...DEV, limitReached: "day", spentToday: 19 })?.warn).toBe(true);
    expect(workspaceBudget({ ...DEV, limitPerDay: 0, spentToday: 0 })).toEqual({
      period: "day",
      spent: 0,
      limit: 0,
      warn: true,
    });
  });
});

describe("workspaceActions", () => {
  it("saves a running workspace and wakes a saved one; each can be removed", () => {
    expect(workspaceActions(DEV)).toEqual(["stop", "rm"]);
    expect(workspaceActions({ ...DEV, state: "saved" })).toEqual(["wake", "rm"]);
    expect(workspaceActions({ ...DEV, state: "unreachable" })).toEqual(["rm"]);
  });

  it("does not wake a workspace the spending limit saved", () => {
    expect(workspaceActions({ ...DEV, state: "saved_at_limit" })).toEqual(["rm"]);
  });

  it("offers nothing while the gateway is changing it, or for another computer's", () => {
    for (const state of ["creating", "starting", "saving", "waking"] as const)
      expect(workspaceActions({ ...DEV, state })).toEqual([]);
    expect(workspaceActions({ ...DEV, localKey: false })).toEqual([]);
  });
});

describe("workspaceCanOpen", () => {
  it("opens only a running workspace this computer opened", () => {
    expect(workspaceCanOpen(DEV)).toBe(true);
    expect(workspaceCanOpen({ ...DEV, localKey: false })).toBe(false);
    for (const state of [
      "creating",
      "starting",
      "saving",
      "saved",
      "waking",
      "saved_at_limit",
      "unreachable",
    ] as const)
      expect(workspaceCanOpen({ ...DEV, state })).toBe(false);
  });
});

describe("workspacePollMs", () => {
  it("polls every 5 seconds while something changes, else every 10, as Engine's cache ages", () => {
    expect(workspacePollMs([DEV], false)).toBe(10_000);
    expect(workspacePollMs([DEV], true)).toBe(5_000);
    expect(workspacePollMs([{ ...DEV, state: "waking" }], false)).toBe(5_000);
    expect(workspacePollMs([], false)).toBe(10_000);
  });
});

describe("dashShown", () => {
  const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";
  const local = { address: "127.0.0.1:41234", signInUrl: LINK };

  it("opens the link the server gave this computer's desktop app", () => {
    expect(dashShown(local, { desktop: true, primary: true })).toEqual({
      kind: "browser",
      signInUrl: LINK,
    });
  });

  it("gives any other client only the address the server reports", () => {
    const remote = { address: "127.0.0.1:41234" };
    for (const client of [
      // The web, its page on a loopback address or not: the server can't tell an SSH forward.
      { desktop: false, primary: true },
      { desktop: true, primary: true },
      { desktop: true, primary: false },
    ])
      expect(dashShown(remote, client)).toEqual({ kind: "elsewhere", address: "127.0.0.1:41234" });
  });

  it("never opens or shows a link an older server sends to every client", () => {
    for (const client of [
      { desktop: false, primary: true },
      { desktop: true, primary: false },
    ])
      expect(dashShown({ signInUrl: LINK }, client)).toEqual({
        kind: "elsewhere",
        address: "127.0.0.1:41234",
      });
  });
});
