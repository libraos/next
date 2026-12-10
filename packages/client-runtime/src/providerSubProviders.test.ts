import { describe, expect, it } from "vite-plus/test";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";

import {
  gatewayNameOfInstance,
  providerBillingRoute,
  providerSourceLabel,
  subProviderDisplayName,
  subProviderSectionTitle,
} from "./providerSubProviders.ts";

describe("subProviderDisplayName", () => {
  it("gives a gateway's mixed-case family prefixes consistent maker names", () => {
    expect(["anthropic", "gemini", "openai", "Qwen"].map(subProviderDisplayName)).toEqual([
      "Anthropic",
      "Google",
      "OpenAI",
      "Qwen",
    ]);
  });

  it.each([
    ["ANTHROPIC", "Anthropic"],
    ["OpenAI", "OpenAI"],
    ["google", "Google"],
    ["qwen", "Qwen"],
    ["deepseek", "DeepSeek"],
    ["moonshotai", "Moonshot AI"],
    ["moonshot", "Moonshot AI"],
    ["z-ai", "Zhipu AI"],
    ["zai", "Zhipu AI"],
    ["zhipu", "Zhipu AI"],
    ["minimax", "MiniMax"],
    ["meta-llama", "Meta"],
    ["meta", "Meta"],
    ["mistralai", "Mistral AI"],
    ["mistral", "Mistral AI"],
    ["x-ai", "xAI"],
    ["XAI", "xAI"],
  ])("names the known prefix %s %s", (prefix, expected) => {
    expect(subProviderDisplayName(prefix)).toBe(expected);
  });

  it("capitalises an unknown all-lowercase prefix", () => {
    expect(subProviderDisplayName("nousresearch")).toBe("Nousresearch");
    expect(subProviderDisplayName("constructor")).toBe("Constructor");
  });

  it("keeps an unknown prefix that is not all lowercase as it is", () => {
    expect(subProviderDisplayName("NousResearch")).toBe("NousResearch");
    expect(subProviderDisplayName("Codex subscription")).toBe("Codex subscription");
  });
});

describe("subProviderSectionTitle", () => {
  it("names the gateway beside a gateway family's maker", () => {
    expect(subProviderSectionTitle("anthropic", gatewayNameOfInstance("libraosClaude", ""))).toBe(
      "Anthropic · LibraOS Gateway",
    );
    expect(
      subProviderSectionTitle("gemini", gatewayNameOfInstance("gw-abc-codex", "Codex · Work GW")),
    ).toBe("Google · Work GW");
  });

  it("keeps the maker alone outside a gateway", () => {
    expect(gatewayNameOfInstance("claudeAgent", "Claude Code")).toBeNull();
    expect(subProviderSectionTitle("Grok subscription", null)).toBe("Grok subscription");
  });
});

describe("providerSourceLabel", () => {
  const claude = (
    auth: Parameters<typeof providerSourceLabel>[0]["auth"],
    instanceId = "claudeAgent",
  ) => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    auth,
  });

  it("names the built-in Claude agent's sign-in", () => {
    expect(
      providerSourceLabel(
        claude({ status: "authenticated", type: "pro", label: "Claude Pro Subscription" }),
        "Claude Code",
      ),
    ).toBe("Claude Code · Claude Pro");
    expect(
      providerSourceLabel(
        claude({ status: "authenticated", type: "apiKey", label: "Claude API Key" }),
        "Claude Code",
      ),
    ).toBe("Claude Code · Claude API Key");
  });

  it("says LibraOS Gateway when the built-in agent's requests go there", () => {
    expect(
      providerSourceLabel(
        claude({
          status: "authenticated",
          type: "customEndpoint",
          label: "Custom API endpoint",
          endpoint: "https://api.libraos.com",
        }),
        "Claude Code",
      ),
    ).toBe("Claude Code · LibraOS Gateway");
  });

  it("leaves another endpoint, an unknown sign-in and gateway agents as named", () => {
    expect(
      providerSourceLabel(
        claude({
          status: "authenticated",
          type: "customEndpoint",
          label: "Custom API endpoint",
          endpoint: "https://relay.example.com",
        }),
        "Claude Code",
      ),
    ).toBe("Claude Code");
    expect(providerSourceLabel(claude({ status: "unknown" }), "Claude Code")).toBe("Claude Code");
    expect(
      providerSourceLabel(
        claude(
          { status: "authenticated", type: "customEndpoint", endpoint: "https://api.libraos.com" },
          "libraosClaude",
        ),
        "Claude Code · LibraOS",
      ),
    ).toBe("Claude Code · LibraOS");
    expect(
      providerSourceLabel(
        claude({ status: "authenticated", label: "Claude Max Subscription" }),
        "Claude Code · Claude Max",
      ),
    ).toBe("Claude Code · Claude Max");
  });
});

describe("providerBillingRoute", () => {
  const route = (
    auth: Parameters<typeof providerBillingRoute>[0]["auth"],
    instanceId: string,
    libraosPlan: boolean | null = false,
  ) => providerBillingRoute({ instanceId: ProviderInstanceId.make(instanceId), auth }, libraosPlan);
  const gatewayEndpoint = {
    status: "authenticated",
    type: "customEndpoint",
    endpoint: "https://api.libraos.com",
  } as const;

  it("bills a Claude or ChatGPT plan login to the subscription, for every agent", () => {
    expect(
      route(
        { status: "authenticated", type: "max", label: "Claude Max Subscription" },
        "claudeAgent",
      ),
    ).toBe("subscription");
    expect(
      route(
        { status: "authenticated", type: "chatgpt", label: "ChatGPT Plus Subscription" },
        "codex",
      ),
    ).toBe("subscription");
    expect(route({ status: "authenticated", type: "chatgpt", label: "ChatGPT" }, "codex")).toBe(
      "subscription",
    );
  });

  it("meters the LibraOS Gateway's agents, a host Gateway key and an API key", () => {
    for (const instanceId of ["libraosClaude", "libraosCodex", "libraosOpencode", "libraosPi"]) {
      expect(route({ status: "authenticated" }, instanceId)).toBe("metered");
    }
    expect(route(gatewayEndpoint, "claudeAgent")).toBe("metered");
    expect(
      route({ status: "authenticated", type: "apiKey", label: "OpenAI API Key" }, "codex"),
    ).toBe("metered");
  });

  it("bills the Gateway to a LibraOS plan's allowance, on its agents and a built-in agent", () => {
    for (const instanceId of ["libraosClaude", "libraosCodex", "libraosOpencode", "libraosPi"]) {
      expect(route({ status: "authenticated" }, instanceId, true)).toBe("plan");
    }
    expect(route(gatewayEndpoint, "claudeAgent", true)).toBe("plan");
    expect(route({ ...gatewayEndpoint, endpoint: "https://api.libraos.com/v1" }, "pi", true)).toBe(
      "plan",
    );
    expect(route(gatewayEndpoint, "claudeAgent", false)).toBe("metered");
  });

  it("leaves a plan out of every route but the Gateway's", () => {
    expect(
      route(
        { status: "authenticated", type: "max", label: "Claude Max Subscription" },
        "claudeAgent",
        true,
      ),
    ).toBe("subscription");
    expect(
      route({ status: "authenticated", type: "apiKey", label: "OpenAI API Key" }, "codex", true),
    ).toBe("metered");
    expect(
      route(
        { status: "authenticated", type: "customEndpoint", endpoint: "https://relay.example.com" },
        "claudeAgent",
        true,
      ),
    ).toBeNull();
  });

  it("names no route for the Gateway until the plan is known", () => {
    expect(route({ status: "authenticated" }, "libraosCodex", null)).toBeNull();
    expect(route(gatewayEndpoint, "claudeAgent", null)).toBeNull();
    expect(
      route({ status: "authenticated", type: "apiKey", label: "OpenAI API Key" }, "codex", null),
    ).toBe("metered");
  });

  it("says nothing it cannot tell from the snapshot", () => {
    expect(
      route(
        { status: "authenticated", type: "customEndpoint", endpoint: "https://relay.example.com" },
        "claudeAgent",
      ),
    ).toBeNull();
    expect(route({ status: "authenticated" }, "gw-work-codex")).toBeNull();
    expect(route({ status: "unknown" }, "opencode")).toBeNull();
    expect(
      route({ status: "unauthenticated", label: "Claude Pro Subscription" }, "claudeAgent"),
    ).toBeNull();
    expect(
      route({ status: "authenticated", type: "bedrock", label: "Amazon Bedrock" }, "claudeAgent"),
    ).toBeNull();
  });
});
