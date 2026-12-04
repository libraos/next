import { describe, expect, it } from "vite-plus/test";

import { subProviderDisplayName } from "./providerSubProviders.ts";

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
