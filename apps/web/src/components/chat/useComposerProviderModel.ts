import {
  type DraftId,
  deriveEffectiveComposerModelState,
  useComposerDraftModelState,
} from "../../composerDraftStore";
<<<<<<< HEAD
import {
  draftModelSelectionApplies,
  hasExplicitComposerModelSelection,
} from "../../lib/chatThreadActions";
import {
  isWorkspaceGatewayInstanceId,
  type ModelSelection,
  type ProjectId,
  ProviderDriverKind,
  type ScopedThreadRef,
  type ServerProvider,
} from "@t3tools/contracts";
=======
import { draftModelSelectionApplies } from "../../lib/chatThreadActions";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
>>>>>>> upstream/main
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { type UnifiedSettings } from "@t3tools/contracts/settings";
import { getComposerPromptInjectionState, getComposerProviderState } from "./composerProviderState";
import { resolveComposerProviderSelection } from "../ChatView.logic";

const NO_PROVIDER_MODELS: ServerProvider["models"] = [];

/**
 * The provider instances the composer offers, which one is selected, and the model and options
 * the draft resolves to on it. The draft store is read first so every derivation follows the only
 * hook here; in the composer body they would straddle its later hooks and lose their cache.
 */
export function useComposerProviderModel(
  input: Omit<Parameters<typeof resolveComposerProviderSelection>[0], "entries"> & {
    readonly providerStatuses: ReadonlyArray<ServerProvider>;
    readonly settings: UnifiedSettings;
    readonly activeProjectId: ProjectId | null;
    readonly threadRef: ScopedThreadRef | DraftId;
    readonly threadModelSelection: ModelSelection | null | undefined;
    readonly projectModelSelection: ModelSelection | null | undefined;
    readonly promptInjectionState: ReturnType<typeof getComposerPromptInjectionState>;
    readonly threadStarted: boolean;
    /** Shown in place of the draft's own model. */
    readonly shownModelSelection?: ModelSelection | null;
  },
) {
  const {
    providerStatuses,
    settings,
    activeProjectId,
    threadRef,
    threadModelSelection,
    projectModelSelection,
    promptInjectionState,
    candidateInstanceIds,
    lockedProvider,
    lockedInstanceId,
    threadStarted,
    shownModelSelection,
  } = input;
  const storedModelState = useComposerDraftModelState(threadRef);
  const draftModelState = shownModelSelection
    ? {
        ...storedModelState,
        activeProvider: shownModelSelection.instanceId,
        modelSelectionByProvider: {
          ...storedModelState.modelSelectionByProvider,
          [shownModelSelection.instanceId]: shownModelSelection,
        },
      }
    : storedModelState;
  const providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry> = providerInstanceEntriesFor(
    providerStatuses,
    settings,
    activeProjectId,
  );
  const selection = resolveComposerProviderSelection({
    entries: providerInstanceEntries,
    candidateInstanceIds: [
      draftModelSelectionApplies(draftModelState, threadStarted)
        ? draftModelState.activeProvider
        : null,
      ...candidateInstanceIds,
    ],
    lockedProvider,
    lockedInstanceId,
    chosen:
      draftModelSelectionApplies(draftModelState, threadStarted) &&
      (hasExplicitComposerModelSelection(draftModelState) ||
        (shownModelSelection != null &&
          isWorkspaceGatewayInstanceId(shownModelSelection.instanceId))),
  });
  // A choice this machine lacks stays shown, and unsendable, rather than another provider's model.
  const missingSelection =
    selection.missingInstanceId === undefined
      ? undefined
      : draftModelState.modelSelectionByProvider[selection.missingInstanceId];
  const selectedInstanceId =
    selection.selectedProviderEntry?.instanceId ??
    selection.missingInstanceId ??
    NO_PROVIDER_MODEL_SELECTION.instanceId;
  const selectedProvider: ProviderDriverKind =
    selection.selectedProviderEntry?.driverKind ?? selection.requestedDriverKind;
  const modelState = deriveEffectiveComposerModelState({
    draft: draftModelState,
    threadStarted,
    providers: providerStatuses,
    selectedProvider,
    selectedInstanceId,
    requestedInstanceId: selection.requestedInstanceId,
    threadModelSelection,
    projectModelSelection,
    settings,
  });
  const selectedProviderModels = selection.selectedProviderEntry?.models ?? NO_PROVIDER_MODELS;
  const selectedModel = missingSelection?.model ?? modelState.selectedModel;
  const providerState = getComposerProviderState({
    provider: selectedProvider,
    model: selectedModel,
    models: selectedProviderModels,
    promptInjectionState,
    modelOptions: modelState.modelOptions?.[selectedInstanceId],
  });
  // No list here says which options the model has, so it keeps those it was picked with.
  const composerProviderState =
    missingSelection === undefined
      ? providerState
      : { ...providerState, modelOptionsForDispatch: missingSelection.options };
  return {
    providerInstanceEntries,
    ...selection,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions: modelState.modelOptions,
    selectedModel,
    composerProviderState,
  };
}
