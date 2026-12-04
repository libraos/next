import * as Predicate from "effect/Predicate";

// LibraOS Engine registers its MCP server as `agentd`; each harness writes a server's tool its own
// way (Claude `mcp__agentd__handoff_offer`, Codex and ACP `agentd.handoff_offer`, OpenCode
// `agentd_handoff_offer`). The bare name is kept for a harness that drops the server.
const OFFER_TOOL =
  /^(?:mcp__)?(?:agentd|libraos[-_](?:engine|core))(?:__?|\.|::|\/)handoff_offer$/i;
const HANDOFF_ID = /^hof-[0-9a-f]{6,32}$/;
const MAX_TEXT = 200;

export function isAgentdHandoffOfferTool(toolName: string | null | undefined): boolean {
  if (typeof toolName !== "string") return false;
  const name = toolName.trim();
  return name === "handoff_offer" || OFFER_TOOL.test(name);
}

/**
 * A handoff the thread's agent offered through LibraOS Engine's MCP, as the task card needs it at
 * once. Engine may name where it placed the task and why; the rest comes from the task itself.
 */
export interface AgentdHandoffOffer {
  readonly id: string;
  readonly placement?: "cloud" | "local";
  readonly routeReason?: string;
  /** The account is a team member's: money buttons are the team admin's, not theirs. */
  readonly member?: true;
  readonly adminName?: string;
  readonly adminEmail?: string;
  readonly upgradeUrl?: string;
  readonly creditsUrl?: string;
  readonly overageUrl?: string;
  readonly installUrl?: string;
}

const text = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed === "" || trimmed.length > MAX_TEXT ? undefined : trimmed;
};

const httpsUrl = (value: unknown): string | undefined => {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  try {
    return new URL(value).protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
};

/** Reads Engine's offer answer, or the card fields a compacted tool output already carries. */
export function readAgentdHandoffOffer(data: unknown): AgentdHandoffOffer | undefined {
  if (!Predicate.isObject(data)) return undefined;
  const compact = Predicate.isObject(data.agentdHandoff) ? data.agentdHandoff : undefined;
  const source = compact ?? data;
  const raw = compact === undefined;
  const id = text(raw ? (source.handoff ?? source.id) : source.id);
  if (id === undefined || !HANDOFF_ID.test(id)) return undefined;
  const route = raw && Predicate.isObject(source.route) ? source.route : undefined;
  const field = (compactKey: string, rawKey: string) =>
    raw ? (source[rawKey] ?? route?.[rawKey]) : source[compactKey];
  const where = raw ? (source.placement ?? source.to) : source.placement;
  const placement = where === "cloud" || where === "local" ? where : undefined;
  const routeReason = text(field("routeReason", "route_reason") ?? route?.reason);
  const member = field("member", "member") === true;
  const admin = raw && Predicate.isObject(route?.admin) ? route.admin : undefined;
  const adminName = text(raw ? admin?.name : source.adminName);
  const adminEmail = text(raw ? admin?.email : source.adminEmail);
  const urls = {
    upgradeUrl: httpsUrl(field("upgradeUrl", "upgrade_url")),
    creditsUrl: httpsUrl(field("creditsUrl", "credits_url")),
    overageUrl: httpsUrl(field("overageUrl", "overage_url")),
    installUrl: httpsUrl(field("installUrl", "install_url")),
  };
  return {
    id,
    ...(placement === undefined ? {} : { placement }),
    ...(routeReason === undefined ? {} : { routeReason }),
    ...(member ? { member: true as const } : {}),
    ...(adminName === undefined ? {} : { adminName }),
    ...(adminEmail === undefined ? {} : { adminEmail }),
    // A member's offer never carries the owner's money pages, whatever Engine passed on.
    ...Object.fromEntries(
      Object.entries(urls).filter(
        ([key, url]) => url !== undefined && !(member && key !== "installUrl"),
      ),
    ),
  };
}

export function agentdHandoffOffersEqual(a: AgentdHandoffOffer, b: AgentdHandoffOffer): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof AgentdHandoffOffer>;
  return [...keys].every((key) => a[key] === b[key]);
}
