import { describe, expect, it } from "vite-plus/test";

import { deriveProviderModelsForDisplay } from "./gatewayModels.logic";

describe("deriveProviderModelsForDisplay", () => {
  it("shows exactly the live list for an agent whose models come from the Gateway", () => {
    expect(
      deriveProviderModelsForDisplay({
        liveModels: [
          { slug: "gpt-7-nova", name: "GPT-7 Nova", isCustom: true, capabilities: null },
        ],
        customModels: [{ slug: "old-custom", name: "old-custom", capabilities: null }],
        gatewayListed: true,
      }).map((model) => model.slug),
    ).toEqual(["gpt-7-nova"]);
  });

  it("leaves out a saved model the Gateway sub-provider's key denies in a mixed account", () => {
    expect(
      deriveProviderModelsForDisplay({
        liveModels: [
          { slug: "openai/gpt-5.4", name: "GPT-5.4", isCustom: false, capabilities: null },
          { slug: "libraos/openai/gpt-6-luna", name: "Luna", isCustom: true, capabilities: null },
        ],
        customModels: [
          { slug: "libraos/openai/gpt-6-astra", name: "Astra", capabilities: null },
          { slug: "libraos/openai/gpt-6-luna", name: "Luna", capabilities: null },
          { slug: "uni/x", name: "x", capabilities: null },
        ],
        liveAuth: { status: "authenticated", endpointProviders: ["libraos"] },
      }).map((model) => model.slug),
    ).toEqual(["openai/gpt-5.4", "libraos/openai/gpt-6-luna", "uni/x"]);
  });
});
