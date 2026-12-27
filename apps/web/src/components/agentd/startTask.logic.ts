import {
  AgentdStartTaskInput,
  AgentdTaskSize,
  AgentdWorkerTool,
  type AgentdCloudGitHubCheck,
  type AgentdCloudGitHubRefusal,
  type AgentdCloudKeyFileCheck,
  type AgentdCloudModelAccess,
  type AgentdCloudPlan,
  type AgentdCloudRepos,
  type AgentdCloudSubscription,
  type AgentdTaskEstimate,
} from "@t3tools/contracts/agentd";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import {
  type CustomGatewayCloudProblem,
  type CustomGatewayFormat,
  type CustomGatewaySummary,
  customGatewayCloudProblem,
} from "@t3tools/contracts/customGateway";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import type { ClientSettings } from "@t3tools/contracts/settings";
import type { ProviderBillingRoute } from "@t3tools/client-runtime/providerSubProviders";
import * as Schema from "effect/Schema";

export const TASK_TEXT_LIMIT = 4000;
export const TASK_ACCEPT_LIMIT = 20;
export const TASK_BUDGET_LIMIT = 14;
export const TASK_ISSUE_LIMIT = 212;
/**
 * The criteria agentd stores whole. Its handoff body holds 2000 characters; past that it clips the
 * other fields, adds a pointer to its brief file (as long as its root path) and refuses criteria it
 * cannot keep whole, so this leaves room for both.
 */
export const TASK_ACCEPT_STORED_LIMIT = 1600;
/** The criteria length the draft prompt asks for, under the stored limit since a model counts loosely. */
export const TASK_DRAFT_ACCEPT_BUDGET = 1500;
export const TASK_WORKERS = {
  claude: "Claude Code",
  codex: "Codex",
  opencode: "opencode",
  pi: "Pi",
  antigravity: "Antigravity",
} satisfies Record<AgentdWorkerTool, string>;

/** The Engine worker that runs the same tool as one of Next's agents, or none. */
export function workerOfDriver(driver: string): AgentdWorkerTool | null {
  switch (driver) {
    case "claudeAgent":
      return "claude";
    case "codex":
    case "opencode":
    case "pi":
    case "antigravity":
      return driver;
    default:
      return null;
  }
}

export interface TaskFields {
  readonly goal: string;
  readonly accept: string;
  readonly check: string;
  readonly worker: AgentdWorkerTool | null;
  readonly budget: string;
  readonly issue: string;
  /** The chat draft's size; it only chooses which agentd estimate fills the budget. */
  readonly size: AgentdTaskSize;
}

export const EMPTY_TASK_FIELDS: TaskFields = {
  goal: "",
  accept: "",
  check: "",
  worker: null,
  budget: "",
  issue: "",
  size: "",
};

const isBudget = Schema.is(AgentdStartTaskInput.fields.budget);
const isIssue = Schema.is(AgentdStartTaskInput.fields.issue);
const isTaskText = (text: string) =>
  text.length <= TASK_TEXT_LIMIT && !text.startsWith("-") && !text.includes("\0");

const characters = (text: string) => [...text].length;

/** The criteria's length as agentd's handoff body stores them: one per line, in characters. */
export function storedAcceptLength(accept: ReadonlyArray<string>): number {
  return characters(accept.map((line) => line.replace(/^\* /, "").trim()).join("\n"));
}

/** The dollars of an agentd budget such as `30m,$5`; null when it names none. */
export function budgetDollarCap(budget: string): number | null {
  const match = /\$(\d+(?:\.\d+)?)/.exec(budget);
  return match ? Number(match[1]) : null;
}

/**
 * `dollarBudgets` is agentd's answer to whether a local worker can take a dollar budget; with
 * `false` a budget naming dollars is refused here, before agentd refuses it after Start.
 */
export function prepareTaskFields(
  fields: TaskFields,
  { dollarBudgets = null }: { readonly dollarBudgets?: boolean | null } = {},
) {
  const accept = fields.accept
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const input = {
    goal: fields.goal.trim(),
    accept,
    check: fields.check.trim(),
    budget: fields.budget.trim(),
    issue: fields.issue.trim() || null,
  };

  return {
    input,
    goal: input.goal === "" ? "required" : !isTaskText(input.goal) ? "invalid" : null,
    check: input.check === "" ? "required" : !isTaskText(input.check) ? "invalid" : null,
    budget:
      input.budget === ""
        ? "required"
        : !isBudget(input.budget) ||
            input.budget.split(",").some((limit) => parseFloat(limit.replace("$", "")) <= 0)
          ? "invalid"
          : dollarBudgets === false && budgetDollarCap(input.budget) !== null
            ? "no-prices"
            : null,
    accept:
      fields.accept.length > TASK_TEXT_LIMIT ||
      accept.length > TASK_ACCEPT_LIMIT ||
      !accept.every(isTaskText)
        ? "invalid"
        : storedAcceptLength(accept) > TASK_ACCEPT_STORED_LIMIT
          ? "too-long"
          : null,
    issue: !isIssue(input.issue),
  } as const;
}

const FULL_CRITERIA_HEADING =
  "Acceptance criteria in full (the criteria list is shortened to fit the handoff; each item here holds as written):";

/** Each line cut to the longest common length that lets the criteria fit, with `mark` after a cut. */
function shortenToFit(
  lines: ReadonlyArray<string>,
  mark: (index: number) => string,
): Array<string> | null {
  const longest = Math.max(...lines.map(characters));
  for (let keep = longest - 1; keep > 0; keep -= 1) {
    const shortened = lines.map((line, index) =>
      characters(line) <= keep
        ? line
        : `${[...line].slice(0, keep).join("").trimEnd()}${mark(index)}`,
    );
    if (storedAcceptLength(shortened) <= TASK_ACCEPT_STORED_LIMIT) return shortened;
  }
  return null;
}

/**
 * A draft whose criteria agentd would refuse as too long to store whole, repaired: every criterion
 * stays, in order, shortened only as far as needed and pointing at its full text, which moves into
 * the goal (agentd keeps a long goal whole in its brief file and tells the worker to read it).
 * Null when the goal would grow past its limit; the draft itself when it already fits.
 */
export function repairTaskAccept(fields: TaskFields): TaskFields | null {
  const { input } = prepareTaskFields(fields);
  const lines = input.accept;
  if (storedAcceptLength(lines) <= TASK_ACCEPT_STORED_LIMIT) return fields;
  const goal = [
    input.goal,
    "",
    FULL_CRITERIA_HEADING,
    ...lines.map((line, index) => `${index + 1}. ${line}`),
  ].join("\n");
  if (goal.length > TASK_TEXT_LIMIT) return null;
  const shortened = shortenToFit(lines, (index) => `… (in full: goal item ${index + 1})`);
  return shortened === null ? null : { ...fields, goal, accept: shortened.join("\n") };
}

/**
 * The repair for criteria whose full text has nowhere to go (the goal has no room, or a cloud job
 * can't read agentd's brief file): every criterion stays, in order, the longest cut in place to fit
 * and ending in "…". The cut text is dropped, so `trimmed` counts the criteria to review. Null only
 * when no cut fits; the draft itself, with nothing trimmed, when it already fits.
 */
export function trimTaskAccept(
  fields: TaskFields,
): { readonly fields: TaskFields; readonly trimmed: number } | null {
  const lines = prepareTaskFields(fields).input.accept;
  if (storedAcceptLength(lines) <= TASK_ACCEPT_STORED_LIMIT) return { fields, trimmed: 0 };
  const shortened = shortenToFit(lines, () => "…");
  if (shortened === null) return null;
  return {
    fields: { ...fields, accept: shortened.join("\n") },
    trimmed: shortened.filter((line, index) => line !== lines[index]).length,
  };
}

export function taskBranchProblem(status: {
  readonly isRepo: boolean;
  readonly refName: string | null;
}) {
  if (!status.isRepo) return "not-repo";
  if (status.refName === null) return "detached";
  if (status.refName === "main" || status.refName === "master") return "protected";
  return null;
}

export const TASK_DRAFT_PROMPT = `Draft a LibraOS Engine worker task from this conversation. Draft only: do not call tools, run commands, change files, create or dispatch a task, or request approval. I will review the fields myself.
Respond with only a JSON object in this exact shape:
{"goal":"","accept":[],"check":"","worker":null,"budget":"","issue":"","size":""}
Write up to ${TASK_ACCEPT_LIMIT} acceptance criteria as an array of single-line strings, under ${TASK_DRAFT_ACCEPT_BUDGET} characters in total: keep each one short and checkable. Suggest a check command but do not run it. Leave the budget and issue empty unless we discussed them. A budget uses minutes (30m), dollars ($2), or both (30m,$2); an issue uses OWNER/REPO#123. Leave worker null unless I asked for claude, codex, opencode, or pi. Set size to "small" for a small fix or test, "feature" for a feature or integration, "complex" for a larger change, or "" if unsure. Use empty strings for unknown fields.`;

const draftSchema = Schema.Struct({
  goal: Schema.String.check(Schema.isMaxLength(TASK_TEXT_LIMIT)),
  accept: Schema.Array(Schema.String.check(Schema.isMaxLength(TASK_TEXT_LIMIT))).check(
    Schema.isMaxLength(TASK_ACCEPT_LIMIT),
  ),
  check: Schema.String.check(Schema.isMaxLength(TASK_TEXT_LIMIT)),
  worker: Schema.NullOr(AgentdWorkerTool),
  budget: Schema.String.check(Schema.isMaxLength(TASK_BUDGET_LIMIT)),
  issue: Schema.String.check(Schema.isMaxLength(TASK_ISSUE_LIMIT)),
  size: Schema.optionalKey(AgentdTaskSize),
});
const decodeDraft = Schema.decodeUnknownOption(Schema.fromJsonString(draftSchema));

function parseTaskDraft(reply: string): TaskFields | null {
  const text = reply.trim();
  const fenced = /^```(?:json)?[\t ]*\r?\n([\s\S]*?)\r?\n```$/i.exec(text)?.[1];
  const decoded = decodeDraft(fenced ?? text);
  if (decoded._tag === "None") return null;
  const { accept, worker, size = "", ...fields } = decoded.value;
  const acceptanceText = accept.join("\n");
  if (acceptanceText.length > TASK_TEXT_LIMIT || accept.some((line) => /[\r\n]/.test(line)))
    return null;
  return { ...fields, accept: acceptanceText, worker, size };
}

export function conversationTaskDraft(
  projection: Pick<OrchestrationV2ThreadProjection, "runs" | "turnItems"> | undefined,
  messageId: MessageId,
):
  | { readonly kind: "waiting" | "failed" }
  | { readonly kind: "ready"; readonly fields: TaskFields } {
  const run = projection?.runs.find((candidate) => candidate.userMessageId === messageId);
  if (run === undefined || run.completedAt === null) return { kind: "waiting" };
  if (run.status !== "completed") return { kind: "failed" };
  const reply = projection?.turnItems.findLast(
    (item) =>
      item.runId === run.id &&
      item.type === "assistant_message" &&
      item.phase !== "commentary" &&
      !item.streaming,
  );
  const fields = reply?.type === "assistant_message" ? parseTaskDraft(reply.text) : null;
  return fields === null ? { kind: "failed" } : { kind: "ready", fields };
}

/** The prompt's opening, which marks a user message as a request for a task draft. */
const DRAFT_PROMPT_OPENING = TASK_DRAFT_PROMPT.slice(0, TASK_DRAFT_PROMPT.indexOf("."));

/** A finished assistant reply to the task draft prompt, as task fields; null for any other reply. */
export function taskDraftReply(
  items: ReadonlyArray<{ readonly type: string; readonly runId?: unknown }>,
  reply: {
    readonly type: string;
    readonly runId?: unknown;
    readonly phase?: unknown;
    readonly text: string;
  },
): TaskFields | null {
  if (reply.type !== "assistant_message" || reply.phase === "commentary") return null;
  if (reply.runId === undefined || !/^\s*[{`]/.test(reply.text)) return null;
  const asked = items.some(
    (item) =>
      item.type === "user_message" &&
      item.runId === reply.runId &&
      "text" in item &&
      typeof item.text === "string" &&
      item.text.startsWith(DRAFT_PROMPT_OPENING),
  );
  return asked ? parseTaskDraft(reply.text) : null;
}

const FALLBACK = { minutes: 60, dollars: 5 } as const;

/** Whole dollars, or cents when the amount has them. */
export function budgetDollars(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
}

/**
 * The budget a Start fills in: agentd's high estimate rounded up to a whole dollar (capped by the
 * balance for Cloud Workers), agentd's default minutes or the fallback's; the fallback (Settings →
 * Workers, else `60m,$5`) when there is no estimate.
 */
export function autoBudget({
  estimate,
  defaultMinutes,
  balanceUsd,
  fallback = FALLBACK,
}: {
  readonly estimate: Pick<AgentdTaskEstimate, "high"> | null;
  readonly defaultMinutes: number | null;
  /** Cloud Workers only: the available credit. */
  readonly balanceUsd: number | null;
  readonly fallback?: { readonly minutes: number; readonly dollars: number } | null;
}): { readonly minutes: number; readonly dollars: number } {
  const usual = fallback ?? FALLBACK;
  const minutes = defaultMinutes ?? usual.minutes;
  const wanted = estimate === null ? usual.dollars : Math.ceil(estimate.high);
  const dollars =
    balanceUsd === null
      ? wanted
      : Math.min(wanted, Math.floor(Math.max(balanceUsd, 0) * 100) / 100);
  return { minutes, dollars };
}

/**
 * The budget a local Start fills in: minutes and dollars, or minutes only while agentd has no model
 * prices to hold a dollar limit with.
 */
export function localBudget(
  budget: { readonly minutes: number; readonly dollars: number },
  dollarBudgets: boolean | null,
): string {
  return dollarBudgets === false
    ? `${budget.minutes}m`
    : `${budget.minutes}m,$${budgetDollars(budget.dollars)}`;
}

/** Engine prices no Gemini model, so it refuses an Antigravity worker's dollar limit at Start. */
export const workerDollarBudgets = (
  worker: AgentdWorkerTool | null,
  dollarBudgets: boolean | null,
): boolean | null => (worker === "antigravity" ? false : dollarBudgets);

/** The minutes of an agentd budget such as `30m,$5`; null when it names none. */
export function budgetMinutes(budget: string | null | undefined): number | null {
  const match = /^(\d{1,4})m(?:,|$)/.exec(budget ?? "");
  return match ? Number(match[1]) : null;
}

/** The dollars of an agentd budget such as `30m,$5`; null when it names none. */
export function budgetDollarLimit(budget: string | null | undefined): number | null {
  const match = /(?:^|,)\$(\d+(?:\.\d+)?)$/.exec(budget ?? "");
  return match ? Number(match[1]) : null;
}

/** An agentd budget such as `30m,$5` without its dollars; null when nothing else is in it. */
export function budgetWithoutDollars(budget: string | null | undefined): string | null {
  const rest = (budget ?? "").split(",").filter((limit) => limit !== "" && !limit.includes("$"));
  return rest.length === 0 ? null : rest.join(",");
}

/** LibraOS when the person is signed in to it or the Gateway is connected; else their own key. */
export function defaultModelAccess(signedIn: boolean, gatewayConnected: boolean) {
  return signedIn || gatewayConnected ? ("libraos" as const) : ("byok" as const);
}

/**
 * What the session's model entry asks of a cloud task, the entry being its route: LibraOS for a
 * LibraOS Gateway entry, the person's own key for a metered key, their custom gateway's endpoint
 * and key for one of its entries, "local" for a subscription login, which stays on this device.
 * Null when the entry says nothing a Cloud Worker can follow.
 */
export type EntryCloudRoute = "libraos" | "byok" | "gateway" | "local";

export function entryCloudRoute(
  billing: {
    readonly route: ProviderBillingRoute | null;
    readonly throughLibraos: boolean;
  },
  customGateway = false,
): EntryCloudRoute | null {
  if (billing.throughLibraos) return "libraos";
  if (customGateway) return "gateway";
  if (billing.route === "subscription") return "local";
  if (billing.route === "metered") return "byok";
  return null;
}

/** Model access as the form offers it: byok on key files, or on the session's custom gateway. */
export type CloudModelChoice = AgentdCloudModelAccess | "gateway";

/** The session entry's route when a Cloud Worker can follow it; else the signed-in default. */
export function entryModelAccess(
  entry: EntryCloudRoute | null,
  signedIn: boolean,
  gatewayConnected: boolean,
): CloudModelChoice {
  return entry === "libraos" || entry === "byok" || entry === "gateway"
    ? entry
    : defaultModelAccess(signedIn, gatewayConnected);
}

export type GatewayCloudProblem = CustomGatewayCloudProblem | "no-key" | "missing";

/**
 * Why a cloud task can't run on the session's gateway, checked before anything is sent: Engine
 * takes only a public https endpoint on port 443, and the server needs the gateway's key.
 */
export function gatewayCloudProblem(
  gateway: Pick<CustomGatewaySummary, "url" | "hasKey"> | null | undefined,
): GatewayCloudProblem | null {
  if (gateway == null) return "missing";
  return customGatewayCloudProblem(gateway.url) ?? (gateway.hasKey ? null : "no-key");
}

/**
 * Why a plan cannot run this task: agentd too old for it, setup not offered on this host (Windows,
 * on a server from before plan setup), no credential configured, or one agentd cannot use. Null
 * when it can; a chosen file always can.
 */
export type CloudPlanProblem = "agentd" | "windows" | "not-set-up" | "invalid";

export function cloudPlanProblem(
  subscription: AgentdCloudSubscription | null | undefined,
  plan: AgentdCloudPlan,
  fileChosen: boolean,
): CloudPlanProblem | null {
  const state = subscription?.[plan];
  if (!state?.supported) return "agentd";
  if (fileChosen || (state.configured && state.valid !== false)) return null;
  if (subscription?.setupUnavailable && !subscription.planSetup) return "windows";
  return state.configured ? "invalid" : "not-set-up";
}

/** The plan a subscription starts on: Claude unless only the ChatGPT plan is ready. */
export function defaultCloudPlan(
  subscription: AgentdCloudSubscription | null | undefined,
): AgentdCloudPlan {
  return cloudPlanProblem(subscription, "claude", false) !== null &&
    cloudPlanProblem(subscription, "codex", false) === null
    ? "codex"
    : "claude";
}

/**
 * The tool Engine runs a cloud job on, which its estimate is read for: a plan's own, else the one
 * BYOK has a key for (Claude Code with both), else Claude Code.
 */
export function cloudJobTool(input: {
  readonly modelAccess: AgentdCloudModelAccess;
  readonly plan: AgentdCloudPlan;
  readonly anthropicKey: boolean;
  readonly openaiKey: boolean;
  /** With byok on a custom gateway: its format, which Engine runs Codex on only when OpenAI's. */
  readonly gatewayFormat?: CustomGatewayFormat | null;
}): AgentdCloudPlan {
  if (input.modelAccess === "subscription") return input.plan;
  if (input.modelAccess === "byok" && input.gatewayFormat != null)
    return input.gatewayFormat === "openai" ? "codex" : "claude";
  if (input.modelAccess === "byok" && input.openaiKey && !input.anthropicKey) return "codex";
  return "claude";
}

/** A dollar amount after "US$": whole dollars bare, cents to two places, in the reader's digits. */
export function usdAmount(amount: number, locale: string): string {
  const cents = Number.isInteger(amount) ? 0 : 2;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: cents,
    maximumFractionDigits: cents,
  }).format(amount);
}

/** The Model access menu: subscription is listed, and disabled while agentd can't run it. */
export function modelAccessChoices(subscription: AgentdCloudSubscription | null | undefined) {
  return [
    { value: "libraos", disabled: false },
    { value: "byok", disabled: false },
    { value: "subscription", disabled: !subscription?.claude.supported },
  ] as const satisfies ReadonlyArray<{ value: AgentdCloudModelAccess; disabled: boolean }>;
}

/** A key typed or pasted where its file's path belongs. */
const GITHUB_THING = String.raw`(?:issues?|pull requests?|prs?|reviews?|review comments?|discussions?)`;
const GITHUB_ASK = new RegExp(
  [
    String.raw`\b(?:open|create|file|raise|submit|comment on|reply to|respond to|answer|close|label|merge|approve)\b[^.\n]{0,60}\b${GITHUB_THING}\b`,
    String.raw`\b(?:push|publish|commit)\b[^.\n]{0,40}\b(?:another|a different|other) repo`,
    "(?:开|提|创建|新建|回复|评论|关闭|合并)[^。\\n]{0,20}(?:issue|pr|pull request|议题|评审)",
  ].join("|"),
  "i",
);

/**
 * Whether a goal asks for something a cloud task cannot deliver: its token only pushes a branch
 * to the task's repository, so issues, pull requests, comments and other repositories are out.
 */
export function goalAsksBeyondCloudReach(goal: string): boolean {
  return GITHUB_ASK.test(goal);
}

export function looksLikeKey(value: string): boolean {
  const text = value.trim();
  return text.startsWith("sk-") || (text.length > 30 && !/[/\\]/.test(text));
}

export type KeyFileProblem =
  | "anthropic-key"
  | "openai-key"
  | "open-to-others"
  | "unreadable"
  | "checking"
  | "check-failed"
  | "unchecked";

/**
 * Why a BYOK key file under `field` can't be submitted yet, from the host's check of it: null
 * while the check is still running, "failed" when the host couldn't answer.
 */
export function keyFileProblem(
  field: "anthropic" | "openai",
  check: AgentdCloudKeyFileCheck | null | "failed" | "not-permitted",
): KeyFileProblem | null {
  if (check === null) return "checking";
  if (check === "failed") return "check-failed";
  // This connection may not read host files: agentd checks the file on Start instead.
  if (check === "not-permitted") return "unchecked";
  if (!check.readable) return "unreadable";
  if (check.provider !== null && check.provider !== field) return `${check.provider}-key`;
  return check.openToOthers ? "open-to-others" : null;
}

type RememberedKeyFiles = ClientSettings["agentdCloudKeyFiles"];

/** The BYOK paths agentd accepted at `now`, merged into the latest per-environment record. */
export function rememberKeyFiles(
  latest: RememberedKeyFiles,
  environmentId: string,
  submitted: { readonly anthropicKeyFile?: string; readonly openaiKeyFile?: string },
  now: number,
): RememberedKeyFiles {
  return {
    ...latest,
    [environmentId]: {
      ...latest[environmentId],
      ...(submitted.anthropicKeyFile
        ? { anthropic: submitted.anthropicKeyFile, anthropicSavedAt: now }
        : {}),
      ...(submitted.openaiKeyFile ? { openai: submitted.openaiKeyFile, openaiSavedAt: now } : {}),
    },
  };
}

export type TaskStartProblem =
  | "balance"
  | "sign-in"
  | "subscription"
  | "gateway"
  | "worker"
  | "no-directory"
  | "not-repo"
  | "detached"
  | "git-identity";

/** The first thing that stops a Start, for one line beside a disabled Start; null when none. */
export function taskStartProblem(input: {
  readonly cloud: boolean;
  readonly balanceUsd: number | null;
  readonly creditProblem: boolean;
  readonly modelAccess: AgentdCloudModelAccess;
  /** With subscription: why the chosen plan can't run it. */
  readonly planProblem: CloudPlanProblem | null;
  /** On the session's custom gateway: why a cloud worker can't use it. */
  readonly gatewayProblem?: GatewayCloudProblem | null;
  readonly signedIn: boolean;
  readonly gatewayConnected: boolean;
  readonly worker: AgentdWorkerTool | null;
  readonly hasDirectory: boolean;
  readonly branch: ReturnType<typeof taskBranchProblem> | null;
  /** Git has no user.name or user.email in the folder, so a local worker's commits would fail. */
  readonly gitIdentityMissing: boolean;
}): TaskStartProblem | null {
  if (!input.hasDirectory) return "no-directory";
  if (input.cloud) {
    if (input.creditProblem || (input.balanceUsd !== null && input.balanceUsd < 0.01))
      return "balance";
    if (input.modelAccess === "libraos" && !input.signedIn && !input.gatewayConnected)
      return "sign-in";
    if (input.modelAccess === "subscription" && input.planProblem !== null) return "subscription";
    if (input.gatewayProblem != null) return "gateway";
    return null;
  }
  // agentd gives a worker on the default branch its own worktree and branch, so that is no problem.
  if (input.branch === "not-repo" || input.branch === "detached") return input.branch;
  if (input.gitIdentityMissing) return "git-identity";
  if (input.worker === null) return "worker";
  return null;
}

export type TaskMissingInput =
  | "goal"
  | "check"
  | "worker"
  | "budget"
  | "directory"
  | "repository"
  | "git-identity";

/** What a Start still needs filled in or fixed, in form order, for one line beside Start. */
export function taskMissingInputs(input: {
  readonly cloud: boolean;
  readonly goal: "required" | "invalid" | null;
  readonly check: "required" | "invalid" | null;
  readonly budgetValid: boolean;
  readonly worker: AgentdWorkerTool | null;
  readonly hasDirectory: boolean;
  readonly problem: TaskStartProblem | null;
}): ReadonlyArray<TaskMissingInput> {
  const missing: TaskMissingInput[] = [];
  if (input.goal !== null) missing.push("goal");
  // A cloud task runs without a check; a malformed one is still refused.
  if (input.check === "invalid" || (input.check === "required" && !input.cloud))
    missing.push("check");
  if (!input.cloud && input.worker === null) missing.push("worker");
  if (!input.budgetValid) missing.push("budget");
  if (!input.hasDirectory) missing.push("directory");
  else if (input.problem === "not-repo") missing.push("repository");
  else if (input.problem === "git-identity") missing.push("git-identity");
  return missing;
}

// Engine's check probe before it offers or dispatches a local task (dispatchCheckCommand in
// agentd): a program not on the PATH the worker inherits, or a path to a file it can't execute.
const CHECK_NOT_ON_PATH =
  /check command ".*": "([^"]+)" is not a command on PATH, which the worker/;
const CHECK_NOT_EXECUTABLE = /check command ".*": (\S+) is not executable/;

export interface UnavailableCheck {
  /** The check's first program, as Engine named it. */
  readonly command: string;
  /** on-path: not found on the worker's PATH; file: a path that is not an executable file. */
  readonly kind: "on-path" | "file";
  /** Engine's whole refusal, the PATH it searched included, for the details. */
  readonly message: string;
}

/** The check program a local worker can't run, from Engine's refusal; null for any other error. */
export function unavailableCheckOf(error: unknown): UnavailableCheck | null {
  const message =
    typeof error === "string"
      ? error
      : error instanceof Error ||
          (typeof error === "object" && error !== null && "message" in error)
        ? String((error as { readonly message: unknown }).message)
        : "";
  const onPath = CHECK_NOT_ON_PATH.exec(message);
  if (onPath) return { command: onPath[1]!, kind: "on-path", message: message.trim() };
  const file = CHECK_NOT_EXECUTABLE.exec(message);
  return file ? { command: file[1]!, kind: "file", message: message.trim() } : null;
}

/**
 * The first meaningful line of agentd's refusal, without its `error:` prefix, for one plain line;
 * the whole text when no line says anything.
 */
export function refusalLine(text: string): string {
  for (const raw of text.split(/\r?\n/)) {
    const line = raw
      .trim()
      .replace(/^(?:agentd:\s*)?error:\s*/i, "")
      .trim();
    if (/[\p{L}\p{N}]/u.test(line)) return line;
  }
  return text.trim();
}

/** Job states of a cloud task that is under way or done; a failed or stopped one never started well. */
const CLOUD_STARTED = new Set(["queued", "running", "settling", "completed"]);

/**
 * The cloud job of a task agentd saved without confirming it is under way, by the synced list. A
 * job that failed or stopped isn't: the dialog keeps the reason agentd gave.
 */
export function cloudOfferStarted(
  rows: ReadonlyArray<{ readonly id: string; readonly cloudState?: string | null }> | null,
  id: string,
): boolean {
  const state = rows?.find((row) => row.id === id)?.cloudState;
  return state !== null && state !== undefined && CLOUD_STARTED.has(state);
}

const CLOUD_ENDED = new Set(["failed", "failed_verification", "cancelled", "budget_exceeded"]);

/** The cloud job of a saved offer failed or stopped before it started well. */
export function cloudOfferEnded(
  rows: ReadonlyArray<{ readonly id: string; readonly cloudState?: string | null }> | null,
  id: string,
): boolean {
  const state = rows?.find((row) => row.id === id)?.cloudState;
  return state !== null && state !== undefined && CLOUD_ENDED.has(state);
}
export type CloudRepositoryList = Extract<AgentdCloudRepos, { readonly state: "listed" }>;

/** The listed repositories whose OWNER/REPO contains the query, ignoring case. */
export function cloudRepositoryMatches(
  list: Pick<CloudRepositoryList, "repos">,
  query: string,
): CloudRepositoryList["repos"] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return list.repos;
  const found = list.repos.filter((repo) => repo.fullName.toLowerCase().includes(needle));
  // The exact name leads, so no cap on the names shown can cut it off.
  const exact = found.findIndex((repo) => repo.fullName.toLowerCase() === needle);
  return exact <= 0 ? found : [found[exact]!, ...found.toSpliced(exact, 1)];
}

export type CloudGitHubProblem = AgentdCloudGitHubRefusal | "checking" | "unavailable";

export function cloudGitHubProblem(
  enabled: boolean,
  check: {
    readonly data: AgentdCloudGitHubCheck | null;
    readonly error: string | null;
    readonly isPending: boolean;
  },
): CloudGitHubProblem | null {
  if (!enabled) return null;
  if (check.error !== null) return "unavailable";
  const state = check.data?.state;
  switch (state) {
    case "unsupported":
      return null;
    case "ready":
      return check.isPending ? "checking" : null;
    case "connected":
      return "unavailable";
    case undefined:
      return "checking";
    default:
      return state;
  }
}
