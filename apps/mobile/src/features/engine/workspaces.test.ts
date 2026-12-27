import type { AgentdWorkspace } from "@t3tools/contracts/agentd";
import { describe, expect, it } from "vite-plus/test";

import { workspaceTerminalTarget } from "./workspaceTerminal";
import { deriveWorkspaces, type WorkspacesInput } from "./workspaces";

const DEV: AgentdWorkspace = {
  name: "dev",
  state: "running",
  repo: "acme/api",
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

const BASE: WorkspacesInput = {
  readDenied: false,
  list: { state: "listed", workspaces: [DEV] },
  canAct: true,
  canOpenTerminal: true,
  locale: "en-US",
};

function rows(input: Partial<WorkspacesInput>) {
  const view = deriveWorkspaces({ ...BASE, ...input });
  if (view.kind !== "list") throw new Error(`expected a list, got ${view.kind}`);
  return view;
}

const one = (workspace: Partial<AgentdWorkspace>) =>
  rows({ list: { state: "listed", workspaces: [{ ...DEV, ...workspace }] } }).rows[0]!;

describe("deriveWorkspaces", () => {
  it("lists name, state, repo and spending against the daily or monthly limit", () => {
    expect(one({})).toMatchObject({
      name: "dev",
      repo: "acme/api",
      state: "Running",
      spend: "$4.00 of the $20.00 daily limit",
      spendWarn: false,
      canOpen: true,
      note: null,
      actions: ["stop"],
    });
    expect(one({ limitPerDay: null, limitPerMonth: 300 }).spend).toBe(
      "$30.00 of the $300.00 monthly limit",
    );
    expect(one({ limitReached: "day" }).spendWarn).toBe(true);
    expect(one({ limitPerDay: null }).spend).toBe("$4.00 today");
    expect(one({ limitPerDay: null, spentToday: null }).spend).toBe("$30.00 this month");
    expect(one({ limitPerDay: null, spentToday: null, spentMonth: null }).spend).toBeNull();
  });

  it("offers Save and Wake as the web does, never Remove", () => {
    expect(one({}).actions).toEqual(["stop"]);
    expect(one({ state: "saved" }).actions).toEqual(["wake"]);
    for (const state of [
      "creating",
      "starting",
      "saving",
      "waking",
      "saved_at_limit",
      "unreachable",
    ] as const)
      expect(one({ state }).actions).toEqual([]);
  });

  it("says why a workspace that isn't running can't be opened", () => {
    for (const [state, note] of [
      ["starting", "It can be opened once it’s running."],
      ["saving", "It’s being saved, so it can’t be opened."],
      ["saved", "It’s saved. Wake it to open it."],
      ["saved_at_limit", "The gateway saved it at the spending limit."],
      ["unreachable", "The gateway can’t reach it, so it can’t be opened."],
    ] as const) {
      const row = one({ state });
      expect(row.canOpen).toBe(false);
      expect(row.note).toContain(note);
    }
  });

  it("offers nothing on another computer's workspace and says why", () => {
    for (const state of ["running", "saved"] as const) {
      const row = one({ state, localKey: false });
      expect(row.canOpen).toBe(false);
      expect(row.actions).toEqual([]);
      expect(row.note).toBe("Opened from another computer. Manage it from there.");
    }
  });

  it("holds back what this connection may not do, and says so", () => {
    const noAct = rows({ canAct: false });
    expect(noAct.rows[0]).toMatchObject({ actions: [], canOpen: true });
    expect(noAct.footer).toBe("This connection can’t save or wake workspaces.");
    const noTerminal = rows({ canOpenTerminal: false });
    expect(noTerminal.rows[0]).toMatchObject({ actions: ["stop"], canOpen: false });
    expect(noTerminal.footer).toBe("This connection can’t open a workspace’s terminal.");
    expect(rows({ canAct: false, canOpenTerminal: false }).footer).toBe(
      "This connection can’t open, save or wake workspaces.",
    );
    expect(rows({}).footer).toBeNull();
  });

  it("gives an empty list, an Engine without workspaces, a failed list and no permission their own message", () => {
    const messages = [
      deriveWorkspaces({ ...BASE, list: { state: "listed", workspaces: [] } }),
      deriveWorkspaces({ ...BASE, list: { state: "unsupported" } }),
      deriveWorkspaces({ ...BASE, list: "error" }),
      deriveWorkspaces({
        ...BASE,
        list: { state: "failed", error: { code: "unreachable", message: "gateway timed out" } },
      }),
      deriveWorkspaces({
        ...BASE,
        list: {
          state: "failed",
          error: { code: "workspaces_unavailable", message: "workspaces are off" },
        },
      }),
      deriveWorkspaces({ ...BASE, readDenied: true }),
    ].map((view) => (view.kind === "message" ? view.message : view.kind));
    expect(messages).toEqual([
      "No workspaces. Open one in LibraOS Next on your computer.",
      "This LibraOS Engine has no workspaces. Update it on your computer with libraos-engine upgrade.",
      "Couldn't read workspaces from LibraOS Engine.",
      "gateway timed out",
      "The connected Computing Gateway has workspaces turned off.",
      "This connection doesn’t have permission to see workspaces.",
    ]);
    expect(deriveWorkspaces({ ...BASE, list: "loading" })).toEqual({ kind: "loading" });
  });
});

describe("workspaceTerminalTarget", () => {
  it("stands a workspace's SSH session in for the thread, at the session's own cwd", () => {
    expect(
      workspaceTerminalTarget({
        environmentId: "environment-1",
        threadId: "agentd-workspace-dev",
        workspace: "dev",
        cwd: "/home/me",
      }),
    ).toEqual({
      thread: { environmentId: "environment-1", id: "agentd-workspace-dev", worktreePath: null },
      project: { title: "dev", workspaceRoot: "/home/me" },
    });
  });

  it("leaves a thread's own terminal route alone", () => {
    expect(workspaceTerminalTarget({ environmentId: "environment-1", threadId: "t1" })).toBeNull();
    expect(
      workspaceTerminalTarget({ environmentId: "environment-1", threadId: "t1", workspace: "dev" }),
    ).toBeNull();
  });
});
