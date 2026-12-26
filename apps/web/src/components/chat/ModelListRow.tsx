<<<<<<< HEAD
import { type ProviderDriverKind, type ProviderInstanceId } from "@t3tools/contracts";
import { providerInstanceInitials } from "@t3tools/client-runtime/state/provider-instance-display";
=======
import type { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
>>>>>>> upstream/main
import { T, useGT } from "gt-react";
import { memo, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { CheckIcon, ChevronDownIcon, StarIcon } from "lucide-react";
import {
  type ProviderBillingRoute,
  subProviderDisplayName,
} from "@t3tools/client-runtime/providerSubProviders";
import { getDisplayModelName } from "./providerIconUtils";
import { ComboboxItem } from "../ui/combobox";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Kbd } from "../ui/kbd";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { modelPickerModelKey } from "./modelPickerKeys";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface ModelRowSource {
  readonly instanceId: ProviderInstanceId;
  readonly slug: string;
  readonly label: string;
  readonly color: string;
  /** Why this source cannot be picked, such as its agent not being installed. */
  readonly disabledReason?: string | null | undefined;
  /** The agent that runs the source, when a gateway's model offers its agents: drawn as its icon. */
  readonly agent?:
    | { readonly driverKind: ProviderDriverKind; readonly displayName: string }
    | undefined;
}

// Names a cut-off text in full on hover, and only then; a source such as "Claude Code · Claude
// Pro" says which account bills the model, so it must stay readable in a narrow picker.
const titleWhenCutOff = (text: string) => (event: PointerEvent<HTMLElement>) => {
  const element = event.currentTarget;
  element.title = element.scrollWidth > element.clientWidth ? text : "";
};

function SourceDot({ color }: { readonly color: string }) {
  return (
    <span
      className="size-2 shrink-0 rounded-full"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}

function BillingRouteBadge(props: {
  route: ProviderBillingRoute;
  source: string;
  subscriptionName: string | null;
  throughLibraos: boolean;
}) {
  const gt = useGT();
  const source = props.source;
  const { label, explanation } =
    props.route === "subscription"
      ? {
          // A product name stays English; the tooltip names it in full when the badge cuts it off.
          label:
            props.subscriptionName ??
            gt({
              context:
                "short badge on a model billed to the user's own subscription of unknown name",
            })`Subscription`,
          explanation: gt`Billed to your subscription (${{ source: props.subscriptionName ?? source }}): uses its quota, not per-token charges.`,
        }
      : props.route === "plan"
        ? {
            // As short as its neighbours, so a narrow picker keeps the model's name; the tooltip names LibraOS.
            label: gt({
              context: "short badge on a model covered by the user's LibraOS plan",
            })`Plan`,
            explanation: gt`Covered by your LibraOS plan (${{ source }}): uses your plan allowance first, then credits.`,
          }
        : props.route === "gatewayKey"
          ? {
              label: gt({
                context: "badge on a model served through LibraOS Gateway with a key of its own",
              })`Gateway`,
              explanation: gt`Billed to the LibraOS account that owns this key (${{ source }}), which may not be the one you're signed in to.`,
            }
          : {
              label: gt({ context: "badge on a model billed per token" })`Metered`,
              explanation: props.throughLibraos
                ? gt`Billed per token (${{ source }}): each turn is charged from your LibraOS credits.`
                : gt`Billed per token (${{ source }}): each turn is charged for the tokens it uses.`,
            };
  return (
    <SharedTooltipTrigger
      render={
        <Badge
          variant={
            props.route === "metered"
              ? "info"
              : props.route === "gatewayKey"
                ? "secondary"
                : "success"
          }
          size="sm"
          data-model-billing={props.route}
          aria-label={explanation}
          className="max-w-20"
        >
          <span className="truncate">{label}</span>
        </Badge>
      }
      label={explanation}
      align="center"
    />
  );
}

export const ModelListRow = memo(function ModelListRow(props: {
  index: number;
  slug: string;
  name: string;
  subProvider?: string | undefined;
  instanceId: ProviderInstanceId;
  driverKind: ProviderDriverKind;
  providerDisplayName: string;
  providerAccentColor?: string | undefined;
  acpRegistryAgentId?: string | undefined;
  acpRegistryIconUrl?: string | undefined;
  /** Search lists every agent's models together, so only then does a row draw its agent's icon. */
  showProviderIcon?: boolean;
  /** Where the model runs: a sign-in, or a gateway and the agent that runs it. */
  sourceLabel: string;
  /** The agent has several sources, so the row says which one it runs on. */
  showSource?: boolean;
  /** False: the source shows only while the row is pointed at or highlighted. */
  sourceAtRest?: boolean;
  /** A gateway's tab mixes agents, so the row's end draws the one that runs it, also at rest. */
  agentAtRest?: boolean;
  /** Every row of a gateway's tab says how it is billed, whatever its sources. */
  alwaysShowBilling?: boolean;
  /** False when a heading above the row already names its maker. */
  showMaker?: boolean;
  /** Another source of the model in the row above, listed under it. */
  isVariant?: boolean;
  /** The source's color: its accent, else its provider's. */
  sourceColor: string;
  /** The host a Claude source sends requests to when it is not Anthropic's API. */
  relayHost?: string | undefined;
  /** Who pays for a turn on this source, when its snapshot tells. */
  billingRoute?: ProviderBillingRoute | null | undefined;
  /** The subscription a "subscription" route bills, by name; the badge shows it, not the source. */
  subscriptionName?: string | null | undefined;
  /** The source is the LibraOS Gateway, so per-token charges come from LibraOS credits. */
  billedThroughLibraos?: boolean | undefined;
  /** Every source of a model that has several, this row's included; shown while the row is pointed at. */
  sources?: ReadonlyArray<ModelRowSource> | undefined;
  /** `additive` with Shift held: the model joins the models chosen instead of replacing them. */
  onPickSource?: (instanceId: ProviderInstanceId, slug: string, additive: boolean) => void;
  /** Given when the model has other sources: lists them under this row. */
  onToggleVariants?: () => void;
  variantsExpanded?: boolean;
  isFavorite: boolean;
  isSelected: boolean;
  /** Marks this instance apart from another of the same provider. */
  showInstanceBadge: boolean;
  providerBadgeText?: string | undefined;
  showNewBadge?: boolean;
  unavailable?: boolean;
  notice?: string | undefined;
  jumpLabel?: string | null;
  disabledReason?: string | null;
  onToggleFavorite: (instanceId: ProviderInstanceId, slug: string) => void;
}) {
  const gt = useGT();
  const displayName = getDisplayModelName({
    slug: props.slug,
    name: props.name,
    subProvider: props.subProvider,
  });
  const showSource = props.showSource === true;
  // A gateway's agents read as their icons alone, so all four fit beside the name at phone width.
  // Sign-ins' labels fit two at a time from `sm` up; otherwise each reads as its initials.
  const agentChoices = props.sources?.every((source) => source.agent !== undefined) === true;
  const compactChoices = agentChoices || (props.sources?.length ?? 0) > 2;
  // A lone sign-in needs no badge; per-token and foreign-key billing always say so.
  const showBilling =
    props.billingRoute != null &&
    (props.alwaysShowBilling === true ||
      showSource ||
      props.billingRoute === "metered" ||
      props.billingRoute === "gatewayKey");
  // At rest a row is the model's name; pointing at it offers the star and the jump key.
  const onHover = "hidden group-hover:flex group-data-highlighted:flex pointer-coarse:flex";

  const row = (
    <ComboboxItem
      hideIndicator
      selectedFill={false}
      variant="flush"
      index={props.index}
      value={modelPickerModelKey(props.instanceId, props.slug)}
      disabled={Boolean(props.disabledReason)}
      className={cn(
        "group relative w-full !min-w-0 max-w-full cursor-pointer",
        props.disabledReason &&
          "data-disabled:pointer-events-auto data-disabled:cursor-not-allowed",
      )}
    >
<<<<<<< HEAD
      {props.isVariant ? <span className="w-3 shrink-0" aria-hidden="true" /> : null}
      {props.showProviderIcon ? (
        <ProviderInstanceIcon
          driverKind={props.driverKind}
          displayName={props.providerDisplayName}
          accentColor={props.providerAccentColor}
          acpRegistryAgentId={props.acpRegistryAgentId}
          acpRegistryIconUrl={props.acpRegistryIconUrl}
          showBadge={props.showInstanceBadge}
          badgeText={props.providerBadgeText}
          className="h-4"
          size="compact"
          iconClassName="size-4"
          indicatorBackground="var(--popover)"
        />
      ) : null}
      <div className="flex min-w-0 flex-auto items-center gap-2 text-left">
        <div
          className="min-w-0 truncate text-sm font-normal leading-snug"
          onPointerEnter={
            // A name spelled out from a raw id keeps that id on hover.
            displayName === props.slug
              ? titleWhenCutOff(displayName)
              : (event) => {
                  event.currentTarget.title = props.slug;
                }
          }
        >
          {displayName}
          {/* The rail or the icon names the agent, so name it for screen readers. */}
          <span className="sr-only">, {props.providerDisplayName}</span>
        </div>
        {props.subProvider && props.showMaker !== false ? (
          <span className="min-w-0 shrink-[99999] truncate text-xs text-muted-foreground/70">
            {subProviderDisplayName(props.subProvider)}
          </span>
        ) : null}
        {props.showNewBadge ? (
          <span
            className="shrink-0 rounded border border-update/35 bg-update/15 px-0.5 py-px text-3xs font-bold uppercase leading-none tracking-wide text-update-foreground"
            aria-label={gt`New model`}
=======
      {/* One row shape in every tab: the logo names the provider, so Favorites needs no second line. */}
      <ProviderInstanceIcon
        driverKind={props.driverKind}
        displayName={props.providerDisplayName}
        accentColor={props.providerAccentColor}
        acpRegistryAgentId={props.acpRegistryAgentId}
        acpRegistryIconUrl={props.acpRegistryIconUrl}
        showBadge={props.showInstanceBadge}
        badgeText={props.providerBadgeText}
        className="h-4"
        size="compact"
        iconClassName="size-4"
        indicatorBackground="var(--popover)"
      />
      <div className="min-w-0 flex-1 text-left">
        <div className="flex min-w-0 items-center gap-2">
          <div
            className="min-w-0 truncate text-sm font-normal leading-snug"
            // Names the row in full on hover only when it is cut off.
            onPointerEnter={(event) => {
              const name = event.currentTarget;
              name.title = name.scrollWidth > name.clientWidth ? getDisplayModelName(model) : "";
            }}
>>>>>>> upstream/main
          >
            {getDisplayModelName(model)}
            {/* The logo is decorative, so name the provider for screen readers. */}
            <span className="sr-only">, {props.providerDisplayName}</span>
          </div>
          {props.isSelected ? <CheckIcon className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          {props.subProvider ? (
            <span className="min-w-0 shrink truncate text-xs text-muted-foreground/70">
              {props.subProvider}
            </span>
          ) : null}
          {props.showNewBadge ? (
            <span
              className="shrink-0 rounded border border-update/35 bg-update/15 px-0.5 py-px text-3xs font-bold uppercase leading-none tracking-wide text-update-foreground"
              aria-label={gt`New model`}
            >
              {gt({ context: "badge on a newly added model" })`New`}
            </span>
          ) : null}
          {props.unavailable ? (
            <Badge variant="outline" size="sm">
              <T context="badge on a model that cannot be selected">Unavailable</T>
            </Badge>
          ) : null}
        </div>
        {props.notice ? (
          <div
            className="mt-1 text-xs font-normal leading-snug text-muted-foreground wrap-break-word"
            dir={textDirection(props.notice)}
          >
            {props.notice}
          </div>
        ) : null}
        {props.relayHost ? (
          <SharedTooltipTrigger
            render={
              <Badge
                variant="warning"
                size="sm"
                data-model-relay={props.relayHost}
                aria-label={gt`Third-party endpoint: requests go to ${{ host: props.relayHost }}, not Anthropic`}
              >
                {gt({ context: "badge on a Claude model served by a relay" })`Third-party`}
              </Badge>
            }
            label={gt`Requests go to ${{ host: props.relayHost }}, not Anthropic. A relay can serve another model under a Claude name.`}
            align="center"
          />
        ) : null}
        {showBilling && props.billingRoute ? (
          <BillingRouteBadge
            route={props.billingRoute}
            source={props.sourceLabel}
            subscriptionName={props.subscriptionName ?? null}
            throughLibraos={props.billedThroughLibraos === true}
          />
        ) : null}
      </div>

      {/* The source gives way, down to its dot, before the model's name does. */}
      <div
        className={cn(
          "flex min-w-0 shrink-[99999] items-center gap-1.5 empty:hidden",
          props.sourceAtRest === false && onHover,
          // The name gives way to the agents while they are offered, never the other way round.
          compactChoices ? "group-hover:shrink-0" : "max-sm:group-hover:shrink-0",
        )}
      >
        {showSource && props.sources && !props.disabledReason ? (
          // Pointing at a model with several sources offers each one, in its color.
          <span className="hidden items-center gap-1 group-hover:flex">
            {props.sources.map((source) => {
              const choice = {
                variant:
                  source.instanceId === props.instanceId
                    ? ("outline" as const)
                    : ("ghost-muted" as const),
                "data-model-source-choice": source.label,
                "aria-pressed": source.instanceId === props.instanceId,
                disabled: Boolean(source.disabledReason),
                title: source.disabledReason ?? undefined,
                onClick: (event: MouseEvent) => {
                  event.stopPropagation();
                  props.onPickSource?.(source.instanceId, source.slug, event.shiftKey);
                },
                onKeyDown: (event: KeyboardEvent) => {
                  event.stopPropagation();
                },
              };
              const button = source.agent ? (
                <Button size="icon-xs" aria-label={source.label} {...choice}>
                  <ProviderInstanceIcon
                    driverKind={source.agent.driverKind}
                    displayName={source.agent.displayName}
                    className="size-3.5"
                    iconClassName="size-3.5"
                  />
                </Button>
              ) : (
                <Button size="xs" aria-label={source.label} {...choice}>
                  <SourceDot color={source.color} />
                  <span aria-hidden="true" className={cn(!compactChoices && "sm:hidden")}>
                    {providerInstanceInitials(source.label)}
                  </span>
                  {compactChoices ? null : (
                    <span className="max-w-24 truncate max-sm:hidden">{source.label}</span>
                  )}
                </Button>
              );
              if (!source.disabledReason) {
                return (
                  <SharedTooltipTrigger
                    key={source.instanceId}
                    render={button}
                    label={source.label}
                    align="center"
                  />
                );
              }
              // A disabled button takes no pointer, so a press would reach the row and pick the
              // row's own agent; this wrapper takes the press and says why it is blocked.
              return (
                <SharedTooltipTrigger
                  key={source.instanceId}
                  render={
                    <span
                      className="inline-flex cursor-not-allowed"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {button}
                    </span>
                  }
                  label={source.disabledReason}
                  align="center"
                  disabled={false}
                />
              );
            })}
          </span>
        ) : null}
        {!showSource ? null : props.onToggleVariants ? (
          <Button
            size="xs"
            variant="ghost-muted"
            className={cn(
              "min-w-0",
              props.sources && !props.disabledReason && "group-hover:hidden",
            )}
            data-model-source={props.sourceLabel}
            aria-expanded={props.variantsExpanded === true}
            aria-label={gt`${{ source: props.sourceLabel }}. Other sources of this model`}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleVariants?.();
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
            }}
          >
            <SourceDot color={props.sourceColor} />
            <span className="max-w-40 truncate" onPointerEnter={titleWhenCutOff(props.sourceLabel)}>
              {props.sourceLabel}
            </span>
            <ChevronDownIcon
              className={cn("size-3", props.variantsExpanded && "rotate-180")}
              aria-hidden="true"
            />
          </Button>
        ) : (
          <span
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground"
            data-model-source={props.sourceLabel}
          >
            <SourceDot color={props.sourceColor} />
            <span className="max-w-40 truncate" onPointerEnter={titleWhenCutOff(props.sourceLabel)}>
              {props.sourceLabel}
            </span>
          </span>
        )}
      </div>
      {props.agentAtRest ? (
        <span
          aria-hidden="true"
          data-model-agent={props.driverKind}
          className={cn(
            "flex shrink-0 opacity-70",
            // Pointing at the row names its agents instead, as choices or as its source.
            showSource && "group-hover:hidden group-data-highlighted:hidden pointer-coarse:hidden",
          )}
        >
          <ProviderInstanceIcon
            driverKind={props.driverKind}
            displayName={props.providerDisplayName}
            accentColor={props.providerAccentColor}
            acpRegistryAgentId={props.acpRegistryAgentId}
            acpRegistryIconUrl={props.acpRegistryIconUrl}
            className="size-3.5"
            iconClassName="size-3.5"
          />
        </span>
      ) : null}
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            className={onHover}
            onClick={(event) => {
              event.stopPropagation();
              props.onToggleFavorite(props.instanceId, props.slug);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape") event.stopPropagation();
            }}
            disabled={Boolean(props.disabledReason)}
            aria-label={props.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
          >
            <StarIcon
              className={cn("size-3.5 sm:size-3", props.isFavorite && "fill-current text-warning")}
            />
          </Button>
        }
        label={props.isFavorite ? gt`Remove from favorites` : gt`Add to favorites`}
        align="center"
      />
      {props.jumpLabel ? <Kbd className={onHover}>{props.jumpLabel}</Kbd> : null}
      {props.isSelected ? (
        <CheckIcon className="ms-auto size-4 shrink-0" aria-hidden="true" />
      ) : null}
    </ComboboxItem>
  );

  if (!props.disabledReason) {
    return row;
  }

  return (
    <SharedTooltipTrigger
      render={row}
      label={props.disabledReason}
      side="left"
      align="center"
      disabled={false}
    />
  );
});
