import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  getAddProjectInitialQuery,
  getCloneDestinationPath,
  getCloneDirectoryPath,
} from "@t3tools/client-runtime/operations/projects";
import { useAtomValue } from "@effect/atom-react";
import {
  inferProjectTitleFromPath,
  isScratchProject,
} from "@t3tools/client-runtime/state/projects";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { AgentdWorkspaceActionInput, AgentdWorkspaceError } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { repositoryGroupingKeyOf, type ScopedProjectRef } from "@t3tools/contracts/environment";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Atom from "effect/reactivity/Atom";
import { msg } from "gt-react";
import { create } from "zustand";

import { m } from "~/i18n/messages";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { DraftId, type DraftSessionState, useComposerDraftStore } from "../../composerDraftStore";
import {
  getLocalStorageItem,
  readLocalStorageValue,
  writeLocalStorageValue,
} from "../../hooks/useLocalStorage";
import { addProjectToMachine } from "../../lib/addProjectToMachine";
import { agentdEnvironment } from "../../lib/agentdState";
import { seedDraftModelSelection } from "../../lib/seedDraftModelSelection";
import { newProjectId } from "../../lib/utils";
import { readProject, readProjects, waitForProject } from "../../state/entities";
import { readEnvironment, readEnvironmentProviders } from "../../state/environments";
import { filesystemEnvironment } from "../../state/filesystem";
import { environmentPresentations } from "../../state/presentation";
import { projectEnvironment } from "../../state/projects";
import { environmentShell } from "../../state/shell";
import { vcsEnvironment } from "../../state/vcs";
import { projectSubdirectory } from "@t3tools/client-runtime/operations/projects";
import { draftFanoutSelectionsAtom } from "../chat/chatViewSend";
import { carryFanoutSelections } from "../chat/useDraftEnvironmentRouting";
import { watchComposerSendEdits } from "../chat/preparingComposerImages";
import {
  ACCOUNT_CHANGING,
  AgreementNeededError,
  CLOUD_ACCOUNTS_KEY,
  CloudAccounts,
  type CloudCheckout,
  CloudCheckouts,
  type CloudFiles,
  type CloudLimits,
  type CloudRunDeps,
  type CloudRunStep,
  type CloudTerms,
  type CloudWorkspaces,
  DEFAULT_CLOUD_LIMITS,
  type PlacedProject,
  type RunOnChoice,
  RunOnChoices,
  type RunOnTarget,
  type UsedWorkspace,
  agreementNeeded,
  checkoutFolder,
  choiceFor,
  ensureRunOnTarget,
  GitHubSignInNeededError,
  githubRepositoryOf,
  isCompanyPlace,
  isProjectElsewhere,
  isUnsaid,
  lastUsedThere,
  placeProject,
  ProjectElsewhereError,
  remoteUrlOf,
  runOnTargetOf,
  sameTerms,
  withLastUsed,
  withRepository,
  workspacePlace,
} from "./cloudRun.logic";
import {
  checkFolderAgain,
  copyFolderTo,
  folderPlanAtom,
  folderProblem,
  folderStaysReason,
  readFolderOfCopy,
  settleFolderPlan,
  workspaceOfCopy,
} from "./folderSync";
import {
  machinesInDoubtAtom,
  maySendTo,
  readSignedInKey,
  signedInChanged,
  workspaceMachineAtom,
} from "./cloudAccounts";
import { hasLibraosGateway } from "./cloudGateway.logic";
import { cloudMachinesAtom, markCloudMachine } from "./cloudMachines";
import { updateCloudServer } from "./cloudServer";
import {
  companyCloudProblem,
  companySignedIn,
  ownChoiceLeft,
  readCompanyCloud,
  readCompanyCloudAgain,
  readSignedIn,
  settleCompanyCloud,
  useCompanyCloud,
} from "./companyCloud";
import { type CompanyCloud, isOnCompanyGateway, isOwnChoice } from "./companyCloud.logic";
import { modelsLoad, readModelsThere, waitForModelsThere } from "./companyModel";
import { gatewayLoads } from "./companyModel.logic";
import { cloudFilesUnread, readCloudFiles, settleCloudFiles, useCloudFiles } from "./cloudFiles";
import type { QueuedSendEnd } from "./cloudWake";
import { readModelsOffOn, useLocalModels } from "./localModels";
import { askAddedProjectTrust } from "./projectTrust";
import {
  listsOwnGateway,
  ownGatewayDefault,
  ownGatewayModelsLate,
  pickedModel,
  waitForOwnGateway,
} from "./ownGatewayDefault";
import {
  connectWorkspaceMachine,
  isRegisteredAgain,
  pairAfterWake,
  wakeOnce,
  type WorkspaceConnected,
  workspaceConnectCommands,
  workspaceRoute,
} from "./workspaceConnect";
import { nextGitHubSignIn } from "./workspaceGitHub";

/** The workspace whose machine reads Cloud here, if one does. */
function cloudWorkspace(): string | null {
  for (const machine of appAtomRegistry.get(cloudMachinesAtom).values())
    if (machine.cloud) return machine.workspace;
  return null;
}

export function readCloudAccount(account: string) {
  return getLocalStorageItem(CLOUD_ACCOUNTS_KEY, CloudAccounts)?.[account] ?? null;
}

export function writeCloudAccount(
  account: string,
  update: { limits?: CloudLimits; used?: UsedWorkspace; model?: ModelSelection },
) {
  writeLocalStorageValue(
    CLOUD_ACCOUNTS_KEY,
    (accounts) => {
      const previous = accounts[account];
      const limits = update.limits ?? previous;
      if (!limits) return accounts;
      const { model = previous?.model } = update;
      const next = {
        ...previous,
        perDay: limits.perDay,
        perMonth: limits.perMonth,
        ...(model === undefined ? {} : { model }),
      };
      const { used } = update;
      return {
        ...accounts,
        [account]: used === undefined ? next : withLastUsed(next, used.name, used.place),
      };
    },
    {},
    CloudAccounts,
  );
}

export interface CloudRunProgress {
  /**
   * `files`: asks the person what to do about files that Cloud can't open. `signIn`: waits for them
   * to sign in to LibraOS with the team in use (core#2188). `ownChoice`: asks whether the company
   * gateway may take the place of their own choice (core#2211).
   */
  readonly step:
    | CloudRunStep
    | "folder"
    | "files"
    | "copyAsk"
    | "copy"
    | "account"
    | "company"
    | "signIn"
    | "ownChoice"
    | "models"
    | "github"
    | "send";
  readonly userCode?: string;
  /** At `agreement`: the person chose Not now, and one line says what is missing. */
  readonly declined?: true;
  /** With `error`: it was for Cloud, whatever the draft runs on now. */
  readonly cloud?: boolean;
  readonly error?: string;
  /** At `files`: why, when it is known. `failed`: the copy couldn't be made, which can be tried again. */
  readonly why?: { readonly text: string; readonly failed: boolean };
  /** At `files`: they are in a workspace that Cloud isn't now. `place` is where the draft was. */
  readonly elsewhere?: { readonly place: string; readonly workspace: "anothers" | "own" | "gone" };
  /** At `github`: what the steps wait for the person to sign the workspace in for. */
  readonly needed?: GitHubSignInNeededError;
}

const RUN_ON_CHOICES_KEY = "libraos:run-on-choices:v1";
const NO_CHOICES: RunOnChoices = {};

interface RunOnState {
  /** By draft: what a new thread runs on when it isn't a machine that has the project. */
  readonly targets: Readonly<Record<string, RunOnTarget>>;
  /** By draft: where the person put it instead of a company's default; survives a restart. */
  readonly choices: RunOnChoices;
  readonly progress: Readonly<Record<string, CloudRunProgress>>;
  /** The draft whose project is now on its target, waiting for the composer to send it. */
  readonly resend: DraftId | null;
  /** The first Cloud choice of an account, waiting for the person to confirm price and limits. */
  readonly confirming: { readonly draftId: DraftId; readonly account: string } | null;
}

export const useRunOnStore = create<RunOnState>(() => ({
  targets: {},
  choices: readLocalStorageValue(RUN_ON_CHOICES_KEY, NO_CHOICES, RunOnChoices),
  progress: {},
  resend: null,
  confirming: null,
}));

function setKeyed<K extends "targets" | "progress">(
  key: K,
  draftId: DraftId,
  value: RunOnState[K][string] | null,
) {
  useRunOnStore.setState((state) => {
    const { [draftId]: _previous, ...rest } = state[key];
    return { [key]: value === null ? rest : { ...rest, [draftId]: value } } as Partial<RunOnState>;
  });
}

/** Those of drafts that are gone go with it. */
function keepChoice(draftId: DraftId, choice: RunOnChoice) {
  const { choices } = useRunOnStore.getState();
  const drafts = useComposerDraftStore.getState();
  const others = Object.entries(choices).filter(
    ([id]) => id !== draftId && drafts.getDraftSession(DraftId.make(id)) !== null,
  );
  const next = Object.fromEntries([...others, [draftId, choice]]);
  useRunOnStore.setState({ choices: next });
  writeLocalStorageValue(RUN_ON_CHOICES_KEY, next, NO_CHOICES, RunOnChoices);
}

/** This computer, chosen knowing whether LibraOS models run on it (cloud#1043). */
const hereNow = (): RunOnChoice => ({
  kind: "here",
  ...(readModelsOffOn() === null ? {} : { modelsOff: true }),
});

function isPlaced(
  machines: Atom.Type<typeof cloudMachinesAtom>,
  inDoubt: Atom.Type<typeof machinesInDoubtAtom>,
  draft: DraftSessionState | null,
): boolean {
  if (draft === null) return false;
  const machine = machines.get(draft.environmentId);
  // Until Engine says that new workspaces open there, Cloud's steps ask it (core#2145), as they do
  // once another account than that machine's is signed in (core#2181).
  return (
    draft.worktreePath !== null ||
    (machine?.cloud === true && machine.guessed !== true && !inDoubt.has(draft.environmentId))
  );
}

const folderOf = (draft: DraftSessionState | null) =>
  draft === null ? null : scopeProjectRef(draft.environmentId, draft.projectId);

/** Whether Cloud can open the files of the folder the draft is in. */
const readDraftFiles = (draftId: DraftId) =>
  readCloudFiles(folderOf(useComposerDraftStore.getState().getDraftSession(draftId)));

function useDraftFiles(draftId: DraftId | null) {
  const draft = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  return useCloudFiles(folderOf(draft));
}

function readRunOnTarget(draftId: DraftId): RunOnTarget | undefined {
  const { targets, choices } = useRunOnStore.getState();
  const draft = useComposerDraftStore.getState().getDraftSession(draftId);
  const modelsOff = draft !== null && readModelsOffOn() === draft.environmentId;
  return runOnTargetOf({
    target: targets[draftId],
    choice: choiceFor(choices[draftId], readDraftFiles(draftId), modelsOff),
    company: readCompanyCloud(),
    placed: isPlaced(
      appAtomRegistry.get(cloudMachinesAtom),
      appAtomRegistry.get(machinesInDoubtAtom),
      draft,
    ),
    modelsOff,
  });
}

/**
 * What the draft runs on. `sendsTo` is what a Send goes to: also Cloud while LibraOS hasn't said
 * whether the account is on its company gateway, or nobody whether Cloud can open the folder's files,
 * which the Send waits for and Run on doesn't show.
 */
export function useRunOnTarget(draftId: DraftId | null): {
  readonly target: RunOnTarget | undefined;
  readonly sendsTo: RunOnTarget | undefined;
  readonly company: CompanyCloud;
  readonly files: CloudFiles;
  /** The company's default would be Cloud, which can't open the files of the draft's folder. */
  readonly filesStay: boolean;
} {
  const company = useCompanyCloud(draftId !== null);
  const target = useRunOnStore((state) => (draftId === null ? undefined : state.targets[draftId]));
  const chosen = useRunOnStore((state) => (draftId === null ? undefined : state.choices[draftId]));
  const files = useDraftFiles(draftId);
  const draft = useComposerDraftStore((store) =>
    draftId === null ? null : store.getDraftSession(draftId),
  );
  const { offOn } = useLocalModels(draftId !== null);
  const modelsOff = draft !== null && offOn === draft.environmentId;
  const choice = choiceFor(chosen, files, modelsOff);
  const placed = isPlaced(
    useAtomValue(cloudMachinesAtom),
    useAtomValue(machinesInDoubtAtom),
    draft,
  );
  const sendsTo =
    draftId === null ? undefined : runOnTargetOf({ target, choice, company, placed, modelsOff });
  const asks = company.state === "unread" || (files === "unread" && choice === undefined);
  return {
    target: asks ? target : sendsTo,
    sendsTo,
    company,
    files,
    filesStay:
      isOnCompanyGateway(company) &&
      target === undefined &&
      chosen === undefined &&
      choice !== undefined &&
      !placed,
  };
}

/** The provider and model of each, which a Send's models must keep to go out. */
export const modelsKey = (models: ReadonlyArray<ModelSelection>) =>
  models.map((each) => `${each.instanceId}\n${each.model}`).join("\n\n");

const isLibraosModel = (model: ModelSelection) => isLibraosGatewayInstanceId(model.instanceId);

/** What a Send goes to: the composer's multiple-model choice, and the models it resolves. */
export interface SentTo {
  readonly choice: ReadonlyArray<ModelSelection> | null;
  readonly models: ReadonlyArray<ModelSelection>;
}

/**
 * The Send that started the steps: the model the composer showed (null when none, and the
 * machine's own default applies there), and what it went to.
 */
export interface RunOnSent {
  readonly selection: ModelSelection | null;
  readonly sentTo: SentTo;
}

/** How a Send that waited for its target ends; `unavailable-there` is on a machine, not Cloud. */
export type RunOnEnd = QueuedSendEnd | "unavailable-there";

/** The machine and project a new thread's draft is on. */
export function draftPlace(draftId: DraftId): string {
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  return session === null ? "" : `${session.environmentId}\n${session.projectId}`;
}

/**
 * A draft whose target gets ready, and the Send waiting for it. The Send goes out only as sent: a
 * new Run on choice, a move, an edit or other models drop it, the draft staying as the person
 * left it. A failed step drops it too, and Retry only gets the target ready (core#2082).
 */
interface PendingSend {
  /** Where the draft was when the steps started: moved since, they no longer touch it. */
  readonly place: string;
  send: {
    readonly selection: ModelSelection | null;
    /** Checked again before it goes out; null with no model at Send. */
    sentTo: SentTo | null;
    /** The person picked its model; else it is a default, which another machine's can replace. */
    readonly picked: boolean;
    /** The machine it was sent from, whose names its models have. */
    readonly from: EnvironmentId | null;
    /** The gateway didn't list all its models as the draft moved: asked again as it goes out. */
    asksAgain?: Parameters<typeof readModelsThere>[1];
    finishWatching: () => "ready" | "edited" | "attachments-cancelled";
  } | null;
  projectRef: ScopedProjectRef | null;
  readonly cloud: boolean;
  /** Who was signed in as the steps started, null when not read yet: another's isn't sent. */
  readonly signedIn: string | null;
  /** The steps wait for the person: the agreement, or a sign-in. This lets them go on. */
  agreed: (() => void) | null;
  /** Ends the watch, during that wait, for the draft being discarded. */
  unwatchDraft: (() => void) | null;
  /** It goes out from the machine the draft was on. */
  here?: true;
}
const pendingSends = new Map<DraftId, PendingSend>();

const termsChanged = () =>
  new Error(
    m(msg("Where this chat would run, or what it may spend, changed while it waited for you.")),
  );

/**
 * Steps toward Cloud end once another account than `since` is signed in (core#2181): they would
 * open, update or fill the workspace of one of the two for the other.
 */
export function endIfSwitched(since: string | null) {
  if (signedInChanged(since)) throw termsChanged();
}

function dropPendingSend(draftId: DraftId) {
  const pending = pendingSends.get(draftId);
  pending?.send?.finishWatching();
  pending?.unwatchDraft?.();
  pendingSends.delete(draftId);
  if (useRunOnStore.getState().resend === draftId) useRunOnStore.setState({ resend: null });
}

export function setRunOnTarget(draftId: DraftId, target: RunOnTarget | null) {
  dropPendingSend(draftId);
  setKeyed("targets", draftId, target);
  setKeyed("progress", draftId, null);
  const chosen = useRunOnStore.getState().choices[draftId];
  if (target === null) keepChoice(draftId, hereNow());
  else if (target.kind === "machine") keepChoice(draftId, target);
  // Cloud again, as once its price is confirmed: what they said about the files stands.
  else keepChoice(draftId, chosen?.kind === "cloud" ? chosen : { kind: "cloud" });
}

/** The person sends the chat to Cloud, which can't open the files of the project it is in. */
export const leaveFilesHere = (draftId: DraftId) =>
  keepChoice(draftId, { kind: "cloud", withoutFiles: draftPlace(draftId) });

/** Choosing Cloud: the first time for an account, the price and limits are confirmed first. */
export function chooseCloud(draftId: DraftId, account: string) {
  const company = readCompanyCloud();
  // The company gateway's limits are the company's: nothing to confirm (core#2155). Where the
  // person's own choice stands in its way, the Send asks (core#2211).
  if (company.account !== null && (isOnCompanyGateway(company) || isOwnChoice(company)))
    setRunOnTarget(draftId, { kind: "cloud", account: company.account, company: true });
  // Whose limits isn't known yet: the Send waits for that, and asks then if they are the person's.
  else if (company.state === "unread") setRunOnTarget(draftId, { kind: "cloud", account });
  else if (readCloudAccount(account) === null)
    useRunOnStore.setState({ confirming: { draftId, account } });
  else setRunOnTarget(draftId, { kind: "cloud", account });
}

/**
 * Cloud on the person's own choice for this computer, not on their company gateway (core#2211).
 * False while its price and limits are still to be confirmed: the message then waits in the box.
 */
export function chooseOwnCloud(draftId: DraftId): boolean {
  const account = readSignedIn();
  const confirmed = account !== null && readCloudAccount(account) !== null;
  if (confirmed) setRunOnTarget(draftId, { kind: "cloud", account, company: false });
  else {
    stopRunOn(draftId);
    askOwnTerms(draftId);
  }
  return confirmed;
}

export function confirmCloud(limits: CloudLimits | null) {
  const confirming = useRunOnStore.getState().confirming;
  useRunOnStore.setState({ confirming: null });
  if (confirming === null || limits === null) return;
  writeCloudAccount(confirming.account, { limits });
  setRunOnTarget(confirming.draftId, {
    kind: "cloud",
    account: confirming.account,
    ...(isOwnChoice(readCompanyCloud()) ? { company: false } : {}),
  });
}

/** The person's own Cloud has a price and limits, which they confirm; false when signed out. */
function askOwnTerms(draftId: DraftId): boolean {
  const account = readSignedIn();
  if (account !== null) useRunOnStore.setState({ confirming: { draftId, account } });
  return account !== null;
}

/** Whose Cloud it is now, and what a workspace may spend there; null when that isn't settled. */
function termsNow(company: CompanyCloud): Omit<CloudTerms, "place"> | null {
  if (company.state === "here") return company;
  const account = company.state === "none" ? readSignedIn() : null;
  const limits = account === null ? null : readCloudAccount(account);
  return account === null || limits === null ? null : { account, limits };
}

function failure(result: Parameters<typeof squashAtomCommandFailure>[0]) {
  return new Error(
    thrownErrorMessage(squashAtomCommandFailure(result), m) ?? m(msg("An error occurred.")),
  );
}

const ENVIRONMENT_WAIT_MS = 90_000;
export const HELD_WAIT_MS = 30_000;
const PROJECT_WAIT_MS = 30_000;

/**
 * Resolves once the machine is connected and its projects are loaded, and `also` holds; false when
 * it never is.
 */
export function waitForEnvironment(
  environmentId: EnvironmentId,
  timeoutMs = ENVIRONMENT_WAIT_MS,
  also: () => boolean = () => true,
): Promise<boolean> {
  const ready = () => {
    const shell = appAtomRegistry.get(environmentShell.stateValueAtom(environmentId));
    const environment = readEnvironment(environmentId);
    return (
      environment?.connection.phase === "connected" &&
      environment.serverConfig !== null &&
      shell.status === "live" &&
      Option.isSome(shell.snapshot) &&
      also()
    );
  };
  if (ready()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const stops: Array<() => void> = [];
    const settle = (value: boolean) => {
      for (const stop of stops) stop();
      window.clearTimeout(timer);
      resolve(value);
    };
    const check = () => {
      if (ready()) settle(true);
    };
    const timer = window.setTimeout(() => settle(false), timeoutMs);
    stops.push(
      appAtomRegistry.subscribe(environmentPresentations.presentationsAtom, check),
      appAtomRegistry.subscribe(environmentShell.stateValueAtom(environmentId), check),
    );
  });
}

const inWorkspace = (project: EnvironmentProject) =>
  appAtomRegistry.get(workspaceMachineAtom(project.environmentId));

const refOf = (project: EnvironmentProject) => scopeProjectRef(project.environmentId, project.id);

const CLOUD_CHECKOUTS_KEY = "libraos:cloud-checkouts:v1";

/**
 * The project with the repository Cloud gets: the one it names, or for a workspace's with no known
 * remote the one this app had checked out there (core#2196).
 */
function repositoryProject(source: EnvironmentProject): EnvironmentProject {
  if (remoteUrlOf(source) !== "" || !inWorkspace(source)) return source;
  const checkouts = readLocalStorageValue(CLOUD_CHECKOUTS_KEY, {}, CloudCheckouts);
  const repo = checkouts[scopedProjectKey(refOf(source))];
  return repo === undefined ? source : withRepository(source, repo);
}

/**
 * The folder on this computer that a workspace's project is the copy of, while the account signed in
 * now has its new chats there on a copy: another workspace gets one of its own (core#2185).
 */
function copiedFolder(project: EnvironmentProject, engine: EnvironmentId): ScopedProjectRef | null {
  const copied = readFolderOfCopy(refOf(project));
  if (copied === null) return null;
  const folder = scopeProjectRef(engine, copied.projectId);
  const plan = appAtomRegistry.get(folderPlanAtom(folder, false));
  return plan.kind === "copy" && plan.ask === null ? folder : null;
}

async function homeOf(environmentId: EnvironmentId): Promise<string> {
  const home = await executeAtomQuery(
    appAtomRegistry,
    filesystemEnvironment.browse({ environmentId, input: { partialPath: "~" } }),
    { reportFailure: false },
  );
  if (home._tag === "Failure") throw failure(home);
  return home.value.parentPath;
}

/** Registered here but not seen yet, by machine and folder: Retry waits again, not registers twice. */
const registering = new Map<string, ScopedProjectRef>();

/**
 * The project at a folder already on the machine, registered there unless it is already. The
 * create's answer can come before the project reaches this app, and the draft moves to it only
 * once the composer can read it.
 */
async function projectAt(
  environmentId: EnvironmentId,
  root: string,
  title: string,
): Promise<ScopedProjectRef> {
  const there = readProjects().find(
    (project) => project.environmentId === environmentId && project.workspaceRoot === root,
  );
  if (there) return scopeProjectRef(environmentId, there.id);
  const key = `${environmentId}\n${root}`;
  let ref = registering.get(key);
  if (ref === undefined) {
    const projectId = newProjectId();
    const created = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.create,
      {
        environmentId,
        input: {
          projectId,
          title,
          workspaceRoot: root,
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: null,
        },
      },
      { reportFailure: false },
    );
    if (created._tag === "Failure") throw failure(created);
    ref = scopeProjectRef(environmentId, projectId);
    registering.set(key, ref);
  }
  await waitForProject(ref, PROJECT_WAIT_MS);
  registering.delete(key);
  return ref;
}

const scratchRootOf = (environmentId: EnvironmentId) =>
  readEnvironment(environmentId)?.serverConfig?.scratchWorkspaceRoot;

/**
 * Why a chat may start in Cloud with no files of a project: it has no project, or the person sent it
 * without the files of the folder it is in (core#2183).
 */
type WithoutFiles = "no-project" | "left-behind";

/**
 * Cloud with no repository: the thread starts in the workspace's home folder, and a No project chat
 * stays one there.
 */
async function homeProjectOn(
  environmentId: EnvironmentId,
  without: WithoutFiles,
): Promise<ScopedProjectRef> {
  // An older LibraOS Next inside has no such folder.
  if (without === "no-project" && scratchRootOf(environmentId) !== undefined) {
    const opened = await runAtomCommand(
      appAtomRegistry,
      projectEnvironment.openScratch,
      { environmentId, input: {} },
      { reportFailure: false },
    );
    if (opened._tag === "Failure") throw failure(opened);
    return scopeProjectRef(environmentId, opened.value.id);
  }
  const root = await homeOf(environmentId);
  return projectAt(environmentId, root, inferProjectTitleFromPath(root));
}

/**
 * The chosen branch in a checkout that may be fresh or left as it was: fetched first, and never
 * over uncommitted work.
 */
async function switchToBranch(environmentId: EnvironmentId, cwd: string, branch: string) {
  const status = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.refreshStatus,
    { environmentId, input: { cwd } },
    { reportFailure: false },
  );
  if (status._tag === "Failure") throw failure(status);
  if ("omitted" in status.value || status.value.refName === branch) return;
  if (status.value.hasWorkingTreeChanges)
    throw new Error(
      m(
        msg`${{ folder: cwd }} has uncommitted changes there, so branch ${{ branch }} wasn’t checked out. Commit or stash them, then retry.`,
      ),
    );
  // `origin/BRANCH` makes or reuses the local branch that tracks it.
  const switched = await runAtomCommand(
    appAtomRegistry,
    vcsEnvironment.switchRef,
    { environmentId, input: { cwd, refName: `origin/${branch}` } },
    { reportFailure: false },
  );
  if (switched._tag === "Failure")
    throw new Error(
      m(
        msg`Branch ${{ branch }} couldn’t be checked out there: ${{ reason: failure(switched).message }}`,
      ),
    );
}

/** A clone as Add to another machine makes one, on the default branch. */
async function cloneProjectOn(
  source: EnvironmentProject,
  environmentId: EnvironmentId,
  remoteUrl: string,
): Promise<PlacedProject> {
  const environment = readEnvironment(environmentId);
  const settings = environment?.serverConfig?.settings;
  // Ignored files such as `.env` stay here: they go only when the person picks them in the dialog.
  const projectId = await addProjectToMachine(
    {
      source: { environmentId: source.environmentId, cwd: source.workspaceRoot },
      subdirectory: projectSubdirectory(source.repositoryIdentity?.rootPath, source.workspaceRoot),
      target: { environmentId, label: environment?.label ?? environmentId },
      projectId: newProjectId(),
      title: source.title,
      remoteUrl,
      destinationPath: getCloneDestinationPath(
        getAddProjectInitialQuery(settings?.addProjectBaseDirectory),
        getCloneDirectoryPath(remoteUrl, settings?.ghqCloneLayout === true),
      ),
      files: [],
      base64: false,
    },
    { waitUntilReady: true },
  );
  const ref = scopeProjectRef(environmentId, projectId);
  // A finished clone can still be on its way to this app's projects.
  const project = await waitForProject(ref, PROJECT_WAIT_MS).catch(() => {
    throw new Error(m(msg("The clone started, but its project did not appear.")));
  });
  return { ref, cwd: project.workspaceRoot };
}

/** The folder's copy couldn't be made: the person decides where the chat runs. */
class FolderNotCopied extends Schema.TaggedError<FolderNotCopied>()("FolderNotCopied", {
  message: Schema.String,
}) {}
const isFolderNotCopied = Schema.is(FolderNotCopied);

/**
 * How a project's files get to Cloud: through Git, or as a copy of a folder without a Git remote,
 * which the person agreed to (core#2185). `left-behind`: they said to go on without them.
 */
type FilesToCloud = "git" | "copy" | "left-behind";

const projectElsewhere = () =>
  new ProjectElsewhereError({
    message: m(msg("Your cloud workspace can’t get this project’s files.")),
  });

/**
 * The project on the machine: the copy of its folder, or the one of the same repository there, else
 * brought there. Only here is it decided that a chat starts in the home folder, and only for a
 * reason named in `without`: any other project that can't get there throws (core#2191).
 */
async function ensureProjectOn(
  project: EnvironmentProject,
  environmentId: EnvironmentId,
  engine: EnvironmentId,
  options: {
    readonly cloud: CloudCheckout | null;
    readonly branch: string | null;
    readonly without: WithoutFiles | null;
    readonly copies: boolean;
  },
): Promise<ScopedProjectRef> {
  const { cloud } = options;
  if (options.copies && cloud !== null)
    return copyFolderTo(refOf(project), cloud.workspace).catch((cause: unknown) => {
      throw new FolderNotCopied({ message: folderProblem(cause) });
    });
  if (!(await waitForEnvironment(environmentId)))
    throw new Error(
      m(
        msg`${{ machine: readEnvironment(environmentId)?.label ?? environmentId }} didn’t answer. Check that it is on, then retry.`,
      ),
    );
  if (cloud !== null && options.without !== null)
    return homeProjectOn(environmentId, options.without);
  // On that very workspace already.
  if (project.environmentId === environmentId && inWorkspace(project)) return refOf(project);
  const source = cloud === null ? project : repositoryProject(project);
  const remoteUrl = remoteUrlOf(source);
  if (remoteUrl === "") {
    if (cloud === null)
      throw new Error(m(msg("This project has no Git remote to clone on another machine.")));
    const folder = copiedFolder(project, engine);
    if (folder === null) throw projectElsewhere();
    return copyFolderTo(folder, cloud.workspace).catch((cause: unknown) => {
      throw new Error(folderProblem(cause));
    });
  }
  // By its own remote: two forks of one repository are not the same project.
  const keyOf = ({ repositoryIdentity }: EnvironmentProject) =>
    repositoryIdentity ? repositoryGroupingKeyOf(repositoryIdentity) : undefined;
  const key = keyOf(source);
  const there = key
    ? readProjects().find(
        (project) => project.environmentId === environmentId && keyOf(project) === key,
      )
    : undefined;
  if (there) return scopeProjectRef(environmentId, there.id);
  return placeProject(cloud, githubRepositoryOf(remoteUrl), options.branch, {
    checkOut: async (name, repo) => {
      const answer = await workspaceAction(engine, { name, action: "checkout", repo });
      if (answer.kind !== "checked_out") throw unfinished();
    },
    // Where the checkout puts it, as the Machines page's command names it.
    register: async (repo) => {
      const cwd = `${await homeOf(environmentId)}${checkoutFolder(repo)}`;
      const ref = await projectAt(environmentId, cwd, source.title);
      void askAddedProjectTrust(ref);
      writeLocalStorageValue(
        CLOUD_CHECKOUTS_KEY,
        (checkouts) => ({ ...checkouts, [scopedProjectKey(ref)]: repo }),
        {},
        CloudCheckouts,
      );
      return { ref, cwd };
    },
    clone: () => cloneProjectOn(source, environmentId, remoteUrl),
    switchBranch: (cwd, branch) => switchToBranch(environmentId, cwd, branch),
  });
}

const unfinished = () => new Error(m(msg("LibraOS Engine didn’t finish the command.")));

const isGitHubProblem = (code: AgentdWorkspaceError["code"] | undefined) =>
  code === "github_sign_in_needed" || code === "github_no_access";

/** A wake joins the one under way, and pairs again with a workspace it registered again. */
function askEngine(engine: EnvironmentId, input: AgentdWorkspaceActionInput) {
  const ask = () =>
    runAtomCommand(
      appAtomRegistry,
      agentdEnvironment.workspaceAction,
      { environmentId: engine, input },
      { reportFailure: false },
    );
  if (input.action !== "wake") return ask();
  return wakeOnce(input.name, async () => {
    const woken = await ask();
    if (isRegisteredAgain(woken)) await pairAfterWake(engine, input.name);
    return woken;
  });
}

async function workspaceAction(engine: EnvironmentId, input: AgentdWorkspaceActionInput) {
  const result = await askEngine(engine, input);
  if (result._tag === "Failure") throw failure(result);
  if (result.value.kind === "error") {
    const { code, message } = result.value.error;
    if (code === "account_changing") throw new Error(m(ACCOUNT_CHANGING));
    // Engine's words for it name commands to type in a terminal.
    if (code === "eula_not_accepted")
      throw new AgreementNeededError({
        message: m(msg("LibraOS Engine still needs its agreement accepted on this computer.")),
      });
    if (isGitHubProblem(code))
      throw new GitHubSignInNeededError({
        message,
        workspace: input.name,
        repo: input.repo ?? "",
        noAccess: code === "github_no_access",
      });
    throw new Error(message);
  }
  return result.value;
}

async function workspaceOf(engine: EnvironmentId, input: AgentdWorkspaceActionInput) {
  const answer = await workspaceAction(engine, input);
  if (answer.kind !== "workspace") throw unfinished();
  return answer;
}

/** Engine's wake; the server then starts the machine inside again. Throws with the gateway's reason. */
export async function wakeCloudWorkspace(engine: EnvironmentId, name: string) {
  const { workspace } = await workspaceOf(engine, { name, action: "wake" });
  return workspace;
}

/** Why a Connect left the workspace unconnected. */
export function notConnectedReason(
  answer: Exclude<WorkspaceConnected, { readonly kind: "connected" }>,
): string {
  if (answer.kind === "unpaired")
    return m(
      msg`Your workspace started, but this app couldn’t add it (${{ reason: answer.reason }}).`,
    );
  return answer.kind === "error" ? answer.error.message : m(msg("Connecting was interrupted."));
}

/** The steps, through LibraOS Engine on `engine` (the primary environment) and this app. */
export function cloudRunDeps(
  engine: EnvironmentId,
  source: EnvironmentProject,
  limits: CloudLimits,
  branch: string | null,
  files: FilesToCloud,
): Omit<CloudRunDeps, "askAgreement" | "askGitHub" | "checkTerms" | "start"> {
  const copies = files === "copy";
  // "Send without a project" stands, also when the project's remote is found after it (core#2196).
  const leavesProject = files === "left-behind" && inWorkspace(source);
  const remoteUrl = leavesProject ? "" : remoteUrlOf(repositoryProject(source));
  const repo = githubRepositoryOf(remoteUrl);
  const noProject = leavesProject || isScratchProject(source, scratchRootOf(source.environmentId));
  const leftBehind = noProject ? "no-project" : files === "left-behind" ? "left-behind" : null;
  const without = remoteUrl === "" ? leftBehind : null;
  return {
    checkProject: (workspace) => {
      if (copies || remoteUrl !== "" || without !== null) return;
      if (copiedFolder(source, engine) !== null) return;
      const own = appAtomRegistry.get(cloudMachinesAtom).get(source.environmentId)?.workspace;
      if (workspace === null || workspace !== own) throw projectElsewhere();
    },
    readWorkspaces: async () => {
      const target = { environmentId: engine, input: {} };
      const [result, defaults] = await Promise.all([
        executeAtomQuery(appAtomRegistry, agentdEnvironment.workspaces(target), {
          reportFailure: false,
          refresh: true,
        }),
        executeAtomQuery(appAtomRegistry, agentdEnvironment.workspaceDefaults(target), {
          reportFailure: false,
          refresh: true,
        }),
      ]);
      if (result._tag === "Failure") throw failure(result);
      if (result.value.state !== "listed")
        throw new Error(
          result.value.state === "failed"
            ? result.value.error.message
            : m(msg("LibraOS Engine on this computer can’t open cloud workspaces.")),
        );
      const place = defaults._tag === "Success" ? workspacePlace(defaults.value) : null;
      // LibraOS Cloud or the person's own gateway: a wrong guess bills the other one (core#2145).
      if (place === null)
        throw new Error(
          m(
            msg(
              "LibraOS Engine on this computer couldn’t say where new cloud workspaces open, so none was opened or woken. Check Settings → Workspaces.",
            ),
          ),
        );
      if (isUnsaid({ workspaces: result.value.workspaces, place }))
        throw new Error(
          m(
            msg(
              "LibraOS Engine couldn’t check which cloud workspaces are yours, so none was opened or used. Try again in a moment.",
            ),
          ),
        );
      return {
        workspaces: result.value.workspaces,
        place,
        agreementNeeded: defaults._tag === "Success" && agreementNeeded(defaults.value),
      };
    },
    openWorkspace: async (name) => {
      // With GitHub signed in inside, Engine's open checks the repository out too.
      const answer = await workspaceOf(engine, {
        name,
        action: "open",
        ...(repo === null ? {} : { repo }),
        limits: [
          { per: "day", usd: limits.perDay },
          { per: "month", usd: limits.perMonth },
        ],
      });
      // The list read before it doesn't say yet that it is where Cloud runs now.
      appAtomRegistry.refresh(agentdEnvironment.workspaces({ environmentId: engine, input: {} }));
      return {
        workspace: answer.workspace,
        // Without a GitHub sign-in the project's own step tries again, and says what is missing.
        checkout:
          answer.checkout === undefined || isGitHubProblem(answer.checkout.error?.code)
            ? null
            : { error: answer.checkout.error?.message ?? null },
      };
    },
    wakeWorkspace: (name) => wakeCloudWorkspace(engine, name),
    connectMachine: async (name, onApprove) => {
      const commands = workspaceConnectCommands(engine, name);
      const status = await commands.machine("status");
      const held =
        status?.kind === "status" && status.disconnecting === undefined
          ? status.environmentId
          : null;
      if (held !== null) markCloudMachine(held, name);
      // Already a machine here: use it once it answers, else connect again (no new sign-in).
      // One without the LibraOS Gateway agents gets its key as the Send goes out (core#2078).
      if (
        held !== null &&
        readEnvironment(EnvironmentId.make(held)) !== null &&
        (await waitForEnvironment(EnvironmentId.make(held), HELD_WAIT_MS))
      ) {
        const there = EnvironmentId.make(held);
        await updateCloudServer(engine, name, there, (current) =>
          waitForEnvironment(there, undefined, current),
        );
        return there;
      }
      const answer = await connectWorkspaceMachine({
        name,
        commands,
        previous: status?.kind === "status" ? workspaceRoute(held, status.relayHostId) : null,
        onSignIn: (userCode) => {
          if (userCode !== null) onApprove(userCode);
        },
      });
      if (answer.kind === "connected") return answer.environmentId;
      throw new Error(notConnectedReason(answer));
    },
    ensureProject: (environmentId, cloud) =>
      ensureProjectOn(source, environmentId, engine, { cloud, branch, without, copies }),
  };
}

/** The workspace the account last ran on there, else the one that already reads Cloud here. */
export function workspaceLastUsed(account: string, there: CloudWorkspaces): string | null {
  const known = readCloudAccount(account);
  return (known === null ? null : lastUsedThere(known, there)) ?? cloudWorkspace();
}

/**
 * Engine's workspaces while new ones open on the company gateway: elsewhere one would be billed to
 * the person, who confirmed no price there.
 */
export const companyWorkspaces =
  (
    deps: Pick<CloudRunDeps, "readWorkspaces">,
    gateway: { readonly origin: string | null },
  ): CloudRunDeps["readWorkspaces"] =>
  async () => {
    const there = await deps.readWorkspaces();
    if (isCompanyPlace(there.place, gateway.origin)) return there;
    // The person can have set a key of their own in a terminal since LibraOS was asked.
    const company = await readCompanyCloudAgain(true);
    if (isOwnChoice(company)) throw new Error(companyCloudProblem(company));
    throw new Error(
      there.place.kind === "cloud"
        ? companyCloudProblem({ state: "none", account: null })
        : m(
            msg(
              "LibraOS Engine on this computer is set to another gateway than your company’s. Check Settings → Workspaces, or choose another place in Run on.",
            ),
          ),
    );
  };

/** After a wait: whose Cloud it is, where, and what it may spend are still as they were. */
export async function termsStand(
  sent: CloudTerms,
  readWorkspaces: CloudRunDeps["readWorkspaces"],
  company: boolean,
): Promise<boolean> {
  const now = termsNow(await readCompanyCloudAgain(company));
  const there = await readWorkspaces();
  return now !== null && sameTerms(sent, { ...now, place: there.place });
}

/** The Send's watch, from now: what it goes to is checked again before it goes out. */
function watchSend(
  draftId: DraftId,
  { selection, sentTo }: RunOnSent,
): NonNullable<PendingSend["send"]> {
  const model = selection?.instanceId && selection.model ? selection : null;
  return {
    selection: model,
    // With no model at Send, the machine's own default applies there (`start` below).
    sentTo: model === null && sentTo.choice === null ? null : sentTo,
    picked: pickedModel(draftId, sentTo.choice),
    from: useComposerDraftStore.getState().getDraftSession(draftId)?.environmentId ?? null,
    finishWatching: watchComposerSendEdits(draftId),
  };
}

/** What a Send's models are looked up by on a workspace's gateway. */
const sentModels = (
  { sentTo, picked, from }: NonNullable<PendingSend["send"]>,
  company: boolean,
) => ({ models: sentTo?.models ?? null, picked, from, company });

/** The draft gets the models its Send goes out with on the machine it is on now. */
function setSentModels(
  draftId: DraftId,
  send: NonNullable<PendingSend["send"]>,
  models: ReadonlyArray<ModelSelection>,
) {
  const drafts = useComposerDraftStore.getState();
  const session = drafts.getDraftSession(draftId);
  const choice = send.sentTo?.choice == null ? null : models;
  if (choice !== null && session !== null)
    appAtomRegistry.set(
      draftFanoutSelectionsAtom(
        scopedThreadKey(scopeThreadRef(session.environmentId, session.threadId)),
      ),
      choice,
    );
  drafts.setModelSelection(draftId, models[0], { explicit: true, replaceOptions: true });
  send.sentTo = { choice, models };
}

/**
 * The draft goes out from the machine it is on, as the Send left it; without a Send, or on another
 * account's workspace, it stays.
 */
async function sendWhereItIs(draftId: DraftId, pending: PendingSend, current: () => boolean) {
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  const may = session !== null && (await maySendTo(session.environmentId));
  if (!current()) return;
  const { send } = pending;
  if (!may || send === null || draftPlace(draftId) !== pending.place) {
    dropPendingSend(draftId);
    setKeyed("progress", draftId, null);
    return;
  }
  // Until it was known whose the workspace is, this computer's models were shown (core#2181).
  const shown = { ...sentModels(send, false), picked: true };
  const there = readModelsThere(session.environmentId, shown);
  if (there !== null && "models" in there) {
    const edited = send.finishWatching() !== "ready";
    if (!edited) setSentModels(draftId, send, there.models);
    send.finishWatching = edited ? () => "edited" : watchComposerSendEdits(draftId);
  }
  pending.projectRef = scopeProjectRef(session.environmentId, session.projectId);
  pending.here = true;
  setKeyed("progress", draftId, { step: "send" });
  useRunOnStore.setState({ resend: draftId });
}

/** The Send goes out from the draft's own machine, which has no agent for one of these models. */
export function lacksAgentHere(draftId: DraftId, models: ReadonlyArray<ModelSelection>): boolean {
  const { here, projectRef } = pendingSends.get(draftId) ?? {};
  if (!here || !projectRef) return false;
  const agents = readEnvironmentProviders(projectRef.environmentId) ?? [];
  return !models.every(({ instanceId }) => agents.some((agent) => agent.instanceId === instanceId));
}

/**
 * Runs the steps for a draft with a pending target, showing each in the composer. The draft is
 * only pointed at the project once it is there, and then sent by the composer as usual. `send` is
 * the Send that started them; Retry has none and only gets the target ready (core#2082).
 */
export async function startRunOn(input: {
  readonly draftId: DraftId;
  readonly engine: EnvironmentId | null;
  readonly source: EnvironmentProject;
  readonly send: RunOnSent | null;
}) {
  const { draftId, engine } = input;
  let { source } = input;
  const chosen = readRunOnTarget(draftId);
  const cloud = chosen?.kind === "cloud";
  // As it was sent: LibraOS can answer while the steps wait for something else.
  const accountUnread = readCompanyCloud().state === "unread";
  dropPendingSend(draftId);
  const pending: PendingSend = {
    place: draftPlace(draftId),
    send: input.send === null ? null : watchSend(draftId, input.send),
    projectRef: null,
    cloud,
    signedIn: readSignedInKey(),
    agreed: null,
    unwatchDraft: null,
  };
  pendingSends.set(draftId, pending);
  // The person chose another target meanwhile: this run's steps no longer touch the draft.
  const current = () => pendingSends.get(draftId) === pending;
  if (!chosen) return await sendWhereItIs(draftId, pending, current);
  let target: RunOnTarget = chosen;
  const progress = (next: CloudRunProgress) => {
    if (current()) setKeyed("progress", draftId, next);
  };
  /** Until the person did what the steps wait for (`goOn`), or `done` says so. */
  const person = (done?: Promise<void>) =>
    new Promise<void>((resolve) => {
      if (!current()) return;
      pending.agreed = resolve;
      pending.unwatchDraft = useComposerDraftStore.subscribe((drafts) => {
        if (drafts.getDraftSession(draftId) !== null) return;
        dropPendingSend(draftId);
        setKeyed("progress", draftId, null);
      });
      void done?.then(() => {
        if (current() && pending.agreed === resolve) goOn(draftId);
      });
    });
  /** The company gateway it is for, whose limits a workspace gets. */
  let gateway: { readonly origin: string | null } | null = null;
  const folder = refOf(source);
  /** A folder without a Git remote goes to Cloud as a copy, kept in step with it (core#2185). */
  let copies = false;
  /** Their answer sends the message, as the box shows it then. */
  const askAboutFiles = (why: CloudRunProgress["why"] | null) => {
    dropPendingSend(draftId);
    setKeyed("progress", draftId, { step: "files", ...(why == null ? {} : { why }) });
  };
  try {
    if (cloud) {
      let files = readCloudFiles(folder);
      if (files === "unread" || files === "needsGit") {
        progress({ step: "folder" });
        files = await settleCloudFiles(folder);
        if (!current()) return;
        if (files === "unread") throw new Error(cloudFilesUnread());
        // With the repository found for it.
        source = readProject(folder) ?? source;
      }
      if (files !== "go" && !readRunOnTarget(draftId))
        return await sendWhereItIs(draftId, pending, current);
      const choice = useRunOnStore.getState().choices[draftId];
      const picked = choice?.kind === "cloud";
      if (files !== "go" && !(picked && choice.withoutFiles === pending.place)) {
        // In a Git repository, so it isn't a folder to copy (core#2187).
        if (files === "needsGit") return askAboutFiles(null);
        // An earlier "here" for the folder is asked about again too, once its models are off.
        const asked = picked || readModelsOffOn() === folder.environmentId;
        let plan = appAtomRegistry.get(folderPlanAtom(folder, asked));
        // Where the folder itself decides, it is looked at again: what the question says would go
        // has to be what goes, and what stood in the way can be gone.
        if (plan.kind === "here" || (plan.kind === "copy" && plan.ask !== null))
          checkFolderAgain(folder);
        if (appAtomRegistry.get(folderPlanAtom(folder, asked)).kind === "unread") {
          progress({ step: "folder" });
          plan = await settleFolderPlan(folder, asked);
          if (!current()) return;
        }
        if (plan.kind === "unread") throw new Error(cloudFilesUnread());
        if (plan.kind === "here") {
          const known = plan.why !== "unknown" && plan.why !== "chosen";
          return askAboutFiles(known ? { text: folderStaysReason(plan.why), failed: false } : null);
        }
        if (plan.ask !== null) {
          progress({ step: "copyAsk" });
          await person();
          if (!current()) return;
        }
        copies = true;
      }
    }
    if (target.kind === "cloud" && target.company) {
      const unread = readCompanyCloud().state === "unread";
      const settle = () =>
        settleCompanyCloud(
          (now) => progress({ step: now.state === "unread" ? "account" : "company" }),
          current,
        );
      let company = await settle();
      // Cloud only stood in for an answer LibraOS hadn't given, and nobody picked it.
      const guessed =
        (accountUnread || unread) && useRunOnStore.getState().targets[draftId] === undefined;
      while (current() && (company.state === "signIn" || (isOwnChoice(company) && !guessed))) {
        if (isOwnChoice(company)) {
          // Run on goes on showing where the message would go, also when Cloud was the default.
          target = { kind: "cloud", account: company.account, company: true };
          setKeyed("targets", draftId, target);
          // The question names what LibraOS Engine holds now, which a terminal can have changed.
          if (engine !== null)
            appAtomRegistry.refresh(
              agentdEnvironment.workspaceDefaults({ environmentId: engine, input: {} }),
            );
          progress({ step: "ownChoice" });
          await person(ownChoiceLeft());
        } else {
          progress({ step: "signIn" });
          await person(companySignedIn());
        }
        // Switched to yet another team instead: this message was for the one before it.
        endIfSwitched(pending.signedIn);
        company = await settle();
      }
      if (!current()) return;
      if ((accountUnread || unread) && company.state === "none") {
        // Not on a company gateway after all: it goes where Run on shows it, Cloud if picked there.
        const picked = useRunOnStore.getState().targets[draftId];
        if (picked === undefined) return await sendWhereItIs(draftId, pending, current);
        target = picked;
      } else {
        if (company.state !== "here") throw new Error(companyCloudProblem(company));
        gateway = company;
        writeCloudAccount(target.account, { limits: company.limits });
      }
    }
    let sent: Omit<CloudTerms, "place"> | null = null;
    const account = target.kind === "cloud" ? readCloudAccount(target.account) : null;
    if (target.kind === "cloud") {
      const signedIn = readSignedIn();
      const theirs = gateway !== null || signedIn === null || signedIn === target.account;
      if (engine !== null && !(theirs && account !== null) && askOwnTerms(draftId)) {
        dropPendingSend(draftId);
        return setKeyed("progress", draftId, null);
      }
      if (engine === null || account === null)
        throw new Error(m(msg("Sign in to LibraOS on this computer to run threads in the cloud.")));
      sent = { account: target.account, limits: account };
    }
    const choice = useRunOnStore.getState().choices[draftId];
    const leaves = choice?.kind === "cloud" && choice.withoutFiles === pending.place;
    const deps = cloudRunDeps(
      engine ?? source.environmentId,
      source,
      account ?? DEFAULT_CLOUD_LIMITS,
      useComposerDraftStore.getState().getDraftSession(draftId)?.branch ?? null,
      copies ? "copy" : leaves ? "left-behind" : "git",
    );
    await ensureRunOnTarget(
      target,
      (there) =>
        target.kind === "cloud"
          ? ((leaves ? null : workspaceOfCopy(folder, there)) ??
            workspaceLastUsed(target.account, there))
          : null,
      {
        ...deps,
        ...(gateway === null ? {} : { readWorkspaces: companyWorkspaces(deps, gateway) }),
        askAgreement: () => person(),
        askGitHub: (needed) => {
          progress({ step: "github", needed });
          return person(nextGitHubSignIn(engine ?? source.environmentId, needed.workspace));
        },
        checkTerms: async (place) => {
          const stands =
            sent !== null &&
            (await termsStand({ ...sent, place }, deps.readWorkspaces, gateway !== null));
          if (current() && stands) return;
          if (current() && readCompanyCloud().state === "none") askOwnTerms(draftId);
          throw termsChanged();
        },
        // A workspace on its own gateway can list that gateway's models after it answers, and a
        // Send with no model picked, or with one of LibraOS's, needs them (core#2138), as does
        // every Send to the company gateway (core#2179).
        ensureProject: async (environmentId, cloud) => {
          if (copies) progress({ step: "copy" });
          const projectRef = await deps.ensureProject(environmentId, cloud);
          const listed = listsOwnGateway(environmentId);
          if (cloud?.ownGateway !== true && !listed) return projectRef;
          const { send } = pending;
          const picked = send?.picked ?? pickedModel(draftId, null);
          const company = gateway !== null;
          if (!company && picked && !send?.sentTo?.models.some(isLibraosModel)) return projectRef;
          // It has LibraOS models of its own: a build before core#2138 connected it, and it moves
          // to its gateway at its next connect or wake, or the person signed in there.
          if (!listed && hasLibraosGateway(readEnvironmentProviders(environmentId) ?? []))
            return projectRef;
          progress({ step: "models" });
          await waitForOwnGateway(projectRef, company || picked ? "listed" : "default");
          if (!listsOwnGateway(environmentId))
            throw new Error(
              ownGatewayModelsLate(readEnvironment(environmentId)?.label ?? environmentId),
            );
          if (send !== null) await waitForModelsThere(environmentId, sentModels(send, company));
          return projectRef;
        },
        start: (projectRef, used) => {
          if (target.kind === "cloud" && used !== null) writeCloudAccount(target.account, { used });
          if (!current()) return;
          if (draftPlace(draftId) !== pending.place) {
            dropPendingSend(draftId);
            setKeyed("progress", draftId, null);
            return;
          }
          if (cloud) endIfSwitched(pending.signedIn);
          const { send } = pending;
          const edited = send !== null && send.finishWatching() !== "ready";
          const drafts = useComposerDraftStore.getState();
          // A home folder with no repository has no branch to start from. Read from the source:
          // a new project's repository identity can reach this app after the project does.
          const repository =
            (projectRef.environmentId === source.environmentId &&
              projectRef.projectId === source.id) ||
            (!(leaves && inWorkspace(source)) && remoteUrlOf(repositoryProject(source)) !== "");
          const before = drafts.getDraftSession(draftId);
          if (before !== null) carryFanoutSelections(before, projectRef.environmentId);
          drafts.setDraftThreadContext(draftId, {
            projectRef,
            branch: repository ? (drafts.getDraftSession(draftId)?.branch ?? null) : null,
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
          // The model the person sent with goes along, missing there or not (core#2069). Else
          // (edited meanwhile, Retry, or no model at Send) the person's own pick stays in the
          // picker, and with none the machine's own default applies (core#2082), as it does on a
          // workspace on its own gateway, which never runs this computer's default (core#2138).
          const ownDefault =
            send !== null && !send.picked && listsOwnGateway(projectRef.environmentId);
          // On a gateway it goes along as that gateway's own (core#2179).
          const there =
            send === null || edited
              ? null
              : readModelsThere(projectRef.environmentId, sentModels(send, gateway !== null));
          if (send !== null && there !== null && "models" in there)
            setSentModels(draftId, send, there.models);
          else if (send !== null && there !== null && "missing" in there) {
            send.asksAgain = sentModels(send, gateway !== null);
            // A picked one stays chosen, shown as missing; the default there replaces a shown one.
            if (!send.picked) seedDraftModelSelection(draftId, projectRef);
          } else if (send?.selection != null && !edited && !ownDefault)
            drafts.setModelSelection(draftId, send.selection, {
              explicit: true,
              replaceOptions: true,
            });
          else seedDraftModelSelection(draftId, projectRef);
          if (ownDefault && there === null) {
            const seeded = drafts.getComposerDraft(draftId);
            const model = seeded?.activeProvider
              ? seeded.modelSelectionByProvider[seeded.activeProvider]
              : undefined;
            // A gateway with no default there leaves the choice, and the Send, to the person.
            const models = model && ownGatewayDefault(projectRef) !== null ? [model] : [];
            send.sentTo = { choice: null, models };
          }
          setKeyed("targets", draftId, null);
          // On its machine now, wherever that is: a company's default doesn't move it again.
          keepChoice(draftId, hereNow());
          if (send === null) {
            pendingSends.delete(draftId);
            setKeyed("progress", draftId, null);
            return;
          }
          // Watched again from here: moving the draft above is no edit of the person's.
          send.finishWatching = edited ? () => "edited" : watchComposerSendEdits(draftId);
          pending.projectRef = projectRef;
          progress({ step: "send" });
          useRunOnStore.setState({ resend: draftId });
        },
      },
      (step, userCode) => {
        if (cloud && step !== "approve") endIfSwitched(pending.signedIn);
        progress(userCode === undefined ? { step } : { step, userCode });
      },
    );
  } catch (cause) {
    if (!current()) return;
    if (isFolderNotCopied(cause)) return askAboutFiles({ text: cause.message, failed: true });
    // The Send goes: Retry only gets the target ready, and a new Send goes out (core#2082).
    dropPendingSend(draftId);
    if (isProjectElsewhere(cause)) {
      const { environmentId } = source;
      const inDoubt = appAtomRegistry.get(machinesInDoubtAtom).get(environmentId);
      const known = appAtomRegistry.get(cloudMachinesAtom).has(environmentId);
      const workspace = inDoubt?.account ? "anothers" : known && !inDoubt ? "own" : "gone";
      const elsewhere = { place: pending.place, workspace } as const;
      return setKeyed("progress", draftId, { step: "files", elsewhere });
    }
    // Cloud was the default until now: Retry and the next Send ask about their own key, and don't
    // go out from here instead (core#2211).
    if (gateway !== null && isOwnChoice(readCompanyCloud())) setKeyed("targets", draftId, target);
    const step = useRunOnStore.getState().progress[draftId]?.step ?? "workspace";
    setKeyed("progress", draftId, {
      step,
      cloud,
      error: cause instanceof Error ? cause.message : m(msg("An error occurred.")),
    });
  }
}

/** The person closed the question the steps waited for: the message stays in the box, unsent. */
export function stopRunOn(draftId: DraftId) {
  dropPendingSend(draftId);
  setKeyed("progress", draftId, null);
}

/** Not now (false) leaves the steps waiting, with one line on what is missing; true opens it again. */
export function showAgreement(draftId: DraftId, shown: boolean) {
  if (pendingSends.get(draftId)?.agreed)
    setKeyed("progress", draftId, { step: "agreement", ...(shown ? {} : { declined: true }) });
}

/** Engine records the acceptance of the agreement the person was shown; false when it didn't. */
export async function recordAgreement(engine: EnvironmentId, sha256: string): Promise<boolean> {
  const accepted = await runAtomCommand(
    appAtomRegistry,
    agentdEnvironment.acceptEula,
    { environmentId: engine, input: { sha256 } },
    { reportFailure: false },
  );
  if (accepted._tag === "Failure") return false;
  // Set up LibraOS Engine and Settings → Workspaces go by the same acceptance.
  const read = { environmentId: engine, input: {} };
  appAtomRegistry.refresh(agentdEnvironment.status(read));
  appAtomRegistry.refresh(agentdEnvironment.workspaceDefaults(read));
  return true;
}

/**
 * The person's click on the agreement they were shown: Engine records it, then the steps waiting
 * for it go on, once. False when it wasn't recorded, and nothing goes on.
 */
export async function acceptAgreement(
  draftId: DraftId,
  engine: EnvironmentId,
  sha256: string,
): Promise<boolean> {
  if (!(await recordAgreement(engine, sha256))) return false;
  goOn(draftId);
  return true;
}

/** The person did what the steps wait for, or wants them to look again: they go on, once. */
export function goOn(draftId: DraftId) {
  const pending = pendingSends.get(draftId);
  const agreed = pending?.agreed;
  if (!pending || !agreed) return;
  pending.agreed = null;
  pending.unwatchDraft?.();
  if (draftPlace(draftId) === pending.place) agreed();
  else {
    // Moved to another project meanwhile: no workspace is opened for the one it was on.
    dropPendingSend(draftId);
    setKeyed("progress", draftId, null);
  }
}

/** A Send while Retry's steps run: it goes out once they are done, as the first Send does. */
export function holdRunOnSend(draftId: DraftId, send: RunOnSent) {
  const pending = pendingSends.get(draftId);
  if (pending !== undefined && pending.send === null) pending.send = watchSend(draftId, send);
}

/**
 * The draft is on its new machine and the composer can send: the progress line goes. Ready when
 * it may go out now, to `now` (what the composer sends to there); otherwise it waits for another
 * Send: edited, rechosen or moved meanwhile, or its models resolve to others there.
 */
export function finishRunOn(draftId: DraftId, now: SentTo): RunOnEnd {
  const pending = pendingSends.get(draftId);
  const lacksAgent = lacksAgentHere(draftId, now.models);
  pendingSends.delete(draftId);
  useRunOnStore.setState({ resend: null });
  setKeyed("progress", draftId, null);
  const send = pending?.send;
  if (pending?.projectRef == null || send == null) return "edited";
  const unedited = send.finishWatching() === "ready";
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  if (
    !unedited ||
    session?.environmentId !== pending.projectRef.environmentId ||
    session.projectId !== pending.projectRef.projectId ||
    (pending.cloud && signedInChanged(pending.signedIn))
  )
    return "edited";
  const unavailable = pending.cloud && !pending.here ? "unavailable" : "unavailable-there";
  if (send.asksAgain !== undefined) {
    const { environmentId } = pending.projectRef;
    const there = readModelsThere(environmentId, send.asksAgain);
    if (there !== null && "models" in there && modelsKey(there.models) === modelsKey(now.models))
      return modelsLoad(environmentId, now.models) ? unavailable : "ready";
    // An agent that still loads may have it: nothing says yet that the gateway doesn't.
    const loads = gatewayLoads(readEnvironmentProviders(environmentId) ?? []);
    return there !== null && "missing" in there && !loads ? there : unavailable;
  }
  if (lacksAgent) return "unavailable-there";
  if (modelsLoad(pending.projectRef.environmentId, now.models)) return unavailable;
  const { sentTo } = send;
  if (sentTo === null) return "ready";
  if (!Equal.equals(sentTo.choice, now.choice)) return "edited";
  if (modelsKey(sentTo.models) === modelsKey(now.models)) return "ready";
  if (!send.picked && listsOwnGateway(pending.projectRef.environmentId)) return "own-gateway";
  return unavailable;
}
