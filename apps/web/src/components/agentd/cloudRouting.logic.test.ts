import type { AgentdCloudPlanUsage } from "@t3tools/contracts/agentd";
import type { LibraosCloudRoute } from "@t3tools/contracts/libraosGateway";
import { describe, expect, it } from "vite-plus/test";

import {
  appliedRouteSetting,
  autoTaskBudget,
  allowancePromptKey,
  allowanceWindow,
  canContinueLocally,
  defaultTaskWhere,
  localChanges,
  paidFromCredits,
  placementLine,
  predictPlacement,
  pushChoice,
  ROUTE_REASONS,
  routeReasonText,
  routingMode,
  shouldShowAllowancePrompt,
  type PlacementInput,
} from "./cloudRouting.logic";

const route: LibraosCloudRoute = {
  setting: "auto",
  eligible: true,
  reason: null,
  funding: "plan",
  availableNowPercent: 16,
  maxRunning: 3,
  busy: false,
  upgradeUrl: "https://console.libraos.com/plans",
  creditsUrl: "https://console.libraos.com/credits",
  overageUrl: "https://console.libraos.com/plans#overage",
};

const ready: PlacementInput = {
  route,
  cloudSignedIn: true,
  origin: "acme/app",
  githubReady: true,
  changes: { unpushed: false, uncommitted: false },
  push: false,
  cloudWorker: true,
  runningCloudTasks: 0,
};

describe("routingMode", () => {
  it("routes only with an Engine that has --where and a Console that sends a route block", () => {
    expect(routingMode({ engineRouting: true, route })).toBe("routing");
  });

  it("keeps the explicit cloud checkbox and the local setting on an older Engine", () => {
    expect(routingMode({ engineRouting: false, route })).toBe("legacy");
    expect(routingMode({ engineRouting: undefined, route })).toBe("legacy");
    expect(defaultTaskWhere("legacy", "cloud")).toBe("cloud");
    expect(defaultTaskWhere("legacy", "local")).toBe("local");
  });

  it("reads a Console with no route block as setting unknown, this machine", () => {
    expect(routingMode({ engineRouting: true, route: null })).toBe("legacy");
    expect(routingMode({ engineRouting: true, route: undefined })).toBe("legacy");
    expect(defaultTaskWhere("legacy", "local")).toBe("local");
  });

  it("starts automatic with routing, unless the person asked for a place", () => {
    expect(defaultTaskWhere("routing", "local")).toBe("auto");
    expect(defaultTaskWhere("routing", "local", "cloud")).toBe("cloud");
    expect(defaultTaskWhere("routing", "cloud", "local")).toBe("local");
  });

  it("starts on this machine for a key without the budget scope, unless the person asked", () => {
    expect(defaultTaskWhere("legacy", "cloud", undefined, true)).toBe("local");
    expect(defaultTaskWhere("routing", "cloud", undefined, true)).toBe("local");
    expect(defaultTaskWhere("legacy", "cloud", "cloud", true)).toBe("cloud");
  });
});

describe("appliedRouteSetting", () => {
  it("keeps This machine from the sign-in when Engine's Cloud Workers account routes", () => {
    expect(appliedRouteSetting({ signedIn: "local", engine: "auto" })).toEqual({
      setting: "local",
      otherAccount: "auto",
    });
  });

  it("keeps This machine from Engine's Cloud Workers account when the sign-in routes", () => {
    expect(appliedRouteSetting({ signedIn: "auto", engine: "local" })).toEqual({
      setting: "local",
      otherAccount: "local",
    });
  });

  it("routes when both say Cloud Workers first, or Engine's account wasn't read", () => {
    expect(appliedRouteSetting({ signedIn: "auto", engine: "auto" })).toEqual({
      setting: "auto",
      otherAccount: null,
    });
    for (const engine of [null, undefined])
      expect(appliedRouteSetting({ signedIn: "auto", engine })).toEqual({
        setting: "auto",
        otherAccount: null,
      });
  });

  it("reads a sign-in with no setting as this machine", () => {
    expect(appliedRouteSetting({ signedIn: null, engine: undefined }).setting).toBe("local");
    expect(appliedRouteSetting({ signedIn: null, engine: "local" })).toEqual({
      setting: "local",
      otherAccount: null,
    });
  });
});

describe("predictPlacement", () => {
  it("sends a ready task to a Cloud Worker on the plan's allowance, or on credits", () => {
    expect(predictPlacement(ready)).toEqual({
      placement: "cloud",
      reason: null,
      funding: "plan",
    });
    expect(
      predictPlacement({ ...ready, route: { ...route, funding: "credits", maxRunning: 1 } }),
    ).toEqual({ placement: "cloud", reason: null, funding: "credits" });
  });

  it.each<[string, Partial<PlacementInput>, string]>([
    ["no cloud key here", { cloudSignedIn: false }, "not_signed_in"],
    [
      "the account's setting is this machine",
      { route: { ...route, setting: "local" } },
      "route_off",
    ],
    [
      "a past-due plan",
      { route: { ...route, eligible: false, reason: "plan_past_due" } },
      "plan_past_due",
    ],
    [
      "routing not on for the account",
      { route: { ...route, eligible: false, reason: "not_enabled" } },
      "not_enabled",
    ],
    [
      "a suspended account",
      { route: { ...route, eligible: false, reason: "suspended" } },
      "suspended",
    ],
    [
      "Console refusing with no reason",
      { route: { ...route, eligible: false, reason: null } },
      "not_enabled",
    ],
    ["a worker a cloud job doesn't run", { cloudWorker: false }, "needs_local"],
    ["no GitHub origin", { origin: null }, "no_github_repo"],
    ["GitHub not ready", { githubReady: false }, "github_not_ready"],
    [
      "uncommitted changes, even when pushing",
      { changes: { unpushed: true, uncommitted: true }, push: true },
      "local_changes",
    ],
    ["unpushed commits", { changes: { unpushed: true, uncommitted: false } }, "local_changes"],
    [
      "a used-up allowance",
      { route: { ...route, eligible: false, reason: "allowance_exhausted" } },
      "allowance_exhausted",
    ],
    [
      "a used-up allowance Console names without its funding",
      { route: { ...route, eligible: false, reason: "allowance_exhausted", funding: null } },
      "allowance_exhausted",
    ],
    [
      "an allowance with nothing available now",
      { route: { ...route, availableNowPercent: 0 } },
      "allowance_exhausted",
    ],
    [
      "a free account without credits",
      { route: { ...route, eligible: false, reason: "no_credit", funding: "credits" } },
      "no_credit",
    ],
    ["busy Cloud Workers", { route: { ...route, busy: true } }, "cloud_busy"],
    ["the plan's cloud tasks all running", { runningCloudTasks: 3 }, "account_busy"],
  ])("keeps the task here for %s", (_, change, reason) => {
    expect(predictPlacement({ ...ready, ...change })).toEqual({
      placement: "local",
      reason,
      funding: null,
    });
  });

  it("pushes unpushed commits when asked, so the task can still go to the cloud", () => {
    expect(
      predictPlacement({ ...ready, changes: { unpushed: true, uncommitted: false }, push: true }),
    ).toMatchObject({ placement: "cloud" });
  });

  it("checks in Engine's order: the account before the task, the task before money", () => {
    expect(predictPlacement({ ...ready, cloudSignedIn: false, origin: null }).reason).toBe(
      "not_signed_in",
    );
    expect(
      predictPlacement({
        ...ready,
        origin: null,
        route: { ...route, eligible: false, reason: "allowance_exhausted" },
      }).reason,
    ).toBe("no_github_repo");
    expect(
      predictPlacement({ ...ready, route: { ...route, busy: true, availableNowPercent: 0 } })
        .reason,
    ).toBe("allowance_exhausted");
  });

  it("does not guess while the checkout, GitHub or the cloud key is still unknown", () => {
    expect(
      predictPlacement({
        ...ready,
        cloudSignedIn: null,
        origin: undefined,
        githubReady: null,
        changes: null,
      }).placement,
    ).toBe("cloud");
  });
});

describe("routeReasonText", () => {
  it("has plain words for every route reason Engine records", () => {
    for (const reason of ROUTE_REASONS) {
      const text = routeReasonText(reason);
      expect(text, reason).toBeTypeOf("string");
      expect(text, reason).not.toMatch(/_/);
    }
  });

  it.each([
    ["not_signed_in", "Cloud Workers aren’t set up"],
    ["account_unavailable", "couldn’t check your LibraOS account"],
    ["route_off", "Run tasks on is set to this machine"],
    ["plan_past_due", "plan payment past due"],
    ["not_enabled", "Cloud Workers aren’t available to your account yet"],
    ["suspended", "account suspended"],
    ["needs_local", "this task needs this machine"],
    ["no_github_repo", "not a GitHub repository"],
    ["github_not_ready", "GitHub isn’t connected for this repository"],
    ["local_changes", "changes not on GitHub"],
    ["allowance_exhausted", "plan allowance used up"],
    ["plan_limit_reached", "plan allowance used up"],
    ["no_credit", "not enough credits"],
    ["insufficient_credit", "not enough credits"],
    ["member_limit", "your limit on your team’s plan is reached"],
    ["cloud_busy", "Cloud Workers are busy"],
    ["account_busy", "your plan’s cloud tasks are all running"],
    ["continued", "continued from a cloud task"],
  ])("says %s as %s", (reason, text) => {
    expect(routeReasonText(reason)).toBe(text);
  });

  it("says when a used-up allowance comes back, and nothing for a code it doesn't know", () => {
    expect(routeReasonText("allowance_exhausted", { until: "3:40 PM" })).toBe(
      "allowance used until 3:40 PM",
    );
    expect(routeReasonText("moon_phase")).toBeNull();
    expect(routeReasonText(undefined)).toBeNull();
  });

  it("says the GitHub App is missing when GitHub is connected but can't see the repository", () => {
    for (const github of ["not_found", "app_not_installed"] as const) {
      expect(routeReasonText("github_not_ready", { github })).toBe(
        "the GitHub App isn’t installed on this repository",
      );
    }
    expect(routeReasonText("github_not_ready", { github: "not_connected" })).toBe(
      "GitHub isn’t connected for this repository",
    );
  });
});

describe("placementLine", () => {
  it("names the place and why", () => {
    expect(placementLine({ placement: "cloud", reason: null, funding: "plan" })).toBe(
      "Cloud Worker · plan allowance",
    );
    expect(placementLine({ placement: "cloud", reason: null, funding: "credits" })).toBe(
      "Cloud Worker · credits",
    );
    expect(
      placementLine(
        { placement: "local", reason: "allowance_exhausted", funding: null },
        { until: "Dec 4, 3:40 PM" },
      ),
    ).toBe("This machine · allowance used until Dec 4, 3:40 PM");
    expect(placementLine({ placement: "local", reason: null, funding: null })).toBe("This machine");
  });
});

describe("allowance prompt", () => {
  const plan: AgentdCloudPlanUsage = {
    name: "Plus",
    includedMinutes: null,
    usedMinutes: null,
    reservedMinutes: null,
    leftMinutes: null,
    windows: [
      { name: "5h", usedPercent: 100, resetsAt: "2026-12-03T16:00:00Z" },
      { name: "month", usedPercent: 64, resetsAt: "2027-01-01T00:00:00Z" },
    ],
    monthEndsAt: "2027-01-01T00:00:00Z",
  };
  const now = new Date("2026-12-03T12:00:00Z");

  it("waits for the window that holds the allowance back", () => {
    expect(allowanceWindow(plan)).toEqual({ name: "5h", resetsAt: "2026-12-03T16:00:00Z" });
    expect(
      allowanceWindow({
        ...plan,
        windows: (plan.windows ?? []).map((window) => ({ ...window, usedPercent: 100 })),
      }),
    ).toEqual({ name: "month", resetsAt: "2027-01-01T00:00:00Z" });
    expect(allowanceWindow({ ...plan, windows: [] })).toEqual({
      name: "month",
      resetsAt: "2027-01-01T00:00:00Z",
    });
    expect(allowanceWindow(null)).toBeNull();
  });

  it("shows once per 5-hour window, again in the next one", () => {
    const key = allowancePromptKey(allowanceWindow(plan), now);
    expect(key).toBe("5h:2026-12-03T16:00:00Z");
    expect(shouldShowAllowancePrompt("allowance_exhausted", key, "")).toBe(true);
    // Shown: every later task in the same window gets no prompt.
    expect(shouldShowAllowancePrompt("allowance_exhausted", key, key)).toBe(false);
    expect(shouldShowAllowancePrompt("plan_limit_reached", key, key)).toBe(false);
    const next = allowancePromptKey({ name: "5h", resetsAt: "2026-12-03T21:00:00Z" }, now);
    expect(shouldShowAllowancePrompt("allowance_exhausted", next, key)).toBe(true);
  });

  it("shows once a month to an account paying from credits", () => {
    const key = allowancePromptKey(null, now);
    expect(key).toBe("month:2026-12");
    expect(shouldShowAllowancePrompt("no_credit", key, key)).toBe(false);
    expect(
      shouldShowAllowancePrompt("no_credit", allowancePromptKey(null, new Date("2027-01-02")), key),
    ).toBe(true);
  });

  it("never shows for a reason money doesn't fix", () => {
    expect(shouldShowAllowancePrompt("local_changes", "5h:x", "")).toBe(false);
    expect(shouldShowAllowancePrompt(null, "5h:x", "")).toBe(false);
  });
});

describe("push button states", () => {
  it("offers Push and run in cloud for unpushed commits alone", () => {
    const changes = localChanges({
      hasWorkingTreeChanges: false,
      hasUpstream: true,
      aheadCount: 2,
    });
    expect(changes).toEqual({ unpushed: true, uncommitted: false });
    expect(pushChoice(changes)).toBe("push");
  });

  it("asks the person to commit uncommitted changes, with or without unpushed commits", () => {
    expect(
      pushChoice(localChanges({ hasWorkingTreeChanges: true, hasUpstream: true, aheadCount: 0 })),
    ).toBe("commit");
    expect(
      pushChoice(localChanges({ hasWorkingTreeChanges: true, hasUpstream: true, aheadCount: 3 })),
    ).toBe("commit");
  });

  it("counts a branch never pushed by its commits beyond the default branch", () => {
    expect(
      pushChoice(
        localChanges({ hasWorkingTreeChanges: false, hasUpstream: false, aheadOfDefaultCount: 1 }),
      ),
    ).toBe("push");
    expect(
      pushChoice(
        localChanges({ hasWorkingTreeChanges: false, hasUpstream: false, aheadOfDefaultCount: 0 }),
      ),
    ).toBeNull();
  });

  it("offers nothing for a clean checkout or an unknown status", () => {
    expect(
      pushChoice(localChanges({ hasWorkingTreeChanges: false, hasUpstream: true, aheadCount: 0 })),
    ).toBeNull();
    expect(pushChoice(localChanges(null))).toBeNull();
  });
});

describe("free accounts and continuing", () => {
  it("says a free account's Cloud Workers are paid from credits", () => {
    expect(paidFromCredits({ plan: null })).toBe(true);
    expect(paidFromCredits({ plan: { name: "Plus", overage: false } })).toBe(false);
    expect(paidFromCredits(null)).toBe(false);
    // A team member's team pays, whatever plan it has.
    expect(paidFromCredits({ member: true, plan: null })).toBe(false);
  });

  it("continues only an automatic cloud task that ran out of budget", () => {
    const row = {
      placement: "cloud",
      routeWhere: "auto",
      cloudState: "budget_exceeded",
      state: "done",
    } as const;
    expect(canContinueLocally(row)).toBe(true);
    expect(canContinueLocally({ ...row, routeWhere: "cloud" })).toBe(false);
    expect(canContinueLocally({ ...row, cloudState: "completed" })).toBe(false);
    expect(canContinueLocally({ ...row, placement: "local" })).toBe(false);
  });
});

describe("autoTaskBudget", () => {
  it("needs no dollar budget: only the default's minutes go unless the person typed one", () => {
    expect(autoTaskBudget("", "60m,$5")).toBe("60m");
    // Typed, the default's own value keeps its dollars.
    expect(autoTaskBudget(" 60m,$5 ", "60m,$5")).toBe("60m,$5");
    expect(autoTaskBudget("  ", "45m")).toBe("45m");
    expect(autoTaskBudget("30m,$2", "60m,$5")).toBe("30m,$2");
    expect(autoTaskBudget("", "$5")).toBe("$5");
  });
});
