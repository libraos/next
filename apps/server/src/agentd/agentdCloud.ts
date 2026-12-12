import {
  AgentdCloudBudget,
  AgentdCloudKeyFile,
  AgentdCloudPlanWindowName,
  AgentdCommandError,
  isLibraosJobApi,
  type AgentdCloudConfigureInput,
  type AgentdCloudConfigured,
  type AgentdCloudModelSource,
  type AgentdCloudPlanSetupInput,
  type AgentdCloudPlanState,
  type AgentdCloudPlanUsage,
  type AgentdCloudSetup,
  type AgentdCloudSubscription,
  type AgentdCloudSetupInput,
  type AgentdCloudTaskInput,
  type AgentdError,
  type AgentdStartTaskResult,
} from "@t3tools/contracts";
import * as Cache from "effect/Cache";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import type { ProcessRunner } from "../processRunner.ts";
import {
  currentReservation,
  foundHandoffs,
  newAttempt,
  nextSubmissionId,
  type Reservation,
  submissionFingerprint,
  stateDraft,
  submissionSession,
} from "./agentdCloudSubmissions.ts";
import { makeCloudEstimate } from "./agentdCloudEstimate.ts";
import { makeCloudGitHub } from "./agentdCloudGitHub.ts";
import { makeCloudRepos } from "./agentdCloudRepos.ts";
import { type AgentdCloudEndpoint, agentdArgs, gaveNoAnswer } from "./agentdCommands.ts";
import { CLAUDE_SETUP_TOKEN, type CloudPlanFiles } from "./cloudPlanFiles.ts";
import {
  CLOUD_REASONS,
  cloudFailureReason,
  cloudGitHubRefusal,
  cloudKeyRejected,
  cloudReason,
  cloudSetupProblem,
  cloudSetupReason,
  openKeyFile,
  refusedBeforeTask,
  routeRefusalReason,
} from "./cloudFailure.ts";

const isCloudTask = Schema.is(AgentdCloudBudget);
const isKeyFile = Schema.is(AgentdCloudKeyFile);
const balanceJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const balanceDetails = Schema.decodeUnknownOption(
  Schema.Struct({
    available_usd: Schema.optionalKey(Schema.Unknown),
    balance_usd: Schema.optionalKey(Schema.Unknown),
    default_budget: Schema.optionalKey(Schema.Unknown),
    plan: Schema.optionalKey(Schema.Unknown),
    route: Schema.optionalKey(Schema.Unknown),
  }),
);
const planDetails = Schema.decodeUnknownOption(
  Schema.Struct({
    name: Schema.optionalKey(Schema.Unknown),
    worker_minutes_included: Schema.optionalKey(Schema.Unknown),
    worker_minutes_used: Schema.optionalKey(Schema.Unknown),
    worker_minutes_reserved: Schema.optionalKey(Schema.Unknown),
    worker_minutes_left: Schema.optionalKey(Schema.Unknown),
    used_percent: Schema.optionalKey(Schema.Unknown),
    reserved_percent: Schema.optionalKey(Schema.Unknown),
    left_percent: Schema.optionalKey(Schema.Unknown),
    available_now_percent: Schema.optionalKey(Schema.Unknown),
    windows: Schema.optionalKey(Schema.Unknown),
    month_ends_at: Schema.optionalKey(Schema.Unknown),
  }),
);
const planWindowDetails = Schema.decodeUnknownOption(
  Schema.Struct({
    name: AgentdCloudPlanWindowName,
    used_percent: Schema.optionalKey(Schema.Unknown),
    resets_at: Schema.optionalKey(Schema.Unknown),
  }),
);
const offerReceipt = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      handoff: Schema.String,
      cloud: Schema.optionalKey(
        Schema.Struct({
          state: Schema.String,
          error: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
);

const configuredResult = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      balance: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            available_usd: Schema.optionalKey(Schema.Unknown),
            balance_usd: Schema.optionalKey(Schema.Unknown),
          }),
        ),
      ),
    }),
  ),
);
const planJson = Schema.Struct({
  configured: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  valid: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  expires_about: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
// `agentd cloud subscription --json`: each plan under providers.
const subscriptionJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      providers: Schema.Struct({
        claude: Schema.optionalKey(Schema.NullOr(planJson)),
        codex: Schema.optionalKey(Schema.NullOr(planJson)),
      }),
    }),
  ),
);
const setupTarget = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ url: Schema.String })),
);
const configJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const EXPIRY = /^\d{4}-\d{2}-\d{2}$/;
const UPGRADE_SUBSCRIPTION =
  "This version of LibraOS Engine can’t run Cloud Workers on your own subscription. Run libraos-engine upgrade, then try again.";
const UPGRADE_CHATGPT =
  "This version of LibraOS Engine can’t run Codex on your ChatGPT plan. Run libraos-engine upgrade, then try again.";
export const UPGRADE_ROUTING =
  "This version of LibraOS Engine can’t choose where a task runs. Run libraos-engine upgrade, then try again.";
const UPGRADE_ENDPOINT =
  "This version of LibraOS Engine can’t run a cloud task on your own gateway. It needs LibraOS Engine v0.1.36 or later: run libraos-engine upgrade, then try again.";
const UPDATE_APP_ENDPOINT =
  "This app’s LibraOS Engine can’t run a cloud task on your own gateway. It needs LibraOS Engine v0.1.36 or later: update LibraOS Next, then try again.";
const UPGRADE_SETUP =
  "This version of LibraOS Engine can’t set up Cloud Workers. Run libraos-engine upgrade, then try again.";
// The desktop app runs its own Engine or a newer one, so only a newer app brings `cloud setup`.
const UPDATE_APP_SETUP =
  "This app’s LibraOS Engine can’t set up Cloud Workers. Update LibraOS Next, then try again.";
// Engine answered without the `cloud setup` form the app drives; nothing says an upgrade adds it.
const SETUP_NOT_OFFERED =
  "LibraOS Engine didn’t offer Cloud Workers setup to this app, so the key wasn’t sent. Run libraos-engine cloud setup in a terminal instead.";

interface CloudFeatures {
  readonly cloud: boolean;
  /** `--model-access subscription` (v0.1.14+), named by its `--claude-token-file`. */
  readonly subscription: boolean;
  /** Codex on a ChatGPT plan. */
  readonly codex: boolean;
  /** Engine places a task itself (`--where`, with `--push`): cloud-first routing. */
  readonly where: boolean;
  /** byok on the person's own endpoint, `--model-endpoint` (v0.1.36). */
  readonly endpoint: boolean;
}

// The usage form at `start`: up to the next "|" outside brackets, or the first line not indented
// past the form's first word. Engine wraps a form (`usage: FORM`, `| FORM`) two columns in from
// that word, so less indented text is prose; setup's `[--key-file FILE|- | …]` is one option.
function usageForm(help: string, start: number): string {
  const line = help.slice(help.lastIndexOf("\n", start - 1) + 1, start);
  const column = /^[ \t]*(?:usage:[ \t]*|\|[ \t]*)?/iu.exec(line)?.[0].length ?? 0;
  let depth = 0;
  for (let at = start; at < help.length; at++) {
    const char = help[at];
    if (char === "[" || char === "(" || char === "{") depth++;
    else if (char === "]" || char === ")" || char === "}") depth = Math.max(0, depth - 1);
    else if (char === "|" && depth === 0) return help.slice(start, at);
    else if (char === "\n" && help.slice(at + 1).search(/[^ \t]/) <= column)
      return help.slice(start, at);
  }
  return help.slice(start);
}

/** The `help cloud` subcommands the app drives: `setup` with `--key-file`, and `github`. */
export function cloudCommandsOf(help: string) {
  return {
    setup: Array.from(help.matchAll(/(?<=^|[\s|])setup\s+\[/gu)).some((form) =>
      /--key-file(?![\w-])/.test(usageForm(help, form.index)),
    ),
    github: /(?:^|[\s[|])github(?=[\s|\]]|$)/u.test(help),
  };
}

/** `[cloud] model_access`, unset reading as Engine's default (console); null for a value unknown here. */
function modelSourceOf(value: string | null): AgentdCloudModelSource | null {
  if (value === null || value === "console" || value === "libraos") return "console";
  return value === "subscription" || value === "byok" ? value : null;
}

/** A `config get KEY --json` answer as text; null when unset. */
function configText(stdout: string): string | null {
  const parsed = configJson(stdout);
  const value = parsed._tag === "Some" ? parsed.value : stdout;
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function decimalAmount(value: unknown): number | null {
  const amount =
    typeof value === "string" && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  return typeof amount === "number" && Number.isFinite(amount) ? amount : null;
}

function minutes(value: unknown): number | null {
  const amount = decimalAmount(value);
  return amount !== null && amount >= 0 ? amount : null;
}

function percent(value: unknown): number | null {
  const amount = decimalAmount(value);
  return amount !== null && amount >= 0 && amount <= 100 ? amount : null;
}

function planTimestamp(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

/** A plan account's `plan` object; null for an account without one or one that isn't an object. */
function planUsage(value: unknown): AgentdCloudPlanUsage | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const decoded = planDetails(value);
  if (decoded._tag === "None") return null;
  const plan = decoded.value;
  const windows: readonly unknown[] = Array.isArray(plan.windows) ? plan.windows : [];
  const name = typeof plan.name === "string" && plan.name.trim() !== "" ? plan.name.trim() : null;
  return {
    name,
    includedMinutes: minutes(plan.worker_minutes_included),
    usedMinutes: minutes(plan.worker_minutes_used),
    reservedMinutes: minutes(plan.worker_minutes_reserved),
    leftMinutes: minutes(plan.worker_minutes_left),
    usedPercent: percent(plan.used_percent),
    reservedPercent: percent(plan.reserved_percent),
    leftPercent: percent(plan.left_percent),
    availableNowPercent: percent(plan.available_now_percent),
    windows: windows.flatMap((value) => {
      const decoded = planWindowDetails(value);
      if (decoded._tag === "None") return [];
      const window = decoded.value;
      const usedPercent = percent(window.used_percent);
      return usedPercent === null
        ? []
        : [{ name: window.name, usedPercent, resetsAt: planTimestamp(window.resets_at) }];
    }),
    monthEndsAt: planTimestamp(plan.month_ends_at),
  };
}

/** The setting in the route block Console sends Engine with the balance; null without one. */
function routeSettingOf(route: unknown): "auto" | "local" | null {
  if (route === null || typeof route !== "object" || !("setting" in route)) return null;
  const setting = typeof route.setting === "string" ? route.setting.trim().toLowerCase() : null;
  return setting === "auto" || setting === "local" ? setting : null;
}

/** `today` is YYYY-MM-DD: an expiry before it is not valid, whatever else agentd said. */
function planState(
  supported: boolean,
  plan: typeof planJson.Type | null | undefined,
  today: string,
): AgentdCloudPlanState {
  const configured = plan?.configured === true;
  const date = plan?.expires_about ?? null;
  const expiresAbout = configured && date !== null && EXPIRY.test(date) ? date : null;
  return {
    supported,
    configured,
    valid: !configured
      ? null
      : expiresAbout !== null && expiresAbout < today
        ? false
        : (plan?.valid ?? null),
    expiresAbout,
  };
}

const emptySetup = {
  project: null,
  balanceUsd: null,
  balanceText: null,
  defaultBudget: null,
  problem: null,
};
const REPLACE_UNCONFIRMED =
  "LibraOS Engine hasn’t confirmed your last cloud submission for this project, and it may still start. Replace it with this one? If it started, this one isn’t sent.";
const originError = "Cloud Workers require a GitHub repository as the checkout’s origin.";
const UNKNOWN_OUTCOME =
  "LibraOS Engine may have created this cloud task. Check Background tasks. Start checks whether LibraOS Engine recorded it before submitting again.";
const CLOSED_STATES = new Set(["cancelled", "declined", "done", "expired"]);
const GITHUB_ORIGIN =
  /^(?:https?:\/\/(?:[^/@\s]+@)?(?:www\.)?github\.com(?::\d+)?\/|(?:git\+)?ssh:\/\/(?:git@)?(?:ssh\.)?github\.com(?::\d+)?\/|git@github\.com:\/?)(\S+)$/i;
export const GITHUB_PROJECT = /^[a-z\d][a-z\d-]{0,38}\/(?!-|\.{1,2}$)[\w.-]{1,100}$/i;

const submissionShow = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      state: Schema.String,
      cloud_state: Schema.optionalKey(Schema.NullOr(Schema.String)),
      body: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ state: Schema.optionalKey(Schema.NullOr(Schema.String)) })),
      ),
    }),
  ),
);

/** OWNER/REPO of a GitHub origin in any form git accepts for github.com; null for any other host. */
function githubProject(origin: string): string | null {
  const path = GITHUB_ORIGIN.exec(origin.trim())?.[1]
    ?.replace(/\/+$/, "")
    .replace(/\.git$/i, "");
  return path !== undefined && GITHUB_PROJECT.test(path) ? path.toLowerCase() : null;
}

function cloudProblem(message: string): NonNullable<AgentdCloudSetup["problem"]> {
  return cloudSetupProblem(message) ?? "balance";
}

function commandError(message: string, notSetUp = false) {
  return new AgentdCommandError({ message, notSetUp });
}

function offerError(message: string, notSetUp = false): AgentdCommandError {
  if (notSetUp) return commandError(CLOUD_REASONS.setup, true);
  const problem = cloudSetupProblem(message);
  const github = cloudGitHubRefusal(message);
  return new AgentdCommandError({
    message: cloudReason(message) ?? CLOUD_REASONS.submit,
    notSetUp: problem === "setup",
    ...(github === null ? {} : { cloudGitHubRefusal: github }),
  });
}

const unknownOutcome = (message = UNKNOWN_OUTCOME) =>
  new AgentdCommandError({ message, notSetUp: false, outcomeUnknown: true });

/** A cloud job's one-line reason: why it failed, or a setup problem agentd is still waiting on. */
export function cloudJobNote(
  state: string | null,
  messages: ReadonlyArray<string | null | undefined>,
): string | null {
  const failure = state === null ? null : cloudFailureReason(state, messages);
  if (failure !== null) return failure;
  for (const message of messages) {
    if (!message) continue;
    // An explicit cloud task Console or the Job API refused is parked, its code leading the park.
    const refused = routeRefusalReason(message);
    if (refused !== null) return refused;
    const problem = cloudSetupProblem(message);
    if (problem !== null) return CLOUD_REASONS[problem];
  }
  return null;
}

function readBalance(stdout: string) {
  const parsed = balanceJson(stdout);
  if (parsed._tag === "None") return { ...emptySetup, balanceText: stdout.trim() || null };
  const details = balanceDetails(parsed.value);
  const balanceUsd = decimalAmount(
    details._tag === "Some" ? (details.value.available_usd ?? details.value.balance_usd) : null,
  );
  return {
    ...emptySetup,
    // Read with the key: a null balance here is Console's to withhold, not a missing sign-in.
    ...(details._tag === "Some" ? { accountRead: true } : {}),
    balanceUsd,
    plan: details._tag === "Some" ? planUsage(details.value.plan) : null,
    routeSetting: details._tag === "Some" ? routeSettingOf(details.value.route) : null,
    defaultBudget:
      details._tag === "Some" && isCloudTask(details.value.default_budget)
        ? details.value.default_budget
        : null,
  };
}

export const makeAgentdCloud = Effect.fn("AgentdCloud.make")(function* (deps: {
  readonly binary: Effect.Effect<string, AgentdError>;
  readonly run: (
    argv: ReadonlyArray<string>,
    options?: { readonly command?: string; readonly stdin?: string },
  ) => Effect.Effect<string, AgentdError>;
  readonly runProcess: ProcessRunner["Service"]["run"];
  readonly isAbsolute: (path: string) => boolean;
  readonly args: (
    build: () => ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<string>, AgentdError>;
  readonly platform: string;
  /** Whose key a file on this host holds; null when it can't be read or told. */
  readonly keyProvider: (path: string) => Effect.Effect<"anthropic" | "openai" | null>;
  /** The desktop app chose agentd: its bundled one, or one on PATH that is newer. */
  readonly bundled: boolean;
  readonly planFiles: CloudPlanFiles;
}) {
  const { binary, run, runProcess, isAbsolute, args, platform, keyProvider, bundled, planFiles } =
    deps;
  // A second Start for a project waits on agentd's answer to the first, in this server too.
  const inFlight = new Set<string>();
  const capabilities = yield* Cache.makeWith(
    ([command]: readonly [string, string]) =>
      // Every Engine prints this help whole and exits 0. A non-zero exit (crashed, cut off) or no
      // usage is no answer, never "no cloud", even with part of the usage printed: the cache keeps
      // only answers.
      run(agentdArgs.cloudHelp(), { command }).pipe(
        Effect.filterOrFail(
          (help) => /usage/i.test(help),
          () => commandError("LibraOS Engine did not answer the Cloud Workers probe."),
        ),
        Effect.map((help): CloudFeatures => ({
          cloud: /(?:^|[\s[|])--cloud(?=[\s\]|=,]|$)/u.test(help),
          subscription: /--claude-token-file\b/.test(help),
          codex: /--codex-auth-file\b/.test(help),
          where: /(?:^|[\s[|])--where(?=[\s\]|=,]|$)/u.test(help) && /--push\b/.test(help),
          endpoint: /--model-endpoint\b/.test(help),
        })),
      ),
    { capacity: 16, timeToLive: (exit) => (Exit.isSuccess(exit) ? "Infinity" : 0) },
  );
  // `help cloud` came with `cloud setup --key-file` (v0.1.15). An earlier Engine refuses it as an
  // unknown command, the one answer that says an upgrade adds setup. Anything else without usage
  // and a clean exit (timed out, crashed, cut off) is no answer: not kept, never an older Engine.
  const cloudCommands = yield* Cache.makeWith(
    ([command]: readonly [string, string]) =>
      run(agentdArgs.cloudCommands(), { command }).pipe(
        Effect.filterOrFail(
          (help) => /usage/i.test(help),
          () => commandError("LibraOS Engine did not answer the cloud command probe."),
        ),
        Effect.map((help) => ({ ...cloudCommandsOf(help), older: false })),
        Effect.catchTags({
          AgentdCommandError: (error) =>
            !error.notSetUp && /^error: unknown command help\b/m.test(error.message)
              ? Effect.succeed({ setup: false, github: false, older: true })
              : Effect.fail(error),
        }),
      ),
    { capacity: 16, timeToLive: (exit) => (Exit.isSuccess(exit) ? "Infinity" : 0) },
  );
  // `new --idem` came to Engine after `--where`: an Engine between the two refuses the flag.
  const newKeys = yield* Cache.makeWith(
    ([command]: readonly [string, string]) =>
      run(agentdArgs.newHelp(), { command }).pipe(
        Effect.filterOrFail(
          (help) => /usage/i.test(help),
          () => commandError("LibraOS Engine did not answer the new task probe."),
        ),
        Effect.map((help) => /(?:^|[\s[|])--idem(?=[\s\]|=,]|$)/u.test(help)),
      ),
    { capacity: 16, timeToLive: (exit) => (Exit.isSuccess(exit) ? "Infinity" : 0) },
  );
  const cloudAgentd = Effect.gen(function* () {
    const command = yield* binary;
    const version = (yield* run(agentdArgs.version(), { command })).trim();
    const features = yield* Cache.get(capabilities, [command, version]);
    return features.cloud ? { command, version, features } : null;
  });

  const configured = (command: string, key: Parameters<typeof agentdArgs.configGet>[0]) =>
    run(agentdArgs.configGet(key), { command }).pipe(
      Effect.map(configText),
      Effect.orElseSucceed(() => null),
    );

  // Each plan's credential as agentd reports it: its report, else the config keys.
  const readSubscription = Effect.fn("AgentdCloud.subscription")(function* (
    command: string,
    features: CloudFeatures,
  ) {
    // For a client from before planSetup, which offers no setup on Windows.
    const setupUnavailable = platform === "win32";
    const today = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
    // Only found while ChatGPT isn't set up: agentd checks what it holds when it is chosen.
    const signIn = (codex: AgentdCloudPlanState) =>
      codex.supported && !codex.configured ? planFiles.codexSignIn : Effect.succeed(null);
    if (features.codex) {
      const report = yield* run(agentdArgs.cloudSubscription(), { command }).pipe(
        Effect.map(subscriptionJson),
        Effect.orElseSucceed(() => null),
      );
      if (report?._tag === "Some") {
        const codex = planState(true, report.value.providers.codex, today);
        return {
          claude: planState(true, report.value.providers.claude, today),
          codex,
          setupUnavailable,
          planSetup: true,
          codexSignIn: yield* signIn(codex),
        } satisfies AgentdCloudSubscription;
      }
    }
    const [claudeFile, expires, codexFile] = yield* Effect.all(
      [
        configured(command, "cloud.claude_token_file"),
        configured(command, "cloud.claude_token_expires_about"),
        features.codex ? configured(command, "cloud.codex_auth_file") : Effect.succeed(null),
      ],
      { concurrency: 3 },
    );
    const codex = planState(features.codex, { configured: codexFile !== null, valid: null }, today);
    return {
      // Older agentd dates any nonempty file without checking it holds a setup-token: an estimate.
      claude: planState(
        true,
        { configured: claudeFile !== null, valid: null, expires_about: expires },
        today,
      ),
      codex,
      setupUnavailable,
      planSetup: true,
      codexSignIn: yield* signIn(codex),
    } satisfies AgentdCloudSubscription;
  });

  // Where `cloud setup` would send a key: [cloud] url, else LibraOS. Null when agentd won't say,
  // undefined when it gave no answer (timed out, unreadable), which a retry may get.
  const setupDestination = (command: string) =>
    run(agentdArgs.cloudSetupTarget(), { command }).pipe(
      Effect.map((stdout) => {
        const target = setupTarget(stdout);
        return target._tag === "Some" ? target.value.url : null;
      }),
      Effect.catchTags({
        AgentdCommandError: (error) =>
          Effect.succeed(gaveNoAnswer(error.message) ? undefined : null),
      }),
      Effect.orElseSucceed(() => null),
    );

  // Undefined when git didn't say whether there is an origin (timed out, couldn't start, or failed
  // reading the checkout's config): the origin is unknown. Only "no such remote" (exit 2) and "not a
  // git repository" are answers; LC_ALL=C keeps the latter in git's own words.
  const readOrigin = Effect.fn("AgentdCloud.readOrigin")(function* (cwd: string) {
    if (!isAbsolute(cwd) || cwd.includes("\0")) return null;
    const result = yield* runProcess({
      command: "git",
      args: ["remote", "get-url", "--", "origin"],
      cwd,
      env: { LC_ALL: "C" },
      timeout: "5 seconds",
      maxOutputBytes: 4096,
    }).pipe(Effect.option);
    if (result._tag === "None") return undefined;
    const { code, stdout, stderr } = result.value;
    if (code === 0) return githubProject(stdout);
    if (code === 2 || /not a git repository/i.test(stderr)) return null;
    return undefined;
  });
  const originProject = (cwd: string) =>
    readOrigin(cwd).pipe(Effect.map((project) => project ?? null));

  const github = yield* makeCloudGitHub({
    command: Effect.gen(function* () {
      const found = yield* cloudAgentd;
      if (found === null) return null;
      const { command, version } = found;
      const commands = yield* Cache.get(cloudCommands, [command, version]);
      if (!commands.github) return null;
      const destination = yield* setupDestination(command);
      if (destination == null)
        return yield* commandError(
          "LibraOS Engine couldn’t tell which Cloud Workers service it uses.",
        );
      return isLibraosJobApi(destination) ? command : null;
    }),
    readOrigin,
    runProcess,
  });

  const cloudCommand = cloudAgentd.pipe(Effect.map((found) => found?.command ?? null));
  const repos = makeCloudRepos({ command: cloudCommand, runProcess });
  const estimate = makeCloudEstimate({ command: cloudCommand, run });

  const cloudSetup = Effect.fn("AgentdCloud.setup")(function* ({
    cwd,
    includeBalance,
  }: AgentdCloudSetupInput) {
    const probed = yield* cloudAgentd.pipe(Effect.timeout("20 seconds"), Effect.result);
    // Only an agentd that answered without cloud lacks it; one that didn't answer may have it.
    if (probed._tag === "Failure") return { ...emptySetup, supported: true, unreachable: true };
    const found = probed.success;
    if (found === null) return { ...emptySetup, supported: false };
    const { command, version, features } = found;
    const origin = cwd === null ? null : yield* readOrigin(cwd);
    const project = origin ?? null;
    // None: Engine didn't say whether it has `cloud setup`. The rest is read all the same.
    const commands = yield* Cache.get(cloudCommands, [command, version]).pipe(Effect.option);
    const known = commands._tag === "Some" ? commands.value : null;
    const destination = known?.setup === true ? yield* setupDestination(command) : null;
    const setupUrl = destination ?? null;
    const base = {
      supported: true,
      // Absent unless Engine named `cloud setup`, or is older than it: an upgrade adds it then,
      // of Engine or, for the desktop app's own, of the app.
      ...(known !== null && (known.setup || known.older) ? { canConfigure: known.setup } : {}),
      ...(known?.older === true && !bundled ? { setupNeedsUpgrade: true } : {}),
      setupUrl,
      subscription: null,
      ...(features.where ? { routing: true } : {}),
      ...(known?.github === true && isLibraosJobApi(setupUrl) ? { githubAvailable: true } : {}),
    };
    if (origin === undefined) return { ...emptySetup, ...base, checkoutUnknown: true };
    // A checkout without a GitHub origin still reads the account: the task names its repository.
    if (!includeBalance) return { ...emptySetup, ...base, project };
    // A read with no answer (timed out, unreadable) says nothing of whether the account has a key.
    // A key the Job API refuses is no key: setup, which a new key may replace.
    const readAccount = run(agentdArgs.cloudBalance(), { command }).pipe(
      Effect.map((stdout) => ({ balance: readBalance(stdout), answered: true })),
      Effect.catchTags({
        AgentdCommandError: (error) => {
          const rejected = !error.notSetUp && cloudKeyRejected(error.message);
          return Effect.succeed({
            balance: {
              ...emptySetup,
              problem:
                error.notSetUp || rejected ? ("setup" as const) : cloudProblem(error.message),
              ...(rejected ? { keyRejected: true } : {}),
            },
            answered: !gaveNoAnswer(error.message),
          });
        },
      }),
    );
    const [{ balance, answered }, subscription, modelSource] = yield* Effect.all(
      [
        readAccount,
        features.subscription
          ? readSubscription(command, features)
          : Effect.succeed<AgentdCloudSubscription | null>(null),
        features.where
          ? configured(command, "cloud.model_access").pipe(Effect.map(modelSourceOf))
          : Effect.undefined,
      ],
      { concurrency: 3 },
    );
    return {
      ...balance,
      ...base,
      project,
      subscription,
      ...(modelSource === undefined ? {} : { modelSource }),
      // Retry: Engine didn't say whether the account has a key, or, for one that needs setup,
      // whether it can set it up or where the key would go.
      ...(!answered ||
      (balance.problem === "setup" && (commands._tag === "None" || destination === undefined))
        ? { unreachable: true }
        : {}),
    } satisfies AgentdCloudSetup;
  });

  const cloudConfigure = Effect.fn("AgentdCloud.configure")(function* ({
    key,
    url,
  }: AgentdCloudConfigureInput) {
    const secret = key.trim();
    if (secret === "" || /[\r\n\0]/.test(secret))
      return yield* commandError("Paste the account key on one line.");
    const unanswered = () =>
      commandError("LibraOS Engine didn’t answer, so the key wasn’t sent. Try again.");
    const found = yield* cloudAgentd.pipe(
      Effect.catchTags({ AgentdCommandError: () => Effect.fail(unanswered()) }),
    );
    const older = bundled ? UPDATE_APP_SETUP : UPGRADE_SETUP;
    if (found === null) return yield* commandError(older);
    const commands = yield* Cache.get(cloudCommands, [found.command, found.version]).pipe(
      Effect.mapError(unanswered),
    );
    if (!commands.setup) return yield* commandError(commands.older ? older : SETUP_NOT_OFFERED);
    // agentd never prints the key; the reason is scrubbed of it all the same.
    const scrub = (message: string) => message.split(secret).join("[redacted]");
    const argv = yield* args(() => agentdArgs.cloudConfigure(url));
    const stdout = yield* run(argv, {
      command: found.command,
      stdin: `${secret}\n`,
    }).pipe(
      Effect.mapError((error) =>
        error._tag === "AgentdCommandError"
          ? commandError(scrub(cloudSetupReason(error.message)), error.notSetUp)
          : error,
      ),
    );
    const result = configuredResult(stdout);
    const balance = result._tag === "Some" ? result.value.balance : null;
    return {
      balanceUsd: decimalAmount(balance?.available_usd ?? balance?.balance_usd),
    } satisfies AgentdCloudConfigured;
  });

  // A plan set up through agentd, which checks the file and refuses one it can't use, keeping the
  // setting it had. Never a file the caller names: a pasted token, or Codex's own auth.json here.
  const cloudPlanSetup = Effect.fn("AgentdCloud.planSetup")(function* (
    input: AgentdCloudPlanSetupInput,
  ) {
    const token = input.plan === "claude" ? input.token.trim() : null;
    if (token !== null && !CLAUDE_SETUP_TOKEN.test(token))
      return yield* commandError(
        "Paste the token claude setup-token printed, on one line. It starts with sk-ant-oat.",
      );
    const found = yield* cloudAgentd;
    if (found === null || !found.features.subscription)
      return yield* commandError(UPGRADE_SUBSCRIPTION);
    if (input.plan === "codex" && !found.features.codex)
      return yield* commandError(UPGRADE_CHATGPT);
    const { command } = found;
    // agentd never prints the token; its reasons are scrubbed of it all the same.
    const scrub = (message: string) =>
      token === null ? message : message.split(token).join("[redacted]");
    const point = (file: string) =>
      args(() => agentdArgs.setCloudPlanFile(input.plan, file)).pipe(
        Effect.flatMap((argv) => run(argv, { command })),
        Effect.mapError((error) =>
          error._tag === "AgentdCommandError"
            ? commandError(scrub(error.message), error.notSetUp)
            : error,
        ),
      );
    if (token === null) {
      const file = yield* planFiles.codexSignIn;
      if (file === null)
        return yield* commandError(
          "Codex has no sign-in saved in a file on this machine. Run codex login in a terminal, choosing Sign in with ChatGPT.",
        );
      yield* point(file);
      return {};
    }
    const previous = yield* configured(command, "cloud.claude_token_file");
    const file = yield* planFiles.writeClaudeToken(token);
    // Each save is a new file, so a refused token never replaces the one agentd reads.
    yield* point(file).pipe(Effect.tapError(() => planFiles.removeClaudeToken(file)));
    // The token it replaced goes once nothing reads it, if this app saved it.
    if (previous !== null && previous !== file) yield* planFiles.removeClaudeToken(previous);
    return {};
  });

  // The chosen plan's configured file, always named: with no flag agentd runs on whichever plan
  // is set up, which may not be the one chosen.
  const boundPlan = Effect.fn("AgentdCloud.boundPlan")(function* (
    command: string,
    input: AgentdCloudTaskInput,
  ) {
    const codex = input.cloud.plan === "codex";
    const file = yield* run(
      agentdArgs.configGet(codex ? "cloud.codex_auth_file" : "cloud.claude_token_file"),
      { command },
    ).pipe(
      Effect.map(configText),
      Effect.mapError(() =>
        commandError(
          codex
            ? "LibraOS Engine couldn’t read which ChatGPT sign-in is set up, so nothing was submitted. Try again."
            : "LibraOS Engine couldn’t read which Claude token is set up, so nothing was submitted. Try again.",
        ),
      ),
    );
    if (file === null || !isKeyFile(file) || !isAbsolute(file))
      return yield* commandError(
        codex ? CLOUD_REASONS.chatgptAuth : CLOUD_REASONS.subscriptionToken,
      );
    return {
      ...input,
      cloud: { ...input.cloud, ...(codex ? { codexAuthFile: file } : { claudeTokenFile: file }) },
    };
  });

  /** Whether this Engine places tasks itself; false for an older one or none that answers. */
  const routing = cloudAgentd.pipe(
    Effect.map((found) => found?.features.where === true),
    Effect.orElseSucceed(() => false),
  );

  /** Whether this Engine's `new` takes `--idem`; false for an older one or none that answers. */
  const newIdem = Effect.gen(function* () {
    const command = yield* binary;
    const version = (yield* run(agentdArgs.version(), { command })).trim();
    return yield* Cache.get(newKeys, [command, version]);
  }).pipe(Effect.orElseSucceed(() => false));

  const setModelSource = Effect.fn("AgentdCloud.setModelSource")(function* (
    modelSource: AgentdCloudModelSource,
  ) {
    const found = yield* cloudAgentd;
    if (found === null || !found.features.where) return yield* commandError(UPGRADE_ROUTING);
    yield* run(agentdArgs.setCloudModelSource(modelSource), { command: found.command });
    return {};
  });

  const startCloudTask = Effect.fn("AgentdCloud.startTask")(function* (
    input: AgentdCloudTaskInput,
    gatewayEndpoint: AgentdCloudEndpoint | null = null,
  ) {
    if (!isCloudTask(input.cloud.budget))
      return yield* commandError("Enter a positive dollar cap for this cloud task.");
    const subscribed = input.cloud.modelAccess === "subscription";
    const planFile =
      input.cloud.plan === "codex" ? input.cloud.codexAuthFile : input.cloud.claudeTokenFile;
    if (subscribed && input.cloud.plan === undefined)
      return yield* commandError("Choose the plan this cloud task runs on.");
    if (subscribed && planFile !== undefined && !(isKeyFile(planFile) && isAbsolute(planFile)))
      return yield* commandError(
        "Enter the absolute path of the credential file on the selected machine.",
      );
    const gateway = input.cloud.gateway !== undefined;
    const endpoint = gateway ? gatewayEndpoint : null;
    if (
      gateway &&
      (input.cloud.modelAccess !== "byok" ||
        input.cloud.anthropicKeyFile !== undefined ||
        input.cloud.openaiKeyFile !== undefined)
    )
      return yield* commandError(
        "A cloud task on your own gateway uses the gateway’s key alone, with no other model access or key files.",
      );
    if (gateway && endpoint === null)
      return yield* commandError(
        "That gateway is no longer in Providers, so nothing was submitted.",
      );
    if (input.cloud.modelAccess === "byok" && !gateway) {
      const files = [input.cloud.anthropicKeyFile, input.cloud.openaiKeyFile].filter(
        (file) => file !== undefined,
      );
      if (files.length === 0 || !files.every((file) => isKeyFile(file) && isAbsolute(file))) {
        return yield* commandError(
          "Enter at least one absolute provider key-file path on the selected machine.",
        );
      }
      // agentd reads either field's file as a key, so a swapped file fails only on the worker.
      // Checked here too, for callers that can't read files: only a recognised other provider's
      // key is refused, and an unreadable file stays agentd's to report.
      const fields = [
        ["anthropic", input.cloud.anthropicKeyFile],
        ["openai", input.cloud.openaiKeyFile],
      ] as const;
      for (const [field, file] of fields) {
        if (file === undefined) continue;
        const holds = yield* keyProvider(file);
        if (holds !== null && holds !== field)
          return yield* new AgentdCommandError({
            message:
              field === "openai"
                ? "The file in the OpenAI key field holds an Anthropic key, so nothing was submitted. Put each key file in its own provider’s field."
                : "The file in the Anthropic key field holds an OpenAI key, so nothing was submitted. Put each key file in its own provider’s field.",
            notSetUp: false,
            wrongKeyFile: field,
          });
      }
    }
    const found = yield* cloudAgentd;
    if (found === null)
      return yield* commandError("This version of LibraOS Engine does not support Cloud Workers.");
    const { command, features } = found;
    if (endpoint !== null && !features.endpoint)
      return yield* commandError(bundled ? UPDATE_APP_ENDPOINT : UPGRADE_ENDPOINT);
    if (subscribed && !features.subscription) return yield* commandError(UPGRADE_SUBSCRIPTION);
    if (subscribed && input.cloud.plan === "codex" && !features.codex)
      return yield* commandError(UPGRADE_CHATGPT);
    const resolved =
      subscribed && planFile === undefined ? yield* boundPlan(command, input) : input;
    const project = input.cloud.project?.toLowerCase() ?? (yield* originProject(input.cwd));
    if (project === null) return yield* commandError(originError);
    if (inFlight.has(project))
      return yield* commandError(
        `A Cloud Workers submission for ${project} is in progress. Wait for it before starting another.`,
      );
    inFlight.add(project);
    return yield* submitCloudTask(command, project, resolved, endpoint).pipe(
      Effect.ensuring(Effect.sync(() => inFlight.delete(project))),
    );
  });

  const submitCloudTask = Effect.fn("AgentdCloud.submit")(function* (
    command: string,
    project: string,
    input: AgentdCloudTaskInput,
    endpoint: AgentdCloudEndpoint | null,
  ) {
    const session = submissionSession(project);
    const fingerprint = submissionFingerprint(input, project);
    const agentd = (build: () => ReadonlyArray<string>) =>
      args(build).pipe(Effect.flatMap((argv) => run(argv, { command })));
    const reservation = agentd(() => agentdArgs.submissionPins(session)).pipe(
      Effect.map((stdout) => currentReservation(stdout, session)),
      Effect.filterOrFail(
        (current): current is Reservation | null => current !== undefined,
        () => unknownOutcome(),
      ),
      Effect.mapError(() =>
        unknownOutcome(
          "LibraOS Engine couldn’t check this project’s earlier Cloud Workers submission, so nothing was submitted. Try again.",
        ),
      ),
    );
    // The task agentd recorded for a submission and the draft that made it (null for an older
    // version's, which names none); null when it has none.
    const recorded = (id: string) =>
      agentd(() => agentdArgs.findSubmission(id)).pipe(
        Effect.map(foundHandoffs),
        Effect.flatMap((hits) =>
          hits === undefined || hits.length > 1
            ? Effect.fail(unknownOutcome())
            : Effect.forEach(hits, (hit) =>
                agentd(() => agentdArgs.show(hit)).pipe(Effect.map(submissionShow)),
              ),
        ),
        Effect.flatMap((shows) => {
          const show = shows[0];
          if (show === undefined) return Effect.succeed(null);
          const draft = show._tag === "Some" ? stateDraft(show.value.body?.state, id) : undefined;
          return show._tag === "Some" && draft !== undefined
            ? Effect.succeed({ handoff: show.value.id, draft })
            : Effect.fail(unknownOutcome());
        }),
        Effect.mapError(() => unknownOutcome()),
      );
    // agentd refused the offer before making a task, so the next Start need not ask before reusing
    // its key. The key itself is never given up: another server sharing this ledger may be offering
    // under it right now, and only one key per reservation keeps that to one paid job.
    const release = (id: string, attempt: string) =>
      agentd(() => agentdArgs.releaseSubmission(session, id, attempt)).pipe(Effect.ignore);
    const remember = (id: string, handoff: string) =>
      agentd(() => agentdArgs.rememberSubmission(session, id, handoff)).pipe(Effect.ignore);
    // A different draft than the one recorded is not sent: that task is the earlier submission's.
    const alreadyRecorded = (handoff: string, earlier: boolean): AgentdStartTaskResult =>
      earlier
        ? {
            id: handoff,
            started: false,
            earlier: true,
            note: `LibraOS Engine already recorded your earlier Cloud Workers submission for this project as task ${handoff}, so this one wasn’t sent. See it in Background tasks before starting again.`,
          }
        : {
            id: handoff,
            started: false,
            note: `LibraOS Engine already recorded this Cloud Workers submission as task ${handoff}. See it in Background tasks before starting again.`,
          };

    const current = yield* reservation;
    // A Replace answers a question about one unconfirmed reservation. Once that one names a task,
    // or another took its place, offering would start a second paid job beside it.
    const replacing = input.cloud.replaceSubmission;
    if (replacing !== undefined && current?.id === replacing && current.handoff !== null) {
      // The reservation already names its task: a failed search only loses which draft made it.
      const found = yield* recorded(replacing).pipe(Effect.orElseSucceed(() => undefined));
      return alreadyRecorded(
        found?.handoff ?? current.handoff,
        (found === undefined ? current.fingerprint : found?.draft) !== fingerprint,
      );
    }
    if (replacing !== undefined && current?.id !== replacing)
      return yield* commandError(
        "LibraOS Engine no longer holds the submission you chose to replace for this repository, so nothing was submitted. Press Start again.",
      );
    let submission: string;
    // An offer under an earlier reservation's key, whose task may be an earlier draft's.
    let reused = false;
    // This offer, which a refusal releases: never an earlier or later one under the same key.
    const attempt = newAttempt();
    if (current !== null && current.handoff === null) {
      const found = yield* recorded(current.id);
      if (found !== null) {
        yield* remember(current.id, found.handoff);
        return alreadyRecorded(found.handoff, (found.draft ?? current.fingerprint) !== fingerprint);
      }
      if (
        !current.released &&
        current.fingerprint !== fingerprint &&
        input.cloud.replaceSubmission !== current.id
      ) {
        return yield* new AgentdCommandError({
          message: REPLACE_UNCONFIRMED,
          notSetUp: false,
          replaceSubmission: current.id,
        });
      }
      // The same key again: agentd's --idem makes this the earlier offer, never a second one; a
      // different draft under it is refused once the earlier one made a task, and found above.
      submission = current.id;
      reused = true;
      // Recorded first, so a lost answer for this offer, even a retry of the same draft, asks the
      // next different one to replace it.
      yield* agentd(() =>
        agentdArgs.attemptSubmission(session, submission, fingerprint, attempt),
      ).pipe(
        Effect.mapError(() =>
          commandError(
            "LibraOS Engine couldn’t reserve this Cloud Workers submission, so nothing was submitted.",
          ),
        ),
      );
    } else {
      if (current !== null && current.handoff !== null) {
        const holder = current.handoff;
        const show = yield* agentd(() => agentdArgs.show(holder)).pipe(
          Effect.map(submissionShow),
          Effect.mapError(() => unknownOutcome()),
        );
        if (show._tag === "None") return yield* unknownOutcome();
        if (show.value.cloud_state === "submitting" && !CLOSED_STATES.has(show.value.state)) {
          return yield* commandError(
            `Task ${holder} for ${project} is still being submitted to Cloud Workers. Wait for it, or stop it in Background tasks, before starting another.`,
          );
        }
      }
      submission = nextSubmissionId(session, current?.id ?? null);
      yield* agentd(() =>
        agentdArgs.reserveSubmission(
          session,
          submission,
          current?.id ?? null,
          fingerprint,
          attempt,
        ),
      ).pipe(
        Effect.mapError(() =>
          commandError(
            "LibraOS Engine couldn’t reserve this Cloud Workers submission, so nothing was submitted.",
          ),
        ),
      );
      const saved = yield* reservation;
      if (saved?.id !== submission || saved.fingerprint !== fingerprint) {
        // This window offers nothing, so its reservation pin mustn't keep the winner's open.
        yield* release(submission, attempt);
        return yield* commandError(
          `Another window started a Cloud Workers submission for ${project}. Press Start to check it.`,
        );
      }
    }

    // A failure before the offer runs offered nothing under this attempt, so it is closed; the
    // reservation and its other attempts stay: another server sharing this ledger may already be
    // offering under it.
    const argv = yield* args(() =>
      agentdArgs.cloudOffer(input, project, submission, fingerprint, endpoint),
    ).pipe(Effect.tapError(() => release(submission, attempt)));
    yield* agentd(() => agentdArgs.appSession(input.cwd)).pipe(
      Effect.catchTags({
        AgentdCommandError: (error) =>
          Effect.fail(
            error.notSetUp
              ? offerError(error.message, true)
              : commandError("LibraOS Engine couldn’t prepare a session for the cloud task."),
          ),
      }),
      Effect.tapError(() => release(submission, attempt)),
    );
    // A ledger that can't be read leaves the outcome unknown, and the reservation kept.
    const reconcile = (said: string | null) =>
      recorded(submission).pipe(
        Effect.flatMap((found) => {
          if (found !== null && found.draft !== fingerprint)
            return remember(submission, found.handoff).pipe(
              Effect.as(alreadyRecorded(found.handoff, true)),
            );
          if (found !== null) {
            const handoff = found.handoff;
            const github = said === null ? null : cloudGitHubRefusal(said);
            return remember(submission, handoff).pipe(
              Effect.as({
                id: handoff,
                started: false,
                ...(github === null ? {} : { cloudGitHubRefusal: github }),
                note:
                  (said && cloudReason(said)) ??
                  `LibraOS Engine recorded task ${handoff} but didn’t confirm that Cloud Workers accepted it. Check Background tasks for updates.`,
              } satisfies AgentdStartTaskResult),
            );
          }
          const reason = said ? cloudReason(said) : null;
          // Released only when agentd said it refused the offer before making a task; a runner or
          // network failure may still have reached the Job API under this --idem key.
          if (reason === null || said === null || !refusedBeforeTask(said))
            return Effect.fail(unknownOutcome());
          const privateFile = said ? openKeyFile(said) : null;
          const github = cloudGitHubRefusal(said);
          return release(submission, attempt).pipe(
            Effect.andThen(
              Effect.fail(
                new AgentdCommandError({
                  message: reason,
                  notSetUp: false,
                  ...(github === null ? {} : { cloudGitHubRefusal: github }),
                  ...(privateFile === null ? {} : { privateFile }),
                }),
              ),
            ),
          );
        }),
      );
    const offered = yield* run(argv, { command }).pipe(Effect.result);
    if (offered._tag === "Failure") {
      const error = offered.failure;
      if (error._tag !== "AgentdCommandError") return yield* error;
      if (error.notSetUp) {
        yield* release(submission, attempt);
        return yield* offerError(error.message, true);
      }
      return yield* reconcile(error.message);
    }
    const receipt = offerReceipt(offered.success);
    if (receipt._tag === "None") return yield* reconcile(null);
    const { handoff: id, cloud } = receipt.value;
    // agentd answers a reused key only for the same request, whose --state names this draft; a
    // task the ledger shows as another draft's is that one's all the same. An unread ledger leaves
    // the receipt to stand.
    if (reused) {
      const owner = yield* recorded(submission).pipe(Effect.orElseSucceed(() => null));
      if (owner !== null && owner.handoff === id && owner.draft !== fingerprint) {
        yield* remember(submission, id);
        return alreadyRecorded(id, true);
      }
    }
    yield* remember(submission, id);
    const refusal = cloud?.error ? offerError(cloud.error) : null;
    const note = refusal
      ? refusal.message
      : cloud === undefined
        ? "LibraOS Engine did not confirm that Cloud Workers accepted the task. Check Background tasks for updates."
        : null;
    return {
      id,
      started: note === null,
      note,
      ...(refusal?.cloudGitHubRefusal === undefined
        ? {}
        : { cloudGitHubRefusal: refusal.cloudGitHubRefusal }),
    } satisfies AgentdStartTaskResult;
  });

  return {
    cloudSetup,
    cloudConfigure,
    cloudPlanSetup,
    startCloudTask,
    originProject,
    github,
    repos,
    estimate,
    routing,
    newIdem,
    setModelSource,
  };
});
