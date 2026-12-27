// One-line reasons for Cloud Workers refusals and failed jobs, from agentd's own wording. Each
// pattern is anchored to a phrase agentd prints, so a path or project name that happens to contain
// "byok", "cloud-key" or "[cloud]" is not read as a setup or credential problem.

import {
  AgentdCloudGitHubRefusal,
  AgentdCommandError,
  chmodPrivateCommand,
} from "@t3tools/contracts/agentd";
import { libraosModelUseOnGatewayMessage } from "@t3tools/contracts/libraosGateway";
import * as Schema from "effect/Schema";

const isCommandError = Schema.is(AgentdCommandError);
const isGitHubRefusal = Schema.is(AgentdCloudGitHubRefusal);
const githubRefusalJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ reason: AgentdCloudGitHubRefusal })),
);

export type CloudProblem = "setup" | "credit" | "repository";

export const CLOUD_REASONS = {
  setup: "Cloud Workers aren’t set up. Check the cloud configuration and account key file.",
  credit: "There is not enough LibraOS credit for this dollar cap.",
  repository: "The repository owner must install the Cloud Workers GitHub App on this repository.",
  keyFile:
    "LibraOS Engine couldn’t use the provider key files. Check their paths, contents and permissions.",
  privateFile: "Choose a credential file that only your account can access.",
  subscriptionUnavailable:
    "Running on your Claude subscription isn’t available yet. Use LibraOS or your API key.",
  subscriptionSignIn: "Your Claude subscription sign-in isn’t valid. Set it up again.",
  subscriptionLimit:
    "Your Claude plan reached its usage limit. Wait for it to reset before trying again.",
  subscriptionToken:
    "Your Claude subscription isn’t set up. Run claude setup-token in a terminal and save the token in a private file.",
  subscriptionTokenFormat:
    "Your Claude token file doesn’t hold a token from claude setup-token. Run claude setup-token in a terminal and save the token alone in the file.",
  chatgptUnavailable:
    "Running on your ChatGPT plan isn’t available yet. Use LibraOS or your API key.",
  chatgptSignIn: "Your ChatGPT sign-in for Codex isn’t valid. Run codex login again.",
  chatgptLimit:
    "Your ChatGPT plan reached its usage limit. Wait for it to reset before trying again.",
  chatgptAuth: "Your ChatGPT plan isn’t set up for Codex. Run codex login in a terminal.",
  pickPlan: "Both a Claude and a ChatGPT plan are set up. Choose the plan for this task.",
  teamServer: "Submit cloud tasks from a local LibraOS Engine session, not through a team server.",
  endpoint:
    "LibraOS Engine couldn’t send this task to your gateway. Check the gateway’s URL and key in Providers, or run the task on this computer.",
  gatewayUnavailable:
    "LibraOS model access couldn’t reach the model provider. This isn’t your key, account or code. Try again later, or run the task on your own subscription or API key.",
  providerSignIn:
    "The cloud worker could not sign in to the model provider. Check your model access before trying again.",
  checkFiles:
    "The cloud task changed files used by its check. Review the branch before trying again.",
  check: "The changes did not pass the check.",
  environment: "The cloud worker lost its environment. You can try the task again.",
  time: "The cloud worker ran out of time.",
  push: "The cloud worker could not save its branch to GitHub.",
  submit: "LibraOS Engine couldn’t submit this task to Cloud Workers.",
  planLimit:
    "Your plan’s Cloud Workers allowance is used up. Upgrade, or buy credits and turn on Use credits after the plan limit.",
  pastDue: "Your plan’s payment is past due. Update it in LibraOS to use Cloud Workers.",
  cloudBusy:
    "Cloud Workers are busy right now. Try again shortly, or run the task on this machine.",
  accountBusy:
    "All the cloud tasks your plan runs at once are running. Wait for one to finish, or run this task on this machine.",
  companyGateway: "Model use for your team is on your company gateway.",
} as const;

const STATE_REASONS: Readonly<Record<string, string>> = {
  failed: "The cloud worker could not finish the task.",
  failed_verification: CLOUD_REASONS.check,
  budget_exceeded: "The task reached its spending limit.",
  settlement_conflict: "Cloud billing could not confirm the final cost.",
  cancelled: "The task was cancelled.",
};

const githubReasons = {
  not_connected: "Connect GitHub to run this task in Cloud Workers.",
  token_revoked: "Reconnect GitHub to run this task in Cloud Workers.",
  no_push: "Your connected GitHub account needs push access to this repository.",
  not_found: "Cloud Workers couldn’t find this repository with your connected GitHub account.",
  app_not_installed: CLOUD_REASONS.repository,
} satisfies Record<AgentdCloudGitHubRefusal, string>;

export function cloudGitHubRefusal(message: string): AgentdCloudGitHubRefusal | null {
  if (message.trimStart().startsWith("{")) {
    const json = githubRefusalJson(message);
    if (json._tag === "Some") return json.value.reason;
  }
  const code =
    /^[ \t]*(?:(?:error|handoff offer|cloud(?: offer| github(?: access)?)?|repository_not_authorized):[ \t]*)*(?:github_)?(not_connected|token_revoked|no_push|not_found|app_not_installed)(?=:|\s|$)/im
      .exec(message)?.[1]
      ?.toLowerCase();
  return isGitHubRefusal(code) ? code : null;
}

export function cloudSetupProblem(message: string): CloudProblem | null {
  if (
    /GitHub App is not installed|github[ _-]app.*(?:not installed|not configured)|repo(?:sitory)?[ _]not[ _]allowed|\bno repository access\b/i.test(
      message,
    )
  )
    return "repository";
  if (
    /set \[cloud\] url|needs \[cloud\] url|\[cloud\] url is missing|cloud workers are not set up|cloud_not_configured|agentd access revoked|cloud\.key_file\b.*(?:no such file|not found|does not exist|missing|failed to read|cannot be read)|\[cloud\] key_file\b.*(?:no such file|not found|does not exist|missing|failed to read|cannot be read)/i.test(
      message,
    )
  )
    return "setup";
  if (/insufficient[ _]credit|\bno_credit\b/i.test(message)) return "credit";
  return null;
}

/**
 * The Job API refused the installed account key itself: 401 "unknown key", Console's
 * invalid_account_key. Not its other 401s (a host clock outside the window, a bad signature).
 */
export function cloudKeyRejected(message: string): boolean {
  return /\b401 unknown key\b|\binvalid_account_key\b/i.test(message);
}

// Console's hold refusals and the Job API's busy answers, by the code Engine leads the park with.
export function routeRefusalReason(message: string): string | null {
  // A team on its company gateway (402 model_use_on_gateway, reason company_gateway): Cloud's own
  // words, never Engine's fix to buy credits or raise the plan, which pays for no job here.
  if (/\b(?:model_use_on_gateway|company_gateway)\b/.test(message))
    return libraosModelUseOnGatewayMessage(message) ?? CLOUD_REASONS.companyGateway;
  if (/\b(?:plan_limit_reached|allowance_exhausted)\b/.test(message))
    return CLOUD_REASONS.planLimit;
  if (/\bplan_past_due\b/.test(message)) return CLOUD_REASONS.pastDue;
  if (/\baccount_busy\b/.test(message)) return CLOUD_REASONS.accountBusy;
  if (/\bcloud_busy\b/.test(message)) return CLOUD_REASONS.cloudBusy;
  return null;
}

// Engine's refusals of a gateway as a job's endpoint, made at offer before any job exists. Not
// "Your model endpoint (ORIGIN)", which names the endpoint in a running job's failure.
const ENDPOINT_REFUSAL =
  /\bmodel_endpoint\b|\bmodel endpoint \S+ (?:is refused|does not resolve|could not be resolved)|\bthe model key file (?:must|holds)|\ba byok endpoint needs\b|\bthe endpoint's key \(or a piece of it\)/i;

function endpointReason(message: string): string | null {
  if (!ENDPOINT_REFUSAL.test(message)) return null;
  const refused = /model endpoint (https:\/\/\S+) is refused: (.+?)\. A cloud job/i.exec(message);
  if (refused !== null)
    return `Cloud Workers can’t reach your gateway at ${refused[1]}: ${refused[2]}. Run the task on this computer.`;
  const unresolved = /model endpoint (https:\/\/\S+) does not resolve/i.exec(message);
  if (unresolved !== null)
    return `Your gateway at ${unresolved[1]} doesn’t resolve to an address, so Cloud Workers can’t reach it. Check its URL in Providers.`;
  return CLOUD_REASONS.endpoint;
}

// The LibraOS gateway's answer when it holds no usable credential for the provider (libraos/next#287).
const GATEWAY_UNAVAILABLE = /\b503 auth_unavailable\b|\bno auth available\b/i;

/** A specific reason for agentd's message, or null when it names nothing this app recognises. */
export function cloudReason(message: string): string | null {
  const github = cloudGitHubRefusal(message);
  if (github !== null) return githubReasons[github];
  // Before the sign-in patterns: the gateway's message quotes its own upstream 401 and tokens.
  if (GATEWAY_UNAVAILABLE.test(message)) return CLOUD_REASONS.gatewayUnavailable;
  const route = routeRefusalReason(message);
  if (route !== null) return route;
  const setup = cloudSetupProblem(message);
  if (setup !== null) return CLOUD_REASONS[setup];
  if (/can be read or written by others|belongs to another user/i.test(message))
    return sharedFileReason(message);
  const endpoint = endpointReason(message);
  if (endpoint !== null) return endpoint;
  const chatgpt = chatgptReason(message);
  if (chatgpt !== null) return chatgpt;
  if (/must hold the token from claude setup-token/i.test(message))
    return CLOUD_REASONS.subscriptionTokenFormat;
  if (/subscription needs your Claude token|needs cloud\.claude_token_file/i.test(message))
    return CLOUD_REASONS.subscriptionToken;
  if (
    /OAuth access token is invalid|could not sign in with your Claude subscription|subscription sign-?in/i.test(
      message,
    ) ||
    (/\b(?:OAuth|authentication_error)\b/i.test(message) && /\b401\b/.test(message))
  )
    return CLOUD_REASONS.subscriptionSignIn;
  if (/subscription.*(?:not enabled|turned off|disabled|not available)/i.test(message))
    return CLOUD_REASONS.subscriptionUnavailable;
  if (/subscription.*(?:usage limit|rate limit)|usage limit was reached/i.test(message))
    return CLOUD_REASONS.subscriptionLimit;
  if (/not offered through an agentd server|through a team server/i.test(message))
    return CLOUD_REASONS.teamServer;
  if (
    /byok needs at least one provider key|cloud\.(?:anthropic|openai)_key_file\b.*(?:cannot be read|is not a regular file|must hold the key)/i.test(
      message,
    )
  )
    return CLOUD_REASONS.keyFile;
  if (
    /could not sign in|authentication failed|invalid (?:token|api key)|credential.*(?:expired|rejected)/i.test(
      message,
    )
  )
    return CLOUD_REASONS.providerSignIn;
  if (/branch changed files its check runs/i.test(message)) return CLOUD_REASONS.checkFiles;
  if (/check exited|verification failed/i.test(message)) return CLOUD_REASONS.check;
  if (/\brunner\b|environment.*(?:start|stopped)|infrastructure/i.test(message))
    return CLOUD_REASONS.environment;
  if (/timed? ?out|time limit|ran past/i.test(message)) return CLOUD_REASONS.time;
  if (/push.*(?:failed|refused)|could not push/i.test(message)) return CLOUD_REASONS.push;
  return null;
}

// agentd names a shared key file as "SETTING PATH can be read or written by others (mode 644)".
const SHARED_FILE =
  /(?:^|\s)(?:[\w.]+_file|--[\w-]+-file)\s+(\S(?:.*?\S)?)\s+(can be read or written by others|belongs to another user)/i;

/** The user's own key file agentd refused because others can read it; null for any other refusal. */
export function openKeyFile(message: string): string | null {
  const found = SHARED_FILE.exec(message);
  return found?.[2]?.toLowerCase().startsWith("can") ? (found[1] ?? null) : null;
}

function sharedFileReason(message: string): string {
  const found = SHARED_FILE.exec(message);
  const path = found?.[1];
  if (path === undefined) return CLOUD_REASONS.privateFile;
  return found?.[2]?.toLowerCase().startsWith("can")
    ? `${path} can be read by other users. Run ${chmodPrivateCommand(path)}, then try again.`
    : `${path} belongs to another user. Copy it to a file of your own, run chmod 600 on that copy, then choose it.`;
}

// Codex on a ChatGPT plan: agentd names ChatGPT, codex_auth_file or codex login in each refusal.
function chatgptReason(message: string): string | null {
  if (
    /claude_token_file\b.*codex_auth_file\b|codex_auth_file\b.*claude_token_file\b/i.test(message)
  )
    return CLOUD_REASONS.pickPlan;
  // Not "codex" alone: a BYOK job runs Codex on an API key, and its failures are the provider's.
  if (!/chatgpt|codex[_-]auth[_-]file|codex login/i.test(message)) return null;
  if (/subscription.*(?:not enabled|turned off|disabled|not available)/i.test(message))
    return CLOUD_REASONS.chatgptUnavailable;
  if (/usage limit|rate limit/i.test(message)) return CLOUD_REASONS.chatgptLimit;
  if (
    /could not sign in|sign-?in.*(?:expired|revoked|invalid|not valid)|refresh token|\b401\b/i.test(
      message,
    )
  )
    return CLOUD_REASONS.chatgptSignIn;
  if (/needs your (?:ChatGPT|Codex)|codex login|needs cloud\.codex_auth_file/i.test(message))
    return CLOUD_REASONS.chatgptAuth;
  return null;
}

// Refusals agentd or the Job API make before any job exists; every other reason may come from a
// job that was created.
const REFUSALS: ReadonlySet<string> = new Set([
  CLOUD_REASONS.setup,
  CLOUD_REASONS.credit,
  CLOUD_REASONS.repository,
  CLOUD_REASONS.keyFile,
  CLOUD_REASONS.privateFile,
  CLOUD_REASONS.subscriptionUnavailable,
  CLOUD_REASONS.subscriptionToken,
  CLOUD_REASONS.subscriptionTokenFormat,
  CLOUD_REASONS.chatgptUnavailable,
  CLOUD_REASONS.chatgptAuth,
  CLOUD_REASONS.pickPlan,
  CLOUD_REASONS.teamServer,
]);

/** agentd refused the offer outright, so it made no task and no cloud job. */
export function refusedBeforeTask(message: string): boolean {
  if (
    cloudGitHubRefusal(message) !== null ||
    SHARED_FILE.test(message) ||
    ENDPOINT_REFUSAL.test(message)
  )
    return true;
  const reason = cloudReason(message);
  return reason !== null && REFUSALS.has(reason);
}

/** One line for an `agentd cloud setup` refusal, from agentd's own wording; the key is never in it. */
export function cloudSetupReason(message: string): string {
  const said = message.replace(/^cloud setup:\s*/i, "").trim();
  if (/refused the account key/i.test(said))
    return "The Job API refused this account key. Copy the whole key and try again.";
  if (/could not reach the Job API|TLS certificate/i.test(said))
    return "LibraOS Engine couldn’t reach Cloud Workers. Check this machine’s connection and try again.";
  if (/account balance/i.test(said))
    return "Cloud Workers couldn’t confirm the account balance. Try again in a moment.";
  if (/on one line|too long|could not read the account key/i.test(said))
    return "Paste the account key on one line.";
  return said === "" ? "LibraOS Engine couldn’t set up Cloud Workers." : said;
}

/** The reason a finished cloud job shows; null while it is not in a failed state. */
export function cloudFailureReason(
  state: string,
  messages: ReadonlyArray<string | null | undefined>,
): string | null {
  if (!Object.hasOwn(STATE_REASONS, state)) return null;
  for (const message of messages) {
    const reason = message ? cloudReason(message) : null;
    if (reason !== null) return reason;
  }
  return STATE_REASONS[state] ?? null;
}

/** The file a shared-file reason names (sharedFileReason's own wording); null for any other. */
function sharedFileNamed(reason: string): string | null {
  return (
    /^(.+) can be read by other users\. Run /s.exec(reason)?.[1] ??
    /^(.+) belongs to another user\. Copy it /s.exec(reason)?.[1] ??
    null
  );
}

/**
 * A Start error for a connection that may not read host files: whose key a file holds isn't said,
 * nor a file the host chose (a configured token file); a file it entered itself still is.
 */
export function startErrorFor<E>(
  error: E,
  readsHostFiles: boolean,
  entered: ReadonlyArray<string>,
): E | AgentdCommandError {
  if (readsHostFiles || !isCommandError(error)) return error;
  if (error.wrongKeyFile)
    return new AgentdCommandError({ message: CLOUD_REASONS.keyFile, notSetUp: false });
  const named = error.privateFile ?? sharedFileNamed(error.message);
  if (named !== null && !entered.includes(named))
    return new AgentdCommandError({ message: CLOUD_REASONS.privateFile, notSetUp: false });
  return error;
}

/** The credential files a Start's input names, as the user entered them. */
export function enteredKeyFiles(input: {
  readonly cloud?: {
    readonly anthropicKeyFile?: string;
    readonly openaiKeyFile?: string;
    readonly claudeTokenFile?: string;
    readonly codexAuthFile?: string;
  };
}): ReadonlyArray<string> {
  const cloud = input.cloud;
  if (cloud === undefined) return [];
  return [
    cloud.anthropicKeyFile,
    cloud.openaiKeyFile,
    cloud.claudeTokenFile,
    cloud.codexAuthFile,
  ].filter((file) => file !== undefined);
}
