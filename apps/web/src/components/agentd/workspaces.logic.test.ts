import type { AgentdWorkspace } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  dashOpensIn,
  workspaceActions,
  workspaceBudget,
  workspacePollMs,
} from "./workspaces.logic";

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

describe("workspacePollMs", () => {
  it("polls every 5 seconds while something changes, else every 10, as Engine's cache ages", () => {
    expect(workspacePollMs([DEV], false)).toBe(10_000);
    expect(workspacePollMs([DEV], true)).toBe(5_000);
    expect(workspacePollMs([{ ...DEV, state: "waking" }], false)).toBe(5_000);
    expect(workspacePollMs([], false)).toBe(10_000);
  });
});

describe("dashOpensIn", () => {
  it("opens a tab only for a page served from the primary environment's own loopback", () => {
    expect(dashOpensIn({ desktop: null, primary: true, pageHost: "localhost" })).toBe("tab");
    expect(dashOpensIn({ desktop: null, primary: true, pageHost: "127.0.0.1" })).toBe("tab");
    expect(dashOpensIn({ desktop: null, primary: true, pageHost: "next.example.com" })).toBe(
      "elsewhere",
    );
    expect(dashOpensIn({ desktop: null, primary: false, pageHost: "localhost" })).toBe("elsewhere");
  });

  it("opens the primary environment's dash in the desktop app's system browser", () => {
    expect(dashOpensIn({ desktop: "darwin", primary: true, pageHost: "localhost" })).toBe("system");
    expect(dashOpensIn({ desktop: "win32", primary: true, pageHost: "localhost" })).toBe("system");
  });

  it("never forwards another computer's dash into this computer's browser", () => {
    // A forward lands on localhost here, where this browser's cookies for other ports would go
    // along into the workspace.
    expect(dashOpensIn({ desktop: "darwin", primary: false, pageHost: "localhost" })).toBe(
      "elsewhere",
    );
  });

  it("keeps the one-time link away from Linux's external launcher", () => {
    expect(dashOpensIn({ desktop: "linux", primary: true, pageHost: "localhost" })).toBe("copy");
    expect(dashOpensIn({ desktop: "linux", primary: false, pageHost: "localhost" })).toBe(
      "elsewhere",
    );
  });
});
