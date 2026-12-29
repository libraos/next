import type {
  AgentdError,
  AgentdWorkspaceGatewayKey,
  AgentdWorkspaceGatewayKeyInput,
} from "@t3tools/contracts/agentd";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import {
  LIBRAOS_DEVICE_CLIENT_ID,
  LIBRAOS_JOB_API_URL,
  libraosGatewayOrigin,
  LibraosGatewayError,
  type LibraosGatewayAgentdSetup,
  type LibraosGatewayCheckout,
  type LibraosGatewayCredits,
  type LibraosGatewayModel,
  type LibraosGatewayPlans,
  type LibraosCloudRouteSetting,
  type LibraosPlanOverageResult,
  type LibraosPlanResetUseResult,
  type LibraosPlanResets,
  type LibraosTeamUsage,
  type LibraosGatewaySignIn,
  type LibraosGatewaySignInPurpose,
  type LibraosGatewayStatus,
} from "@t3tools/contracts/libraosGateway";
import type {
  LibraosNewTeam,
  LibraosTeam,
  LibraosTeamAccounts,
  LibraosTeamBillingOnlyResult,
  LibraosTeamInviteByLinkResult,
  LibraosTeamInviteInput,
  LibraosTeamInviteResult,
  LibraosTeamMemberLimitResult,
  LibraosTeamsSummary,
  LibraosTeamSwitchResult,
} from "@t3tools/contracts/libraosTeams";
import {
  type ProviderInstanceConfig,
  type ProviderInstanceConfigMap,
  ProviderDriverKind,
} from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Signature from "effect/crypto/Signature";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { AgentdBridge } from "../agentd/AgentdBridge.ts";
import { retryConsoleRateLimit } from "../agentd/consoleRateLimit.ts";
import {
  type OwnSignIn,
  ownSignInToken,
  signOutWorkspaceSignIn,
} from "../agentd/workspaceRelay.ts";
import {
  GatewayMcpService,
  LIBRAOS_GATEWAY_MCP_ID,
  libraosGatewayMcpTarget,
} from "../agentd/GatewayMcp.ts";
import { EnvironmentAuth } from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { PUBLISH_AGENT_ACTIVITY_SECRET } from "../cloud/config.ts";
import { getOrCreateEnvironmentKeyPairFromSecretStore } from "../cloud/environmentKeys.ts";
import * as ServerConfig from "../config.ts";
import {
  ensureNoOtherRelay,
  ensureRemoteClientsAllowed,
  forgetLibraosRelay,
  type LibraosRelayError,
  relayTurnedOff,
  turnOnLibraosRelay,
} from "../agentd/relay/libraosRelay.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { applyDevLibraosOrigins } from "./consoleOrigin.ts";
import {
  companyKeyFile,
  type CompanyKeySeen,
  type CompanySignIn,
  makeCompanyGatewayKey,
} from "./companyGatewayKey.ts";
import { type ConsoleSend, consoleTeamsClient } from "./consoleTeams.ts";
import {
  closedWithKey,
  type CompanyKeyAnswer,
  companyKeyOf,
  readCheckoutAnswer,
  readCloudRouteAnswer,
  readCompanyKeyAnswer,
  readCreditsAnswer,
  readPlanOverageAnswer,
  readPlanResetUseAnswer,
  readPlanResetsAnswer,
  readTeamUsageAnswer,
  readPlansAnswer,
  withCompanySetUp,
  withEnterpriseAccount,
  withEnterpriseCredits,
  withEnterprisePlans,
  type UsageRefusal,
} from "./gatewayCredits.ts";
import { bindProofKey, forgetProofKey, readProofKey } from "./deviceProofKey.ts";
import { forgetDeviceSession, keepDeviceSession, readDeviceSession } from "./deviceSession.ts";
import {
  askGatewayModels,
  enterpriseMarkerFile,
  type GatewayModelsAnswer,
} from "./gatewayKeyModels.ts";
import { LibraosModelsHere } from "./libraosModelsHere.ts";
import { gatewayAgentsPendingFile, handedGatewayKeyFile } from "./handedGatewayKey.ts";
import {
  GATEWAY_INSTANCE_IDS,
  GATEWAY_KEY_SECRET,
  gatewayProviderInstances,
  LIBRAOS_PI_TARGET,
  libraosPiModels,
  opencodeOwnGatewayKey,
  readGatewayKey,
  savedLibraosPiModels,
  withEnterpriseSavedModels,
  withGatewayModels,
  withShortGatewayNames,
} from "./gatewaySetup.ts";
import {
  backfillPiOnce,
  choosePiFirstRunDefault,
  clearFirstRunDefault,
  hadPiGatewayAgent,
  piGatewayAgentDir,
  removePiGatewayAgentDir,
  writePiGatewayAgentDir,
} from "./piGatewayAgent.ts";
import {
  ACCOUNT_SECRET_NAME,
  clientAccount,
  cloudRefusal,
  DEVICE_GRANT_TYPE,
  gatewayKeyName,
  parseCloudKey,
  parseDeviceCode,
  parseGatewayKey,
  parseStoredAccount,
  readTokenAnswer,
  sameJobApi,
  serializeStoredAccount,
  SLOW_DOWN_SECONDS,
  type DeviceCode,
  type StoredAccount,
  type TokenAnswer,
} from "./deviceSignIn.ts";

export class LibraosGateway extends Context.Service<
  LibraosGateway,
  {
    readonly status: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** Checks the key with the Gateway, keeps it, gives it to agentd and adds the Gateway agents. */
    readonly connect: (key: string) => Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** Removes the key, its agentd key file and the Gateway agents, here only. */
    readonly disconnect: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** Changes whenever a key is connected, replaced or removed, so a cached read can tell. */
    readonly keyRevision: Effect.Effect<number>;
    /**
     * Asks the Gateway for the key's models again and gives the Gateway agents the new list; a
     * refused key leaves them none. An unreachable Gateway leaves the last list.
     */
    readonly refreshModels: Effect.Effect<void>;
    /** Gives a key connected before the Gateway had a Pi agent that agent, once; runs at start. */
    readonly backfillPi: Effect.Effect<void>;
    /** The same for Antigravity · LibraOS; one the user removed later stays removed. */
    readonly backfillAntigravity: Effect.Effect<void>;
    /** Gives the Gateway agents still named as before 0.5.1 the shorter name, once; runs at start. */
    readonly shortenNames: Effect.Effect<void>;
    /**
     * Starts a LibraOS device sign-in for `purpose` (see LibraosGatewaySignIn): a Gateway key, its
     * revocation, a Cloud Workers key, or this computer's relay host. The token never leaves it.
     */
    readonly signInStart: (
      purpose: LibraosGatewaySignInPurpose,
    ) => Effect.Effect<LibraosGatewaySignIn, LibraosGatewayError>;
    /** Waits for the sign-in to end: the status after it, or why it ended (expiry, denial, Cancel). */
    readonly signInWait: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    readonly signInCancel: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
    /** The connected key's balance from Console; null when none is connected or Console has none. */
    readonly credits: Effect.Effect<LibraosGatewayCredits | null, LibraosGatewayError>;
    /**
     * The person's own gateway for workspaces, set or cleared in Settings: one their LibraOS
     * account had set here is theirs to replace, and isn't set again (core#2155) before they ask for
     * it, with `company` (core#2211).
     */
    readonly workspaceGatewayKey: (
      input: AgentdWorkspaceGatewayKeyInput,
    ) => Effect.Effect<AgentdWorkspaceGatewayKey, AgentdError>;
    /**
     * Waits for a new company gateway key to be set here, and names the workspaces that gateway had
     * closed because the key before it ended: they are to be opened again.
     */
    readonly closedWorkspaces: Effect.Effect<ReadonlyArray<string>>;
    /**
     * Waits for a new company gateway key to be set here, and names its gateway: the keys of the
     * workspaces that run there can have ended with the one before it.
     */
    readonly newCompanyKey: Effect.Effect<string>;
    /**
     * The company gateway whose key LibraOS Engine may still hold for an account that isn't signed
     * in here any more; null when there is none.
     */
    readonly companyKeyLeaving: Effect.Effect<string | null>;
    /** Asks Console for a Stripe Checkout of `usd`; the person pays in their browser. */
    readonly checkout: (usd: number) => Effect.Effect<LibraosGatewayCheckout, LibraosGatewayError>;
    /** Console's plans for the connected key's account; null when none is connected or none sold. */
    readonly plans: Effect.Effect<LibraosGatewayPlans | null, LibraosGatewayError>;
    /** The account's "Run tasks on" in Console (PATCH /v1/account/settings); owners only. */
    readonly setCloudRoute: (
      setting: LibraosCloudRouteSetting,
    ) => Effect.Effect<{}, LibraosGatewayError>;
    /**
     * The account's "Use credits after the plan limit" in Console (PATCH /v1/account/settings);
     * owners only. `unsupported` from a Console that cannot change it from the app.
     */
    readonly setPlanOverage: (
      on: boolean,
    ) => Effect.Effect<LibraosPlanOverageResult, LibraosGatewayError>;
    /** Asks Console for a Stripe Checkout of a plan; the person subscribes in their browser. */
    readonly planCheckout: (
      plan: string,
    ) => Effect.Effect<LibraosGatewayCheckout, LibraosGatewayError>;
    /**
     * The account's usage limit resets (GET /v1/plan/resets); null when none is connected or
     * Console has no resets yet.
     */
    readonly planResets: Effect.Effect<LibraosPlanResets | null, LibraosGatewayError>;
    /** Each person's use of the Team plan, for its owner's key; null for anyone else's. */
    readonly teamUsage: Effect.Effect<LibraosTeamUsage | null, LibraosGatewayError>;
    /** Uses one reset (POST /v1/plan/resets/{id}/use); a refusal comes back as Console's code. */
    readonly usePlanReset: (
      id: string,
    ) => Effect.Effect<LibraosPlanResetUseResult, LibraosGatewayError>;
    /** The person's accounts and Teams (GET /v1/me/accounts); null without a key or from an older Console. */
    readonly teamAccounts: Effect.Effect<LibraosTeamAccounts | null, LibraosGatewayError>;
    /** All teams' rows and totals (GET /v1/me/teams/summary); null as teamAccounts. */
    readonly teamsSummary: Effect.Effect<LibraosTeamsSummary | null, LibraosGatewayError>;
    /** The key's account for its owner or a Viewer (GET /v1/team); null for a Member too. */
    readonly team: Effect.Effect<LibraosTeam | null, LibraosGatewayError>;
    readonly teamInvite: (
      input: LibraosTeamInviteInput,
    ) => Effect.Effect<LibraosTeamInviteResult, LibraosGatewayError>;
    readonly teamRevokeInvite: (id: string) => Effect.Effect<{}, LibraosGatewayError>;
    readonly teamRemoveMember: (id: string) => Effect.Effect<{}, LibraosGatewayError>;
    readonly teamSetMemberLimit: (
      id: string,
      limitPercent: number | null,
    ) => Effect.Effect<LibraosTeamMemberLimitResult, LibraosGatewayError>;
    readonly teamSetBillingOnly: (
      billingOnly: boolean,
      confirmExtraSeat: boolean,
    ) => Effect.Effect<LibraosTeamBillingOnlyResult, LibraosGatewayError>;
    /** "Generate invite links" for the key's Team (PATCH /v1/account/settings); owner only. */
    readonly teamSetInviteByLink: (
      inviteByLink: boolean,
    ) => Effect.Effect<LibraosTeamInviteByLinkResult, LibraosGatewayError>;
    /**
     * Asks Console for a key of another of the person's accounts (POST /v1/me/switch) and connects
     * it in place of this one, which Console revokes.
     */
    readonly switchTeam: (
      accountId: string,
    ) => Effect.Effect<LibraosTeamSwitchResult, LibraosGatewayError>;
    /** Opens a Team the person manages (POST /v1/teams); it is listed once its checkout is paid. */
    readonly newTeam: (name: string) => Effect.Effect<LibraosNewTeam, LibraosGatewayError>;
    /** Signals each time a connect replaces the stored key with a different one. */
    readonly subscribeKeyChanges: Effect.Effect<PubSub.Subscription<void>, never, Scope.Scope>;
    /** One item each time an account signs in or out here. */
    readonly subscribeAccountChanges: Effect.Effect<PubSub.Subscription<void>, never, Scope.Scope>;
    /**
     * A key a connecting computer handed this workspace's server goes, with its agents, once the
     * workspace's own gateway gives its models (core#2138); true when one went. The person's stays.
     */
    readonly dropHandedKey: Effect.Effect<boolean, LibraosGatewayError>;
  }
>()("t3/gateway/LibraosGateway") {}

const CLOUD_TIMEOUT = Duration.seconds(20);
const REVOKED_NOTICE = "The key was revoked in LibraOS.";
const REVOKE_IN_CONSOLE = "revoke it on Console's API keys page.";
const STILL_ACTIVE = `The key is still active in LibraOS: ${REVOKE_IN_CONSOLE}`;
const INIT_TIMEOUT = Duration.minutes(3);
const MODELS_RETRY = Duration.seconds(30);
// A credits read waits this long for the company gateway's key, and a sign-out for its removal.
const COMPANY_KEY_WAIT = Duration.seconds(3);
const COMPANY_KEY_REMOVAL_WAIT = Duration.seconds(10);
const COMPANY_KEY_FAILED: CompanyKeyAnswer = { kind: "failed", retryAfter: 0 };
const OUTPUT_LIMIT = 8 * 1024;

/** The Gateway answered that the key may not list models (revoked, deleted, not allowed). */
class KeyRefusedError extends Schema.TaggedError<KeyRefusedError>()("KeyRefusedError", {
  message: Schema.String,
}) {}

class SignInEnded extends Schema.TaggedError<SignInEnded>()("SignInEnded", {
  message: Schema.String,
}) {}

interface PendingSignIn {
  readonly info: LibraosGatewaySignIn;
  readonly done: Deferred.Deferred<LibraosGatewayStatus, LibraosGatewayError>;
  readonly fiber: Fiber.Fiber<unknown, unknown>;
}

type KeyRefusal = Extract<GatewayModelsAnswer, { readonly kind: "refused" }>;

/** The connection a sign-in replaces, as it was, so a failed one can put it back. */
interface KeptConnection {
  readonly key: string;
  readonly account: Option.Option<Uint8Array>;
  readonly enterprise: boolean;
  readonly modelsHere: boolean;
  readonly keyFile: boolean;
  readonly handed: boolean;
  readonly pending: boolean;
  /** The Gateway agents' settings. */
  readonly instances: ReadonlyMap<string, ProviderInstanceConfig>;
  /** What the Pi agent's directory held of the files a connect writes; null without the directory. */
  readonly piFiles: ReadonlyArray<readonly [name: string, text: string | null]> | null;
  readonly models: ReadonlyArray<LibraosGatewayModel> | null;
  readonly modelsUnavailable: string | null;
  readonly refusal: KeyRefusal | null;
  readonly notice: string | null;
}

// What writePiGatewayAgentDir writes; Pi keeps its sessions beside them.
const PI_FILES = ["models.json", "settings.json"] as const;
const GATEWAY_IDS: ReadonlySet<string> = new Set(Object.values(GATEWAY_INSTANCE_IDS));

/**
 * `instances` with the Gateway agents as `kept` had them. Settings read a stored secret back
 * marked redacted, which a write takes as "keep what is stored now": unmarked, it is written.
 */
const withKeptGatewayInstances = (
  instances: ProviderInstanceConfigMap,
  keptById: ReadonlyMap<string, ProviderInstanceConfig>,
): ProviderInstanceConfigMap => {
  const written = (instance: ProviderInstanceConfig): ProviderInstanceConfig =>
    instance.environment === undefined
      ? instance
      : {
          ...instance,
          environment: instance.environment.map((variable) => {
            if (variable.valueRedacted !== true || variable.value === "") return variable;
            const { valueRedacted: _omit, ...value } = variable;
            return value;
          }),
        };
  const next: Record<string, ProviderInstanceConfig> = {};
  for (const [id, instance] of Object.entries(instances)) {
    const before = keptById.get(id);
    if (!GATEWAY_IDS.has(id)) next[id] = instance;
    else if (before !== undefined) next[id] = written(before);
  }
  for (const [id, instance] of keptById) {
    if (!Object.hasOwn(next, id)) next[id] = written(instance);
  }
  return next;
};

/** `instances` with `key` in the Gateway agents' variables `sent` names (`<instance>/<name>`). */
const withSentGatewayKey = (
  instances: ProviderInstanceConfigMap,
  sent: ReadonlySet<string>,
  key: string,
): ProviderInstanceConfigMap => {
  const next: Record<string, ProviderInstanceConfig> = { ...instances };
  for (const [id, instance] of Object.entries(instances)) {
    if (!GATEWAY_IDS.has(id) || instance.environment === undefined) continue;
    next[id] = {
      ...instance,
      environment: instance.environment.map((variable) => {
        if (!sent.has(`${id}/${variable.name}`)) return variable;
        // Unmarked, so the write stores the new key rather than keeping the stored one.
        const { valueRedacted: _omit, ...rest } = variable;
        return { ...rest, value: key };
      }),
    };
  }
  return next;
};

class KeyFileError extends Schema.TaggedError<KeyFileError>()("KeyFileError", {
  detail: Schema.String,
}) {}

const fail = (message: string) => new LibraosGatewayError({ message });
const usageFailure = (read: UsageRefusal) =>
  new LibraosGatewayError({
    message: read.refusal,
    ...(read.missingScope ? { reason: "missing_scope" as const } : {}),
  });
const relayFailure = (error: LibraosRelayError) =>
  new LibraosGatewayError({
    message: error.message,
    ...(error.notAllowed
      ? { reason: "relay_not_allowed" as const }
      : error.conflict === undefined
        ? {}
        : { reason: error.conflict }),
  });
const causeText = (cause: Cause.Cause<unknown>) => {
  const error = Cause.squash(cause);
  return error instanceof Error ? error.message : String(error);
};
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const make = Effect.fn("LibraosGateway.make")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettingsService;
  const bridge = yield* AgentdBridge;
  const runner = yield* ProcessRunner.ProcessRunner;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  // Optional so the gateway runs in tests without it; the server always provides it.
  const auth = yield* Effect.serviceOption(EnvironmentAuth);
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const username = yield* HostProcess.Username;
  const hostname = yield* HostProcess.Hostname;
  const policy = yield* ManagedPolicy.ManagedPolicy;
  const identity = yield* ServerEnvironment.ServerEnvironmentIdentity;
  const signature = yield* Signature.Signature;
  const origins = yield* applyDevLibraosOrigins;
  const consoleOrigin = origins.console.origin;
  if (origins.console.override) {
    yield* Effect.logWarning(`LibraOS Console: this development run uses ${consoleOrigin}`);
  }
  if (origins.gateway.override) {
    yield* Effect.logWarning(
      `LibraOS Gateway: this development run uses ${origins.gateway.origin}`,
    );
  }
  const scope = yield* Scope.Scope;
  const pending = yield* Ref.make<PendingSignIn | null>(null);
  const notice = yield* Ref.make<string | null>(null);
  const lock = yield* Semaphore.make(1);
  const signInLock = yield* Semaphore.make(1);
  const refreshLock = yield* Semaphore.make(1);
  const relayRegistration = yield* FiberHandle.make();
  const cloudKeyCleanup = yield* FiberSet.make();
  const modelRetry = yield* FiberHandle.make();
  const mcpProbe = yield* FiberHandle.make();
  const models = yield* Ref.make<ReadonlyArray<LibraosGatewayModel> | null>(null);
  // Why `models` is still unknown after the Gateway was asked; null before that or once it answers.
  const modelsUnavailable = yield* Ref.make<string | null>(null);
  const agentdSetup = yield* Ref.make<LibraosGatewayAgentdSetup | null>(null);
  const refusal = yield* Ref.make<KeyRefusal | null>(null);
  const keyChanges = yield* PubSub.unbounded<void>();
  yield* Effect.addFinalizer(() => PubSub.shutdown(keyChanges));
  const accountChanges = yield* PubSub.unbounded<void>();
  yield* Effect.addFinalizer(() => PubSub.shutdown(accountChanges));
  const keyRevision = yield* Ref.make(0);
  const gatewayMcp = yield* Effect.serviceOption(GatewayMcpService);
  const probeMcp = (key: string) =>
    Option.isNone(gatewayMcp)
      ? Effect.void
      : FiberHandle.run(mcpProbe, gatewayMcp.value.probe(libraosGatewayMcpTarget(key)));
  // agentd reads the key from this file, which only it and the app read.
  const keyFile = path.join(stateDir, "agentd", GATEWAY_KEY_SECRET);
  const agentsPendingFile = gatewayAgentsPendingFile(path, stateDir);
  // A key connected here, or removed, is the person's choice over one a workspace was handed.
  const handedFile = handedGatewayKeyFile(path, stateDir);
  const piDir = piGatewayAgentDir(path, stateDir, GATEWAY_INSTANCE_IDS.pi);
  // Console's plans last said Enterprise, so the agents' lists are split by family. Kept
  // across restarts: a Console that does not answer at start leaves the lists as they were.
  // The agents' probes split the Gateway's live answer by this file, so it changes first.
  const enterpriseFile = enterpriseMarkerFile(path, stateDir);
  const enterprise = yield* Ref.make(
    yield* fs.exists(enterpriseFile).pipe(Effect.orElseSucceed(() => false)),
  );
  // Console hasn't said it for the connected key: `enterprise` is false for want of an answer.
  const enterpriseUnread = yield* Ref.make(false);
  const modelsHere = yield* LibraosModelsHere;
  // False after the file failed to follow `enterprise`, so the next answer writes it again.
  const enterpriseKept = yield* Ref.make(true);
  const withFiles = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  const withSecrets = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, ServerSecretStore.ServerSecretStore, secrets);

  const storageFailure = (what: string) => (cause: unknown) =>
    Effect.logWarning(`LibraOS Gateway: failed to ${what}`, { cause }).pipe(
      Effect.andThen(Effect.fail(fail(`Could not ${what} on this host.`))),
    );

  const readKey = secrets
    .get(GATEWAY_KEY_SECRET)
    .pipe(
      Effect.map(Option.map((bytes) => textDecoder.decode(bytes).trim())),
      Effect.map(Option.filter((key) => key !== "")),
      Effect.catch(storageFailure("read the LibraOS Gateway key")),
    );

  const readAccount = secrets.get(ACCOUNT_SECRET_NAME).pipe(
    Effect.map((bytes) =>
      Option.isSome(bytes) ? parseStoredAccount(textDecoder.decode(bytes.value)) : null,
    ),
    Effect.catch(storageFailure("read the LibraOS account")),
  );

  // Cloud answers; the body is never logged, since a token answer carries the session token.
  const cloudCall = (request: HttpClientRequest.HttpClientRequest, bearer?: string) =>
    http
      .execute(bearer === undefined ? request : HttpClientRequest.bearerToken(request, bearer))
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.flatMap((response) =>
          response.json.pipe(
            Effect.orElseSucceed((): unknown => undefined),
            Effect.map((body) => ({
              status: response.status,
              retryAfter: response.headers["retry-after"],
              date: response.headers["date"],
              body,
            })),
          ),
        ),
        Effect.timeout(CLOUD_TIMEOUT),
        Effect.mapError(() =>
          fail(`Couldn't reach LibraOS at ${new URL(consoleOrigin).host}. Check your connection.`),
        ),
      );

  // What Console's plans say of the key's account: whether it is on Enterprise, and the owner's
  // switch for LibraOS models on the team's computers. Null when it did not answer.
  const askEnterprise = (key: string) =>
    cloudCall(
      HttpClientRequest.get(`${consoleOrigin}/v1/plans`).pipe(HttpClientRequest.acceptJson),
      key,
    ).pipe(
      Effect.map((answer) => {
        const read = readPlansAnswer(answer.status, answer.body, consoleOrigin);
        return "enterprise" in read ? read : null;
      }),
      Effect.orElseSucceed(() => null),
    );

  /** Takes Console's word on Enterprise; true when it changed what the agents list. */
  const keepEnterprise = Effect.fn("LibraosGateway.keepEnterprise")(function* (
    plan: { readonly enterprise: boolean; readonly localModels?: false } | null,
  ) {
    if (plan === null) return false;
    const next = plan.enterprise;
    yield* Ref.set(modelsHere, plan.localModels !== false);
    yield* Ref.set(enterpriseUnread, false);
    const changed = next !== (yield* Ref.get(enterprise));
    if (!changed && (yield* Ref.get(enterpriseKept))) return false;
    yield* Ref.set(enterprise, next);
    const kept = yield* (
      next
        ? fs
            .makeDirectory(path.dirname(enterpriseFile), { recursive: true })
            .pipe(Effect.andThen(fs.writeFileString(enterpriseFile, "")))
        : fs.remove(enterpriseFile, { force: true })
    ).pipe(
      Effect.as(true),
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not keep the account's plan", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    );
    yield* Ref.set(enterpriseKept, kept);
    return changed;
  });

  // A sign-in connects its LibraOS key before this computer keeps the sign-in itself.
  const signingIn = yield* Ref.make(false);
  // This computer's own sign-in stays its account's through a team switch, so it gets no key for
  // another account until the person signs in for that one (core#2188).
  const companySignIn = Effect.gen(function* (): Effect.fn.Return<
    CompanySignIn,
    LibraosGatewayError
  > {
    if (yield* Ref.get(signingIn)) return "wait";
    const session = yield* withSecrets(readDeviceSession());
    const account = yield* readAccount;
    return session?.consoleUrl === consoleOrigin && session.tenantId === account?.tenantId
      ? "ready"
      : "other";
  }).pipe(Effect.orElseSucceed((): CompanySignIn => "wait"));
  const askCompanyKey = Effect.fn("LibraosGateway.askCompanyKey")(
    function* (renew: string | null) {
      const session = yield* readDeviceSession();
      const request = HttpClientRequest.post(
        `${consoleOrigin}/v1/enterprise-gateway-key${renew === null ? "" : "/renew"}`,
      ).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJsonUnsafe(renew === null ? {} : { key_id: renew }),
      );
      let refused: string | null = null;
      while (session !== null) {
        const signIn: OwnSignIn | null = yield* ownSignInToken(consoleOrigin, session, refused);
        if (signIn === null) break;
        const answer = yield* cloudCall(request, signIn.token);
        // Console can refuse a kept token before its recorded expiry: once more with a fresh one.
        if (answer.status !== 401 || signIn.traded)
          return readCompanyKeyAnswer(answer, yield* Clock.currentTimeMillis);
        refused = signIn.token;
      }
      return COMPANY_KEY_FAILED;
    },
    withSecrets,
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.orElseSucceed(() => COMPANY_KEY_FAILED),
  );
  const companySettling = yield* FiberSet.make();
  const closedWorkspaces = yield* Queue.unbounded<ReadonlyArray<string>>();
  const newCompanyKeys = yield* Queue.unbounded<string>();
  // LibraOS Engine doesn't say why a workspace was saved, so its gateway is asked, while the key is
  // at hand.
  const findClosed = Effect.fn("LibraosGateway.findClosed")(function* (
    origin: string,
    key: string,
  ) {
    const revision = yield* Ref.get(keyRevision);
    const request = HttpClientRequest.get(`${origin}/workspaces/v1/workspaces`).pipe(
      HttpClientRequest.acceptJson,
    );
    const found = new Set<string>();
    // For five minutes: the gateway can still be closing some as the new key comes.
    for (let asked = 0; asked <= 10; asked += 1) {
      if (asked > 0) yield* Effect.sleep("30 seconds");
      if ((yield* Ref.get(keyRevision)) !== revision) return;
      const names = yield* cloudCall(request, key).pipe(
        Effect.map((answer) => closedWithKey(answer.status, answer.body) ?? []),
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
      );
      const more = names.filter((name) => !found.has(name));
      for (const name of more) found.add(name);
      if (more.length > 0) yield* Queue.offer(closedWorkspaces, more);
    }
  });
  const company = yield* makeCompanyGatewayKey({
    file: companyKeyFile(path, stateDir),
    account: readAccount,
    revision: Ref.get(keyRevision),
    held: bridge.workspaceGatewayHeld,
    changed: bridge.workspaceGatewayChange,
    change: bridge.workspaceGatewayKey,
    signIn: companySignIn,
    ask: askCompanyKey,
    given: (origin, key) =>
      Queue.offer(newCompanyKeys, origin).pipe(
        Effect.andThen(FiberSet.run(companySettling, findClosed(origin, key))),
        Effect.asVoid,
      ),
  });
  // One at a time, so reads while Engine is slow don't queue up; a later read asks again.
  const companyRead = yield* FiberHandle.make<void, never>();
  const followCompany = (seen: CompanyKeySeen) =>
    company
      .hear(seen)
      .pipe(
        Effect.andThen(FiberHandle.run(companyRead, company.follow(null), { onlyIfMissing: true })),
        Effect.andThen(FiberHandle.awaitEmpty(companyRead)),
        Effect.timeoutOption(COMPANY_KEY_WAIT),
      );

  const cloudForm = (route: string, params: Record<string, string>) =>
    HttpClientRequest.post(`${consoleOrigin}${route}`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams(params),
    );

  const revokeInCloud = Effect.fn("LibraosGateway.revokeInCloud")(function* (
    token: string,
    keyId: string,
  ) {
    const request = HttpClientRequest.make("DELETE")(
      `${consoleOrigin}/v1/gateway-keys/${encodeURIComponent(keyId)}`,
    ).pipe(HttpClientRequest.acceptJson);
    const answer = yield* cloudCall(request, token);
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "revoke the key"));
    }
  });

  // Where a cloud key from Console may go: LibraOS's own Job API, on an agentd that installs keys
  // and holds none. A key the person installed, or one for another Job API, is never replaced; one
  // the Job API rejects (keyRejected) counts as none, since nothing runs on it.
  const cloudKeyDestination = Effect.gen(function* () {
    // Its keys would be sent to LibraOS's own Job API, which does not know them.
    if (origins.console.override) {
      return yield* fail(
        "A development Console's Cloud Workers keys are not for LibraOS's Job API.",
      );
    }
    const setup = yield* bridge
      .cloudSetup({ cwd: null, includeBalance: true })
      .pipe(Effect.mapError((error) => fail(error.message)));
    if (setup.unreachable === true) {
      return yield* fail("LibraOS Engine didn't answer. Try again.");
    }
    // Update only for an Engine older than Cloud Workers or `cloud setup`: newer ones have both.
    // The desktop app's own Engine is that old only in an app that old, so the app is updated.
    if (!setup.supported || setup.setupNeedsUpgrade === true) {
      return yield* fail("This LibraOS Engine can't set up Cloud Workers. Update LibraOS Engine.");
    }
    if (setup.canConfigure === false) {
      return yield* fail(
        "This app's LibraOS Engine can't set up Cloud Workers. Update LibraOS Next.",
      );
    }
    if (setup.canConfigure !== true) {
      return yield* fail(
        "LibraOS Engine didn't offer Cloud Workers setup to this app. Run libraos-engine cloud setup in a terminal instead.",
      );
    }
    // No address is no answer, not another Job API: none gets a key either way.
    const url = setup.setupUrl;
    if (url == null) {
      return yield* fail("LibraOS Engine didn't say where it sends the key. Try again.");
    }
    if (!sameJobApi(url, LIBRAOS_JOB_API_URL)) {
      return yield* fail(
        "LibraOS Engine is set up for another Job API. Get its account key from whoever runs it.",
      );
    }
    if (setup.problem !== "setup") {
      return yield* fail("Cloud Workers already have an account key on this machine.");
    }
    return url;
  });

  const revokeCloudKey = (token: string, keyId: string) =>
    retryConsoleRateLimit(
      cloudCall(
        HttpClientRequest.make("DELETE")(
          `${consoleOrigin}/v1/cloud-keys/${encodeURIComponent(keyId)}`,
        ).pipe(HttpClientRequest.acceptJson),
        token,
      ),
    ).pipe(
      Effect.flatMap(({ status }) =>
        status >= 200 && status < 300
          ? Effect.void
          : Effect.logWarning("LibraOS Gateway: could not revoke an unused Cloud Workers key", {
              status,
            }),
      ),
      Effect.catch(() =>
        Effect.logWarning("LibraOS Gateway: could not reach Console to revoke an unused key"),
      ),
    );

  // Console makes this device's Cloud Workers key and agentd installs it from stdin: the key is
  // kept nowhere here. One that could not be installed is revoked again.
  const turnOnCloudWorkers = Effect.fn("LibraosGateway.turnOnCloudWorkers")(function* (
    token: string,
  ) {
    const url = yield* cloudKeyDestination;
    const request = HttpClientRequest.post(`${consoleOrigin}/v1/cloud-keys`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ device_name: hostname }),
    );
    const answer = yield* cloudCall(request, token);
    // 404: a Console from before it made cloud keys; 501: one with Cloud Workers off.
    if (answer.status === 404 || answer.status === 501) {
      return yield* fail(
        "LibraOS can't make a Cloud Workers key for this device yet. Create one in LibraOS Console and paste it.",
      );
    }
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "create a Cloud Workers key"));
    }
    const created = parseCloudKey(answer.body);
    if (created === null) {
      return yield* fail("LibraOS answered with an unreadable Cloud Workers key.");
    }
    yield* Effect.gen(function* () {
      if (!sameJobApi(created.url, url)) {
        return yield* fail("LibraOS made the key for another Job API than LibraOS Engine uses.");
      }
      yield* bridge.cloudConfigure({ key: created.key, url });
    }).pipe(
      Effect.catchCause((cause) =>
        FiberSet.run(cloudKeyCleanup, revokeCloudKey(token, created.id)).pipe(
          Effect.andThen(Effect.fail(fail(causeText(cause).split(created.key).join("[redacted]")))),
        ),
      ),
    );
  });

  const askKeyModels = (key: string) =>
    askGatewayModels(key).pipe(Effect.provideService(HttpClient.HttpClient, http));

  const listModels = Effect.fn("LibraosGateway.listModels")(function* (key: string) {
    const answer = yield* askKeyModels(key);
    if (answer.kind === "refused") return yield* new KeyRefusedError({ message: answer.message });
    if (answer.kind === "unavailable") return yield* fail(answer.message);
    return answer.models;
  });

  // A new file has inherited entries only, so dropping inheritance and granting the person leaves
  // the person alone. Windows ignores the creation mode, hence the ACL before the key goes in.
  const restrictToUser = Effect.fn("LibraosGateway.restrictToUser")(function* (file: string) {
    if (platform !== "win32") return yield* fs.chmod(file, 0o600);
    const user = username ?? env.USERNAME;
    if (!user) return yield* new KeyFileError({ detail: "no user name for its ACL" });
    const result = yield* runner.run({
      command: "icacls",
      args: [file, "/inheritance:r", "/grant:r", `${user}:F`],
      timeout: Duration.seconds(30),
    });
    if (result.code !== 0) {
      return yield* new KeyFileError({ detail: (result.stderr || result.stdout).trim() });
    }
  });

  const writeKeyFile = Effect.fn("LibraosGateway.writeKeyFile")(
    function* (key: string) {
      yield* fs.makeDirectory(path.dirname(keyFile), { recursive: true });
      yield* fs.remove(keyFile, { force: true });
      yield* fs.writeFile(keyFile, new Uint8Array(), { mode: 0o600, flag: "wx" });
      yield* restrictToUser(keyFile);
      yield* fs.writeFile(keyFile, textEncoder.encode(`${key}\n`), { mode: 0o600 });
    },
    Effect.tapError(() => fs.remove(keyFile, { force: true }).pipe(Effect.ignore)),
    Effect.catch(storageFailure("write LibraOS Engine's key file")),
  );

  // agentd writes [gateway], [dispatch] and its price list itself, and leaves a config that has
  // them alone; the app shows what it said either way.
  const runAgentdInit = Effect.gen(function* () {
    const command = yield* bridge.binary;
    const help = yield* runner
      .run({ command, args: ["init", "--help"], timeout: Duration.seconds(30), stdin: "" })
      .pipe(Effect.map((output) => ({ text: `${output.stdout}${output.stderr}` })));
    if (!help.text.includes("--model-key")) {
      return {
        ok: false,
        output:
          "This LibraOS Engine cannot take a model key (init --model-key). Update LibraOS Engine.",
      };
    }
    // Without it a development Gateway's key would be tried on LibraOS's own.
    if (origins.gateway.override && !help.text.includes("--model-base")) {
      return {
        ok: false,
        output:
          "This LibraOS Engine cannot take a Gateway address (init --model-base). Update LibraOS Engine.",
      };
    }
    const home = yield* HostProcess.HomeDirectory;
    const args = [
      "init",
      "--model-key",
      keyFile,
      ...(origins.gateway.override ? ["--model-base", libraosGatewayOrigin()] : []),
      ...(help.text.includes("--no-services") ? ["--no-services"] : []),
    ];
    const result = yield* runner
      .run({
        command,
        args,
        cwd: home,
        stdin: "",
        timeout: INIT_TIMEOUT,
        maxOutputBytes: 1024 * 1024,
        timeoutBehavior: "timedOutResult",
      })
      .pipe(
        Effect.map((output) => ({
          ok: !output.timedOut && output.code === 0,
          output: output.timedOut
            ? "libraos-engine init did not finish in time."
            : `${output.stdout}${output.stderr}`.trim().slice(-OUTPUT_LIMIT),
        })),
      );
    return result;
  }).pipe(
    Effect.catch((error) =>
      Effect.succeed({
        ok: false,
        output:
          "message" in error && error.message ? error.message : "LibraOS Engine could not be run.",
      }),
    ),
  );

  // An Enterprise sign-in's key whose calls only a new sign-in can prove (libraos/cloud#917): a
  // build before the device proof kept no sign-in to bind a key with, Console signed it out, or it
  // bound another key first. A pasted key has no sign-in; another plan's rate needs no proof.
  const needsSignInAgain = Effect.fn("LibraosGateway.needsSignInAgain")(function* (
    account: StoredAccount | null,
  ) {
    if (account === null || !(yield* Ref.get(enterprise))) return false;
    const proofKey = yield* readProofKey();
    if (proofKey?.binding === "bound") return false;
    if (proofKey?.binding === "taken") return true;
    const session = yield* readDeviceSession();
    return session === null || session.consoleUrl !== consoleOrigin;
  }, withSecrets);

  const status: LibraosGateway["Service"]["status"] = Effect.gen(function* () {
    const revision = yield* Ref.get(keyRevision);
    const key = yield* readKey;
    const signIn = (yield* Ref.get(pending))?.info ?? null;
    const lastNotice = yield* Ref.get(notice);
    if (Option.isNone(key)) {
      return {
        connected: false,
        models: [],
        agentd: null,
        refusal: null,
        account: null,
        signIn,
        notice: lastNotice,
      };
    }
    let list = yield* Ref.get(models);
    const unavailable =
      (yield* Ref.get(modelsUnavailable)) ??
      (list === null &&
      (yield* fs.exists(agentsPendingFile).pipe(Effect.orElseSucceed(() => false)))
        ? "Waiting for the LibraOS Gateway to list models."
        : null);
    // An unreachable Gateway is asked again on the next read rather than remembered as no models;
    // after a sign-in it did not answer, the retry asks instead, so a read never waits on it.
    if (list === null && unavailable === null) {
      list = yield* listModels(key.value).pipe(
        Effect.orElseSucceed((): ReadonlyArray<LibraosGatewayModel> => []),
      );
      if ((yield* Ref.get(keyRevision)) !== revision) return yield* status;
      list = (yield* Ref.get(models)) ?? list;
    }
    const account = yield* readAccount;
    return {
      connected: true,
      models: list ?? [],
      modelsUnavailable: unavailable,
      agentd: yield* Ref.get(agentdSetup),
      refusal: (yield* Ref.get(refusal))?.message ?? null,
      account: account === null ? null : clientAccount(account),
      enterprise: yield* Ref.get(enterprise),
      ...((yield* Ref.get(enterpriseUnread)) ? { enterpriseUnread: true } : {}),
      ...((yield* needsSignInAgain(account)) ? { signInAgain: true } : {}),
      signIn,
      notice: lastNotice,
    };
  }).pipe(Effect.withSpan("LibraosGateway.status"));

  // A policy can leave out any of the Gateway's drivers: the sign-in keeps the agents it allows.
  const antigravityAllowed = () =>
    policy.providers.isDriverAllowed(ProviderDriverKind.make("antigravity"));
  const piAllowed = () => policy.providers.isDriverAllowed(ProviderDriverKind.make("pi"));

  // It holds the key itself, unlike the other agents, so a new key reaches it before its models.
  // One that cannot take the new key is switched off rather than left on another account's key.
  const syncAntigravityKey = (key: string) => {
    const withKey = (enabled: boolean) =>
      settings.updateProviderInstances((instances) => {
        const current = instances[GATEWAY_INSTANCE_IDS.antigravity];
        const config = current?.config as { readonly apiKey?: unknown } | undefined;
        if (current === undefined || config?.apiKey === key) return instances;
        return {
          ...instances,
          [GATEWAY_INSTANCE_IDS.antigravity]: enabled
            ? { ...current, config: { ...config, apiKey: key } }
            : { ...current, enabled: false },
        };
      });
    return withKey(true).pipe(
      Effect.catch((cause) =>
        Effect.logWarning(
          "LibraOS Gateway: Antigravity · LibraOS kept the old key; turning it off",
          {
            cause,
          },
        ).pipe(Effect.andThen(withKey(false))),
      ),
      Effect.asVoid,
    );
  };

  // The Gateway agents, for a key whose models are known.
  const addAgents = Effect.fn("LibraosGateway.addAgents")(function* (
    key: string,
    list: ReadonlyArray<LibraosGatewayModel>,
  ) {
    const split = yield* Ref.get(enterprise);
    const agents = gatewayProviderInstances(key, list, piDir, split).filter(({ instance }) =>
      policy.providers.isDriverAllowed(instance.driver),
    );
    if (agents.length === 0) {
      const organization = policy.document?.organization ?? "Your organization";
      return yield* fail(
        `${organization}'s policy allows none of the LibraOS Gateway agents on this host.`,
      );
    }
    // Known before the agents are written, so a client the new agents wake reads them.
    yield* Ref.set(models, list);
    yield* Ref.set(modelsUnavailable, null);
    yield* Ref.set(refusal, null);
    // Before the instance, so its first probe already reads the Gateway's models.
    if (piAllowed()) {
      yield* withFiles(
        writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, libraosPiModels(list, split)),
      ).pipe(Effect.catch(storageFailure("write the Pi agent's model list")));
    }
    for (const { instanceId, instance } of agents) {
      yield* settings
        .updateProviderInstance({ operation: "upsert", instanceId, instance })
        .pipe(Effect.catch(storageFailure("add the LibraOS Gateway agents")));
    }
    if (piAllowed()) {
      yield* withFiles(choosePiFirstRunDefault(settings, GATEWAY_INSTANCE_IDS.pi, stateDir)).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("LibraOS Gateway: could not make Pi the default agent", { cause }),
        ),
      );
    }
    yield* fs
      .remove(agentsPendingFile, { force: true })
      .pipe(Effect.catch(storageFailure("clear the LibraOS Gateway agents' pending state")));
  });

  // Signing in again keeps the agents as the person left them, removed, switched off or changed:
  // those that sent the replaced key send the new one, and their models follow the Gateway's.
  const rekeyAgents = Effect.fn("LibraosGateway.rekeyAgents")(function* (
    previous: string,
    key: string,
    list: ReadonlyArray<LibraosGatewayModel> | null,
  ) {
    if (list !== null) {
      yield* Ref.set(models, list);
      yield* Ref.set(modelsUnavailable, null);
    }
    yield* Ref.set(refusal, null);
    const split = yield* Ref.get(enterprise);
    const current = (yield* settings.getSettings.pipe(
      Effect.catch(storageFailure("read settings")),
    )).providerInstances;
    const sent = new Set(
      Object.entries(current).flatMap(([id, instance]) =>
        GATEWAY_IDS.has(id)
          ? (instance.environment ?? [])
              .filter((variable) => variable.value === previous)
              .map((variable) => `${id}/${variable.name}`)
          : [],
      ),
    );
    if (list !== null && current[GATEWAY_INSTANCE_IDS.pi] !== undefined) {
      yield* withFiles(
        writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, libraosPiModels(list, split)),
      ).pipe(Effect.catch(storageFailure("write the Pi agent's model list")));
    }
    // An opencode sending a key of its own keeps that key's models.
    const opencodeOwn = opencodeOwnGatewayKey(current, previous) !== undefined;
    yield* settings
      .updateProviderInstances((instances) =>
        withGatewayModels(
          withSentGatewayKey(instances, sent, key),
          list,
          opencodeOwn ? null : list,
          split,
          !opencodeOwn && split,
        ),
      )
      .pipe(Effect.catch(storageFailure("update the LibraOS Gateway agents")));
  });

  const retryFillIn = (revision: number) =>
    FiberHandle.run(
      modelRetry,
      Effect.gen(function* () {
        do {
          yield* Effect.sleep(MODELS_RETRY);
        } while ((yield* refreshConnectedModels(revision)) === revision);
      }),
    );

  // The key and what it added: the Gateway agents, agentd's key file, the markers, and, with
  // `piDirectory` `remove`, Pi's directory, which holds the sessions its conversations resume from.
  const removeKey = Effect.fn("LibraosGateway.removeKey")(function* (
    piDirectory: "remove" | "keep",
  ) {
    yield* FiberHandle.clear(modelRetry);
    yield* FiberHandle.clear(mcpProbe);
    const current = yield* settings.getSettings.pipe(Effect.catch(storageFailure("read settings")));
    for (const instanceId of Object.values(GATEWAY_INSTANCE_IDS)) {
      if (!Object.hasOwn(current.providerInstances, instanceId)) continue;
      yield* settings
        .updateProviderInstance({ operation: "remove", instanceId })
        .pipe(Effect.catch(storageFailure("remove the LibraOS Gateway agents")));
    }
    // Removing an instance clears the default naming it; the Gateway's ids come back on the next
    // connect, so a default the person chose stays (clearFirstRunDefault drops one the app chose).
    if (
      current.defaultModelSelection !== null &&
      Object.values(GATEWAY_INSTANCE_IDS).includes(current.defaultModelSelection.instanceId)
    ) {
      yield* settings
        .updateSettings({ defaultModelSelection: current.defaultModelSelection })
        .pipe(Effect.catch(storageFailure("keep the default agent")));
    }
    yield* fs
      .remove(keyFile, { force: true })
      .pipe(Effect.catch(storageFailure("remove LibraOS Engine's key file")));
    yield* fs.remove(agentsPendingFile, { force: true }).pipe(Effect.ignore);
    yield* fs.remove(handedFile, { force: true }).pipe(Effect.ignore);
    if (piDirectory === "remove") {
      yield* withFiles(removePiGatewayAgentDir(piDir)).pipe(
        Effect.catch(storageFailure("remove the Pi agent's directory")),
      );
    }
    yield* withFiles(clearFirstRunDefault(settings, GATEWAY_INSTANCE_IDS, stateDir)).pipe(
      Effect.catch(storageFailure("clear the default agent")),
    );
    yield* secrets
      .remove(GATEWAY_KEY_SECRET)
      .pipe(Effect.catch(storageFailure("remove the LibraOS Gateway key")));
    yield* Ref.update(keyRevision, (n) => n + 1);
    yield* Ref.set(models, null);
    yield* Ref.set(modelsUnavailable, null);
    yield* Ref.set(refusal, null);
    yield* Ref.set(agentdSetup, null);
    yield* keepEnterprise({ enterprise: false });
    if (Option.isSome(gatewayMcp)) yield* gatewayMcp.value.forget(LIBRAOS_GATEWAY_MCP_ID);
  });

  // Everything connect wrote: the key and what it added, and the account it is of.
  const removeLocal = Effect.fn("LibraosGateway.removeLocal")(function* (
    lastNotice: string | null,
  ) {
    yield* removeKey("remove");
    yield* secrets
      .remove(ACCOUNT_SECRET_NAME)
      .pipe(Effect.catch(storageFailure("remove the LibraOS account")));
    yield* PubSub.publish(accountChanges, undefined);
    yield* withSecrets(forgetDeviceSession()).pipe(
      Effect.catch(storageFailure("remove the LibraOS sign-in")),
    );
    yield* withSecrets(forgetProofKey()).pipe(
      Effect.catch(storageFailure("remove the LibraOS device proof key")),
    );
    yield* Ref.set(notice, lastNotice);
    return yield* status;
  });

  const dropHandedKey: LibraosGateway["Service"]["dropHandedKey"] = lock
    .withPermits(1)(
      Effect.gen(function* () {
        if (!(yield* fs.exists(handedFile).pipe(Effect.orElseSucceed(() => false)))) return false;
        // No one asked for this, unlike a disconnect: Pi's saved sessions stay.
        yield* removeKey("keep");
        return true;
      }),
    )
    .pipe(Effect.withSpan("LibraosGateway.dropHandedKey"));

  // Read before a sign-in replaces the connected key, so a failed one restores it; removing it
  // would sign the person out and delete Pi's directory, its sessions with it.
  const keepConnection = Effect.fn("LibraosGateway.keepConnection")(
    function* (key: string) {
      const readIfThere = (file: string) =>
        fs
          .exists(file)
          .pipe(
            Effect.flatMap((there) => (there ? fs.readFileString(file) : Effect.succeed(null))),
          );
      const piFiles = (yield* fs.exists(piDir))
        ? yield* Effect.forEach(PI_FILES, (name) =>
            readIfThere(path.join(piDir, name)).pipe(Effect.map((text) => [name, text] as const)),
          )
        : null;
      const instances = (yield* settings.getSettings).providerInstances;
      const kept: KeptConnection = {
        key,
        account: yield* secrets.get(ACCOUNT_SECRET_NAME),
        enterprise: yield* Ref.get(enterprise),
        modelsHere: yield* Ref.get(modelsHere),
        keyFile: yield* fs.exists(keyFile),
        handed: yield* fs.exists(handedFile),
        pending: yield* fs.exists(agentsPendingFile),
        instances: new Map(Object.entries(instances).filter(([id]) => GATEWAY_IDS.has(id))),
        piFiles,
        models: yield* Ref.get(models),
        modelsUnavailable: yield* Ref.get(modelsUnavailable),
        refusal: yield* Ref.get(refusal),
        notice: yield* Ref.get(notice),
      };
      return kept;
    },
    Effect.catch(storageFailure("read the connection a new sign-in would replace")),
  );

  // Each step on its own, so one that fails still leaves the others restored.
  const restoreConnection = Effect.fn("LibraosGateway.restoreConnection")(function* (
    kept: KeptConnection,
  ) {
    const step = <A, E>(what: string, effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(`LibraOS Gateway: could not restore ${what}`, { cause }),
        ),
      );
    yield* FiberHandle.clear(modelRetry);
    yield* FiberHandle.clear(mcpProbe);
    yield* step(
      "the LibraOS Gateway agents",
      settings.updateProviderInstances((instances) =>
        withKeptGatewayInstances(instances, kept.instances),
      ),
    );
    if (kept.piFiles === null) {
      yield* step(
        "the Pi agent's directory",
        Effect.gen(function* () {
          for (const name of PI_FILES) {
            yield* fs.remove(path.join(piDir, name), { force: true });
            yield* fs.remove(path.join(piDir, `${name}.tmp`), { force: true });
          }
          if ((yield* fs.readDirectory(piDir)).length === 0) {
            yield* fs.remove(piDir, { recursive: true });
          }
        }),
      );
    } else {
      for (const [name, text] of kept.piFiles) {
        const file = path.join(piDir, name);
        yield* step(
          `the Pi agent's ${name}`,
          text === null
            ? fs.remove(file, { force: true })
            : fs
                .writeFileString(`${file}.tmp`, text, { mode: 0o600 })
                .pipe(Effect.andThen(fs.rename(`${file}.tmp`, file))),
        );
      }
    }
    const marker = (file: string, there: boolean) =>
      there
        ? fs
            .makeDirectory(path.dirname(file), { recursive: true })
            .pipe(Effect.andThen(fs.writeFileString(file, "")))
        : fs.remove(file, { force: true });
    yield* step("the agents' pending state", marker(agentsPendingFile, kept.pending));
    yield* step("the handed key's marker", marker(handedFile, kept.handed));
    yield* kept.keyFile
      ? step("LibraOS Engine's key file", writeKeyFile(kept.key))
      : step("LibraOS Engine's key file", fs.remove(keyFile, { force: true }));
    yield* step(
      "the LibraOS account",
      Option.isSome(kept.account)
        ? secrets.set(ACCOUNT_SECRET_NAME, kept.account.value)
        : secrets.remove(ACCOUNT_SECRET_NAME),
    );
    yield* step(
      "the LibraOS Gateway key",
      secrets.set(GATEWAY_KEY_SECRET, textEncoder.encode(kept.key)),
    );
    const revision = yield* Ref.updateAndGet(keyRevision, (n) => n + 1);
    yield* PubSub.publish(keyChanges, undefined);
    yield* keepEnterprise({ enterprise: kept.enterprise });
    yield* Ref.set(modelsHere, kept.modelsHere);
    yield* Ref.set(models, kept.models);
    yield* Ref.set(modelsUnavailable, kept.modelsUnavailable);
    yield* Ref.set(refusal, kept.refusal);
    yield* Ref.set(notice, kept.notice);
    if (kept.pending) yield* retryFillIn(revision);
    else yield* probeMcp(kept.key);
  });

  // Signing out of LibraOS also ends remote access through it, and the sessions of the phones that
  // came in through the account; the person's off choice stays.
  const endRemoteAccess = <E>(end: (sessionId: string) => Effect.Effect<unknown, E>) =>
    FiberHandle.clear(relayRegistration).pipe(
      Effect.andThen(forgetLibraosRelay(stateDir, end)),
      withSecrets,
    );
  const endSession = (sessionId: string) =>
    Option.isNone(auth)
      ? Effect.void
      : auth.value.revokeSession(AuthSessionId.make(sessionId)).pipe(Effect.asVoid);
  // For another person's sign-in, which a sign-out would come before: unlike there, whatever can't
  // be ended fails it, since it would be left on the next person's computer.
  const endAccessOfLastAccount = endRemoteAccess(endSession).pipe(
    Effect.andThen(secrets.remove(PUBLISH_AGENT_ACTIVITY_SECRET)),
    Effect.catch(storageFailure("end the last account's remote access")),
  );

  const connectKey = Effect.fn("LibraosGateway.connectKey")(function* (
    raw: string,
    account: StoredAccount | null,
    /** A key connected here stays, as it was, if connecting this one fails. */
    keepPrevious = false,
  ) {
    const parsed = readGatewayKey(raw);
    if ("problem" in parsed) return yield* fail(parsed.problem);
    const key = parsed.key;
    const before = yield* Ref.get(keyRevision);
    const [answer, plan] = yield* Effect.all([askKeyModels(key), askEnterprise(key)], {
      concurrency: 2,
    });
    if (answer.kind === "refused") return yield* fail(answer.message);
    // A device sign-in can keep its Console account while a pasted key still needs validation.
    if (answer.kind === "unavailable" && account === null) return yield* fail(answer.message);

    const revision = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        if ((yield* Ref.get(keyRevision)) !== before) {
          return yield* fail("The connected key changed during validation. Try again.");
        }
        // A connection that cannot be read cannot be kept: signing in again then changes nothing
        // here, so only a confirmed first connection is removed when connecting fails.
        const previous = keepPrevious
          ? yield* readKey
          : yield* readKey.pipe(Effect.orElseSucceed(() => null));
        // Unreadable counts as replaced: a rebuild costs a restart, a missed one a 401 per turn.
        const replaced = previous === null || (Option.isSome(previous) && previous.value !== key);
        const kept =
          keepPrevious && previous !== null && Option.isSome(previous)
            ? yield* keepConnection(previous.value)
            : null;
        // Defaults only for a first sign-in, or one whose agents still wait to be added.
        const rekeyFrom = kept !== null && !kept.pending ? kept.key : null;
        // Before the new key is used here, so that a failure leaves the last one connected.
        if (
          kept !== null &&
          (yield* readAccount)?.email.toLowerCase() !== account?.email.toLowerCase()
        ) {
          yield* endAccessOfLastAccount;
        }
        yield* fs
          .remove(handedFile, { force: true })
          .pipe(Effect.catch(storageFailure("forget the handed LibraOS Gateway key")));
        yield* secrets
          .set(GATEWAY_KEY_SECRET, textEncoder.encode(key))
          .pipe(Effect.catch(storageFailure("store the LibraOS Gateway key")));
        const revision = yield* Ref.updateAndGet(keyRevision, (n) => n + 1);
        // Claude processes hold the key they launched with; the rest of connect may yet fail.
        if (replaced) yield* PubSub.publish(keyChanges, undefined);

        yield* Effect.gen(function* () {
          yield* FiberHandle.clear(modelRetry);
          yield* FiberHandle.clear(mcpProbe);
          // Another key can be another account's: one Console did not answer for starts unsplit.
          yield* keepEnterprise(plan ?? (replaced ? { enterprise: false } : null));
          if (plan === null && (replaced || Option.isNone(previous)))
            yield* Ref.set(enterpriseUnread, true);
          yield* writeKeyFile(key);
          yield* syncAntigravityKey(key).pipe(
            Effect.catch(storageFailure("give Antigravity · LibraOS the new key")),
          );
          if (rekeyFrom !== null) {
            yield* rekeyAgents(rekeyFrom, key, answer.kind === "models" ? answer.models : null);
            if (answer.kind === "unavailable") yield* Ref.set(modelsUnavailable, answer.message);
          } else if (answer.kind === "models") {
            yield* addAgents(key, answer.models);
          } else {
            yield* fs
              .makeDirectory(path.dirname(agentsPendingFile), { recursive: true })
              .pipe(
                Effect.andThen(fs.writeFileString(agentsPendingFile, "")),
                Effect.catch(storageFailure("remember the LibraOS Gateway agents to add")),
              );
            yield* Ref.set(models, null);
            yield* Ref.set(modelsUnavailable, answer.message);
            yield* Ref.set(refusal, null);
          }
          yield* (
            account === null
              ? secrets
                  .remove(ACCOUNT_SECRET_NAME)
                  .pipe(Effect.andThen(withSecrets(forgetDeviceSession())))
              : secrets.set(
                  ACCOUNT_SECRET_NAME,
                  textEncoder.encode(serializeStoredAccount(account)),
                )
          ).pipe(Effect.catch(storageFailure("store the LibraOS account")));
          yield* PubSub.publish(accountChanges, undefined);
          yield* Ref.set(notice, null);
          if (answer.kind === "unavailable" && rekeyFrom === null) {
            yield* retryFillIn(revision);
          } else {
            yield* probeMcp(key);
          }
        }).pipe(
          Effect.tapError(() =>
            kept !== null
              ? restoreConnection(kept)
              : account === null
                ? Effect.void
                : removeLocal(null).pipe(Effect.ignore),
          ),
        );
        return revision;
      }).pipe(Effect.uninterruptible),
    );

    const init = yield* runAgentdInit;
    yield* lock.withPermits(1)(
      Effect.gen(function* () {
        if ((yield* Ref.get(keyRevision)) === revision) yield* Ref.set(agentdSetup, init);
      }),
    );
    return yield* status;
  });

  const connect: LibraosGateway["Service"]["connect"] = (raw) =>
    connectKey(raw, null).pipe(
      Effect.tap(() => settleCompany),
      Effect.withSpan("LibraosGateway.connect"),
    );

  /**
   * `planRevision`: the key revision for which the caller just kept a changed plan; the refresh
   * takes it as changed and does not ask Console again, whose second answer could fail.
   */
  const refreshConnectedModels = Effect.fn("LibraosGateway.refreshConnectedModels")(
    function* (retryRevision: number | undefined, planRevision?: number) {
      const current = yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const revision = yield* Ref.get(keyRevision);
          if (retryRevision !== undefined && retryRevision !== revision) return null;
          if (planRevision !== undefined && planRevision !== revision) return null;
          const key = yield* readKey;
          if (Option.isNone(key)) return null;
          const waiting = yield* fs.exists(agentsPendingFile);
          if (retryRevision !== undefined && !waiting) return null;
          return { key: key.value, revision, waiting };
        }),
      );
      if (current === null) return;
      const { key, revision, waiting } = current;
      // The Gateway can stall. Only snapshot and apply under the key lock.
      const [answer, plan] = yield* Effect.all(
        [askKeyModels(key), planRevision === undefined ? askEnterprise(key) : Effect.succeed(null)],
        { concurrency: 2 },
      );
      const list = answer.kind === "models" ? answer.models : answer.kind === "refused" ? [] : null;
      const ownKey = waiting
        ? undefined
        : opencodeOwnGatewayKey((yield* settings.getSettings).providerInstances, key);
      const ownAnswer = ownKey === undefined ? undefined : yield* askKeyModels(ownKey);
      const ownList =
        ownAnswer?.kind === "models" ? ownAnswer.models : ownAnswer?.kind === "refused" ? [] : null;

      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          if ((yield* Ref.get(keyRevision)) !== revision) return;
          const planChanged = (yield* keepEnterprise(plan)) || planRevision !== undefined;
          const split = yield* Ref.get(enterprise);
          if (waiting && answer.kind === "unavailable") {
            // A key kept here while the server was stopped reaches Antigravity before its models.
            yield* syncAntigravityKey(key).pipe(
              Effect.catch((cause) =>
                Effect.logWarning("LibraOS Gateway: could not update Antigravity · LibraOS", {
                  cause,
                }),
              ),
            );
            yield* Ref.set(modelsUnavailable, answer.message);
            return revision;
          }
          if (waiting && answer.kind === "models") {
            const added = yield* addAgents(key, answer.models).pipe(Effect.result);
            if (added._tag === "Failure") return revision;
          } else {
            // A refusal stops automatic retries. The pending marker allows a later manual refresh.
            if (list !== null) {
              yield* Ref.set(models, list);
              yield* Ref.set(modelsUnavailable, null);
              yield* Ref.set(refusal, answer.kind === "refused" ? answer : null);
            }
            // A plan that changed while the Gateway did not answer splits the list it gave last.
            const known = list ?? (planChanged ? yield* Ref.get(models) : null);
            // After a start it gave none to split: the saved lists lose what Enterprise moves.
            if (known === null && planChanged && split) {
              yield* settings.updateProviderInstances((instances) =>
                withEnterpriseSavedModels(instances, key),
              );
              const pi = savedLibraosPiModels((yield* settings.getSettings).providerInstances);
              if (pi !== null)
                yield* withFiles(writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, pi));
            }
            const snapshot = yield* settings.getSettings;
            if (
              known !== null &&
              snapshot.providerInstances[GATEWAY_INSTANCE_IDS.pi] !== undefined
            ) {
              yield* withFiles(
                writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, libraosPiModels(known, split)),
              );
            }
            const update = (instances: typeof snapshot.providerInstances) => {
              const activeOwnKey = opencodeOwnGatewayKey(instances, key);
              // Console's plans were read for the connected key's account, not for opencode's own key.
              return withGatewayModels(
                instances,
                known,
                activeOwnKey === undefined ? known : activeOwnKey === ownKey ? ownList : null,
                split,
                activeOwnKey === undefined && split,
              );
            };
            if (update(snapshot.providerInstances) !== snapshot.providerInstances) {
              yield* settings.updateProviderInstances(update);
            }
          }
          yield* probeMcp(key);
        }),
      );
    },
    refreshLock.withPermits(1),
    Effect.catch((cause) =>
      Effect.logWarning("LibraOS Gateway: could not update the Gateway agents' models", { cause }),
    ),
  );

  const refreshWith = Effect.fn("LibraosGateway.refreshWith")(function* (planRevision?: number) {
    const revision = yield* refreshConnectedModels(undefined, planRevision);
    if (revision !== undefined) {
      yield* lock.withPermits(1)(
        Effect.gen(function* () {
          if ((yield* Ref.get(keyRevision)) === revision) {
            yield* retryFillIn(revision);
          }
        }),
      );
    }
  });

  const refreshModels: LibraosGateway["Service"]["refreshModels"] = refreshWith().pipe(
    Effect.withSpan("LibraosGateway.refreshModels"),
  );

  // After a refresh, which leaves the key's models; an unreachable Gateway leaves it for the next start.
  const backfillPi: LibraosGateway["Service"]["backfillPi"] = lock
    .withPermits(1)(
      withFiles(
        backfillPiOnce(
          stateDir,
          "libraos",
          Effect.gen(function* () {
            const key = yield* readKey;
            if (Option.isNone(key) || !piAllowed()) return true;
            const list = yield* Ref.get(models);
            if (list === null) return false;
            // A sign-in still waiting for its agents gets Pi with them.
            if (yield* fs.exists(agentsPendingFile)) return true;
            const current = yield* settings.getSettings;
            const present = current.providerInstances[GATEWAY_INSTANCE_IDS.pi] !== undefined;
            if (yield* hadPiGatewayAgent(present, piDir)) return true;
            const split = yield* Ref.get(enterprise);
            yield* writePiGatewayAgentDir(piDir, LIBRAOS_PI_TARGET, libraosPiModels(list, split));
            for (const { instanceId, instance } of gatewayProviderInstances(
              key.value,
              list,
              piDir,
              split,
            )) {
              if (instanceId !== GATEWAY_INSTANCE_IDS.pi) continue;
              yield* settings.updateProviderInstance({ operation: "upsert", instanceId, instance });
            }
            yield* choosePiFirstRunDefault(settings, GATEWAY_INSTANCE_IDS.pi, stateDir);
            return true;
          }),
        ),
      ),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not add the Pi agent", { cause }),
      ),
      Effect.withSpan("LibraosGateway.backfillPi"),
    );

  // Once per state directory, so an agent the person removed is not given back at the next start.
  const backfillAntigravity: LibraosGateway["Service"]["backfillAntigravity"] = lock
    .withPermits(1)(
      Effect.gen(function* () {
        const marker = path.join(stateDir, "pi-gateway", ".backfilled-libraos-antigravity");
        if (yield* fs.exists(marker)) return;
        const key = yield* readKey;
        // A sign-in still waiting for its agents gets Antigravity with them.
        if (Option.isSome(key) && antigravityAllowed() && !(yield* fs.exists(agentsPendingFile))) {
          const current = yield* settings.getSettings;
          const id = GATEWAY_INSTANCE_IDS.antigravity;
          const added = gatewayProviderInstances(key.value, [], piDir).find(
            (entry) => entry.instanceId === id,
          );
          if (added !== undefined && current.providerInstances[id] === undefined) {
            yield* settings.updateProviderInstance({
              operation: "upsert",
              instanceId: id,
              instance: added.instance,
            });
          }
        }
        yield* fs.makeDirectory(path.dirname(marker), { recursive: true, mode: 0o700 });
        yield* fs.writeFileString(marker, "");
      }),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("LibraOS Gateway: could not add the Antigravity agent", { cause }),
      ),
      Effect.withSpan("LibraosGateway.backfillAntigravity"),
    );

  // Once per state directory, so a person who later types the old name back keeps it.
  const shortenNames: LibraosGateway["Service"]["shortenNames"] = Effect.gen(function* () {
    const marker = path.join(stateDir, "pi-gateway", ".renamed-libraos");
    if (yield* fs.exists(marker)) return;
    const current = (yield* settings.getSettings).providerInstances;
    if (withShortGatewayNames(current) !== current) {
      yield* settings.updateProviderInstances(withShortGatewayNames);
    }
    yield* fs.makeDirectory(path.dirname(marker), { recursive: true, mode: 0o700 });
    yield* fs.writeFileString(marker, "");
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("LibraOS Gateway: could not shorten the agents' names", { cause }),
    ),
    Effect.withSpan("LibraosGateway.shortenNames"),
  );

  // The device proof key of libraos/cloud#917; the sign-in stands whatever Console answers.
  const bindProof = (accessToken: string, fresh: boolean) =>
    bindProofKey({ consoleUrl: consoleOrigin, accessToken, fresh }).pipe(
      Effect.tap((binding) =>
        binding === "bound"
          ? Effect.void
          : Effect.logInfo("LibraOS Gateway: the device proof key is not bound", { binding }),
      ),
      withSecrets,
      Effect.provideService(HttpClient.HttpClient, http),
    );

  // A sign-in kept by a build before the device proof binds its key at the first start.
  const bindKeptSignIn = Effect.gen(function* () {
    const kept = yield* readProofKey();
    if (kept !== null && kept.binding !== "new") return;
    const session = yield* readDeviceSession();
    if (session === null || session.consoleUrl !== consoleOrigin) return;
    const signIn = yield* ownSignInToken(session.consoleUrl, session, null);
    if (signIn !== null) yield* bindProof(signIn.token, false);
  }).pipe(
    withSecrets,
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.withSpan("LibraosGateway.bindKeptSignIn"),
  );

  // Agents added by an older build listed the agent's whole catalog; a key changed in Console since the
  // last start shows without waiting for a manual refresh.
  yield* settings.ready.pipe(
    Effect.andThen(shortenNames),
    Effect.andThen(refreshModels),
    Effect.andThen(backfillPi),
    Effect.andThen(backfillAntigravity),
    Effect.catch((cause) =>
      Effect.logWarning("LibraOS Gateway: startup refresh failed", { cause }),
    ),
    Effect.andThen(bindKeptSignIn),
    Effect.forkScoped,
  );

  // The balance is read on focus, so a key revoked while the app runs shows as refused then,
  // not at the next start: the Gateway's answer decides, as at startup.
  // A key only short of the `budget` scope still serves models: nothing to recheck.
  const recheckRefusedKey = (status: number, read: object) =>
    (status === 401 || status === 403) && !("missingScope" in read) ? refreshModels : Effect.void;

  const credits: LibraosGateway["Service"]["credits"] = Effect.gen(function* () {
    // Before the key: an answer for a key replaced meanwhile says nothing of the new account's.
    const revision = yield* Ref.get(keyRevision);
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/credits`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readCreditsAnswer(answer.status, answer.body, consoleOrigin);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    const said = companyKeyOf(answer.status, answer.body);
    // Only an Enterprise account is on a company gateway, so this says it when the plans didn't.
    if (said !== null && said !== "none" && (yield* Ref.get(enterpriseUnread))) {
      const changed = yield* lock.withPermits(1)(
        Effect.gen(function* () {
          return (
            (yield* Ref.get(keyRevision)) === revision &&
            (yield* keepEnterprise({ enterprise: true }))
          );
        }),
      );
      // Not waited for: a chat's Send can be waiting for this answer.
      if (changed) yield* FiberSet.run(companySettling, refreshWith(revision));
    }
    if ((yield* Ref.get(keyRevision)) === revision)
      yield* Ref.set(modelsHere, read.credits?.localModels !== false);
    const balance = withEnterpriseCredits(read.credits, yield* Ref.get(enterprise));
    // A pasted key has no sign-in to get the company gateway's with.
    const signedIn = (yield* Ref.get(signingIn)) || (yield* readAccount) !== null;
    if (said === null || !signedIn) return balance;
    yield* followCompany({ said, revision });
    return typeof said === "string"
      ? balance
      : withCompanySetUp(balance, yield* company.setUp(said.workspaceLimits));
  }).pipe(Effect.withSpan("LibraosGateway.credits"));

  // After a start, a sign-in, a sign-out or a switch: a company gateway's key that is no longer
  // the account's leaves Engine, and the account's own is set.
  const settleCompany = FiberSet.run(
    companySettling,
    Effect.gen(function* () {
      yield* company.follow(null);
      const asks = [Ref.get(enterprise), Ref.get(enterpriseUnread), company.recorded];
      if ((yield* Effect.all(asks)).includes(true)) yield* credits;
    }).pipe(Effect.ignore),
  );
  // The look also tries again what Engine or Console couldn't do before.
  yield* settings.ready.pipe(
    Effect.andThen(settleCompany),
    Effect.andThen(
      Effect.gen(function* () {
        yield* company.nextLook;
        yield* company.look;
      }).pipe(Effect.forever),
    ),
    Effect.ignore,
    Effect.forkScoped,
  );

  const cancelPending = Effect.gen(function* () {
    const current = yield* Ref.get(pending);
    if (current !== null) yield* Fiber.interrupt(current.fiber);
  });

  const signOutLocal = (lastNotice: string | null) =>
    FiberSet.clear(cloudKeyCleanup).pipe(
      Effect.andThen(
        endRemoteAccess((session) => endSession(session).pipe(Effect.ignore)).pipe(
          Effect.catch(storageFailure("remove the relay settings")),
        ),
      ),
      Effect.andThen(lock.withPermits(1)(removeLocal(lastNotice))),
      Effect.tap(
        settleCompany.pipe(
          Effect.flatMap(Fiber.await),
          Effect.timeoutOption(COMPANY_KEY_REMOVAL_WAIT),
        ),
      ),
    );

  const disconnect: LibraosGateway["Service"]["disconnect"] = Effect.gen(function* () {
    yield* cancelPending;
    const account = yield* readAccount;
    return yield* signOutLocal(account === null ? null : STILL_ACTIVE);
  }).pipe(signInLock.withPermits(1), Effect.withSpan("LibraosGateway.disconnect"));

  // Polls at the interval Cloud gave, five seconds slower after each slow_down, until a token or
  // the code's expiry. A failed request is asked again; the expiry still ends it.
  const pollForToken = Effect.fn("LibraosGateway.pollForToken")(function* (
    code: DeviceCode,
    expiresAt: number,
  ) {
    let interval = code.intervalSeconds;
    while (true) {
      yield* Effect.sleep(Duration.seconds(interval));
      if ((yield* Clock.currentTimeMillis) >= expiresAt) {
        return yield* new SignInEnded({
          message: "The sign-in code expired before it was approved.",
        });
      }
      const answer = yield* cloudCall(
        cloudForm("/v1/device/token", {
          grant_type: DEVICE_GRANT_TYPE,
          device_code: code.deviceCode,
          client_id: LIBRAOS_DEVICE_CLIENT_ID,
        }),
      ).pipe(Effect.option);
      if (Option.isNone(answer)) continue;
      const read = readTokenAnswer(answer.value.status, answer.value.body);
      switch (read._tag) {
        case "Token":
          return read;
        case "Pending":
          continue;
        case "SlowDown":
          interval += SLOW_DOWN_SECONDS;
          continue;
        case "Ended":
          return yield* new SignInEnded({ message: read.message });
      }
    }
  });

  // The Console answers this computer's host token once; the relay host connects with it.
  const registerRelay = (token: string, automatic: boolean) =>
    Effect.all({
      environmentId: identity.getEnvironmentId,
      // The key the server signs agent-activity proofs with (EnvironmentSigningKey).
      keys: getOrCreateEnvironmentKeyPairFromSecretStore(secrets),
    }).pipe(
      Effect.mapError(() =>
        fail("This computer's key could not be read, so remote access stays off."),
      ),
      Effect.flatMap(({ environmentId, keys }) =>
        turnOnLibraosRelay({
          stateDir,
          consoleUrl: consoleOrigin,
          accessToken: token,
          deviceName: hostname,
          environmentId,
          environmentKey: keys.publicKey,
          automatic,
        }).pipe(Effect.mapError(relayFailure)),
      ),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
      Effect.provideService(ManagedPolicy.ManagedPolicy, policy),
      Effect.provideService(Signature.Signature, signature),
    );

  /**
   * Keeps this computer's sign-in, so a Cloud workspace connects with a sign-in minted from it and
   * no browser step (libraos/cloud#896). The sign-in stands without it: workspaces then ask for one.
   */
  const keepSignIn = Effect.fn("LibraosGateway.keepSignIn")(function* (
    signedIn: Extract<TokenAnswer, { readonly _tag: "Token" }>,
  ) {
    const { email, tenantId } = signedIn.account;
    const now = yield* Clock.currentTimeMillis;
    yield* withSecrets(
      !tenantId || email === ""
        ? forgetDeviceSession()
        : keepDeviceSession({
            consoleUrl: consoleOrigin,
            email: email.toLowerCase(),
            tenantId,
            accessToken: signedIn.token,
            refreshToken: signedIn.refreshToken,
            accessExpiresAt: now + signedIn.expiresInSeconds * 1000,
          }),
    ).pipe(
      Effect.catch(() =>
        Effect.logInfo("LibraOS Gateway: sign-in kept nothing for connecting Cloud workspaces"),
      ),
    );
    yield* bindProof(signedIn.token, true);
  });

  // With the token: make a key and connect it, revoking it again if connecting fails, so a failed
  // sign-in leaves nothing behind here or in LibraOS, and a key connected before stays as it was.
  const connectWithToken = Effect.fn("LibraosGateway.connectWithToken")(function* (
    signedIn: Extract<TokenAnswer, { readonly _tag: "Token" }>,
  ) {
    const { token, account } = signedIn;
    const current = yield* readAccount;
    const wanted = current?.accountId;
    // After a switch it is for the team connected now; approved in the browser for another one, it
    // would take the person back there.
    if (
      current !== null &&
      wanted !== undefined &&
      wanted !== account.tenantId &&
      (yield* companySignIn) === "other"
    ) {
      yield* FiberSet.run(
        companySettling,
        signOutWorkspaceSignIn(consoleOrigin, token).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.ignore,
        ),
      );
      return yield* new LibraosGatewayError({
        message: `You approved the sign-in for ${account.workspace || "another account"}. Switch to ${current.workspace} in LibraOS Console, then sign in again.`,
        code: "other_account",
      });
    }
    const name = gatewayKeyName(hostname);
    const request = HttpClientRequest.post(`${consoleOrigin}/v1/gateway-keys`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ name, device_name: hostname }),
    );
    const answer = yield* cloudCall(request, token);
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "create a Gateway key"));
    }
    const created = parseGatewayKey(answer.body);
    if (created === null) return yield* fail("LibraOS answered with an unreadable Gateway key.");
    yield* Ref.set(signingIn, true).pipe(
      Effect.andThen(connectKey(created.key, { keyId: created.id, ...account }, true)),
      Effect.tapError(() => revokeInCloud(token, created.id).pipe(Effect.ignore)),
      Effect.andThen(keepSignIn(signedIn)),
      Effect.andThen(company.signedIn),
      Effect.ensuring(Ref.set(signingIn, false)),
    );
    // The key a switch made for this team: one more would stay there with each switch and sign-in.
    if (
      current !== null &&
      wanted !== undefined &&
      wanted === account.tenantId &&
      current.keyId !== created.id
    )
      yield* FiberSet.run(companySettling, revokeInCloud(token, current.keyId).pipe(Effect.ignore));
    // The sign-in stands whatever this answers: without the key, Cloud Workers ask for one.
    yield* turnOnCloudWorkers(token).pipe(
      Effect.catchCause((cause) =>
        Effect.logInfo("LibraOS Gateway: sign-in did not set up Cloud Workers", {
          reason: causeText(cause),
        }),
      ),
    );
    // After Cloud Workers, which also write Engine's settings.
    yield* settleCompany;
    // Signing in makes this computer reachable from the person's phones, unless they turned
    // remote access off here; the sign-in stands either way, and Settings shows why it is off.
    if (!(yield* relayTurnedOff(stateDir))) {
      yield* FiberHandle.run(
        relayRegistration,
        registerRelay(token, true).pipe(
          Effect.catch((error) =>
            Effect.logInfo("LibraOS Gateway: sign-in did not turn on remote access", {
              reason: error.message,
            }),
          ),
        ),
      );
    }
    // Read again after the binding: the status `connectKey` answered came before it.
    return yield* status;
  });

  // An approval for Cloud Workers, as Settings asks for one to finish a sign-in, is a sign-in of the
  // account too: a company gateway the person had set aside is set again (core#2211).
  const finishWithToken = Effect.fn("LibraosGateway.finishWithToken")(function* (
    signedIn: Extract<TokenAnswer, { readonly _tag: "Token" }>,
  ) {
    yield* turnOnCloudWorkers(signedIn.token);
    const account = yield* readAccount;
    const enterprises = yield* Effect.all([Ref.get(enterprise), Ref.get(enterpriseUnread)]);
    if (
      enterprises.includes(true) &&
      account?.tenantId !== undefined &&
      account.tenantId === signedIn.account.tenantId
    ) {
      yield* company.signedIn;
      yield* credits.pipe(Effect.ignore);
      // That read waits a few seconds for the key at most, and Settings reads where workspaces open
      // right after this.
      yield* company.follow(null);
    }
    return yield* status;
  });

  const turnOnRelay = (token: string) =>
    FiberHandle.clear(relayRegistration).pipe(
      Effect.andThen(registerRelay(token, false)),
      Effect.andThen(status),
      Effect.interruptible,
    );

  const revokeWithToken = Effect.fn("LibraosGateway.revokeWithToken")(function* (token: string) {
    const account = yield* readAccount;
    if (account === null) return yield* signOutLocal(null);
    const revoked = yield* revokeInCloud(token, account.keyId).pipe(
      Effect.as(REVOKED_NOTICE),
      Effect.catch((error) =>
        Effect.succeed(`${error.message} It was removed here; ${REVOKE_IN_CONSOLE}`),
      ),
    );
    return yield* signOutLocal(revoked);
  });

  // Whether the connected key was revoked (401), and not refused for what it may not do (403): by
  // the Gateway's answer now, or its last one while it can't be reached.
  const keyRevoked = refreshModels.pipe(
    Effect.andThen(Ref.get(refusal)),
    Effect.map((refused) => refused?.status === 401),
  );

  const signInStart: LibraosGateway["Service"]["signInStart"] = Effect.fn(
    "LibraosGateway.signInStart",
  )(function* (purpose) {
    // A second Connect while one waits keeps its code: the browser page opened for it stays valid.
    const waiting = yield* Ref.get(pending);
    if (
      waiting !== null &&
      waiting.info.purpose === purpose &&
      waiting.info.expiresAt > (yield* Clock.currentTimeMillis)
    ) {
      return waiting.info;
    }
    yield* cancelPending;
    const connected = Option.isSome(yield* readKey);
    const account = yield* readAccount;
    // The company gateway's key takes a sign-in of the account connected now.
    const ofAnother =
      account !== null &&
      (account.accountId !== undefined || (yield* Ref.get(enterprise))) &&
      (yield* companySignIn) === "other";
    if (
      purpose === "connect" &&
      connected &&
      !ofAnother &&
      !(yield* needsSignInAgain(account)) &&
      !(yield* keyRevoked)
    ) {
      return yield* fail("LibraOS Gateway is already connected. Disconnect it first.");
    }
    if (purpose === "revoke" && (!connected || (yield* readAccount) === null)) {
      return yield* fail("This key was not made by signing in, so there is nothing to revoke.");
    }
    if (purpose === "relay") {
      // Before the browser opens: nobody approves a code for a relay that would replace another.
      yield* ensureRemoteClientsAllowed.pipe(
        Effect.provideService(ManagedPolicy.ManagedPolicy, policy),
        Effect.mapError(relayFailure),
      );
      yield* ensureNoOtherRelay(stateDir).pipe(Effect.mapError(relayFailure));
    }
    if (purpose === "cloud") {
      if (!connected || (yield* readAccount) === null) {
        return yield* fail("Sign in to LibraOS first.");
      }
      // Before the browser opens: nobody approves a code for a key that would not be installed.
      yield* cloudKeyDestination;
    }
    yield* Ref.set(notice, null);
    const answer = yield* cloudCall(
      cloudForm("/v1/device/code", { client_id: LIBRAOS_DEVICE_CLIENT_ID }),
    );
    if (answer.status < 200 || answer.status >= 300) {
      return yield* fail(cloudRefusal(answer.status, answer.body, "start a sign-in"));
    }
    const code = parseDeviceCode(answer.body, consoleOrigin);
    if (code === null) return yield* fail("LibraOS answered with an unreadable sign-in code.");
    const expiresAt = (yield* Clock.currentTimeMillis) + code.expiresInSeconds * 1000;
    const info: LibraosGatewaySignIn = {
      purpose,
      userCode: code.userCode,
      verificationUri: code.verificationUri,
      verificationUriComplete: code.verificationUriComplete,
      expiresAt,
    };
    const done = yield* Deferred.make<LibraosGatewayStatus, LibraosGatewayError>();
    const cancelled =
      purpose === "connect"
        ? "Sign-in cancelled. Nothing was connected."
        : purpose === "cloud"
          ? "Cancelled. Cloud Workers were not set up."
          : purpose === "relay"
            ? "Cancelled. Remote access was not turned on."
            : "Cancelled. The key is still connected.";

    // The wait's answer is the status once this sign-in is no longer pending.
    const settle = (outcome: Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>) =>
      outcome.pipe(
        Effect.map((after): LibraosGatewayStatus => ({ ...after, signIn: null })),
        Effect.exit,
        Effect.tap(() =>
          Ref.update(pending, (current) => (current?.done === done ? null : current)),
        ),
        Effect.flatMap((exit) => Deferred.done(done, exit)),
        // Past the token nothing is interrupted, so a Cancel never leaves a key half-connected.
        Effect.uninterruptible,
      );
    const afterToken = (signedIn: Extract<TokenAnswer, { readonly _tag: "Token" }>) =>
      settle(
        purpose === "connect"
          ? connectWithToken(signedIn)
          : purpose === "cloud"
            ? finishWithToken(signedIn)
            : purpose === "relay"
              ? turnOnRelay(signedIn.token)
              : revokeWithToken(signedIn.token),
      );
    const ended = (message: string) =>
      settle(
        purpose !== "revoke"
          ? Effect.fail(fail(message))
          : // Revoking could not happen: still disconnect here, and say so.
            signOutLocal(
              `LibraOS did not revoke the key: ${message} It was removed here; ${REVOKE_IN_CONSOLE}`,
            ),
      );

    const flow = pollForToken(code, expiresAt).pipe(
      Effect.matchEffect({
        onSuccess: afterToken,
        onFailure: (error) => ended(error.message),
      }),
      Effect.onInterrupt(() => Deferred.fail(done, fail(cancelled))),
      Effect.ensuring(Ref.update(pending, (current) => (current?.done === done ? null : current))),
    );
    const fiber = yield* Effect.forkIn(flow, scope);
    yield* Ref.set(pending, { info, done, fiber });
    return info;
  }, signInLock.withPermits(1));

  const signInWait: LibraosGateway["Service"]["signInWait"] = Effect.gen(function* () {
    const current = yield* Ref.get(pending);
    if (current === null) return yield* fail("No sign-in is waiting.");
    return yield* Deferred.await(current.done);
  }).pipe(Effect.withSpan("LibraosGateway.signInWait"));

  const signInCancel: LibraosGateway["Service"]["signInCancel"] = cancelPending.pipe(
    Effect.andThen(status),
    signInLock.withPermits(1),
    Effect.withSpan("LibraosGateway.signInCancel"),
  );

  const checkout: LibraosGateway["Service"]["checkout"] = Effect.fn("LibraosGateway.checkout")(
    function* (usd) {
      const key = yield* readKey;
      if (Option.isNone(key)) return yield* fail("Connect the LibraOS Gateway to buy credits.");
      const request = HttpClientRequest.post(`${consoleOrigin}/v1/credits/checkout`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyJsonUnsafe({ usd }),
      );
      const answer = yield* cloudCall(request, key.value);
      const read = readCheckoutAnswer(answer.status, answer.body, consoleOrigin);
      if ("refusal" in read) return yield* fail(read.refusal);
      return read;
    },
  );

  const plans: LibraosGateway["Service"]["plans"] = Effect.gen(function* () {
    // Before the key: an answer for a key replaced meanwhile is not kept for the new one.
    const revision = yield* Ref.get(keyRevision);
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/plans`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readPlansAnswer(answer.status, answer.body, consoleOrigin);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    // A plan changed in Console reaches the balance at once and the agents' lists without waiting
    // for the next start.
    const changed = yield* lock.withPermits(1)(
      Effect.gen(function* () {
        if ((yield* Ref.get(keyRevision)) !== revision) return false;
        return yield* keepEnterprise(read);
      }),
    );
    if (changed) yield* refreshWith(revision);
    return withEnterprisePlans(read.plans, read.enterprise);
  }).pipe(Effect.withSpan("LibraosGateway.plans"));

  const planCheckout: LibraosGateway["Service"]["planCheckout"] = Effect.fn(
    "LibraosGateway.planCheckout",
  )(function* (plan) {
    const key = yield* readKey;
    if (Option.isNone(key)) return yield* fail("Connect the LibraOS Gateway to choose a plan.");
    const request = HttpClientRequest.post(`${consoleOrigin}/v1/plans/checkout`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ plan }),
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readCheckoutAnswer(answer.status, answer.body, consoleOrigin);
    if ("refusal" in read) return yield* fail(read.refusal);
    return read;
  });

  const setCloudRoute: LibraosGateway["Service"]["setCloudRoute"] = Effect.fn(
    "LibraosGateway.setCloudRoute",
  )(function* (setting) {
    const key = yield* readKey;
    if (Option.isNone(key)) return yield* fail("Sign in to LibraOS to change where tasks run.");
    const request = HttpClientRequest.patch(`${consoleOrigin}/v1/account/settings`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ cloud_route: setting }),
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readCloudRouteAnswer(answer.status, answer.body);
    if (read.refusal !== undefined) return yield* fail(read.refusal);
    return {};
  });

  const setPlanOverage: LibraosGateway["Service"]["setPlanOverage"] = Effect.fn(
    "LibraosGateway.setPlanOverage",
  )(function* (on) {
    const key = yield* readKey;
    if (Option.isNone(key))
      return yield* fail("Sign in to LibraOS to use credits after the plan limit.");
    const request = HttpClientRequest.patch(`${consoleOrigin}/v1/account/settings`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyJsonUnsafe({ plan_overage: on }),
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readPlanOverageAnswer(answer.status, answer.body, on);
    if ("refusal" in read) return yield* fail(read.refusal);
    return read;
  });

  const planResets: LibraosGateway["Service"]["planResets"] = Effect.gen(function* () {
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/plan/resets`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readPlanResetsAnswer(answer.status, answer.body);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    return read.resets;
  }).pipe(Effect.withSpan("LibraosGateway.planResets"));

  const teamUsage: LibraosGateway["Service"]["teamUsage"] = Effect.gen(function* () {
    const key = yield* readKey;
    if (Option.isNone(key)) return null;
    const request = HttpClientRequest.get(`${consoleOrigin}/v1/plan/members`).pipe(
      HttpClientRequest.acceptJson,
    );
    const answer = yield* cloudCall(request, key.value);
    const read = readTeamUsageAnswer(answer.status, answer.body);
    yield* recheckRefusedKey(answer.status, read);
    if ("refusal" in read) return yield* usageFailure(read);
    return read.team;
  }).pipe(Effect.withSpan("LibraosGateway.teamUsage"));

  const usePlanReset: LibraosGateway["Service"]["usePlanReset"] = Effect.fn(
    "LibraosGateway.usePlanReset",
  )(function* (id) {
    const key = yield* readKey;
    if (Option.isNone(key)) return yield* fail("Sign in to LibraOS to use a reset.");
    const request = HttpClientRequest.post(
      `${consoleOrigin}/v1/plan/resets/${encodeURIComponent(id)}/use`,
    ).pipe(HttpClientRequest.acceptJson);
    const answer = yield* cloudCall(request, key.value);
    const read = readPlanResetUseAnswer(answer.status, answer.body);
    if ("refusal" in read) return yield* fail(read.refusal);
    return read;
  });

  // The team API with the connected key; a call without one reads as an older Console's answer.
  const teamSend: ConsoleSend = Effect.fn("LibraosGateway.teamSend")(
    function* (method, route, body) {
      const key = yield* readKey;
      if (Option.isNone(key)) return { status: 404, body: undefined };
      const request = HttpClientRequest.make(method)(`${consoleOrigin}${route}`).pipe(
        HttpClientRequest.acceptJson,
        (request) =>
          body === undefined ? request : HttpClientRequest.bodyJsonUnsafe(request, body),
      );
      const answer = yield* cloudCall(request, key.value);
      // A key the Gateway refuses shows as refused here too, as on a balance read.
      if (method === "GET") yield* recheckRefusedKey(answer.status, {});
      return answer;
    },
  );
  const teams = consoleTeamsClient(teamSend, consoleOrigin);
  const needsKey = Effect.fn("LibraosGateway.teamWrite")(function* <A>(
    effect: Effect.Effect<A, LibraosGatewayError>,
    what: string,
  ) {
    if (Option.isNone(yield* readKey)) return yield* fail(`Sign in to LibraOS to ${what}.`);
    return yield* effect;
  });

  const teamInvite: LibraosGateway["Service"]["teamInvite"] = Effect.fn(
    "LibraosGateway.teamInvite",
  )(function* (input) {
    return yield* needsKey(teams.invite(input), "invite people");
  });
  const teamRevokeInvite: LibraosGateway["Service"]["teamRevokeInvite"] = Effect.fn(
    "LibraosGateway.teamRevokeInvite",
  )(function* (id) {
    return yield* needsKey(teams.revokeInvite(id), "revoke an invite");
  });
  const teamRemoveMember: LibraosGateway["Service"]["teamRemoveMember"] = Effect.fn(
    "LibraosGateway.teamRemoveMember",
  )(function* (id) {
    return yield* needsKey(teams.removeMember(id), "remove someone");
  });
  const teamSetMemberLimit: LibraosGateway["Service"]["teamSetMemberLimit"] = Effect.fn(
    "LibraosGateway.teamSetMemberLimit",
  )(function* (id, limitPercent) {
    return yield* needsKey(teams.setMemberLimit(id, limitPercent), "change a limit");
  });
  const teamSetBillingOnly: LibraosGateway["Service"]["teamSetBillingOnly"] = Effect.fn(
    "LibraosGateway.teamSetBillingOnly",
  )(function* (billingOnly, confirmExtraSeat) {
    return yield* needsKey(teams.setBillingOnly(billingOnly, confirmExtraSeat), "change your seat");
  });
  const teamSetInviteByLink: LibraosGateway["Service"]["teamSetInviteByLink"] = Effect.fn(
    "LibraosGateway.teamSetInviteByLink",
  )(function* (inviteByLink) {
    return yield* needsKey(teams.setInviteByLink(inviteByLink), "change how invites are sent");
  });
  const newTeam: LibraosGateway["Service"]["newTeam"] = Effect.fn("LibraosGateway.newTeam")(
    function* (name) {
      return yield* needsKey(teams.newTeam(name), "open a team");
    },
  );

  const switchTeam: LibraosGateway["Service"]["switchTeam"] = Effect.fn(
    "LibraosGateway.switchTeam",
  )(function* (accountId) {
    const before = yield* readAccount;
    const answer = yield* needsKey(teams.switchTo(accountId), "switch teams");
    const session = yield* withSecrets(readDeviceSession());
    // One that waits is for the account before: approved later, it would take the person back there.
    if ((yield* Ref.get(pending))?.info.purpose === "connect")
      yield* cancelPending.pipe(signInLock.withPermits(1));
    // Console revoked the old key already: the new one is connected whatever else fails.
    yield* connectKey(answer.key, {
      keyId: answer.keyId,
      email: before?.email ?? "",
      workspace: answer.account.name,
      accountId: answer.account.accountId,
      // Back on the account this computer signed in to, whose company gateway key it can get.
      ...(session?.tenantId === answer.account.accountId ? { tenantId: session.tenantId } : {}),
      ...(answer.account.role === "viewer" ? { viewer: true } : {}),
    }).pipe(Effect.ensuring(settleCompany));
    return { account: answer.account };
  });

  return LibraosGateway.of({
    status,
    connect,
    disconnect,
    keyRevision: Ref.get(keyRevision),
    refreshModels,
    backfillPi,
    backfillAntigravity,
    shortenNames,
    signInStart,
    signInWait,
    signInCancel,
    credits,
    workspaceGatewayKey: company.byPerson,
    closedWorkspaces: Queue.take(closedWorkspaces),
    newCompanyKey: Queue.take(newCompanyKeys),
    companyKeyLeaving: company.leaving,
    checkout,
    plans,
    planCheckout,
    setCloudRoute,
    setPlanOverage,
    planResets,
    teamUsage,
    usePlanReset,
    teamAccounts: Effect.all([teams.accounts, Ref.get(enterprise)]).pipe(
      Effect.map(([answer, on]) =>
        answer === null
          ? null
          : { ...answer, accounts: withEnterpriseAccount(answer.accounts, on) },
      ),
      Effect.withSpan("LibraosGateway.teamAccounts"),
    ),
    teamsSummary: Effect.all([teams.summary, Ref.get(enterprise)]).pipe(
      Effect.map(([answer, on]) =>
        answer === null ? null : { ...answer, rows: withEnterpriseAccount(answer.rows, on) },
      ),
      Effect.withSpan("LibraosGateway.teamsSummary"),
    ),
    team: teams.team.pipe(Effect.withSpan("LibraosGateway.team")),
    teamInvite,
    teamRevokeInvite,
    teamRemoveMember,
    teamSetMemberLimit,
    teamSetBillingOnly,
    teamSetInviteByLink,
    switchTeam,
    newTeam,
    subscribeKeyChanges: PubSub.subscribe(keyChanges),
    subscribeAccountChanges: PubSub.subscribe(accountChanges),
    dropHandedKey,
  });
});

export const layer = Layer.effect(LibraosGateway, make()).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(ServerEnvironment.layerIdentity),
);
