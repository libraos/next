import {
  threadAwaitsAdoption,
  threadCanStartHandoff,
} from "@t3tools/client-runtime/state/peerLinks";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  type CustomGatewaySetting,
  customGatewayOffers,
  type CustomGatewayAgent,
  type EnvironmentId,
  isGatewayInstanceId,
  isWorkspaceGatewayInstanceId,
  LIBRAOS_GATEWAY_DRIVERS,
  type ModelSelection,
  type ScopedThreadRef,
  type ServerProvider,
} from "@t3tools/contracts";
import { normalizeSelectionOptions } from "@t3tools/shared/model";

import type { CompanyCloud } from "./companyCloud.logic";
import { gatewayAgentRank, gatewayModelName } from "./modelPickerGateway";

/** The thread can go on in Cloud: one of this computer's, for an account on its company gateway. */
export function canContinueInCloud(input: {
  readonly engine: EnvironmentId | null;
  readonly threadRef: ScopedThreadRef | null;
  readonly company: CompanyCloud;
  readonly canMove: boolean;
  readonly shell: Pick<
    EnvironmentThreadShell,
    "id" | "archivedAt" | "lineage" | "handoff" | "linkOrigin"
  > | null;
}): boolean {
  const { engine, threadRef, company, canMove, shell } = input;
  return (
    engine !== null &&
    threadRef?.environmentId === engine &&
    company.state !== "none" &&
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

/** The chat runs on the person's own Claude or ChatGPT account, not on a gateway's key. */
export const usesOwnAccount = (
  selection: ModelSelection,
  providers: ReadonlyArray<ServerProvider>,
): boolean => {
  const provider = providers.find((each) => each.instanceId === selection.instanceId);
  return (
    provider !== undefined &&
    OWN_ACCOUNT_DRIVERS.has(provider.driver) &&
    !isGatewayInstanceId(selection.instanceId)
  );
};

/** The vendor's name for the person's own account, by the agent that uses it. */
export const ownAccountName = (driver: string | undefined) =>
  driver === "codex" ? ("ChatGPT" as const) : ("Claude" as const);

const agentOf = (driver: string): CustomGatewayAgent | undefined =>
  (Object.keys(LIBRAOS_GATEWAY_DRIVERS) as Array<CustomGatewayAgent>).find(
    (agent) => LIBRAOS_GATEWAY_DRIVERS[agent] === driver,
  );

/** The model's own id: without the provider an agent puts before it, or its maker. */
const bareId = (provider: Pick<ServerProvider, "instanceId" | "driver">, slug: string) => {
  const { id } = gatewayModelName(
    { instanceId: provider.instanceId, driverKind: provider.driver, slug },
    null,
    new Set(),
  );
  return { id: id.toLowerCase(), bare: id.slice(id.lastIndexOf("/") + 1).toLowerCase() };
};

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

const agentName = (provider: ServerProvider) =>
  // A gateway's agents are named "Claude Code · Gateway"; the agent is what comes first.
  (provider.displayName ?? provider.driver).split(" · ")[0]!;

/**
 * The chat's model among those of `models` in the workspace. On the company gateway it stays in
 * its agent where the gateway serves it there (`modelAgents`), else goes on in the agent that does.
 */
export function cloudModelPlan(input: {
  readonly selection: ModelSelection;
  readonly here: ServerProvider | undefined;
  readonly there: ReadonlyArray<ServerProvider>;
  readonly models: CloudModels;
  readonly modelAgents: CustomGatewaySetting["modelAgents"];
}): CloudModelPlan {
  const { selection, here, there, models, modelAgents } = input;
  const driver = here?.driver;
  const wanted =
    here === undefined
      ? { id: selection.model.toLowerCase(), bare: selection.model.toLowerCase() }
      : bareId(here, selection.model);
  const offered = there.flatMap((provider) => {
    const company = isWorkspaceGatewayInstanceId(provider.instanceId);
    if (models === "company" ? !company : company || provider.driver !== driver) return [];
    if (models === "own" && isGatewayInstanceId(provider.instanceId)) return [];
    if (!provider.enabled || provider.availability === "unavailable") return [];
    const agent = agentOf(provider.driver);
    return provider.models.flatMap((model) => {
      const { id, bare } = bareId(provider, model.slug);
      if (
        company &&
        agent !== undefined &&
        !customGatewayOffers(modelAgents, gatewayId(provider, model.slug), agent)
      )
        return [];
      const same = id === wanted.id ? 2 : bare === wanted.bare ? 1 : 0;
      return [{ provider, model, bare, same }];
    });
  });
  const choiceOf = ({ provider, model, same }: (typeof offered)[number]): CloudModelChoice => ({
    selection: normalizeSelectionOptions(
      {
        instanceId: provider.instanceId,
        model: model.slug,
        // Options such as effort are an agent's own.
        ...(same > 0 && provider.driver === driver && selection.options
          ? { options: selection.options }
          : {}),
      },
      provider.driver,
      model.capabilities,
    ),
    name: model.name,
    agent: agentName(provider),
  });
  const rank = (each: (typeof offered)[number]) =>
    gatewayAgentRank(null, each.provider.driver, each.bare);
  const found = offered
    .filter((each) => each.same > 0)
    .toSorted(
      (a, b) =>
        Number(b.provider.driver === driver) - Number(a.provider.driver === driver) ||
        b.same - a.same ||
        rank(a) - rank(b),
    )[0];
  if (found !== undefined) {
    const choice = choiceOf(found);
    return { kind: "same", choice, agent: found.provider.driver === driver ? null : choice.agent };
  }
  // The chat's own agent first; each model once, in the agent that suits it.
  const listed = new Set<string>();
  const choices = offered
    .toSorted(
      (a, b) =>
        Number(b.provider.driver === driver) - Number(a.provider.driver === driver) ||
        rank(a) - rank(b),
    )
    .filter(({ bare }) => !listed.has(bare) && listed.add(bare))
    .map(choiceOf);
  return { kind: "missing", choices };
}

/** The model's id as the gateway lists it, which `modelAgents` goes by. */
function gatewayId(provider: ServerProvider, slug: string) {
  return gatewayModelName(
    { instanceId: provider.instanceId, driverKind: provider.driver, slug },
    null,
    new Set(),
  ).id;
}

/** The workspace's agent for the person's own account, whether it is signed in there or not. */
export const ownAccountProvider = (
  driver: string | undefined,
  there: ReadonlyArray<ServerProvider>,
): ServerProvider | undefined =>
  there
    .filter((provider) => provider.driver === driver && !isGatewayInstanceId(provider.instanceId))
    .toSorted((a, b) => Number(b.instanceId === driver) - Number(a.instanceId === driver))[0];

/** The gateway's agents there have their models: until then a missing one may still come. */
export const companyModelsRead = (there: ReadonlyArray<ServerProvider>): boolean => {
  const agents = there.filter(
    (provider) => provider.enabled && isWorkspaceGatewayInstanceId(provider.instanceId),
  );
  return agents.length > 0 && agents.every((provider) => provider.models.length > 0);
};
