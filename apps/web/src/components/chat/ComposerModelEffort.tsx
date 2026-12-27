import {
  buildTraitsTriggerDisplay,
  getDescriptorStringValue,
  isReasoningControl,
  providerOptionDescription,
  selectableProviderOptionChoices,
  serviceTierSpeed,
} from "@t3tools/client-runtime/model-traits";
import type { ProviderBillingRoute } from "@t3tools/client-runtime/providerSubProviders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { EffortDisplay } from "@t3tools/contracts/settings";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import { mSource, msg, type Msg, useGT, useMessages } from "gt-react";
import { ChevronDownIcon, WorkflowIcon } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import type { MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { Toggle } from "../ui/toggle";
import type { ComposerControlSize } from "./ComposerControl";
import { ComposerPermissionsSection, type RuntimeModeOption } from "./ComposerFooterControls";
import { composerFloatingLayerProps, focusCheckedPermission } from "./composerEventScope";
import { EffortGlyph, FastBolt, resolveEffortGlyph } from "./EffortGlyph";
import {
  getTraitsSectionVisibility,
  type TraitsSelectionInput,
  ULTRATHINK_IN_BODY_NOTE,
  useTraitsSelection,
} from "./TraitsPicker";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { type BillingProvider, useModelBilling } from "../agentd/ModelBillingLine";
import { ModelPickerEffortSlider } from "../agentd/ModelPickerEffortSlider";

type SelectDescriptor = Extract<ProviderOptionDescriptor, { type: "select" }>;
type BooleanDescriptor = Extract<ProviderOptionDescriptor, { type: "boolean" }>;

/** Service tiers, Claude's Fast mode, and Ultracode sit at the footer's end, apart from the rest. */
function splitSpeed(
  selects: ReadonlyArray<SelectDescriptor>,
  toggles: ReadonlyArray<BooleanDescriptor>,
) {
  const speedSelect = selects.find((descriptor) => descriptor.id === "serviceTier") ?? null;
  const fastToggle = toggles.find((descriptor) => descriptor.id === "fastMode") ?? null;
  const ultracodeToggle = toggles.find((descriptor) => descriptor.id === "ultracode") ?? null;
  return {
    speedSelect,
    fastToggle,
    ultracodeToggle,
    columnSelects: selects.filter((descriptor) => descriptor !== speedSelect),
    columnToggles: toggles.filter(
      (descriptor) => descriptor !== fastToggle && descriptor !== ultracodeToggle,
    ),
  };
}

type FooterControl =
  | { kind: "select"; descriptor: SelectDescriptor }
  | { kind: "boolean"; descriptor: BooleanDescriptor };

/** The model's reasoning control leads the footer; other options, such as a session mode, follow. */
function footerControls(
  selects: ReadonlyArray<SelectDescriptor>,
  toggles: ReadonlyArray<BooleanDescriptor>,
) {
  const { columnSelects, columnToggles } = splitSpeed(selects, toggles);
  const controls: ReadonlyArray<FooterControl> = [
    ...columnSelects.map((descriptor) => ({ kind: "select" as const, descriptor })),
    ...columnToggles.map((descriptor) => ({ kind: "boolean" as const, descriptor })),
  ];
  const effort = controls.find((control) => isReasoningControl(control.descriptor)) ?? null;
  return { effort, others: controls.filter((control) => control !== effort) };
}

const SHORT_EFFORT_LABELS: Readonly<Record<string, string | Msg>> = {
  minimal: msg({ context: "short label for the minimal reasoning effort level" })`Min`,
  medium: msg({ context: "short label for the medium reasoning effort level" })`Med`,
  xhigh: msg({ context: "short label for the extra high reasoning effort level" })`XHigh`,
};

/** A level's name short enough for the trigger and the footer: "Med" for Medium. */
function shortEffortLabel(
  level: { readonly id: string; readonly label: string },
  resolve: MessageResolver,
): string {
  const short = SHORT_EFFORT_LABELS[level.id];
  return short ? resolve(short) : level.label;
}

// Reasoning levels by strength; agents list them in either order.
const EFFORT_RANK: ReadonlyMap<string, number> = new Map(
  [["none", "off"], ["minimal"], ["low"], ["medium"], ["high"], ["xhigh"], ["max"]].flatMap(
    (ids, rank) => ids.map((id) => [id, rank] as const),
  ),
);

/** Levels weakest first: the known ones by rank, each other one where the agent listed it. */
function effortLevelsInOrder<T extends { readonly id: string }>(
  choices: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const rank = (choice: T) => EFFORT_RANK.get(choice.id.toLowerCase());
  const known = choices
    .filter((choice) => rank(choice) !== undefined)
    .toSorted((a, b) => rank(a)! - rank(b)!);
  let next = 0;
  return choices.map((choice) => (rank(choice) === undefined ? choice : known[next++]!));
}

/**
 * What the model trigger shows after the model name: the effort word (or bars, per the
 * Appearance setting), a bolt for Fast, a workflow icon for Ultracode, and other traits such as a
 * context window.
 */
export function describeComposerEffort(
  traits: TraitsSelectionInput | null,
  effortDisplay: EffortDisplay,
  size: ComposerControlSize,
  resolve: MessageResolver = mSource,
): { suffix: ReactNode; detail: string | null } {
  if (!traits) return { suffix: null, detail: null };
  const visibility = getTraitsSectionVisibility({ ...traits, resolve });
  if (!visibility.hasAnyControls) return { suffix: null, detail: null };
  const modelSelection =
    traits.instanceId && traits.model
      ? { instanceId: traits.instanceId, model: traits.model, options: traits.modelOptions ?? [] }
      : null;
  const primary = visibility.primarySelectDescriptor;
  const display = buildTraitsTriggerDisplay(
    {
      descriptors: visibility.descriptors,
      primarySelectDescriptorId: primary?.id ?? null,
      ultrathinkPromptControlled: visibility.ultrathinkPromptControlled,
      modelSelection,
      reportedModelSelection: traits.reportedModelSelection,
    },
    resolve,
  );
  // The same reasoning control the footer shows, wherever the agent put it among its options.
  const reasoning =
    footerControls(visibility.selectDescriptors, visibility.booleanDescriptors).effort
      ?.descriptor ?? null;
  const ultrathink = visibility.ultrathinkPromptControlled && reasoning === primary;
  const glyph =
    reasoning?.type === "select"
      ? resolveEffortGlyph(
          reasoning,
          ultrathink
            ? "ultrathink"
            : getDescriptorStringValue(reasoning, modelSelection, traits.reportedModelSelection),
        )
      : null;
  // Workflow levels such as Ultracode always show their name; the setting names every level.
  const word = glyph
    ? (glyph.special ??
      (effortDisplay === "label" && reasoning?.type === "select"
        ? shortEffortLabel(
            {
              id:
                getDescriptorStringValue(
                  reasoning,
                  modelSelection,
                  traits.reportedModelSelection,
                ) ?? "",
              label: glyph.label,
            },
            resolve,
          )
        : null))
    : !reasoning
      ? null
      : reasoning.type === "boolean"
        ? reasoning.currentValue === true
          ? resolve(msg`${{ option: reasoning.label }} On`)
          : resolve(msg`${{ option: reasoning.label }} Off`)
        : ultrathink
          ? "Ultrathink"
          : (getProviderOptionCurrentLabel(
              reasoning,
              modelSelection,
              traits.reportedModelSelection,
            ) ?? (reasoning.id === "thinking" ? reasoning.label : null));
  // Agent options such as modes live in the picker; the trigger adds only the context window.
  const contextWindow =
    visibility.contextWindowDescriptor &&
    getProviderOptionCurrentLabel(
      visibility.contextWindowDescriptor,
      modelSelection,
      traits.reportedModelSelection,
    );
  if (!word && !glyph && !display.speedIcon && !display.ultracode && !contextWindow)
    return { suffix: null, detail: display.label };
  return {
    detail: display.label,
    suffix: (
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5 text-muted-foreground group-hover/model-trigger:text-foreground group-data-pressed/model-trigger:text-foreground group-data-popup-open/model-trigger:text-foreground",
          // A word space after the model name: the regular trigger's gap is wider than one.
          size === "sm" && "-ms-0.5",
        )}
      >
        {word ? (
          <span data-composer-control-label className="max-w-24 truncate">
            {word}
          </span>
        ) : glyph ? (
          <EffortGlyph count={glyph.count} filled={glyph.filled} size={size} />
        ) : null}
        {display.speedIcon ? <FastBolt ultra={display.speedIcon === "ultrafast"} /> : null}
        {display.ultracode ? (
          <WorkflowIcon aria-hidden="true" data-composer-control-icon className="size-3" />
        ) : null}
        {contextWindow ? (
          <span
            // A label, so icon-only footers drop it; compacted rows drop it before the model.
            data-composer-control-label
            data-composer-secondary-trait
            className="max-w-24 truncate text-xs"
          >
            {contextWindow}
          </span>
        ) : null}
      </span>
    ),
  };
}

type TraitsSelection = ReturnType<typeof useTraitsSelection>;

/** The reasoning levels as a slider, named by the level in use. */
function EffortSliderControl(props: { descriptor: SelectDescriptor; traits: TraitsSelection }) {
  const messages = useMessages();
  const { descriptor, traits } = props;
  const levels = effortLevelsInOrder(selectableProviderOptionChoices(descriptor));
  const value = traits.selectValue(descriptor);
  const index = levels.findIndex((level) => level.id === value);
  const current = levels[index];
  const ultrathink = value === "ultrathink";
  const valueText = current
    ? shortEffortLabel(current, messages)
    : ultrathink
      ? "Ultrathink"
      : (descriptor.options.find((option) => option.id === value)?.label ?? value);
  const locked =
    descriptor.id === traits.primarySelectDescriptor?.id && traits.ultrathinkInBodyText;
  if (levels.length < 2) return null;
  return (
    // The label and its slider wrap as one, and the slider gives way before the chips wrap.
    <div className="flex min-w-40 flex-[1_1_10rem] items-center gap-2">
      <span className="min-w-9 shrink-0 font-medium text-sm" aria-hidden="true">
        {valueText}
      </span>
      <ModelPickerEffortSlider
        levels={levels.map((level) => ({
          id: level.id,
          description: providerOptionDescription(level.description, messages),
        }))}
        // An Ultrathink prompt goes past the levels, so it shows at the top; another value the
        // slider does not offer selects no level.
        index={index}
        pastLast={!current && ultrathink}
        valueText={valueText}
        label={descriptor.label}
        disabledReason={locked ? messages(ULTRATHINK_IN_BODY_NOTE) : null}
        onChange={(next) => {
          const level = levels[next];
          if (level) traits.changeSelect(descriptor, level.id);
        }}
      />
    </div>
  );
}

const CHIP =
  "flex h-6 max-w-36 shrink-0 cursor-pointer items-center gap-1 rounded-md border border-input bg-background px-2 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-accent dark:bg-input/32";

/**
 * A choice beside the effort, such as an agent's session mode: a chip that names the current
 * choice and opens the rest above the footer.
 */
function OptionMenuChip(props: {
  descriptor: SelectDescriptor;
  traits: TraitsSelection;
  /** Draws Fast's bolt on a service tier menu. */
  icon?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { descriptor, traits } = props;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const choices = selectableProviderOptionChoices(descriptor);
  const value = traits.selectValue(descriptor);
  const current = choices.find((choice) => choice.id === value)?.label ?? "";
  return (
    <Menu
      open={open}
      // A modal menu would cover the picker, so the next click there would only close it.
      modal={false}
      onOpenChange={setOpen}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) return;
        const checked = popupRef.current?.querySelector<HTMLElement>(
          '[role="menuitemradio"][aria-checked="true"]',
        );
        checked?.focus({ preventScroll: true });
        checked?.scrollIntoView({ block: "nearest" });
      }}
    >
      <MenuTrigger
        render={
          <button
            ref={triggerRef}
            type="button"
            data-effort-row
            aria-label={`${descriptor.label}: ${current}`}
            className={CHIP}
          />
        }
      >
        {props.icon}
        <span className="truncate">{current}</span>
        <ChevronDownIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup
        ref={popupRef}
        side="top"
        align="start"
        className="max-w-72"
        data-model-picker-option-menu
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when a shortcut moves focus programmatically.
          // Check the positioner, not the popup, so Tab through its focus guards still works.
          const container = event.currentTarget.parentElement ?? event.currentTarget;
          if (
            event.relatedTarget instanceof Node &&
            !container.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setOpen(false);
          }
        }}
      >
        <MenuRadioGroup
          aria-label={descriptor.label}
          value={value}
          onValueChange={(next: string) => {
            if (next !== value) traits.changeSelect(descriptor, next);
          }}
        >
          {choices.map((choice) => (
            <MenuRadioItem key={choice.id} value={choice.id} closeOnClick>
              <span className="flex items-center gap-3">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span dir="auto" className="truncate">
                    {choice.label}
                  </span>
                  {choice.description ? (
                    <span dir="auto" className="line-clamp-2 text-muted-foreground text-xs">
                      {providerOptionDescription(choice.description, messages)}
                    </span>
                  ) : null}
                </span>
                {choice.isDefault ? (
                  <span className="text-muted-foreground/70 text-xs">
                    {gt({ context: "marks the default option" })`Default`}
                  </span>
                ) : null}
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** A two-state option toggles in place; a menu would add a click for nothing. */
function OptionToggle(props: {
  pressed: boolean;
  label: string;
  icon?: ReactNode;
  description?: string | undefined;
  onPressedChange: (pressed: boolean) => void;
}) {
  const toggle = (
    <Toggle
      variant="outline"
      size="segmented"
      pressed={props.pressed}
      onPressedChange={props.onPressedChange}
      data-effort-row
    >
      {props.icon}
      {props.label}
    </Toggle>
  );
  if (!props.description) return toggle;
  return <SharedTooltipTrigger render={toggle} label={props.description} className="max-w-64" />;
}

/** What Standard and Fast cost depends on who pays: a quota, a plan allowance or each token. */
function speedDescription(
  speed: string,
  route: ProviderBillingRoute | null,
  gt: ReturnType<typeof useGT>,
): string | undefined {
  if (speed === "Standard") {
    if (route === "subscription")
      return gt`Normal speed. Uses your subscription's quota at the usual rate. The default.`;
    if (route === "plan")
      return gt`Normal speed. Uses your LibraOS plan allowance at the usual rate. The default.`;
    if (route === "metered") return gt`Normal speed and price. The default.`;
    return gt`Normal speed. The default.`;
  }
  if (speed === "Fast") {
    if (route === "subscription")
      return gt`Same model with faster output. Uses your subscription's quota faster.`;
    if (route === "plan")
      return gt`Same model with faster output. Uses your LibraOS plan allowance faster.`;
    if (route === "metered") return gt`Same model with faster output, at a higher price per token.`;
    return gt`Same model with faster output. Costs more than Standard.`;
  }
  return undefined;
}

/** Fast as a toggle when the model has one other speed; a service tier with more is a menu. */
function SpeedControl(props: {
  traits: TraitsSelection;
  billingRoute: ProviderBillingRoute | null;
}) {
  const gt = useGT();
  const { traits } = props;
  const { speedSelect, fastToggle } = splitSpeed(
    traits.selectDescriptors,
    traits.booleanDescriptors,
  );
  const label = gt({ context: "response speed" })`Fast`;
  if (speedSelect) {
    const choices = selectableProviderOptionChoices(speedSelect);
    if (choices.length < 2) return null;
    // By id: a configured Fast is the tier the server marks as default, and it is still Fast.
    const fast = choices.find((choice) => serviceTierSpeed(choice) !== null);
    const standard = choices.find((choice) => serviceTierSpeed(choice) === null);
    if (choices.length > 2 || !fast || !standard) {
      const value = traits.selectValue(speedSelect);
      const speed = serviceTierSpeed(choices.find((choice) => choice.id === value));
      return (
        <OptionMenuChip
          descriptor={speedSelect}
          traits={traits}
          icon={speed ? <FastBolt ultra={speed === "ultrafast"} /> : null}
        />
      );
    }
    return (
      <OptionToggle
        pressed={traits.selectValue(speedSelect) === fast.id}
        label={fast.label}
        icon={<FastBolt ultra={serviceTierSpeed(fast) === "ultrafast"} />}
        description={fast.description ?? speedDescription(fast.label, props.billingRoute, gt)}
        onPressedChange={(pressed) =>
          traits.changeSelect(speedSelect, pressed ? fast.id : standard.id)
        }
      />
    );
  }
  if (!fastToggle) return null;
  return (
    <OptionToggle
      pressed={fastToggle.currentValue === true}
      label={label}
      icon={<FastBolt ultra={false} />}
      description={speedDescription("Fast", props.billingRoute, gt)}
      onPressedChange={(pressed) => traits.changeBoolean(fastToggle.id, pressed)}
    />
  );
}

/**
 * The selected model's controls: effort first and its other options, then Ultracode, Fast and
 * `trailing` (permissions), which wrap to a row of their own when the footer is narrow.
 */
function FooterTraits(props: {
  traits: TraitsSelectionInput;
  billingRoute: ProviderBillingRoute | null;
  trailing: ReactNode;
}) {
  const gt = useGT();
  const traits = useTraitsSelection(props.traits);
  if (traits.modelIsUnavailable) {
    // Nothing can change on a model that is gone; its last values still say what ran.
    return (
      <>
        <div
          data-model-picker-unavailable-traits
          className="flex min-w-0 flex-[1_1_10rem] flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground text-xs"
        >
          {traits.descriptors.map((descriptor) => {
            const value = traits.currentLabel(descriptor);
            return value ? (
              <span key={descriptor.id} className="min-w-0 truncate">
                {gt({ context: "a model option and its value, read-only" })`${{
                  option: descriptor.label,
                }}: ${{ value }}`}
              </span>
            ) : null;
          })}
        </div>
        <div className="ms-auto flex shrink-0 items-center">{props.trailing}</div>
      </>
    );
  }
  const { effort, others } = footerControls(traits.selectDescriptors, traits.booleanDescriptors);
  const { ultracodeToggle } = splitSpeed(traits.selectDescriptors, traits.booleanDescriptors);
  const chips = [...(effort && effort.kind === "boolean" ? [effort] : []), ...others];
  return (
    <>
      <div className="flex min-w-0 flex-[1_1_10rem] flex-wrap items-center gap-2">
        {effort?.kind === "select" ? (
          <EffortSliderControl descriptor={effort.descriptor} traits={traits} />
        ) : null}
        {chips.map((control) =>
          control.kind === "boolean" ? (
            <OptionToggle
              key={control.descriptor.id}
              pressed={control.descriptor.currentValue === true}
              label={control.descriptor.label}
              onPressedChange={(pressed) => traits.changeBoolean(control.descriptor.id, pressed)}
            />
          ) : (
            <OptionMenuChip
              key={control.descriptor.id}
              descriptor={control.descriptor}
              traits={traits}
            />
          ),
        )}
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {ultracodeToggle ? (
          <OptionToggle
            pressed={ultracodeToggle.currentValue === true}
            label={ultracodeToggle.label}
            icon={<WorkflowIcon aria-hidden="true" className="size-3" />}
            description={gt`Lets the agent split the task, run subagents in parallel and verify their results. Uses many times the tokens.`}
            onPressedChange={(pressed) => traits.changeBoolean(ultracodeToggle.id, pressed)}
          />
        ) : null}
        <SpeedControl traits={traits} billingRoute={props.billingRoute} />
        {props.trailing}
      </div>
    </>
  );
}

/**
 * Permissions change rarely, so the footer shows the mode's icon and nests the choice in a menu.
 * While the mode is the default, this is the only place to change it.
 */
function PermissionsMenu(props: {
  runtimeMode: RuntimeMode;
  options: ReadonlyArray<RuntimeModeOption>;
  onChange: (mode: RuntimeMode) => void;
}) {
  const gt = useGT();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const current = props.options.find((option) => option.mode === props.runtimeMode);
  if (!current) return null;
  const CurrentIcon = current.icon;
  const label = gt`Permissions: ${{ mode: current.label }}`;
  return (
    <Menu
      open={menuOpen}
      onOpenChange={setMenuOpen}
      onOpenChangeComplete={(open) => {
        if (open) focusCheckedPermission(triggerRef.current);
      }}
    >
      <SharedTooltipTrigger
        label={label}
        render={
          <MenuTrigger
            render={
              <button
                ref={triggerRef}
                type="button"
                data-composer-permissions-trigger
                aria-label={label}
                className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-foreground/[0.09] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-popup-open:bg-foreground/[0.09] data-popup-open:text-foreground"
              />
            }
          />
        }
      >
        <CurrentIcon aria-hidden="true" className="size-3.5" />
      </SharedTooltipTrigger>
      <MenuPopup
        side="top"
        align="end"
        {...composerFloatingLayerProps}
        onBlur={(event) => {
          // Base UI skips focus-out dismissal when focus returns to the pre-open trigger.
          if (
            event.relatedTarget instanceof Node &&
            !event.currentTarget.contains(event.relatedTarget) &&
            !triggerRef.current?.contains(event.relatedTarget)
          ) {
            setMenuOpen(false);
          }
        }}
        onKeyDown={(event) => {
          const modified = event.shiftKey || event.altKey || event.ctrlKey || event.metaKey;
          if (event.key !== "Tab" || modified) return;
          // Tab past the last footer item hits the popover's guard and focuses its trigger.
          event.preventDefault();
          setMenuOpen(false);
          triggerRef.current?.focus();
        }}
      >
        <ComposerPermissionsSection
          runtimeMode={props.runtimeMode}
          runtimeModeOptions={props.options}
          onRuntimeModeChange={props.onChange}
        />
      </MenuPopup>
    </Menu>
  );
}

/**
 * The model picker's footer: the selected model's effort as a slider, its other options as chips,
 * Ultracode and Fast as toggles, and permissions one menu deeper.
 */
export function ComposerPickerFooter(props: {
  traits: TraitsSelectionInput | null;
  /** The selected model's source, whose sign-in says what Fast costs. */
  provider?: BillingProvider | null | undefined;
  environmentId?: EnvironmentId | null | undefined;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
}) {
  const billing = useModelBilling(props.environmentId, props.provider);
  const permissions = (
    <PermissionsMenu
      runtimeMode={props.runtimeMode}
      options={props.runtimeModeOptions}
      onChange={props.onRuntimeModeChange}
    />
  );
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border/70 bg-popover px-3 py-1.5">
      {props.traits ? (
        <FooterTraits traits={props.traits} billingRoute={billing.route} trailing={permissions} />
      ) : (
        <>
          <div className="min-w-0 flex-1" />
          {permissions}
        </>
      )}
    </div>
  );
}
