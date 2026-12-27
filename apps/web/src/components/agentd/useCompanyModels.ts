import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isWorkspaceGatewayInstanceId } from "@t3tools/contracts/customGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { UnifiedSettings } from "@t3tools/contracts/settings";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentConnection } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { cloudEnvironmentAtom, machinesInDoubtAtom } from "./cloudAccounts";
import { cloudAccountsAtom } from "./cloudMachines";
import { useRunOnTarget, writeCloudAccount } from "./cloudRun";
import { useHeldModel } from "./cloudWake";
import { readCompanyCloud } from "./companyCloud";
import { companyOriginOf, isCompanyWorkspace, lastUsedIn } from "./companyModel";
import {
  agentOfSelection,
  companyDefaultHere,
  companyDefaultModel,
  eachOnce,
  gatewayLoads,
  gatewayWorkspaceOf,
  libraosModel,
  modelThere,
  type ModelThere,
  modelsThere,
} from "./companyModel.logic";

const NO_PROVIDERS: ReadonlyArray<ServerProvider> = [];

/** Several models at once, each as `follow` says; the same list when none changes. */
function followAll(
  models: ReadonlyArray<ModelSelection>,
  follow: (selection: ModelSelection) => ModelThere,
): ReadonlyArray<ModelSelection> {
  const next = models.map((selection) => {
    const there = follow(selection);
    return "to" in there ? there.to : selection;
  });
  return next.every((selection, index) => selection === models[index]) ? models : eachOnce(next);
}

/**
 * The models a new chat's composer offers and shows (core#2179), so that what it shows is what runs:
 * the company workspace's once known. A model picked on the other side of a change in Run on becomes
 * the same model there. A chat that leaves another account's workspace shows none of it (core#2181).
 */
export function useCompanyModels(input: {
  /** Null once the chat started: it keeps its model. */
  readonly draftId: DraftId | null;
  /** The machine the draft is on. */
  readonly environmentId: EnvironmentId;
  readonly providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>;
  /** The draft's own model, and whether the person picked it. */
  readonly active: ModelSelection | null;
  readonly picked: boolean;
  /** Several models at once. */
  readonly choice: ReadonlyArray<ModelSelection> | null;
  /** The model the person set for the draft's project. */
  readonly projectDefault: ModelSelection | null;
}): {
  /** The machine whose models the composer lists in place of the draft's own. */
  readonly lists: EnvironmentId | null;
  /** Shown in place of the draft's own model; null leaves that. */
  readonly shown: ModelSelection | null;
  readonly choice: ReadonlyArray<ModelSelection> | null;
  /** The names of picked models that the company gateway doesn't have. */
  readonly missing: string | null;
  /** The same of a chat on the workspace while an agent there still loads, which may have them. */
  readonly loading: string | null;
  /** The chat is on the company's workspace, whose list is old: its Send wakes that and asks. */
  readonly asks: boolean;
} {
  const { draftId, environmentId, providersByEnvironment, active, picked, choice } = input;
  const { target, sendsTo, company } = useRunOnTarget(draftId);
  const accountsCloud = useAtomValue(cloudEnvironmentAtom);
  const inDoubt = useAtomValue(machinesInDoubtAtom);
  const engine = usePrimaryEnvironmentId();
  const accounts = useAtomValue(cloudAccountsAtom);
  // While nobody knows whether Cloud can open the folder's files, this computer's model shows, and a
  // Send goes out with that on either side (core#2183).
  const goesTo = company.state === "unread" ? sendsTo : target;
  const toCompany = goesTo?.kind === "cloud" && goesTo.company === true;
  const leavesFor = sendsTo !== undefined && inDoubt.has(environmentId) ? engine : null;
  const held = useHeldModel(draftId);
  const cloud = toCompany ? accountsCloud : leavesFor === null ? environmentId : null;
  const defaultHere = useAtomValue(
    serverEnvironment.settingsValueAtom(leavesFor ?? environmentId),
    (read) => read?.defaultModelSelection ?? null,
  );
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(cloud ?? environmentId));
  const { connection } = useEnvironmentConnection(cloud);
  if (draftId === null)
    return { lists: null, shown: null, choice, missing: null, loading: null, asks: false };

  const here = providersByEnvironment.get(leavesFor ?? environmentId) ?? NO_PROVIDERS;
  const workspace =
    cloud === null
      ? null
      : gatewayWorkspaceOf(
          providersByEnvironment.get(cloud) ?? NO_PROVIDERS,
          settings,
          companyOriginOf(company),
        );
  // Another gateway's workspace isn't where the chat goes: its Send says so (core#2165).
  const there = toCompany && workspace?.company !== true ? null : workspace;
  const from = (selection: ModelSelection) =>
    agentOfSelection(providersByEnvironment, environmentId, selection);
  const follow = (selection: ModelSelection): ModelThere => {
    if (there !== null) return modelThere(selection, from(selection), there);
    const { instanceId } = selection;
    return isWorkspaceGatewayInstanceId(instanceId) &&
      !here.some((provider) => provider.instanceId === instanceId)
      ? { to: libraosModel(selection, from(selection), here) ?? selection }
      : { to: selection };
  };
  const lastUsed = lastUsedIn(accounts, company);
  const own = active === null ? null : follow(active);
  const followed = own !== null && "to" in own && own.to !== active ? own.to : null;
  // What is set on another account's workspace, for a project or for it all, isn't this one's.
  const project = leavesFor === null ? input.projectDefault : null;
  const fallback = leavesFor === null ? followed : (defaultHere ?? followed);
  const heldThere = held === undefined || there?.company !== true ? null : follow(held);
  const shown = picked
    ? followed
    : heldThere !== null && "to" in heldThere
      ? heldThere.to
      : there?.company === true
        ? companyDefaultModel(there, { project, lastUsed }, from)
        : toCompany && (company.state !== "unread" || leavesFor !== null)
          ? (project ?? companyDefaultHere(here, lastUsed, from) ?? fallback)
          : there === null
            ? fallback
            : null;
  const picks = choice ?? (picked && active !== null ? [active] : []);
  // A list read before the workspace went to sleep refuses nothing: the Send wakes it and asks.
  const connected = connection?.phase === "connected";
  const picksThere = there?.company === true && connected ? modelsThere(picks, from, there) : null;
  const lacks = picksThere !== null && "missing" in picksThere ? picksThere.missing : null;
  const loads = there !== null && gatewayLoads(there.providers);
  return {
    lists: toCompany && there !== null ? cloud : leavesFor,
    shown,
    choice: choice && followAll(choice, follow),
    missing: loads ? null : lacks,
    // A chat that only goes there waits for those agents as it is sent.
    loading: loads && !toCompany ? lacks : null,
    asks: there?.company === true && !toCompany && !connected,
  };
}

/** The composer's settings with those its model list goes by from the workspace that `lists`. */
export function useListedModelSettings(
  environmentId: EnvironmentId,
  settings: UnifiedSettings,
  lists: EnvironmentId | null,
): UnifiedSettings {
  const there = useAtomValue(serverEnvironment.settingsValueAtom(lists ?? environmentId));
  if (lists === null || there === null) return settings;
  const { providerInstances, customGateways } = there;
  return { ...settings, providerInstances, customGateways };
}

/**
 * Keeps what a chat goes out with to the company gateway's workspace: the next new chat there
 * starts with it. On any other machine nothing is kept, nor of a started chat whose model the
 * person never picked: an earlier version started those on the gateway's first model.
 */
export function noteCloudModel(input: {
  readonly environmentId: EnvironmentId;
  readonly started: boolean;
  readonly selection: ModelSelection | null;
}) {
  const { environmentId, started, selection } = input;
  const company = readCompanyCloud();
  if (company.state !== "here" || selection === null || !isCompanyWorkspace(environmentId)) return;
  const pick =
    useComposerDraftStore.getState().stickyModelSelectionByProvider[selection.instanceId];
  if (started && pick?.model !== selection.model) return;
  writeCloudAccount(company.account, { limits: company.limits, model: selection });
}
