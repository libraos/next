import {
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  type LibraosGatewayMemberCredits,
  type LibraosGatewayOwnerCredits,
  type LibraosGatewayPlans,
} from "@t3tools/contracts/libraosGateway";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  isLibraosTeamMember,
  libraosBalance,
  libraosConnection,
  libraosMemberLimitReached,
  libraosPlan,
  libraosPlansList,
  libraosReadyAgents,
  libraosSignedInAs,
  libraosTeamOwner,
  withoutAmounts,
} from "./libraosAccount.logic";

const reading = { data: null, error: null, isSuccess: false } as const;
const failed = { data: null, error: "The environment request failed.", isSuccess: false } as const;
const read = <A>(data: A) => ({ data, error: null, isSuccess: true });

const status = (connected: boolean, refusal: string | null = null) => read({ connected, refusal });

const credits = (
  overrides: Partial<LibraosGatewayOwnerCredits> = {},
): LibraosGatewayOwnerCredits => ({
  availableUsd: 12.34,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20],
  creditsUrl: "https://console.libraos.com/credits",
  plan: null,
  ...overrides,
});

const plans = (overrides: Partial<LibraosGatewayPlans> = {}): LibraosGatewayPlans => ({
  plans: [
    {
      id: "pro",
      name: "Pro",
      priceUsd: 20,
      interval: "month",
      summary: "",
      state: "available",
    },
  ],
  current: null,
  manageUrl: "https://console.libraos.com/plans",
  ...overrides,
});

describe("libraosConnection", () => {
  it("is checking until the first status is in, and failed with its message if it cannot be read", () => {
    expect(libraosConnection(reading)).toEqual({ kind: "checking" });
    expect(libraosConnection(failed)).toEqual({
      kind: "failed",
      error: "The environment request failed.",
    });
  });

  it("tells a key the Gateway rejects apart from a connected one and from none", () => {
    expect(libraosConnection(status(false))).toEqual({ kind: "signedOut" });
    expect(libraosConnection(status(true, "Invalid API key"))).toEqual({
      kind: "rejected",
      reason: "Invalid API key",
    });
    expect(libraosConnection(status(true))).toEqual({ kind: "connected" });
  });

  it("keeps the last status it read while a later read fails", () => {
    expect(
      libraosConnection({ data: { connected: true, refusal: null }, error: "x", isSuccess: false }),
    ).toEqual({ kind: "connected" });
  });
});

describe("libraosBalance", () => {
  it("never states a balance it has not read", () => {
    expect(libraosBalance(reading, false)).toEqual({ kind: "reading" });
    expect(libraosBalance(failed, false)).toEqual({
      kind: "failed",
      error: "The environment request failed.",
    });
    // Console answered and has no balance for this account.
    expect(libraosBalance(read(null), false)).toEqual({ kind: "none" });
  });

  it("is used up at zero with no plan, and not merely low", () => {
    expect(libraosBalance(read(credits({ availableUsd: 0 })), false).kind).toBe("usedUp");
    expect(libraosBalance(read(credits({ availableUsd: -0.5 })), false).kind).toBe("usedUp");
    expect(libraosBalance(read(credits({ availableUsd: 1.5 })), false).kind).toBe("low");
    expect(libraosBalance(read(credits()), false).kind).toBe("ok");
  });

  it("does not stop anyone whose plan pays for use or whose account is not limited", () => {
    expect(libraosBalance(read(credits({ availableUsd: 0 })), true).kind).toBe("ok");
    expect(libraosBalance(read(credits({ availableUsd: 0, enforced: false })), false).kind).toBe(
      "ok",
    );
  });

  it("is a team member's share, never a balance, for a member's answer", () => {
    const member = memberCredits();
    expect(libraosBalance(read(member), false)).toEqual({ kind: "member", credits: member });
    expect(libraosBalance(read(memberCredits({ plan: null })), false).kind).toBe("member");
  });
});

const memberCredits = (
  overrides: Partial<LibraosGatewayMemberCredits> = {},
): LibraosGatewayMemberCredits => ({
  member: true,
  admin: { name: null, email: "owner@example.com" },
  plan: {
    name: "Team",
    memberLimit: { limitPercent: 25, usedPercent: 40, resetsAt: "2027-01-01T00:00:00Z" },
  },
  ...overrides,
});

describe("team member", () => {
  it("names the team's owner by email, else by name", () => {
    expect(libraosTeamOwner({ name: "Ada", email: "ada@example.com" })).toBe("ada@example.com");
    expect(libraosTeamOwner({ name: "Ada", email: null })).toBe("Ada");
    expect(libraosTeamOwner({ name: "", email: "" })).toBeNull();
    expect(libraosTeamOwner(null)).toBeNull();
  });

  it("is at their limit once its use, reservations included, reaches it", () => {
    expect(libraosMemberLimitReached(memberCredits())).toBe(false);
    const at = (usedPercent: number) =>
      memberCredits({
        plan: { name: "Team", memberLimit: { limitPercent: 25, usedPercent, resetsAt: null } },
      });
    expect(libraosMemberLimitReached(at(100))).toBe(true);
    expect(libraosMemberLimitReached(at(130))).toBe(true);
    expect(
      libraosMemberLimitReached(memberCredits({ plan: { name: "Team", memberLimit: null } })),
    ).toBe(false);
    expect(libraosMemberLimitReached(memberCredits({ plan: null }))).toBe(false);
  });
});

describe("libraosSignedInAs", () => {
  const account = (email: string, workspace = "") => ({ email, workspace });

  it("is an API key for a pasted key, whatever the balance says", () => {
    expect(libraosSignedInAs(null, credits())).toEqual({ kind: "apiKey" });
    expect(libraosSignedInAs(null, memberCredits())).toEqual({ kind: "apiKey" });
  });

  it("names the owner's email, and the workspace only when it adds something", () => {
    expect(libraosSignedInAs(account("ada@example.com", "Lab"), credits())).toEqual({
      kind: "owner",
      email: "ada@example.com",
      workspace: "Lab",
    });
    for (const workspace of ["", "  ", "Ada@Example.com"]) {
      expect(libraosSignedInAs(account("ada@example.com", workspace), null)).toEqual({
        kind: "owner",
        email: "ada@example.com",
        workspace: null,
      });
    }
  });

  it("names a team member's email and their team's owner", () => {
    expect(libraosSignedInAs(account("bo@example.com", "Team"), memberCredits())).toEqual({
      kind: "member",
      email: "bo@example.com",
      owner: "owner@example.com",
    });
  });

  it("names a Viewer's email and the team they view, not a member of its owner's team", () => {
    const viewed = { role: "viewer" as const, name: "Viewed team" };
    expect(libraosSignedInAs(account("vi@example.com"), memberCredits(), viewed)).toEqual({
      kind: "viewer",
      email: "vi@example.com",
      team: "Viewed team",
    });
    expect(
      libraosSignedInAs(account("bo@example.com"), memberCredits(), { ...viewed, role: "member" }),
    ).toMatchObject({ kind: "member" });
    expect(
      libraosSignedInAs(account("ada@example.com"), credits(), { ...viewed, role: "owner" }),
    ).toMatchObject({ kind: "owner" });
    expect(libraosSignedInAs(null, memberCredits(), viewed)).toEqual({ kind: "apiKey" });
  });

  it.each([
    ["an owner's balance", credits(), undefined, false],
    ["a member's balance and role", memberCredits(), "member", true],
    ["a member's balance beside a role read before they joined", memberCredits(), "owner", true],
    ["a member's balance from a Console without teams", memberCredits(), null, true],
    ["a Viewer's, which reads as a member's", memberCredits(), "viewer", false],
    ["a member's balance whose role isn't in", memberCredits(), undefined, undefined],
    ["a member's role without the balance", undefined, "member", true],
    ["an owner's role without the balance", undefined, "owner", undefined],
    ["no balance to give, for an owner", null, "owner", false],
    ["neither", undefined, undefined, undefined],
  ] as const)("tells a team member, who sees no amounts, by %s", (_what, balance, role, member) => {
    expect(isLibraosTeamMember(balance, role)).toBe(member);
  });

  // Engine's, the gateway's and LibraOS's own sentences.
  it.each([
    ["Today's spending limit of $2.00 is reached.", "Today's spending limit is reached."],
    [
      "this workspace reached its spending limit of $2.00 per day ($2.01 spent this day, as the gateway metered it); it was saved. Its owner or an admin can raise the limit",
      "this workspace reached its spending limit per day; it was saved. Its owner or an admin can raise the limit",
    ],
    [
      "budget: its 60m,$5 budget is spent: its workers spent $5.02 of it",
      "budget: its 60m budget is spent: its workers spent … of it",
    ],
    ["spend $5.02 reached its cap $5; stopped", "spend … reached its cap; stopped"],
    [
      "Your available credit (US$1,234.50) cannot cover the next hour. Add credit.",
      "Your available credit cannot cover the next hour. Add credit.",
    ],
    ["2,50 € and 3 USD are left", "… and … are left"],
    ["check exited 1 after 60m (see log)", "check exited 1 after 60m (see log)"],
  ])("a reason without its amounts: %s", (reason, shown) => {
    expect(withoutAmounts(reason)).toBe(shown);
  });

  it("says nothing for a sign-in that named no email", () => {
    expect(libraosSignedInAs(account(" ", "Lab"), credits())).toBeNull();
  });
});

describe("libraosPlan", () => {
  it("says No plan only once the plans read confirms it", () => {
    expect(libraosPlan(credits(), reading)).toEqual({ kind: "reading" });
    expect(libraosPlan(credits(), failed)).toEqual({
      kind: "failed",
      error: "The environment request failed.",
    });
    expect(libraosPlan(credits(), read(plans()))).toEqual({ kind: "none" });
    // An older Console sells no plans.
    expect(libraosPlan(null, read(null))).toEqual({ kind: "none" });
  });

  it("uses the API name and keeps an unnamed current plan active", () => {
    expect(libraosPlan(credits({ plan: { name: "Team", overage: true } }), reading)).toEqual({
      kind: "named",
      name: "Team",
    });
    expect(libraosPlan(credits(), read(plans({ current: "pro" })))).toEqual({
      kind: "named",
      name: "Pro",
    });
    expect(libraosPlan(credits(), read(plans({ current: "personal" })))).toEqual({
      kind: "active",
    });
  });

  it("uses the current plan's catalogue name while the balance still has an older name", () => {
    const currentPlans = plans({
      current: "personal",
      plans: [
        {
          id: "personal",
          name: "Plus",
          priceUsd: 9,
          interval: "month",
          summary: "Model use and Cloud Worker time included.",
          state: "current",
        },
      ],
    });
    expect(
      libraosPlan(credits({ plan: { name: "Personal", overage: true } }), read(currentPlans)),
    ).toEqual({ kind: "named", name: "Plus" });
  });
});

describe("libraosPlansList", () => {
  it("shows reading, failed, empty and the plans", () => {
    expect(libraosPlansList(reading).kind).toBe("reading");
    expect(libraosPlansList(failed).kind).toBe("failed");
    expect(libraosPlansList(read(null)).kind).toBe("empty");
    expect(libraosPlansList(read(plans({ plans: [] }))).kind).toBe("empty");
    expect(libraosPlansList(read(plans())).kind).toBe("listed");
  });
});

describe("libraosReadyAgents", () => {
  const agent = (instanceId: string, driver: string, overrides: Partial<ServerProvider> = {}) =>
    ({
      instanceId: ProviderInstanceId.make(instanceId),
      driver: ProviderDriverKind.make(driver),
      displayName: instanceId,
      enabled: true,
      installed: true,
      version: "1.0.0",
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-11-28T00:00:00.000Z",
      models: [],
      slashCommands: [],
      skills: [],
      ...overrides,
    }) satisfies ServerProvider;
  const nameOf = (provider: ServerProvider) => provider.displayName ?? provider.instanceId;

  it("names the Gateway's ready agents and sees whether another agent is ready", () => {
    const pi = agent(LIBRAOS_GATEWAY_INSTANCE_IDS.pi, "pi", { displayName: "Pi · LibraOS" });
    const gatewayCodex = agent(LIBRAOS_GATEWAY_INSTANCE_IDS.codex, "codex", {
      displayName: "Codex · LibraOS",
      installed: false,
      status: "error",
    });
    expect(libraosReadyAgents([pi, gatewayCodex], undefined, nameOf)).toEqual({
      gateway: ["Pi · LibraOS"],
      othersReady: false,
    });
    expect(
      libraosReadyAgents([pi, agent("claudeAgent", "claudeAgent")], undefined, nameOf),
    ).toEqual({ gateway: ["Pi · LibraOS"], othersReady: true });
  });

  it("names only the bundled Pi when asked for the chat setup", () => {
    const pi = agent(LIBRAOS_GATEWAY_INSTANCE_IDS.pi, "pi", { displayName: "Pi · LibraOS" });
    const claude = agent(LIBRAOS_GATEWAY_INSTANCE_IDS.claude, "claudeAgent", {
      displayName: "Claude Code · LibraOS",
    });
    expect(libraosReadyAgents([claude, pi], undefined, nameOf).gateway).toEqual([
      "Claude Code · LibraOS",
      "Pi · LibraOS",
    ]);
    expect(libraosReadyAgents([claude, pi], undefined, nameOf, true).gateway).toEqual([
      "Pi · LibraOS",
    ]);
  });
});
