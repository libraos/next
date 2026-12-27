import { describe, expect, it } from "vite-plus/test";

import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";

import {
  composerModelSource,
  gatewayNameOfInstance,
  providerBillingRoute,
  providerSourceLabel,
  providerSubscriptionName,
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
  const signedIn = { plan: false, keyFromSignIn: true } as const;
  const route = (
    auth: Parameters<typeof providerBillingRoute>[0]["auth"],
    instanceId: string,
    libraos: Parameters<typeof providerBillingRoute>[1] = signedIn,
  ) => providerBillingRoute({ instanceId: ProviderInstanceId.make(instanceId), auth }, libraos);
  const gatewayAgents = ["libraosClaude", "libraosCodex", "libraosOpencode", "libraosPi"];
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

  it("meters the LibraOS Gateway's agents and an API key", () => {
    for (const instanceId of gatewayAgents) {
      expect(route({ status: "authenticated" }, instanceId)).toBe("metered");
    }
    expect(
      route({ status: "authenticated", type: "apiKey", label: "OpenAI API Key" }, "codex"),
    ).toBe("metered");
  });

  it("bills the Gateway's agents to the signed-in account's LibraOS plan", () => {
    for (const instanceId of gatewayAgents) {
      expect(route({ status: "authenticated" }, instanceId, { ...signedIn, plan: true })).toBe(
        "plan",
      );
    }
  });

  it("bills a workspace on the company gateway to the plan where Console counts its use", () => {
    const company = { ...signedIn, plan: null, companyPlan: true };
    const auth = { ...gatewayEndpoint, endpoint: "https://gateway.example.com" };
    expect(route(auth, "gw-workspace-claude", company)).toBe("plan");
    expect(route({ status: "authenticated" }, "gw-workspace-pi", company)).toBe("plan");
    expect(route(auth, "gw-workspace-claude", { ...company, companyPlan: false })).toBeNull();
    // Another gateway in the same workspace, and LibraOS's own agents, which LibraOS refuses.
    expect(route(auth, "gw-mine-claude", company)).toBeNull();
    expect(route({ status: "authenticated" }, "libraosClaude", company)).toBeNull();
  });

  it("claims no plan for a Gateway key the sign-in did not make, whatever the plan", () => {
    for (const plan of [true, false, null]) {
      // A key pasted into the Gateway's agents, sent from a built-in agent or a custom gateway.
      expect(
        route({ status: "authenticated" }, "libraosCodex", { plan, keyFromSignIn: false }),
      ).toBe("gatewayKey");
      expect(route(gatewayEndpoint, "claudeAgent", { ...signedIn, plan })).toBe("gatewayKey");
      expect(
        route({ ...gatewayEndpoint, endpoint: "https://api.libraos.com/v1" }, "pi", {
          ...signedIn,
          plan,
        }),
      ).toBe("gatewayKey");
      expect(route(gatewayEndpoint, "gw-work-claude", { ...signedIn, plan })).toBe("gatewayKey");
    }
  });

  it("leaves a plan out of every route but the Gateway agents'", () => {
    const plan = { ...signedIn, plan: true };
    expect(
      route(
        { status: "authenticated", type: "max", label: "Claude Max Subscription" },
        "claudeAgent",
        plan,
      ),
    ).toBe("subscription");
    expect(
      route({ status: "authenticated", type: "apiKey", label: "OpenAI API Key" }, "codex", plan),
    ).toBe("metered");
    expect(
      route(
        { status: "authenticated", type: "customEndpoint", endpoint: "https://relay.example.com" },
        "claudeAgent",
        plan,
      ),
    ).toBeNull();
  });

  it("names no route for the Gateway's agents until the sign-in is read", () => {
    expect(
      route({ status: "authenticated" }, "libraosCodex", { ...signedIn, plan: null }),
    ).toBeNull();
    expect(
      route({ status: "authenticated" }, "libraosCodex", { plan: true, keyFromSignIn: null }),
    ).toBeNull();
    expect(
      route({ status: "authenticated", type: "apiKey", label: "OpenAI API Key" }, "codex", {
        plan: null,
        keyFromSignIn: null,
      }),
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

describe("providerSubscriptionName", () => {
  const name = (auth: ServerProvider["auth"], instanceId: string) =>
    providerSubscriptionName({ instanceId: ProviderInstanceId.make(instanceId), auth });

  it("names a Claude plan without the word subscription, and a ChatGPT sign-in by its label", () => {
    expect(
      name(
        { status: "authenticated", type: "max", label: "Claude Max Subscription" },
        "claudeAgent",
      ),
    ).toBe("Claude Max");
    expect(
      name({ status: "authenticated", label: "Claude Team subscription" }, "claude_work"),
    ).toBe("Claude Team");
    expect(name({ status: "authenticated", type: "chatgpt", label: "ChatGPT" }, "codex")).toBe(
      "ChatGPT",
    );
    expect(
      name(
        { status: "authenticated", type: "chatgpt", label: "ChatGPT Plus Subscription" },
        "codex",
      ),
    ).toBe("ChatGPT Plus");
  });

  it("names nothing for a subscription whose sign-in has no name", () => {
    expect(name({ status: "authenticated", type: "chatgpt" }, "codex")).toBeNull();
    expect(name({ status: "authenticated", label: "Subscription" }, "claudeAgent")).toBeNull();
  });

  it("names nothing for a source that bills no subscription", () => {
    expect(
      name({ status: "authenticated", type: "apiKey", label: "Claude API Key" }, "claudeAgent"),
    ).toBeNull();
    expect(
      name({ status: "unauthenticated", label: "Claude Pro Subscription" }, "claudeAgent"),
    ).toBeNull();
    expect(
      name(
        {
          status: "authenticated",
          label: "Claude Pro Subscription",
          endpoint: "https://relay.example.com",
        },
        "claudeAgent",
      ),
    ).toBeNull();
    expect(
      name({ status: "authenticated", label: "Claude Pro Subscription" }, "libraosClaude"),
    ).toBeNull();
  });
});

describe("composerModelSource", () => {
  const snapshot = (
    instanceId: string,
    driver: string,
    auth: ServerProvider["auth"] = { status: "authenticated" },
    displayName?: string,
  ) => ({
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    auth,
    displayName,
  });
  const claude = snapshot("claudeAgent", "claudeAgent", {
    status: "authenticated",
    label: "Claude Max subscription",
  });
  const libraosClaude = snapshot("libraosClaude", "claudeAgent");
  const gatewayCodex = snapshot("gw-abc-codex", "codex", undefined, "Codex · Work GW");
  const codexKey = snapshot("codex", "codex", { status: "authenticated", type: "apiKey" });
  const all = [claude, libraosClaude, gatewayCodex, codexKey];

  it("names the source, never the agent", () => {
    expect(composerModelSource(libraosClaude, all)).toEqual({ kind: "libraos" });
    expect(composerModelSource(gatewayCodex, all)).toEqual({ kind: "gateway", name: "Work GW" });
    expect(composerModelSource(claude, all)).toEqual({ kind: "plan", name: "Claude Max" });
    expect(composerModelSource(codexKey, all)).toEqual({ kind: "apiKey" });
    expect(composerModelSource(snapshot("codex", "codex", { status: "unknown" }), all)).toEqual({
      kind: "ownSignIn",
    });
  });

  it("names nothing for an agent with one source", () => {
    expect(composerModelSource(claude, [claude, gatewayCodex])).toBeNull();
  });
});
