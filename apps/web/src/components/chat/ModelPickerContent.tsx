import { T, useGT, useLocale, useMessages, plural, part } from "gt-react";
import { useLegendListRef } from "~/hooks/useLegendListRef";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
<<<<<<< HEAD
  ANTIGRAVITY_DEFAULT_MODEL,
  type ProviderInstanceId,
  type EnvironmentId,
  ProviderDriverKind,
  type ResolvedKeybindingsConfig,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
  customGatewayIdOfInstance,
  isGatewayInstanceId,
  isLibraosGatewayInstanceId,
  isManagedDriverAllowed,
  isProviderDriverOffered,
  LIBRAOS_GATEWAY_DRIVERS,
} from "@t3tools/contracts";
=======
  type ResolvedKeybindingsConfig,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
} from "@t3tools/contracts/keybindings";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@t3tools/contracts/model";
import type { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
>>>>>>> upstream/main
import { resolveSelectableModel } from "@t3tools/shared/model";
import { useAtomValue } from "@effect/atom-react";
import {
  formatProviderUpdateRequiredNotice,
  providerUpdateChannelLags,
} from "@t3tools/client-runtime/providerUpdateRequiredModels";
import {
  gatewayNameOfInstance,
  groupModelsBySubProvider,
  isLibraosGatewaySource,
  providerBillingRoute,
  providerSourceLabel,
  providerSubscriptionName,
  subProviderDisplayName,
  subProviderSectionTitle,
} from "@t3tools/client-runtime/providerSubProviders";
import { useNavigate } from "@tanstack/react-router";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import {
  memo,
  useState,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { ChevronRightIcon } from "lucide-react";
import { ModelListRow } from "./ModelListRow";
import { claudeThirdPartyEndpointHost } from "../agentd/claudeEndpoint.logic";
import { LibraosNoModelsNotice, useLibraosNoModels } from "../agentd/LibraosNoModels";
import { LibraosAccountNeeded, useLibraosSignedOut } from "../agentd/LibraosSignIn";
import { useCloudSignInNotes } from "../agentd/cloudGateway";
import { useCloudWorkspaceMachine } from "../agentd/cloudWorkers";
import { useLibraosSignInFacts } from "../agentd/useLibraosLimitAccount";
import { barColor } from "../usage/UsageLimits";
import { useProviderWorkspaceSnapshotRefresh } from "./useProviderWorkspaceSnapshotRefresh";
import { getProviderStatusMessage, hasProviderSetup } from "./ProviderStatusBanner";
import {
  modelPickerLegacySectionKey,
  modelPickerModelKey,
  modelPickerSubProviderSectionKey,
  parseModelPickerLegacySectionKey,
  parseModelPickerModelKey,
} from "./modelPickerKeys";
import {
  modelPickerAgentPhrases,
  type ModelPickerSearchableModel,
  rankModelPickerSearch,
  scoreModelPickerSearch,
} from "@t3tools/client-runtime/model-search";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxSearchInput,
  ComboboxItem,
  ComboboxListVirtualized,
} from "../ui/combobox";
import { ModelEsque } from "./providerIconUtils";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { registerModelPickerContent } from "../../modelPickerVisibility";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import {
  modelPickerJumpCommandForIndex,
  modelPickerJumpIndexFromCommand,
  resolveShortcutCommand,
  shortcutLabelForCommand,
} from "../../keybindings";
import {
  useEnvironmentModelPreferences,
  useToggleEnvironmentModelFavorite,
} from "~/hooks/useSettings";
import { announce } from "~/lib/announce";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { getVirtualizedScrollFadeClassName } from "../ui/scroll-area";
import { TooltipProvider } from "../ui/tooltip";
import { InlineButton } from "../ui/button";
import { Badge } from "../ui/badge";
import {
  isProviderInstancePickerReady,
  resolveProviderInstanceInitials,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";
<<<<<<< HEAD
import { providerModelKey } from "../../modelOrdering";
=======
import { providerModelKey, sortProviderModelItems } from "@t3tools/client-runtime/model-ordering";
>>>>>>> upstream/main
import { hasRuntimeModelCatalog } from "../../providerModels";
import {
  readExpandedModelPickerSections,
  writeModelPickerSectionExpanded,
} from "../agentd/modelPickerExpansion";
import {
  LIBRAOS_GATEWAY_AGENT_KEY,
  type ModelPickerAgent,
  ModelPickerAgentRail,
  isGatewayAgentKey,
  modelPickerAgentKey,
  modelPickerAgents,
} from "../agentd/ModelPickerAgentRail";
import { ModelPickerUpdateNotice } from "../agentd/ModelPickerUpdateNotice";
import { gatewayAgentRank, gatewayModelName } from "../agentd/modelPickerGateway";

type ModelPickerItem = {
  slug: string;
  name: string;
  shortName?: string;
  subProvider?: string;
  badge?: "new";
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  instanceDisplayName: string;
  instanceAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  continuationGroupKey?: string | undefined;
  isLegacy?: boolean | undefined;
  notice?: string;
  isUnavailable?: boolean | undefined;
  /** The agent this source needs and this computer lacks: shown, never picked. */
  needsAgent?: string | undefined;
};

export function resolveModelPickerSelectedModel(input: {
  driverKind: ProviderDriverKind | undefined;
  model: string;
  options: ReadonlyArray<ModelEsque>;
}) {
  if (input.driverKind === "antigravity" && input.model === ANTIGRAVITY_DEFAULT_MODEL) {
    const availableModels = input.options.filter(
      (option) => option.slug !== ANTIGRAVITY_DEFAULT_MODEL && !option.isUnavailable,
    );
    return (
      availableModels.find((option) => option.aliases?.includes(ANTIGRAVITY_DEFAULT_MODEL)) ??
      availableModels.find((option) => option.isDefault)
    );
  }
  return input.options.find((option) => option.slug === input.model);
}

function shouldIncludeModelPickerOption(input: {
  readonly entry: ProviderInstanceEntry;
  readonly option: ModelEsque;
  readonly activeInstanceId: ProviderInstanceId;
  readonly activeModel: string;
}): boolean {
  if (input.entry.driverKind === "antigravity" && input.option.slug === ANTIGRAVITY_DEFAULT_MODEL) {
    return false;
  }
  if (isProviderInstancePickerReady(input.entry)) return true;
  return (
    input.entry.enabled &&
    hasRuntimeModelCatalog(input.entry.driverKind) &&
    input.entry.instanceId === input.activeInstanceId &&
    input.option.slug === input.activeModel &&
    input.option.isUnavailable === true
  );
}

/** A gateway source whose agent is not installed here: its models are listed but cannot run. */
function missingGatewayAgent(
  entry: ProviderInstanceEntry,
): { readonly source: string; readonly agent: string } | null {
  if (!isGatewayInstanceId(entry.instanceId) || !entry.enabled || entry.installed) return null;
  // Before its first check an agent also reads as not installed, with a warning instead.
  if (entry.status !== "error") return null;
  const [agent, ...gatewayName] = entry.displayName.split(" · ");
  return agent && gatewayName.length > 0 ? { agent, source: gatewayName.join(" · ") } : null;
}

function shouldOfferModelPickerSetup(
  entry: ProviderInstanceEntry,
  options: ReadonlyArray<ModelEsque>,
): boolean {
  return (
    entry.enabled &&
    entry.status !== "disabled" &&
    hasProviderSetup(entry.snapshot) &&
    (!isProviderInstancePickerReady(entry) ||
      !entry.installed ||
      entry.snapshot.auth.status === "unauthenticated" ||
      !options.some((option) => !option.isUnavailable))
  );
}

const EMPTY_MODEL_JUMP_LABELS = new Map<string, string>();
const MODEL_LIST_ESTIMATED_ITEM_SIZE = 36;
// Rendered heights in `--spacing` units from the `sm` breakpoint up, where rows and headings are a
// unit shorter. Chrome is the search bar and list padding, plus 1px borders.
const ROW_UNITS = 9;
const ROW_SEPARATOR_UNITS = 0.5;
const HEADING_UNITS = 7;
const SECTION_UNITS = 12;
// The notices around a tab's list wrap, so these are their usual heights.
const UPDATE_NOTICE_UNITS = 9.5;
const NOTICE_UNITS = 13;
const SETUP_ENTRY_UNITS = 22;
const NOTICES_TOGGLE_UNITS = 7;
const NOTICES_MAX_UNITS = 36;
const SIGN_IN_UNITS = 44;
const LIST_CHROME_UNITS = 13;
const LIST_MAX_UNITS = 86.5;
// A source with more models than this shows its first few and folds the rest.
const SOURCE_FOLD_ABOVE = 10;
const SOURCE_FOLDED_ROWS = 8;
// With more sources than this, only the thread's own opens; each other is one row.
const SOURCES_ALL_OPEN = 2;
// A gateway's tab lists its makers in this order, then the rest as they come.
const LEADING_MAKERS = ["anthropic", "openai", "google", "gemini"];
const VENDOR_HEADER_KEY_PREFIX = "vendor:";
const VENDOR_FOLD_KEY_PREFIX = "vendor-fold:";
// The agents the LibraOS Gateway runs its models on.
const LIBRAOS_GATEWAY_DRIVER_KINDS = Object.values(LIBRAOS_GATEWAY_DRIVERS).map((driver) =>
  ProviderDriverKind.make(driver),
);
const MODEL_PICKER_NOTICES_SECTION = "setup-notices";

function ModelListSeparator() {
  return <div className="h-0.5" />;
}

function modelJumpLabelsByKey(
  modelKeys: ReadonlyArray<string>,
  keybindings: ResolvedKeybindingsConfig,
  terminalOpen: boolean,
): ReadonlyMap<string, string> {
  const shortcutLabelOptions = {
    platform: navigator.platform,
    context: { terminalFocus: false, terminalOpen, modelPickerOpen: true },
  };
  const mapping = new Map<string, string>();
  for (const [index, modelKey] of modelKeys.entries()) {
    const command = modelPickerJumpCommandForIndex(index);
    const label = command && shortcutLabelForCommand(keybindings, command, shortcutLabelOptions);
    if (label) {
      mapping.set(modelKey, label);
    }
  }
  return mapping.size > 0 ? mapping : EMPTY_MODEL_JUMP_LABELS;
}

function ModelPickerProviderNotices({
  environmentId,
  setupEntries,
  missingAgentSources,
  updateRequiredNotices,
  emptyLabel,
  onRequestClose,
  onOpenProviderSetup,
  expanded,
  onToggleExpanded,
}: {
  environmentId: EnvironmentId | null;
  setupEntries: ReadonlyArray<ProviderInstanceEntry>;
  missingAgentSources: ReadonlyArray<{
    instanceId: ProviderInstanceId;
    source: string;
    agent: string;
  }>;
  emptyLabel: string;
  updateRequiredNotices: ReadonlyArray<{
    instanceId: ProviderInstanceId;
    notice: string;
    canUpdateInSettings: boolean;
  }>;
  onRequestClose: (() => void) | undefined;
  onOpenProviderSetup: ((instanceId: ProviderInstanceId) => void) | undefined;
  expanded: boolean;
  onToggleExpanded: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const cloudSignInNote = useCloudSignInNotes(environmentId);
  const count = setupEntries.length + missingAgentSources.length + updateRequiredNotices.length;
  const emptyNotice =
    setupEntries.length > 0 ? null : (
      <ComboboxEmpty className="empty:h-0">{emptyLabel}</ComboboxEmpty>
    );
  if (count === 0) return emptyNotice;
  // Folded, the notices are one row, so agents that are not set up leave the model list its room.
  const toggle = (
    <button
      type="button"
      aria-expanded={expanded}
      data-model-picker-notices-toggle=""
      className="flex w-full shrink-0 items-center gap-1.5 border-t border-border/70 px-3 py-1.5 text-left text-xs text-muted-foreground hover:text-foreground"
      onClick={onToggleExpanded}
    >
      <ChevronRightIcon
        className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")}
      />
      <span className="min-w-0 flex-1 truncate">
        {gt`${plural(
          { count },
          {
            one: part`${{ count }} setup notice`,
            other: part`${{ count }} setup notices`,
          },
        )}`}
      </span>
    </button>
  );
  if (!expanded) {
    return (
      <>
        {emptyNotice}
        {toggle}
      </>
    );
  }
  return (
    <>
      {emptyNotice}
      {toggle}
      <div className="max-h-36 shrink-0 overflow-y-auto">
        {setupEntries.length > 0 ? (
          <div className="p-2 pt-0">
            {setupEntries.map((entry) => {
              const cloud = cloudSignInNote?.(entry) ?? null;
              return (
                <div key={entry.instanceId} className="px-1 py-1.5 text-xs leading-snug">
                  <p className="line-clamp-3 text-muted-foreground">
                    {cloud?.note ?? getProviderStatusMessage(entry.snapshot, messages)}
                  </p>
                  <InlineButton
                    className="mt-1"
                    onClick={() => {
                      onRequestClose?.();
                      onOpenProviderSetup?.(entry.instanceId);
                    }}
                  >
                    {cloud?.action ??
                      (setupEntries.length > 1
                        ? gt`Set up ${{ provider: entry.displayName }}`
                        : gt`Open provider setup`)}
                  </InlineButton>
                </div>
              );
            })}
          </div>
        ) : null}
        {missingAgentSources.map(({ instanceId, source, agent }) => (
          <p
            key={instanceId}
            data-model-source-needs-agent={source}
            className="border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground first:border-t-0"
          >
            {gt`${{ source }} needs ${{ agent }}, which is not installed.`}{" "}
            <InlineButton
              onClick={() => {
                onRequestClose?.();
                // The welcome page installs agents, on the computer its hash names.
                void navigate({
                  to: "/welcome",
                  ...(environmentId ? { hash: `agents:${environmentId}` } : {}),
                });
              }}
            >
              {gt`Install ${{ agent }}`}
            </InlineButton>
          </p>
        ))}
        {updateRequiredNotices.map(({ instanceId, notice, canUpdateInSettings }) => (
          <p
            key={instanceId}
            className="border-t border-border/70 px-3 py-2 text-xs leading-snug text-muted-foreground first:border-t-0"
          >
            {notice}
            {canUpdateInSettings ? (
              <>
                {" "}
                <InlineButton
                  onClick={() => {
                    onRequestClose?.();
                    void navigate({ to: "/settings/providers" });
                  }}
                >
                  <T>Provider settings</T>
                </InlineButton>
              </>
            ) : null}
          </p>
        ))}
      </div>
    </>
  );
}

function ModelPickerList({
  listRef,
  itemKeys,
  extraData,
  renderItem,
}: {
  listRef: RefObject<LegendListRef | null>;
  itemKeys: ReadonlyArray<string>;
  extraData: unknown;
  renderItem: (props: { item: string; index: number }) => ReactNode;
}) {
  const gt = useGT();
  const [showTopScrollFade, setShowTopScrollFade] = useState(false);
  const [showBottomScrollFade, setShowBottomScrollFade] = useState(false);
  const updateScrollFades = () => {
    const metrics = listRef.current?.getState();
    if (!metrics) return;
    setShowTopScrollFade(!metrics.isAtStart);
    setShowBottomScrollFade(!metrics.isAtEnd);
  };
  const scrollRef = useLegendListRef(listRef, updateScrollFades);

  return (
    <div
      className={cn(
        "relative overflow-hidden pr-px",
        // A model in view whatever notices crowd the column.
        itemKeys.length > 0 ? "min-h-12 flex-1" : "h-0 min-h-0",
      )}
    >
      <ComboboxListVirtualized aria-label={gt`Models`}>
        <LegendList<string>
          ref={scrollRef}
          data={itemKeys}
          extraData={extraData}
          keyExtractor={(modelKey) => modelKey}
          renderItem={renderItem}
          estimatedItemSize={MODEL_LIST_ESTIMATED_ITEM_SIZE}
          drawDistance={480}
          recycleItems
          contentContainerClassName="pr-px"
          ItemSeparatorComponent={ModelListSeparator}
          onLayout={updateScrollFades}
          onScroll={updateScrollFades}
          onReady={updateScrollFades}
          className={cn(
            "scrollbar-gutter-stable h-full overflow-x-hidden overscroll-y-contain py-1.5 [&::-webkit-scrollbar-track]:my-2",
            getVirtualizedScrollFadeClassName({
              top: showTopScrollFade,
              bottom: showBottomScrollFade,
            }),
          )}
        />
      </ComboboxListVirtualized>
    </div>
  );
}

// Capture gives picker shortcuts priority over the composer.
function WindowKeyDownListener({ onKeyDown }: { onKeyDown: (event: KeyboardEvent) => void }) {
  const view = useOwnerWindow();
  const handleKeyDown = useEffectEvent(onKeyDown);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a capture-phase window keydown listener for the picker's lifetime
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event);
    view.addEventListener("keydown", listener, true);
    return () => {
      view.removeEventListener("keydown", listener, true);
    };
  }, [view]);
  return null;
}

export const ModelPickerContent = memo(function ModelPickerContent(props: {
  environmentId: EnvironmentId | null;
  /** Keeps the open provider tab's catalog fresh for this directory. */
  workspaceCwd?: string | null;
  activeInstanceId: ProviderInstanceId;
  model: string;
  selectedModels?: ReadonlyArray<{ instanceId: ProviderInstanceId; model: string }>;
  onToggleModel?: (instanceId: ProviderInstanceId, model: string) => void;
  lockedProvider: ProviderDriverKind | null;
  lockedContinuationGroupKey?: string | null;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  keybindings?: ResolvedKeybindingsConfig;
  modelOptionsByInstance: ReadonlyMap<ProviderInstanceId, ReadonlyArray<ModelEsque>>;
  terminalOpen: boolean;
  onRequestClose?: () => void;
  onOpenProviderSetup?: (instanceId: ProviderInstanceId) => void;
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null;
  onInstanceModelChange: (instanceId: ProviderInstanceId, model: string) => void;
  /** The owning popup moves focus here when it opens (its `initialFocus`). */
  searchInputRef: RefObject<HTMLInputElement | null>;
  /** Sits above the popup's effort footer, at one fixed height whichever agent is open. */
  docked?: boolean;
  /** Closes the list column, inside the popup's fixed height. */
  listFooter?: ReactNode;
  onAddProvider?: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const {
    searchInputRef,
    keybindings: providedKeybindings,
    modelOptionsByInstance,
    getModelDisabledReason,
    onInstanceModelChange,
    onToggleModel,
    onRequestClose,
    onOpenProviderSetup,
  } = props;
  const [searchQuery, setSearchQuery] = useState("");
  const modelListRef = useRef<LegendListRef | null>(null);
  const pickerContentRef = useRef<HTMLDivElement>(null);
  const view = useOwnerWindow();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes this picker's mount to global keydown handlers
  useLayoutEffect(() => registerModelPickerContent(view.document), [view]);
  const highlightedModelKeyRef = useRef<string | null>(null);
  const { favorites } = useEnvironmentModelPreferences(props.environmentId);
  const configAtom = serverEnvironment.configValueAtom(props.environmentId);
  const showOtherAgents = useAtomValue(configAtom, (config) => config?.settings?.showOtherAgents);
  const managedPolicy = useAtomValue(configAtom, (config) => config?.managedPolicy);
  const configuredInstances = useAtomValue(
    configAtom,
    (config) => config?.settings?.providerInstances,
  );
  const instanceEntries = props.instanceEntries.filter(
    (entry) =>
      isProviderDriverOffered(managedPolicy, showOtherAgents, entry.driverKind) ||
      // A connected gateway's agents (Pi among them) were asked for, whatever discovery offers.
      (isGatewayInstanceId(entry.instanceId) &&
        isManagedDriverAllowed(managedPolicy, entry.driverKind)) ||
      (entry.instanceId === props.activeInstanceId &&
        entry.driverKind === props.lockedProvider &&
        isManagedDriverAllowed(managedPolicy, entry.driverKind)),
  );
  const gatewaySourceIds = new Set(
    instanceEntries.flatMap((entry) =>
      isLibraosGatewaySource(entry.snapshot) ? [entry.instanceId] : [],
    ),
  );
  // Read only when the Gateway's own agents are listed: no other route depends on the sign-in.
  const libraosSignIn = useLibraosSignInFacts(
    props.environmentId ?? undefined,
    instanceEntries.some((entry) => isLibraosGatewayInstanceId(entry.instanceId)),
  );
  // agentd: the account in use may have no LibraOS models (billing only, or viewed).
  const libraosNoModels = useLibraosNoModels(props.environmentId);
  // A Cloud workspace without its own key yet lists this computer's Gateway agents, whose sign-in
  // is this computer's.
  const cloudMachine = useCloudWorkspaceMachine(props.environmentId);
  const engineSignedOut = useLibraosSignedOut(cloudMachine?.engine ?? null);
  const libraosSignedOut =
    useLibraosSignedOut(props.environmentId) && (cloudMachine === null || engineSignedOut);
  const noLibraosModels = (instanceId: ProviderInstanceId) =>
    libraosNoModels !== null && isLibraosGatewayInstanceId(instanceId);
  const isUnconfiguredDefault = (entry: ProviderInstanceEntry) =>
    entry.isDefault && !entry.enabled && !configuredInstances?.[entry.instanceId];
  const offersSetup = (entry: ProviderInstanceEntry) =>
    isUnconfiguredDefault(entry) ||
    shouldOfferModelPickerSetup(entry, modelOptionsByInstance.get(entry.instanceId) ?? []);
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === props.activeInstanceId);
  const activeModel = resolveModelPickerSelectedModel({
    driverKind: activeEntry?.driverKind,
    model: props.model,
    options: modelOptionsByInstance.get(props.activeInstanceId) ?? [],
  });
  const activeModelSlug =
    activeModel?.slug ?? (props.model === ANTIGRAVITY_DEFAULT_MODEL ? "" : props.model);
  const activeModelKey = activeModelSlug
    ? modelPickerModelKey(props.activeInstanceId, activeModelSlug)
    : null;
  const selectedModelKeys = props.selectedModels?.map((selection) => {
    const entry = instanceEntries.find((entry) => entry.instanceId === selection.instanceId);
    const model = resolveModelPickerSelectedModel({
      driverKind: entry?.driverKind,
      model: selection.model,
      options: modelOptionsByInstance.get(selection.instanceId) ?? [],
    });
    return modelPickerModelKey(selection.instanceId, model?.slug ?? selection.model);
  });
  const selectedModelKeySet = new Set(
    selectedModelKeys ?? (activeModelKey ? [activeModelKey] : []),
  );
  const { scanning: workspaceModelsScanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId: props.environmentId,
    gitCwd: props.workspaceCwd ?? null,
    instanceId: props.activeInstanceId,
  });
  // The one model whose other sources are listed under it.
  const [expandedVariantsKey, setExpandedVariantsKey] = useState<string | null>(null);
  // The agent the user pressed in the rail; until then, the one running the selected model.
  const [chosenAgentKey, setChosenAgentKey] = useState<string | null>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const favoritesSet = new Set(favorites.map((fav) => providerModelKey(fav.provider, fav.model)));
  // Sections the user opened stay open on the next open of the picker.
  const [storedExpandedSections] = useState(() =>
    readExpandedModelPickerSections(props.environmentId),
  );
  const [expandedLegacyInstances, setExpandedLegacyInstances] = useState(
    () =>
      new Set<ProviderInstanceId>([
        ...(activeModel?.isLegacy &&
        !favoritesSet.has(providerModelKey(props.activeInstanceId, activeModelSlug))
          ? [props.activeInstanceId]
          : []),
        ...[...storedExpandedSections].flatMap((key) => {
          const instanceId = parseModelPickerLegacySectionKey(key);
          return instanceId ? [instanceId] : [];
        }),
      ]),
  );
  // The thread's backend opens expanded, so its models show without a click.
  const [expandedSubProviderKeys, setExpandedSubProviderKeys] = useState(
    () =>
      new Set<string>([
        ...(activeModel?.subProvider
          ? [modelPickerSubProviderSectionKey(props.activeInstanceId, activeModel.subProvider)]
          : []),
        ...[...storedExpandedSections].filter(
          (key) => parseModelPickerLegacySectionKey(key) === null,
        ),
      ]),
  );
  // A gateway's makers whose long lists the user opened in full.
  const [expandedVendorFolds, setExpandedVendorFolds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const toggleVendorFold = (key: string) =>
    setExpandedVendorFolds((expanded) => {
      const next = new Set(expanded);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const [noticesExpandedChoice, setNoticesExpandedChoice] = useState<boolean | null>(() =>
    storedExpandedSections.has(MODEL_PICKER_NOTICES_SECTION) ? true : null,
  );
  const serverKeybindings = useAtomValue(primaryServerKeybindingsAtom);
  const keybindings = providedKeybindings ?? serverKeybindings;
  const [searchHeight, setSearchHeight] = useState(0);
  // The LibraOS sign-in's rendered height: its copy wraps by language and by the popup's width.
  const signInRef = useRef<HTMLDivElement>(null);
  const [signInHeight, setSignInHeight] = useState<number | null>(null);
  const toggleFavorite = useToggleEnvironmentModelFavorite(props.environmentId);

  const toggleLegacySection = (instanceId: ProviderInstanceId) => {
    const isExpanded = !expandedLegacyInstances.has(instanceId);
    writeModelPickerSectionExpanded(
      props.environmentId,
      modelPickerLegacySectionKey(instanceId),
      isExpanded,
    );
    setExpandedLegacyInstances((expanded) => {
      const next = new Set(expanded);
      if (isExpanded) next.add(instanceId);
      else next.delete(instanceId);
      return next;
    });
  };

  const toggleSubProviderSection = (key: string) => {
    const isExpanded = !expandedSubProviderKeys.has(key);
    writeModelPickerSectionExpanded(props.environmentId, key, isExpanded);
    setExpandedSubProviderKeys((expanded) => {
      const next = new Set(expanded);
      if (isExpanded) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const missingAgentByInstanceId = new Map(
    instanceEntries.flatMap((entry) => {
      const missing = missingGatewayAgent(entry);
      return missing ? [[entry.instanceId, missing] as const] : [];
    }),
  );
  const needsAgentReason = (model: ModelPickerItem) =>
    model.needsAgent === undefined ? null : gt`Needs ${{ agent: model.needsAgent }}`;
  // What selecting it checks: installed, allowed in every selected environment, usable by the account.
  const canPick = (model: ModelPickerItem) =>
    model.needsAgent === undefined &&
    !getModelDisabledReason?.(model.instanceId, model.slug) &&
    !noLibraosModels(model.instanceId);

  const handleModelSelect = (
    modelSlug: string,
    instanceId: ProviderInstanceId,
    additive = false,
  ): string | null => {
    if (
      getModelDisabledReason?.(instanceId, modelSlug) ||
      missingAgentByInstanceId.has(instanceId) ||
      noLibraosModels(instanceId)
    ) {
      return null;
    }
    const options = modelOptionsByInstance.get(instanceId);
    if (!options) {
      return null;
    }
    const entry = instanceEntries.find((candidate) => candidate.instanceId === instanceId);
    if (!entry) {
      return null;
    }
    const resolvedModel = resolveSelectableModel(entry.driverKind, modelSlug, options);
    if (!resolvedModel) return null;
    if (additive && onToggleModel) {
      onToggleModel(instanceId, resolvedModel);
    } else {
      onInstanceModelChange(instanceId, resolvedModel);
    }
    return resolvedModel;
  };

  const pickSource = (instanceId: ProviderInstanceId, slug: string, additive: boolean) => {
    handleModelSelect(slug, instanceId, additive);
  };

  const modelJumpShortcutContext = {
    terminalFocus: false,
    terminalOpen: props.terminalOpen,
    modelPickerOpen: true,
  } as const;
  const lockedProvider = props.lockedProvider;
  const lockedContinuationGroupKey = props.lockedContinuationGroupKey;
  const canOpenProviderSetup = onOpenProviderSetup !== undefined;

  const entryByInstanceId = new Map(instanceEntries.map((entry) => [entry.instanceId, entry]));
  const agentKeyByInstanceId = new Map(
    instanceEntries.map((entry) => [entry.instanceId, modelPickerAgentKey(entry)]),
  );
  const agentKeyOf = (instanceId: ProviderInstanceId) =>
    agentKeyByInstanceId.get(instanceId) ?? instanceId;
  const matchesLockedProvider = (
    entry: Pick<ProviderInstanceEntry, "driverKind" | "continuationGroupKey">,
  ): boolean => {
    if (lockedProvider === null) return true;
    if (entry.driverKind !== lockedProvider) return false;
    if (!lockedContinuationGroupKey) return true;
    return entry.continuationGroupKey === lockedContinuationGroupKey;
  };

  const flatModels = (() => {
    const out: ModelPickerItem[] = [];
    const seenKeys = new Set<string>();
    for (const [instanceId, models] of modelOptionsByInstance) {
      const entry = entryByInstanceId.get(instanceId);
      if (!entry) {
        continue;
      }
      const needsAgent = missingAgentByInstanceId.get(instanceId)?.agent;
      for (const model of models) {
        const key = modelPickerModelKey(instanceId, model.slug);
        if (
          seenKeys.has(key) ||
          (needsAgent === undefined &&
            !shouldIncludeModelPickerOption({
              entry,
              option: model,
              activeInstanceId: props.activeInstanceId,
              activeModel: activeModelSlug,
            }))
        ) {
          continue;
        }
        seenKeys.add(key);
        out.push({
          slug: model.slug,
          name: model.name,
          ...(model.shortName ? { shortName: model.shortName } : {}),
          ...(model.subProvider ? { subProvider: model.subProvider } : {}),
          ...(model.badge ? { badge: model.badge } : {}),
          ...(model.isLegacy ? { isLegacy: true } : {}),
          ...(model.notice ? { notice: model.notice } : {}),
          ...(model.isUnavailable ? { isUnavailable: true } : {}),
          instanceId,
          driverKind: entry.driverKind,
          instanceDisplayName: entry.displayName,
          ...(entry.accentColor ? { instanceAccentColor: entry.accentColor } : {}),
          ...(entry.acpRegistryAgentId ? { acpRegistryAgentId: entry.acpRegistryAgentId } : {}),
          ...(entry.acpRegistryIconUrl ? { acpRegistryIconUrl: entry.acpRegistryIconUrl } : {}),
          ...(entry.continuationGroupKey
            ? { continuationGroupKey: entry.continuationGroupKey }
            : {}),
          ...(needsAgent !== undefined ? { needsAgent } : {}),
        });
      }
    }
    return out;
  })();

  const relayHostByInstanceId = new Map(
    instanceEntries.flatMap((entry) => {
      const host = claudeThirdPartyEndpointHost(entry.snapshot);
      return host === null ? [] : [[entry.instanceId, host] as const];
    }),
  );
  const billingRouteByInstanceId = new Map(
    instanceEntries.map((entry) => [
      entry.instanceId,
      providerBillingRoute(entry.snapshot, libraosSignIn),
    ]),
  );
  const subscriptionNameByInstanceId = new Map(
    instanceEntries.map((entry) => [entry.instanceId, providerSubscriptionName(entry.snapshot)]),
  );
  const subProvidersByInstance = new Map(
    instanceEntries.flatMap((entry) =>
      entry.snapshot.subProviders?.length
        ? [[entry.instanceId, entry.snapshot.subProviders] as const]
        : [],
    ),
  );
  const isSearching = searchQuery.trim().length > 0;
  const instanceOrder = instanceEntries.map((entry) => entry.instanceId);
  // What a model's row calls where it runs: the sign-in, or the gateway and, when
  // several agents can run the gateway's models, which one.
  const sourceLabels = (() => {
    const named = instanceEntries.map((entry) => {
      const gatewayId = customGatewayIdOfInstance(entry.instanceId);
      const [agent, ...gatewayName] = entry.displayName.split(" · ");
      return gatewayId !== null && gatewayName.length > 0
        ? {
            entry,
            gatewayId,
            source: gatewayName.join(" · "),
            agent,
          }
        : { entry, gatewayId: null, source: entry.displayName, agent: undefined };
    });
    const readyAgents = new Map<string, number>();
    for (const { entry, gatewayId } of named) {
      if (gatewayId !== null && isProviderInstancePickerReady(entry)) {
        readyAgents.set(gatewayId, (readyAgents.get(gatewayId) ?? 0) + 1);
      }
    }
    return new Map(
      named.map(({ entry, gatewayId, source, agent }) => {
        const label =
          entry.driverKind === "claudeAgent"
            ? providerSourceLabel(entry.snapshot, entry.displayName)
            : source;
        return [
          entry.instanceId,
          {
            source: label,
            variant:
              gatewayId !== null && agent && (readyAgents.get(gatewayId) ?? 0) > 1
                ? `${source} · ${agent}`
                : label,
            // The row's badge names the subscription, so the source beside it does not repeat it;
            // the list of a model's sources has no badges and keeps it.
            besideBadge: subscriptionNameByInstanceId.get(entry.instanceId) ? source : undefined,
            // In the gateway's own tab a source is the agent that runs the model.
            agent: isGatewayInstanceId(entry.instanceId)
              ? entry.displayName.split(" · ")[0]
              : undefined,
          },
        ];
      }),
    );
  })();

  // One row per model and agent: the same model from another of the agent's sources is a variant
  // of that row. In a gateway's tab, one row per model and its variants are the agents that run
  // it. Backends of one provider (fx) stay rows of their own.
  const rows = (() => {
    const isActive = (model: ModelPickerItem) =>
      modelPickerModelKey(model.instanceId, model.slug) === activeModelKey;
    const isChosen = (model: ModelPickerItem) =>
      selectedModelKeySet.has(modelPickerModelKey(model.instanceId, model.slug));
    const listedByInstance = new Map<ProviderInstanceId, Set<string>>();
    for (const model of flatModels) {
      const listed = listedByInstance.get(model.instanceId) ?? new Set<string>();
      listedByInstance.set(model.instanceId, listed.add(model.slug));
    }
    const byKey = new Map<
      string,
      {
        variants: ModelPickerItem[];
        listed: ModelPickerItem[];
        maker: string | null;
        id: string;
      }
    >();
    for (const model of flatModels) {
      if (!matchesLockedProvider(model)) continue;
      const agentKey = agentKeyOf(model.instanceId);
      const gatewayModel = isGatewayAgentKey(agentKey)
        ? gatewayModelName(
            model,
            gatewayNameOfInstance(model.instanceId, model.instanceDisplayName),
            listedByInstance.get(model.instanceId) ?? new Set(),
          )
        : null;
      let key = gatewayModel
        ? `${agentKey}\u0000${gatewayModel.id}`
        : subProvidersByInstance.has(model.instanceId)
          ? modelPickerModelKey(model.instanceId, model.slug)
          : `${agentKey}\u0000${model.slug.toLowerCase()}`;
      const maker = gatewayModel?.maker ?? null;
      const named = byKey.get(key);
      // Two makers' models of one bare id stay apart.
      if (named?.maker && maker && named.maker !== maker) key = `${key}\u0000${maker}`;
      const group = byKey.get(key);
      if (group && group.maker === null) group.maker = maker;
      group?.listed.push(model);
      // An agent lists a gateway model once: its short id, which keeps the agent's options.
      const sameAgent = group?.variants.findIndex(
        (variant) => variant.instanceId === model.instanceId,
      );
      if (group && sameAgent !== undefined && sameAgent >= 0) {
        if (isActive(model) || isChosen(model)) group.variants[sameAgent] = model;
      } else if (group) group.variants.push(model);
      else
        byKey.set(key, { variants: [model], listed: [model], maker, id: gatewayModel?.id ?? "" });
    }
    // A source that cannot run joins a model's other sources, never a row of its own.
    return [...byKey].flatMap(([variantsKey, { variants, listed, maker, id }]) => {
      const runnable = variants.filter((variant) => variant.needsAgent === undefined);
      if (runnable.length === 0) return [];
      const inGateway = isGatewayAgentKey(agentKeyOf(variants[0]!.instanceId));
      // Whichever agent the thread is on, a gateway's model runs on its maker's agent.
      const preferred = inGateway
        ? runnable.toSorted(
            (a, b) =>
              gatewayAgentRank(maker, a.driverKind, id) - gatewayAgentRank(maker, b.driverKind, id),
          )
        : runnable.toSorted(
            (a, b) =>
              Number(b.instanceId === props.activeInstanceId) -
              Number(a.instanceId === props.activeInstanceId),
          );
      return [
        {
          variantsKey,
          variants,
          // Every id merged into the row, an agent's aliases included: favorites and search match any.
          listed,
          inGateway,
          maker,
          // Unless a selection chose it, the row runs where it can be picked; with none, it shows why.
          model:
            runnable.find(isActive) ??
            runnable.find(isChosen) ??
            (preferred.length > 1 ? preferred.find(canPick) : undefined) ??
            preferred[0]!,
        },
      ];
    });
  })();
  type ModelRow = (typeof rows)[number];
  type SubProviderSection = {
    key: string;
    title: string;
    unavailableReason: string | undefined;
    models: ReadonlyArray<ModelRow>;
    isExpanded: boolean;
  };
  const keyOfRow = (row: ModelRow) => modelPickerModelKey(row.model.instanceId, row.model.slug);
  const isFavoriteModel = (model: ModelPickerItem) =>
    favoritesSet.has(providerModelKey(model.instanceId, model.slug));
  // A gateway's model is one model whichever agent runs it, so a star on any of them is its star.
  const favoritesOfRow = (row: ModelRow) =>
    (row.inGateway ? row.listed : [row.model]).filter(isFavoriteModel);
  const isFavoriteRow = (row: ModelRow) => favoritesOfRow(row).length > 0;
  // The row's star clears its model's star wherever it was set, or sets it on the agent shown.
  const toggleRowFavorite = (row: ModelRow) => (instanceId: ProviderInstanceId, slug: string) => {
    const starred = favoritesOfRow(row);
    if (starred.length === 0) void toggleFavorite(instanceId, slug);
    for (const model of starred) void toggleFavorite(model.instanceId, model.slug);
  };

  const setupCandidates = canOpenProviderSetup
    ? instanceEntries.filter(
        (entry) =>
          matchesLockedProvider(entry) &&
          !missingAgentByInstanceId.has(entry.instanceId) &&
          offersSetup(entry),
      )
    : [];
  const missingAgentCandidates = instanceEntries.flatMap((entry) => {
    const missing = missingAgentByInstanceId.get(entry.instanceId);
    return missing && matchesLockedProvider(entry)
      ? [{ instanceId: entry.instanceId, ...missing }]
      : [];
  });
  const updateRequiredEntries = instanceEntries.filter(
    (entry) =>
      matchesLockedProvider(entry) && (entry.snapshot.updateRequiredModels?.length ?? 0) > 0,
  );
  // An agent is listed for its models, or for what it needs before it has any.
  const railInstanceIds = new Set<ProviderInstanceId>([
    ...rows.flatMap((row) => row.variants.map((variant) => variant.instanceId)),
    ...setupCandidates.map((entry) => entry.instanceId),
    ...missingAgentCandidates.map((missing) => missing.instanceId),
    ...updateRequiredEntries.map((entry) => entry.instanceId),
  ]);
  const agents = modelPickerAgents(
    instanceEntries.filter((entry) => railInstanceIds.has(entry.instanceId)),
    // A thread held to its agent cannot move to the Gateway's other agents, and a managed
    // profile may allow none of them.
    {
      showLibraos:
        lockedProvider === null &&
        LIBRAOS_GATEWAY_DRIVER_KINDS.some((driver) =>
          isManagedDriverAllowed(managedPolicy, driver),
        ),
    },
  );
  const runnableAgentKeys = new Set(rows.map((row) => agentKeyOf(row.model.instanceId)));
  const idleAgentKeys = new Set(
    agents.flatMap((agent) => (runnableAgentKeys.has(agent.key) ? [] : [agent.key])),
  );
  const activeAgentKey = activeEntry ? modelPickerAgentKey(activeEntry) : null;
  const tabKey =
    [chosenAgentKey, activeAgentKey].find(
      (key) => key !== null && agents.some((agent) => agent.key === key),
    ) ??
    agents.find((agent) => !idleAgentKeys.has(agent.key))?.key ??
    agents[0]?.key ??
    null;
  const isInTab = (instanceId: ProviderInstanceId) =>
    isSearching || agentKeyOf(instanceId) === tabKey;
  // Sources per agent: with one, its rows need not say where they run.
  const sourceCountByAgent = new Map<string, number>();
  for (const instanceId of new Set(flatModels.map((model) => model.instanceId))) {
    const key = agentKeyOf(instanceId);
    sourceCountByAgent.set(key, (sourceCountByAgent.get(key) ?? 0) + 1);
  }

  // While searching, `tab` null lays out the results. Every agent's tab is laid out to size the popup.
  const layoutOf = (tab: string | null) => {
    const keys: string[] = [];
    const mainRows: ModelRow[] = [];
    const rowByKey = new Map<
      string,
      { row: ModelRow; model: ModelPickerItem; isVariant: boolean }
    >();
    const foldByKey = new Map<
      string,
      { isExpanded: boolean; source: string; hidden: number; whole?: boolean }
    >();
    const subProviderSectionByKey = new Map<string, SubProviderSection>();
    const vendorHeaderByKey = new Map<string, string>();
    const addRows = (shown: ReadonlyArray<ModelRow>) => {
      for (const row of shown) {
        const key = keyOfRow(row);
        keys.push(key);
        mainRows.push(row);
        rowByKey.set(key, { row, model: row.model, isVariant: false });
        if (expandedVariantsKey !== row.variantsKey) continue;
        for (const variant of row.variants) {
          if (variant === row.model) continue;
          const variantKey = modelPickerModelKey(variant.instanceId, variant.slug);
          keys.push(variantKey);
          rowByKey.set(variantKey, { row, model: variant, isVariant: true });
        }
      }
    };
    if (isSearching && tab === null) {
      // Every id a row merged is searched, so "Pi Gemini" finds Gemini on Pi; a hit shows the row
      // on the agent it named. The row's own model comes first and wins a tie.
      const candidates = rows.flatMap((row) =>
        [row.model, ...row.listed.filter((model) => model !== row.model)].map((model) => ({
          row,
          model,
        })),
      );
      const seen = new Set<string>();
      const searchable = ({ row, model }: (typeof candidates)[number]) => {
        const subProvider = row.inGateway ? (row.maker ?? undefined) : model.subProvider;
        return {
          name: model.name,
          slug: model.slug,
          ...(model.shortName ? { shortName: model.shortName } : {}),
          ...(subProvider ? { subProvider } : {}),
          driverKind: model.driverKind,
          providerDisplayName: model.instanceDisplayName,
          isFavorite: row.inGateway ? isFavoriteRow(row) : isFavoriteModel(model),
        } satisfies ModelPickerSearchableModel;
      };
      const agentPhrases = modelPickerAgentPhrases(
        new Set(candidates.map(({ model }) => model.instanceDisplayName)),
      );
      const scoreOf = (model: ModelPickerSearchableModel) =>
        scoreModelPickerSearch(model, searchQuery, agentPhrases) ?? Number.POSITIVE_INFINITY;
      // The query names the agent when it matches better there than on the agent the row runs
      // on; a gateway's name, which all its agents share, names none of them.
      const namesAgent = (candidate: (typeof candidates)[number]) => {
        const model = searchable(candidate);
        const { driverKind, instanceDisplayName } = candidate.row.model;
        return (
          scoreOf(model) <
          scoreOf({ ...model, driverKind, providerDisplayName: instanceDisplayName })
        );
      };
      addRows(
        rankModelPickerSearch(candidates, searchQuery, searchable, agentPhrases).flatMap(
          (candidate) => {
            const { row, model } = candidate;
            if (seen.has(row.variantsKey)) return [];
            seen.add(row.variantsKey);
            const variant =
              row.variants.find((v) => v.instanceId === model.instanceId) ?? row.model;
            // A hit on an agent that can't be picked runs where the tab would, unless the query
            // named that agent.
            const runs = !canPick(variant) && !namesAgent(candidate) ? row.model : variant;
            return [{ ...row, model: runs }];
          },
        ),
      );
      return { keys, mainRows, rowByKey, foldByKey, subProviderSectionByKey, vendorHeaderByKey };
    }
    const tabRows = rows.filter((row) => agentKeyOf(row.model.instanceId) === tab);
    // Favorites lead their own tab, not the whole list: a tab is who pays, and a favorite starred
    // on one sign-in is not one on another.
    addRows(tabRows.filter(isFavoriteRow));
    const unfavorited = tabRows.filter((row) => !isFavoriteRow(row));
    if (isGatewayAgentKey(tab)) {
      // A gateway's tab lists its models by maker; a long maker list shows its first few.
      const byMaker = new Map<string | null, ModelRow[]>();
      for (const row of unfavorited) {
        const maker = row.maker;
        byMaker.set(maker, [...(byMaker.get(maker) ?? []), row]);
      }
      const rank = (maker: string | null) => {
        if (maker === null) return -1;
        const leading = LEADING_MAKERS.indexOf(maker);
        return leading === -1 ? LEADING_MAKERS.length : leading;
      };
      const makers = [...byMaker.keys()].toSorted((a, b) => rank(a) - rank(b));
      for (const maker of makers) {
        const items = byMaker.get(maker)!;
        const name = maker === null ? null : subProviderDisplayName(maker);
        if (name !== null) {
          const headerKey = `${VENDOR_HEADER_KEY_PREFIX}${tab}\u0000${maker}`;
          vendorHeaderByKey.set(headerKey, name);
          keys.push(headerKey);
        }
        const current = items.filter((row) => row.model.isLegacy !== true);
        const kept = new Set(
          current.length > SOURCE_FOLD_ABOVE ? current.slice(0, SOURCE_FOLDED_ROWS) : current,
        );
        const folded = items.filter((row) => !kept.has(row) && keyOfRow(row) !== activeModelKey);
        const foldKey = `${VENDOR_FOLD_KEY_PREFIX}${tab}\u0000${maker ?? ""}`;
        const isExpanded = expandedVendorFolds.has(foldKey);
        addRows(isExpanded ? items : items.filter((row) => !folded.includes(row)));
        if (folded.length > 0) {
          const source = name ?? agents.find((agent) => agent.key === tab)?.name ?? "";
          foldByKey.set(foldKey, { isExpanded, source, hidden: folded.length });
          keys.push(foldKey);
        }
      }
      return { keys, mainRows, rowByKey, foldByKey, subProviderSectionByKey, vendorHeaderByKey };
    }
    const foldOtherSources =
      new Set(unfavorited.map((row) => row.model.instanceId)).size > SOURCES_ALL_OPEN;
    for (const instanceId of instanceOrder) {
      const items = unfavorited.filter((row) => row.model.instanceId === instanceId);
      if (items.length === 0) continue;
      const sourceKey = modelPickerLegacySectionKey(instanceId);
      const source = sourceLabels.get(instanceId)?.source ?? instanceId;
      const foldsWhole = foldOtherSources && instanceId !== props.activeInstanceId;
      if (foldsWhole) {
        const isExpanded = expandedLegacyInstances.has(instanceId);
        foldByKey.set(sourceKey, { isExpanded, source, hidden: items.length, whole: true });
        if (!isExpanded) {
          keys.push(sourceKey);
          continue;
        }
      }
      const subProviders = subProvidersByInstance.get(instanceId);
      if (subProviders) {
        const entry = instanceEntries.find((candidate) => candidate.instanceId === instanceId);
        const gatewayName = entry ? gatewayNameOfInstance(instanceId, entry.displayName) : null;
        const { ungrouped, groups } = groupModelsBySubProvider(
          items,
          subProviders,
          (row) => row.model.subProvider,
        );
        addRows(ungrouped);
        for (const { subProvider, models } of groups) {
          const key = modelPickerSubProviderSectionKey(instanceId, subProvider.name);
          const isExpanded = expandedSubProviderKeys.has(key);
          subProviderSectionByKey.set(key, {
            key,
            title: subProviderSectionTitle(subProvider.name, gatewayName),
            unavailableReason: subProvider.unavailableReason,
            models,
            isExpanded,
          });
          keys.push(key);
          if (isExpanded) addRows(models);
        }
        if (foldsWhole) keys.push(sourceKey);
        continue;
      }
      // Older models fold away, and so does the tail of a long list; the model in use stays.
      const current = items.filter((row) => row.model.isLegacy !== true);
      const kept = new Set(
        current.length > SOURCE_FOLD_ABOVE ? current.slice(0, SOURCE_FOLDED_ROWS) : current,
      );
      const folded = items.filter((row) => !kept.has(row) && keyOfRow(row) !== activeModelKey);
      const isExpanded = expandedLegacyInstances.has(instanceId);
      addRows(isExpanded ? items : items.filter((row) => !folded.includes(row)));
      // The toggle trails the list, so expanding it reveals more models above it.
      if (foldsWhole) keys.push(sourceKey);
      else if (folded.length > 0) {
        foldByKey.set(sourceKey, { isExpanded, source, hidden: folded.length });
        keys.push(sourceKey);
      }
    }
    return { keys, mainRows, rowByKey, foldByKey, subProviderSectionByKey, vendorHeaderByKey };
  };
  const layout = layoutOf(isSearching ? null : tabKey);
  const subProviderSectionByKey = layout.subProviderSectionByKey;

  const providerSetupEntries = isSearching
    ? []
    : setupCandidates.filter((entry) => isInTab(entry.instanceId));
  const missingAgentSources = isSearching
    ? []
    : missingAgentCandidates.filter((missing) => isInTab(missing.instanceId));
  // The open agent's list starts with what an update would add; search says it in one line.
  const tabUpdateRequiredEntries = isSearching
    ? []
    : updateRequiredEntries.filter((entry) => isInTab(entry.instanceId));
  const updateRequiredNotices = (isSearching ? instanceEntries : []).flatMap((entry) => {
    const notice = matchesLockedProvider(entry)
      ? formatProviderUpdateRequiredNotice(entry.snapshot, searchQuery, messages, locale)
      : null;
    return notice
      ? [
          {
            instanceId: entry.instanceId,
            notice,
            canUpdateInSettings: !providerUpdateChannelLags(entry.snapshot, searchQuery),
          },
        ]
      : [];
  });
  // Folded unless the user opened them, or no model is listed and they explain why.
  const noticesExpanded = noticesExpandedChoice ?? layout.keys.length === 0;
  const toggleNotices = () => {
    writeModelPickerSectionExpanded(
      props.environmentId,
      MODEL_PICKER_NOTICES_SECTION,
      !noticesExpanded,
    );
    setNoticesExpandedChoice(!noticesExpanded);
  };

  const modelJumpModelKeys = layout.mainRows
    .filter((row) => !getModelDisabledReason?.(row.model.instanceId, row.model.slug))
    .slice(0, MODEL_PICKER_JUMP_KEYBINDING_COMMANDS.length)
    .map(keyOfRow);
  const allItemKeys = ((): string[] => [
    ...layout.vendorHeaderByKey.keys(),
    ...[...layout.foldByKey.keys()].filter((key) => key.startsWith(VENDOR_FOLD_KEY_PREFIX)),
    ...flatModels.map((model) => modelPickerModelKey(model.instanceId, model.slug)),
    ...new Set(flatModels.map((model) => modelPickerLegacySectionKey(model.instanceId))),
    ...[...subProvidersByInstance].flatMap(([instanceId, subProviders]) =>
      subProviders.map((subProvider) =>
        modelPickerSubProviderSectionKey(instanceId, subProvider.name),
      ),
    ),
  ])();
  const filteredItemKeys = layout.keys;

  const modelJumpLabelByKey = modelJumpLabelsByKey(
    modelJumpModelKeys,
    keybindings,
    props.terminalOpen,
  );
  const badgedInstanceIds = new Set(
    instanceEntries
      .filter((entry) => shouldShowInstanceBadge(entry, instanceEntries))
      .map((entry) => entry.instanceId),
  );
  const badgeTextByInstanceId = new Map(
    instanceEntries
      .filter((entry) => badgedInstanceIds.has(entry.instanceId))
      .map(
        (entry) =>
          [entry.instanceId, resolveProviderInstanceInitials(entry, instanceEntries)] as const,
      ),
  );
  const modelListExtraData = {
    layout,
    expandedVariantsKey,
    badgedInstanceIds,
    badgeTextByInstanceId,
    favoritesSet,
    modelJumpLabelByKey,
    activeModelKey,
    selectedModelKeySet,
  };

  const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.repeat ||
      event.isComposing ||
      event.keyCode === 229 ||
      isCommandPaletteOpen(view)
    ) {
      return;
    }

    const command = resolveShortcutCommand(event, keybindings, {
      platform: navigator.platform,
      context: modelJumpShortcutContext,
    });
    const jumpIndex = modelPickerJumpIndexFromCommand(command ?? "");
    if (jumpIndex === null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();

    const targetModelKey = modelJumpModelKeys[jumpIndex];
    if (!targetModelKey) {
      return;
    }
    const model = parseModelPickerModelKey(targetModelKey);
    if (!model) {
      return;
    }
    const selectedSlug = handleModelSelect(model.slug, model.instanceId);
    if (selectedSlug === null) return;
    const name = flatModels.find(
      (item) => item.slug === selectedSlug && item.instanceId === model.instanceId,
    )?.name;
    announce(gt`Model: ${{ name: name ?? selectedSlug }}`, "model-picker");
  };

  // What a tab's list and notices take up, from the layout it renders with: rows and headings,
  // whose heights change at the `sm` breakpoint, and the rest in units.
  const tabSize = (tab: string) => {
    const { keys, vendorHeaderByKey, subProviderSectionByKey: sections } = layoutOf(tab);
    const inTab = (instanceId: ProviderInstanceId) => agentKeyOf(instanceId) === tab;
    const setups = setupCandidates.filter((entry) => inTab(entry.instanceId)).length;
    const signIn = libraosSignedOut && tab === LIBRAOS_GATEWAY_AGENT_KEY;
    const headings = keys.filter((key) => vendorHeaderByKey.has(key)).length;
    const sectionCount = keys.filter((key) => sections.has(key)).length;
    let units = sectionCount * SECTION_UNITS + Math.max(keys.length - 1, 0) * ROW_SEPARATOR_UNITS;
    for (const entry of updateRequiredEntries) {
      if (!inTab(entry.instanceId)) continue;
      units += UPDATE_NOTICE_UNITS + (entry.snapshot.updateRequiredModels?.length ?? 0) * ROW_UNITS;
    }
    const missing = missingAgentCandidates.filter((each) => inTab(each.instanceId)).length;
    // The setup notices fold into one row, open as they render in this tab.
    if (setups + missing > 0) {
      units += NOTICES_TOGGLE_UNITS;
      if (noticesExpandedChoice ?? keys.length === 0) {
        const listed = (setups > 0 ? 2 + setups * SETUP_ENTRY_UNITS : 0) + missing * NOTICE_UNITS;
        units += Math.min(NOTICES_MAX_UNITS, listed);
      }
    }
    if (setups === 0 && keys.length === 0 && !signIn) units += ROW_UNITS;
    if (signIn && signInHeight === null) units += SIGN_IN_UNITS;
    const px = signIn ? (signInHeight ?? 0) : 0;
    if (
      libraosNoModels !== null &&
      instanceEntries.some(
        (entry) => isLibraosGatewayInstanceId(entry.instanceId) && inTab(entry.instanceId),
      )
    ) {
      units += NOTICE_UNITS * 2;
    }
    return { rows: keys.length - headings - sectionCount, headings, units, px };
  };
  // One height for every tab, so pressing another in the rail never moves the popup's edge.
  const tabSizes = props.docked ? [] : agents.map((agent) => tabSize(agent.key));
  const pickerHeight = (row: number, heading: number) => {
    const tabs = tabSizes.map(
      (size) =>
        `calc(var(--spacing) * ${size.rows * row + size.headings * heading + size.units} + ${size.px}px)`,
    );
    return `min(calc(max(calc(var(--spacing) * ${ROW_UNITS}), ${tabs.join(", ")}) + var(--spacing) * ${LIST_CHROME_UNITS} + 2px), calc(var(--spacing) * ${LIST_MAX_UNITS}))`;
  };
  const selectAgent = (key: string, via: "pointer" | "keyboard") => {
    if (key !== tabKey) {
      setChosenAgentKey(key);
      void modelListRef.current?.scrollToOffset?.({ offset: 0, animated: false });
    }
    // A pointer goes back to typing; arrows keep moving through the rail.
    if (via === "pointer") searchInputRef.current?.focus({ preventScroll: true });
  };
  const describeAgent = (agent: ModelPickerAgent) =>
    idleAgentKeys.has(agent.key) ? gt`${{ agent: agent.name }}: not ready yet` : agent.name;
  // A gateway's tab mixes agents: each row's icon names the one that runs it, and pointing at a
  // row another agent could run offers that one too.
  const inGatewayTab = !isSearching && isGatewayAgentKey(tabKey);
  const showLibraosSignIn =
    libraosSignedOut && !isSearching && tabKey === LIBRAOS_GATEWAY_AGENT_KEY;
  const hasLibraosSignIn =
    libraosSignedOut && agents.some((agent) => agent.key === LIBRAOS_GATEWAY_AGENT_KEY);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the sign-in's wrapped height in the DOM, which every tab's height counts
  useLayoutEffect(() => {
    const element = signInRef.current;
    if (!hasLibraosSignIn || !element) return;
    const measure = () => setSignInHeight(element.offsetHeight);
    measure();
    return observeResize(element, measure);
  }, [hasLibraosSignIn]);
  const tabHasLibraosSource = instanceEntries.some(
    (entry) => isLibraosGatewayInstanceId(entry.instanceId) && isInTab(entry.instanceId),
  );

  return (
    // One provider, so moving between agent icons does not repeat the hover delay.
    <TooltipProvider>
      <WindowKeyDownListener onKeyDown={onWindowKeyDown} />
      <div
        ref={pickerContentRef}
        className={cn(
          "relative flex w-screen max-w-110 flex-col overflow-hidden",
          props.docked
            ? "h-80 min-h-0 shrink"
            : "h-(--model-picker-height) max-h-86.5 sm:h-(--model-picker-height-sm)",
        )}
        // Docked, the popup sets the height; a minimum here would overflow short windows.
        style={
          props.docked
            ? undefined
            : isSearching
              ? { height: searchHeight }
              : ({
                  "--model-picker-height": pickerHeight(ROW_UNITS + 1, HEADING_UNITS + 1),
                  "--model-picker-height-sm": pickerHeight(ROW_UNITS, HEADING_UNITS),
                } as CSSProperties)
        }
        data-model-picker-content="true"
      >
        <Combobox<string, boolean>
          inline
          items={allItemKeys}
          filteredItems={filteredItemKeys}
          inputValue={searchQuery}
          filter={null}
          autoHighlight
          open
          virtualized
          multiple={onToggleModel !== undefined}
          value={onToggleModel ? [...selectedModelKeySet] : activeModelKey}
          onItemHighlighted={(modelKey, eventDetails) => {
            highlightedModelKeyRef.current = typeof modelKey === "string" ? modelKey : null;
            if (eventDetails.reason === "keyboard" && eventDetails.index >= 0) {
              void modelListRef.current?.scrollIndexIntoView?.({
                index: eventDetails.index,
                animated: false,
              });
            }
          }}
          onValueChange={(value, details) => {
            const modelKey = Array.isArray(value)
              ? (value.find((key) => !selectedModelKeySet.has(key)) ??
                [...selectedModelKeySet].find((key) => !value.includes(key)))
              : value;
            if (typeof modelKey !== "string") {
              return;
            }
            const legacyInstanceId = parseModelPickerLegacySectionKey(modelKey);
            if (legacyInstanceId) {
              toggleLegacySection(legacyInstanceId);
              return;
            }
            if (modelKey.startsWith(VENDOR_FOLD_KEY_PREFIX)) {
              toggleVendorFold(modelKey);
              return;
            }
            if (subProviderSectionByKey.has(modelKey)) {
              toggleSubProviderSection(modelKey);
              return;
            }
            const model = parseModelPickerModelKey(modelKey);
            if (model) {
              handleModelSelect(
                model.slug,
                model.instanceId,
                "shiftKey" in details.event && details.event.shiftKey === true,
              );
            }
          }}
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <ComboboxSearchInput
              ref={searchInputRef}
              variant="bar"
              placeholder={gt`Search all models and agents...`}
              value={searchQuery}
              onChange={(e) => {
                if (!isSearching) setSearchHeight(pickerContentRef.current?.offsetHeight ?? 0);
                setSearchQuery(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  (e as typeof e & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
                  e.stopPropagation();
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  onRequestClose?.();
                  return;
                }
                if (
                  e.key === "ArrowLeft" &&
                  !e.altKey &&
                  !e.ctrlKey &&
                  !e.metaKey &&
                  !e.shiftKey &&
                  e.currentTarget.selectionStart === 0 &&
                  e.currentTarget.selectionEnd === 0 &&
                  agents.length > 0
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  // Left from the start of the search moves into the rail, onto the open agent.
                  const rail = railRef.current;
                  (
                    rail?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
                    rail?.querySelector<HTMLElement>("button")
                  )?.focus();
                  return;
                }
                if (e.key === "Enter" && highlightedModelKeyRef.current) {
                  (e as typeof e & { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
                  e.preventDefault();
                  e.stopPropagation();
                  const legacyInstanceId = parseModelPickerLegacySectionKey(
                    highlightedModelKeyRef.current,
                  );
                  if (legacyInstanceId) {
                    toggleLegacySection(legacyInstanceId);
                    return;
                  }
                  if (highlightedModelKeyRef.current.startsWith(VENDOR_FOLD_KEY_PREFIX)) {
                    toggleVendorFold(highlightedModelKeyRef.current);
                    return;
                  }
                  if (subProviderSectionByKey.has(highlightedModelKeyRef.current)) {
                    toggleSubProviderSection(highlightedModelKeyRef.current);
                    return;
                  }
                  const model = parseModelPickerModelKey(highlightedModelKeyRef.current);
                  if (model) {
                    handleModelSelect(model.slug, model.instanceId, e.shiftKey);
                  }
                  return;
                }
                e.stopPropagation();
              }}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            />

            <div className="flex min-h-0 flex-1">
              {agents.length > 0 ? (
                <ModelPickerAgentRail
                  railRef={railRef}
                  agents={agents}
                  selectedKey={isSearching ? null : tabKey}
                  idleKeys={idleAgentKeys}
                  describe={describeAgent}
                  onSelect={(key, via) => {
                    if (isSearching) setSearchQuery("");
                    selectAgent(key, via);
                  }}
                  onLeave={() => searchInputRef.current?.focus({ preventScroll: true })}
                />
              ) : null}
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
                {tabUpdateRequiredEntries.length > 0 ? (
                  // Several sign-ins' notices scroll, so the models that run keep their room below.
                  <div className="min-h-0 shrink overflow-y-auto">
                    {tabUpdateRequiredEntries.map((entry) => (
                      <ModelPickerUpdateNotice
                        key={entry.instanceId}
                        environmentId={props.environmentId}
                        source={entry.snapshot}
                        onRequestClose={onRequestClose}
                      />
                    ))}
                  </div>
                ) : null}
                <ModelPickerList
                  listRef={modelListRef}
                  itemKeys={filteredItemKeys}
                  extraData={modelListExtraData}
                  renderItem={({ item: modelKey, index }) => {
                    const fold = layout.foldByKey.get(modelKey);
                    if (fold) {
                      return (
                        <ComboboxItem
                          hideIndicator
                          index={index}
                          value={modelKey}
                          aria-expanded={fold.isExpanded}
                          variant="flush"
                          className="group w-full cursor-pointer"
                        >
                          <span className="text-sm leading-snug text-muted-foreground group-hover:text-foreground group-data-highlighted:text-foreground">
                            {fold.isExpanded
                              ? gt`Show fewer ${{ source: fold.source }} models`
                              : fold.whole
                                ? gt`${{ source: fold.source }}: ${{ count: fold.hidden }} models`
                                : gt`Show ${{ count: fold.hidden }} more ${{ source: fold.source }} models`}
                          </span>
                        </ComboboxItem>
                      );
                    }
<<<<<<< HEAD
                    const vendorHeader = layout.vendorHeaderByKey.get(modelKey);
                    if (vendorHeader !== undefined) {
                      return (
                        <ComboboxItem
                          hideIndicator
                          disabled
                          index={index}
                          value={modelKey}
                          variant="heading"
                          data-model-picker-maker={vendorHeader}
                          className="w-full"
                        >
                          {vendorHeader}
                        </ComboboxItem>
                      );
                    }
                    const subProviderSection = subProviderSectionByKey.get(modelKey);
                    if (subProviderSection) {
                      const unavailable = subProviderSection.unavailableReason !== undefined;
                      return (
                        <ComboboxItem
                          hideIndicator
                          index={index}
                          value={modelKey}
                          disabled={unavailable}
                          aria-expanded={unavailable ? undefined : subProviderSection.isExpanded}
                          variant="flush"
                          className="group w-full cursor-pointer"
                        >
                          <div className="min-w-0 flex-1 text-left">
                            <div className="flex min-w-0 items-center gap-2">
                              <div className="min-w-0 truncate text-sm font-normal leading-snug">
                                {subProviderSection.title}
                              </div>
                              {unavailable ? (
                                <Badge variant="outline" size="sm">
                                  {gt({ context: "backend cannot be used right now" })`Unavailable`}
                                </Badge>
                              ) : null}
                            </div>
                            <div className="mt-1 text-xs font-normal leading-snug text-muted-foreground">
                              {subProviderSection.unavailableReason ??
                                gt`${plural(
                                  { count: subProviderSection.models.length },
                                  {
                                    one: part`${{ count: subProviderSection.models.length }} model`,
                                    other: part`${{ count: subProviderSection.models.length }} models`,
                                  },
                                )}`}
                            </div>
                          </div>
                          {unavailable ? null : (
                            <ChevronRightIcon
                              className={cn(
                                "size-4 shrink-0 transition-transform",
                                subProviderSection.isExpanded && "rotate-90",
                              )}
                            />
                          )}
                        </ComboboxItem>
                      );
                    }
                    const listed = layout.rowByKey.get(modelKey);
                    if (!listed) {
                      return null;
                    }
                    const { row, model, isVariant } = listed;
                    const sourceColorOf = (variant: ModelPickerItem) =>
                      variant.instanceAccentColor ?? barColor(variant.driverKind);
                    const disabledReasonOf = (variant: ModelPickerItem) =>
                      getModelDisabledReason?.(variant.instanceId, variant.slug) ??
                      needsAgentReason(variant) ??
                      (noLibraosModels(variant.instanceId)
                        ? gt({ context: "a model the account in use can't use" })`Unavailable`
                        : null);
                    const disabledReason = disabledReasonOf(model);
                    const labelOf = (variant: ModelPickerItem) => {
                      const missing = missingAgentByInstanceId.get(variant.instanceId);
                      if (missing)
                        return inGatewayTab
                          ? gt`${{ agent: missing.agent }} · not installed`
                          : gt`${{ source: missing.source }} · needs ${{ agent: missing.agent }}`;
                      const labels = sourceLabels.get(variant.instanceId);
                      return (
                        (inGatewayTab ? labels?.agent : undefined) ??
                        labels?.variant ??
                        variant.instanceDisplayName
                      );
                    };
                    return (
                      <ModelListRow
                        key={modelKey}
                        index={index}
                        slug={model.slug}
                        name={model.name}
                        // opencode and Pi name the gateway there; search names the model's maker.
                        subProvider={
                          row.inGateway && model.subProvider
                            ? (row.maker ?? undefined)
                            : model.subProvider
                        }
                        instanceId={model.instanceId}
                        driverKind={model.driverKind}
                        providerDisplayName={model.instanceDisplayName}
                        providerAccentColor={model.instanceAccentColor}
                        acpRegistryAgentId={model.acpRegistryAgentId}
                        acpRegistryIconUrl={model.acpRegistryIconUrl}
                        showProviderIcon={isSearching}
                        showSource={
                          inGatewayTab
                            ? isVariant || row.variants.length > 1
                            : (sourceCountByAgent.get(agentKeyOf(model.instanceId)) ?? 0) > 1
                        }
                        sourceAtRest={!inGatewayTab || isVariant}
                        agentAtRest={inGatewayTab && !isVariant}
                        alwaysShowBilling={inGatewayTab}
                        showMaker={!inGatewayTab}
                        sourceLabel={
                          (inGatewayTab
                            ? undefined
                            : sourceLabels.get(model.instanceId)?.besideBadge) ??
                          (inGatewayTab || isVariant || row.variants.length > 1
                            ? labelOf(model)
                            : (sourceLabels.get(model.instanceId)?.source ??
                              model.instanceDisplayName))
                        }
                        sourceColor={sourceColorOf(model)}
                        relayHost={relayHostByInstanceId.get(model.instanceId)}
                        billingRoute={billingRouteByInstanceId.get(model.instanceId)}
                        subscriptionName={subscriptionNameByInstanceId.get(model.instanceId)}
                        billedThroughLibraos={gatewaySourceIds.has(model.instanceId)}
                        sources={
                          !isVariant && row.variants.length > 1
                            ? row.variants.map((variant) => ({
                                instanceId: variant.instanceId,
                                slug: variant.slug,
                                label: labelOf(variant),
                                color: sourceColorOf(variant),
                                disabledReason: disabledReasonOf(variant),
                                ...(row.inGateway
                                  ? {
                                      agent: {
                                        driverKind: variant.driverKind,
                                        displayName: variant.instanceDisplayName,
                                      },
                                    }
                                  : {}),
                              }))
                            : undefined
                        }
                        onPickSource={pickSource}
                        isVariant={isVariant}
                        {...(!isVariant && row.variants.length > 1
                          ? {
                              variantsExpanded: expandedVariantsKey === row.variantsKey,
                              onToggleVariants: () =>
                                setExpandedVariantsKey((current) =>
                                  current === row.variantsKey ? null : row.variantsKey,
                                ),
                            }
                          : {})}
                        isFavorite={isVariant ? isFavoriteModel(model) : isFavoriteRow(row)}
                        isSelected={
                          selectedModelKeys !== undefined
                            ? selectedModelKeySet.has(modelKey)
                            : modelKey === activeModelKey
                        }
                        showInstanceBadge={badgedInstanceIds.has(model.instanceId)}
                        providerBadgeText={badgeTextByInstanceId.get(model.instanceId)}
                        showNewBadge={model.badge === "new"}
                        unavailable={model.isUnavailable === true}
                        jumpLabel={isVariant ? null : (modelJumpLabelByKey.get(modelKey) ?? null)}
                        disabledReason={disabledReason}
                        onToggleFavorite={
                          !isVariant && row.inGateway && row.listed.length > 1
                            ? toggleRowFavorite(row)
                            : toggleFavorite
                        }
                      />
                    );
                  }}
                />
                {hasLibraosSignIn ? (
                  // Laid out, unseen, on the other tabs too: its height in this language and width
                  // sizes the popup, so the Gateway's tab opens to the same edge, the action whole.
                  <div
                    className={cn(
                      "min-h-0 overflow-y-auto",
                      !showLibraosSignIn && "invisible absolute inset-x-0 top-0",
                    )}
                  >
                    <div ref={signInRef} className="p-2">
                      <LibraosAccountNeeded
                        environmentId={props.environmentId}
                        reason={
                          <T>
                            Sign in to use Claude, GPT, Gemini and more through LibraOS Gateway,
                            billed to your LibraOS plan or credits.
                          </T>
                        }
                      />
                    </div>
                  </div>
                ) : null}
                <ModelPickerProviderNotices
                  environmentId={props.environmentId}
                  setupEntries={providerSetupEntries}
                  missingAgentSources={missingAgentSources}
                  updateRequiredNotices={updateRequiredNotices}
                  emptyLabel={
                    showLibraosSignIn
                      ? ""
                      : workspaceModelsScanning
                        ? gt`Searching project models...`
                        : gt`No models found`
                  }
                  onRequestClose={onRequestClose}
                  onOpenProviderSetup={onOpenProviderSetup}
                  expanded={noticesExpanded}
                  onToggleExpanded={toggleNotices}
                />
                {libraosNoModels !== null && tabHasLibraosSource ? (
                  <LibraosNoModelsNotice
                    kind={libraosNoModels.kind}
                    team={libraosNoModels.team}
                    onRequestClose={onRequestClose}
=======
                    favoriteStarOnHover={selectedInstanceId === "favorites" && !isSearching}
                    showInstanceBadge={badgedInstanceIds.has(model.instanceId)}
                    providerBadgeText={badgeTextByInstanceId.get(model.instanceId)}
                    showNewBadge={model.badge === "new"}
                    unavailable={model.isUnavailable === true}
                    notice={model.notice}
                    jumpLabel={modelJumpLabelByKey.get(modelKey) ?? null}
                    disabledReason={disabledReason}
                    onToggleFavorite={toggleFavorite}
>>>>>>> upstream/main
                  />
                ) : null}
                {props.listFooter}
              </div>
            </div>
          </div>
        </Combobox>
      </div>
    </TooltipProvider>
  );
});
