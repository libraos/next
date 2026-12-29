import {
  threadAwaitsAdoption,
  threadCanStartHandoff,
} from "@t3tools/client-runtime/state/peerLinks";
import { readableModelName } from "@t3tools/client-runtime/agentd/model-names";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type CustomGatewaySetting,
  customGatewayOffers,
  type CustomGatewayAgent,
  isGatewayInstanceId,
  isWorkspaceGatewayInstanceId,
} from "@t3tools/contracts/customGateway";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  isLibraosGatewayInstanceId,
  LIBRAOS_GATEWAY_DRIVERS,
} from "@t3tools/contracts/libraosGateway";
import type { ModelCapabilities } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  getProviderOptionCurrentValue,
  getProviderOptionDescriptors,
  normalizeSelectionOptions,
} from "@t3tools/shared/model";

import { type CompanyCloud, isOwnChoice } from "./companyCloud.logic";
import { gatewayAgentRank, gatewayModelName } from "./modelPickerGateway";

/** The thread can go on in Cloud: one of this computer's, for an account on its company gateway. */
export function canContinueInCloud(input: {
  readonly engine: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly company: CompanyCloud;
  /** LibraOS models are turned off on this computer: a person's own gateway there no longer keeps
   * its chats from asking for Cloud, whose steps say how to bring the company's back. */
  readonly modelsOff?: boolean;
  readonly canMove: boolean;
  readonly shell: Pick<
    EnvironmentThreadShell,
    "id" | "archivedAt" | "lineage" | "handoff" | "linkOrigin"
  > | null;
}): boolean {
  const { engine, threadRef, company, modelsOff, canMove, shell } = input;
  return (
    engine !== null &&
    threadRef?.environmentId === engine &&
    (company.state !== "none" || (modelsOff === true && isOwnChoice(company))) &&
    canMove &&
    shell !== null &&
    shell.archivedAt === null &&
    shell.lineage.sideChat !== true &&
    shell.lineage.relationshipToParent !== "subagent" &&
    threadCanStartHandoff(shell.handoff) &&
    !threadAwaitsAdoption(shell)
  );
}

/** Whose models a chat goes on with in Cloud: the company gateway's, or the person's own account. */
export type CloudModels = "company" | "own";

/** The agents with a sign-in of the person's own that a workspace can have too. */
const OWN_ACCOUNT_DRIVERS = new Set<string>(["claudeAgent", "codex"]);

type Auth = ServerProvider["auth"];

/** Requests go to an endpoint or a cloud set up for the agent, so it is nobody's Claude account. */
const atEndpoint = ({ endpoint, type }: Auth) =>
  endpoint !== undefined || type === "customEndpoint" || type === "bedrock" || type === "vertex";

/** The chat runs on the person's own Claude or ChatGPT account, not on a gateway or an endpoint. */
export const usesOwnAccount = (
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
): boolean => {
  const provider = providers.find((each) => each.instanceId === selection.instanceId);
  return (
    provider !== undefined &&
    OWN_ACCOUNT_DRIVERS.has(provider.driver) &&
    !isGatewayInstanceId(selection.instanceId) &&
    !atEndpoint(provider.auth)
  );
};

/** The vendor's name for the person's own account, by the agent that uses it. */
export const ownAccountName = (driver: string | undefined) =>
  driver === "codex" ? ("ChatGPT" as const) : ("Claude" as const);

const PI_DRIVER = ProviderDriverKind.make("pi");

const agentOf = (driver: string): CustomGatewayAgent | undefined =>
  (Object.keys(LIBRAOS_GATEWAY_DRIVERS) as Array<CustomGatewayAgent>).find(
    (agent) => LIBRAOS_GATEWAY_DRIVERS[agent] === driver,
  );

/** The model's id without the provider an agent puts before it: its maker, if named, and the rest. */
const modelId = (provider: Pick<ServerProvider, "instanceId" | "driver">, slug: string) => {
  const id = gatewayModelName(
    { instanceId: provider.instanceId, driverKind: provider.driver, slug },
    null,
    new Set(),
  ).id.toLowerCase();
  const slash = id.lastIndexOf("/");
  return { id, maker: id.slice(0, Math.max(0, slash)), bare: id.slice(slash + 1) };
};

/** A model's name to read: never the id an agent or a gateway lists it by, if that can be helped. */
export function cloudModelName(name: string): string {
  const read = readableModelName(name);
  return /\s/.test(read) ? read : read.slice(read.lastIndexOf("/") + 1);
}

/** A Claude, GPT or Gemini model: the ones whose use in Cloud draws less of the plan. */
export const drawsLessInCloud = (selection: ModelSelection): boolean =>
  /(?:^|\/)(?:claude-|gpt-|o\d|codex|gemini-)[^/]*$/i.test(selection.model);

export interface CloudModelChoice {
  readonly selection: ModelSelection;
  readonly name: string;
  readonly agent: string;
}

/** What the chat goes on with in Cloud. */
export type CloudModelPlan =
  /** The same model; `agent` names its own agent when the chat's can't use it there. */
  | { readonly kind: "same"; readonly choice: CloudModelChoice; readonly agent: string | null }
  /** Not offered there: the person picks one of these. */
  | { readonly kind: "missing"; readonly choices: ReadonlyArray<CloudModelChoice> };

export const agentName = (provider: ServerProvider) =>
  // A gateway's agents are named "Claude Code · Gateway"; the agent is what comes first.
  (provider.displayName ?? provider.driver).split(" · ")[0]!;

/** The effort a model runs at, by its agent's first choice list: chosen, else what it starts with. */
const effortOf = (
  capabilities: ModelCapabilities | null | undefined,
  selections: ModelSelection["options"],
) => {
  const effort = getProviderOptionDescriptors({ caps: capabilities ?? {}, selections }).find(
    (option) => option.type === "select",
  );
  const value = getProviderOptionCurrentValue(effort);
  return effort === undefined || typeof value !== "string" ? null : { effort, value };
};

/**
 * Options are an agent's own, so another agent gets only the effort, by its name. It is set where
 * the model would start at another one than the chat showed: a gateway's list can have its own.
 */
function optionsThere(
  { model, options }: ModelSelection,
  here: ServerProvider | undefined,
  there: ServerProvider,
  capabilities: ModelCapabilities | null,
): ModelSelection["options"] {
  const kept = here?.driver === there.driver ? options : undefined;
  const shown = effortOf(here?.models.find(({ slug }) => slug === model)?.capabilities, options);
  const starts = effortOf(capabilities, kept);
  if (
    shown === null ||
    starts === null ||
    shown.value === starts.value ||
    !starts.effort.options.some(({ id }) => id === shown.value)
  )
    return kept;
  const { id } = starts.effort;
  return [...(kept ?? []).filter((option) => option.id !== id), { id, value: shown.value }];
}

/**
 * The chat's model among those of `models` in the workspace. On the company gateway it stays in
 * its agent where the gateway serves it there (`modelAgents`), else goes on in the agent that does.
 * The same id goes first, in any agent; the same short name counts only while it is one model's
 * and no other maker's. A new chat goes by it too, also back to a LibraOS model (`libraos`).
 */
export function cloudModelPlan(input: {
  readonly selection: ModelSelection;
  readonly here: ServerProvider | undefined;
  readonly there: ReadonlyArray<ServerProvider>;
  readonly models: CloudModels | "libraos";
  readonly modelAgents: CustomGatewaySetting["modelAgents"];
}): CloudModelPlan {
  const { selection, here, there, models, modelAgents } = input;
  const driver = here?.driver;
  // An agent that isn't listed any more: Pi's rule takes off the provider before an id, if any.
  const wanted = modelId(
    here ?? { instanceId: selection.instanceId, driver: PI_DRIVER },
    selection.model,
  );
  const own = models === "own" ? ownAccountProvider(driver, there, here?.auth) : undefined;
  const offers = (provider: ServerProvider) =>
    models === "company"
      ? isWorkspaceGatewayInstanceId(provider.instanceId)
      : models === "libraos"
        ? isLibraosGatewayInstanceId(provider.instanceId)
        : provider === own;
  const listed = there.flatMap((provider) => {
    if (!offers(provider)) return [];
    if (!provider.enabled || provider.availability === "unavailable") return [];
    return provider.models.flatMap((model) => {
      const { id, maker, bare } = modelId(provider, model.slug);
      if (models === "company" && !gatewayServes(provider, model.slug, modelAgents)) return [];
      const same =
        id === wanted.id
          ? 2
          : bare === wanted.bare && (maker === "" || wanted.maker === "")
            ? 1
            : 0;
      return [{ provider, model, id, bare, same }];
    });
  });
  const exact = listed.some((each) => each.same === 2);
  const short = new Set(listed.filter((each) => each.same === 1).map((each) => each.id));
  const offered = listed.map((each) =>
    each.same === 1 && (exact || short.size > 1) ? { ...each, same: 0 } : each,
  );
  const choiceOf = ({ provider, model, same }: (typeof offered)[number]): CloudModelChoice => {
    const options =
      same > 0 ? optionsThere(selection, here, provider, model.capabilities) : undefined;
    return {
      selection: normalizeSelectionOptions(
        { instanceId: provider.instanceId, model: model.slug, ...(options ? { options } : {}) },
        provider.driver,
        model.capabilities,
      ),
      name: cloudModelName(model.name),
      agent: agentName(provider),
    };
  };
  const rank = (each: (typeof offered)[number]) =>
    gatewayAgentRank(null, each.provider.driver, each.bare);
  const found = offered
    .filter((each) => each.same > 0)
    .toSorted(
      (a, b) =>
        Number(b.provider.driver === driver) - Number(a.provider.driver === driver) ||
        rank(a) - rank(b),
    )[0];
  if (found !== undefined) {
    const choice = choiceOf(found);
    return { kind: "same", choice, agent: found.provider.driver === driver ? null : choice.agent };
  }
  // The chat's own agent first; each model once, in the agent that suits it.
  const seen = new Set<string>();
  const once = offered
    .toSorted(
      (a, b) =>
        Number(b.provider.driver === driver) - Number(a.provider.driver === driver) ||
        rank(a) - rank(b),
    )
    .filter(({ id }) => !seen.has(id) && seen.add(id));
  const choices = once.map(choiceOf);
  const named = (name: string) => choices.filter((choice) => choice.name === name).length;
  return {
    kind: "missing",
    // Two makers' models of one name are told apart by their ids.
    choices: choices.map((choice, index) =>
      named(choice.name) > 1 ? { ...choice, name: once[index]!.id } : choice,
    ),
  };
}

/**
 * The model the chat goes on with, of what the workspace has now: its own where the person knows
 * its agent, else the one they picked while that is still offered. Null asks them.
 */
export function agreedModel(
  plan: CloudModelPlan,
  known: { readonly agent: string | null; readonly picked: ModelSelection | null },
): ModelSelection | null {
  const picked = ({ selection }: CloudModelChoice) =>
    selection.instanceId === known.picked?.instanceId && selection.model === known.picked.model;
  if (plan.kind === "missing") return plan.choices.find(picked)?.selection ?? null;
  return plan.agent === null || plan.agent === known.agent || picked(plan.choice)
    ? plan.choice.selection
    : null;
}

/** The model's id as the gateway lists it, which `modelAgents` goes by. */
function gatewayId(provider: ServerProvider, slug: string) {
  return gatewayModelName(
    { instanceId: provider.instanceId, driverKind: provider.driver, slug },
    null,
    new Set(),
  ).id;
}

/** The gateway serves the model to this agent, which can still list it from before that changed. */
export function gatewayServes(
  provider: ServerProvider,
  slug: string,
  modelAgents: CustomGatewaySetting["modelAgents"],
): boolean {
  const agent = agentOf(provider.driver);
  return agent === undefined || customGatewayOffers(modelAgents, gatewayId(provider, slug), agent);
}

/** Whether two sign-ins are one account's; null while either doesn't say whose it is. */
const sameAccount = (a: Auth, b: Auth): boolean | null =>
  a.email === undefined || b.email === undefined
    ? null
    : a.email.toLowerCase() === b.email.toLowerCase() &&
      // One email can have a ChatGPT plan of its own and a team's.
      (a.workspaceId === undefined ||
        b.workspaceId === undefined ||
        a.workspaceId === b.workspaceId);

/** What the workspace's agent for the person's own account is signed in to, next to `here`. */
export function ownAccountThere(
  here: Auth | undefined,
  there: Auth,
): "signedOut" | "same" | "other" | "unclear" {
  if (there.status !== "authenticated") return "signedOut";
  // Neither names its account: only another kind of sign-in is something to tell the person.
  if (here !== undefined && here.email === undefined && there.email === undefined)
    return here.type === there.type && here.label === there.label ? "same" : "unclear";
  const same = here === undefined ? null : sameAccount(here, there);
  return same === null ? "unclear" : same ? "same" : "other";
}

/** An account as the person knows it; null when the sign-in doesn't say. */
export const accountLabel = (auth: Auth | undefined): string | null =>
  [auth?.email, auth?.label].filter(Boolean).join(" · ") || null;

/**
 * The workspace's agent for the person's own account, whether it is signed in there or not: the
 * one signed in to the account of `here` first.
 */
export const ownAccountProvider = (
  driver: string | undefined,
  there: ReadonlyArray<ServerProvider>,
  here?: Auth,
): ServerProvider | undefined => {
  const mine = ({ auth }: ServerProvider) =>
    here !== undefined && auth.status === "authenticated" && sameAccount(here, auth) === true;
  return there
    .filter(
      (provider) =>
        provider.driver === driver &&
        !isGatewayInstanceId(provider.instanceId) &&
        !atEndpoint(provider.auth),
    )
    .toSorted(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) ||
        Number(mine(b)) - Number(mine(a)) ||
        Number(b.instanceId === driver) - Number(a.instanceId === driver),
    )[0];
};

/** The gateway's agents there have their models: until then a missing one may still come. */
export const companyModelsRead = (there: ReadonlyArray<ServerProvider>): boolean => {
  const agents = there.filter(
    (provider) => provider.enabled && isWorkspaceGatewayInstanceId(provider.instanceId),
  );
  return agents.length > 0 && agents.every((provider) => provider.models.length > 0);
};
