import { libraosCreditsRefusal } from "@t3tools/contracts/libraosGateway";
import { describe, expect, it } from "@effect/vitest";

import { claudeBillingFailureMessage } from "./claudeBillingFailure.ts";

const GATEWAY = "https://api.libraos.com";

describe("claudeBillingFailureMessage", () => {
  it("says an upstream credit error on the Gateway is not the user's balance or Claude plan", () => {
    const message = claudeBillingFailureMessage({
      baseUrl: GATEWAY,
      apiKeySet: true,
      cliText: "Credit balance is too low",
    });
    expect(message).toContain("LibraOS Gateway");
    expect(message).toContain("not your LibraOS balance");
    expect(message).toContain("Claude plan");
    expect(message).not.toContain("repeated API errors");
    // Not the user's balance, so not the Buy credits card either.
    expect(libraosCreditsRefusal("libraosClaude", message)).toBeNull();
  });

  it("keeps the Gateway's own out-of-credits refusal so the Buy credits card still shows", () => {
    const message = claudeBillingFailureMessage({
      baseUrl: `${GATEWAY}/`,
      apiKeySet: true,
      cliText: "API Error: 402 Your LibraOS credits have run out. Buy more in Console.",
    });
    expect(message).toContain("LibraOS credits have run out");
    expect(message).toContain("https://console.libraos.com/credits");
    expect(message).toContain("your own Claude login");
    expect(libraosCreditsRefusal("libraosClaude", message)).toBe("out-of-credits");
  });

  it("sends a team member to the owner, who alone buys the team's credits", () => {
    const message = claudeBillingFailureMessage({
      baseUrl: GATEWAY,
      apiKeySet: true,
      cliText:
        'API Error: 402 {"type":"error","error":{"type":"insufficient_credits","message":"Your team\'s LibraOS credits have run out. Ask the team\'s owner to add credits."}}',
    });
    expect(message).toContain("Ask the team's owner");
    expect(message).not.toContain("Buy credits");
    expect(libraosCreditsRefusal("libraosClaude", message)).toBe("out-of-credits");
  });

  it("keeps a member's own limit on the team's plan as the Gateway words it", () => {
    const cliText =
      "API Error: 402 Your limit on your team's plan (100% of its monthly allowance) is reached until 1 Jan 2027 00:00 UTC.";
    const message = claudeBillingFailureMessage({ baseUrl: GATEWAY, apiKeySet: true, cliText });
    expect(message).toContain(cliText);
    expect(message).not.toContain("model provider");
    expect(libraosCreditsRefusal("libraosClaude", message)).toBe("member-limit");
  });

  it("names another endpoint's host as the account to top up", () => {
    const message = claudeBillingFailureMessage({
      baseUrl: "https://relay.example.com/v1",
      apiKeySet: true,
      cliText: "Credit balance is too low",
    });
    expect(message).toContain("relay.example.com");
    expect(message).toContain("not your Claude plan");
  });

  it("names the Anthropic API key, not the subscription, when one is set", () => {
    const message = claudeBillingFailureMessage({
      baseUrl: undefined,
      apiKeySet: true,
      cliText: "Credit balance is too low",
    });
    expect(message).toContain("ANTHROPIC_API_KEY");
    expect(message).toContain("Claude login");
  });

  it("points a Claude login to its plan's billing", () => {
    const message = claudeBillingFailureMessage({
      baseUrl: "https://api.anthropic.com",
      apiKeySet: false,
      cliText: "Credit balance is too low",
    });
    expect(message).toContain("Claude account");
    expect(message).toContain("Credit balance is too low");
  });
});
