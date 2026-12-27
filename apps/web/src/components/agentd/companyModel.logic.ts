import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  type CustomGatewaySetting,
  isWorkspaceGatewayInstanceId,
} from "@t3tools/contracts/customGateway";
import {
  isLibraosGatewayInstanceId,
  LIBRAOS_GATEWAY_DRIVERS,
  LIBRAOS_GATEWAY_INSTANCE_IDS,
} from "@t3tools/contracts/libraosGateway";
import { DEFAULT_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { ServerSettings } from "@t3tools/contracts/settings";

import { originOf } from "./cloudRun.logic";
import {
  cloudModelName,
  cloudModelPlan,
  companyModelsRead,
  gatewayServes,
} from "./cloudSwitch.logic";

// Which model a new chat runs on in a workspace on a gateway (core#2179). Whether two agents' models
// are one is Continue in Cloud's rule (`cloudModelPlan`), for both.

/** LibraOS's own default, whichever agent has it. */
const LIBRAOS_DEFAULT: ModelSelection = {
  instanceId: ProviderInstanceId.make(LIBRAOS_GATEWAY_INSTANCE_IDS.claude),
  model: DEFAULT_MODEL_BY_PROVIDER[ProviderDriverKind.make(LIBRAOS_GATEWAY_DRIVERS.claude)] ?? "",
};

/** A workspace on a gateway, whose models its server lists by now. */
export interface GatewayWorkspace {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly modelAgents: CustomGatewaySetting["modelAgents"];
  /** The gateway is the account's company's, not one the person set up. */
  readonly company: boolean;
}

/** Null for any other machine, and while the gateway's models aren't there yet. */
export function gatewayWorkspaceOf(
  providers: ReadonlyArray<ServerProvider>,
  settings: Pick<ServerSettings, "customGateways"> | null | undefined,
  companyOrigin: string | null,
): GatewayWorkspace | null {
  const listed = providers.some(
    ({ instanceId, models }) => isWorkspaceGatewayInstanceId(instanceId) && models.length > 0,
  );
  if (!listed) return null;
  const gateway = settings?.customGateways.find(({ id }) => id === "workspace");
  return {
    providers,
    modelAgents: gateway?.modelAgents,
    company: gateway !== undefined && originOf(gateway.url) === companyOrigin,
  };
}

const samePlan = (
  selection: ModelSelection,
  from: ServerProvider | undefined,
  { providers, modelAgents }: GatewayWorkspace,
) => cloudModelPlan({ selection, here: from, there: providers, models: "company", modelAgents });

/** The same model among a machine's LibraOS models; null when it has none. */
export function libraosModel(
  selection: ModelSelection,
  from: ServerProvider | undefined,
  there: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  const plan = cloudModelPlan({
    selection,
    here: from,
    there,
    models: "libraos",
    modelAgents: undefined,
  });
  return plan.kind === "same" ? plan.choice.selection : null;
}

/** The model runs on the workspace as it was picked. */
function runsThere(
  { instanceId, model }: ModelSelection,
  { providers, company, modelAgents }: GatewayWorkspace,
): boolean {
  const provider = providers.find((each) => each.instanceId === instanceId);
  const libraos = isLibraosGatewayInstanceId(instanceId);
  // On a person's own gateway only a LibraOS model follows; any other says what is missing.
  if (!company) return !libraos || provider !== undefined;
  if (libraos || provider === undefined) return false;
  return isWorkspaceGatewayInstanceId(instanceId)
    ? (provider.models.length === 0 || provider.models.some(({ slug }) => slug === model)) &&
        gatewayServes(provider, model, modelAgents)
    : // The person's own account, once the workspace is signed in to it too.
      provider.auth.status === "authenticated";
}

/** Where a picked or shown model goes on the workspace; `missing` names one its gateway lacks. */
export type ModelThere = { readonly to: ModelSelection } | { readonly missing: string };

export function modelThere(
  selection: ModelSelection,
  /** The agent it was picked in. */
  from: ServerProvider | undefined,
  workspace: GatewayWorkspace,
): ModelThere {
  if (runsThere(selection, workspace)) return { to: selection };
  const plan = samePlan(selection, from, workspace);
  if (plan.kind === "same") return { to: plan.choice.selection };
  const listed = from?.models.find(({ slug }) => slug === selection.model);
  return { missing: cloudModelName(listed?.name ?? selection.model) };
}

/**
 * What a new chat starts with on the company gateway when nobody picked a model: the default set
 * for its project, what the person last used there, LibraOS's own default, or the first model it
 * has. Null while it lists none. The default its server set isn't used: that is the first Claude
 * model the gateway lists, often the dearest.
 */
export function companyDefaultModel(
  workspace: GatewayWorkspace,
  { project, lastUsed }: { project: ModelSelection | null; lastUsed: ModelSelection | null },
  from: (selection: ModelSelection) => ServerProvider | undefined,
): ModelSelection | null {
  for (const selection of [project, lastUsed]) {
    if (selection === null) continue;
    const there = modelThere(selection, from(selection), workspace);
    if ("to" in there) return there.to;
    // Its agent there still loads: the choice stays until the gateway can confirm it (core#2182).
    if (
      isWorkspaceGatewayInstanceId(selection.instanceId) &&
      agentLoads(workspace.providers, [selection.instanceId])
    )
      return selection;
  }
  const plan = samePlan(LIBRAOS_DEFAULT, undefined, workspace);
  return (plan.kind === "same" ? plan.choice : plan.choices[0])?.selection ?? null;
}

/**
 * The same before the workspace's models are known: what was last used, as this computer's LibraOS
 * model where it has the same one, else as it was, for the gateway to confirm (core#2182).
 */
export function companyDefaultHere(
  here: ReadonlyArray<ServerProvider>,
  lastUsed: ModelSelection | null,
  from: (selection: ModelSelection) => ServerProvider | undefined,
): ModelSelection | null {
  return (
    (lastUsed && (libraosModel(lastUsed, from(lastUsed), here) ?? lastUsed)) ??
    libraosModel(LIBRAOS_DEFAULT, undefined, here)
  );
}

/** The agent a selection was picked in: the machine's own, else any other machine's that has it. */
export function agentOfSelection(
  machines: ReadonlyMap<string, ReadonlyArray<ServerProvider>>,
  machine: EnvironmentId | null,
  selection: ModelSelection,
): ServerProvider | undefined {
  for (const providers of [(machine && machines.get(machine)) || [], ...machines.values()]) {
    const found = providers.find(({ instanceId }) => instanceId === selection.instanceId);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Two picks can be one model on the gateway: it runs once. */
export const eachOnce = (models: ReadonlyArray<ModelSelection>): ReadonlyArray<ModelSelection> =>
  models.filter(
    ({ instanceId, model }, index) =>
      models.findIndex((each) => each.instanceId === instanceId && each.model === model) === index,
  );

/** What a Send's models go out as on the workspace, or the names of those its gateway lacks. */
export type ModelsThere =
  | { readonly models: ReadonlyArray<ModelSelection> }
  | { readonly missing: string };

export function modelsThere(
  models: ReadonlyArray<ModelSelection>,
  from: (selection: ModelSelection) => ServerProvider | undefined,
  workspace: GatewayWorkspace,
): ModelsThere {
  const there = models.map((selection) => modelThere(selection, from(selection), workspace));
  const missing = there.flatMap((each) => ("missing" in each ? [each.missing] : []));
  return missing.length > 0
    ? { missing: [...new Set(missing)].join(", ") }
    : { models: eachOnce(there.flatMap((each) => ("to" in each ? [each.to] : []))) };
}

const loaded = (provider: ServerProvider) => provider.availability !== "unavailable";

/** An agent of the gateway still loads, as after a reconnect: a missing model may be its. */
export const gatewayLoads = (providers: ReadonlyArray<ServerProvider>): boolean =>
  providers.some((each) => isWorkspaceGatewayInstanceId(each.instanceId) && !loaded(each));

/** The machine lists one of these models' agents, but hasn't loaded it. */
export const agentLoads = (
  providers: ReadonlyArray<ServerProvider>,
  instanceIds: ReadonlyArray<string>,
): boolean => providers.some((each) => instanceIds.includes(each.instanceId) && !loaded(each));

/** The workspace has said whether it has these: each is ready, or every agent has its models. */
export const saysWhatItHas = (
  providers: ReadonlyArray<ServerProvider>,
  models: ReadonlyArray<ModelSelection>,
): boolean => {
  return (
    (models.length > 0 &&
      models.every((selection) => {
        const provider = providers.find(({ instanceId }) => instanceId === selection.instanceId);
        return (
          provider !== undefined &&
          loaded(provider) &&
          provider.models.some(({ slug }) => slug === selection.model)
        );
      })) ||
    (companyModelsRead(providers) && !gatewayLoads(providers))
  );
};
