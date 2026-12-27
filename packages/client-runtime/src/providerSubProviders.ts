import {
  customGatewayIdOfInstance,
  isGatewayInstanceId,
  isWorkspaceGatewayInstanceId,
} from "@t3tools/contracts/customGateway";
import {
  isLibraosGatewayInstanceId,
  libraosGatewayOrigin,
} from "@t3tools/contracts/libraosGateway";
import { defaultInstanceIdForDriver } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderSubProvider } from "@t3tools/contracts/server";

export interface SubProviderGroup<Model> {
  readonly subProvider: ServerProviderSubProvider;
  readonly models: ReadonlyArray<Model>;
}

/**
 * Splits a provider's models into the ones outside any sub-provider, such as
 * "Default", and one group per sub-provider in the provider's order. A
 * signed-out sub-provider keeps its group, with no models.
 */
export function groupModelsBySubProvider<Model>(
  models: ReadonlyArray<Model>,
  subProviders: ReadonlyArray<ServerProviderSubProvider>,
  subProviderOf: (model: Model) => string | undefined,
): {
  readonly ungrouped: ReadonlyArray<Model>;
  readonly groups: ReadonlyArray<SubProviderGroup<Model>>;
} {
  const names = new Set(subProviders.map((subProvider) => subProvider.name));
  return {
    ungrouped: models.filter((model) => !names.has(subProviderOf(model) ?? "")),
    groups: subProviders.map((subProvider) => ({
      subProvider,
      models: models.filter((model) => subProviderOf(model) === subProvider.name),
    })),
  };
}

const MAKER_NAMES = new Map([
  ["anthropic", "Anthropic"],
  ["openai", "OpenAI"],
  ["gemini", "Google"],
  ["google", "Google"],
  ["qwen", "Qwen"],
  ["deepseek", "DeepSeek"],
  ["moonshotai", "Moonshot AI"],
  ["moonshot", "Moonshot AI"],
  ["z-ai", "Zhipu AI"],
  ["zai", "Zhipu AI"],
  ["zhipu", "Zhipu AI"],
  ["minimax", "MiniMax"],
  ["meta-llama", "Meta"],
  ["meta", "Meta"],
  ["mistralai", "Mistral AI"],
  ["mistral", "Mistral AI"],
  ["x-ai", "xAI"],
  ["xai", "xAI"],
]);

/**
 * The maker name to show for a sub-provider, which is often a model id's raw
 * family prefix such as `openai` or `Qwen`. Display only: grouping, selection
 * and the gateway keep the raw name.
 */
export function subProviderDisplayName(name: string): string {
  const known = MAKER_NAMES.get(name.toLowerCase());
  if (known !== undefined) return known;
  return name === name.toLowerCase() ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

const LIBRAOS_GATEWAY_NAME = "LibraOS Gateway";

/** The gateway an instance's models go through, by name, or null when it is not a gateway's. */
export function gatewayNameOfInstance(instanceId: string, displayName: string): string | null {
  if (isLibraosGatewayInstanceId(instanceId)) return LIBRAOS_GATEWAY_NAME;
  if (customGatewayIdOfInstance(instanceId) === null) return null;
  const [, ...gatewayName] = displayName.split(" · ");
  return gatewayName.length > 0 ? gatewayName.join(" · ") : null;
}

/**
 * A family section's title. A gateway's family names the gateway too: "Anthropic" alone reads
 * as a direct Anthropic connection when the requests go to the gateway.
 */
export function subProviderSectionTitle(name: string, gatewayName: string | null): string {
  const maker = subProviderDisplayName(name);
  return gatewayName === null ? maker : `${maker} · ${gatewayName}`;
}

/**
 * What a Claude agent signs in with, such as "Claude Pro" or "Claude API Key", or "LibraOS
 * Gateway" when its endpoint is the Gateway's. Another endpoint has its own badge in the picker.
 */
function claudeLoginLabel(auth: ServerProvider["auth"]): string | undefined {
  if (auth.endpoint !== undefined) {
    return URL.parse(auth.endpoint)?.origin === libraosGatewayOrigin()
      ? LIBRAOS_GATEWAY_NAME
      : undefined;
  }
  if (auth.status !== "authenticated") return undefined;
  return auth.label?.replace(/\s+subscription$/i, "");
}

/**
 * The name a picker gives where a provider's models run. A Claude agent's own instance names its
 * sign-in, so it reads apart from "Claude Code · LibraOS" and shows when a key wins over a login.
 */
export function providerSourceLabel(
  provider: Pick<ServerProvider, "instanceId" | "driver" | "auth">,
  displayName: string,
): string {
  if (
    provider.driver !== "claudeAgent" ||
    gatewayNameOfInstance(provider.instanceId, displayName)
  ) {
    return displayName;
  }
  const login = claudeLoginLabel(provider.auth);
  return login === undefined || displayName.endsWith(login)
    ? displayName
    : `${displayName} · ${login}`;
}

/** The LibraOS Gateway serves the instance's models: one of its agents, or an agent sent to it. */
export function isLibraosGatewaySource(provider: Pick<ServerProvider, "instanceId" | "auth">) {
  const { endpoint } = provider.auth;
  return (
    isLibraosGatewayInstanceId(provider.instanceId) ||
    (endpoint !== undefined && URL.parse(endpoint)?.origin === libraosGatewayOrigin())
  );
}

/**
 * Who pays for a turn: the user's own plan ("subscription"), the LibraOS plan's allowance ("plan",
 * the Gateway's agents on a key the sign-in made, or a company gateway Console counts), per token
 * ("metered"), or whichever LibraOS account owns a key the sign-in did not make ("gatewayKey").
 * Null when nobody can tell.
 */
export type ProviderBillingRoute = "subscription" | "plan" | "metered" | "gatewayKey";

/**
 * The LibraOS sign-in on the local Engine, each null until read: whether its account has a plan
 * allowance, and whether the key of the Gateway's own agents was made by signing in, not pasted.
 */
export interface LibraosSignInFacts {
  readonly plan: boolean | null;
  readonly keyFromSignIn: boolean | null;
  /**
   * The environment is a workspace on the account's company gateway, and Console counts that
   * gateway's use on the plan (core#2159).
   */
  readonly companyPlan?: boolean;
}

export function providerBillingRoute(
  provider: Pick<ServerProvider, "instanceId" | "auth">,
  libraos: LibraosSignInFacts,
): ProviderBillingRoute | null {
  const { auth } = provider;
  if (isLibraosGatewayInstanceId(provider.instanceId)) {
    if (libraos.keyFromSignIn === false) return "gatewayKey";
    if (libraos.keyFromSignIn === null || libraos.plan === null) return null;
    return libraos.plan ? "plan" : "metered";
  }
  if (libraos.companyPlan && isWorkspaceGatewayInstanceId(provider.instanceId)) return "plan";
  // A key typed into an agent or a custom gateway may be another LibraOS account's.
  if (isLibraosGatewaySource(provider)) return "gatewayKey";
  if (auth.endpoint !== undefined) return null;
  if (customGatewayIdOfInstance(provider.instanceId) !== null) return null;
  if (auth.status !== "authenticated") return null;
  if (auth.type === "apiKey") return "metered";
  if (auth.type === "chatgpt" || /\bsubscription$/i.test(auth.label ?? "")) return "subscription";
  return null;
}

/**
 * The subscription a source's turns are billed to, by its product name: "Claude Max" for a
 * "Claude Max Subscription" sign-in, the label of a ChatGPT one. Null when the source bills no
 * subscription or its sign-in names none.
 */
export function providerSubscriptionName(
  provider: Pick<ServerProvider, "instanceId" | "auth">,
): string | null {
  // A subscription route never depends on the LibraOS sign-in.
  if (providerBillingRoute(provider, { plan: null, keyFromSignIn: null }) !== "subscription") {
    return null;
  }
  return provider.auth.label?.trim().replace(/\s*subscription$/i, "") || null;
}

/** Whose models a composer's selection uses; each client words it. Never the agent's name. */
export type ComposerModelSource =
  | { readonly kind: "libraos" }
  | { readonly kind: "gateway"; readonly name: string }
  | { readonly kind: "plan"; readonly name: string }
  | { readonly kind: "subscription" }
  | { readonly kind: "apiKey" }
  | { readonly kind: "ownSignIn" };

/**
 * The source to name before the model in a composer: a gateway, or how the agent's own sign-in
 * is billed. Null when the agent has one source only, so there is nothing to tell apart.
 */
export function composerModelSource(
  provider: Pick<ServerProvider, "instanceId" | "driver" | "auth" | "displayName">,
  providers: Iterable<Pick<ServerProvider, "instanceId" | "driver">>,
): ComposerModelSource | null {
  if (isLibraosGatewayInstanceId(provider.instanceId)) return { kind: "libraos" };
  const gatewayName = gatewayNameOfInstance(provider.instanceId, provider.displayName ?? "");
  if (gatewayName !== null) return { kind: "gateway", name: gatewayName };
  if (provider.instanceId !== defaultInstanceIdForDriver(provider.driver)) return null;
  let sharesAgent = false;
  for (const other of providers) {
    if (other.driver === provider.driver && isGatewayInstanceId(other.instanceId)) {
      sharesAgent = true;
      break;
    }
  }
  if (!sharesAgent) return null;
  // A sign-in of the agent's own never depends on the LibraOS account.
  const route = providerBillingRoute(provider, { plan: null, keyFromSignIn: null });
  if (route === "metered") return { kind: "apiKey" };
  if (route !== "subscription") return { kind: "ownSignIn" };
  const name = providerSubscriptionName(provider);
  return name ? { kind: "plan", name } : { kind: "subscription" };
}
