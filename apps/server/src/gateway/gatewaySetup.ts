import {
  CUSTOM_GATEWAY_DEFAULT_AGENTS,
  type CustomGatewayAgent,
  customGatewayAgentsOf,
  customGatewayOffers,
  type CustomGatewayFormat,
  type CustomGatewaySetting,
  type CustomGatewayMediaKind,
  type CustomGatewayMediaModel,
} from "@t3tools/contracts/customGateway";
import {
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  libraosGatewayOrigin,
  type LibraosGatewayModel,
} from "@t3tools/contracts/libraosGateway";
import type { CustomModelSetting, CustomModelEntry } from "@t3tools/contracts/model";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
} from "@t3tools/contracts/providerInstance";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { libraosAgentOrigin } from "./relayRoute.ts";

// What a connected Gateway key turns into: one provider instance per agent whose environment and
// arguments reach api.libraos.com for that instance's sessions alone. Choosing the instance in the
// model picker is choosing the Gateway; the agent's own instance keeps its own login and config.

const KEY_PREFIX = "lk_";
const KEY_SHAPE = /^lk_[A-Za-z0-9_-]{8,512}$/;
/** Codex reads the key from this variable of its own process (`model_providers.*.env_key`). */
const KEY_ENV = "LIBRAOS_API_KEY";
const PROVIDER_ID = "libraos";
const OPENCODE_CONFIG_ENV = "OPENCODE_CONFIG_CONTENT";
/** Where Antigravity's CLI sends Gemini API requests instead of Google's. */
const GEMINI_BASE_URL_ENV = "GOOGLE_GEMINI_BASE_URL";
const DISPLAY_SUFFIX = "LibraOS Gateway";
/** The Gateway agents' names end in this; builds before 0.5.1 used `DISPLAY_SUFFIX`. */
const AGENT_SUFFIX = "LibraOS";
/** The connected key in the server's secret store. */
export const GATEWAY_KEY_SECRET = "libraos-gateway-key";

export const GATEWAY_INSTANCE_IDS = {
  claude: ProviderInstanceId.make(LIBRAOS_GATEWAY_INSTANCE_IDS.claude),
  codex: ProviderInstanceId.make(LIBRAOS_GATEWAY_INSTANCE_IDS.codex),
  opencode: ProviderInstanceId.make(LIBRAOS_GATEWAY_INSTANCE_IDS.opencode),
  pi: ProviderInstanceId.make(LIBRAOS_GATEWAY_INSTANCE_IDS.pi),
  antigravity: ProviderInstanceId.make(LIBRAOS_GATEWAY_INSTANCE_IDS.antigravity),
} as const;

/** A trimmed key of the shape Console issues, or why it is not one. */
export function readGatewayKey(raw: string): { key: string } | { problem: string } {
  const key = raw.trim();
  if (!key.startsWith(KEY_PREFIX)) {
    return { problem: "A LibraOS API key starts with lk_. Copy it from Console's API keys page." };
  }
  if (!KEY_SHAPE.test(key)) return { problem: "That does not look like a whole LibraOS API key." };
  return { key };
}

const ListedModel = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  type: Schema.optional(Schema.NullOr(Schema.String)),
  /** Engine's answer when it knows; false for an embedding or reranker model. */
  chat: Schema.optional(Schema.NullOr(Schema.Boolean)),
  /** Computing Gateway: which client paths serve the model, "yes", "no" or "unknown". */
  endpoints: Schema.optional(Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown))),
});
const ModelList = Schema.Struct({ data: Schema.Array(ListedModel) });
// Models a gateway marks as making media or vectors; an agent cannot chat with them.
const NOT_CHAT_TYPES: ReadonlyMap<string, CustomGatewayMediaKind> = new Map([
  ["video", "video"],
  ["image", "image"],
  ["audio", "audio"],
  ["embedding", "other"],
  ["embeddings", "other"],
  ["rerank", "other"],
]);
// Gateways list embedding and reranker models as chat ones, so when nothing says otherwise the id decides.
const VECTOR_MODEL_ID = /embed|rerank|(?:^|\/)bge-/i;
const ErrorBody = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) });
const decodeModelList = Schema.decodeUnknownOption(ModelList);
const decodeErrorBody = Schema.decodeUnknownOption(ErrorBody);

function notChatKind(model: typeof ListedModel.Type): CustomGatewayMediaKind | undefined {
  const kind = NOT_CHAT_TYPES.get(model.type ?? "");
  if (kind !== undefined) return kind;
  if (model.chat === false) return "other";
  return model.chat !== true && VECTOR_MODEL_ID.test(model.id) ? "other" : undefined;
}

export function parseGatewayModels(body: unknown): ReadonlyArray<LibraosGatewayModel> | null {
  const list = decodeModelList(body);
  if (Option.isNone(list)) return null;
  return list.value.data
    .filter((model) => model.id.trim() !== "" && notChatKind(model) === undefined)
    .map((model) => (model.name ? { id: model.id, name: model.name } : { id: model.id }));
}

/** The listed models `parseGatewayModels` leaves out of chat, with what each makes. */
export function parseGatewayMediaModels(body: unknown): ReadonlyArray<CustomGatewayMediaModel> {
  const list = decodeModelList(body);
  if (Option.isNone(list)) return [];
  return list.value.data.flatMap((model) => {
    const kind = notChatKind(model);
    return kind === undefined || model.id.trim() === "" ? [] : [{ id: model.id, kind }];
  });
}

const GEMINI_PATH = /^\/v1beta\//;

/**
 * The chat models a Computing Gateway serves on Gemini's own API (`/v1beta`), by its `endpoints`;
 * `only` when no other path serves them. Empty for a list without `endpoints`.
 */
export function parseGeminiEndpoints(
  body: unknown,
): ReadonlyMap<string, { readonly only: boolean }> {
  const list = decodeModelList(body);
  const gemini = new Map<string, { readonly only: boolean }>();
  if (Option.isNone(list)) return gemini;
  for (const model of list.value.data) {
    const served = Object.entries(model.endpoints ?? {}).filter(([, value]) => value === "yes");
    if (!served.some(([path]) => GEMINI_PATH.test(path))) continue;
    gemini.set(model.id, { only: served.every(([path]) => GEMINI_PATH.test(path)) });
  }
  return gemini;
}

const GeminiModelList = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      baseModelId: Schema.optional(Schema.NullOr(Schema.String)),
      supportedGenerationMethods: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
    }),
  ),
});
const decodeGeminiModelList = Schema.decodeUnknownOption(GeminiModelList);

/** The ids of Gemini's own model list (`GET /v1beta/models`) that generate content; null if unreadable. */
export function parseGeminiModels(body: unknown): ReadonlyArray<string> | null {
  const list = decodeGeminiModelList(body);
  if (Option.isNone(list)) return null;
  return list.value.models.flatMap((model) => {
    const methods = model.supportedGenerationMethods;
    if (methods && !methods.some((method) => /generateContent$/i.test(method))) return [];
    const id = model.baseModelId?.trim() || model.name.replace(/^models\//, "").trim();
    return id === "" || VECTOR_MODEL_ID.test(id) ? [] : [id];
  });
}

const CodingAgents = Schema.Struct({
  coding_agent_rule: Schema.optional(
    Schema.NullOr(Schema.Struct({ enabled: Schema.optional(Schema.NullOr(Schema.Boolean)) })),
  ),
  models: Schema.Array(
    Schema.Struct({
      model: Schema.String,
      subscription_login: Schema.optional(Schema.NullOr(Schema.String)),
      subscription_held_to: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
      coding_agent_rule_held_to: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
    }),
  ),
});
const decodeCodingAgents = Schema.decodeUnknownOption(CodingAgents);

// The gateway's names for the coding agents (`coding_agents`); it also names some this app has not.
const GATEWAY_AGENT_NAMES: ReadonlyMap<string, CustomGatewayAgent> = new Map([
  ["claude_code", "claude"],
  ["codex", "codex"],
  ["opencode", "opencode"],
  ["pi", "pi"],
  ["antigravity", "antigravity"],
]);

/**
 * The agents a Computing Gateway holds each model to (`GET /v1/coding-agents`): the subscription
 * login's, or the coding agent rule's while it is on, both when both hold it. A model no rule holds
 * is not named. Null when the answer is unreadable.
 */
export function parseCodingAgents(
  body: unknown,
): ReadonlyMap<string, ReadonlyArray<CustomGatewayAgent>> | null {
  const answer = decodeCodingAgents(body);
  if (Option.isNone(answer)) return null;
  const ruleOn = answer.value.coding_agent_rule?.enabled === true;
  const held = new Map<string, ReadonlyArray<CustomGatewayAgent>>();
  for (const model of answer.value.models) {
    const lists = [
      model.subscription_held_to ?? [],
      ruleOn ? (model.coding_agent_rule_held_to ?? []) : [],
    ].filter((list) => list.length > 0);
    const login = model.subscription_login;
    // A subscription login held to no agent serves no client.
    if (lists.length === 0 && login !== "yes") continue;
    const names = lists.length === 0 ? [] : lists.reduce((a, b) => a.filter((n) => b.includes(n)));
    held.set(
      model.model,
      names.flatMap((name) => GATEWAY_AGENT_NAMES.get(name) ?? []),
    );
  }
  return held;
}

/**
 * Which agents each of a gateway's models goes to, where that is not every agent but Antigravity:
 * `held` from `parseCodingAgents`; `gemini`, the models its Gemini API serves (`only` there).
 * Undefined when the gateway said neither, so each agent offers every model as before.
 */
export function customGatewayModelAgents(
  models: ReadonlyArray<LibraosGatewayModel>,
  held: ReadonlyMap<string, ReadonlyArray<CustomGatewayAgent>> | null,
  gemini: ReadonlyMap<string, { readonly only: boolean }>,
): Record<string, ReadonlyArray<CustomGatewayAgent>> | undefined {
  if (held === null && gemini.size === 0) return undefined;
  const agents: Record<string, ReadonlyArray<CustomGatewayAgent>> = {};
  for (const { id } of models) {
    const native = gemini.get(id);
    // The coding agents read covers the OpenAI and Anthropic formats, never Gemini's own API.
    const others = (held?.get(id) ?? (native?.only ? [] : undefined))?.filter(
      (agent) => agent !== "antigravity",
    );
    if (native !== undefined) {
      agents[id] = [...(others ?? CUSTOM_GATEWAY_DEFAULT_AGENTS), "antigravity"];
    } else if (others !== undefined) {
      agents[id] = others;
    }
  }
  return agents;
}

const REFUSAL_LIMIT = 200;
// Clients that may only read status see this text, so a credential the Gateway echoes goes.
const CREDENTIAL = /\b(?:lk|sk)[_-][A-Za-z0-9_-]{6,}|\bBearer\s+\S+/gi;

/** The gateway's one-line reason for a refused request, else its status. */
export function gatewayRefusal(
  status: number,
  body: unknown,
  gateway: { readonly name: string; readonly key?: string } = { name: DISPLAY_SUFFIX },
): string {
  const parsed = decodeErrorBody(body);
  const line = Option.isSome(parsed)
    ? (parsed.value.error.message.trim().split(/\r?\n/)[0] ?? "")
    : "";
  const message = redactGatewayText(line, gateway.key);
  if (message === "") return `${gateway.name} answered HTTP ${status}.`;
  return message.length > REFUSAL_LIMIT ? `${message.slice(0, REFUSAL_LIMIT - 1)}…` : message;
}

/** Gateway text without `key` or anything shaped like a credential. */
export function redactGatewayText(text: string, key?: string | null): string {
  // A custom gateway's key has no known shape, so the key itself goes too.
  const trimmed = key?.trim();
  return (trimmed ? text.split(trimmed).join("[redacted]") : text)
    .replace(CREDENTIAL, "[redacted]")
    .trim();
}

/** A key the Gateway will not serve at all, as opposed to a Gateway that is down or busy. */
export const isKeyRefusal = (status: number): boolean => status === 401 || status === 403;

const ownName = (id: string, family: string) => {
  const [owner = "", name = "", ...rest] = id.split("/");
  return owner === family && name !== "" && rest.length === 0 ? name : undefined;
};

// Claude Code swaps these for a model of its own (case-insensitively; `default` is its default
// model); the adapter pins only the four lowercase family aliases back to themselves
// (`compileClaudeModelSelection`).
const CLAUDE_CODE_PINNED_ALIASES = new Set(["opus", "sonnet", "haiku", "fable"]);
const CLAUDE_CODE_REWRITES = /^(?:default|best|opusplan|opus|sonnet|haiku|fable)$|\[1m\]$/i;
const claudeCodeSendsAsIs = (slug: string) =>
  CLAUDE_CODE_PINNED_ALIASES.has(slug) || !CLAUDE_CODE_REWRITES.test(slug);
// Claude Code otherwise remaps old Opus ids (`claude-opus-4-1`) to its current Opus, and moves a
// Claude model the Gateway calls unavailable down to an older one.
const CLAUDE_CODE_KEEP_MODEL = [
  "CLAUDE_CODE_DISABLE_LEGACY_MODEL_REMAP",
  "CLAUDE_CODE_NO_MODEL_FALLBACK",
];

/** The keep-model flags any Claude Code process sending to the Gateway gets, however configured. */
export function gatewayClaudeEnvironment(baseUrl: string | undefined): Record<string, string> {
  if (URL.parse(baseUrl?.trim() ?? "")?.origin !== libraosGatewayOrigin()) return {};
  return Object.fromEntries(CLAUDE_CODE_KEEP_MODEL.map((name) => [name, "1"]));
}

// The agent's own family drops its prefix (agentd's workers ask so) to keep its catalog options,
// and its full id is a row too, with the same options; a bare id equal to that name is the bare
// row's request. A slug depends on its id alone, so saved choices survive key changes. Other models
// keep their full id, their family and none of the agent's options (Codex would lend a GPT model's).
export function gatewayAgentModels(models: ReadonlyArray<LibraosGatewayModel>, family: string) {
  // An id the agent would send as another model is not offered, or kept whole when that avoids it.
  const sendsAsIs = family === "anthropic" ? claudeCodeSendsAsIs : () => true;
  const own = (id: string) => {
    const name = ownName(id, family);
    return name !== undefined && sendsAsIs(name) ? name : undefined;
  };
  const ownNames = new Set(models.flatMap((model) => own(model.id) ?? []));
  const ownModels: Array<CustomModelEntry> = [];
  const ownFullIds: Array<CustomModelEntry> = [];
  const other: Array<CustomModelEntry> = [];
  for (const model of models) {
    const named = model.name ? { name: model.name } : {};
    const name = own(model.id);
    if (name !== undefined) {
      ownModels.push({ slug: name, ...named });
      // No options here: the snapshot and Claude's runtime catalog give it those of `name`.
      ownFullIds.push({ slug: model.id, ...named, subProvider: family });
      continue;
    }
    if (ownNames.has(model.id) || !sendsAsIs(model.id)) continue;
    const owner = model.id.split("/")[0] ?? "";
    other.push({
      slug: model.id,
      ...named,
      ...(owner !== "" && model.id.includes("/") ? { subProvider: owner } : {}),
      capabilities: { optionDescriptors: [] },
    });
  }
  return [...ownModels, ...ownFullIds, ...other];
}

type ListedAgent = GatewayAgent | "opencode" | "pi";

// On the Enterprise plan the Gateway serves each of these families only from its vendor's agent
// (403 agent_not_allowed otherwise). Gemini is not bound yet: Console serves it from any agent
// until its Gemini-native route (cloud#901) ships. Antigravity · LibraOS lists agy's own catalog.
const ENTERPRISE_FAMILY_AGENTS: ReadonlyMap<string, ListedAgent> = new Map([
  ["anthropic", "claude"],
  ["openai", "codex"],
]);

const enterpriseAllows = (id: string, agent: ListedAgent) => {
  const bound = ENTERPRISE_FAMILY_AGENTS.get(id.split("/")[0] ?? "");
  return bound === undefined || bound === agent;
};

/** The models `agent` may call on an Enterprise account; other families stay in every agent. */
function enterpriseAgentModels(
  models: ReadonlyArray<LibraosGatewayModel>,
  agent: ListedAgent,
): ReadonlyArray<LibraosGatewayModel> {
  return models.filter((model) => enterpriseAllows(model.id, agent));
}

/**
 * The same split of a key's models as `gatewayAgentModels(…, family)` lists them (an own model
 * without its prefix stays); `family` undefined is an agent of neither family, as opencode.
 */
export function enterpriseKeyModels(
  models: ReadonlyArray<CustomModelSetting>,
  family: "anthropic" | "openai" | undefined,
): ReadonlyArray<CustomModelSetting> {
  const agent = family === "anthropic" ? "claude" : family === "openai" ? "codex" : "opencode";
  return models.filter((model) =>
    enterpriseAllows(typeof model === "string" ? model : model.slug, agent),
  );
}

const tomlString = (value: string) => JSON.stringify(value);
// Single quotes keep each `-c key="value"` one argument through the launch-argument tokenizer.
const codexConfigArg = (key: string, value: string) => `-c '${key}=${tomlString(value)}'`;

type GatewayAgent = "claude" | "codex";

/** Where a gateway's instances point and how they authenticate; one per gateway. */
interface GatewayShape extends PiGatewayTarget {
  readonly ids: Readonly<Record<GatewayAgent | "opencode" | "pi", ProviderInstanceId>> & {
    readonly antigravity?: ProviderInstanceId;
  };
  /** The provider id in Codex's and opencode's config. */
  readonly providerId: string;
  readonly name: string;
  /** What follows `<Agent> · ` in the agents' display names. */
  readonly agentSuffix: string;
  /** Claude Code's `ANTHROPIC_BASE_URL`, without `/v1`. */
  readonly origin: string;
  /** Codex's and opencode's base URL, ending in `/v1`. */
  readonly base: string;
  /** The variable Codex and opencode read the key from; null when the gateway takes none. */
  readonly keyEnv: string | null;
  readonly opencodeNpm: string;
  /** The agents besides opencode and Pi that speak the gateway's format. */
  readonly agents: ReadonlyArray<GatewayAgent>;
  /** Pi speaks the gateway's format (OpenAI's). */
  readonly pi: boolean;
  /** Antigravity's `GOOGLE_GEMINI_BASE_URL`: the gateway serves Gemini's own API there. */
  readonly geminiBase: string | null;
  /** Antigravity lists the gateway's Gemini models (`split(…, "antigravity")`), else agy's own. */
  readonly listsGeminiModels: boolean;
  /** A rename rewrites the provider name inside opencode's config. */
  readonly renamable: boolean;
  /** Variables set to "1" for Claude Code, added to agents connected before they existed. */
  readonly claudeEnvironment: ReadonlyArray<string>;
  /**
   * Claude Code launches at this origin send the key this app connected (claudeGatewayKey.ts), read
   * at each launch, so its agent keeps no copy that could outlive a sign-out or a new key.
   */
  readonly claudeSendsConnectedKey: boolean;
  readonly agentModels: (
    models: ReadonlyArray<LibraosGatewayModel>,
    agent: GatewayAgent,
  ) => ReadonlyArray<CustomModelSetting>;
}

const LIBRAOS_SHAPE: GatewayShape = {
  ids: GATEWAY_INSTANCE_IDS,
  providerId: PROVIDER_ID,
  name: DISPLAY_SUFFIX,
  agentSuffix: AGENT_SUFFIX,
  // Getters: a development run moves the Gateway at start, after this module loads.
  get origin() {
    return libraosGatewayOrigin();
  },
  get base() {
    return `${libraosGatewayOrigin()}/v1`;
  },
  keyEnv: KEY_ENV,
  opencodeNpm: "@ai-sdk/openai-compatible",
  agents: ["claude", "codex"],
  pi: true,
  get geminiBase() {
    return libraosGatewayOrigin();
  },
  listsGeminiModels: false,
  renamable: false,
  claudeEnvironment: CLAUDE_CODE_KEEP_MODEL,
  claudeSendsConnectedKey: true,
  // Every key model runs on both agents, by the rules of `gatewayAgentModels`.
  agentModels: (models, agent) =>
    gatewayAgentModels(models, agent === "claude" ? "anthropic" : "openai"),
};

function codexConnection(shape: GatewayShape): ReadonlyArray<readonly [string, string]> {
  const prefix = `model_providers.${shape.providerId}`;
  // By this exact name Codex takes a provider for OpenAI's own and asks it for
  // /v1/responses/compact, which gateways lack.
  const name = shape.name === "OpenAI" ? `OpenAI (${new URL(shape.base).host})` : shape.name;
  return [
    ["model_provider", shape.providerId],
    [`${prefix}.name`, name],
    [`${prefix}.base_url`, shape.base],
    ...(shape.keyEnv === null ? [] : [[`${prefix}.env_key`, shape.keyEnv] as const]),
    [`${prefix}.wire_api`, "responses"],
  ];
}

const codexLaunchArgs = (shape: GatewayShape): string =>
  codexConnection(shape)
    .map(([key, value]) => codexConfigArg(key, value))
    .join(" ");

/** A Codex agent's stored arguments with `shape`'s connection; the ones the person added stay. */
function withCodexConnection(config: Record<string, unknown>, shape: GatewayShape): string {
  const written = (key: string) =>
    new RegExp(`-c '${key.replaceAll(".", "\\.")}="(?:[^"\\\\]|\\\\.)*"'`, "g");
  let args = typeof config.launchArgs === "string" ? config.launchArgs : "";
  // Codex refuses to start on a key variable that isn't set.
  if (shape.keyEnv === null)
    args = args.replace(written(`model_providers.${shape.providerId}.env_key`), "");
  for (const [key, value] of codexConnection(shape)) {
    const fresh = codexConfigArg(key, value);
    args = written(key).test(args) ? args.replace(written(key), () => fresh) : `${args} ${fresh}`;
  }
  return args.trim();
}

export const codexGatewayLaunchArgs = (): string => codexLaunchArgs(LIBRAOS_SHAPE);

/** opencode's inline config: the gateway as its only provider, the key read from the env. */
function opencodeGatewayConfig(
  shape: GatewayShape,
  models: ReadonlyArray<LibraosGatewayModel>,
): string {
  const first = models.find((model) => model.id.startsWith("anthropic/")) ?? models[0];
  return JSON.stringify({
    enabled_providers: [shape.providerId],
    ...(first ? { model: `${shape.providerId}/${first.id}` } : {}),
    provider: {
      [shape.providerId]: {
        npm: shape.opencodeNpm,
        name: shape.name,
        options: {
          baseURL: shape.base,
          ...(shape.keyEnv === null ? {} : { apiKey: `{env:${shape.keyEnv}}` }),
        },
        models: Object.fromEntries(
          models.map((model) => [model.id, model.name ? { name: model.name } : {}]),
        ),
      },
    },
  });
}

/** Where Pi sends a gateway's requests: its own provider in models.json, the only one there. */
export interface PiGatewayTarget {
  readonly providerId: string;
  /** Ending in `/v1`. */
  readonly base: string;
  /** The variable the key is read from; null when the gateway takes none. */
  readonly keyEnv: string | null;
}

/** Pi reads models.json and settings.json from here instead of ~/.pi/agent. */
const PI_AGENT_DIR_ENV = "PI_CODING_AGENT_DIR";

/** Pi's slug for a gateway model is `<provider>/<id>`; listing them shows a refresh at once. */
const piGatewayModels = (target: PiGatewayTarget, models: ReadonlyArray<LibraosGatewayModel>) =>
  models.map((model) => ({
    slug: `${target.providerId}/${model.id}`,
    ...(model.name ? { name: model.name } : {}),
  }));

/**
 * The files of a gateway's Pi agent directory. models.json names the key's variable, never the
 * key. settings.json keeps what Pi wrote there and points its default model at the gateway's when
 * the one it has is gone.
 */
export function piGatewayFiles(
  target: PiGatewayTarget,
  models: ReadonlyArray<LibraosGatewayModel>,
  currentSettings: string | undefined,
): { readonly models: string; readonly settings: string } {
  const modelsJson = {
    providers: {
      [target.providerId]: {
        baseUrl: target.base,
        api: "openai-completions",
        // Pi will not use a provider without a key; a keyless gateway ignores this one.
        apiKey: target.keyEnv === null ? "none" : `$${target.keyEnv}`,
        models: models.map((model) => ({
          id: model.id,
          ...(model.name ? { name: model.name } : {}),
        })),
      },
    },
  };
  let parsed: unknown;
  try {
    parsed = currentSettings === undefined ? undefined : JSON.parse(currentSettings);
  } catch {
    parsed = undefined;
  }
  const settings: Record<string, unknown> = isRecord(parsed) ? { ...parsed } : {};
  const kept =
    settings.defaultProvider === target.providerId &&
    models.some((model) => model.id === settings.defaultModel);
  const first = models.find((model) => model.id.startsWith("anthropic/")) ?? models[0];
  if (!kept && first !== undefined) {
    settings.defaultProvider = target.providerId;
    settings.defaultModel = first.id;
  }
  return {
    models: `${JSON.stringify(modelsJson, null, 2)}\n`,
    settings: `${JSON.stringify(settings, null, 2)}\n`,
  };
}

/** models.json with the gateway's provider at `target.base`; undefined when it is already. */
export function pointPiGatewayModels(current: string, target: PiGatewayTarget): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(current);
  } catch {
    return undefined;
  }
  const providers = isRecord(parsed) ? parsed.providers : undefined;
  const provider = isRecord(providers) ? providers[target.providerId] : undefined;
  if (!isRecord(provider) || provider.baseUrl === target.base) return undefined;
  provider.baseUrl = target.base;
  return `${JSON.stringify(parsed, null, 2)}\n`;
}

export const LIBRAOS_PI_TARGET: PiGatewayTarget = {
  providerId: PROVIDER_ID,
  // Pi reads its base URL from models.json alone, so the file names the relay while it runs.
  get base() {
    return `${libraosAgentOrigin()}/v1`;
  },
  keyEnv: KEY_ENV,
};

const AGENT_LABELS = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["opencode", "opencode"],
  ["pi", "Pi"],
  ["antigravity", "Antigravity"],
] as const;
const secret = (name: string, value: string) => ({ name, value, sensitive: true });
const plain = (name: string, value: string) => ({ name, value, sensitive: false });

type GatewayInstances = ReadonlyArray<{
  readonly instanceId: ProviderInstanceId;
  readonly instance: ProviderInstanceConfig;
}>;

/** Each agent's share of a gateway's models; all of them when unsplit. */
type AgentSplit = (
  models: ReadonlyArray<LibraosGatewayModel>,
  agent: ListedAgent | "antigravity",
) => ReadonlyArray<LibraosGatewayModel>;
const unsplit: AgentSplit = (models) => models;
const splitFor = (enterprise: boolean): AgentSplit =>
  enterprise ? (models, agent) => enterpriseAgentModels(models, agent as ListedAgent) : unsplit;

/**
 * A custom gateway's models for each agent, by the agents the gateway holds them to. A gateway
 * that said nothing gives Antigravity none, so it keeps agy's own list.
 */
const customGatewaySplit =
  (modelAgents: CustomGatewaySetting["modelAgents"]): AgentSplit =>
  (models, agent) =>
    modelAgents === undefined
      ? agent === "antigravity"
        ? []
        : models
      : models.filter((model) => customGatewayOffers(modelAgents, model.id, agent));

const listedModels = (models: ReadonlyArray<LibraosGatewayModel>) =>
  models.map((model) => ({ slug: model.id, ...(model.name ? { name: model.name } : {}) }));

function shapeInstances(
  shape: GatewayShape,
  key: string | null,
  models: ReadonlyArray<LibraosGatewayModel>,
  piAgentDir: string,
  split: AgentSplit = unsplit,
): GatewayInstances {
  const keyVariable = shape.keyEnv !== null && key !== null ? [secret(shape.keyEnv, key)] : [];
  const agents: Record<GatewayAgent, ProviderInstanceConfig> = {
    claude: {
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: `Claude Code · ${shape.agentSuffix}`,
      enabled: true,
      environment: [
        plain("ANTHROPIC_BASE_URL", shape.origin),
        ...(key === null || shape.claudeSendsConnectedKey
          ? []
          : [secret("ANTHROPIC_API_KEY", key)]),
        ...shape.claudeEnvironment.map((name) => plain(name, "1")),
      ],
      // The gateway's models replace Claude's catalog: any other model would fail there.
      config: {
        customModels: shape.agentModels(split(models, "claude"), "claude"),
        onlyCustomModels: true,
      },
    },
    codex: {
      driver: ProviderDriverKind.make("codex"),
      displayName: `Codex · ${shape.agentSuffix}`,
      enabled: true,
      environment: keyVariable,
      config: {
        setupMode: "existing",
        launchArgs: codexLaunchArgs(shape),
        customModels: shape.agentModels(split(models, "codex"), "codex"),
        onlyCustomModels: true,
      },
    },
  };
  return [
    ...shape.agents.map((agent) => ({ instanceId: shape.ids[agent], instance: agents[agent] })),
    {
      instanceId: shape.ids.opencode,
      instance: {
        driver: ProviderDriverKind.make("opencode"),
        displayName: `opencode · ${shape.agentSuffix}`,
        enabled: true,
        environment: [
          ...keyVariable,
          plain(OPENCODE_CONFIG_ENV, opencodeGatewayConfig(shape, split(models, "opencode"))),
        ],
        config: { enabled: true },
      },
    },
    ...(shape.pi
      ? [
          {
            instanceId: shape.ids.pi,
            instance: {
              driver: ProviderDriverKind.make("pi"),
              displayName: `Pi · ${shape.agentSuffix}`,
              enabled: true,
              environment: [...keyVariable, plain(PI_AGENT_DIR_ENV, piAgentDir)],
              config: { customModels: piGatewayModels(shape, split(models, "pi")) },
            },
          },
        ]
      : []),
    ...(shape.geminiBase !== null && shape.ids.antigravity !== undefined && key !== null
      ? [
          {
            instanceId: shape.ids.antigravity,
            instance: antigravityGatewayInstance(
              shape.agentSuffix,
              shape.geminiBase,
              key,
              shape.listsGeminiModels ? split(models, "antigravity") : [],
            ),
          },
        ]
      : []),
  ];
}

/**
 * agy 1.6.1 with a Gemini API key sends `GOOGLE_GEMINI_BASE_URL`/v1beta/… with no `modelProvider`
 * setting or separate HOME; the instance's own GEMINI_HOME keeps ~/.gemini untouched.
 */
function antigravityGatewayInstance(
  agentSuffix: string,
  geminiBase: string,
  key: string,
  models: ReadonlyArray<LibraosGatewayModel>,
): ProviderInstanceConfig {
  return {
    driver: ProviderDriverKind.make("antigravity"),
    displayName: `Antigravity · ${agentSuffix}`,
    enabled: true,
    environment: [plain(GEMINI_BASE_URL_ENV, geminiBase)],
    // The key is a secret setting: the settings file and clients get a reference, never the key.
    config: {
      authMethod: "gemini-api-key",
      apiKey: key,
      ...(models.length > 0 ? { customModels: listedModels(models) } : {}),
    },
  };
}

/**
 * `piAgentDir` is the directory the server keeps for the Pi agent's models.json; `enterprise`, the
 * account is on the Enterprise plan (Console's plans say so), splits the models by agent.
 */
export const gatewayProviderInstances = (
  key: string,
  models: ReadonlyArray<LibraosGatewayModel>,
  piAgentDir: string,
  enterprise = false,
): GatewayInstances => shapeInstances(LIBRAOS_SHAPE, key, models, piAgentDir, splitFor(enterprise));

/** The models the LibraOS Pi agent lists, for its models.json. */
export const libraosPiModels = (
  models: ReadonlyArray<LibraosGatewayModel>,
  enterprise: boolean,
): ReadonlyArray<LibraosGatewayModel> => splitFor(enterprise)(models, "pi");

export const CUSTOM_GATEWAY_KEY_ENV = "CUSTOM_GATEWAY_API_KEY";
const CUSTOM_ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** 8 characters of [a-z0-9]: a valid instance slug as `gw-<id>-…` and a bare TOML key as `gw_<id>`. */
export function newCustomGatewayId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => CUSTOM_ID_ALPHABET[byte % CUSTOM_ID_ALPHABET.length]).join("");
}

/** The custom gateway's key in the server's secret store. */
export const customGatewayKeySecret = (id: string) => `custom-gateway-key-${id}`;

export const customGatewayInstanceIds = (id: string) => ({
  claude: ProviderInstanceId.make(`gw-${id}-claude`),
  codex: ProviderInstanceId.make(`gw-${id}-codex`),
  opencode: ProviderInstanceId.make(`gw-${id}-opencode`),
  pi: ProviderInstanceId.make(`gw-${id}-pi`),
  antigravity: ProviderInstanceId.make(`gw-${id}-antigravity`),
});

/** The URL as entered without trailing slashes. */
export const trimGatewayUrl = (url: string): string => url.trim().replace(/\/+$/, "");

export interface CustomGatewayInput {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly format: CustomGatewayFormat;
  readonly key: string | null;
  readonly modelAgents?: CustomGatewaySetting["modelAgents"];
}

function customShape(gateway: Omit<CustomGatewayInput, "key">, hasKey: boolean): GatewayShape {
  const url = trimGatewayUrl(gateway.url);
  const origin = url.replace(/\/v1$/, "");
  return {
    ids: customGatewayInstanceIds(gateway.id),
    providerId: `gw_${gateway.id}`,
    name: gateway.name,
    agentSuffix: gateway.name,
    origin,
    base: `${origin}/v1`,
    keyEnv: hasKey ? CUSTOM_GATEWAY_KEY_ENV : null,
    opencodeNpm: gateway.format === "anthropic" ? "@ai-sdk/anthropic" : "@ai-sdk/openai-compatible",
    agents: customGatewayAgentsOf(gateway.format).filter(
      (agent) => agent === "claude" || agent === "codex",
    ),
    // Pi's anthropic-messages API would serve the other format; untested, so not offered yet.
    pi: gateway.format !== "anthropic",
    // A gateway in both formats is taken to serve Gemini's own API at its origin (`/v1beta`) too.
    geminiBase: customGatewayAgentsOf(gateway.format).includes("antigravity") ? origin : null,
    listsGeminiModels: true,
    renamable: true,
    claudeEnvironment: [],
    claudeSendsConnectedKey: false,
    // A custom gateway's ids are what its agents ask for, as given.
    agentModels: listedModels,
  };
}

/** The Pi target of a custom gateway, `hasKey` when it keeps a key. */
export const customPiTarget = (
  gateway: Pick<CustomGatewayInput, "id" | "url">,
  hasKey: boolean,
): PiGatewayTarget => {
  const { providerId, base, keyEnv } = customShape(
    { ...gateway, name: "", format: "openai" },
    hasKey,
  );
  return { providerId, base, keyEnv };
};

const GATEWAY_ACCENT_COLORS = [
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#db2777",
  "#7c3aed",
  "#0891b2",
  "#dc2626",
  "#65a30d",
] as const;

/** A color no provider has yet, so a new gateway's agents stand apart; the least used once all are taken. */
export function nextGatewayAccentColor(current: ProviderInstanceConfigMap): string {
  const uses = (color: string) =>
    Object.values(current).filter((instance) => instance.accentColor?.toLowerCase() === color)
      .length;
  return GATEWAY_ACCENT_COLORS.reduce((best, color) => (uses(color) < uses(best) ? color : best));
}

export function extendCustomGatewayInstances(
  current: ProviderInstanceConfigMap,
  gateway: CustomGatewayInput & {
    readonly models: ReadonlyArray<LibraosGatewayModel>;
    readonly piAgentDir: string;
  },
  agent: GatewayAgent,
  addedKey: boolean,
  addPi: boolean,
): ProviderInstanceConfigMap {
  const shape = customShape(gateway, gateway.key !== null);
  const split = customGatewaySplit(gateway.modelAgents);
  const instances = shapeInstances(shape, gateway.key, gateway.models, gateway.piAgentDir, split);
  const next: Record<string, ProviderInstanceConfig> = { ...current };
  const accentColor =
    Object.values(shape.ids).flatMap((id) => current[id]?.accentColor ?? [])[0] ??
    nextGatewayAccentColor(current);
  for (const { instanceId, instance } of instances) {
    const existing = current[instanceId];
    if (existing === undefined) {
      if (instanceId === shape.ids[agent] || (addPi && instanceId === shape.ids.pi)) {
        next[instanceId] = { ...instance, accentColor };
      }
      continue;
    }
    const environment = existing.environment ?? [];
    if (instanceId === shape.ids.opencode) {
      if (!addedKey) continue;
      const inline = environment.find((variable) => variable.name === OPENCODE_CONFIG_ENV)?.value;
      const config = patchOpencodeGatewayConfig(
        shape,
        typeof inline === "string" ? inline : undefined,
        split(gateway.models, "opencode"),
        true,
      );
      next[instanceId] = {
        ...existing,
        environment: [
          ...environment.filter(
            (variable) =>
              variable.name !== OPENCODE_CONFIG_ENV && variable.name !== CUSTOM_GATEWAY_KEY_ENV,
          ),
          ...(gateway.key !== null ? [secret(CUSTOM_GATEWAY_KEY_ENV, gateway.key)] : []),
          plain(OPENCODE_CONFIG_ENV, config),
        ],
      };
    } else if (addedKey && gateway.key !== null && instanceId !== shape.ids.claude) {
      next[instanceId] = {
        ...existing,
        environment: [
          ...environment.filter((variable) => variable.name !== CUSTOM_GATEWAY_KEY_ENV),
          secret(CUSTOM_GATEWAY_KEY_ENV, gateway.key),
        ],
        ...(instanceId === shape.ids.codex
          ? {
              config: {
                ...(isRecord(existing.config) ? existing.config : {}),
                launchArgs: withCodexConnection(
                  isRecord(existing.config) ? existing.config : {},
                  shape,
                ),
              },
            }
          : {}),
      };
    }
  }
  return next;
}

export const customGatewayInstances = (
  gateway: CustomGatewayInput & {
    readonly models: ReadonlyArray<LibraosGatewayModel>;
    readonly piAgentDir: string;
  },
): GatewayInstances =>
  shapeInstances(
    customShape(gateway, gateway.key !== null),
    gateway.key,
    gateway.models,
    gateway.piAgentDir,
    customGatewaySplit(gateway.modelAgents),
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The inline config with only the Gateway provider's models, and a default it lost, replaced. */
function patchOpencodeGatewayConfig(
  shape: GatewayShape,
  current: string | undefined,
  models: ReadonlyArray<LibraosGatewayModel>,
  updateConnection = false,
): string {
  const fresh = opencodeGatewayConfig(shape, models);
  let parsed: unknown;
  try {
    parsed = current === undefined ? undefined : JSON.parse(current);
  } catch {
    parsed = undefined;
  }
  if (!isRecord(parsed)) return fresh;
  const served = JSON.parse(fresh) as {
    model?: string;
    provider: Record<string, { npm: string; options: Record<string, string> }>;
  };
  const providers = isRecord(parsed.provider) ? parsed.provider : {};
  const ownEntry = providers[shape.providerId];
  const own = isRecord(ownEntry) ? ownEntry : {};
  const ownModels = isRecord(own.models) ? own.models : {};
  const next: Record<string, unknown> = { ...parsed };
  const model = typeof parsed.model === "string" ? parsed.model : undefined;
  const lost =
    model === undefined ||
    (model.startsWith(`${shape.providerId}/`) &&
      !models.some((entry) => `${shape.providerId}/${entry.id}` === model));
  if (lost) {
    if (served.model === undefined) delete next.model;
    else next.model = served.model;
  }
  next.provider = {
    ...providers,
    [shape.providerId]: {
      ...own,
      ...(updateConnection
        ? {
            npm: shape.opencodeNpm,
            options: {
              ...(isRecord(own.options) ? own.options : {}),
              ...served.provider[shape.providerId]?.options,
            },
          }
        : {}),
      // A rename reaches opencode's own provider name; LibraOS Gateway's is its user's to edit.
      ...(shape.renamable ? { name: shape.name } : {}),
      models: Object.fromEntries(
        models.map((entry) => [
          entry.id,
          ownModels[entry.id] ?? (entry.name ? { name: entry.name } : {}),
        ]),
      ),
    },
  };
  return JSON.stringify(next);
}

/**
 * The Gateway agents still named as builds before 0.5.1 named them (`Pi · LibraOS Gateway`) take
 * the shorter name; a name the person changed stays. Returns `current` itself when nothing changes.
 */
export function withShortGatewayNames(
  current: ProviderInstanceConfigMap,
): ProviderInstanceConfigMap {
  const next: Record<string, ProviderInstanceConfig> = { ...current };
  let changed = false;
  for (const [agent, label] of AGENT_LABELS) {
    const instanceId = GATEWAY_INSTANCE_IDS[agent];
    const existing = current[instanceId];
    if (existing?.displayName !== `${label} · ${DISPLAY_SUFFIX}`) continue;
    next[instanceId] = { ...existing, displayName: `${label} · ${AGENT_SUFFIX}` };
    changed = true;
  }
  return changed ? next : current;
}

/** The key the opencode Gateway agent sends, when it is not `connected` (settings with secrets). */
export function opencodeOwnGatewayKey(
  current: ProviderInstanceConfigMap,
  connected: string,
): string | undefined {
  const value = current[GATEWAY_INSTANCE_IDS.opencode]?.environment?.find(
    (variable) => variable.name === KEY_ENV,
  )?.value;
  const key = typeof value === "string" ? value.trim() : undefined;
  return key && key !== connected ? key : undefined;
}

/**
 * Only the Gateway agents' model lists change; `models: null` (not asked yet) keeps them. opencode
 * takes the list (`opencodeModels`) and plan (`opencodeEnterprise`) of the key it sends.
 * `enterprise` splits the lists by agent. Returns `current` itself when nothing changes.
 */
export const withGatewayModels = (
  current: ProviderInstanceConfigMap,
  models: ReadonlyArray<LibraosGatewayModel> | null,
  opencodeModels: ReadonlyArray<LibraosGatewayModel> | null = models,
  enterprise = false,
  opencodeEnterprise = enterprise,
): ProviderInstanceConfigMap =>
  withShapeModels(
    LIBRAOS_SHAPE,
    current,
    models,
    opencodeModels,
    splitFor(enterprise),
    splitFor(opencodeEnterprise),
  );

const slugOf = (model: unknown) =>
  typeof model === "string"
    ? model
    : isRecord(model) && typeof model.slug === "string"
      ? model.slug
      : undefined;

/**
 * The Gateway agents' saved lists less the models Enterprise moves to another agent: for an
 * upgrade Console reports while the Gateway lists no models to split (a start in its outage).
 * opencode sending a key other than `connected` keeps its own. `current` itself when unchanged.
 */
export function withEnterpriseSavedModels(
  current: ProviderInstanceConfigMap,
  connected: string,
): ProviderInstanceConfigMap {
  const next: Record<string, ProviderInstanceConfig> = { ...current };
  let changed = false;
  const lists = [
    ["claude", ""],
    ["codex", ""],
    ["pi", `${PROVIDER_ID}/`],
  ] as const;
  for (const [agent, prefix] of lists) {
    const instanceId = GATEWAY_INSTANCE_IDS[agent];
    const instance = current[instanceId];
    const config = isRecord(instance?.config) ? instance.config : undefined;
    if (instance === undefined || !Array.isArray(config?.customModels)) continue;
    const kept = config.customModels.filter((model: unknown) => {
      const slug = slugOf(model);
      return slug === undefined || enterpriseAllows(slug.slice(prefix.length), agent);
    });
    if (kept.length === config.customModels.length) continue;
    next[instanceId] = { ...instance, config: { ...config, customModels: kept } };
    changed = true;
  }
  const opencode = current[GATEWAY_INSTANCE_IDS.opencode];
  const inline = opencode?.environment?.find((variable) => variable.name === OPENCODE_CONFIG_ENV);
  const listed = typeof inline?.value === "string" ? opencodeConfigModels(inline.value) : null;
  if (
    opencode !== undefined &&
    typeof inline?.value === "string" &&
    listed !== null &&
    opencodeOwnGatewayKey(current, connected) === undefined
  ) {
    const kept = listed.filter((model) => enterpriseAllows(model.id, "opencode"));
    if (kept.length !== listed.length) {
      const value = patchOpencodeGatewayConfig(LIBRAOS_SHAPE, inline.value, kept);
      next[GATEWAY_INSTANCE_IDS.opencode] = {
        ...opencode,
        environment: (opencode.environment ?? []).map((variable) =>
          variable === inline ? { ...variable, value } : variable,
        ),
      };
      changed = true;
    }
  }
  return changed ? next : current;
}

/** The Pi Gateway agent's saved list as the Gateway names its models; null without the agent. */
export function savedLibraosPiModels(
  current: ProviderInstanceConfigMap,
): ReadonlyArray<LibraosGatewayModel> | null {
  const config = current[GATEWAY_INSTANCE_IDS.pi]?.config;
  if (!isRecord(config) || !Array.isArray(config.customModels)) return null;
  const prefix = `${PROVIDER_ID}/`;
  return config.customModels.flatMap((model: unknown) => {
    const slug = slugOf(model);
    if (slug === undefined || !slug.startsWith(prefix)) return [];
    const name = isRecord(model) && typeof model.name === "string" ? { name: model.name } : {};
    return [{ id: slug.slice(prefix.length), ...name }];
  });
}

/** The models in a gateway's opencode inline config, under `providerId`; null if unreadable. */
function opencodeConfigModels(
  inline: string,
  providerId = PROVIDER_ID,
): ReadonlyArray<LibraosGatewayModel> | null {
  try {
    const parsed: unknown = JSON.parse(inline);
    const provider =
      isRecord(parsed) && isRecord(parsed.provider) ? parsed.provider[providerId] : null;
    const models = isRecord(provider) && isRecord(provider.models) ? provider.models : null;
    return models === null ? null : Object.keys(models).map((model) => ({ id: model }));
  } catch {
    return null;
  }
}

/**
 * The model list a custom gateway's agents have now, null without any agent. Each agent may list
 * only its share (`modelAgents`), so the list joins theirs.
 */
export function customGatewayModels(
  current: ProviderInstanceConfigMap,
  id: string,
): ReadonlyArray<LibraosGatewayModel> | null {
  const ids = customGatewayInstanceIds(id);
  const lists: Array<ReadonlyArray<LibraosGatewayModel>> = [];
  const listed = (instanceId: ProviderInstanceId, prefix = "") => {
    const config = current[instanceId]?.config;
    if (!isRecord(config) || !Array.isArray(config.customModels)) return;
    lists.push(
      config.customModels.flatMap((model: unknown) =>
        isRecord(model) && typeof model.slug === "string" && model.slug.startsWith(prefix)
          ? [
              {
                id: model.slug.slice(prefix.length),
                ...(typeof model.name === "string" ? { name: model.name } : {}),
              },
            ]
          : [],
      ),
    );
  };
  listed(ids.codex);
  listed(ids.claude);
  // Pi's slugs carry its provider id in front of the gateway's.
  listed(ids.pi, `gw_${id}/`);
  // opencode keeps its list in its inline config.
  const inline = current[ids.opencode]?.environment?.find(
    (variable) => variable.name === OPENCODE_CONFIG_ENV,
  )?.value;
  const opencode = typeof inline === "string" ? opencodeConfigModels(inline, `gw_${id}`) : null;
  if (opencode !== null) lists.push(opencode);
  listed(ids.antigravity);
  if (lists.length === 0) return null;
  const seen = new Set<string>();
  return lists.flat().filter((model) => !seen.has(model.id) && seen.add(model.id));
}

/**
 * A custom gateway's agents sending `key` to its current address: each one there gets the variables
 * and Antigravity key a new one would. The rest of what the person set stays: on or off, name, their
 * own variables, Codex arguments and opencode settings.
 */
export function withCustomGatewayKey(
  current: ProviderInstanceConfigMap,
  gateway: CustomGatewayInput & {
    readonly models: ReadonlyArray<LibraosGatewayModel>;
    readonly piAgentDir: string;
  },
): ProviderInstanceConfigMap {
  const shape = customShape(gateway, gateway.key !== null);
  const opencodeModels = customGatewaySplit(gateway.modelAgents)(gateway.models, "opencode");
  const next: Record<string, ProviderInstanceConfig> = { ...current };
  for (const { instanceId, instance } of customGatewayInstances(gateway)) {
    const existing = current[instanceId];
    if (existing === undefined) continue;
    const config = isRecord(existing.config) ? existing.config : {};
    const fresh = isRecord(instance.config) ? instance.config : {};
    const stored = existing.environment ?? [];
    const connection = (instance.environment ?? []).map((variable) => {
      if (variable.name !== OPENCODE_CONFIG_ENV) return variable;
      const inline = stored.find(({ name }) => name === OPENCODE_CONFIG_ENV)?.value;
      return plain(
        OPENCODE_CONFIG_ENV,
        patchOpencodeGatewayConfig(
          shape,
          typeof inline === "string" ? inline : undefined,
          opencodeModels,
          true,
        ),
      );
    });
    next[instanceId] = {
      ...existing,
      environment: [
        ...stored.filter(({ name }) => !connection.some((variable) => variable.name === name)),
        ...connection,
      ],
      config: {
        ...config,
        ...(fresh.apiKey === undefined ? {} : { apiKey: fresh.apiKey }),
        ...(instanceId === shape.ids.codex
          ? { launchArgs: withCodexConnection(config, shape) }
          : {}),
      },
    };
  }
  return next;
}

/** A custom gateway's agents given its current name and model list, `current` when unchanged. */
export function withCustomGateway(
  current: ProviderInstanceConfigMap,
  gateway: Omit<CustomGatewayInput, "key">,
  models: ReadonlyArray<LibraosGatewayModel> | null,
): ProviderInstanceConfigMap {
  const ids = customGatewayInstanceIds(gateway.id);
  const codex = current[ids.codex];
  const hasKey = [ids.codex, ids.opencode, ids.pi].some((id) =>
    current[id]?.environment?.some((variable) => variable.name === CUSTOM_GATEWAY_KEY_ENV),
  );
  const shape = customShape(gateway, hasKey);
  const named: Record<string, ProviderInstanceConfig> = { ...current };
  for (const [agent, label] of AGENT_LABELS) {
    const existing = current[ids[agent]];
    if (existing !== undefined)
      named[ids[agent]] = { ...existing, displayName: `${label} · ${gateway.name}` };
  }
  // A gateway added before its agents had a color gets one now.
  const own = Object.values(ids).filter((id) => named[id] !== undefined);
  if (own.length > 0 && own.every((id) => named[id]!.accentColor === undefined)) {
    const accentColor = nextGatewayAccentColor(current);
    for (const id of own) named[id] = { ...named[id]!, accentColor };
  }
  if (codex !== undefined) {
    const config = isRecord(codex.config) ? codex.config : {};
    named[ids.codex] = {
      ...named[ids.codex]!,
      config: { ...config, launchArgs: withCodexConnection(config, shape) },
    };
  }
  const list = models ?? customGatewayModels(current, gateway.id);
  const split = customGatewaySplit(gateway.modelAgents);
  const next = withShapeModels(shape, named, list, list, split);
  return JSON.stringify(next) === JSON.stringify(current) ? current : next;
}

/**
 * Only the gateway agents' model lists change; `models: null` (not asked yet) keeps them and marks
 * Claude and Codex limited to them. opencode keeps its list in its config, so it takes the list of
 * the key it sends as `opencodeModels`. Returns `current` itself when nothing changes.
 */
function withShapeModels(
  shape: GatewayShape,
  current: ProviderInstanceConfigMap,
  models: ReadonlyArray<LibraosGatewayModel> | null,
  opencodeModels: ReadonlyArray<LibraosGatewayModel> | null,
  split: AgentSplit = unsplit,
  opencodeSplit: AgentSplit = split,
): ProviderInstanceConfigMap {
  const next: Record<string, ProviderInstanceConfig> = { ...current };
  let changed = false;
  const set = (instanceId: ProviderInstanceId, instance: ProviderInstanceConfig) => {
    if (JSON.stringify(instance) === JSON.stringify(current[instanceId])) return;
    next[instanceId] = instance;
    changed = true;
  };
  for (const agent of ["claude", "codex"] as const) {
    const instanceId = shape.ids[agent];
    const existing = current[instanceId];
    if (existing === undefined) continue;
    const config = isRecord(existing.config) ? existing.config : {};
    const stored = existing.environment ?? [];
    // An agent signed in by an older build holds a copy of the key; launches send the connected
    // one, so the copy goes. One beside another address is that endpoint's and stays.
    const dropsStoredKey =
      agent === "claude" &&
      shape.claudeSendsConnectedKey &&
      stored.some(
        (variable) => variable.name === "ANTHROPIC_BASE_URL" && variable.value === shape.origin,
      );
    const environment = dropsStoredKey
      ? stored.filter((variable) => variable.name !== "ANTHROPIC_API_KEY")
      : stored;
    // Claude agents connected before these variables existed get them too.
    const missing =
      agent === "claude"
        ? shape.claudeEnvironment.filter(
            (name) => !environment.some((variable) => variable.name === name),
          )
        : [];
    set(instanceId, {
      ...existing,
      ...(missing.length > 0 || environment.length !== stored.length
        ? { environment: [...environment, ...missing.map((name) => plain(name, "1"))] }
        : {}),
      config: {
        ...config,
        ...(models === null
          ? {}
          : { customModels: shape.agentModels(split(models, agent), agent) }),
        onlyCustomModels: true,
      },
    });
  }
  const opencode = current[shape.ids.opencode];
  if (opencode !== undefined) {
    const config = isRecord(opencode.config) ? opencode.config : {};
    const environment = opencode.environment ?? [];
    const existing = environment.find((variable) => variable.name === OPENCODE_CONFIG_ENV)?.value;
    const value =
      opencodeModels === null
        ? null
        : patchOpencodeGatewayConfig(
            shape,
            typeof existing === "string" ? existing : undefined,
            opencodeSplit(opencodeModels, "opencode"),
          );
    set(shape.ids.opencode, {
      ...opencode,
      // Its models live in OPENCODE_CONFIG_CONTENT; an older build let users add custom ones.
      ...(Array.isArray(config.customModels) && config.customModels.length > 0
        ? { config: { ...config, customModels: [] } }
        : {}),
      ...(value === null
        ? {}
        : {
            environment: environment.some((variable) => variable.name === OPENCODE_CONFIG_ENV)
              ? environment.map((variable) =>
                  variable.name === OPENCODE_CONFIG_ENV ? { ...variable, value } : variable,
                )
              : [...environment, plain(OPENCODE_CONFIG_ENV, value)],
          }),
    });
  }
  const pi = current[shape.ids.pi];
  if (pi !== undefined && models !== null) {
    const config = isRecord(pi.config) ? pi.config : {};
    set(shape.ids.pi, {
      ...pi,
      config: { ...config, customModels: piGatewayModels(shape, split(models, "pi")) },
    });
  }
  const antigravityId = shape.ids.antigravity;
  const antigravity = antigravityId === undefined ? undefined : current[antigravityId];
  if (shape.listsGeminiModels && antigravityId !== undefined && antigravity !== undefined) {
    const config = isRecord(antigravity.config) ? antigravity.config : {};
    const gemini = models === null ? null : split(models, "antigravity");
    if (gemini !== null) {
      const { customModels: _listed, ...rest } = config;
      set(antigravityId, {
        ...antigravity,
        config: gemini.length > 0 ? { ...rest, customModels: listedModels(gemini) } : rest,
      });
    }
  }
  return changed ? next : current;
}
