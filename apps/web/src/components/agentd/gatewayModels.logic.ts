import { providerModelsForDisplay } from "@t3tools/client-runtime/provider-models";
import { isEndpointDecidedModel } from "@t3tools/contracts/libraosGateway";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import type { CustomModelDefinition } from "@t3tools/shared/model";

/**
 * A provider's models in Settings. An agent whose models come from the Gateway shows exactly the
 * server's list; a saved custom model on a sub-provider whose key decides its list shows only if
 * the server lists it.
 */
export function deriveProviderModelsForDisplay(input: {
  readonly liveModels: ReadonlyArray<ServerProviderModel> | undefined;
  readonly customModels: ReadonlyArray<CustomModelDefinition>;
  readonly gatewayListed?: boolean;
  readonly liveAuth?: ServerProvider["auth"] | undefined;
}): ReadonlyArray<ServerProviderModel> {
  const { liveModels, liveAuth } = input;
  if (input.gatewayListed && liveModels) return liveModels;
  const liveCustomSlugs = new Set(
    (liveModels ?? []).flatMap((model) => (model.isCustom ? [model.slug] : [])),
  );
  const customModels =
    liveAuth === undefined
      ? input.customModels
      : input.customModels.filter(
          (entry) =>
            !isEndpointDecidedModel(liveAuth, entry.slug) || liveCustomSlugs.has(entry.slug),
        );
  return providerModelsForDisplay(liveModels, customModels);
}
