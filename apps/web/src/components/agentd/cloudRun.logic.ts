import {
  AgentdGitHubRepository,
  type AgentdWorkspace,
  type AgentdWorkspaceDefaults,
} from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { withoutRemoteUrlCredentials } from "@t3tools/shared/cloneUrl";
import { parseGitRemoteRepository } from "@t3tools/shared/git";
import * as Schema from "effect/Schema";
import { msg } from "gt-react";

import type { CompanyCloud } from "./companyCloud.logic";

/** What a new thread runs on when it isn't a machine that has the project yet. */
export type RunOnTarget =
  /**
   * `company`: on the company gateway their LibraOS account set up here (core#2155). False: they
   * are on one, and chose what they set on this computer themselves for this chat (core#2211).
   */
  | { readonly kind: "cloud"; readonly account: string; readonly company?: boolean }
  /** A connected machine without the project: the project is cloned there on send. */
  | { readonly kind: "machine"; readonly environmentId: EnvironmentId };

export interface CloudLimits {
  readonly perDay: number;
  readonly perMonth: number;
}

export const DEFAULT_CLOUD_LIMITS: CloudLimits = { perDay: 2, perMonth: 20 };

const CloudAccount = Schema.Struct({
  perDay: Schema.Number,
  perMonth: Schema.Number,
  /** On LibraOS Cloud; a value from before core#2145 can name one on the person's own gateway. */
  workspace: Schema.optionalKey(Schema.String),
  /** On each gateway of the person's own, by its origin. */
  gatewayWorkspaces: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** On a company gateway: what a new chat there starts with (core#2179). */
  model: Schema.optionalKey(ModelSelection),
});
export type CloudAccount = typeof CloudAccount.Type;
/** What each LibraOS account confirmed for Cloud, and the workspaces it last ran on. */
export const CloudAccounts = Schema.Record(Schema.String, CloudAccount);
export const CLOUD_ACCOUNTS_KEY = "libraos:run-on-cloud:v1";
export const CLOUD_WORKSPACE_NAME = "cloud";

/**
 * Whether a project's files get to Cloud: through Git (`go`), or as a copy of a folder without a
 * Git remote (`copy`, core#2185). `stay`: neither, so the chat runs where they are (core#2183).
 * `needsGit`: it is in a Git repository, on a computer without Git to read it (core#2187).
 * `unread`: its server hasn't said yet.
 */
export type CloudFiles = "go" | "copy" | "stay" | "needsGit" | "unread";

export const filesStayThere = (files: CloudFiles) => files === "stay" || files === "needsGit";

/** Where the person put one new chat in Run on, kept with its draft: a company's default yields. */
const RunOnChoice = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("here"),
    /** Chosen while LibraOS models were turned off on this computer; from before, it doesn't count. */
    modelsOff: Schema.optionalKey(Schema.Boolean),
  }),
  /** `withoutFiles`: the machine and project whose files they chose to leave behind. */
  Schema.Struct({
    kind: Schema.Literal("cloud"),
    withoutFiles: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("machine"), environmentId: EnvironmentId }),
]);
export type RunOnChoice = typeof RunOnChoice.Type;
/** By draft. */
export const RunOnChoices = Schema.Record(Schema.String, RunOnChoice);
export type RunOnChoices = typeof RunOnChoices.Type;

/**
 * The person's choice; without one, a chat about files that Cloud can't open stays with them. With
 * LibraOS models turned off on this computer (`modelsOff`) it stays only when they chose that since:
 * its Send then says what of the files can't go (cloud#1043).
 */
export const choiceFor = (
  chosen: RunOnChoice | undefined,
  files: CloudFiles,
  modelsOff = false,
): RunOnChoice | undefined => {
  if (modelsOff) return chosen?.kind === "here" && chosen.modelsOff !== true ? undefined : chosen;
  return chosen ?? (filesStayThere(files) ? { kind: "here" } : undefined);
};

/**
 * What a new chat runs on when it isn't the draft's own machine: what was picked, else Cloud for
 * an account on its company gateway, unless the draft is on Cloud already or was opened in a
 * worktree of its machine (`placed`).
 */
export function runOnTargetOf(input: {
  readonly target: RunOnTarget | undefined;
  readonly choice: RunOnChoice | undefined;
  readonly company: CompanyCloud;
  readonly placed: boolean;
  /** The draft is on this computer, where LibraOS models are turned off. */
  readonly modelsOff?: boolean;
}): RunOnTarget | undefined {
  const { target, choice, company, placed, modelsOff = false } = input;
  if (target?.kind === "machine") return target;
  // The person's own choice keeps chats off the company gateway, until they put one on Cloud, or
  // LibraOS models no longer run here: its Send asks them.
  const asks =
    company.state === "none" && company.ownChoice === true && (target !== undefined || modelsOff);
  if (company.state === "none" && (!asks || target?.company === false)) return target;
  // Cloud, picked before LibraOS named a company gateway, waits for the same answer: whose limits.
  if (target === undefined) {
    if (choice?.kind === "machine") return choice;
    if (choice?.kind === "here" || (choice === undefined && placed)) return undefined;
  }
  return { kind: "cloud", account: company.account, company: true };
}

export type CloudRunStep =
  | "workspace"
  | "agreement"
  | "open"
  | "wake"
  | "connect"
  | "approve"
  | "project";

export type CloudWorkspace = Pick<
  AgentdWorkspace,
  "name" | "state" | "localKey" | "ownGateway" | "unmanaged" | "environmentId" | "connectedWith"
>;

/**
 * Whose a workspace is, by what Engine can manage with the key it holds now, whoever connected it.
 * The signed-in account's own: `gone`, unknown to its gateway; `unready`, no key for it here yet.
 * `unsaid`: another's, or connected before accounts were kept, and Engine couldn't ask.
 */
export function standingOf({
  state,
  unmanaged,
  environmentId,
  connectedWith,
}: Pick<CloudWorkspace, "state" | "unmanaged" | "environmentId" | "connectedWith">):
  | "ours"
  | "others"
  | "gone"
  | "unready"
  | "unsaid" {
  const signedIn = connectedWith?.signedIn;
  if (unmanaged === "missing") return signedIn === true ? "gone" : "others";
  if (unmanaged === "no_key") return signedIn === true ? "unready" : "others";
  if (signedIn === true) return "ours";
  // One that isn't connected as a machine here is asked about by the steps that connect it.
  const connected = signedIn === false || environmentId !== undefined;
  return connected && state === "unreachable" ? "unsaid" : "ours";
}

/** LibraOS Cloud, or a gateway of the person's own; `origin` null when Engine doesn't name it. */
export type WorkspacePlace =
  | { readonly kind: "cloud" }
  | { readonly kind: "gateway"; readonly origin: string | null };

/** Engine's workspaces, and where new ones open now (Settings → Workspaces). */
export interface CloudWorkspaces {
  readonly workspaces: readonly CloudWorkspace[];
  readonly place: WorkspacePlace;
  /** Engine opens none before the person accepts its agreement on this computer. */
  readonly agreementNeeded?: boolean;
}

/**
 * Engine's agreement stands in the way of an open: none accepted here, or an older version. An
 * Engine that asks for no acceptance can still say that none is recorded, which stops nothing.
 */
export const agreementNeeded = (defaults: AgentdWorkspaceDefaults): boolean =>
  defaults.state === "read" && defaults.reason === "eula_not_accepted";

/**
 * Whether Run on offers Cloud with no workspace yet: Engine can open one, or could once the Send
 * had its agreement accepted. Engine names one reason only, so what else stops it is read apart.
 */
export const offersCloud = (defaults: AgentdWorkspaceDefaults): boolean =>
  defaults.state === "read" &&
  (defaults.canOpen ||
    (agreementNeeded(defaults) &&
      defaults.credential !== "none" &&
      (defaults.availableUsd === null || defaults.availableUsd > 0)));

/** Workspaces open with the key of the account before the one signed in now (core#2181). */
export const ACCOUNT_CHANGING = msg(
  "LibraOS Engine still works for the account that was signed in before, so no workspace was opened. Try again in a moment.",
);

/** Engine refused an open for its agreement, as when its defaults named another reason first. */
export class AgreementNeededError extends Schema.TaggedError<AgreementNeededError>()(
  "AgreementNeededError",
  { message: Schema.String },
) {}
const isAgreementNeeded = Schema.is(AgreementNeededError);

/** The workspace can't get the project's code until it has a GitHub sign-in that can open it. */
export class GitHubSignInNeededError extends Schema.TaggedError<GitHubSignInNeededError>()(
  "GitHubSignInNeededError",
  {
    message: Schema.String,
    workspace: Schema.String,
    /** OWNER/REPO. */
    repo: Schema.String,
    /** It is signed in, to an account that can't. */
    noAccess: Schema.Boolean,
  },
) {}
const isGitHubSignInNeeded = Schema.is(GitHubSignInNeededError);

/** Cloud can't get the project's files, and nobody said to go on without them (core#2191). */
export class ProjectElsewhereError extends Schema.TaggedError<ProjectElsewhereError>()(
  "ProjectElsewhereError",
  { message: Schema.String },
) {}
export const isProjectElsewhere = Schema.is(ProjectElsewhereError);

export const originOf = (address: string) => {
  try {
    return new URL(address).origin;
  } catch {
    return address;
  }
};

/**
 * Where new workspaces open now, as Engine decides it. Null when it doesn't say, or names nothing
 * to open one with: a gateway whose key it can't read looks the same as no gateway.
 */
export function workspacePlace(defaults: AgentdWorkspaceDefaults): WorkspacePlace | null {
  if (defaults.state !== "read") return null;
  const { credential, gateway } = defaults;
  // A server from before `provider` says it only by the credential.
  const provider =
    defaults.provider ?? { account: "cloud", key_file: "gateway", none: null }[credential];
  if (provider === "cloud") return { kind: "cloud" };
  if (provider === null || (gateway === null && credential === "none")) return null;
  return { kind: "gateway", origin: gateway === null ? null : originOf(gateway) };
}

/**
 * Whether a workspace is where new ones open now, whosever it is. One on a gateway Engine doesn't
 * name (`origin` null) is on the gateway set now: Engine names it once another one is set, and never
 * sends a key to a gateway a workspace wasn't opened on.
 */
function isAt(place: WorkspacePlace, workspace: CloudWorkspace | undefined): boolean {
  const ownGateway = workspace?.ownGateway;
  if (place.kind === "cloud") return ownGateway === undefined;
  if (ownGateway === undefined) return false;
  const { origin } = ownGateway;
  return origin === null || place.origin === null || originOf(origin) === place.origin;
}

/**
 * Whether this computer's workspace `name` is the person's, and where new ones open now. One Engine
 * doesn't list counts as LibraOS Cloud's: nothing says it is on a gateway.
 */
export const isThere = ({ workspaces, place }: CloudWorkspaces, name: string) => {
  const workspace = workspaces.find((each) => each.localKey && each.name === name);
  return (workspace === undefined || standingOf(workspace) === "ours") && isAt(place, workspace);
};

/** What the person saw as they sent a chat to Cloud: whose it is, where, and what it may spend. */
export interface CloudTerms {
  readonly account: string;
  readonly place: WorkspacePlace;
  readonly limits: CloudLimits;
}

const originAt = (place: WorkspacePlace) => (place.kind === "cloud" ? null : place.origin);

export const sameTerms = (a: CloudTerms, b: CloudTerms) =>
  a.account === b.account &&
  a.place.kind === b.place.kind &&
  originAt(a.place) === originAt(b.place) &&
  a.limits.perDay === b.limits.perDay &&
  a.limits.perMonth === b.limits.perMonth;

/** Whether new workspaces open on that company gateway. One nobody names may be any other. */
export const isCompanyPlace = (place: WorkspacePlace, origin: string | null) =>
  origin !== null && originAt(place) === origin;

/** The workspace the account last used where new ones open now. */
export function lastUsedThere(account: CloudAccount, there: CloudWorkspaces): string | null {
  const { place } = there;
  const own =
    place.kind === "gateway" ? account.gatewayWorkspaces?.[place.origin ?? ""] : undefined;
  const used = [own, account.workspace];
  return used.find((name) => name !== undefined && isThere(there, name)) ?? null;
}

export function withLastUsed(
  account: CloudAccount,
  workspace: string,
  place: WorkspacePlace,
): CloudAccount {
  if (place.kind === "cloud") return { ...account, workspace };
  const gatewayWorkspaces = { ...account.gatewayWorkspaces, [place.origin ?? ""]: workspace };
  return { ...account, gatewayWorkspaces };
}

/** An open's answer: the workspace, and its checkout of the repository when it ran one. */
export interface OpenedWorkspace {
  readonly workspace: CloudWorkspace;
  /** `error` null: the repository is checked out there already. */
  readonly checkout: { readonly error: string | null } | null;
}

/** The Cloud workspace a project goes to, and whether its open already checked it out. */
export interface CloudCheckout {
  readonly workspace: string;
  readonly checkedOut: boolean;
  /** It takes its models from the person's own gateway (core#2138). */
  readonly ownGateway?: boolean;
}

const isRepository = Schema.is(AgentdGitHubRepository);

/** OWNER/REPO of a github.com remote, as a workspace's `checkout` takes it; null for any other. */
export function githubRepositoryOf(remoteUrl: string): string | null {
  const remote = parseGitRemoteRepository(remoteUrl);
  return remote?.host === "github.com" && isRepository(remote.path) ? remote.path : null;
}

export const remoteUrlOf = ({
  repositoryIdentity,
}: Pick<EnvironmentProject, "repositoryIdentity">): string =>
  withoutRemoteUrlCredentials(
    repositoryIdentity?.origin?.remoteUrl ?? repositoryIdentity?.locator.remoteUrl ?? "",
  );

/** Where a workspace's `checkout` puts OWNER/REPO, below its home folder. */
export const checkoutFolder = (repo: string) => `/src/${repo.slice(repo.indexOf("/") + 1)}`;

/**
 * OWNER/REPO of each project this app had a workspace check out, by machine and project: what is
 * left to tell its repository by once that server can't be asked (core#2196).
 */
export const CloudCheckouts = Schema.Record(Schema.String, AgentdGitHubRepository);

/** The project with the GitHub repository it was checked out from. */
export const withRepository = (project: EnvironmentProject, repo: string): EnvironmentProject => ({
  ...project,
  repositoryIdentity: {
    canonicalKey: `github.com/${repo.toLowerCase()}`,
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: `https://github.com/${repo}.git`,
    },
  },
});

/** Only a workspace this computer holds the key of can be woken and connected from here. */
const reachableThere = ({ workspaces, place }: CloudWorkspaces) =>
  workspaces.filter(
    (workspace) => workspace.localKey && standingOf(workspace) === "ours" && isAt(place, workspace),
  );

/**
 * There is none to use, and one that may be theirs after all, or is but can't be used yet: opening
 * another now could leave them with two. One on another service keeps nothing back (core#2188).
 */
export const isUnsaid = (there: CloudWorkspaces): boolean =>
  reachableThere(there).length === 0 &&
  there.workspaces.some(
    (each) =>
      each.localKey && ["unsaid", "unready"].includes(standingOf(each)) && isAt(there.place, each),
  );

/**
 * The name of the workspace Cloud opens: "cloud", else "cloud-2" and so on while one elsewhere, or
 * one this computer can't reach, has the name. A Retry finds the one an earlier try opened by it.
 */
export function cloudWorkspaceName(there: CloudWorkspaces): string {
  const taken = new Set(there.workspaces.map((workspace) => workspace.name));
  for (const { name } of reachableThere(there)) taken.delete(name);
  let name = CLOUD_WORKSPACE_NAME;
  for (let next = 2; taken.has(name); next += 1) name = `${CLOUD_WORKSPACE_NAME}-${next}`;
  return name;
}

/**
 * Among the workspaces where new ones open now (core#2145): the one last used for Cloud, else the
 * only one, else the one named as Cloud names it. Null when Cloud has to open one there.
 */
export function pickCloudWorkspace(
  there: CloudWorkspaces,
  lastUsed: string | null,
): CloudWorkspace | null {
  const reachable = reachableThere(there);
  const named = cloudWorkspaceName(there);
  return (
    reachable.find((workspace) => workspace.name === lastUsed) ??
    (reachable.length === 1 ? reachable[0] : undefined) ??
    reachable.find((workspace) => workspace.name === named) ??
    null
  );
}

export interface UsedWorkspace {
  readonly name: string;
  readonly place: WorkspacePlace;
}

export interface CloudRunDeps {
  /** Throws, with the reason, when either can't be read. */
  readonly readWorkspaces: () => Promise<CloudWorkspaces>;
  /** Throws `AgreementNeededError` when Engine wants its agreement accepted first. */
  readonly openWorkspace: (name: string) => Promise<OpenedWorkspace>;
  /** Done once the person accepted the agreement, and never while they don't. */
  readonly askAgreement: () => Promise<void>;
  /** Done once the workspace is signed in to GitHub, or the person asks to try again. */
  readonly askGitHub: (needed: GitHubSignInNeededError) => Promise<void>;
  /**
   * Before anything is opened or woken: throws `ProjectElsewhereError` when the project's files
   * can't get to that workspace; null for one still to be opened.
   */
  readonly checkProject: (workspace: string | null) => void;
  /** After such a wait: throws when the terms are no longer those of the Send, at `place`. */
  readonly checkTerms: (place: WorkspacePlace) => Promise<void>;
  readonly wakeWorkspace: (name: string) => Promise<CloudWorkspace>;
  /** Connects it as a machine; `onApprove` names the code a browser approval shows. */
  readonly connectMachine: (
    name: string,
    onApprove: (userCode: string) => void,
  ) => Promise<EnvironmentId>;
  /** The project on that machine, brought there at the chosen branch when it isn't yet. */
  readonly ensureProject: (
    environmentId: EnvironmentId,
    cloud: CloudCheckout | null,
  ) => Promise<ScopedProjectRef>;
  /** Points the draft at the project there and sends it; `used` is the Cloud workspace used. */
  readonly start: (projectRef: ScopedProjectRef, used: UsedWorkspace | null) => void;
}

/**
 * Does only what is needed for the thread to start on the target: pick, open or wake the
 * workspace, connect it, make sure the project is there, then start. A step that fails throws,
 * after `onStep` named it, and the draft is touched only by `start`, so it stays as typed.
 */
export async function ensureRunOnTarget(
  target: RunOnTarget,
  lastUsed: (there: CloudWorkspaces) => string | null,
  deps: CloudRunDeps,
  onStep: (step: CloudRunStep, userCode?: string) => void,
): Promise<void> {
  let used: UsedWorkspace | null = null;
  let checkout: OpenedWorkspace["checkout"] = null;
  let ownGateway = false;
  let environmentId: EnvironmentId;
  if (target.kind === "machine") environmentId = target.environmentId;
  else {
    onStep("workspace");
    const there = await deps.readWorkspaces();
    let picked = pickCloudWorkspace(there, lastUsed(there));
    deps.checkProject(picked?.name ?? null);
    if (picked === null) {
      const open = () => {
        onStep("open");
        return deps.openWorkspace(cloudWorkspaceName(there));
      };
      const askThenOpen = async () => {
        onStep("agreement");
        await deps.askAgreement();
        onStep("workspace");
        await deps.checkTerms(there.place);
        return open();
      };
      ({ workspace: picked, checkout } = there.agreementNeeded
        ? await askThenOpen()
        : await open().catch((cause) => {
            if (isAgreementNeeded(cause)) return askThenOpen();
            throw cause;
          }));
    }
    const name = picked.name;
    used = { name, place: there.place };
    ownGateway = picked.ownGateway !== undefined;
    if (picked.state === "saved" || picked.state === "saved_at_limit") {
      onStep("wake");
      await deps.wakeWorkspace(name);
    }
    onStep("connect");
    environmentId = await deps.connectMachine(name, (userCode) => onStep("approve", userCode));
  }
  onStep("project");
  // Retry finds the workspace open and asks for the checkout again.
  if (checkout?.error != null) throw new Error(checkout.error);
  const cloud =
    used === null ? null : { workspace: used.name, checkedOut: checkout !== null, ownGateway };
  let projectRef: ScopedProjectRef;
  try {
    projectRef = await deps.ensureProject(environmentId, cloud);
  } catch (cause) {
    if (used === null || !isGitHubSignInNeeded(cause)) throw cause;
    await deps.askGitHub(cause);
    onStep("workspace");
    await deps.checkTerms(used.place);
    // From the top: the workspace may have been saved during the wait.
    return ensureRunOnTarget(target, lastUsed, deps, onStep);
  }
  deps.start(projectRef, used);
}

/** A project now on the machine, and its folder there when known. */
export interface PlacedProject {
  readonly ref: ScopedProjectRef;
  readonly cwd: string | null;
}

export interface PlaceProjectDeps {
  /** The workspace's own `checkout` into ~/src/REPO; throws with the server's message. */
  readonly checkOut: (workspace: string, repo: string) => Promise<void>;
  /** That checkout as the project on the machine. */
  readonly register: (repo: string) => Promise<PlacedProject>;
  /** Add to another machine's clone. */
  readonly clone: () => Promise<PlacedProject>;
  readonly switchBranch: (cwd: string, branch: string) => Promise<void>;
}

/**
 * Brings a project that isn't on the machine yet. A Cloud workspace checks a GitHub repository
 * out itself (next#611), and a failed checkout stops there rather than cloning a second copy; any
 * other machine or remote clones. Both land on the default branch, so the chosen one comes after.
 */
export async function placeProject(
  cloud: CloudCheckout | null,
  repo: string | null,
  branch: string | null,
  deps: PlaceProjectDeps,
): Promise<ScopedProjectRef> {
  let placed: PlacedProject;
  if (cloud !== null && repo !== null) {
    if (!cloud.checkedOut) await deps.checkOut(cloud.workspace, repo);
    placed = await deps.register(repo);
  } else placed = await deps.clone();
  if (branch !== null && placed.cwd !== null) await deps.switchBranch(placed.cwd, branch);
  return placed.ref;
}
