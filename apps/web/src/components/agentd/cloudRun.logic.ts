import {
  AgentdGitHubRepository,
  type AgentdWorkspace,
  type EnvironmentId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { parseGitRemoteRepository } from "@t3tools/shared/git";
import * as Schema from "effect/Schema";

/** What a new thread runs on when it isn't a machine that has the project yet. */
export type RunOnTarget =
  | { readonly kind: "cloud"; readonly account: string }
  /** A connected machine without the project: the project is cloned there on send. */
  | { readonly kind: "machine"; readonly environmentId: EnvironmentId };

export interface CloudLimits {
  readonly perDay: number;
  readonly perMonth: number;
}

export const DEFAULT_CLOUD_LIMITS: CloudLimits = { perDay: 2, perMonth: 20 };

/** What each LibraOS account confirmed for Cloud, and the workspace it last ran on. */
export const CloudAccounts = Schema.Record(
  Schema.String,
  Schema.Struct({
    perDay: Schema.Number,
    perMonth: Schema.Number,
    workspace: Schema.optionalKey(Schema.String),
  }),
);
export const CLOUD_ACCOUNTS_KEY = "libraos:run-on-cloud:v1";
export const CLOUD_WORKSPACE_NAME = "cloud";

export type CloudRunStep = "workspace" | "open" | "wake" | "connect" | "approve" | "project";

export type CloudWorkspace = Pick<AgentdWorkspace, "name" | "state" | "localKey" | "ownGateway">;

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

/**
 * The one last used for Cloud, else the only one, else one named "cloud". Only a workspace this
 * computer holds the key of can be woken and connected from here.
 */
export function pickCloudWorkspace(
  workspaces: readonly CloudWorkspace[],
  lastUsed: string | null,
): CloudWorkspace | null {
  const reachable = workspaces.filter((workspace) => workspace.localKey);
  return (
    reachable.find((workspace) => workspace.name === lastUsed) ??
    (reachable.length === 1 ? reachable[0] : undefined) ??
    reachable.find((workspace) => workspace.name === CLOUD_WORKSPACE_NAME) ??
    null
  );
}

export interface CloudRunDeps {
  readonly listWorkspaces: () => Promise<readonly CloudWorkspace[]>;
  readonly openWorkspace: (name: string) => Promise<OpenedWorkspace>;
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
  /** Points the draft at the project there and sends it; `workspace` is the Cloud one used. */
  readonly start: (projectRef: ScopedProjectRef, workspace: string | null) => void;
}

/**
 * Does only what is needed for the thread to start on the target: pick, open or wake the
 * workspace, connect it, make sure the project is there, then start. A step that fails throws,
 * after `onStep` named it, and the draft is touched only by `start`, so it stays as typed.
 */
export async function ensureRunOnTarget(
  target: RunOnTarget,
  lastUsed: string | null,
  deps: CloudRunDeps,
  onStep: (step: CloudRunStep, userCode?: string) => void,
): Promise<void> {
  let workspace: string | null = null;
  let checkout: OpenedWorkspace["checkout"] = null;
  let ownGateway = false;
  let environmentId: EnvironmentId;
  if (target.kind === "machine") environmentId = target.environmentId;
  else {
    onStep("workspace");
    let picked = pickCloudWorkspace(await deps.listWorkspaces(), lastUsed);
    if (picked === null) {
      onStep("open");
      ({ workspace: picked, checkout } = await deps.openWorkspace(CLOUD_WORKSPACE_NAME));
    }
    const name = picked.name;
    workspace = name;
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
    workspace === null ? null : { workspace, checkedOut: checkout !== null, ownGateway };
  deps.start(await deps.ensureProject(environmentId, cloud), workspace);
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
