import { customGatewayIdOfInstance } from "@t3tools/contracts/customGateway";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";

/**
 * The provider id a gateway's opencode and Pi put in front of its model ids (gatewaySetup.ts). Its
 * Claude Code and Codex send ids as listed, so a custom gateway's own `gw_…/` id stays whole there.
 */
function gatewayProviderId(instanceId: string, driverKind: string): string | null {
  if (driverKind !== "opencode" && driverKind !== "pi") return null;
  if (isLibraosGatewayInstanceId(instanceId)) return "libraos";
  const gatewayId = customGatewayIdOfInstance(instanceId);
  return gatewayId === null ? null : `gw_${gatewayId}`;
}

// The LibraOS Gateway's Claude Code and Codex list their own maker's models twice, by bare name and
// by full id (gatewaySetup.ts `gatewayAgentModels`): only there is a bare name another id's alias.
const OWN_MAKER: Readonly<Record<string, string>> = { claudeAgent: "anthropic", codex: "openai" };

/**
 * One gateway model whichever agent lists it: Claude Code lists `claude-opus-5-5` and
 * `anthropic/claude-opus-5-5`, Codex the latter, opencode and Pi `libraos/anthropic/claude-opus-5-5`.
 * `id` is the model's id at the gateway, so two ids one agent lists stay two models unless the
 * agent's `listed` ids make one the other's alias; a custom gateway's ids are taken as given.
 */
export function gatewayModelName(
  model: {
    readonly instanceId: string;
    readonly driverKind: string;
    readonly slug: string;
    readonly subProvider?: string | undefined;
  },
  gatewayName: string | null,
  listed: ReadonlySet<string>,
): { readonly maker: string | null; readonly id: string } {
  const providerId = gatewayProviderId(model.instanceId, model.driverKind);
  const id =
    providerId !== null && model.slug.toLowerCase().startsWith(`${providerId}/`)
      ? model.slug.slice(providerId.length + 1)
      : model.slug;
  const slash = id.indexOf("/");
  if (slash > 0) return { maker: id.slice(0, slash).toLowerCase(), id };
  const ownMaker = isLibraosGatewayInstanceId(model.instanceId)
    ? OWN_MAKER[model.driverKind]
    : undefined;
  if (ownMaker !== undefined && listed.has(`${ownMaker}/${id}`)) {
    return { maker: ownMaker, id: `${ownMaker}/${id}` };
  }
  // opencode names the gateway as its sub-provider, and Pi its provider id: neither is a maker.
  const subProvider = model.subProvider?.toLowerCase();
  const maker =
    subProvider && subProvider !== providerId && subProvider !== gatewayName?.toLowerCase()
      ? subProvider
      : null;
  return { maker, id };
}

const MAKER_AGENT: Readonly<Record<string, string>> = {
  anthropic: "claudeAgent",
  openai: "codex",
  google: "antigravity",
};
const OTHER_AGENTS = ["opencode", "pi", "codex"];
// A company gateway lists its models by bare id (`claude-haiku-5-5`): the family names the maker.
const BARE_FAMILIES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^claude-/i, "anthropic"],
  [/^(?:gpt-|o\d|codex)/i, "openai"],
  [/^gemini-/i, "google"],
];

/**
 * Which agent runs a gateway model unless the person picked another: its maker's own agent (a bare
 * id's by its family), else OpenCode, Pi, then Codex. Claude Code comes last for another maker's
 * model. An agent the gateway refuses the model lists no row for it. Lower runs first.
 */
export function gatewayAgentRank(maker: string | null, driverKind: string, id = ""): number {
  const family = maker ?? BARE_FAMILIES.find(([pattern]) => pattern.test(id))?.[1] ?? null;
  const own = family === null ? undefined : MAKER_AGENT[family];
  const order = own === undefined ? OTHER_AGENTS : [own, ...OTHER_AGENTS];
  const rank = order.indexOf(driverKind);
  return rank !== -1 ? rank : driverKind === "claudeAgent" ? order.length + 1 : order.length;
}
