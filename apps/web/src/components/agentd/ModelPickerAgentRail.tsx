import { Toolbar } from "@base-ui/react/toolbar";
import { gatewayNameOfInstance } from "@t3tools/client-runtime/providerSubProviders";
import { providerInstanceInitials } from "@t3tools/client-runtime/state/provider-instance-display";
import { customGatewayIdOfInstance } from "@t3tools/contracts/customGateway";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import { useGT } from "gt-react";
import { Fragment, type KeyboardEvent, type Ref } from "react";

import { cn } from "~/lib/utils";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { T3Wordmark } from "../T3Wordmark";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ProviderInstanceEntry } from "../../providerInstances";

type AgentEntry = Pick<
  ProviderInstanceEntry,
  "instanceId" | "driverKind" | "displayName" | "acpRegistryAgentId"
>;

/** The LibraOS Gateway's tab: first in the rail, there before sign-in too. */
export const LIBRAOS_GATEWAY_AGENT_KEY = "libraosGateway";
const LIBRAOS_GATEWAY_NAME = "LibraOS Gateway";
const CUSTOM_GATEWAY_KEY_PREFIX = "gateway:";

/**
 * The rail item an entry lists under. A gateway's agents share one tab, so the agents' own tabs
 * hold only the person's own sign-ins; each registry agent and custom endpoint is its own.
 */
export function modelPickerAgentKey(entry: AgentEntry): string {
  if (isLibraosGatewayInstanceId(entry.instanceId)) return LIBRAOS_GATEWAY_AGENT_KEY;
  const gatewayId = customGatewayIdOfInstance(entry.instanceId);
  if (gatewayId !== null) return `${CUSTOM_GATEWAY_KEY_PREFIX}${gatewayId}`;
  if (entry.driverKind === "acpRegistry") {
    return `acpRegistry:${entry.acpRegistryAgentId ?? entry.instanceId}`;
  }
  if (entry.driverKind === "openaiCompatible") return `instance:${entry.instanceId}`;
  return entry.driverKind;
}

export const isGatewayAgentKey = (key: string | null): boolean =>
  key === LIBRAOS_GATEWAY_AGENT_KEY || (key?.startsWith(CUSTOM_GATEWAY_KEY_PREFIX) ?? false);

export interface ModelPickerAgent {
  readonly key: string;
  readonly name: string;
  readonly kind: "libraos" | "agent" | "gateway";
  /** Draws an agent's icon; null for the LibraOS Gateway before sign-in. */
  readonly entry: ProviderInstanceEntry | null;
}

function agentOf(entry: ProviderInstanceEntry): ModelPickerAgent {
  const key = modelPickerAgentKey(entry);
  if (key === LIBRAOS_GATEWAY_AGENT_KEY) {
    return { key, name: LIBRAOS_GATEWAY_NAME, kind: "libraos", entry };
  }
  if (isGatewayAgentKey(key)) {
    const name = gatewayNameOfInstance(entry.instanceId, entry.displayName) ?? entry.displayName;
    return { key, name, kind: "gateway", entry };
  }
  return { key, name: entry.displayName, kind: "agent", entry };
}

/**
 * One rail item per agent: the LibraOS Gateway first, then the agents in the order their first
 * source is listed, then the gateways the person added.
 */
export function modelPickerAgents(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  options: { readonly showLibraos: boolean },
): ReadonlyArray<ModelPickerAgent> {
  const agents = new Map<string, ModelPickerAgent>();
  for (const entry of entries) {
    const key = modelPickerAgentKey(entry);
    if (!agents.has(key)) agents.set(key, agentOf(entry));
  }
  const listed = [...agents.values()];
  const libraos =
    listed.find((agent) => agent.kind === "libraos") ??
    (options.showLibraos
      ? {
          key: LIBRAOS_GATEWAY_AGENT_KEY,
          name: LIBRAOS_GATEWAY_NAME,
          kind: "libraos" as const,
          entry: null,
        }
      : null);
  return [
    ...(libraos ? [libraos] : []),
    ...listed.filter((agent) => agent.kind === "agent"),
    ...listed.filter((agent) => agent.kind === "gateway"),
  ];
}

function ModelPickerAgentIcon({ agent }: { agent: ModelPickerAgent }) {
  // `T3Wordmark` draws the app's square glyph alone; it fills its box, so a size smaller matches
  // the agents' icons.
  if (agent.kind === "libraos") return <T3Wordmark className="size-4.5" aria-hidden />;
  if (agent.kind === "gateway" || agent.entry === null) {
    return (
      <span
        aria-hidden
        className="flex size-5 items-center justify-center rounded-full bg-foreground/80 text-3xs font-semibold text-background"
        style={agent.entry?.accentColor ? { backgroundColor: agent.entry.accentColor } : undefined}
      >
        {providerInstanceInitials(agent.name).slice(0, 1)}
      </span>
    );
  }
  return (
    <ProviderInstanceIcon
      driverKind={agent.entry.driverKind}
      displayName={agent.entry.displayName}
      accentColor={agent.entry.accentColor}
      acpRegistryAgentId={agent.entry.acpRegistryAgentId}
      acpRegistryIconUrl={agent.entry.acpRegistryIconUrl}
      className="size-5"
      iconClassName="size-5"
    />
  );
}

/**
 * The model picker's agents, one icon each. Pressing one lists that agent's models; search
 * looks through every agent at once.
 */
export function ModelPickerAgentRail({
  railRef,
  ...props
}: {
  agents: ReadonlyArray<ModelPickerAgent>;
  selectedKey: string | null;
  /** Agents none of whose sources can run a model yet; they stay pressable for their setup. */
  idleKeys: ReadonlySet<string>;
  /** Names the agent on hover, with why it cannot run yet. */
  describe: (agent: ModelPickerAgent) => string;
  onSelect: (key: string, via: "pointer" | "keyboard") => void;
  /** Right from the rail goes back to search. */
  onLeave: () => void;
  railRef?: Ref<HTMLDivElement>;
}) {
  const gt = useGT();
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    props.onLeave();
  };
  return (
    <Toolbar.Root
      ref={railRef}
      orientation="vertical"
      aria-label={gt`Agents`}
      data-model-picker-agents="true"
      onKeyDown={onKeyDown}
      className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto overscroll-contain border-e border-border/70 bg-muted/50 py-1.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {props.agents.map((agent, index) => {
        const selected = agent.key === props.selectedKey;
        // The gateways the person added sit below the agents, after a line.
        const startsGateways =
          agent.kind === "gateway" && props.agents[index - 1]?.kind !== "gateway";
        return (
          <Fragment key={agent.key}>
            {startsGateways && index > 0 ? (
              <Toolbar.Separator className="my-0.5 h-px w-5 shrink-0 bg-border" />
            ) : null}
            <SharedTooltipTrigger
              label={props.describe(agent)}
              side="left"
              align="center"
              render={
                <Toolbar.Button
                  type="button"
                  aria-label={agent.name}
                  aria-pressed={selected}
                  data-model-picker-agent={agent.key}
                  onClick={(event) =>
                    props.onSelect(agent.key, event.detail === 0 ? "keyboard" : "pointer")
                  }
                  className={cn(
                    "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                    selected && "bg-foreground/[0.1] hover:bg-foreground/[0.1]",
                    props.idleKeys.has(agent.key) && !selected && "opacity-60",
                  )}
                />
              }
            >
              <ModelPickerAgentIcon agent={agent} />
            </SharedTooltipTrigger>
          </Fragment>
        );
      })}
    </Toolbar.Root>
  );
}
