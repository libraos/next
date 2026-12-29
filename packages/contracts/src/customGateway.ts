import * as Schema from "effect/Schema";

import {
  gatewayErrorMessage,
  isLibraosGatewayInstanceId,
  LIBRAOS_GATEWAY_INSTANCE_IDS,
} from "./libraosGateway.ts";
import type { ServerProvider } from "./server.ts";

// A gateway the user adds by URL (a company proxy, LiteLLM, OpenRouter): it becomes provider
// instances for the agents that speak its format. The server keeps its key; clients see hasKey.

export const CustomGatewayFormat = Schema.Literals(["openai", "anthropic", "both"]);
export type CustomGatewayFormat = typeof CustomGatewayFormat.Type;

/** The name a gateway gets when none is typed: its URL's host, else the URL as entered. */
export function defaultGatewayName(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  try {
    const host = new URL(trimmed).hostname;
    // An IPv6 host keeps its brackets in `hostname`.
    return host === "" ? trimmed : host.replace(/^\[(.*)\]$/, "$1");
  } catch {
    return trimmed;
  }
}

const GATEWAY_ID_PATTERN = /^[a-z0-9]{1,16}$/;
export const CustomGatewayId = Schema.String.check(Schema.isPattern(GATEWAY_ID_PATTERN));

const INSTANCE_ID_PATTERN = /^gw-([a-z0-9]{1,16})-(?:claude|codex|opencode|pi|antigravity)$/;

/** The gateway id of one of a custom gateway's provider instances, else null. */
export const customGatewayIdOfInstance = (instanceId: string): string | null =>
  INSTANCE_ID_PATTERN.exec(instanceId)?.[1] ?? null;

/** An agent of a cloud workspace on its own gateway, which its server keeps by the id `workspace`. */
export const isWorkspaceGatewayInstanceId = (instanceId: string): boolean =>
  customGatewayIdOfInstance(instanceId) === "workspace";

/** The instance is one a gateway's key added: its account, billing and refusals are the gateway's. */
export const isGatewayInstanceId = (instanceId: string): boolean =>
  isLibraosGatewayInstanceId(instanceId) || customGatewayIdOfInstance(instanceId) !== null;

/**
 * Whether pickers offer `provider`, one of the machine's `providers`. A cloud workspace on its own
 * gateway leaves out the agents off it that nobody signed in to or configured (core#2263).
 */
export const isAgentOffered = (
  provider: Pick<ServerProvider, "instanceId" | "auth">,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId">>,
  configured: Readonly<Record<string, unknown>> | undefined,
): boolean =>
  isGatewayInstanceId(provider.instanceId) ||
  !providers.some((each) => isWorkspaceGatewayInstanceId(each.instanceId)) ||
  Object.hasOwn(configured ?? {}, provider.instanceId) ||
  (provider.auth.status === "authenticated" && provider.auth.anonymous !== true);

/**
 * A company gateway's 429 while Console holds the person, or their team, at the plan's limit
 * (core#2159); also the code of the turn it failed.
 */
export const USAGE_HELD_CODE = "usage_held";

const USAGE_HELD = /\busage_held\b/;
// Console's words, the same as for a Team's limit: Claude Code and opencode keep nothing else.
const HELD_WORDS =
  /\bYour (?:(?:own )?limit on your team['’]s plan|(?:[\w-]+(?:['’]s)? )*plan['’]s [\w-]+ limit)\b.* is reached\b.*/;
// Codex adds a time of its own after the words' full stop.
const CODEX_TRY_AGAIN = /\., or try again (?:at|later)\b.*$/;

/** The words of a refusal at the plan's limit, or a person's own, in a failed turn's text. */
const usageHeldWords = (error: string): string | null =>
  HELD_WORDS.exec(gatewayErrorMessage(error) ?? error)?.[0]
    .replace(CODEX_TRY_AGAIN, ".")
    .trim() ?? null;

/**
 * What a gateway's agent was told by 429 `usage_held`: the message as it came, without what the
 * agent put around it; null for any other error or agent. The words alone count only in a
 * workspace on its own gateway.
 */
export function usageHeldMessage(instanceId: string, error: string | null): string | null {
  if (error === null || customGatewayIdOfInstance(instanceId) === null) return null;
  if (USAGE_HELD.test(error))
    return gatewayErrorMessage(error) ?? usageHeldWords(error) ?? error.trim();
  return isWorkspaceGatewayInstanceId(instanceId) ? usageHeldWords(error) : null;
}

/**
 * The instance's models are a gateway's list, so a model missing from it was taken away. Antigravity
 * · LibraOS lists agy's own catalog, discovered at runtime and kept like any agy's; a custom
 * gateway's Antigravity lists the gateway's Gemini models.
 */
export const listsGatewayCatalog = (instanceId: string): boolean =>
  isGatewayInstanceId(instanceId) && instanceId !== LIBRAOS_GATEWAY_INSTANCE_IDS.antigravity;

export const CustomGatewayAgent = Schema.Literals([
  "claude",
  "codex",
  "opencode",
  "pi",
  "antigravity",
]);
export type CustomGatewayAgent = typeof CustomGatewayAgent.Type;

/**
 * The agents that speak a format: opencode speaks both, Pi only OpenAI's here. Antigravity needs
 * Gemini's own API, which only a gateway serving both is taken to serve too (at its origin).
 */
export const customGatewayAgentsOf = (
  format: CustomGatewayFormat,
): ReadonlyArray<CustomGatewayAgent> =>
  format === "both"
    ? ["claude", "codex", "opencode", "pi", "antigravity"]
    : format === "anthropic"
      ? ["claude", "opencode"]
      : ["codex", "opencode", "pi"];

/**
 * What agentd's `[dispatch] TOOL_base_url` takes for a gateway: Claude Code and Antigravity (Gemini's
 * own API) an origin, the others `/v1`.
 */
export function customGatewayWorkerUrl(agent: CustomGatewayAgent, url: string): string {
  const origin = url.trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  return agent === "claude" || agent === "antigravity" ? origin : `${origin}/v1`;
}

/**
 * Why a cloud task cannot run on a gateway: Engine sends it only to a public https endpoint on
 * port 443 with nothing of a credential in its URL. Null when Engine can take it; a name that
 * resolves to a private address is Engine's to find.
 */
export type CustomGatewayCloudProblem = "not-https" | "port" | "credentials" | "private";

const PRIVATE_NAME = /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa|intranet|corp)$/;

function privateIpv4(host: string): boolean {
  const parts = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (parts === null) return false;
  const [a, b] = [Number(parts[1]), Number(parts[2])];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function privateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[")) {
    const ip = host.slice(1, -1);
    return ip === "::" || ip === "::1" || /^f[cd]|^fe[89ab]|^::ffff:/.test(ip);
  }
  return privateIpv4(host) || PRIVATE_NAME.test(host) || !host.includes(".");
}

export function customGatewayCloudProblem(url: string): CustomGatewayCloudProblem | null {
  const parsed = URL.parse(url.trim());
  if (parsed === null || parsed.protocol !== "https:") return "not-https";
  if (parsed.port !== "" && parsed.port !== "443") return "port";
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  )
    return "credentials";
  return privateHost(parsed.hostname) ? "private" : null;
}

/** Engine's `--model-endpoint` for a gateway: OpenAI's API under `/v1`, Anthropic's at the root. */
export const customGatewayCloudEndpoint = (format: CustomGatewayFormat, url: string): string =>
  customGatewayWorkerUrl(format === "anthropic" ? "claude" : "codex", url);

/** What a gateway's model makes when it is not a chat model; agents cannot chat with it. */
export const CustomGatewayMediaKind = Schema.Literals(["video", "image", "audio", "other"]);
export type CustomGatewayMediaKind = typeof CustomGatewayMediaKind.Type;

export const CustomGatewayMediaModel = Schema.Struct({
  id: Schema.String,
  kind: CustomGatewayMediaKind,
});
export type CustomGatewayMediaModel = typeof CustomGatewayMediaModel.Type;

/** Stored in server settings; the key is in the server's secret store. */
export const CustomGatewaySetting = Schema.Struct({
  id: CustomGatewayId,
  name: Schema.String,
  url: Schema.String,
  format: CustomGatewayFormat,
  /** Models the gateway lists that its agents do not offer. */
  hiddenModels: Schema.optional(Schema.Array(Schema.String)),
  /** Models its last list marked as video, image, audio or vectors, which stay out of chat. */
  mediaModels: Schema.optional(Schema.Array(CustomGatewayMediaModel)),
  /**
   * The agents a model may be used from, as the gateway last said (`GET /v1/coding-agents`, Gemini's
   * own API); a model not named goes to every agent but Antigravity. Absent on a gateway saved
   * before this was read.
   */
  modelAgents: Schema.optional(Schema.Record(Schema.String, Schema.Array(CustomGatewayAgent))),
});
export type CustomGatewaySetting = typeof CustomGatewaySetting.Type;

/** The agents a model is offered with when the gateway names none for it. */
export const CUSTOM_GATEWAY_DEFAULT_AGENTS: ReadonlyArray<CustomGatewayAgent> = [
  "claude",
  "codex",
  "opencode",
  "pi",
];

/** Whether a gateway offers `model` with `agent`, by its `modelAgents`. */
export const customGatewayOffers = (
  modelAgents: CustomGatewaySetting["modelAgents"],
  model: string,
  agent: CustomGatewayAgent,
): boolean => (modelAgents?.[model] ?? CUSTOM_GATEWAY_DEFAULT_AGENTS).includes(agent);

export const CustomGatewaySummary = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  url: Schema.String,
  format: CustomGatewayFormat,
  hasKey: Schema.Boolean,
  modelCount: Schema.Number,
  /** The models its agents offer, and the ones turned off. */
  models: Schema.Array(Schema.String),
  hiddenModels: Schema.Array(Schema.String),
  /** Listed models that are not chat models, so no agent offers them. */
  mediaModels: Schema.Array(CustomGatewayMediaModel),
  /** The agents this gateway has on this environment. */
  agents: Schema.Array(CustomGatewayAgent),
});
export type CustomGatewaySummary = typeof CustomGatewaySummary.Type;

const Bounded = (max: number) => Schema.String.check(Schema.isMaxLength(max));

export const CustomGatewayAddInput = Schema.Struct({
  url: Bounded(2048),
  format: CustomGatewayFormat,
  key: Schema.optional(Bounded(4096)),
  name: Schema.optional(Bounded(200)),
  /** The agents to add; without it, every agent that speaks the format. */
  agents: Schema.optional(Schema.Array(CustomGatewayAgent)),
  /** Model ids typed by the user; given, the gateway's model list is not asked. */
  models: Schema.optional(Schema.Array(Bounded(256)).check(Schema.isMaxLength(500))),
});
export type CustomGatewayAddInput = typeof CustomGatewayAddInput.Type;

export const CustomGatewaySaveInput = Schema.Union([
  CustomGatewayAddInput,
  Schema.Struct({ extendId: CustomGatewayId, key: Schema.optional(Bounded(4096)) }),
]);
export type CustomGatewaySaveInput = typeof CustomGatewaySaveInput.Type;

export const CustomGatewayAddResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("added"), gateway: CustomGatewaySummary }),
  /** The model list could not be read; the gateway is not saved. */
  Schema.Struct({ kind: Schema.Literal("modelsProblem"), message: Schema.String }),
]);
export type CustomGatewayAddResult = typeof CustomGatewayAddResult.Type;

export const CustomGatewayRenameInput = Schema.Struct({
  id: Schema.String,
  name: Bounded(200),
});
export type CustomGatewayRenameInput = typeof CustomGatewayRenameInput.Type;

export const CustomGatewayHiddenModelsInput = Schema.Struct({
  id: Schema.String,
  hiddenModels: Schema.Array(Bounded(256)).check(Schema.isMaxLength(2000)),
});
export type CustomGatewayHiddenModelsInput = typeof CustomGatewayHiddenModelsInput.Type;

export const CustomGatewayIdInput = Schema.Struct({ id: Schema.String });
export type CustomGatewayIdInput = typeof CustomGatewayIdInput.Type;

export const CustomGatewayList = Schema.Struct({ gateways: Schema.Array(CustomGatewaySummary) });
export type CustomGatewayList = typeof CustomGatewayList.Type;

export class CustomGatewayError extends Schema.TaggedError<CustomGatewayError>()(
  "CustomGatewayError",
  { message: Schema.String },
) {}
