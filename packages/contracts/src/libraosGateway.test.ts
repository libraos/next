import { describe, expect, it } from "@effect/vitest";

import * as Schema from "effect/Schema";

import {
  LibraosGatewayCredits,
  LibraosGatewayPlans,
  libraosAgentNotAllowedMessage,
  libraosCompanyGateway,
  libraosCreditsRefusal,
  isLibraosModelsOffRefusal,
  libraosModelUseOnGatewayMessage,
  libraosPlanLimitUntil,
  libraosSignInEnded,
  parseLibraosConsoleOrigin,
} from "./libraosGateway.ts";

const MESSAGE =
  "Your LibraOS credits have run out. Top up on the Credits page of the Console to continue.";
const BODY = JSON.stringify({ error: { type: "insufficient_credits", message: MESSAGE } });

describe("libraosCreditsRefusal", () => {
  it("finds the Gateway's 402 in the words each Gateway agent fails the turn with", () => {
    const failures = {
      libraosClaude: `API Error: 402 ${MESSAGE}`,
      libraosCodex: `unexpected status 402 Payment Required: ${BODY}, url: https://api.libraos.com/v1/responses`,
      libraosOpencode: MESSAGE,
      libraosPi: `402: {"type":"insufficient_credits","message":"${MESSAGE}"}`,
    };
    for (const [instanceId, error] of Object.entries(failures)) {
      expect(libraosCreditsRefusal(instanceId, error)).toBe("out-of-credits");
    }
  });

  it("tells a used-up Token Plan apart", () => {
    expect(
      libraosCreditsRefusal(
        "libraosPi",
        '429: {"type":"plan_limit_reached","message":"Your Token Plan is used up."}',
      ),
    ).toBe("plan-limit");
  });

  it("tells the plan's limit apart by the Gateway's words, which Claude Code and opencode keep alone", () => {
    const owners =
      'Your plan\'s usage limit is reached until 9 Dec 2026 08:05 UTC. To keep going on your credits after a plan limit, turn on "Use credits after the plan limit" on the Plans page of the Console.';
    const failures = {
      libraosClaude: `API Error: 429 ${owners}`,
      libraosOpencode: owners,
    };
    for (const [instanceId, error] of Object.entries(failures)) {
      expect(libraosCreditsRefusal(instanceId, error)).toBe("plan-limit");
    }
    const teams =
      "Your team's plan's usage limit is reached until 9 Dec 2026 08:05 UTC. Ask the team's owner if you need to keep going sooner.";
    expect(libraosCreditsRefusal("libraosOpencode", teams)).toBe("plan-limit");
    const offPlanModel =
      'Your plan does not include the model "anthropic/claude-x". To use it on your credits, turn on "Use credits after the plan limit" on the Plans page of the Console, or choose a model your plan includes.';
    expect(libraosCreditsRefusal("libraosClaude", `API Error: 429 ${offPlanModel}`)).toBe(
      "plan-limit",
    );
    expect(libraosCreditsRefusal("claudeAgent", `API Error: 429 ${owners}`)).toBeNull();
  });

  it("tells a team member's own limit apart from the plan's and from the owner's own limit", () => {
    const said =
      "Your limit on your team's plan (25% of its monthly allowance) is reached until 1 Jan 2027 00:00 UTC. Ask the team's owner to raise it: they can on the Team page of the Console.";
    const failures = {
      libraosCodex: `unexpected status 429 Too Many Requests: ${JSON.stringify({ error: { type: "member_limit", message: said } })}`,
      libraosOpencode: said,
      libraosPi: `429: ${JSON.stringify({ type: "member_limit", message: said })}`,
    };
    for (const [instanceId, error] of Object.entries(failures)) {
      expect(libraosCreditsRefusal(instanceId, error)).toBe("member-limit");
    }
    const ownersOwn =
      "Your own limit on your team's plan (50% of its monthly allowance) is reached until 1 Jan 2027 00:00 UTC. You can raise it on the Team page of the Console.";
    expect(
      libraosCreditsRefusal(
        "libraosPi",
        `429: ${JSON.stringify({ type: "plan_limit_reached", message: ownersOwn })}`,
      ),
    ).toBe("plan-limit");
    expect(libraosCreditsRefusal("libraosOpencode", ownersOwn)).toBeNull();
  });

  it("leaves every other error, and the same text from other agents, alone", () => {
    expect(libraosCreditsRefusal("libraosClaude", "Connection reset by peer")).toBeNull();
    expect(libraosCreditsRefusal("libraosCodex", "402 Payment Required")).toBeNull();
    expect(libraosCreditsRefusal("codex", BODY)).toBeNull();
    expect(libraosCreditsRefusal("gw-abc-claude", BODY)).toBeNull();
    expect(libraosCreditsRefusal(undefined, BODY)).toBeNull();
    expect(libraosCreditsRefusal("libraosPi", null)).toBeNull();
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

describe("libraosAgentNotAllowedMessage", () => {
  const said =
    "On the Enterprise plan, Claude models run in Claude Code, GPT models in Codex, and Gemini models in Antigravity.";
  const shown = `${said} Start a new thread in the matching agent.`;
  const body = { error: { type: "agent_not_allowed", message: said } };

  it("shows Console's message as it came, then what to do, in each agent's words for the 403", () => {
    const failures = {
      // Claude Code: the API error with Anthropic's envelope, or the message alone.
      libraosClaude: `API Error: 403 ${JSON.stringify({ type: "error", ...body, request_id: "req_1" })}`,
      // Codex: its status line, the body and the URL.
      libraosCodex: `unexpected status 403 Forbidden: ${JSON.stringify(body)}, url: https://api.libraos.com/v1/responses`,
      libraosPi: `403: ${JSON.stringify({ type: "agent_not_allowed", message: said })}`,
      libraosOpencode: said,
    };
    for (const [instanceId, error] of Object.entries(failures)) {
      expect(libraosAgentNotAllowedMessage(instanceId, error), instanceId).toBe(shown);
    }
    expect(libraosAgentNotAllowedMessage("libraosClaude", `API Error: 403 ${said}`)).toBe(shown);
    // Console's words are never replaced by the app's, whatever they say.
    const other = { error: { type: "agent_not_allowed", message: "Use Codex for GPT models." } };
    expect(
      libraosAgentNotAllowedMessage("libraosClaude", `API Error: 403 ${JSON.stringify(other)}`),
    ).toBe("Use Codex for GPT models. Start a new thread in the matching agent.");
  });

  it("says it once, is no credit refusal, and leaves other errors and agents alone", () => {
    expect(libraosAgentNotAllowedMessage("libraosCodex", shown)).toBe(shown);
    expect(libraosCreditsRefusal("libraosClaude", `API Error: 403 ${JSON.stringify(body)}`)).toBe(
      null,
    );
    expect(libraosAgentNotAllowedMessage("libraosClaude", "API Error: 403 Forbidden")).toBeNull();
    expect(libraosAgentNotAllowedMessage("claudeAgent", said)).toBeNull();
    expect(libraosAgentNotAllowedMessage("libraosPi", null)).toBeNull();
  });
});

describe("libraosModelUseOnGatewayMessage", () => {
  const owner =
    "Your Enterprise plan's model use is on your company gateway: https://gateway.example.com.";
  const member = owner.replace("Your Enterprise", "Your team's Enterprise");

  it("shows Cloud's message as it came, from any agent, a member's too", () => {
    const body = (message: string) =>
      JSON.stringify({ error: { type: "model_use_on_gateway", message } });
    expect(libraosModelUseOnGatewayMessage(`API Error: 403 ${body(owner)}`)).toBe(owner);
    expect(
      libraosModelUseOnGatewayMessage(`unexpected status 403 Forbidden: ${body(member)}`),
    ).toBe(member);
    expect(libraosModelUseOnGatewayMessage(member)).toBe(member);
    expect(libraosModelUseOnGatewayMessage("403 model_use_on_gateway")).toBe(
      "Model use for your team is on your company gateway.",
    );
  });

  it("knows the owner's switch from the sentence more it comes with", () => {
    const off = `${member} Your team's owner turned off LibraOS models on this computer. Continue this chat in Cloud.`;
    const toOwner = `${owner} You turned off LibraOS models on members' computers. Continue this chat in Cloud.`;
    for (const message of [off, toOwner]) {
      expect(libraosModelUseOnGatewayMessage(message)).toBe(message);
      expect(isLibraosModelsOffRefusal(message)).toBe(true);
    }
    for (const other of [owner, member, "403 model_use_on_gateway", null])
      expect(isLibraosModelsOffRefusal(other)).toBe(false);
  });

  it("is no credits or plan refusal, and leaves other errors alone", () => {
    expect(libraosCreditsRefusal("libraosClaude", `API Error: 403 ${owner}`)).toBeNull();
    expect(libraosModelUseOnGatewayMessage("API Error: 403 Forbidden")).toBeNull();
    expect(libraosModelUseOnGatewayMessage(MESSAGE)).toBeNull();
    expect(libraosModelUseOnGatewayMessage(null)).toBeNull();
  });
});

describe("the company gateway on the balance and the plans", () => {
  const gateway = { url: "https://gateway.example.com", message: "Model use for your team…" };
  const owner = {
    availableUsd: 0,
    heldUsd: 0,
    enforced: true,
    amountsUsd: [],
    creditsUrl: "https://console.example.com/credits",
    plan: null,
  };
  const member = { member: true, admin: { name: null, email: null }, plan: null };
  const plans = { plans: [], current: "team", manageUrl: "https://console.example.com/plans" };

  it("decodes with and without it, from a server of either age", () => {
    const credits = Schema.decodeUnknownSync(LibraosGatewayCredits);
    expect(libraosCompanyGateway(credits({ ...owner, gateway }))).toEqual(gateway);
    expect(libraosCompanyGateway(credits({ ...member, gateway }))).toEqual(gateway);
    expect(libraosCompanyGateway(credits(owner))).toBeNull();
    expect(libraosCompanyGateway(credits(member))).toBeNull();
    const plan = Schema.decodeUnknownSync(LibraosGatewayPlans);
    expect(
      libraosCompanyGateway(null, plan({ ...plans, gateway: { url: null, message: "m" } })),
    ).toEqual({ url: null, message: "m" });
    expect(libraosCompanyGateway(null, plan(plans))).toBeNull();
  });

  it("does not stand in for the plan once Console counts its use there", () => {
    const counted = { ...gateway, usageCounted: true };
    const credits = Schema.decodeUnknownSync(LibraosGatewayCredits);
    const plan = Schema.decodeUnknownSync(LibraosGatewayPlans);
    const read = credits({ ...owner, gateway: counted });
    expect(read.gateway).toEqual(counted);
    expect(libraosCompanyGateway(read)).toBeNull();
    expect(libraosCompanyGateway(credits({ ...member, gateway: counted }))).toBeNull();
    expect(libraosCompanyGateway(null, plan({ ...plans, gateway: counted }))).toBeNull();
  });
});

describe("parseLibraosConsoleOrigin", () => {
  it("takes an https origin, or http on this machine, as its origin", () => {
    expect(parseLibraosConsoleOrigin(" https://console.staging.example/ ")).toEqual({
      ok: true,
      origin: "https://console.staging.example",
    });
    for (const [value, origin] of [
      ["http://localhost:8080", "http://localhost:8080"],
      ["http://127.0.0.1:8080/", "http://127.0.0.1:8080"],
      ["http://[::1]:8080", "http://[::1]:8080"],
    ]) {
      expect(parseLibraosConsoleOrigin(value!)).toEqual({ ok: true, origin });
    }
  });

  it("refuses plain http off this machine, so no token crosses a network in the clear", () => {
    for (const value of [
      "http://192.168.1.20:8080",
      "http://console.example",
      "http://localhost.example",
    ]) {
      const parsed = parseLibraosConsoleOrigin(value);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain("must use https://");
    }
  });

  it("refuses a malformed value, another scheme, or more than an origin", () => {
    const refused = {
      "localhost:8080": "must start with https:// or http://",
      "not a url": "is not a URL",
      "ws://localhost:8080": "must start with https:// or http://",
      "https://console.example/app": "without a path",
      "https://console.example/?x=1": "an origin only",
      "https://user:pw@console.example": "an origin only",
    };
    for (const [value, message] of Object.entries(refused)) {
      const parsed = parseLibraosConsoleOrigin(value);
      expect(parsed.ok, value).toBe(false);
      if (!parsed.ok) expect(parsed.message).toContain(message);
    }
  });
});

describe("libraosSignInEnded", () => {
  const said = "This API key is not valid. It may have been revoked or rotated.";
  const body = JSON.stringify({ error: { type: "invalid_api_key", message: said } });

  it("finds the refused key in the words each LibraOS agent fails the turn with", () => {
    for (const [instanceId, error] of [
      ["libraosClaude", `API Error: 401 ${said}`],
      ["libraosClaude", "Invalid API key · Fix external API key"],
      [
        "libraosCodex",
        `unexpected status 401 Unauthorized: ${body}, url: http://127.0.0.1:4100/v1`,
      ],
      ["libraosCodex", "unexpected status 401 Unauthorized: Sign in to LibraOS in LibraOS Next."],
      ["libraosOpencode", said],
      ["libraosPi", `401: ${body}`],
    ] as const) {
      expect(libraosSignInEnded(instanceId, error), error).toBe(true);
    }
  });

  it("leaves a person's own provider and gateway, and every other refusal, alone", () => {
    const refused = `unexpected status 401 Unauthorized: ${body}`;
    for (const [instanceId, error] of [
      ["codex", refused],
      ["gw-company-codex", refused],
      ["gw-workspace-claude", `API Error: 401 ${said}`],
      [null, refused],
      ["libraosCodex", null],
      ["libraosCodex", "unexpected status 403 Forbidden: missing_scope"],
      ["libraosCodex", `unexpected status 402 Payment Required: ${BODY}`],
      // The agent's own token for the relay ended with its session: no sign-in brings it back.
      [
        "libraosCodex",
        "unexpected status 401 Unauthorized: This agent's LibraOS Next token is missing or has ended.",
      ],
    ] as const) {
      expect(libraosSignInEnded(instanceId, error), String(error)).toBe(false);
    }
  });
});
