import { describe, expect, it } from "@effect/vitest";

import { readCloudRouteAnswer, readCreditsAnswer } from "./gatewayCredits.ts";

const ORIGIN = "https://console.libraos.com";
const BALANCE = { available_usd: 12.5, held_usd: 0, enforced: true, amounts_usd: [10] };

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
