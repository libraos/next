import { describe, expect, it } from "@effect/vitest";

import {
  readCheckoutAnswer,
  readCloudRouteAnswer,
  readCreditsAnswer,
  readPlanOverageAnswer,
  readPlanResetUseAnswer,
  readPlanResetsAnswer,
  readTeamUsageAnswer,
  readPlansAnswer,
  withEnterpriseAccount,
  withEnterpriseCredits,
  withEnterprisePlans,
  companyKeyOf,
} from "./gatewayCredits.ts";

const ORIGIN = "https://console.libraos.com";
const BALANCE = { available_usd: 12.5, held_usd: 0, enforced: true, amounts_usd: [10] };

const MEMBER_ROUTE = {
  setting: "auto",
  eligible: false,
  reason: "member_limit",
  funding: "",
  available_now_percent: 0,
  suggested_budget_usd: "1.00",
  min_budget_usd: "0.25",
  max_running: 2,
  plan_name: "Team",
  busy: false,
  member: true,
  admin: { name: "", email: "owner@example.com" },
};

describe("Console credits answer", () => {
  it("reads the owner's balance as before", () => {
    expect(
      readCreditsAnswer(
        200,
        {
          available_usd: 12.5,
          held_usd: 1.25,
          enforced: true,
          amounts_usd: [25, 10, 10, -5],
          credits_url: `${ORIGIN}/credits`,
          plan: {
            name: "Pro",
            overage: true,
            used_percent: 40,
            resets_at: "2027-01-01T00:00:00Z",
            windows: [
              { name: "5h", used_percent: 12, resets_at: null },
              { name: "month", used_percent: 40, reserved_percent: 5, resets_at: "nonsense" },
              { name: "year", used_percent: 1 },
            ],
          },
        },
        ORIGIN,
      ),
    ).toEqual({
      credits: {
        availableUsd: 12.5,
        heldUsd: 1.25,
        enforced: true,
        amountsUsd: [10, 25],
        creditsUrl: `${ORIGIN}/credits`,
        plan: {
          name: "Pro",
          overage: true,
          usage: {
            usedPercent: 40,
            windows: [
              { name: "5h", usedPercent: 12, reservedPercent: null, resetsAt: null },
              { name: "month", usedPercent: 40, reservedPercent: 5, resetsAt: null },
            ],
            resetsAt: "2027-01-01T00:00:00Z",
          },
        },
        route: null,
      },
    });
  });

  it("reads a team member's answer: the owner, the plan and their own limit, never an amount", () => {
    const answer = readCreditsAnswer(
      200,
      {
        member: true,
        admin: { name: "", email: "owner@example.com" },
        plan: {
          name: "Team",
          used_percent: 40,
          left_percent: 60,
          windows: [{ name: "month", used_percent: 40, resets_at: "2027-01-01T00:00:00Z" }],
          resets_at: "2027-01-01T00:00:00Z",
          member_limit: {
            limit_percent: 25,
            used_percent: 81.5,
            resets_at: "2027-01-01T00:00:00Z",
          },
        },
        route: MEMBER_ROUTE,
      },
      ORIGIN,
    );
    expect(answer).toEqual({
      credits: {
        member: true,
        admin: { name: null, email: "owner@example.com" },
        plan: {
          name: "Team",
          memberLimit: { limitPercent: 25, usedPercent: 81.5, resetsAt: "2027-01-01T00:00:00Z" },
          usage: {
            usedPercent: 40,
            windows: [
              {
                name: "month",
                usedPercent: 40,
                reservedPercent: null,
                resetsAt: "2027-01-01T00:00:00Z",
              },
            ],
            resetsAt: "2027-01-01T00:00:00Z",
          },
        },
        route: {
          setting: "auto",
          eligible: false,
          reason: "member_limit",
          funding: null,
          availableNowPercent: 0,
          maxRunning: 2,
          busy: false,
          upgradeUrl: null,
          creditsUrl: null,
          overageUrl: null,
          member: true,
          admin: { name: null, email: "owner@example.com" },
        },
      },
    });
    expect(JSON.stringify(answer)).not.toMatch(/usd|Usd/);
  });

  it("reads a member whose owner set no limit of their own, and one on a team with no plan", () => {
    const noLimit = readCreditsAnswer(
      200,
      { member: true, admin: { email: "owner@example.com" }, plan: { name: "Team" } },
      ORIGIN,
    );
    expect("credits" in noLimit && noLimit.credits).toEqual({
      member: true,
      admin: { name: null, email: "owner@example.com" },
      plan: { name: "Team", memberLimit: null },
      route: null,
    });
    const noPlan = readCreditsAnswer(200, { member: true, admin: null, plan: null }, ORIGIN);
    expect("credits" in noPlan && noPlan.credits).toEqual({
      member: true,
      admin: { name: null, email: null },
      plan: null,
      route: null,
    });
  });

  it("keeps a member's route block free of money pages even if it forgets member", () => {
    const answer = readCreditsAnswer(
      200,
      {
        member: true,
        admin: { email: "owner@example.com" },
        plan: null,
        route: { ...MEMBER_ROUTE, member: undefined, credits_url: `${ORIGIN}/credits` },
      },
      ORIGIN,
    );
    expect("credits" in answer && answer.credits?.route).toMatchObject({
      member: true,
      creditsUrl: null,
    });
  });

  it("drops what it cannot read: no body, no balance, an odd member limit", () => {
    expect(readCreditsAnswer(200, null, ORIGIN)).toEqual({ credits: null });
    expect(readCreditsAnswer(200, [], ORIGIN)).toEqual({ credits: null });
    expect(readCreditsAnswer(200, { held_usd: 1, enforced: true }, ORIGIN)).toEqual({
      credits: null,
    });
    expect(readCreditsAnswer(200, { member: "yes", plan: { name: "Team" } }, ORIGIN)).toEqual({
      credits: null,
    });
    const odd = readCreditsAnswer(
      200,
      {
        member: true,
        admin: { name: 7, email: "x".repeat(300) },
        plan: { name: "Team", member_limit: { limit_percent: 140, used_percent: 10 } },
      },
      ORIGIN,
    );
    expect("credits" in odd && odd.credits).toMatchObject({
      admin: { name: null, email: null },
      plan: { name: "Team", memberLimit: null },
    });
    const noDate = readCreditsAnswer(
      200,
      {
        member: true,
        plan: {
          name: "Team",
          member_limit: { limit_percent: 10, used_percent: 120, resets_at: "soon" },
        },
      },
      ORIGIN,
    );
    expect("credits" in noDate && noDate.credits).toMatchObject({
      plan: { memberLimit: { limitPercent: 10, usedPercent: 120, resetsAt: null } },
    });
    expect(readCreditsAnswer(404, null, ORIGIN)).toEqual({ credits: null });
  });
});

describe("Console purchases for a team member", () => {
  it("shows Console's words when a member's checkout is the owner's", () => {
    const ownerOnly = {
      error: {
        type: "owner_only",
        message: "Only the team's owner can buy credits. Ask them if the team needs more.",
      },
    };
    expect(readCheckoutAnswer(403, ownerOnly, ORIGIN)).toEqual({
      refusal: "Only the team's owner can buy credits. Ask them if the team needs more.",
    });
    expect(readCheckoutAnswer(403, { error: { type: "owner_only" } }, ORIGIN)).toEqual({
      refusal: "Only your team's owner can buy credits or plans. Ask them if the team needs more.",
    });
    expect(
      readCheckoutAnswer(403, { error: { type: "suspended", message: "No." } }, ORIGIN),
    ).toEqual({ refusal: "LibraOS could not start a checkout: No." });
  });

  it("reads a member's plans answer as nothing on offer", () => {
    expect(
      readPlansAnswer(
        200,
        {
          member: true,
          current: "team",
          plans: [{ id: "team", name: "Team", state: "current", used_percent: 40 }],
        },
        ORIGIN,
      ),
    ).toEqual({ plans: null, enterprise: false });
  });

  it("reads Enterprise from the top of the answer, a member's too, and nothing else as it", () => {
    const owner = { current: "team", plans: [], manage_url: "/plans", enterprise: true };
    const read = readPlansAnswer(200, owner, ORIGIN);
    expect("enterprise" in read && read.enterprise).toBe(true);
    expect(readPlansAnswer(200, { member: true, plans: [], enterprise: true }, ORIGIN)).toEqual({
      plans: null,
      enterprise: true,
    });
    for (const enterprise of [undefined, false, "true", 1]) {
      const other = readPlansAnswer(200, { ...owner, enterprise }, ORIGIN);
      expect("enterprise" in other && other.enterprise).toBe(false);
    }
    expect(readPlansAnswer(404, null, ORIGIN)).toEqual({ plans: null, enterprise: false });
  });
});

describe("an Enterprise team on its company gateway (libraos/cloud#938)", () => {
  const LINE = "Model use for your team is on your company gateway: https://gateway.example.com";
  const GATEWAY = { model_use_included: false, url: "https://gateway.example.com", message: LINE };

  it("reads the gateway field from the owner's and a member's balance, plan null", () => {
    const owner = readCreditsAnswer(200, { ...BALANCE, plan: null, gateway: GATEWAY }, ORIGIN);
    expect("credits" in owner && owner.credits).toMatchObject({
      plan: null,
      gateway: { url: "https://gateway.example.com", message: LINE },
    });
    const member = readCreditsAnswer(
      200,
      { member: true, admin: { email: "owner@example.com" }, plan: null, gateway: GATEWAY },
      ORIGIN,
    );
    expect("credits" in member && member.credits).toMatchObject({
      member: true,
      gateway: { url: "https://gateway.example.com", message: LINE },
    });
  });

  it("reads it from the plans answer beside Enterprise", () => {
    const read = readPlansAnswer(
      200,
      { current: "team", plans: [], manage_url: "/plans", enterprise: true, gateway: GATEWAY },
      ORIGIN,
    );
    expect(read).toMatchObject({
      enterprise: true,
      plans: { current: "team", gateway: { url: "https://gateway.example.com", message: LINE } },
    });
  });

  it("reads that Console counts its use, with the plan's windows as a Team's, named Enterprise", () => {
    const gateway = { ...GATEWAY, usage_counted: true };
    const windows = [
      { name: "5h", used_percent: 40, resets_at: "2026-12-23T15:00:00Z" },
      { name: "7d", used_percent: 25, resets_at: "2026-12-28T00:00:00Z" },
      { name: "month", used_percent: 10, resets_at: "2027-01-01T00:00:00Z" },
    ];
    const plan = { name: "Team", windows, used_percent: 10, resets_at: "2027-01-01T00:00:00Z" };
    const usage = {
      usedPercent: 10,
      resetsAt: "2027-01-01T00:00:00Z",
      windows: windows.map((window) => ({
        name: window.name,
        usedPercent: window.used_percent,
        reservedPercent: null,
        resetsAt: window.resets_at,
      })),
    };
    const counted = { url: "https://gateway.example.com", message: LINE, usageCounted: true };
    const read = (body: object) => {
      const answer = readCreditsAnswer(200, { ...body, gateway }, ORIGIN);
      // The plans, which say Enterprise too, may not be read yet.
      return "credits" in answer ? withEnterpriseCredits(answer.credits, false) : null;
    };
    expect(read({ ...BALANCE, plan })).toMatchObject({
      plan: { name: "Enterprise", usage },
      gateway: counted,
    });
    const limit = { limit_percent: 30, used_percent: 50, resets_at: "2027-01-01T00:00:00Z" };
    expect(read({ member: true, admin: {}, plan: { ...plan, member_limit: limit } })).toMatchObject(
      {
        plan: { name: "Enterprise", usage, memberLimit: { limitPercent: 30, usedPercent: 50 } },
        gateway: counted,
      },
    );
    const plans = readPlansAnswer(200, { current: "team", plans: [], gateway }, ORIGIN);
    expect(plans).toMatchObject({ plans: { gateway: counted } });
    for (const usage_counted of [undefined, false, "true"]) {
      const body = { ...BALANCE, plan, gateway: { ...GATEWAY, usage_counted } };
      const other = readCreditsAnswer(200, body, ORIGIN);
      expect("credits" in other && other.credits?.gateway).not.toHaveProperty("usageCounted");
    }
  });

  it("parses without it, and keeps only a message and an https address of it", () => {
    const without = readCreditsAnswer(200, BALANCE, ORIGIN);
    expect("credits" in without && without.credits).not.toHaveProperty("gateway");
    const included = readCreditsAnswer(
      200,
      { ...BALANCE, gateway: { ...GATEWAY, model_use_included: true } },
      ORIGIN,
    );
    expect("credits" in included && included.credits).not.toHaveProperty("gateway");
    const odd = readCreditsAnswer(
      200,
      { ...BALANCE, gateway: { url: "http://gateway.example.com", extra: 1 } },
      ORIGIN,
    );
    expect("credits" in odd && odd.credits && odd.credits.gateway).toEqual({
      url: null,
      message: "Model use for your team is on your company gateway.",
    });
    const plans = readPlansAnswer(200, { current: null, plans: [], gateway: "yes" }, ORIGIN);
    expect("plans" in plans && plans.plans).not.toHaveProperty("gateway");
  });
});

describe("the owner's switch for LibraOS models on the team's computers (libraos/cloud#1043)", () => {
  const LINE = "Model use for your team is on your company gateway.";
  const member = { member: true, admin: {}, plan: { name: "Team" } };
  const read = (gateway: unknown) => {
    const plans = readPlansAnswer(
      200,
      { current: null, plans: [], enterprise: true, gateway },
      ORIGIN,
    );
    const credits = [BALANCE, member].map((body) => {
      const answer = readCreditsAnswer(200, { ...body, gateway }, ORIGIN);
      return "credits" in answer ? answer.credits : null;
    });
    return { credits, plans };
  };

  it("is off for the owner, a member and the plans, beside a company gateway or alone", () => {
    const beside = read({ model_use_included: false, message: LINE, localModels: false });
    for (const answer of [...beside.credits, beside.plans])
      expect(answer).toMatchObject({ localModels: false });
    for (const credits of beside.credits)
      expect(credits?.gateway).toEqual({ url: null, message: LINE });
    const alone = read({ localModels: false });
    for (const answer of [...alone.credits, alone.plans])
      expect(answer).toMatchObject({ localModels: false });
    // Nothing else in it says that the team is on a company gateway.
    for (const credits of alone.credits) expect(credits).not.toHaveProperty("gateway");
    expect("plans" in alone.plans && alone.plans.plans).not.toHaveProperty("gateway");
    expect(companyKeyOf(200, { ...BALANCE, gateway: { localModels: false } })).toBe("none");
  });

  it("is read for a team on Enterprise that is on no company gateway, as LibraOS sends it", () => {
    const off = read({ model_use_included: true, localModels: false });
    for (const answer of [...off.credits, off.plans]) {
      expect(answer).toMatchObject({ localModels: false });
      expect(answer).not.toHaveProperty("gateway");
    }
    expect("plans" in off.plans && off.plans.plans).not.toHaveProperty("gateway");
    const on = read({ model_use_included: true, localModels: true });
    for (const answer of [...on.credits, on.plans]) {
      expect(answer).not.toHaveProperty("localModels");
      expect(answer).not.toHaveProperty("gateway");
    }
  });

  it("is on when it says so, says nothing, or can't be read", () => {
    for (const gateway of [
      undefined,
      "off",
      { localModels: true },
      { localModels: "false" },
      { model_use_included: false, message: LINE },
      { model_use_included: false, message: LINE, localModels: null },
    ]) {
      const { credits, plans } = read(gateway);
      for (const answer of [...credits, plans]) expect(answer).not.toHaveProperty("localModels");
    }
  });
});

describe("the Enterprise plan's name", () => {
  const plan = (id: string, name: string, state: "available" | "current") => ({
    id,
    name,
    price_usd: 99,
    interval: "month",
    state,
  });
  const read = (enterprise?: boolean) => {
    const answer = readPlansAnswer(
      200,
      {
        current: "team",
        plans: [plan("pro", "Pro", "available"), plan("team", "Team", "current")],
        ...(enterprise === undefined ? {} : { enterprise }),
      },
      ORIGIN,
    );
    return "enterprise" in answer ? withEnterprisePlans(answer.plans, answer.enterprise) : null;
  };

  it("names the account's own plan Enterprise when Console says it is, and leaves the rest", () => {
    expect(read(true)?.plans.map((row) => row.name)).toEqual(["Pro", "Enterprise"]);
    expect(read()?.plans.map((row) => row.name)).toEqual(["Pro", "Team"]);
    expect(read(false)?.plans.map((row) => row.name)).toEqual(["Pro", "Team"]);
    expect(withEnterprisePlans(null, true)).toBeNull();
  });

  it("names the balance's plan, an owner's or a member's, and the current account's row", () => {
    const owner = readCreditsAnswer(200, { ...BALANCE, plan: { name: "Team" } }, ORIGIN);
    const member = readCreditsAnswer(200, { member: true, plan: { name: "Team" } }, ORIGIN);
    for (const answer of [owner, member]) {
      const credits = "credits" in answer ? answer.credits : null;
      expect(withEnterpriseCredits(credits, true)?.plan?.name).toBe("Enterprise");
      expect(withEnterpriseCredits(credits, false)).toBe(credits);
    }
    const none = readCreditsAnswer(200, BALANCE, ORIGIN);
    const noPlan = "credits" in none ? none.credits : null;
    expect(withEnterpriseCredits(noPlan, true)?.plan).toBeNull();

    const rows = [
      { current: false, plan: "Team" },
      { current: true, plan: "Team" },
    ];
    expect(withEnterpriseAccount(rows, true).map((row) => row.plan)).toEqual([
      "Team",
      "Enterprise",
    ]);
    expect(withEnterpriseAccount(rows, false)).toBe(rows);
  });
});

describe("Console route block", () => {
  it("reads the route block GET /v1/credits sends, percentages only", () => {
    const answer = readCreditsAnswer(
      200,
      {
        ...BALANCE,
        route: {
          setting: "auto",
          eligible: true,
          reason: "",
          funding: "plan",
          available_now_usd: "1.42",
          available_now_percent: 16,
          suggested_budget_usd: "1.00",
          min_budget_usd: "0.25",
          max_running: 3,
          busy: false,
          upgrade_url: "https://console.libraos.com/plans",
          credits_url: "https://console.libraos.com/credits",
          overage_url: "https://console.libraos.com/plans#overage",
        },
      },
      ORIGIN,
    );
    expect("credits" in answer && answer.credits?.route).toEqual({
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
    });
  });

  it("reads a Console with no route block as none, and drops values it does not know", () => {
    const none = readCreditsAnswer(200, BALANCE, ORIGIN);
    expect("credits" in none && none.credits?.route).toBeNull();
    const odd = readCreditsAnswer(
      200,
      {
        ...BALANCE,
        route: {
          setting: "sometimes",
          eligible: "yes",
          reason: "moon_phase",
          funding: "barter",
          available_now_percent: 140,
          max_running: -1,
          upgrade_url: "javascript:alert(1)",
        },
      },
      ORIGIN,
    );
    expect("credits" in odd && odd.credits?.route).toMatchObject({
      setting: null,
      eligible: false,
      reason: null,
      funding: null,
      availableNowPercent: null,
      maxRunning: null,
      upgradeUrl: null,
    });
  });

  it("reads a team member's answer: the admin, member_limit, and no money pages", () => {
    const answer = readCreditsAnswer(
      200,
      {
        ...BALANCE,
        route: {
          setting: "auto",
          eligible: false,
          reason: "member_limit",
          funding: "plan",
          member: true,
          admin: { name: "Ada", email: "ada@example.com" },
          upgrade_url: `${ORIGIN}/billing`,
          credits_url: `${ORIGIN}/credits`,
          overage_url: `${ORIGIN}/billing#overage`,
        },
      },
      ORIGIN,
    );
    expect("credits" in answer && answer.credits?.route).toMatchObject({
      reason: "member_limit",
      member: true,
      admin: { name: "Ada", email: "ada@example.com" },
      upgradeUrl: null,
      creditsUrl: null,
      overageUrl: null,
    });
  });

  it("says a team member's refused change is the owner's to make", () => {
    expect(readCloudRouteAnswer(204, null)).toEqual({});
    const ownerOnly = { error: { type: "owner_only", message: "Only the account owner can." } };
    expect(readCloudRouteAnswer(403, ownerOnly).refusal).toMatch(/team's owner/);
    expect(readCloudRouteAnswer(404, null).refusal).toMatch(/can't change where tasks run/);
    expect(readCloudRouteAnswer(500, { message: "boom" }).refusal).toBe(
      "LibraOS could not change where tasks run: boom",
    );
  });

  it("tells an owner whose sign-in lacks the Workers scope to sign in again, not to ask the owner", () => {
    const missingScope = {
      error: { type: "missing_scope", code: "missing_scope", scope: "workers", message: "No." },
    };
    const refusal = readCloudRouteAnswer(403, missingScope).refusal;
    expect(refusal).toMatch(/sign in again/);
    expect(refusal).toMatch(/Console under Workers/);
    expect(refusal).not.toMatch(/owner/);
  });

  it("names any other refusal's code", () => {
    expect(readCloudRouteAnswer(403, { error: { type: "suspended" } }).refusal).toBe(
      "LibraOS refused to change where tasks run (suspended).",
    );
    expect(readCloudRouteAnswer(403, { message: "owner only" }).refusal).toBe(
      "LibraOS refused to change where tasks run (HTTP 403).",
    );
  });
});

describe("Console plan overage answer", () => {
  it("reads the saved setting, or the one asked for when Console names none", () => {
    expect(readPlanOverageAnswer(200, { plan_overage: true }, true)).toEqual({ planOverage: true });
    expect(readPlanOverageAnswer(200, { plan_overage: false }, true)).toEqual({
      planOverage: false,
    });
    expect(readPlanOverageAnswer(204, null, false)).toEqual({ planOverage: false });
  });

  it("tells an older Console that cannot change it apart from a refusal", () => {
    expect(readPlanOverageAnswer(404, { error: "not_found" }, true)).toEqual({ unsupported: true });
    expect(readPlanOverageAnswer(405, null, true)).toEqual({ unsupported: true });
  });

  it("says a team member's refused change is the owner's to make", () => {
    const ownerOnly = { error: { type: "owner_only", message: "Only the account owner can." } };
    expect(readPlanOverageAnswer(403, ownerOnly, true)).toEqual({
      refusal:
        "Only your team's owner can turn on credits after the plan limit. Ask them to turn it on in LibraOS.",
    });
  });

  it("gives Console's reason when the plan has no such setting", () => {
    const unavailable = {
      error: { type: "overage_unavailable", message: "The Free plan has no overage." },
    };
    expect(readPlanOverageAnswer(409, unavailable, true)).toEqual({
      refusal: "The Free plan has no overage.",
    });
    expect(readPlanOverageAnswer(409, { error: { code: "overage_unavailable" } }, true)).toEqual({
      refusal: "Your plan has no setting to use credits after its limit.",
    });
  });

  it("names any other refusal", () => {
    expect(readPlanOverageAnswer(403, { error: { type: "missing_scope" } }, true)).toEqual({
      refusal: "LibraOS refused to change credits after the plan limit (missing_scope).",
    });
    expect(readPlanOverageAnswer(500, { message: "boom" }, true)).toEqual({
      refusal: "LibraOS could not change credits after the plan limit: boom",
    });
  });
});

describe("Console usage limit resets", () => {
  it("reads the grants, leaving out one this app cannot read", () => {
    expect(
      readPlanResetsAnswer(200, {
        can_use: true,
        available: [
          { id: "rg_1", kind: "full", expires_at: "2026-12-27T00:00:00Z" },
          { id: "rg_2", kind: "monthly", expires_at: "2026-12-27T00:00:00Z" },
          { id: "rg_3", kind: "weekly", expires_at: "soon" },
        ],
        history: [
          { id: "rg_0", kind: "five_hour", state: "used", at: "2026-12-01T10:00:00Z" },
          { id: "rg_9", kind: "weekly", state: "lost", at: "2026-12-01T10:00:00Z" },
        ],
      }),
    ).toEqual({
      resets: {
        canUse: true,
        available: [{ id: "rg_1", kind: "full", expiresAt: "2026-12-27T00:00:00Z" }],
        history: [{ id: "rg_0", kind: "five_hour", state: "used", at: "2026-12-01T10:00:00Z" }],
      },
    });
  });

  it("reads a team member's answer as one that cannot use them", () => {
    expect(readPlanResetsAnswer(200, { can_use: false, available: [], history: [] })).toEqual({
      resets: { canUse: false, available: [], history: [] },
    });
  });

  it("shows none from a Console without resets", () => {
    expect(readPlanResetsAnswer(404, { error: "not_found" })).toEqual({ resets: null });
    expect(readPlanResetsAnswer(501, null)).toEqual({ resets: null });
  });

  it("fails any other answer with Console's message", () => {
    expect(
      readPlanResetsAnswer(401, { error: { type: "invalid_api_key", message: "Revoked." } }),
    ).toEqual({ refusal: "LibraOS could not read the usage limit resets: Revoked." });
  });

  it("reads a use, and each refusal as its code", () => {
    expect(readPlanResetUseAnswer(200, { windows: [] })).toEqual({ used: true });
    expect(readPlanResetUseAnswer(200, {})).toEqual({ used: true });
    for (const code of ["used", "expired", "revoked", "nothing_to_reset", "month_used_up"]) {
      expect(readPlanResetUseAnswer(409, { error: { type: code, message: "No." } })).toEqual({
        refused: code,
      });
    }
    expect(readPlanResetUseAnswer(403, { error: { type: "owner_only" } })).toEqual({
      refused: "owner_only",
    });
    expect(readPlanResetUseAnswer(409, { error: { code: "no_plan" } })).toEqual({
      refused: "no_plan",
    });
    expect(readPlanResetUseAnswer(402, { error: { type: "payment_required" } })).toEqual({
      refused: "no_plan",
    });
    expect(readPlanResetUseAnswer(404, { error: { type: "not_found" } })).toEqual({
      refused: "unknown",
    });
  });

  it("fails a refusal it does not know with Console's message", () => {
    expect(
      readPlanResetUseAnswer(403, { error: { type: "account_suspended", message: "Suspended." } }),
    ).toEqual({ refusal: "LibraOS could not use the reset: Suspended." });
    expect(readPlanResetUseAnswer(500, null)).toEqual({
      refusal: "LibraOS could not use the reset (HTTP 500).",
    });
  });
});

describe("Console team usage answer", () => {
  it("reads each person's shares, the owner first, and leaves out a row it cannot read", () => {
    expect(
      readTeamUsageAnswer(200, {
        resets_at: "2027-01-01T00:00:00Z",
        members: [
          { email: "owner@example.com", owner: true, used_percent: 5 },
          {
            email: "ann@example.com",
            used_percent: 10,
            reserved_percent: 2,
            limit_percent: 20,
            limit_used_percent: 60,
            limit_default: true,
          },
          { email: "", used_percent: 1 },
          { email: "bob@example.com" },
        ],
      }),
    ).toEqual({
      team: {
        resetsAt: "2027-01-01T00:00:00Z",
        members: [
          {
            email: "owner@example.com",
            owner: true,
            usedPercent: 5,
            reservedPercent: null,
            limitPercent: null,
            limitUsedPercent: null,
            limitDefault: false,
          },
          {
            email: "ann@example.com",
            owner: false,
            usedPercent: 10,
            reservedPercent: 2,
            limitPercent: 20,
            limitUsedPercent: 60,
            limitDefault: true,
          },
        ],
      },
    });
  });

  it("shows nothing to a member's key or from a Console without it, and says a failure", () => {
    const ownerOnly = { error: { type: "owner_only", message: "Only the team's owner can…" } };
    expect(readTeamUsageAnswer(403, ownerOnly)).toEqual({ team: null });
    expect(readTeamUsageAnswer(404, null)).toEqual({ team: null });
    expect(readTeamUsageAnswer(500, null)).toHaveProperty("refusal");
  });
});

describe("a key without the budget scope", () => {
  const missingScope = {
    error: {
      type: "missing_scope",
      code: "missing_scope",
      scope: "budget",
      message: "This key lacks the budget scope.",
    },
  };

  it("fails every usage read as such, and Team does not take it for a member's key", () => {
    for (const read of [
      readCreditsAnswer(403, missingScope, ORIGIN),
      readPlansAnswer(403, missingScope, ORIGIN),
      readPlanResetsAnswer(403, missingScope),
      readTeamUsageAnswer(403, missingScope),
    ]) {
      expect(read).toEqual({
        refusal: expect.stringContaining("can't read usage"),
        missingScope: true,
      });
    }
  });

  it("leaves another scope or another 403 as before", () => {
    const otherScope = { error: { code: "missing_scope", scope: "workers", message: "No." } };
    expect(readCreditsAnswer(403, otherScope, ORIGIN)).toEqual({
      refusal: "LibraOS could not read the balance: No.",
    });
    expect(readCreditsAnswer(403, { error: { code: "forbidden" } }, ORIGIN)).not.toHaveProperty(
      "missingScope",
    );
  });
});

describe("the plans' lead lines, note and per-seat mark", () => {
  const plan = { id: "pro", name: "Pro", price_usd: 20, interval: "month", state: "available" };
  const read = (sent: object, answer: object) =>
    readPlansAnswer(
      200,
      { current: null, manage_url: "/plans", plans: [{ ...plan, ...sent }], ...answer },
      ORIGIN,
    );

  it("passes them on as Console words them", () => {
    expect(
      read(
        { includes: ["Longer runs."], lead: "Everything in Plus, and:" },
        { note: "Tax not included." },
      ),
    ).toMatchObject({
      plans: {
        plans: [{ includes: ["Longer runs."], includesLead: "Everything in Plus, and:" }],
        note: "Tax not included.",
      },
    });
  });

  it("leaves out one that is missing, blank or not text, and keeps the plan", () => {
    const without = read({}, {});
    expect(without).toMatchObject({ plans: { plans: [{ id: "pro" }] } });
    for (const value of [null, 3, "  ", ["a"], { text: "a" }]) {
      expect(read({ lead: value }, { note: value })).toEqual(without);
    }
  });

  it("marks a price per seat only when Console sends true", () => {
    const without = read({}, {});
    expect(read({ per_seat: true }, {})).toMatchObject({
      plans: { plans: [{ id: "pro", perSeat: true }] },
    });
    for (const value of [false, null, "true", 1, {}]) {
      expect(read({ per_seat: value }, {})).toEqual(without);
    }
    expect("plans" in without && without.plans?.plans[0]).not.toHaveProperty("perSeat");
  });
});
