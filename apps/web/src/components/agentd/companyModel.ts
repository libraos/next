import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isWorkspaceGatewayInstanceId } from "@t3tools/contracts/customGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { readEnvironment, readEnvironmentProviders } from "../../state/environments";
import { environmentPresentations } from "../../state/presentation";
import { cloudAccountsAtom } from "./cloudMachines";
import { readCompanyCloud } from "./companyCloud";
import type { CompanyCloud } from "./companyCloud.logic";
import {
  agentLoads,
  agentOfSelection,
  companyDefaultModel,
  gatewayWorkspaceOf,
  type ModelsThere,
  modelsThere,
  saysWhatItHas,
} from "./companyModel.logic";

/** The company gateway's address; null while there is none, or LibraOS hasn't said. */
export const companyOriginOf = (company: CompanyCloud) =>
  company.state === "here" || company.state === "pending" ? company.origin : null;

/** The model a chat last went out with on the company gateway, for this account. */
export const lastUsedIn = (
  accounts: Atom.Type<typeof cloudAccountsAtom>,
  company: CompanyCloud,
): ModelSelection | null =>
  company.account === null ? null : (accounts[company.account]?.model ?? null);

const readWorkspace = (environmentId: EnvironmentId, company = readCompanyCloud()) =>
  gatewayWorkspaceOf(
    readEnvironmentProviders(environmentId) ?? [],
    readEnvironment(environmentId)?.serverConfig?.settings,
    companyOriginOf(company),
  );

/** The machine is the workspace on the account's company gateway. */
export const isCompanyWorkspace = (environmentId: EnvironmentId) =>
  readWorkspace(environmentId)?.company === true;

/**
 * What a Send's models go out as on the workspace: the same ones, as its gateway has them. A Send
 * that showed no model, from a computer without agents, gets the company gateway's default. Null leaves it to the
 * workspace: it is on no gateway, or on the person's own, where only a picked model follows and one
 * that isn't there is told apart later.
 */
export function readModelsThere(
  environmentId: EnvironmentId,
  sent: {
    readonly models: ReadonlyArray<ModelSelection> | null;
    readonly picked: boolean;
    /** The machine it was sent from. */
    readonly from: EnvironmentId | null;
    /** Its steps made sure that the workspace is on the company gateway. */
    readonly company?: boolean;
  },
): ModelsThere | null {
  const company = readCompanyCloud();
  const read = readWorkspace(environmentId, company);
  const workspace = read && { ...read, company: read.company || sent.company === true };
  if (workspace === null || !(workspace.company || sent.picked)) return null;
  const machines = appAtomRegistry.get(environmentPresentations.providersByEnvironmentAtom);
  const from = (selection: ModelSelection) => agentOfSelection(machines, sent.from, selection);
  // A gateway's model was shown, though its agent may be gone there: it isn't replaced (core#2182).
  const showed = (selection: ModelSelection) =>
    isWorkspaceGatewayInstanceId(selection.instanceId) || from(selection) !== undefined;
  if (sent.models === null || (!sent.picked && !sent.models.some(showed))) {
    const lastUsed = lastUsedIn(appAtomRegistry.get(cloudAccountsAtom), company);
    const model = workspace.company
      ? companyDefaultModel(workspace, { project: null, lastUsed }, from)
      : null;
    return model === null ? null : { models: [model] };
  }
  const found = modelsThere(sent.models, from, workspace);
  return "missing" in found && !workspace.company ? null : found;
}

/** One of these models' agents still loads on the machine, so a Send with it can't go out yet. */
export const modelsLoad = (environmentId: EnvironmentId, models: ReadonlyArray<ModelSelection>) =>
  agentLoads(
    readEnvironmentProviders(environmentId) ?? [],
    models.map(({ instanceId }) => instanceId),
  );

const MODELS_WAIT_MS = 30_000;

/** Resolves once the workspace's gateway has said whether it has the Send's models, or not in time. */
export function waitForModelsThere(
  environmentId: EnvironmentId,
  sent: Parameters<typeof readModelsThere>[1],
): Promise<void> {
  // On the person's own gateway a Send with no model picked takes its default, waited for apart.
  const waits = () => sent.picked || sent.company || isCompanyWorkspace(environmentId);
  const known = () => {
    if (!waits()) return true;
    const there = readModelsThere(environmentId, sent);
    return saysWhatItHas(
      readEnvironmentProviders(environmentId) ?? [],
      there !== null && "models" in there ? there.models : [],
    );
  };
  if (known()) return Promise.resolve();
  return new Promise((resolve) => {
    const settle = () => {
      stop();
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(settle, MODELS_WAIT_MS);
    const stop = appAtomRegistry.subscribe(
      environmentPresentations.providersByEnvironmentAtom,
      () => {
        if (known()) settle();
      },
    );
  });
}
