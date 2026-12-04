import type { ServerProviderSubProvider } from "@t3tools/contracts";

export interface SubProviderGroup<Model> {
  readonly subProvider: ServerProviderSubProvider;
  readonly models: ReadonlyArray<Model>;
}

/**
 * Splits a provider's models into the ones outside any sub-provider, such as
 * "Default", and one group per sub-provider in the provider's order. A
 * signed-out sub-provider keeps its group, with no models.
 */
export function groupModelsBySubProvider<Model>(
  models: ReadonlyArray<Model>,
  subProviders: ReadonlyArray<ServerProviderSubProvider>,
  subProviderOf: (model: Model) => string | undefined,
): {
  readonly ungrouped: ReadonlyArray<Model>;
  readonly groups: ReadonlyArray<SubProviderGroup<Model>>;
} {
  const names = new Set(subProviders.map((subProvider) => subProvider.name));
  return {
    ungrouped: models.filter((model) => !names.has(subProviderOf(model) ?? "")),
    groups: subProviders.map((subProvider) => ({
      subProvider,
      models: models.filter((model) => subProviderOf(model) === subProvider.name),
    })),
  };
}

const MAKER_NAMES = new Map([
  ["anthropic", "Anthropic"],
  ["openai", "OpenAI"],
  ["gemini", "Google"],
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
  ["xai", "xAI"],
]);

/**
 * The maker name to show for a sub-provider, which is often a model id's raw
 * family prefix such as `openai` or `Qwen`. Display only: grouping, selection
 * and the gateway keep the raw name.
 */
export function subProviderDisplayName(name: string): string {
  const known = MAKER_NAMES.get(name.toLowerCase());
  if (known !== undefined) return known;
  return name === name.toLowerCase() ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}
