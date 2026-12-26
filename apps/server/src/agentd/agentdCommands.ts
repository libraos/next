import * as Schema from "effect/Schema";

import {
  handoffRecord,
  attemptRecord,
  offerState,
  releaseRecord,
  reserveRecord,
  submissionMarker,
} from "./agentdCloudSubmissions.ts";
import { agentdSshHostOfTarget } from "@t3tools/contracts";
import type {
  AgentdCloudTaskInput,
  AgentdConnectAgentInput,
  AgentdPermissionMode,
  AgentdStartTaskInput,
  AgentdWorkerTool,
  CustomGatewayFormat,
} from "@t3tools/contracts";

// Every agentd command the server runs, as a fixed argument list. Client text reaches one only as a
// validated id, path, URL or task field, never as a flag; the joinTeam ticket goes on stdin.

const HANDOFF_ID = /^hof-[0-9a-f]{6,32}$/;
const APPROVAL_ID = /^apr-[0-9a-f]{6,32}$/;
const TICKET = /^adt_[A-Za-z0-9_-]{16,200}$/;

export class AgentdArgumentError extends Schema.TaggedError<AgentdArgumentError>()(
  "AgentdArgumentError",
  { message: Schema.String },
) {}

/** What a run of agentd fails with when it gave no answer at all: asking again may get one. */
export const NO_ANSWER = {
  timedOut: "LibraOS Engine did not answer in time.",
  unreadable: "LibraOS Engine could not be read.",
} as const;

export const gaveNoAnswer = (message: string) =>
  message === NO_ANSWER.timedOut || message === NO_ANSWER.unreadable;

function handoffId(value: string): string {
  if (!HANDOFF_ID.test(value))
    throw new AgentdArgumentError({ message: "not a LibraOS Engine task id" });
  return value;
}

function sequence(value: number): string {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new AgentdArgumentError({ message: "not a progress sequence number" });
  return String(value);
}

function approvalId(value: string): string {
  if (!APPROVAL_ID.test(value))
    throw new AgentdArgumentError({ message: "not a LibraOS Engine approval id" });
  return value;
}

// agentd would read a leading dash as one of its own flags.
function text(name: string, value: string): string {
  if (value.trim() === "" || value.includes("\0")) {
    throw new AgentdArgumentError({ message: `${name} is empty or has a NUL` });
  }
  if (value.trimStart().startsWith("-")) {
    throw new AgentdArgumentError({ message: `${name} cannot start with "-"` });
  }
  return value;
}

const SCHEDULE_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function scheduleName(value: string): string {
  if (!SCHEDULE_NAME.test(value))
    throw new AgentdArgumentError({ message: "not a LibraOS Engine automation name" });
  return value;
}

function scheduleDigest(value: string): string {
  if (!/^[0-9a-f]{6,64}$/.test(value))
    throw new AgentdArgumentError({ message: "not a LibraOS Engine automation digest" });
  return value;
}

const APP_SESSION = "agentd-new";

/** `--to ssh:NAME`, the name held to Engine's rule so nothing else reaches the flag. */
function sshTarget(value: string): string {
  const name = agentdSshHostOfTarget(value);
  if (name === null)
    throw new AgentdArgumentError({ message: "not an SSH host of LibraOS Engine" });
  return `ssh:${name}`;
}

const AGE_RECIPIENT = /^age1[02-9ac-hj-np-z]{58}$/;

function backupRecipient(value: string): string {
  if (!AGE_RECIPIENT.test(value)) {
    throw new AgentdArgumentError({ message: "not an age public key (age1...)" });
  }
  return value;
}

function absolute(value: string): string {
  if (!/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(value) || value.includes("\0")) {
    throw new AgentdArgumentError({ message: "not an absolute path" });
  }
  return value;
}

/** An agentd server's address: http(s) with a host, normalized so agentd cannot read it as a flag. */
function agentdServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new AgentdArgumentError({
      message: "the server address must be an http:// or https:// URL",
    });
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
    throw new AgentdArgumentError({
      message: "the server address must be an http:// or https:// URL",
    });
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

/** A service address: https, or http to loopback, with no credentials, query or fragment. */
export function isServiceUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  const loopback = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(url.hostname);
  return (
    (url.protocol === "https:" || (url.protocol === "http:" && loopback)) &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === ""
  );
}

function workspaceUrl(value: string): string {
  if (!isServiceUrl(value)) {
    throw new AgentdArgumentError({ message: "the workspace address must be an https:// URL" });
  }
  return value;
}

/** A Job API URL as `cloud setup` reported it: https, or http to loopback, with no query. */
function jobApiUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new AgentdArgumentError({ message: "the Job API address must be a URL" });
  }
  const loopback = /^(?:localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(url.hostname);
  if (
    !(url.protocol === "https:" || (url.protocol === "http:" && loopback)) ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new AgentdArgumentError({ message: "the Job API address must be an https:// URL" });
  }
  return value;
}

export function agentdTicket(value: string): string {
  const ticket = value.trim();
  if (!TICKET.test(ticket)) {
    throw new AgentdArgumentError({
      message: "that is not a LibraOS Engine ticket (one starts adt_)",
    });
  }
  return ticket;
}

// A subscription job names its plan's file only when one is chosen; else agentd reads its config.
function subscriptionFile(cloud: AgentdCloudTaskInput["cloud"]): ReadonlyArray<string> {
  if (cloud.modelAccess !== "subscription") return [];
  if (cloud.plan === "codex")
    return cloud.codexAuthFile === undefined
      ? []
      : ["--codex-auth-file", text("ChatGPT auth file", cloud.codexAuthFile)];
  return cloud.claudeTokenFile === undefined
    ? []
    : ["--claude-token-file", text("Claude token file", cloud.claudeTokenFile)];
}

/** A custom gateway a byok cloud job runs on: its base URL and format, and the file of its key. */
export interface AgentdCloudEndpoint {
  readonly url: string;
  readonly format: CustomGatewayFormat;
  readonly keyFile: string;
}

// The gateway takes the place of the official key files: Engine refuses both on one job.
function modelCredential(
  cloud: AgentdCloudTaskInput["cloud"],
  endpoint: AgentdCloudEndpoint | null,
): ReadonlyArray<string> {
  if (cloud.modelAccess !== "byok") return [];
  if (endpoint !== null)
    return [
      "--model-endpoint",
      text("gateway URL", endpoint.url),
      "--model-format",
      endpoint.format,
      "--model-key-file",
      text("gateway key file", endpoint.keyFile),
    ];
  return [
    ...(cloud.anthropicKeyFile === undefined
      ? []
      : ["--anthropic-key-file", text("Anthropic key file", cloud.anthropicKeyFile)]),
    ...(cloud.openaiKeyFile === undefined
      ? []
      : ["--openai-key-file", text("OpenAI key file", cloud.openaiKeyFile)]),
  ];
}

export const HANDOFF_PAGE_SIZE = 20;

export const agentdArgs = {
  version: () => ["version"],
  doctor: () => ["doctor", "--json"],
  /** Reads only and sends nothing; each log is one of the app's own files. */
  selfcheckLocal: (since: string, logs: ReadonlyArray<string>) => [
    "selfcheck",
    "--local",
    "--json",
    "--since",
    /^\d{1,3}[dhm]$/.test(since) ? since : "7d",
    ...logs.flatMap((log) => ["--log", absolute(log)]),
  ],
  /** The self-check report the person chose to send, as feedback with this install's credential. */
  selfcheckSend: (report: string) => ["feedback", "--category", "bug", text("report", report)],
  defaultWorker: () => ["config", "get", "dispatch.default_tool"],
  maxWorkers: () => ["config", "get", "dispatch.max_workers"],
  setMaxWorkers: (max: number) => ["config", "set", "dispatch.max_workers", String(max)],
  configHelp: () => ["config", "--help"],
  workerModel: (tool: AgentdWorkerTool) => ["config", "get", `dispatch.${tool}_model`],
  /** `url` "" clears the gateway and its key file. */
  setWorkerGateway: (tool: AgentdWorkerTool, url: string, keyFile: string | null) => [
    "config",
    "set",
    `dispatch.${tool}_base_url`,
    url === "" ? "" : agentdServerUrl(url),
    ...(keyFile === null ? [] : ["--key-file", text("key file", keyFile)]),
  ],
  setWorkerModel: (tool: AgentdWorkerTool, model: string) => [
    "config",
    "set",
    `dispatch.${tool}_model`,
    model === "" ? "" : text("model", model),
  ],
  budgetPrices: () => ["config", "get", "budget.prices"],
  list: () => ["handoff", "list", "--limit", String(HANDOFF_PAGE_SIZE), "--json"],
  listOffered: (viewer: string | null) => [
    "handoff",
    "list",
    "--state",
    "offered",
    "--limit",
    String(HANDOFF_PAGE_SIZE),
    ...(viewer === null ? [] : ["--user", text("user", viewer)]),
    "--json",
  ],
  show: (id: string) => ["handoff", "show", handoffId(id), "--json"],
  progress: (id: string, after: number) => [
    "handoff",
    "progress",
    handoffId(id),
    "--after",
    sequence(after),
    "--json",
  ],
  approvals: () => ["approval", "list", "--state", "pending", "--json"],
  // Never --force: a person's click is held to agentd's rules on who answers, as at a terminal.
  answerApproval: (id: string, approve: boolean, note?: string) => [
    "approval",
    "answer",
    approvalId(id),
    approve ? "--approve" : "--reject",
    ...(note === undefined || note.trim() === "" ? [] : ["--note", text("note", note.trim())]),
  ],
  inbox: () => ["inbox", "list", "--mine", "--json"],
  users: () => ["user", "list", "--json"],
  nodes: () => ["server", "nodes", "--json"],
  who: (target: string) => ["who", text("target", target), "--json"],
  sshHosts: () => ["env", "list", "--json"],
  // agentd refuses a cancel with no session; the app's own is the sender of what it started, and
  // its person (or an owner) may cancel any other.
  cancel: (id: string, reason: string) => [
    "handoff",
    "done",
    handoffId(id),
    "--cancel",
    "--reason",
    text("reason", reason),
    "--session",
    APP_SESSION,
  ],
  // Reruns the task's own check without closing it; agentd lets the sender or an owner.
  recheck: (id: string) => ["handoff", "recheck", handoffId(id)],
  // `new` only offers: dispatch gives the worker its own worktree instead of the person's checkout.
  new: (input: AgentdStartTaskInput) => [
    "new",
    text("goal", input.goal),
    ...input.accept.flatMap((line, i) => ["--accept", text(`acceptance line ${i + 1}`, line)]),
    ...(input.check === null ? ["--no-check"] : ["--verify", text("check", input.check)]),
    ...(input.issue === null ? [] : ["--issue", input.issue]),
    "--worker",
    input.worker,
    "--budget",
    input.budget,
    "--cwd",
    input.cwd,
    // On an SSH host Engine routes nothing elsewhere; dispatch then starts it there.
    ...(input.target === undefined ? [] : ["--to", sshTarget(input.target)]),
    "--no-start",
  ],
  // No --where: the account's "Run tasks on" (or this machine's [cloud] route) decides, and with no
  // --no-start Engine routes it, starting a local worker itself when it stays here.
  newRouted: (input: AgentdStartTaskInput) => [
    "new",
    text("goal", input.goal),
    ...input.accept.flatMap((line, i) => ["--accept", text(`acceptance line ${i + 1}`, line)]),
    ...(input.check === null ? ["--no-check"] : ["--verify", text("check", input.check)]),
    ...(input.issue === null ? [] : ["--issue", input.issue]),
    "--worker",
    input.worker,
    "--budget",
    input.budget,
    "--cwd",
    input.cwd,
    ...(input.push === true ? ["--push"] : []),
    // A retry with the key answers the first task: never a second worker, push or cloud job.
    ...(input.idem === undefined ? [] : ["--idem", input.idem]),
  ],
  newHelp: () => ["new", "--help"],
  // Engine finds the workspace's checkout of the repository and starts the task's worker there.
  newInWorkspace: (input: AgentdStartTaskInput & { readonly workspace: string }) => [
    "workspace",
    "new",
    text("workspace", input.workspace),
    ...(input.repository === undefined ? [] : ["--repo", text("repository", input.repository)]),
    text("goal", input.goal),
    ...input.accept.flatMap((line, i) => ["--accept", text(`acceptance line ${i + 1}`, line)]),
    ...(input.check === null ? ["--no-check"] : ["--verify", text("check", input.check)]),
    ...(input.issue === null ? [] : ["--issue", input.issue]),
    "--worker",
    input.worker,
    "--budget",
    input.budget,
    ...(input.idem === undefined ? [] : ["--idem", input.idem]),
    "--json",
  ],
  // A new local task from an automatic cloud task's branch, in the checkout it was offered from.
  continueLocal: (id: string) => [
    "handoff",
    "continue",
    handoffId(id),
    "--where",
    "local",
    "--session",
    APP_SESSION,
    "--json",
  ],
  setCloudModelSource: (source: "console" | "subscription" | "byok") => [
    "config",
    "set",
    "cloud.model_access",
    source === "subscription" || source === "byok" ? source : "console",
  ],
  // agentd checks the file (its owner, mode and what it holds) before it points at it.
  setCloudPlanFile: (plan: "claude" | "codex", file: string) => [
    "config",
    "set",
    plan === "codex" ? "cloud.codex_auth_file" : "cloud.claude_token_file",
    absolute(file),
  ],
  // force starts past an open task holding the directory or issue, after the person chose to.
  dispatch: (id: string, worker: AgentdWorkerTool, force: boolean, queuedCwd?: string) => [
    "handoff",
    "dispatch",
    handoffId(id),
    "--tool",
    worker,
    ...(force ? ["--force"] : []),
    ...(queuedCwd === undefined ? [] : ["--cwd", absolute(queuedCwd), "--session", APP_SESSION]),
  ],
  // Worker providers: read here; bind, approve, cancel and revoke are an owner's in Settings.
  providerStatus: () => ["provider", "status", "--json"],
  connectAgent: (input: AgentdConnectAgentInput) => [
    "connect",
    input.agent,
    ...(input.dryRun ? ["--dry-run"] : []),
  ],
  joinTeam: (server: string) => [
    "connect",
    "--server",
    agentdServerUrl(server),
    "--ticket-file",
    "-",
  ],
  // The public key only: the private key never leaves the device that asked.
  backupCreate: (output: string, recipient: string) => [
    "backup",
    "create",
    "-o",
    absolute(output),
    "--recipient",
    backupRecipient(recipient),
    "--json",
  ],
  cloudHelp: () => ["handoff", "offer", "--help"],
  cloudBalance: () => ["cloud", "balance", "--json"],
  cloudCommands: () => ["help", "cloud"],
  cloudGitHubStatus: () => ["cloud", "github", "status", "--json"],
  cloudGitHubAccess: (repository: string) => ["cloud", "github", "access", repository, "--json"],
  // Flags before the query: Go's flag parsing stops at the first argument that isn't one.
  cloudRepos: (query: string) => ["cloud", "repos", "--json", ...(query === "" ? [] : [query])],
  cloudEstimate: (tool: "claude" | "codex") => ["cloud", "estimate", "--tool", tool, "--json"],
  cloudGitHubConnect: () => ["cloud", "github", "connect", "--json", "--no-browser"],
  // The Job API setup would send the key to; reads no key and writes nothing.
  cloudSetupTarget: () => ["cloud", "setup", "--dry-run", "--json"],
  // The account key goes on stdin only, to the Job API the user was shown.
  cloudConfigure: (url: string) => [
    "cloud",
    "setup",
    "--url",
    jobApiUrl(url),
    "--key-file",
    "-",
    "--json",
  ],
  // The per-plan credential report; older agentd answers the config keys below.
  cloudSubscription: () => ["cloud", "subscription", "--json"],
  configGet: (
    key:
      | "cloud.claude_token_file"
      | "cloud.claude_token_expires_about"
      | "cloud.codex_auth_file"
      | "cloud.model_access"
      | "dispatch.permission_mode"
      | "dispatch.permission_mode_roles"
      | "dispatch.permission_mode_repos",
  ) => ["config", "get", key, "--json"],
  // The value is fixed: the app may only lower the mode; raising is an owner's at a terminal.
  lowerPermissionMode: () => ["config", "set", "dispatch.permission_mode", "guarded"],
  estimate: (type: "small" | "feature" | "complex" | "implement") => [
    "handoff",
    "estimate",
    "--type",
    type,
    "--json",
  ],
  appSession: (cwd: string) => [
    "session",
    "join",
    "--id",
    APP_SESSION,
    "--tool",
    "other",
    "--label",
    "agentd new",
    "--wake",
    "pull",
    "--cwd",
    text("working directory", cwd),
  ],
  cloudSync: () => ["cloud", "sync"],
  // The hosted knowledge base. agentd sends the key from its own key file: neither the key nor its
  // file is on the line. --yes stands for agentd's question, which the person answered in the app.
  knowledgeConnect: (url: string | null, dryRun: boolean) => [
    "cloud",
    "connect",
    ...(url === null ? [] : ["--url", workspaceUrl(url)]),
    dryRun ? "--dry-run" : "--yes",
  ],
  // agentd asks about the uploaded copy only at a terminal, so the app always says which.
  knowledgeDisconnect: (deleteCopy: boolean) => [
    "cloud",
    "disconnect",
    deleteCopy ? "--delete" : "--keep",
  ],
  submissionPins: (session: string) => ["pin", "list", "--session", session, "--json"],
  reserveSubmission: (
    session: string,
    id: string,
    after: string | null,
    fingerprint: string,
    nonce: string,
  ) => ["pin", "add", reserveRecord(id, after, fingerprint, nonce), "--session", session, "--json"],
  rememberSubmission: (session: string, id: string, handoff: string) => [
    "pin",
    "add",
    handoffRecord(id, handoff),
    "--session",
    session,
    "--json",
  ],
  attemptSubmission: (session: string, id: string, fingerprint: string, nonce: string) => [
    "pin",
    "add",
    attemptRecord(id, fingerprint, nonce),
    "--session",
    session,
    "--json",
  ],
  releaseSubmission: (session: string, id: string, nonce: string) => [
    "pin",
    "add",
    releaseRecord(id, nonce),
    "--session",
    session,
    "--json",
  ],
  findSubmission: (id: string) => [
    "find",
    `"${submissionMarker(id)}"`,
    "--kind",
    "handoff",
    "--json",
  ],
  cloudOffer: (
    input: AgentdCloudTaskInput,
    project: string,
    submission: string,
    fingerprint: string,
    endpoint: AgentdCloudEndpoint | null = null,
  ) => [
    "handoff",
    "offer",
    "--cloud",
    "--idem",
    submission,
    "--state",
    offerState(submission, fingerprint),
    "--to",
    "any",
    "--session",
    APP_SESSION,
    "--budget",
    input.cloud.budget,
    "--model-access",
    input.cloud.modelAccess,
    ...modelCredential(input.cloud, endpoint),
    ...subscriptionFile(input.cloud),
    "--project",
    project,
    "--goal",
    text("goal", input.goal),
    ...input.accept.flatMap((line, index) => [
      "--accept",
      text(`acceptance line ${index + 1}`, line),
    ]),
    ...(input.check === null ? ["--no-check"] : ["--check", text("check", input.check)]),
    "--json",
  ],
  schedules: () => ["schedule", "list", "--json"],
  schedulesBare: () => ["schedule", "list"],
  scheduleHelp: () => ["schedule", "--help"],
  // No --force or session: Engine holds a person's click to its rules on who enables, as at a
  // terminal, and refuses enable and run to an agent session.
  // `--digest` pins enable to the definition the person read (libraos/core#1999).
  scheduleAction: (
    action: "enable" | "disable" | "run" | "remove",
    name: string,
    which: {
      readonly repo?: string | undefined;
      readonly source?: "file" | "engine" | undefined;
      readonly digest?: string | undefined;
    },
  ) => [
    "schedule",
    action,
    scheduleName(name),
    ...(which.repo === undefined ? [] : ["--repo", absolute(which.repo)]),
    ...(which.source === undefined ? [] : ["--source", which.source]),
    ...((action !== "enable" && action !== "remove") || which.digest === undefined
      ? []
      : ["--digest", scheduleDigest(which.digest)]),
  ],
  enrolWorker: (server: string) => [
    "worker",
    "--server",
    agentdServerUrl(server),
    "--ticket-file",
    "-",
  ],
  foreground: (minutes: number) => ["worker", "foreground", "on", "--for", `${minutes}m`],
  eula: () => ["eula"],
  // The record `init --accept-eula` writes, for the text with this digest and with nothing set up.
  acceptEula: (sha256: string) => ["eula", "--accept", sha256],
  initHelp: () => ["init", "--help"],
  // Run in the home folder, so init registers no repository; each flag once agentd has it.
  init: (acceptFlag: boolean, permissionMode: AgentdPermissionMode | null = null) => [
    "init",
    "--route",
    "on",
    ...(acceptFlag ? ["--accept-eula"] : []),
    ...(permissionMode === null ? [] : ["--permission-mode", permissionMode]),
  ],
} as const;
