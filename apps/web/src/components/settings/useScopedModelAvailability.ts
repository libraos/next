import { chooseSeparateModel } from "@t3tools/client-runtime/provider-instance-settings";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isProviderCheckoutInvestigationCapable,
  type ServerProvider,
} from "@t3tools/contracts/server";
import {
  type ClientSettings,
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings,
  type ServerSettingsPatch,
  textGeneratorForSelection,
  type UnifiedSettings,
} from "@t3tools/contracts/settings";
import { isTextModelAllowedUnasked } from "@t3tools/shared/workspaceTextModels";
import * as Equal from "effect/Equal";
import { useGT } from "gt-react";
import { useState } from "react";

import { getClientSettings, mergeEnvironmentSettings } from "../../hooks/useSettings";
import {
  getCustomModelOptionsByInstance,
  getTextGenerationModelOptionsByInstance,
  resolveAppModelSelectionState,
} from "../../modelSelection";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import {
  readEnvironmentProviders,
  useEnvironmentProvidersIgnoringCheckedAt,
} from "../../state/environments";
import type { ScopedSettingsTarget } from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";

type ModelSettingKey = Extract<keyof ServerSettings, `${string}ModelSelection`>;

const isModelSettingKey = (key: string): key is ModelSettingKey => key.endsWith("ModelSelection");

function lacksModel(
  { settings, projectId }: ScopedSettingsTarget,
  providers: readonly ServerProvider[] | undefined,
  key: ModelSettingKey,
  { instanceId, model }: Pick<ModelSelection, "instanceId" | "model">,
  source: {
    readonly settings: Pick<ServerSettings, "textGenerators">;
    readonly driver: ProviderDriverKind | undefined;
  },
  clientSettings: ClientSettings,
): boolean {
  const textGeneration = key !== "defaultModelSelection" && key !== "fallbackModelSelection";
  if (textGeneration) {
    const shownGenerator = textGeneratorForSelection(source.settings, instanceId);
    const generator = textGeneratorForSelection(settings, instanceId);
    if (shownGenerator !== undefined || generator !== undefined) {
      // Only the shown environment's model list is loaded; elsewhere it must reach the same API.
      return (
        !generator?.enabled ||
        generator.kind !== shownGenerator?.kind ||
        generator.baseUrl !== shownGenerator.baseUrl
      );
    }
  }
  if (!providers) return false;
  const eligibleProviders =
    key === "reviewGuideModelSelection"
      ? providers.filter(isProviderCheckoutInvestigationCapable)
      : providers;
  const entry = applyProviderInstanceSettings(
    deriveProviderInstanceEntries(eligibleProviders),
    settings,
    projectId,
  ).find((option) => option.instanceId === instanceId);
  const optionsForInstance = textGeneration
    ? getTextGenerationModelOptionsByInstance
    : getCustomModelOptionsByInstance;
  const options = optionsForInstance(
    mergeEnvironmentSettings(settings, clientSettings),
    eligibleProviders,
  ).get(instanceId);
  return (
    !entry?.enabled ||
    !entry.isAvailable ||
    (source.driver !== undefined && entry.driverKind !== source.driver) ||
    !options?.some((option) => option.slug === model && !option.isUnavailable)
  );
}

/** The targets that cannot run a model `patch` sets, read when it is saved. */
export function targetsLackingModel(
  targets: readonly ScopedSettingsTarget[],
  source: ScopedSettingsTarget,
  patch: ServerSettingsPatch,
): readonly ScopedSettingsTarget[] {
  return Object.keys(patch)
    .filter(isModelSettingKey)
    .flatMap((key) => {
      const { instanceId, model } = patch[key] ?? {};
      // A reset goes everywhere: a server without the default model falls back by itself.
      if (
        instanceId === undefined ||
        model === undefined ||
        Equal.equals(patch[key], DEFAULT_SERVER_SETTINGS[key])
      ) {
        return [];
      }
      const driver = readEnvironmentProviders(source.environmentId)?.find(
        (provider) => provider.instanceId === instanceId,
      )?.driver;
      return targets.filter((target) =>
        lacksModel(
          target,
          readEnvironmentProviders(target.environmentId),
          key,
          { instanceId, model },
          { settings: source.settings, driver },
          getClientSettings(),
        ),
      );
    });
}

/** Whether a switch may save `selection` unasked on every target that has the model. */
export function isSeedAllowed(
  key: ModelSettingKey,
  targets: readonly ScopedSettingsTarget[],
  source: ScopedSettingsTarget,
  selection: ModelSelection,
): boolean {
  const lacking = targetsLackingModel(targets, source, { [key]: selection });
  return [source, ...targets.filter((target) => !lacking.includes(target))].every(({ settings }) =>
    isTextModelAllowedUnasked(settings, selection),
  );
}

/**
 * `chooseSeparateModel` over the selected environments: `preferred`, then each ready provider's.
 * Null when only the person can say where the text may go.
 */
export function separateModelSeed(input: {
  readonly key: ModelSettingKey;
  readonly targets: readonly ScopedSettingsTarget[];
  readonly source: ScopedSettingsTarget | null;
  readonly settings: UnifiedSettings;
  readonly providers: readonly ServerProvider[];
  readonly entries: readonly ProviderInstanceEntry[];
  readonly preferred: ModelSelection;
}): ModelSelection | null {
  const { key, targets, source, settings, providers, entries, preferred } = input;
  if (source === null) return null;
  const ready = new Set(
    entries.filter(isProviderInstancePickerReady).map((entry) => entry.instanceId),
  );
  return chooseSeparateModel({
    candidates: [
      preferred,
      ...providers
        .filter((provider) => ready.has(provider.instanceId))
        .map((provider) => resolveAppModelSelectionState(settings, [provider])),
    ].filter((selection) => isSeedAllowed(key, targets, source, selection)),
    shownTarget: source,
    targetsLacking: (selection) => targetsLackingModel(targets, source, { [key]: selection }),
  });
}

/** A "use a separate model" switch turned on with nothing saved yet: the person picks the model. */
export function useAwaitedModelChoice() {
  const { targets } = useSettingsScope();
  const scope = targets.map((target) => `${target.environmentId}:${target.projectId}`).join(",");
  const [awaitedIn, setAwaitedIn] = useState<string | null>(null);
  return [awaitedIn === scope, (awaited: boolean) => setAwaitedIn(awaited ? scope : null)] as const;
}

/** Why no selected environment can run a model. Saving skips the ones that lack it. */
export function useScopedModelDisabledReason(
  key: ModelSettingKey,
  settings: UnifiedSettings,
  entries: readonly ProviderInstanceEntry[],
) {
  const gt = useGT();
  const { targets } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  return (instanceId: ProviderInstanceId, model: string): string | null => {
    const driver = entries.find((entry) => entry.instanceId === instanceId)?.driverKind;
    const first = targets[0];
    return first !== undefined &&
      targets.every((target) =>
        lacksModel(
          target,
          providersByEnvironment.get(target.environmentId),
          key,
          { instanceId, model },
          { settings, driver },
          settings,
        ),
      )
      ? gt`This model is unavailable on ${{ environment: first.label }}. Select that environment to choose its model separately.`
      : null;
  };
}
