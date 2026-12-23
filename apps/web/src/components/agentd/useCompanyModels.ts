import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentId,
  isWorkspaceGatewayInstanceId,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import type { UnifiedSettings } from "@t3tools/contracts/settings";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentConnection } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { cloudAccountsAtom, cloudMachinesAtom } from "./cloudMachines";
import { useRunOnTarget, writeCloudAccount } from "./cloudRun";
import { readCompanyCloud } from "./companyCloud";
import { companyOriginOf, isCompanyWorkspace, lastUsedIn } from "./companyModel";
import {
  agentOfSelection,
  companyDefaultHere,
  companyDefaultModel,
  eachOnce,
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
 * The models a new chat's composer offers and shows (core#2179), so that what it shows is what
 * runs. A chat for the company gateway takes the workspace's list as soon as that is known, and
 * starts with that gateway's default. A model picked before that, or on the other side of a change
 * in Run on, becomes the same model where the chat runs now.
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
  /** The workspace whose models the composer lists in place of the draft's machine's. */
  readonly lists: EnvironmentId | null;
  /** Shown in place of the draft's own model; null leaves that. */
  readonly shown: ModelSelection | null;
  readonly choice: ReadonlyArray<ModelSelection> | null;
  /** The names of picked models that the company gateway doesn't have. */
  readonly missing: string | null;
} {
  const { draftId, environmentId, providersByEnvironment, active, picked, choice } = input;
  const { target, sendsTo, company } = useRunOnTarget(draftId);
  const machines = useAtomValue(cloudMachinesAtom);
  const accounts = useAtomValue(cloudAccountsAtom);
  // While nobody knows whether Cloud can open the folder's files, this computer's model shows, and a
  // Send goes out with that on either side (core#2183).
  const goesTo = company.state === "unread" ? sendsTo : target;
  const toCompany = goesTo?.kind === "cloud" && goesTo.company === true;
  const cloud = toCompany
    ? ([...machines].find(([, machine]) => machine.cloud)?.[0] ?? null)
    : environmentId;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(cloud ?? environmentId));
  const { connection } = useEnvironmentConnection(cloud);
  if (draftId === null) return { lists: null, shown: null, choice, missing: null };

  const here = providersByEnvironment.get(environmentId) ?? NO_PROVIDERS;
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
  const shown = picked
    ? followed
    : there?.company === true
      ? companyDefaultModel(there, { project: input.projectDefault, lastUsed }, from)
      : toCompany && company.state !== "unread"
        ? (input.projectDefault ?? companyDefaultHere(here, lastUsed, from) ?? followed)
        : there === null
          ? followed
          : null;
  const picks = choice ?? (picked && active !== null ? [active] : []);
  // A list read before the workspace went to sleep refuses nothing: the Send wakes it and asks.
  const refuses = there?.company === true && (!toCompany || connection?.phase === "connected");
  const picksThere = refuses ? modelsThere(picks, from, there) : null;
  return {
    lists: toCompany && there !== null ? cloud : null,
    shown,
    choice: choice && followAll(choice, follow),
    missing: picksThere !== null && "missing" in picksThere ? picksThere.missing : null,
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
