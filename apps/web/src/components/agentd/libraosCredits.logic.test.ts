import { describe, expect, it } from "vite-plus/test";

import {
  formatCreditsUsd,
  isLowLibraosBalance,
  libraosPlanLimitUntil,
} from "./libraosCredits.logic";

describe("credits display", () => {
  it("warns below two dollars only when Console enforces the balance", () => {
    expect(isLowLibraosBalance({ enforced: true, availableUsd: 1.99 })).toBe(true);
    expect(isLowLibraosBalance({ enforced: true, availableUsd: 2 })).toBe(false);
    expect(isLowLibraosBalance({ enforced: false, availableUsd: 0 })).toBe(false);
  });

  it("shows whole amounts without cents and keeps cents otherwise", () => {
    expect(formatCreditsUsd(20, "en-US")).toBe("$20");
    expect(formatCreditsUsd(12.34, "en-US")).toBe("$12.34");
  });
});

describe("plan limit refusal", () => {
  it("reads when the window ends from the Gateway's message, wherever the agent put it", () => {
    const said =
      'plan_limit_reached: Your Plus plan\'s weekly limit is reached until 9 Dec 2026 08:05 UTC. To keep going on your credits after a plan limit, turn on "Use credits after the plan limit" on the Plans page';
    expect(libraosPlanLimitUntil(said)).toBe("2026-12-09T08:05:00.000Z");
    expect(libraosPlanLimitUntil(`429: {"type":"plan_limit_reached","message":"${said}"}`)).toBe(
      "2026-12-09T08:05:00.000Z",
    );
    expect(libraosPlanLimitUntil("limit reached until 31 December 2026 23:59 UTC.")).toBe(
      "2026-12-31T23:59:00.000Z",
    );
  });

  it("is null when the message names no time, or one that is not a date", () => {
    expect(libraosPlanLimitUntil("plan_limit_reached")).toBeNull();
    expect(libraosPlanLimitUntil(null)).toBeNull();
    expect(libraosPlanLimitUntil("until 31 Feb 2026 08:05 UTC")).toBeNull();
    expect(libraosPlanLimitUntil("until 9 Dex 2026 08:05 UTC")).toBeNull();
    expect(libraosPlanLimitUntil("until 9 Dec 2026 24:05 UTC")).toBeNull();
  });
});
