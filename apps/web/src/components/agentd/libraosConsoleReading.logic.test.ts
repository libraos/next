import type { LibraosGatewayCredits } from "@t3tools/contracts";
import { libraosPlanAllowance, type LibraosReading } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { consoleLibraosReading } from "./libraosConsoleReading.logic";

const owner: LibraosGatewayCredits = {
  availableUsd: 12.5,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10],
  creditsUrl: "https://console.libraos.com/credits",
  plan: {
    name: "Pro",
    overage: false,
    usage: {
      usedPercent: 40,
      windows: [
        { name: "5h", usedPercent: 12, reservedPercent: null, resetsAt: "2026-12-14T20:00:00Z" },
        { name: "7d", usedPercent: 30, reservedPercent: null, resetsAt: null },
        { name: "month", usedPercent: 40, reservedPercent: 5, resetsAt: "2027-01-01T00:00:00Z" },
      ],
      resetsAt: "2027-01-01T00:00:00Z",
    },
  },
};
const engine: LibraosReading = {
  checkedAt: 1,
  balanceUsd: 3,
  plan: {
    name: "Pro",
    includedMinutes: 600,
    usedMinutes: 60,
    reservedMinutes: 0,
    leftMinutes: 540,
    monthEndsAt: null,
  },
};

describe("consoleLibraosReading", () => {
  it("shows the plan's three windows from Console alone, with no Engine reading", () => {
    const reading = consoleLibraosReading(owner, 99, null);
    expect(reading).toMatchObject({ checkedAt: 99, balanceUsd: 12.5, workerTimeUnknown: true });
    expect(libraosPlanAllowance(reading!.plan!)).toMatchObject({
      windows: [
        { name: "5h", usedPercent: 12 },
        { name: "7d", usedPercent: 30 },
        { name: "month", usedPercent: 40, resetsAt: "2027-01-01T00:00:00Z" },
      ],
      reservedPercent: 5,
    });
  });

  it("keeps Engine's worker minutes beside Console's shares, and Engine's reading without them", () => {
    expect(consoleLibraosReading(owner, 99, engine)?.plan).toMatchObject({
      includedMinutes: 600,
      usedPercent: 40,
    });
    const older = { ...owner, plan: { name: "Pro", overage: false } };
    expect(consoleLibraosReading(older, 99, engine)).toBe(engine);
    expect(consoleLibraosReading(null, 99, null)).toBeNull();
  });

  it("shows a team member their own limit's use, never the team's", () => {
    const member: LibraosGatewayCredits = {
      member: true,
      admin: { name: null, email: "owner@example.com" },
      plan: {
        name: "Team",
        memberLimit: { limitPercent: 25, usedPercent: 81.5, resetsAt: "2027-01-01T00:00:00Z" },
        usage: owner.plan!.usage!,
      },
    };
    const reading = consoleLibraosReading(member, 99, engine);
    expect(reading).toMatchObject({ balanceUsd: null, memberLimitPercent: 25 });
    expect(libraosPlanAllowance(reading!.plan!)?.windows).toEqual([
      { name: "month", usedPercent: 81.5, resetsAt: "2027-01-01T00:00:00Z" },
    ]);
    const unlimited = { ...member, plan: { name: "Team", memberLimit: null } };
    expect(consoleLibraosReading(unlimited, 99, engine)).toBeNull();
  });
});
