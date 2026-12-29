import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AgentdCommandError, type AgentdCloudSetup } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { libraosOwnerCredits } from "@t3tools/contracts/libraosGateway";
import type { ManagedPolicyDocument } from "@t3tools/contracts/managedPolicy";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import { ClaudeSettings } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { readCustomModelEntries } from "@t3tools/shared/model";
import { CommandAvailability } from "@t3tools/shared/shell";
import { verifyDpopProof } from "@t3tools/shared/dpop";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";

import { type AccountKey, makeWorkspaces } from "../agentd/agentdWorkspaces.ts";
import { AgentdBridge } from "../agentd/AgentdBridge.ts";
import { EnvironmentAuth, ServerAuthSessionRevocationError } from "../auth/EnvironmentAuth.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { mergeClaudeProcessEnvironment } from "../provider/Drivers/ClaudeHome.ts";
import { relayEndpoint } from "../agentd/relay/relayApi.ts";
import { linkRelaySession, pairingCodeHash } from "../agentd/relay/relayStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { ProviderInstanceRegistryMutator } from "../provider/ProviderInstanceRegistryMutator.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { layer as serverSettingsLayer, ServerSettingsService } from "../serverSettings.ts";
import {
  CLAUDE_SETTING_SOURCES,
  claudeLaunchEndpointKey,
  readClaudeKeySettings,
  withClaudeLaunchKey,
} from "./claudeGatewayKey.ts";
import {
  enterpriseMarkerFile,
  makeConnectedGatewayKey,
  makeGatewayKeyModels,
} from "./gatewayKeyModels.ts";
import {
  codexGatewayLaunchArgs,
  GATEWAY_INSTANCE_IDS,
  gatewayProviderInstances,
} from "./gatewaySetup.ts";
import { LibraosModelsHere } from "./libraosModelsHere.ts";
import { companyKeyFile, makeCompanyGatewayKey } from "./companyGatewayKey.ts";
import { readCompanyKeyAnswer } from "./gatewayCredits.ts";
import * as GatewayKeyRestart from "./gatewayKeyRestart.ts";
import { insideGateway, keepHandedGatewayKey } from "./handedGatewayKey.ts";
import * as LibraosGateway from "./LibraosGateway.ts";

// Another family's model keeps its Gateway id, sits under its family and has no agent options.
const otherFamily = (slug: string, name?: string) => ({
  slug,
  ...(name ? { name } : {}),
  subProvider: slug.split("/")[0],
  capabilities: { optionDescriptors: [] },
});
// The agent's own family by its full id: options come from the catalog model it names.
const ownFullId = (slug: string) => ({ slug, subProvider: slug.split("/")[0] });

const decodeClaudeSettings = Schema.decodeEffect(ClaudeSettings);

const GOOD_KEY = "lk_good_key_0123456789";
// A key the user put on the opencode Gateway agent instead of the connected one.
const OWN_KEY = "lk_own_key_0123456789";
const GATEWAY_INSTANCES = [
  "libraosClaude",
  "libraosCodex",
  "libraosOpencode",
  "libraosPi",
  "libraosAntigravity",
];

const SIGNED_IN_KEY = "lk_signed_in_key_0123456789";
const SESSION_TOKEN = "session-token-kept-for-workspaces";
const SESSION_REFRESH_TOKEN = "session-refresh-token";
const CLOUD_KEY = "ak_cloud_key_never_to_be_seen";
const JOB_API = "https://cloud-api.libraos.com";
const cloudKeyMade = {
  status: 201,
  body: {
    id: "ck_1",
    key: CLOUD_KEY,
    hint: "ak_…seen",
    name: "LibraOS Next on testhost",
    url: JOB_API,
  },
};

interface CloudRequest {
  readonly method: string;
  readonly url: string;
  readonly authorization: string | undefined;
  readonly dpop?: string | undefined;
  readonly body: string;
}

/** What Console answers in turn; the last response repeats. */
type ConsoleScript = Array<{
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Readonly<Record<string, string>>;
}>;

const nextResponse = (script: ConsoleScript) => {
  const next = script.length > 1 ? script.shift()! : script[0]!;
  return next.status === 204
    ? new Response(null, { status: next.status })
    : Response.json(next.body, { status: next.status, headers: next.headers ?? {} });
};

const pending = { status: 400, body: { error: "authorization_pending" } };
const granted = {
  status: 200,
  body: {
    access_token: SESSION_TOKEN,
    refresh_token: SESSION_REFRESH_TOKEN,
    expires_in: 86400,
    token_type: "Bearer",
    email: "jo@example.com",
    workspace: "Acme",
    tenant_id: "tenant-acme",
  },
};

const COMPANY_KEY = "cg_company_key_never_to_be_seen";
const COMPANY_GATEWAY = "https://gateway.example.com";

/**
 * LibraOS Engine's gateway for workspaces, over the one key it holds. A key set through its bridge
 * without `account` is one the person set.
 */
function engineGateway(held: { url: string; key: string } | null = null) {
  const engine = {
    held,
    account: false,
    /** It opens on LibraOS Cloud whatever key it holds, and doesn't say whose that one is. */
    cloudOnly: false,
    /** Nor does it of a key the gateway refuses. */
    keyRefused: (_key: string): boolean => false,
    changes: 0,
    changedTo: null as string | null,
    /** False: its settings history is shown to its owner only, who this isn't. */
    showsHistory: true,
    /** False: Engine isn't installed yet. */
    installed: true,
    refuses: null as string | null,
    /** What it was told, in order; never the key. */
    told: [] as string[],
    /** Runs once it has read which key it holds, before that answer is out. */
    whileAnswering: Effect.void as Effect.Effect<unknown>,
    beforeSet: Effect.void as Effect.Effect<unknown>,
    afterClear: Effect.void as Effect.Effect<unknown>,
  };
  const missing = new AgentdCommandError({
    message: "LibraOS Engine isn't on this computer.",
    notSetUp: true,
  });
  const ask = <A>(answer: () => A) =>
    Effect.suspend(() => (engine.installed ? Effect.sync(answer) : Effect.fail(missing)));
  return Object.assign(engine, {
    bridge: {
      workspaceGatewayHeld: Effect.suspend(() =>
        ask(() => {
          const { held, account, cloudOnly } = engine;
          if (held === null) return { origin: null, account: null, opensCloud: cloudOnly };
          const unsaid = cloudOnly || engine.keyRefused(held.key);
          return { origin: held.url, account: unsaid ? null : account, opensCloud: cloudOnly };
        }).pipe(Effect.tap(() => engine.whileAnswering)),
      ),
      workspaceGatewayChange: Effect.suspend(() =>
        ask(() =>
          engine.showsHistory
            ? {
                id: engine.changes > 0 ? `cfg-${engine.changes}` : null,
                origin: engine.changedTo,
              }
            : null,
        ),
      ),
      workspaceGatewayKey: (input, account?: AccountKey) =>
        (input.action === "set" ? engine.beforeSet : Effect.void).pipe(
          Effect.andThen(
            ask(() => {
              engine.told.push(input.action === "set" ? `set ${input.url}` : input.action);
              if (engine.refuses !== null)
                return {
                  kind: "error" as const,
                  error: { code: "busy" as const, message: engine.refuses },
                };
              engine.held = input.action === "set" ? { url: input.url, key: input.key } : null;
              engine.account = account !== undefined;
              engine.changes += 1;
              engine.changedTo = engine.held?.url ?? null;
              return {
                kind: "done" as const,
                change: engine.showsHistory ? `cfg-${engine.changes}` : null,
              };
            }),
          ),
          Effect.tap(() => (input.action === "clear" ? engine.afterClear : Effect.void)),
        ),
    } satisfies Partial<AgentdBridge["Service"]>,
  });
}

function setup(
  options: {
    readonly settings?: Parameters<typeof ServerSettingsService.layerTest>[0];
    /** Agent commands on this host's PATH. */
    readonly found?: ReadonlyArray<string>;
    /** Settings never ready, so the startup refresh and backfill wait for the test to run them. */
    readonly holdStartup?: boolean;
    readonly tokenScript?: ConsoleScript;
    readonly createdKey?: string;
    /** What Console answers GET /v1/credits and POST /v1/credits/checkout; 404 when absent. */
    readonly credits?: { readonly status: number; readonly body: unknown };
    readonly checkout?: { readonly status: number; readonly body: unknown };
    /** What Console answers GET /v1/plans and POST /v1/plans/checkout; 404 when absent. */
    readonly plans?: { readonly status: number; readonly body: unknown };
    readonly planCheckout?: { readonly status: number; readonly body: unknown };
    /** What Console answers PATCH /v1/account/settings; 404 when absent. */
    readonly accountSettings?: { readonly status: number; readonly body: unknown };
    /** What Console answers GET /v1/plan/resets and POST /v1/plan/resets/{id}/use; 404 when absent. */
    readonly planResets?: { readonly status: number; readonly body: unknown };
    readonly planResetUse?: { readonly status: number; readonly body: unknown };
    /** What Console answers POST /v1/cloud-keys; 404, as a Console without the endpoint, when absent. */
    readonly cloudKey?: { readonly status: number; readonly body: unknown };
    /** What Console answers POST /v1/relay/hosts; 404 when absent. */
    readonly relayHost?: { readonly status: number; readonly body: unknown };
    readonly relayScript?: ConsoleScript;
    readonly cloudDeleteScript?: ConsoleScript;
    /** The administrator's managed policy; unmanaged when absent. */
    readonly policy?: ManagedPolicyDocument;
    /** What agentd says of Cloud Workers; by default LibraOS's Job API with no key set up. */
    readonly cloudSetup?: Partial<AgentdCloudSetup>;
    /** agentd didn't offer `cloud setup`: canConfigure is left out. */
    readonly setupNotOffered?: boolean;
    /** agentd's reason for refusing the key it is given; it installs it when absent. */
    readonly installFails?: (key: string) => string;
    /** The server's environment; the test process's when absent. */
    readonly env?: Record<string, string>;
    /** Runs after each provider instance the gateway adds or replaces. */
    readonly onUpsert?: (instanceId: string) => Effect.Effect<unknown>;
    readonly beforeModels?: (key: string | undefined) => Effect.Effect<unknown>;
    /** Where the fake Console answers; LibraOS's own when absent. */
    readonly consoleOrigin?: string;
    /** The fake Console's team API; a path it leaves undefined answers 404. */
    readonly teams?: (path: string, method: string, body: string) => Response | undefined;
    /** What Console answers POST /v1/device/proof-key in turn; 404 when absent. */
    readonly proofKey?: ConsoleScript;
    /** The server's own settings, kept in a file with their secrets apart, never ready. */
    readonly realSettings?: boolean;
    /** LibraOS Engine's gateway for workspaces; asked for by no test that leaves it out. */
    readonly engine?: ReturnType<typeof engineGateway>;
    /** What the company gateway answers the key it is asked with. */
    readonly company?: (path: string, key: string | undefined) => Response;
    /** Ends a session of a client here; without it the gateway runs with no sessions to end. */
    readonly revokeSession?: EnvironmentAuth["Service"]["revokeSession"];
  } = {},
) {
  const consoleOrigin = options.consoleOrigin ?? "https://console.libraos.com";
  /** The origin of every request the server sent, Console's and the Gateway's. */
  const origins: string[] = [];
  const installs: Array<{ readonly key: string; readonly url: string }> = [];
  // What Console answers POST /v1/cloud-keys now: a test may change it between sign-ins.
  const cloudKeys = { answer: options.cloudKey };
  const logs: string[] = [];
  // What Console says of the key now: served, revoked, or the Gateway is down.
  // "hang": the Gateway never answers, so only the check's own deadline ends the wait.
  // "forbidden": the key stands but may not list models. A key in `ended` is revoked by itself.
  const gatewayState = {
    now: "served" as "served" | "revoked" | "forbidden" | "down" | "hang",
    ended: new Set<string>(),
  };
  const served: Array<{ readonly id: string }> = [
    { id: "anthropic/claude-opus-5-5" },
    { id: "openai/gpt-5.5" },
  ];
  const tokenScript = options.tokenScript ?? [granted];
  const cloud: CloudRequest[] = [];
  const secrets = new Map<string, Uint8Array>();
  /** Secrets the store can't remove now. */
  const stuckSecrets = new Set<string>();
  const relayEnabled = Deferred.makeUnsafe<void>();
  const proofKeyBound = Deferred.makeUnsafe<void>();
  const relayLimited = Deferred.makeUnsafe<void>();
  const cloudDeleteLimited = Deferred.makeUnsafe<void>();
  const cloudKeyRevoked = Deferred.makeUnsafe<void>();
  const runs: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> = [];
  const secretStore = ServerSecretStore.ServerSecretStore.of({
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
    set: (name, value) =>
      Effect.sync(() => void secrets.set(name, value)).pipe(
        Effect.tap(() =>
          name === "cloud-publish-agent-activity"
            ? Deferred.succeed(relayEnabled, undefined)
            : name === "libraos-device-proof-key" &&
                new TextDecoder().decode(value).includes('"binding":"bound"')
              ? Deferred.succeed(proofKeyBound, undefined)
              : Effect.void,
        ),
      ),
    remove: (name) =>
      Effect.suspend(() =>
        stuckSecrets.has(name)
          ? Effect.fail(
              new ServerSecretStore.SecretStoreRemoveError({
                resource: `secret ${name}`,
                cause: "stuck",
              }),
            )
          : Effect.sync(() => void secrets.delete(name)),
      ),
    create: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    getOrCreateRandom: () => Effect.die("unused"),
  });
  const runner = ProcessRunner.ProcessRunner.of({
    run: (input) =>
      Effect.sync(() => {
        runs.push({ command: input.command, args: input.args });
        const help = input.args.includes("--help");
        return {
          stdout: help
            ? "usage: agentd init [--no-services] [--model-key FILE [--model-base URL]]"
            : "set up",
          stderr: "",
          code: 0,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        } as ProcessRunner.ProcessRunOutput;
      }),
  });
  const cloudAnswer = (url: URL, method: string, body: string) => {
    const team = options.teams?.(url.pathname, method, body);
    if (team !== undefined) return team;
    if (url.pathname === "/v1/device/code") {
      return Response.json({
        device_code: "dev-code",
        user_code: "ABCD-EFGH",
        verification_uri: `${consoleOrigin}/device`,
        verification_uri_complete: `${consoleOrigin}/device?user_code=ABCD-EFGH`,
        expires_in: 60,
        interval: 5,
      });
    }
    if (url.pathname === "/v1/device/token") {
      return nextResponse(tokenScript);
    }
    if (url.pathname === "/v1/device/proof-key" && method === "POST" && options.proofKey) {
      return nextResponse(options.proofKey);
    }
    if (url.pathname === "/v1/gateway-keys" && method === "POST") {
      return Response.json(
        { id: "key_1", key: options.createdKey ?? SIGNED_IN_KEY, hint: "lk_…6789" },
        { status: 201 },
      );
    }
    if (url.pathname === "/v1/gateway-keys/key_1" && method === "DELETE") {
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/v1/cloud-keys" && method === "POST" && cloudKeys.answer) {
      return Response.json(cloudKeys.answer.body, { status: cloudKeys.answer.status });
    }
    if (url.pathname === "/v1/relay/hosts" && method === "POST") {
      if (options.relayScript) return nextResponse(options.relayScript);
      if (options.relayHost) return nextResponse([options.relayHost]);
    }
    if (url.pathname === "/v1/cloud-keys/ck_1" && method === "DELETE") {
      return nextResponse(options.cloudDeleteScript ?? [{ status: 204, body: null }]);
    }
    const billing =
      url.pathname === "/v1/credits" && method === "GET"
        ? options.credits
        : url.pathname === "/v1/credits/checkout" && method === "POST"
          ? options.checkout
          : url.pathname === "/v1/plans" && method === "GET"
            ? options.plans
            : url.pathname === "/v1/plans/checkout" && method === "POST"
              ? options.planCheckout
              : url.pathname === "/v1/account/settings" && method === "PATCH"
                ? options.accountSettings
                : url.pathname === "/v1/plan/resets" && method === "GET"
                  ? options.planResets
                  : url.pathname.startsWith("/v1/plan/resets/") && method === "POST"
                    ? options.planResetUse
                    : undefined;
    if (billing !== undefined) return Response.json(billing.body, { status: billing.status });
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const http = HttpClient.make((request) =>
    Effect.gen(function* () {
      const url = new URL(request.url);
      origins.push(url.origin);
      if (url.origin !== consoleOrigin) {
        yield* (
          options.beforeModels?.(request.headers.authorization?.replace("Bearer ", "")) ??
          Effect.void
        );
        if (gatewayState.now === "hang") return yield* Effect.never;
      }
      const response = answer(request, url);
      if (url.pathname === "/v1/relay/hosts" && response.status === 429) {
        yield* Deferred.succeed(relayLimited, undefined);
      }
      if (url.pathname === "/v1/cloud-keys/ck_1") {
        yield* Deferred.succeed(
          response.status === 429 ? cloudDeleteLimited : cloudKeyRevoked,
          undefined,
        );
      }
      return response;
    }),
  );
  const answer = (request: HttpClientRequest.HttpClientRequest, url: URL) => {
    if (url.origin === consoleOrigin) {
      const body = request.body;
      const sent =
        "body" in body && body.body instanceof Uint8Array
          ? new TextDecoder().decode(body.body)
          : "";
      cloud.push({
        method: request.method,
        url: url.pathname,
        authorization: request.headers.authorization,
        ...(request.headers.dpop === undefined ? {} : { dpop: request.headers.dpop }),
        body: sent,
      });
      return HttpClientResponse.fromWeb(request, cloudAnswer(url, request.method, sent));
    }
    const key = request.headers.authorization?.replace("Bearer ", "");
    if (url.origin === COMPANY_GATEWAY && options.company !== undefined)
      return HttpClientResponse.fromWeb(request, options.company(url.pathname, key));
    return HttpClientResponse.fromWeb(
      request,
      gatewayState.now === "down"
        ? Response.json({ error: { message: "Upstream unavailable." } }, { status: 502 })
        : gatewayState.now === "forbidden"
          ? Response.json({ error: { message: "This key may not do that." } }, { status: 403 })
          : (key === GOOD_KEY || key === SIGNED_IN_KEY) &&
              gatewayState.now === "served" &&
              !gatewayState.ended.has(key)
            ? Response.json({ data: served })
            : key === OWN_KEY
              ? Response.json({ data: [{ id: "openai/gpt-6-sol" }] })
              : Response.json(
                  { error: { message: "This API key is not valid.", type: "invalid_api_key" } },
                  { status: 401 },
                ),
    );
  };
  const config = ServerConfig.layerTest(process.cwd(), { prefix: "t3-gateway-test-" });
  const layer = Layer.effect(LibraosGateway.LibraosGateway, LibraosGateway.make()).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        // The key file's mode 600 is the POSIX path; Windows uses an ACL instead.
        Layer.succeed(HostProcess.Platform, "linux"),
        Layer.succeed(HostProcess.Hostname, "testhost"),
        Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
          getEnvironmentId: Effect.succeed(EnvironmentId.make("env-testhost")),
        }),
        options.env ? Layer.succeed(HostProcess.Environment, options.env) : Layer.empty,
        options.revokeSession
          ? Layer.mock(EnvironmentAuth)({ revokeSession: options.revokeSession })
          : Layer.empty,
        Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore),
        Layer.succeed(ProcessRunner.ProcessRunner, runner),
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.mock(AgentdBridge)({
          binary: Effect.succeed("agentd"),
          ...options.engine?.bridge,
          cloudSetup: () => {
            const { canConfigure, ...answer } = {
              supported: true,
              canConfigure: true,
              setupUrl: JOB_API,
              project: null,
              balanceUsd: null,
              balanceText: null,
              defaultBudget: null,
              problem: "setup" as const,
              ...options.cloudSetup,
            };
            return Effect.succeed(options.setupNotOffered ? answer : { ...answer, canConfigure });
          },
          cloudConfigure: (input) => {
            installs.push(input);
            return options.installFails
              ? Effect.fail(
                  new AgentdCommandError({
                    message: options.installFails(input.key),
                    notSetUp: false,
                  }),
                )
              : Effect.succeed({ balanceUsd: 5 });
          },
        }),
        Logger.layer(
          [Logger.make((entry) => void logs.push(JSON.stringify([entry.message, entry.cause])))],
          { mergeWithExisting: false },
        ),
        Layer.succeed(CommandAvailability, (command: string) =>
          Effect.succeed(options.found?.includes(command) ?? false),
        ),
        options.realSettings
          ? serverSettingsLayer.pipe(
              Layer.provide(Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore)),
              Layer.provide(ManagedPolicy.layerTest(options.policy)),
              Layer.provide(SqlitePersistence.layerMemory),
              Layer.provide(config),
            )
          : options.holdStartup || options.onUpsert
            ? Layer.effect(
                ServerSettingsService,
                Effect.map(Effect.service(ServerSettingsService), (service) =>
                  ServerSettingsService.of({
                    ...service,
                    ...(options.holdStartup ? { ready: Effect.never } : {}),
                    updateProviderInstance: (mutation, patch) =>
                      service
                        .updateProviderInstance(mutation, patch)
                        .pipe(
                          Effect.tap(() =>
                            mutation.operation === "upsert" && options.onUpsert
                              ? options.onUpsert(mutation.instanceId)
                              : Effect.void,
                          ),
                        ),
                  }),
                ),
              ).pipe(Layer.provide(ServerSettingsService.layerTest(options.settings)))
            : ServerSettingsService.layerTest(options.settings),
        config,
        ManagedPolicy.layerTest(options.policy),
        // Makes the environment key a registration names; the server and the CLI provide it too.
        NodeCrypto.layer,
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return {
    gatewayState,
    served,
    secrets,
    stuckSecrets,
    runs,
    cloud,
    cloudKeys,
    installs,
    logs,
    origins,
    relayEnabled,
    proofKeyBound,
    relayLimited,
    cloudDeleteLimited,
    cloudKeyRevoked,
    layer,
  };
}

it.effect("a refused key shows the Gateway's message and keeps nothing", () => {
  const { secrets, runs, layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const exit = yield* Effect.exit(gateway.connect("lk_revoked_key_0123456789"));
    assert.isTrue(Exit.isFailure(exit));
    if (Exit.isFailure(exit)) {
      assert.include(String(exit.cause), "This API key is not valid.");
    }
    assert.strictEqual(secrets.size, 0);
    assert.strictEqual(runs.length, 0);
    const settings = yield* ServerSettingsService;
    const instances = Object.keys((yield* settings.getSettings).providerInstances);
    for (const id of GATEWAY_INSTANCES) assert.notInclude(instances, id);
  }).pipe(Effect.provide(layer));
});

it.effect("connect keeps the key for agentd and the agents; disconnect removes it all", () => {
  const { secrets, runs, layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const keyFile = path.join(
      (yield* ServerConfig.ServerConfig).stateDir,
      "agentd",
      "libraos-gateway-key",
    );

    const before = yield* gateway.keyRevision;
    const connected = yield* gateway.connect(`  ${GOOD_KEY}\n`);
    assert.isTrue(connected.connected);
    // A cached read of the old key (the chat's handoff rule) sees the key changed.
    const afterConnect = yield* gateway.keyRevision;
    assert.notStrictEqual(afterConnect, before);
    assert.deepStrictEqual(
      connected.models.map((model) => model.id),
      ["anthropic/claude-opus-5-5", "openai/gpt-5.5"],
    );
    assert.deepStrictEqual(connected.agentd, { ok: true, output: "set up" });
    assert.strictEqual(new TextDecoder().decode(secrets.get("libraos-gateway-key")), GOOD_KEY);
    assert.strictEqual(yield* fs.readFileString(keyFile), `${GOOD_KEY}\n`);
    assert.strictEqual((yield* fs.stat(keyFile)).mode & 0o777, 0o600);
    assert.deepStrictEqual(runs.at(-1)?.args, ["init", "--model-key", keyFile, "--no-services"]);
    const instances = (yield* settings.getSettings).providerInstances;
    for (const id of GATEWAY_INSTANCES) assert.property(instances, id);

    // Pi reaches the Gateway alone, from a directory of the server's; the key stays in the env.
    const piDir = path.join((yield* ServerConfig.ServerConfig).stateDir, "pi-gateway", "libraosPi");
    const pi = instances[GATEWAY_INSTANCE_IDS.pi];
    assert.strictEqual(pi?.driver, "pi");
    assert.strictEqual(pi?.displayName, "Pi · LibraOS");
    assert.deepStrictEqual(pi?.environment, [
      { name: "LIBRAOS_API_KEY", value: GOOD_KEY, sensitive: true },
      { name: "PI_CODING_AGENT_DIR", value: piDir, sensitive: false },
    ]);
    assert.deepStrictEqual(pi?.config, {
      customModels: [
        { slug: "libraos/anthropic/claude-opus-5-5" },
        { slug: "libraos/openai/gpt-5.5" },
      ],
    });
    const modelsJson = yield* fs.readFileString(path.join(piDir, "models.json"));
    assert.notInclude(modelsJson, GOOD_KEY);
    assert.deepStrictEqual(JSON.parse(modelsJson), {
      providers: {
        libraos: {
          baseUrl: "https://api.libraos.com/v1",
          api: "openai-completions",
          apiKey: "$LIBRAOS_API_KEY",
          models: [{ id: "anthropic/claude-opus-5-5" }, { id: "openai/gpt-5.5" }],
        },
      },
    });
    assert.deepStrictEqual(
      JSON.parse(yield* fs.readFileString(path.join(piDir, "settings.json"))),
      { defaultProvider: "libraos", defaultModel: "anthropic/claude-opus-5-5" },
    );
    // No other agent on this host: Pi is the first-run default.
    assert.deepStrictEqual((yield* settings.getSettings).defaultModelSelection, {
      instanceId: GATEWAY_INSTANCE_IDS.pi,
      model: "default",
    });

    // Antigravity reaches the Gateway's Gemini API with the key as a Gemini API key, beside the
    // person's own Antigravity, which keeps its Google sign-in.
    const antigravity = instances[GATEWAY_INSTANCE_IDS.antigravity];
    assert.strictEqual(antigravity?.driver, "antigravity");
    assert.strictEqual(antigravity?.displayName, "Antigravity · LibraOS");
    assert.deepStrictEqual(antigravity?.config, { authMethod: "gemini-api-key", apiKey: GOOD_KEY });
    assert.deepStrictEqual(antigravity?.environment, [
      { name: "GOOGLE_GEMINI_BASE_URL", value: "https://api.libraos.com", sensitive: false },
    ]);

    const disconnected = yield* gateway.disconnect;
    assert.notStrictEqual(yield* gateway.keyRevision, afterConnect);
    assert.deepStrictEqual(disconnected, {
      connected: false,
      models: [],
      agentd: null,
      refusal: null,
      account: null,
      signIn: null,
      notice: null,
    });
    assert.strictEqual(secrets.size, 0);
    assert.isFalse(yield* fs.exists(keyFile));
    const remaining = Object.keys((yield* settings.getSettings).providerInstances);
    for (const id of GATEWAY_INSTANCES) assert.notInclude(remaining, id);
    assert.isFalse(yield* fs.exists(piDir));
    assert.isNull((yield* settings.getSettings).defaultModelSelection);
  }).pipe(Effect.provide(layer));
});

it.effect("a new key with the same models restarts the Gateway Claude agent", () => {
  const { layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const changes = yield* gateway.subscribeKeyChanges;
    const rebuilt = yield* Queue.unbounded<ReadonlyArray<string>>();
    yield* Layer.build(
      GatewayKeyRestart.layer.pipe(
        Layer.provide(
          Layer.mock(ProviderInstanceRegistryMutator)({
            rebuild: (ids) => Queue.offer(rebuilt, ids).pipe(Effect.asVoid),
          }),
        ),
        Layer.provide(Layer.succeed(LibraosGateway.LibraosGateway, gateway)),
      ),
    );

    yield* gateway.connect(GOOD_KEY);
    const claude = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude];
    // The first key and the same key again replace nothing a running process holds.
    yield* gateway.connect(GOOD_KEY);
    assert.strictEqual(yield* PubSub.remaining(changes), 0);

    yield* gateway.connect(SIGNED_IN_KEY);
    // The agent stores no key, so its config alone would not make the registry rebuild it.
    assert.deepStrictEqual(
      (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude],
      claude,
    );
    assert.strictEqual(yield* PubSub.remaining(changes), 1);
    assert.deepStrictEqual(yield* Queue.take(rebuilt), [GATEWAY_INSTANCE_IDS.claude]);
  }).pipe(Effect.provide(layer));
});

it.effect("with Claude Code or Codex on the host, connecting leaves the default alone", () =>
  Effect.gen(function* () {
    for (const found of [["claude"], ["codex"]]) {
      const { layer } = setup({ found });
      yield* Effect.gen(function* () {
        yield* (yield* LibraosGateway.LibraosGateway).connect(GOOD_KEY);
        const settings = yield* (yield* ServerSettingsService).getSettings;
        assert.property(settings.providerInstances, GATEWAY_INSTANCE_IDS.pi);
        assert.isNull(settings.defaultModelSelection);
      }).pipe(Effect.provide(layer));
    }
    // A default the user chose stays, and disconnecting does not clear it.
    const chosen = { instanceId: GATEWAY_INSTANCE_IDS.codex, model: "gpt-5.5" };
    const { layer } = setup({ settings: { defaultModelSelection: chosen } });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      yield* gateway.connect(GOOD_KEY);
      assert.deepStrictEqual((yield* settings.getSettings).defaultModelSelection, chosen);
      yield* gateway.disconnect;
      assert.deepStrictEqual((yield* settings.getSettings).defaultModelSelection, chosen);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("a refresh gives the Gateway agents the key's models as they are now", () => {
  const { served, layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    yield* gateway.connect(GOOD_KEY);
    const claude = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude];
    assert.isDefined(claude);
    if (claude === undefined) return;
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: GATEWAY_INSTANCE_IDS.claude,
      instance: { ...claude, enabled: false },
    });
    // What the user set on the Codex agent: a launch option and a proxy.
    const codex = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.codex];
    const userLaunchArgs = `${codexGatewayLaunchArgs()} -c 'model_reasoning_summary="none"'`;
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: GATEWAY_INSTANCE_IDS.codex,
      instance: {
        ...codex!,
        environment: [
          ...(codex?.environment ?? []),
          { name: "HTTPS_PROXY", value: "http://proxy:3128", sensitive: false },
        ],
        config: { ...(codex?.config as object), launchArgs: userLaunchArgs },
      },
    });

    // On the opencode agent: its own key and an unrelated preference in its inline config.
    const opencode = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.opencode];
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: GATEWAY_INSTANCE_IDS.opencode,
      instance: {
        ...opencode!,
        environment: (opencode?.environment ?? []).map((variable) =>
          variable.name === "LIBRAOS_API_KEY"
            ? { ...variable, value: OWN_KEY }
            : variable.name === "OPENCODE_CONFIG_CONTENT"
              ? {
                  ...variable,
                  value: JSON.stringify({
                    ...JSON.parse(String(variable.value)),
                    autoupdate: false,
                  }),
                }
              : variable,
        ),
      },
    });

    // In Console the key loses its Claude model and gains a Codex one; both agents follow.
    served.splice(0, served.length, { id: "openai/gpt-5.5" }, { id: "openai/gpt-6-luna" });
    yield* gateway.refreshModels;

    const instances = (yield* settings.getSettings).providerInstances;
    assert.deepStrictEqual(instances[GATEWAY_INSTANCE_IDS.codex]?.config, {
      setupMode: "existing",
      launchArgs: userLaunchArgs,
      customModels: [
        { slug: "gpt-5.5" },
        { slug: "gpt-6-luna" },
        ownFullId("openai/gpt-5.5"),
        ownFullId("openai/gpt-6-luna"),
      ],
      onlyCustomModels: true,
    });
    assert.deepStrictEqual(instances[GATEWAY_INSTANCE_IDS.claude]?.config, {
      customModels: [otherFamily("openai/gpt-5.5"), otherFamily("openai/gpt-6-luna")],
      onlyCustomModels: true,
    });
    assert.strictEqual(instances[GATEWAY_INSTANCE_IDS.claude]?.enabled, false);
    assert.deepInclude(instances[GATEWAY_INSTANCE_IDS.codex]?.environment ?? [], {
      name: "HTTPS_PROXY",
      value: "http://proxy:3128",
      sensitive: false,
    });
    const opencodeConfig = JSON.parse(
      String(
        instances[GATEWAY_INSTANCE_IDS.opencode]?.environment?.find(
          (variable) => variable.name === "OPENCODE_CONFIG_CONTENT",
        )?.value,
      ),
    );
    assert.strictEqual(opencodeConfig.autoupdate, false);
    // The list of the key opencode sends, not the connected key's.
    assert.deepStrictEqual(Object.keys(opencodeConfig.provider.libraos.models), [
      "openai/gpt-6-sol",
    ]);
    assert.strictEqual(opencodeConfig.model, "libraos/openai/gpt-6-sol");

    // Pi gets the connected key's list, in its config and its models.json; Pi's own pick stays.
    assert.deepStrictEqual(
      (instances[GATEWAY_INSTANCE_IDS.pi]?.config as { customModels?: unknown } | undefined)
        ?.customModels,
      [{ slug: "libraos/openai/gpt-5.5" }, { slug: "libraos/openai/gpt-6-luna" }],
    );
    const piDir = String(
      instances[GATEWAY_INSTANCE_IDS.pi]?.environment?.find(
        (variable) => variable.name === "PI_CODING_AGENT_DIR",
      )?.value,
    );
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const modelsJson = JSON.parse(yield* fs.readFileString(path.join(piDir, "models.json")));
    assert.deepStrictEqual(modelsJson.providers.libraos.models, [
      { id: "openai/gpt-5.5" },
      { id: "openai/gpt-6-luna" },
    ]);
    assert.deepStrictEqual(
      JSON.parse(yield* fs.readFileString(path.join(piDir, "settings.json"))),
      { defaultProvider: "libraos", defaultModel: "openai/gpt-5.5" },
    );
  }).pipe(Effect.provide(layer));
});

it.effect(
  "an Enterprise account's agents each list their own family, as Console's plans say",
  () => {
    const team = { id: "team", name: "Team", price_usd: 99, interval: "month", state: "current" };
    const plans = {
      status: 200,
      body: { plans: [team], current: "team", enterprise: true } as object,
    };
    const { served, gatewayState, layer } = setup({ plans });
    served.push({ id: "Qwen/Qwen3.5-Plus" });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Claude Code's and Codex's probes list what the Gateway serves the key now in place of the
      // saved lists, and opencode's narrows its own by it: the split holds there too.
      const claudeKeyModels = yield* makeGatewayKeyModels("anthropic");
      const codexKeyModels = yield* makeGatewayKeyModels("openai");
      const opencodeKeyModels = yield* makeGatewayKeyModels();
      const servedNow = (keyModels: typeof claudeKeyModels, key = GOOD_KEY) =>
        keyModels({ endpoint: "https://api.libraos.com", key }).pipe(
          Effect.map((models) =>
            (models ?? []).map((model) => (typeof model === "string" ? model : model.slug)),
          ),
        );
      const listed = Effect.gen(function* () {
        const instances = (yield* settings.getSettings).providerInstances;
        const slugs = (agent: keyof typeof GATEWAY_INSTANCE_IDS) =>
          readCustomModelEntries(
            (
              instances[GATEWAY_INSTANCE_IDS[agent]]?.config as
                | { customModels?: unknown }
                | undefined
            )?.customModels,
          ).map(({ slug }) => slug);
        const piDir = path.join(
          (yield* ServerConfig.ServerConfig).stateDir,
          "pi-gateway",
          "libraosPi",
        );
        const piFile = JSON.parse(yield* fs.readFileString(path.join(piDir, "models.json")));
        return {
          claude: slugs("claude"),
          codex: slugs("codex"),
          pi: slugs("pi"),
          piFile: piFile.providers.libraos.models.map((model: { id: string }) => model.id),
        };
      });

      const connected = yield* gateway.connect(GOOD_KEY);
      assert.isTrue(connected.enterprise);
      assert.deepStrictEqual(
        (yield* gateway.plans)?.plans.map((plan) => plan.name),
        ["Enterprise"],
      );
      assert.deepStrictEqual(yield* listed, {
        claude: ["claude-opus-5-5", "anthropic/claude-opus-5-5", "Qwen/Qwen3.5-Plus"],
        codex: ["gpt-5.5", "openai/gpt-5.5", "Qwen/Qwen3.5-Plus"],
        pi: ["libraos/Qwen/Qwen3.5-Plus"],
        piFile: ["Qwen/Qwen3.5-Plus"],
      });
      const split = yield* listed;
      assert.deepStrictEqual(yield* servedNow(claudeKeyModels), split.claude);
      assert.deepStrictEqual(yield* servedNow(codexKeyModels), split.codex);
      assert.deepStrictEqual(yield* servedNow(opencodeKeyModels), ["Qwen/Qwen3.5-Plus"]);
      // Console's plans were read for the connected key's account, not for another key's.
      assert.deepStrictEqual(yield* servedNow(claudeKeyModels, OWN_KEY), ["openai/gpt-6-sol"]);

      // Console drops the plan: reading the plans gives every agent every model again.
      plans.body = { plans: [], current: "team" };
      yield* gateway.plans;
      assert.isFalse((yield* gateway.status).enterprise);
      const all = ["anthropic/claude-opus-5-5", "openai/gpt-5.5", "Qwen/Qwen3.5-Plus"];
      assert.deepStrictEqual(yield* listed, {
        claude: ["claude-opus-5-5", ...all],
        codex: ["gpt-5.5", "openai/gpt-5.5", "anthropic/claude-opus-5-5", "Qwen/Qwen3.5-Plus"],
        pi: all.map((id) => `libraos/${id}`),
        piFile: all,
      });
      assert.deepStrictEqual(yield* servedNow(claudeKeyModels), (yield* listed).claude);
      assert.deepStrictEqual(yield* servedNow(codexKeyModels), (yield* listed).codex);

      // And back, by a refresh too; a Console that does not answer leaves the split as it is.
      plans.body = { plans: [], current: "team", enterprise: true };
      yield* gateway.refreshModels;
      assert.deepStrictEqual((yield* listed).codex, [
        "gpt-5.5",
        "openai/gpt-5.5",
        "Qwen/Qwen3.5-Plus",
      ]);
      // The answer kept for an outage was the unsplit one: it follows the plan as it is now.
      gatewayState.now = "down";
      assert.deepStrictEqual(yield* servedNow(claudeKeyModels), split.claude);
      assert.deepStrictEqual(yield* servedNow(codexKeyModels), split.codex);
      gatewayState.now = "served";
      plans.status = 500;
      yield* gateway.refreshModels;
      assert.isTrue((yield* gateway.status).enterprise);
      assert.deepStrictEqual((yield* listed).pi, ["libraos/Qwen/Qwen3.5-Plus"]);

      yield* gateway.disconnect;
      plans.status = 200;
      plans.body = { plans: [], current: null };
      assert.isFalse((yield* gateway.connect(GOOD_KEY)).enterprise);
    }).pipe(Effect.provide(layer));
  },
);

const enterpriseTeam = {
  id: "team",
  name: "Team",
  price_usd: 99,
  interval: "month",
  state: "current",
};
const onTeam = { plans: [enterpriseTeam], current: "team" };
const onEnterprise = { ...onTeam, enterprise: true };
const slugsOf = (models: unknown) => readCustomModelEntries(models).map(({ slug }) => slug);
const savedSlugs = (instance: { readonly config?: unknown } | undefined) =>
  slugsOf((instance?.config as { customModels?: unknown } | undefined)?.customModels);
const inlineModelsOf = (environment: ReadonlyArray<{ name: string; value: unknown }> = []) =>
  Object.keys(
    JSON.parse(String(environment.find((v) => v.name === "OPENCODE_CONFIG_CONTENT")?.value))
      .provider.libraos.models,
  );

it.effect("a plan change Console said once holds when its second answer fails", () => {
  const script: ConsoleScript = [
    { status: 200, body: onTeam },
    { status: 200, body: onEnterprise },
    { status: 503, body: {} },
  ];
  const { cloud, layer } = setup({
    holdStartup: true,
    credits: { status: 200, body: { available_usd: 12, plan: { name: "Team" } } },
    teams: (path) => (path === "/v1/plans" ? nextResponse(script) : undefined),
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    yield* gateway.connect(GOOD_KEY);
    assert.equal((yield* gateway.plans)?.plans[0]?.name, "Enterprise");
    assert.equal(cloud.filter((request) => request.url === "/v1/plans").length, 2);
    assert.isTrue((yield* gateway.status).enterprise);
    assert.equal((yield* gateway.credits)?.plan?.name, "Enterprise");
    const pi = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.pi];
    assert.deepStrictEqual(savedSlugs(pi), []);
  }).pipe(Effect.provide(layer));
});

it.effect("the owner's switch follows each read of the plan, both ways (cloud#1043)", () => {
  const off = { localModels: false };
  const plans = { status: 200, body: { member: true, enterprise: true } as object };
  const credits = { status: 200, body: { member: true, plan: { name: "Team" } } as object };
  const { layer } = setup({ plans, credits, holdStartup: true });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const here = yield* LibraosModelsHere;
    yield* gateway.connect(GOOD_KEY);
    assert.isTrue(yield* Ref.get(here));
    credits.body = { ...credits.body, gateway: off };
    assert.equal((yield* gateway.credits)?.localModels, false);
    assert.isFalse(yield* Ref.get(here));
    // A read that fails says nothing.
    credits.status = 503;
    yield* gateway.credits.pipe(Effect.ignore);
    assert.isFalse(yield* Ref.get(here));
    yield* gateway.plans;
    assert.isTrue(yield* Ref.get(here));
    plans.body = { ...plans.body, gateway: off };
    yield* gateway.refreshModels;
    assert.isFalse(yield* Ref.get(here));
    // The next account's own answer counts, and until then nothing is off.
    yield* gateway.disconnect;
    assert.isTrue(yield* Ref.get(here));
  }).pipe(Effect.provide(layer), Effect.provideService(LibraosModelsHere, Ref.makeUnsafe(true)));
});

it.effect("a balance read while a plan change applies names the new plan", () => {
  const plans = { status: 200, body: { member: true } as object };
  const waiting = Deferred.makeUnsafe<void>();
  const resume = Deferred.makeUnsafe<void>();
  let hold = false;
  const { layer } = setup({
    plans,
    holdStartup: true,
    credits: { status: 200, body: { member: true, plan: { name: "Team" } } },
    beforeModels: () =>
      hold
        ? Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Deferred.await(resume)))
        : Effect.void,
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.connect(GOOD_KEY);
    hold = true;
    plans.body = { member: true, enterprise: true };
    const read = yield* gateway.plans.pipe(Effect.forkChild);
    // The Gateway's models are still being asked for the new lists.
    yield* Deferred.await(waiting);
    assert.equal((yield* gateway.credits)?.plan?.name, "Enterprise");
    yield* Deferred.succeed(resume, undefined);
    assert.isNull(yield* Fiber.join(read));
  }).pipe(Effect.provide(layer));
});

it.effect("an upgrade seen at a start the Gateway does not answer splits the saved lists", () => {
  const plans = { status: 200, body: onTeam as object };
  const { gatewayState, served, layer } = setup({ holdStartup: true, plans });
  served.push({ id: "Qwen/Qwen3.5-Plus" });
  return Effect.gen(function* () {
    const settings = yield* ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const piDir = path.join((yield* ServerConfig.ServerConfig).stateDir, "pi-gateway", "libraosPi");
    yield* (yield* LibraosGateway.LibraosGateway).connect(GOOD_KEY);
    plans.body = onEnterprise;
    gatewayState.now = "down";
    const restarted = yield* LibraosGateway.make();
    yield* restarted.refreshModels;
    assert.isTrue((yield* restarted.status).enterprise);
    const instances = (yield* settings.getSettings).providerInstances;
    const piFile = JSON.parse(yield* fs.readFileString(path.join(piDir, "models.json")));
    assert.deepStrictEqual(
      {
        claude: savedSlugs(instances[GATEWAY_INSTANCE_IDS.claude]),
        codex: savedSlugs(instances[GATEWAY_INSTANCE_IDS.codex]),
        opencode: inlineModelsOf(instances[GATEWAY_INSTANCE_IDS.opencode]?.environment),
        pi: savedSlugs(instances[GATEWAY_INSTANCE_IDS.pi]),
        piFile: piFile.providers.libraos.models.map((model: { id: string }) => model.id),
      },
      {
        claude: ["claude-opus-5-5", "anthropic/claude-opus-5-5", "Qwen/Qwen3.5-Plus"],
        codex: ["gpt-5.5", "openai/gpt-5.5", "Qwen/Qwen3.5-Plus"],
        opencode: ["Qwen/Qwen3.5-Plus"],
        pi: ["libraos/Qwen/Qwen3.5-Plus"],
        piFile: ["Qwen/Qwen3.5-Plus"],
      },
    );
  }).pipe(Effect.provide(layer));
});

it.effect("opencode's own key keeps its models when the connected account is on Enterprise", () => {
  const { layer } = setup({ holdStartup: true, plans: { status: 200, body: onEnterprise } });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    yield* gateway.connect(GOOD_KEY);
    const opencode = (yield* settings.getSettings).providerInstances[
      GATEWAY_INSTANCE_IDS.opencode
    ]!;
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: GATEWAY_INSTANCE_IDS.opencode,
      instance: {
        ...opencode,
        environment: (opencode.environment ?? []).map((variable) =>
          variable.name === "LIBRAOS_API_KEY" ? { ...variable, value: OWN_KEY } : variable,
        ),
      },
    });
    yield* gateway.refreshModels;
    const after = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.opencode];
    assert.deepStrictEqual(inlineModelsOf(after?.environment), ["openai/gpt-6-sol"]);
  }).pipe(Effect.provide(layer));
});

it.effect("a workspace handed another key forgets the last key's plan", () => {
  const plans = { status: 200, body: onEnterprise as object };
  const { layer } = setup({ holdStartup: true, plans });
  return Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const hand = (key: string) => keepHandedGatewayKey({ stateDir, raw: JSON.stringify({ key }) });
    const settings = yield* ServerSettingsService;
    assert.equal(yield* hand(GOOD_KEY), "stored");
    const first = yield* LibraosGateway.make();
    yield* first.refreshModels;
    assert.isTrue((yield* first.status).enterprise);
    // The same key handed again, as at each connection, keeps the plan through an outage.
    plans.status = 503;
    assert.equal(yield* hand(GOOD_KEY), "stored");
    assert.isTrue((yield* (yield* LibraosGateway.make()).status).enterprise);
    assert.equal(yield* hand(SIGNED_IN_KEY), "stored");
    const second = yield* LibraosGateway.make();
    yield* second.refreshModels;
    assert.isFalse((yield* second.status).enterprise);
    const pi = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.pi];
    assert.deepStrictEqual(savedSlugs(pi), [
      "libraos/anthropic/claude-opus-5-5",
      "libraos/openai/gpt-5.5",
    ]);
  }).pipe(Effect.provide(layer));
});

it.effect("a plan marker that could not be written is written at the next answer", () => {
  const plans = { status: 200, body: onTeam as object };
  const { layer } = setup({ holdStartup: true, plans });
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const marker = enterpriseMarkerFile(
      yield* Path.Path,
      (yield* ServerConfig.ServerConfig).stateDir,
    );
    let failures = 0;
    const failsOnce = FileSystem.FileSystem.of({
      ...fs,
      writeFileString: (file, content, options) => {
        if (file !== marker || failures > 0) return fs.writeFileString(file, content, options);
        failures++;
        return Effect.fail(
          PlatformError.systemError({
            _tag: "Busy",
            module: "FileSystem",
            method: "writeFileString",
            pathOrDescriptor: file,
          }),
        );
      },
    });
    const gateway = yield* LibraosGateway.make().pipe(
      Effect.provideService(FileSystem.FileSystem, failsOnce),
    );
    yield* gateway.connect(GOOD_KEY);
    plans.body = onEnterprise;
    yield* gateway.refreshModels;
    assert.equal(failures, 1);
    assert.isFalse(yield* fs.exists(marker));
    yield* gateway.refreshModels;
    assert.isTrue(yield* fs.exists(marker));
    // Claude Code's probe lists the key's models by the marker, as its saved list is split.
    const claudeKeyModels = yield* makeGatewayKeyModels("anthropic");
    const live = yield* claudeKeyModels({ endpoint: "https://api.libraos.com", key: GOOD_KEY });
    assert.notInclude(slugsOf(live), "openai/gpt-5.5");
  }).pipe(Effect.provide(layer));
});

it.effect("a refresh after the key is revoked leaves the agents no models and says why", () => {
  const { gatewayState, layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    yield* gateway.connect(GOOD_KEY);

    // Down is not refused: the last list stays.
    gatewayState.now = "down";
    yield* gateway.refreshModels;
    let instances = (yield* settings.getSettings).providerInstances;
    assert.deepStrictEqual(
      (instances[GATEWAY_INSTANCE_IDS.codex]?.config as { customModels?: unknown } | undefined)
        ?.customModels,
      [{ slug: "gpt-5.5" }, ownFullId("openai/gpt-5.5"), otherFamily("anthropic/claude-opus-5-5")],
    );
    assert.isNull((yield* gateway.status).refusal);

    gatewayState.now = "revoked";
    yield* gateway.refreshModels;
    instances = (yield* settings.getSettings).providerInstances;
    for (const id of [GATEWAY_INSTANCE_IDS.claude, GATEWAY_INSTANCE_IDS.codex]) {
      assert.deepStrictEqual(
        (instances[id]?.config as { customModels?: unknown } | undefined)?.customModels,
        [],
      );
    }
    const status = yield* gateway.status;
    assert.deepStrictEqual(status.models, []);
    assert.strictEqual(status.refusal, "This API key is not valid.");
  }).pipe(Effect.provide(layer));
});

it.effect(
  "agents connected before #117 are limited to the key's models without the Gateway",
  () => {
    const existing = gatewayProviderInstances(GOOD_KEY, [{ id: "openai/gpt-5.5" }], "/pi").map(
      ({ instanceId, instance }) => {
        const { onlyCustomModels: _flag, ...config } = instance.config as Record<string, unknown>;
        return [instanceId, { ...instance, config }] as const;
      },
    );
    const { gatewayState, secrets, layer } = setup({
      settings: { providerInstances: Object.fromEntries(existing) },
    });
    secrets.set("libraos-gateway-key", new TextEncoder().encode(GOOD_KEY));
    gatewayState.now = "down";
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      yield* gateway.refreshModels;
      const instances = (yield* settings.getSettings).providerInstances;
      assert.deepStrictEqual(instances[GATEWAY_INSTANCE_IDS.codex]?.config, {
        setupMode: "existing",
        launchArgs: codexGatewayLaunchArgs(),
        customModels: [{ slug: "gpt-5.5" }, ownFullId("openai/gpt-5.5")],
        onlyCustomModels: true,
      });
      assert.deepStrictEqual(instances[GATEWAY_INSTANCE_IDS.claude]?.config, {
        customModels: [otherFamily("openai/gpt-5.5")],
        onlyCustomModels: true,
      });
    }).pipe(Effect.provide(layer));
  },
);

// A key connected before Pi shipped has Claude Code, Codex and opencode agents but no Pi.
const beforePi = (pi?: { readonly enabled: boolean }) =>
  Object.fromEntries(
    gatewayProviderInstances(GOOD_KEY, [{ id: "openai/gpt-5.5" }], "/pi").flatMap(
      ({ instanceId, instance }) =>
        instanceId !== GATEWAY_INSTANCE_IDS.pi
          ? [[instanceId, instance]]
          : pi === undefined
            ? []
            : [[instanceId, { ...instance, enabled: pi.enabled }]],
    ),
  );

it.effect("a key connected before the Gateway had Pi gets the Pi agent at start, once", () => {
  const { secrets, layer } = setup({
    settings: { providerInstances: beforePi() },
    holdStartup: true,
  });
  secrets.set("libraos-gateway-key", new TextEncoder().encode(GOOD_KEY));
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const piDir = path.join((yield* ServerConfig.ServerConfig).stateDir, "pi-gateway", "libraosPi");
    yield* gateway.refreshModels;
    yield* gateway.backfillPi;
    const instances = (yield* settings.getSettings).providerInstances;
    assert.deepStrictEqual(instances[GATEWAY_INSTANCE_IDS.pi]?.environment, [
      { name: "LIBRAOS_API_KEY", value: GOOD_KEY, sensitive: true },
      { name: "PI_CODING_AGENT_DIR", value: piDir, sensitive: false },
    ]);
    const modelsJson = yield* fs.readFileString(path.join(piDir, "models.json"));
    assert.notInclude(modelsJson, GOOD_KEY);
    assert.deepStrictEqual(
      JSON.parse(modelsJson).providers.libraos.models.map((model: { id: string }) => model.id),
      ["anthropic/claude-opus-5-5", "openai/gpt-5.5"],
    );

    // Removed afterwards, it stays removed through later starts.
    yield* settings.updateProviderInstance({
      operation: "remove",
      instanceId: GATEWAY_INSTANCE_IDS.pi,
    });
    yield* gateway.backfillPi;
    assert.notProperty((yield* settings.getSettings).providerInstances, GATEWAY_INSTANCE_IDS.pi);
  }).pipe(Effect.provide(layer));
});

it.effect("a key connected before Antigravity · LibraOS gets it at start, once", () => {
  const ownId = ProviderInstanceId.make("antigravity");
  const ownAntigravity = {
    driver: "antigravity" as never,
    displayName: "Antigravity",
    enabled: true,
    config: { authMethod: "oauth-personal" },
  };
  const { secrets, layer, logs } = setup({
    settings: {
      providerInstances: {
        ...Object.fromEntries(
          gatewayProviderInstances(GOOD_KEY, [{ id: "openai/gpt-5.5" }], "/pi")
            .filter(({ instanceId }) => instanceId !== GATEWAY_INSTANCE_IDS.antigravity)
            .map(({ instanceId, instance }) => [instanceId, instance]),
        ),
        [ownId]: ownAntigravity,
      },
    },
    holdStartup: true,
  });
  secrets.set("libraos-gateway-key", new TextEncoder().encode(GOOD_KEY));
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    yield* gateway.backfillAntigravity;
    const instances = (yield* settings.getSettings).providerInstances;
    assert.deepStrictEqual(instances[GATEWAY_INSTANCE_IDS.antigravity]?.config, {
      authMethod: "gemini-api-key",
      apiKey: GOOD_KEY,
    });
    // The person's own Antigravity keeps its Google sign-in.
    assert.deepStrictEqual(instances[ownId]?.config, ownAntigravity.config);
    assert.notInclude(logs.join("\n"), GOOD_KEY);

    // Removed afterwards, it stays removed through later starts.
    yield* settings.updateProviderInstance({
      operation: "remove",
      instanceId: GATEWAY_INSTANCE_IDS.antigravity,
    });
    yield* gateway.backfillAntigravity;
    assert.notProperty(
      (yield* settings.getSettings).providerInstances,
      GATEWAY_INSTANCE_IDS.antigravity,
    );
  }).pipe(Effect.provide(layer));
});

it.effect("with no key connected, the Antigravity backfill adds nothing", () => {
  const { layer } = setup({ holdStartup: true });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    yield* gateway.backfillAntigravity;
    assert.notProperty(
      (yield* settings.getSettings).providerInstances,
      GATEWAY_INSTANCE_IDS.antigravity,
    );
  }).pipe(Effect.provide(layer));
});

it.effect("agents named as before 0.5.1 get the shorter name at start, once", () => {
  const named = (names: Record<string, string>) =>
    Object.fromEntries(
      gatewayProviderInstances(GOOD_KEY, [{ id: "openai/gpt-5.5" }], "/pi").map(
        ({ instanceId, instance }) => [
          instanceId,
          { ...instance, displayName: names[instanceId] ?? instance.displayName },
        ],
      ),
    );
  const { layer } = setup({
    settings: {
      providerInstances: named({
        [GATEWAY_INSTANCE_IDS.claude]: "Claude Code · LibraOS Gateway",
        [GATEWAY_INSTANCE_IDS.codex]: "Work Codex",
        [GATEWAY_INSTANCE_IDS.opencode]: "opencode · LibraOS Gateway",
        [GATEWAY_INSTANCE_IDS.pi]: "Pi · LibraOS Gateway",
      }),
    },
    holdStartup: true,
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const names = Effect.map(settings.getSettings, (current) =>
      Object.values(GATEWAY_INSTANCE_IDS).map((id) => current.providerInstances[id]?.displayName),
    );
    yield* gateway.shortenNames;
    assert.deepStrictEqual(yield* names, [
      "Claude Code · LibraOS",
      "Work Codex",
      "opencode · LibraOS",
      "Pi · LibraOS",
      "Antigravity · LibraOS",
    ]);

    // A person who types the old name back afterwards keeps it through later starts.
    const pi = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.pi]!;
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: GATEWAY_INSTANCE_IDS.pi,
      instance: { ...pi, displayName: "Pi · LibraOS Gateway" },
    });
    yield* gateway.shortenNames;
    assert.strictEqual((yield* names)[3], "Pi · LibraOS Gateway");
  }).pipe(Effect.provide(layer));
});

it.effect("a Pi agent the user removed or turned off is not given back at start", () =>
  Effect.gen(function* () {
    // Turned off: the instance stays as it is.
    {
      const { secrets, layer } = setup({
        settings: { providerInstances: beforePi({ enabled: false }) },
        holdStartup: true,
      });
      secrets.set("libraos-gateway-key", new TextEncoder().encode(GOOD_KEY));
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        const settings = yield* ServerSettingsService;
        yield* gateway.refreshModels;
        yield* gateway.backfillPi;
        const pi = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.pi];
        assert.isFalse(pi?.enabled);
      }).pipe(Effect.provide(layer));
    }
    // Removed under a build that had Pi: its directory is left, and no agent comes back.
    {
      const { secrets, layer } = setup({
        settings: { providerInstances: beforePi() },
        holdStartup: true,
      });
      secrets.set("libraos-gateway-key", new TextEncoder().encode(GOOD_KEY));
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        const settings = yield* ServerSettingsService;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const stateDir = (yield* ServerConfig.ServerConfig).stateDir;
        yield* fs.makeDirectory(path.join(stateDir, "pi-gateway", "libraosPi"), {
          recursive: true,
        });
        yield* gateway.refreshModels;
        yield* gateway.backfillPi;
        assert.notProperty(
          (yield* settings.getSettings).providerInstances,
          GATEWAY_INSTANCE_IDS.pi,
        );
      }).pipe(Effect.provide(layer));
    }
  }),
);

const failureText = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? String(exit.cause) : "succeeded";

it.effect(
  "sign-in makes a key, connects it, keeps its sign-in apart; disconnect revokes it",
  () => {
    const slowDown = { status: 400, body: { error: "slow_down" } };
    const { secrets, cloud, layer } = setup({ tokenScript: [pending, slowDown, granted] });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const signIn = yield* gateway.signInStart("connect");
      assert.strictEqual(signIn.userCode, "ABCD-EFGH");
      assert.strictEqual((yield* gateway.status).signIn?.userCode, "ABCD-EFGH");
      // A second Connect keeps the waiting code, so the page already open in the browser still works.
      assert.strictEqual((yield* gateway.signInStart("connect")).userCode, "ABCD-EFGH");
      assert.strictEqual(cloud.filter((r) => r.url === "/v1/device/code").length, 1);
      const wait = yield* Effect.forkChild(gateway.signInWait);
      // 5 s: pending; 10 s: slow_down; then the interval is 10 s, so nothing at 15 s.
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.adjust("5 seconds");
      assert.strictEqual(cloud.filter((r) => r.url === "/v1/device/token").length, 2);
      yield* TestClock.adjust("5 seconds");
      const connected = yield* Fiber.join(wait);

      assert.isTrue(connected.connected);
      assert.deepStrictEqual(connected.account, {
        email: "jo@example.com",
        workspace: "Acme",
        accountId: "tenant-acme",
      });
      assert.isNull(connected.signIn);
      const create = cloud.find((r) => r.url === "/v1/gateway-keys");
      assert.strictEqual(create?.authorization, `Bearer ${SESSION_TOKEN}`);
      assert.include(create?.body ?? "", "LibraOS Next on testhost");
      assert.strictEqual(
        new TextDecoder().decode(secrets.get("libraos-gateway-key")),
        SIGNED_IN_KEY,
      );
      assert.deepStrictEqual(
        JSON.parse(new TextDecoder().decode(secrets.get("libraos-gateway-account"))),
        { keyId: "key_1", email: "jo@example.com", workspace: "Acme", tenantId: "tenant-acme" },
      );
      // This computer's sign-in, kept apart for minting Cloud workspaces' sign-ins (cloud#896).
      assert.deepStrictEqual(
        JSON.parse(new TextDecoder().decode(secrets.get("libraos-device-session"))),
        {
          consoleUrl: "https://console.libraos.com",
          email: "jo@example.com",
          tenantId: "tenant-acme",
          accessToken: SESSION_TOKEN,
          refreshToken: SESSION_REFRESH_TOKEN,
          accessExpiresAt: 20_000 + 86_400_000,
        },
      );
      for (const [name, value] of secrets) {
        if (name === "libraos-device-session") continue;
        assert.notInclude(new TextDecoder().decode(value), SESSION_TOKEN);
      }
      // The same agents a pasted key adds, Pi included.
      const settings = yield* ServerSettingsService;
      const instances = (yield* settings.getSettings).providerInstances;
      for (const id of GATEWAY_INSTANCES) assert.property(instances, id);

      yield* gateway.signInStart("revoke");
      const revoking = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("5 seconds");
      const disconnected = yield* Fiber.join(revoking);
      const revoke = cloud.find((r) => r.method === "DELETE");
      assert.strictEqual(revoke?.url, "/v1/gateway-keys/key_1");
      assert.strictEqual(revoke?.authorization, `Bearer ${SESSION_TOKEN}`);
      assert.isFalse(disconnected.connected);
      assert.strictEqual(disconnected.notice, "The key was revoked in LibraOS.");
      // Only this server's own environment key stays: it is not the account's.
      assert.deepStrictEqual([...secrets.keys()], ["cloud-link-ed25519-key-pair"]);
      const remaining = Object.keys((yield* settings.getSettings).providerInstances);
      for (const id of GATEWAY_INSTANCES) assert.notInclude(remaining, id);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("denial, expiry and Cancel each end the wait and connect nothing", () =>
  Effect.gen(function* () {
    const cases = [
      {
        script: [pending, { status: 400, body: { error: "access_denied" } }],
        end: (_: LibraosGateway.LibraosGateway["Service"]) => TestClock.adjust("10 seconds"),
        says: "denied",
      },
      {
        script: [pending],
        end: (_: LibraosGateway.LibraosGateway["Service"]) => TestClock.adjust("65 seconds"),
        says: "expired",
      },
      {
        script: [pending],
        end: (gateway: LibraosGateway.LibraosGateway["Service"]) => gateway.signInCancel,
        says: "cancelled",
      },
    ];
    for (const { script, end, says } of cases) {
      const { secrets, cloud, layer } = setup({ tokenScript: script });
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* gateway.signInStart("connect");
        const wait = yield* Effect.forkChild(gateway.signInWait);
        yield* TestClock.adjust("5 seconds");
        yield* end(gateway);
        const exit = yield* Effect.exit(Fiber.join(wait));
        assert.include(failureText(exit), says);
        const status = yield* gateway.status;
        assert.isFalse(status.connected);
        assert.isNull(status.signIn);
        assert.strictEqual(secrets.size, 0);
        assert.isUndefined(cloud.find((r) => r.url.startsWith("/v1/gateway-keys")));
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("a key the Gateway refuses after sign-in is revoked again in LibraOS", () => {
  const { secrets, cloud, layer } = setup({ createdKey: "lk_refused_key_0123456789" });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.signInStart("connect");
    const wait = yield* Effect.forkChild(gateway.signInWait);
    yield* TestClock.adjust("5 seconds");
    const exit = yield* Effect.exit(Fiber.join(wait));
    assert.include(failureText(exit), "This API key is not valid.");
    assert.strictEqual(cloud.find((r) => r.method === "DELETE")?.url, "/v1/gateway-keys/key_1");
    assert.strictEqual(secrets.size, 0);
  }).pipe(Effect.provide(layer));
});

const signIn = (purpose: "connect" | "cloud" | "relay" = "connect") =>
  Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.signInStart(purpose);
    const wait = yield* Effect.forkChild(gateway.signInWait);
    yield* TestClock.adjust("5 seconds");
    return yield* Effect.exit(Fiber.join(wait));
  });

it.effect("a sign-in the Gateway does not answer stands, and its agents come when it answers", () =>
  Effect.gen(function* () {
    for (const outage of ["down", "hang"] as const) {
      const piAdded = Deferred.makeUnsafe<void>();
      const requests = yield* Queue.unbounded<void>();
      const { gatewayState, secrets, cloud, layer } = setup({
        holdStartup: true,
        beforeModels: () => Queue.offer(requests, undefined),
        // The last agent the Gateway adds.
        onUpsert: (instanceId) =>
          instanceId === GATEWAY_INSTANCE_IDS.antigravity
            ? Deferred.succeed(piAdded, undefined)
            : Effect.void,
      });
      gatewayState.now = outage;
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        const settings = yield* ServerSettingsService;
        yield* gateway.signInStart("connect");
        const wait = yield* Effect.forkChild(gateway.signInWait);
        yield* TestClock.adjust("5 seconds");
        yield* Queue.take(requests);
        // A Gateway that never answers is given up on at the check's own deadline.
        if (outage === "hang") yield* TestClock.adjust("15 seconds");
        const signedIn = yield* Fiber.join(wait);

        assert.isTrue(signedIn.connected, outage);
        assert.deepStrictEqual(signedIn.account, {
          email: "jo@example.com",
          workspace: "Acme",
          accountId: "tenant-acme",
        });
        assert.deepStrictEqual(signedIn.models, []);
        assert.isString(signedIn.modelsUnavailable);
        assert.isNull(signedIn.refusal ?? null);
        assert.isUndefined(cloud.find((r) => r.method === "DELETE"));
        assert.strictEqual(
          new TextDecoder().decode(secrets.get("libraos-gateway-key")),
          SIGNED_IN_KEY,
        );
        // Unknown is not empty: no agent with no models, and no default chosen from nothing.
        const before = yield* settings.getSettings;
        for (const id of GATEWAY_INSTANCES) assert.notProperty(before.providerInstances, id);
        assert.isNull(before.defaultModelSelection);

        // Still down at the next try: still signed in, still waiting.
        gatewayState.now = "down";
        yield* TestClock.adjust("30 seconds");
        yield* Queue.take(requests);
        assert.isString((yield* gateway.status).modelsUnavailable);

        gatewayState.now = "served";
        yield* TestClock.adjust("30 seconds");
        // The retry adds the agents in the background; its last settings write is the milestone.
        yield* Deferred.await(piAdded);
        const after = yield* gateway.status;
        assert.isTrue(after.connected);
        assert.isNull(after.modelsUnavailable);
        assert.deepStrictEqual(
          after.models.map((model) => model.id),
          ["anthropic/claude-opus-5-5", "openai/gpt-5.5"],
        );
        const instances = (yield* settings.getSettings).providerInstances;
        for (const id of GATEWAY_INSTANCES) assert.property(instances, id);
        assert.deepStrictEqual(
          (instances[GATEWAY_INSTANCE_IDS.claude]?.config as { customModels?: unknown } | undefined)
            ?.customModels,
          [
            { slug: "claude-opus-5-5" },
            ownFullId("anthropic/claude-opus-5-5"),
            otherFamily("openai/gpt-5.5"),
          ],
        );
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("a policy that leaves out Antigravity keeps the sign-in and the other agents", () => {
  const { secrets, layer } = setup({
    holdStartup: true,
    policy: {
      schemaVersion: 1,
      organization: "Example Corp",
      limits: {
        providers: {
          allowedDrivers: [
            ProviderDriverKind.make("claudeAgent"),
            ProviderDriverKind.make("codex"),
            ProviderDriverKind.make("opencode"),
            ProviderDriverKind.make("pi"),
          ],
        },
      },
    },
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const connected = yield* gateway.connect(GOOD_KEY);
    assert.isTrue(connected.connected);
    const instances = (yield* settings.getSettings).providerInstances;
    for (const id of GATEWAY_INSTANCES.filter((id) => id !== GATEWAY_INSTANCE_IDS.antigravity)) {
      assert.property(instances, id);
    }
    assert.notProperty(instances, GATEWAY_INSTANCE_IDS.antigravity);

    // Nor does a later start add it.
    yield* gateway.backfillAntigravity;
    assert.notProperty(
      (yield* settings.getSettings).providerInstances,
      GATEWAY_INSTANCE_IDS.antigravity,
    );
    assert.strictEqual(new TextDecoder().decode(secrets.get("libraos-gateway-key")), GOOD_KEY);
  }).pipe(Effect.provide(layer));
});

it.effect.each([
  { allowed: ["antigravity"], piDefault: false },
  { allowed: ["codex"], piDefault: false },
  { allowed: ["pi"], piDefault: true },
  { allowed: ["claudeAgent", "codex", "opencode", "pi", "antigravity"], piDefault: true },
  { allowed: ["kiro"], piDefault: false },
])(
  "a first sign-in under a policy allowing $allowed adds only those agents",
  ({ allowed, piDefault }) => {
    const { secrets, cloud, layer } = setup({
      realSettings: true,
      policy: {
        schemaVersion: 1,
        organization: "Example Corp",
        limits: {
          providers: {
            allowedDrivers: [
              ProviderDriverKind.make(allowed[0]!),
              ...allowed.slice(1).map((driver) => ProviderDriverKind.make(driver)),
            ],
          },
        },
      },
    });
    return Effect.gen(function* () {
      const exit = yield* signIn();
      const settings = yield* (yield* ServerSettingsService).getSettings;
      const added = Object.entries(settings.providerInstances)
        .filter(([id]) => GATEWAY_INSTANCES.includes(id))
        .map(([, instance]) => instance.driver);
      const status = yield* (yield* LibraosGateway.LibraosGateway).status;
      if (allowed.includes("kiro")) {
        // None of its agents allowed: the sign-in fails saying so, its key revoked and none kept.
        assert.include(
          failureText(exit),
          "Example Corp's policy allows none of the LibraOS Gateway",
        );
        assert.isFalse(status.connected);
        assert.deepStrictEqual(added, []);
        assert.isFalse(secrets.has("libraos-gateway-key"));
        assert.isDefined(
          cloud.find((r) => r.method === "DELETE" && r.url === "/v1/gateway-keys/key_1"),
        );
        return;
      }
      assert.isTrue(Exit.isSuccess(exit), failureText(exit));
      assert.isTrue(status.connected);
      assert.deepStrictEqual(added.toSorted(), allowed.toSorted());
      assert.deepStrictEqual(
        settings.defaultModelSelection,
        piDefault ? { instanceId: GATEWAY_INSTANCE_IDS.pi, model: "default" } : null,
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a refresh adds the agents of a sign-in the Gateway did not answer", () => {
  const { gatewayState, layer } = setup();
  gatewayState.now = "down";
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    assert.isTrue(Exit.isSuccess(yield* signIn()));
    gatewayState.now = "served";
    yield* gateway.refreshModels;
    const instances = (yield* settings.getSettings).providerInstances;
    for (const id of GATEWAY_INSTANCES) assert.property(instances, id);
    assert.isNull((yield* gateway.status).modelsUnavailable);
  }).pipe(Effect.provide(layer));
});

it.effect("sign-in binds a device proof key; one bound first asks for a new sign-in", () => {
  const { secrets, cloud, layer } = setup({
    plans: { status: 200, body: onEnterprise },
    proofKey: [
      { status: 409, body: { error: "proof_key_bound" } },
      { status: 200, body: { bound: true } },
    ],
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const signIn = Effect.gen(function* () {
      yield* gateway.signInStart("connect");
      const wait = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("5 seconds");
      return yield* Fiber.join(wait);
    });
    // Another key was bound first (this computer's data was reset): the sign-in stands, and
    // settings say how to get the plan's rate back.
    const first = yield* signIn;
    assert.isTrue(first.connected);
    assert.isTrue(first.signInAgain);
    const bind = cloud.filter((r) => r.url === "/v1/device/proof-key");
    assert.strictEqual(bind.length, 1);
    assert.strictEqual(bind[0]?.authorization, `Bearer ${SESSION_TOKEN}`);
    assert.isTrue(
      verifyDpopProof({
        proof: bind[0]?.dpop,
        method: "POST",
        url: "https://console.libraos.com/v1/device/proof-key",
        nowEpochSeconds: Math.floor((yield* Clock.currentTimeMillis) / 1000),
      }).ok,
    );
    // Signing in again, with no disconnect first, binds a new key, and the notice goes.
    const second = yield* signIn;
    assert.isUndefined(second.signInAgain);
    assert.isUndefined((yield* gateway.status).signInAgain);
    assert.strictEqual(cloud.filter((r) => r.url === "/v1/device/proof-key").length, 2);
    const kept = JSON.parse(new TextDecoder().decode(secrets.get("libraos-device-proof-key")));
    assert.strictEqual(kept.binding, "bound");
    // The private key is in the secret store alone, and never in what Console was sent.
    for (const request of cloud) assert.notInclude(JSON.stringify(request), kept.jwk.d);
    // A proven sign-in is not replaced by another one: Disconnect comes first.
    const again = yield* Effect.exit(gateway.signInStart("connect"));
    assert.isTrue(Exit.isFailure(again));
    yield* gateway.disconnect;
    assert.isFalse(secrets.has("libraos-device-proof-key"));
  }).pipe(Effect.provide(layer));
});

// What v0.7.5, the last stable build before the kept sign-in (libraos/cloud#896), saved.
const keepStableSignIn = (secrets: Map<string, Uint8Array>, key: string, signedIn: boolean) => {
  secrets.set("libraos-gateway-key", new TextEncoder().encode(key));
  if (!signedIn) return;
  secrets.set(
    "libraos-gateway-account",
    new TextEncoder().encode(
      JSON.stringify({
        keyId: "key_stable",
        email: "jo@example.com",
        workspace: "Acme",
        tenantId: "tenant-acme",
      }),
    ),
  );
};

it.effect(
  "an Enterprise sign-in from a stable build without the kept sign-in is asked to sign in again, which binds",
  () => {
    const { secrets, cloud, layer } = setup({
      holdStartup: true,
      plans: { status: 200, body: onEnterprise },
      proofKey: [{ status: 200, body: { bound: true } }],
    });
    keepStableSignIn(secrets, GOOD_KEY, true);
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      // The startup refresh learns the plan; nothing here can bind, so nothing is sent.
      yield* gateway.refreshModels;
      const before = yield* gateway.status;
      assert.isTrue(before.connected);
      assert.isTrue(before.enterprise);
      assert.isTrue(before.signInAgain);
      assert.strictEqual(cloud.filter((r) => r.url === "/v1/device/proof-key").length, 0);

      // Sign in again from the connected state: a new key and a bound proof key.
      yield* gateway.signInStart("connect");
      const wait = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("5 seconds");
      const after = yield* Fiber.join(wait);
      assert.isTrue(after.connected);
      assert.isUndefined(after.signInAgain);
      assert.strictEqual(
        new TextDecoder().decode(secrets.get("libraos-gateway-key")),
        SIGNED_IN_KEY,
      );
      const bind = cloud.filter((r) => r.url === "/v1/device/proof-key");
      assert.strictEqual(bind.length, 1);
      assert.strictEqual(bind[0]?.authorization, `Bearer ${SESSION_TOKEN}`);
      assert.strictEqual(
        JSON.parse(new TextDecoder().decode(secrets.get("libraos-device-proof-key"))).binding,
        "bound",
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "signing in again that fails to read or save keeps the earlier sign-in, its agents and Pi's sessions",
  () => {
    const gateway = { localModels: false };
    const { secrets, cloud, layer } = setup({
      realSettings: true,
      plans: { status: 200, body: { ...onEnterprise, gateway } },
      credits: { status: 200, body: { member: true, plan: { name: "Enterprise" }, gateway } },
      proofKey: [{ status: 200, body: { bound: true } }],
    });
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const settings = yield* ServerSettingsService;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const piDir = path.join(stateDir, "pi-gateway", GATEWAY_INSTANCE_IDS.pi);
      const busyError = (file: string, method: string) =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "Busy",
            module: "FileSystem",
            method,
            pathOrDescriptor: file,
          }),
        );
      // The one file that is busy while signing in again, once.
      let busy: string | null = null;
      // Reading the connected key fails once, after Console made the new one.
      const store = yield* ServerSecretStore.ServerSecretStore;
      const keysMade = () =>
        cloud.filter((r) => r.method === "POST" && r.url === "/v1/gateway-keys").length;
      let unreadableAfter: number | null = null;
      // Saving the new sign-in's account fails once, after the agents were given the new key.
      let accountBusy = false;
      const gateway = yield* LibraosGateway.make().pipe(
        Effect.provideService(ServerSecretStore.ServerSecretStore, {
          ...store,
          set: (name, value) =>
            Effect.suspend(() => {
              if (name !== "libraos-gateway-account" || !accountBusy) return store.set(name, value);
              accountBusy = false;
              return Effect.fail(
                new ServerSecretStore.SecretStorePersistError({ resource: name, cause: "busy" }),
              );
            }),
          get: (name) =>
            Effect.suspend(() => {
              if (
                name !== "libraos-gateway-key" ||
                unreadableAfter === null ||
                keysMade() <= unreadableAfter
              ) {
                return store.get(name);
              }
              unreadableAfter = null;
              return Effect.fail(
                new ServerSecretStore.SecretStoreReadError({ resource: name, cause: "busy" }),
              );
            }),
        }),
        Effect.provideService(
          FileSystem.FileSystem,
          FileSystem.FileSystem.of({
            ...fs,
            writeFileString: (file, text, options) => {
              if (file !== busy) return fs.writeFileString(file, text, options);
              busy = null;
              return busyError(file, "writeFileString");
            },
            remove: (file, options) => {
              if (file !== busy) return fs.remove(file, options);
              busy = null;
              return busyError(file, "remove");
            },
          }),
        ),
      );
      const here = yield* LibraosModelsHere;
      yield* gateway.connect(GOOD_KEY);
      keepStableSignIn(secrets, GOOD_KEY, true);
      const claude = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude]!;
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: GATEWAY_INSTANCE_IDS.claude,
        instance: { ...claude, enabled: false },
      });
      const session = path.join(piDir, "sessions", "--work--", "prior.jsonl");
      yield* fs.makeDirectory(path.dirname(session), { recursive: true });
      yield* fs.writeFileString(session, '{"type":"session","cwd":"/work"}\n');
      const piModels = yield* fs.readFileString(path.join(piDir, "models.json"));
      const before = (yield* settings.getSettings).providerInstances;
      assert.isTrue((yield* gateway.status).signInAgain);
      yield* gateway.credits;
      assert.isFalse(yield* Ref.get(here));

      // Before the agents are rewritten (Pi's models.json), and after (the account). An
      // unreadable connected key ends the sign-in before Pi's models.json would be busy.
      const failures = [
        { file: path.join(piDir, "models.json.tmp"), message: "Pi agent's model list" },
        { file: null, message: "store the LibraOS account", account: true },
        {
          file: path.join(piDir, "models.json.tmp"),
          message: "read the LibraOS Gateway key",
          unreadable: true,
        },
      ];
      for (const [round, failure] of failures.entries()) {
        busy = failure.file;
        if (failure.unreadable) unreadableAfter = keysMade();
        if (failure.account) accountBusy = true;
        yield* gateway.signInStart("connect");
        const wait = yield* Effect.forkChild(gateway.signInWait);
        yield* TestClock.adjust("5 seconds");
        assert.include(failureText(yield* Effect.exit(Fiber.join(wait))), failure.message);
        assert.isNull(unreadableAfter);
        assert.isFalse(accountBusy);
        assert.strictEqual(busy, failure.unreadable ? failure.file : null);
        busy = null;

        const after = yield* gateway.status;
        assert.isTrue(after.connected);
        assert.isTrue(after.signInAgain);
        assert.isFalse(yield* Ref.get(here));
        assert.deepStrictEqual(after.account, {
          email: "jo@example.com",
          workspace: "Acme",
          accountId: "tenant-acme",
        });
        assert.strictEqual(new TextDecoder().decode(secrets.get("libraos-gateway-key")), GOOD_KEY);
        assert.isTrue(yield* fs.exists(session));
        assert.strictEqual(yield* fs.readFileString(path.join(piDir, "models.json")), piModels);
        // The agents as they were: the person's changes, and the stored key each one sends.
        assert.deepStrictEqual((yield* settings.getSettings).providerInstances, before);
        // The new key goes again in LibraOS; nothing is bound for a sign-in that did not stand.
        assert.strictEqual(
          cloud.filter((r) => r.method === "DELETE" && r.url === "/v1/gateway-keys/key_1").length,
          round + 1,
        );
        assert.strictEqual(cloud.filter((r) => r.url === "/v1/device/proof-key").length, 0);
      }
    }).pipe(Effect.provide(layer), Effect.provideService(LibraosModelsHere, Ref.makeUnsafe(true)));
  },
);

const signInAgain = (gateway: LibraosGateway.LibraosGateway["Service"]) =>
  Effect.gen(function* () {
    yield* gateway.signInStart("connect");
    const wait = yield* Effect.forkChild(gateway.signInWait);
    yield* TestClock.adjust("5 seconds");
    return yield* Fiber.join(wait);
  });
const sentKey = (instance: ProviderInstanceConfig | undefined) =>
  instance?.environment?.find((variable) => variable.name === "LIBRAOS_API_KEY")?.value;

it.effect("signing in again keeps the agents as the person left them, with the new key", () => {
  const { secrets, layer } = setup({
    realSettings: true,
    plans: { status: 200, body: onEnterprise },
    proofKey: [{ status: 200, body: { bound: true } }],
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const ids = GATEWAY_INSTANCE_IDS;
    yield* gateway.connect(GOOD_KEY);
    keepStableSignIn(secrets, GOOD_KEY, true);
    const before = (yield* settings.getSettings).providerInstances;
    const codex = before[ids.codex]!;
    const launchArgs = `${codexGatewayLaunchArgs()} -c 'model_reasoning_summary="none"'`;
    const proxy = {
      name: "HTTPS_PROXY",
      value: "http://proxy.example.test:3128",
      sensitive: false,
    };
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: ids.codex,
      instance: {
        ...codex,
        environment: [...codex.environment!, proxy],
        config: { ...(codex.config as object), launchArgs },
      },
    });
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId: ids.claude,
      instance: { ...before[ids.claude]!, enabled: false },
    });
    yield* settings.updateProviderInstance({ operation: "remove", instanceId: ids.opencode });
    assert.isTrue((yield* gateway.status).signInAgain);

    assert.isUndefined((yield* signInAgain(gateway)).signInAgain);
    assert.strictEqual(new TextDecoder().decode(secrets.get("libraos-gateway-key")), SIGNED_IN_KEY);
    const after = (yield* settings.getSettings).providerInstances;
    assert.isFalse(after[ids.claude]?.enabled);
    assert.notProperty(after, ids.opencode);
    const codexConfig = after[ids.codex]?.config as { readonly launchArgs?: string } | undefined;
    assert.strictEqual(codexConfig?.launchArgs, launchArgs);
    assert.deepInclude(after[ids.codex]?.environment ?? [], proxy);
    // Those that sent the replaced key send the new one, so their launches take the relay's route.
    assert.strictEqual(sentKey(after[ids.codex]), SIGNED_IN_KEY);
    assert.strictEqual(sentKey(after[ids.pi]), SIGNED_IN_KEY);
  }).pipe(Effect.provide(layer));
});

it.effect("signing in again under a policy that allows only Pi keeps Pi alone", () => {
  const { secrets, cloud, layer } = setup({
    realSettings: true,
    plans: { status: 200, body: onEnterprise },
    proofKey: [{ status: 200, body: { bound: true } }],
    policy: {
      schemaVersion: 1,
      organization: "Example Corp",
      limits: { providers: { allowedDrivers: [ProviderDriverKind.make("pi")] } },
    },
  });
  keepStableSignIn(secrets, GOOD_KEY, true);
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const piDir = path.join(stateDir, "pi-gateway", GATEWAY_INSTANCE_IDS.pi);
    const session = path.join(piDir, "sessions", "--work--", "prior.jsonl");
    yield* fs.makeDirectory(path.dirname(session), { recursive: true });
    yield* fs.writeFileString(session, '{"type":"session","cwd":"/work"}\n');
    const pi = gatewayProviderInstances(GOOD_KEY, [{ id: "example" }], piDir).find(
      ({ instanceId }) => instanceId === GATEWAY_INSTANCE_IDS.pi,
    )!;
    yield* settings.updateProviderInstance({ operation: "upsert", ...pi });
    yield* gateway.refreshModels;
    assert.isTrue((yield* gateway.status).signInAgain);

    const after = yield* signInAgain(gateway);
    assert.isTrue(after.connected);
    assert.isUndefined(after.signInAgain);
    const instances = (yield* settings.getSettings).providerInstances;
    assert.deepStrictEqual(
      Object.keys(instances).filter((id) => GATEWAY_INSTANCES.includes(id)),
      [GATEWAY_INSTANCE_IDS.pi],
    );
    assert.strictEqual(sentKey(instances[GATEWAY_INSTANCE_IDS.pi]), SIGNED_IN_KEY);
    assert.strictEqual(yield* fs.readFileString(session), '{"type":"session","cwd":"/work"}\n');
    assert.strictEqual(cloud.filter((r) => r.method === "DELETE").length, 0);
  }).pipe(Effect.provide(layer));
});

it.effect("a pasted key, or a sign-in on another plan, is not asked to sign in again", () =>
  Effect.gen(function* () {
    const cases = [
      { signedIn: false, plans: onEnterprise },
      { signedIn: true, plans: onTeam },
    ];
    for (const { signedIn, plans } of cases) {
      const { secrets, cloud, layer } = setup({
        holdStartup: true,
        plans: { status: 200, body: plans },
      });
      keepStableSignIn(secrets, GOOD_KEY, signedIn);
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* gateway.refreshModels;
        const status = yield* gateway.status;
        assert.isTrue(status.connected);
        assert.isUndefined(status.signInAgain);
        const exit = yield* Effect.exit(gateway.signInStart("connect"));
        assert.isTrue(Exit.isFailure(exit));
        assert.strictEqual(cloud.filter((r) => r.url === "/v1/device/code").length, 0);
      }).pipe(Effect.provide(layer));
    }
  }),
);

/** Console's answers to POST /v1/gateway-keys in turn: the first sign-in's key, then the next's. */
const keysInTurn = () => {
  const made = [
    { id: "key_0", key: GOOD_KEY, hint: "lk_…6789" },
    { id: "key_1", key: SIGNED_IN_KEY, hint: "lk_…6789" },
  ];
  return (path: string, method: string) =>
    path === "/v1/gateway-keys" && method === "POST"
      ? Response.json(made.length > 1 ? made.shift() : made[0], { status: 201 })
      : undefined;
};
const codesAsked = (cloud: ReadonlyArray<CloudRequest>) =>
  cloud.filter((r) => r.url === "/v1/device/code").length;

it.effect.each(["account", "pasted key"] as const)(
  "a revoked key is replaced by signing in again, and stays while that has not succeeded (%s)",
  (source) => {
    const tokenScript: ConsoleScript = [granted];
    const { gatewayState, cloud, secrets, layer } = setup({
      realSettings: true,
      tokenScript,
      ...(source === "account" ? { teams: keysInTurn() } : {}),
    });
    const keptKey = () => new TextDecoder().decode(secrets.get("libraos-gateway-key"));
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      if (source === "account") assert.isTrue(Exit.isSuccess(yield* signIn()));
      else yield* gateway.connect(GOOD_KEY);
      assert.strictEqual(keptKey(), GOOD_KEY);
      const asked = codesAsked(cloud);

      // A key that works keeps its guard.
      assert.include(
        failureText(yield* Effect.exit(gateway.signInStart("connect"))),
        "already connected",
      );
      assert.strictEqual(codesAsked(cloud), asked);

      // Revoked, and known only from a failed turn: nothing here has asked the Gateway since.
      gatewayState.ended.add(GOOD_KEY);
      assert.isNull((yield* gateway.status).refusal);
      yield* gateway.signInStart("connect");
      assert.strictEqual(codesAsked(cloud), asked + 1);
      const refused = { ...(yield* gateway.status), signIn: null };
      assert.isTrue(refused.connected);
      assert.strictEqual(refused.refusal, "This API key is not valid.");
      assert.strictEqual(refused.account !== null, source === "account");
      const agents = (yield* settings.getSettings).providerInstances;

      // Cancelled, denied, and approved but the new key is refused: the connection is as it was.
      const cancelled = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("1 second");
      yield* gateway.signInCancel;
      assert.include(failureText(yield* Effect.exit(Fiber.join(cancelled))), "cancelled");
      assert.deepStrictEqual(yield* gateway.status, refused);
      tokenScript.splice(0, 1, { status: 400, body: { error: "access_denied" } });
      assert.include(failureText(yield* signIn()), "denied");
      assert.deepStrictEqual(yield* gateway.status, refused);
      tokenScript.splice(0, 1, granted);
      gatewayState.ended.add(SIGNED_IN_KEY);
      assert.include(failureText(yield* signIn()), "This API key is not valid.");
      assert.deepStrictEqual(yield* gateway.status, refused);
      assert.strictEqual(keptKey(), GOOD_KEY);
      assert.deepStrictEqual((yield* settings.getSettings).providerInstances, agents);
      gatewayState.ended.delete(SIGNED_IN_KEY);

      // The Gateway's last word stands while it is down, and Console alone makes the code.
      gatewayState.now = "down";
      yield* gateway.signInStart("connect");
      gatewayState.now = "served";
      const wait = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("5 seconds");
      const after = yield* Fiber.join(wait);
      assert.isTrue(after.connected);
      assert.isNull(after.refusal);
      assert.strictEqual(after.account?.email, "jo@example.com");
      assert.lengthOf(after.models, 2);
      assert.strictEqual(keptKey(), SIGNED_IN_KEY);
      const codex = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.codex];
      assert.strictEqual(sentKey(codex), SIGNED_IN_KEY);
      assert.include(savedSlugs(codex), "gpt-5.5");
      assert.include(
        failureText(yield* Effect.exit(gateway.signInStart("connect"))),
        "already connected",
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a key that is not known to be revoked is not replaced by signing in again", () => {
  const { gatewayState, cloud, layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.connect(GOOD_KEY);
    // Unreachable says nothing of the key; 403 is what it may not do, which a new one can't either.
    for (const now of ["down", "forbidden"] as const) {
      gatewayState.now = now;
      assert.include(
        failureText(yield* Effect.exit(gateway.signInStart("connect"))),
        "already connected",
        now,
      );
    }
    assert.strictEqual((yield* gateway.status).refusal, "This key may not do that.");
    assert.strictEqual(codesAsked(cloud), 0);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "a revoked key replaced by another person's sign-in ends remote access through the first",
  () =>
    Effect.gen(function* () {
      for (const [email, kept] of [
        ["Jo@example.com", ["d-account", "d-paired"]],
        ["sam@example.com", ["d-paired"]],
      ] as const) {
        const same = kept.length === 2;
        const tokenScript: ConsoleScript = [granted];
        const relayScript: ConsoleScript = [hostRegistered];
        const live = new Set(["session-account", "session-paired"]);
        let revoking = true;
        const { gatewayState, cloud, secrets, stuckSecrets, relayEnabled, layer } = setup({
          realSettings: true,
          tokenScript,
          relayScript,
          teams: keysInTurn(),
          revokeSession: (sessionId) =>
            Effect.suspend(() =>
              revoking
                ? Effect.succeed(live.delete(sessionId))
                : Effect.fail(new ServerAuthSessionRevocationError({ cause: "locked" })),
            ),
        });
        yield* Effect.gen(function* () {
          const gateway = yield* LibraosGateway.LibraosGateway;
          const settings = yield* ServerSettingsService;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { stateDir } = yield* ServerConfig.ServerConfig;
          const relayDir = path.join(stateDir, "relay");
          const relayFile = path.join(relayDir, "relay.json");
          const devices = fs
            .readFileString(path.join(relayDir, "devices.json"))
            .pipe(
              Effect.map((text) =>
                (JSON.parse(text) as ReadonlyArray<{ deviceId: string }>).map((d) => d.deviceId),
              ),
            );
          assert.isTrue(Exit.isSuccess(yield* signIn()));
          yield* Deferred.await(relayEnabled);
          const device = { publicKey: "k1", label: "A", addedAt: "t" };
          yield* fs.writeFileString(
            path.join(relayDir, "devices.json"),
            JSON.stringify([
              {
                ...device,
                deviceId: "d-account",
                kind: "account",
                pairingCodeHash: pairingCodeHash("code-account"),
              },
              {
                ...device,
                deviceId: "d-paired",
                publicKey: "k2",
                pairingCodeHash: pairingCodeHash("code-paired"),
              },
            ]),
          );
          for (const of of ["account", "paired"])
            assert.isTrue(
              yield* Effect.promise(() =>
                linkRelaySession(stateDir, `code-${of}`, `session-${of}`),
              ),
            );

          gatewayState.ended.add(GOOD_KEY);
          // Console turns remote access down for the sign-in that follows, so nothing replaces it.
          relayScript.splice(0, 1, { status: 403, body: { error: "relay_not_allowed" } });
          tokenScript.splice(0, 1, { status: 200, body: { ...granted.body, email } });
          yield* gateway.refreshModels;

          // While something of the first person's access can't be ended, nobody replaces them: the
          // new key is revoked again and theirs stays. Each try goes on where the last one stopped.
          const before = yield* gateway.status;
          const agents = (yield* settings.getSettings).providerInstances;
          const revokedKeys = () => cloud.filter((r) => r.method === "DELETE").length;
          const relaySettings = yield* fs.readFileString(relayFile);
          const failures = [
            {
              what: "relay settings",
              // A directory in the file's place, which removing a file does not remove.
              start: fs.remove(relayFile).pipe(Effect.andThen(fs.makeDirectory(relayFile))),
              end: fs
                .remove(relayFile, { recursive: true })
                .pipe(Effect.andThen(fs.writeFileString(relayFile, relaySettings))),
            },
            {
              what: "phone session",
              start: Effect.sync(() => void (revoking = false)),
              end: Effect.sync(() => void (revoking = true)),
            },
            {
              what: "activity publishing",
              start: Effect.sync(() => void stuckSecrets.add("cloud-publish-agent-activity")),
              end: Effect.sync(() => stuckSecrets.clear()),
            },
          ];
          for (const { what, start, end } of same ? [] : failures) {
            const keysRevoked = revokedKeys();
            yield* start;
            assert.include(failureText(yield* signIn()), "last account's remote access", what);
            assert.deepStrictEqual(yield* gateway.status, before, what);
            assert.strictEqual(before.account?.email, "jo@example.com");
            assert.strictEqual(
              new TextDecoder().decode(secrets.get("libraos-gateway-key")),
              GOOD_KEY,
              what,
            );
            assert.deepStrictEqual((yield* settings.getSettings).providerInstances, agents, what);
            assert.strictEqual(revokedKeys(), keysRevoked + 1, what);
            assert.strictEqual(live.has("session-account"), what !== "activity publishing", what);
            yield* end;
          }

          const after = yield* signIn();
          assert.isTrue(Exit.isSuccess(after), failureText(after));
          assert.strictEqual((yield* gateway.status).account?.email, email);
          assert.deepStrictEqual(yield* devices, [...kept]);
          assert.deepStrictEqual(
            [...live],
            same ? ["session-account", "session-paired"] : ["session-paired"],
          );
          for (const secret of ["libraos-relay-host-token", "cloud-publish-agent-activity"])
            assert.strictEqual(secrets.has(secret), same, secret);
          assert.strictEqual(yield* fs.exists(relayFile), same);
        }).pipe(Effect.provide(layer));
      }
    }),
);

it.effect("a sign-in from before the device proof binds its key at the next start", () => {
  const { secrets, cloud, proofKeyBound, layer } = setup({
    proofKey: [{ status: 200, body: {} }],
  });
  secrets.set("libraos-gateway-key", new TextEncoder().encode(SIGNED_IN_KEY));
  secrets.set(
    "libraos-device-session",
    new TextEncoder().encode(
      JSON.stringify({
        consoleUrl: "https://console.libraos.com",
        email: "jo@example.com",
        tenantId: "tenant-acme",
        accessToken: SESSION_TOKEN,
        refreshToken: SESSION_REFRESH_TOKEN,
        accessExpiresAt: 86_400_000,
      }),
    ),
  );
  return Effect.gen(function* () {
    yield* LibraosGateway.LibraosGateway;
    yield* Deferred.await(proofKeyBound);
    const bind = cloud.filter((r) => r.url === "/v1/device/proof-key");
    assert.strictEqual(bind.length, 1);
    assert.strictEqual(bind[0]?.authorization, `Bearer ${SESSION_TOKEN}`);
  }).pipe(Effect.provide(layer));
});

it.effect("signing in with models unknown retires the running Claude instance's old key", () => {
  const { gatewayState, layer } = setup({ holdStartup: true });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const launchedKeys = yield* Queue.unbounded<Option.Option<string>>();
    const readConnectedKey = yield* makeConnectedGatewayKey;
    yield* Layer.build(
      GatewayKeyRestart.layer.pipe(
        Layer.provide(
          Layer.mock(ProviderInstanceRegistryMutator)({
            rebuild: (ids) =>
              Effect.gen(function* () {
                assert.deepStrictEqual(ids, [GATEWAY_INSTANCE_IDS.claude]);
                yield* Queue.offer(launchedKeys, yield* readConnectedKey);
              }),
          }),
        ),
        Layer.provide(Layer.succeed(LibraosGateway.LibraosGateway, gateway)),
      ),
    );

    // The device approval is pending while a pasted key connects and opens its Gateway agents.
    yield* gateway.signInStart("connect");
    const wait = yield* Effect.forkChild(gateway.signInWait);
    yield* gateway.connect(GOOD_KEY);
    assert.deepStrictEqual(yield* readConnectedKey, Option.some(GOOD_KEY));
    const claude = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude];
    gatewayState.now = "down";
    yield* TestClock.adjust("5 seconds");
    assert.isString((yield* Fiber.join(wait)).modelsUnavailable);
    assert.deepStrictEqual(yield* Queue.take(launchedKeys), Option.some(SIGNED_IN_KEY));
    assert.deepStrictEqual(
      (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude],
      claude,
    );
    // Antigravity holds the key itself, so it takes the new one without waiting for the models.
    assert.propertyVal(
      (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.antigravity]?.config,
      "apiKey",
      SIGNED_IN_KEY,
    );
    assert.strictEqual(yield* gateway.keyRevision, 2);

    gatewayState.now = "served";
    yield* gateway.refreshModels;
    const codex = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.codex];
    assert.strictEqual(
      codex?.environment?.find(({ name }) => name === "LIBRAOS_API_KEY")?.value,
      SIGNED_IN_KEY,
    );
    yield* gateway.disconnect;
    assert.strictEqual(yield* gateway.keyRevision, 3);
  }).pipe(Effect.provide(layer));
});

it.effect("a stalled model retry cannot delay sign-out or apply after a new key connects", () => {
  const requested = Deferred.makeUnsafe<void>();
  const answer = Deferred.makeUnsafe<void>();
  let stalled = false;
  const { gatewayState, layer } = setup({
    holdStartup: true,
    beforeModels: (key) =>
      stalled && key === SIGNED_IN_KEY
        ? Deferred.succeed(requested, undefined).pipe(Effect.andThen(Deferred.await(answer)))
        : Effect.void,
  });
  gatewayState.now = "down";
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    assert.isTrue(Exit.isSuccess(yield* signIn()));
    stalled = true;
    yield* TestClock.adjust("30 seconds");
    yield* Deferred.await(requested);
    assert.isFalse((yield* gateway.disconnect).connected);
    assert.isEmpty(Object.keys((yield* settings.getSettings).providerInstances));

    gatewayState.now = "served";
    yield* gateway.connect(GOOD_KEY);
    yield* Deferred.succeed(answer, undefined);
    const codex = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.codex];
    assert.strictEqual(
      codex?.environment?.find(({ name }) => name === "LIBRAOS_API_KEY")?.value,
      GOOD_KEY,
    );
  }).pipe(Effect.provide(layer));
});

it.effect("the pending models marker survives closing and reopening the Gateway service", () => {
  const { gatewayState, layer } = setup({ holdStartup: true });
  gatewayState.now = "down";
  return Effect.gen(function* () {
    yield* Effect.scoped(
      Effect.gen(function* () {
        const gateway = yield* LibraosGateway.make();
        assert.isTrue(
          Exit.isSuccess(
            yield* signIn().pipe(Effect.provideService(LibraosGateway.LibraosGateway, gateway)),
          ),
        );
      }),
    );

    const gateway = yield* LibraosGateway.make();
    const settings = yield* ServerSettingsService;
    assert.isString((yield* gateway.status).modelsUnavailable);
    gatewayState.now = "revoked";
    yield* gateway.refreshModels;
    assert.isString((yield* gateway.status).refusal);
    assert.isEmpty(Object.keys((yield* settings.getSettings).providerInstances));

    gatewayState.now = "served";
    yield* gateway.refreshModels;
    assert.isNull((yield* gateway.status).refusal);
    for (const id of GATEWAY_INSTANCES) {
      assert.property((yield* settings.getSettings).providerInstances, id);
    }
  }).pipe(Effect.provide(layer));
});

it.effect(
  "a key a workspace's server is handed gets its agents as the server starts; the person's own key is never replaced",
  () => {
    const { layer, secrets } = setup({ holdStartup: true });
    const keyNow = () => new TextDecoder().decode(secrets.get("libraos-gateway-key"));
    return Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const hand = (key: string) =>
        keepHandedGatewayKey({ stateDir, raw: `${JSON.stringify({ key })}\n` });
      assert.strictEqual(yield* insideGateway(stateDir), "none");
      assert.strictEqual(yield* hand(GOOD_KEY), "stored");
      assert.strictEqual(yield* insideGateway(stateDir), "handed");

      // The server's start: its first refresh adds the Gateway agents with the handed key.
      const gateway = yield* LibraosGateway.make();
      const settings = yield* ServerSettingsService;
      yield* gateway.refreshModels;
      const instances = (yield* settings.getSettings).providerInstances;
      for (const id of GATEWAY_INSTANCES) assert.property(instances, id);
      assert.isTrue((yield* gateway.status).connected);

      // The next connect's key replaces a handed one.
      assert.strictEqual(yield* hand(SIGNED_IN_KEY), "stored");
      assert.strictEqual(keyNow(), SIGNED_IN_KEY);

      // A key the person connects in the workspace is theirs, and stays.
      yield* gateway.connect(OWN_KEY);
      assert.strictEqual(yield* insideGateway(stateDir), "own");
      assert.strictEqual(yield* hand(GOOD_KEY), "kept");
      assert.strictEqual(keyNow(), OWN_KEY);

      // Disconnecting it here leaves no key, so the next connect hands one in again.
      yield* gateway.disconnect;
      assert.strictEqual(yield* insideGateway(stateDir), "none");

      // Something that isn't a key is refused without being quoted.
      const refused = yield* Effect.flip(hand("not-a-key-but-a-secret"));
      assert.notInclude(refused.message, "not-a-key-but-a-secret");
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a handed key goes once the workspace's own gateway gives its models, and Pi's saved sessions stay (core#2138)",
  () => {
    const { layer, secrets } = setup({ holdStartup: true });
    return Effect.gen(function* () {
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const settings = yield* ServerSettingsService;
      yield* keepHandedGatewayKey({ stateDir, raw: JSON.stringify({ key: GOOD_KEY }) });
      const gateway = yield* LibraosGateway.make();
      yield* gateway.refreshModels;
      const pi = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.pi];
      const agentDir = pi?.environment?.find(({ name }) => name === "PI_CODING_AGENT_DIR")?.value;
      assert.isString(agentDir);
      // Where Pi keeps the conversations it resumes.
      const session = path.join(String(agentDir), "sessions", "--home--", "one.jsonl");
      yield* fs.makeDirectory(path.dirname(session), { recursive: true });
      yield* fs.writeFileString(session, "a conversation\n");

      assert.isTrue(yield* gateway.dropHandedKey);
      assert.isFalse(secrets.has("libraos-gateway-key"));
      assert.strictEqual(yield* insideGateway(stateDir), "none");
      const remaining = Object.keys((yield* settings.getSettings).providerInstances);
      for (const id of GATEWAY_INSTANCES) assert.notInclude(remaining, id);
      assert.strictEqual(yield* fs.readFileString(session), "a conversation\n");
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a pasted key the Gateway does not answer is not kept", () => {
  const { gatewayState, secrets, layer } = setup();
  gatewayState.now = "down";
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const exit = yield* Effect.exit(gateway.connect(GOOD_KEY));
    assert.include(failureText(exit), "Upstream unavailable.");
    assert.strictEqual(secrets.size, 0);
  }).pipe(Effect.provide(layer));
});

it.effect("sign-in gets the device's cloud key from Console and has agentd install it", () => {
  const { secrets, cloud, installs, logs, layer } = setup({ cloudKey: cloudKeyMade });
  return Effect.gen(function* () {
    const exit = yield* signIn();
    assert.isTrue(Exit.isSuccess(exit) && exit.value.connected);
    const create = cloud.find((r) => r.url === "/v1/cloud-keys");
    assert.strictEqual(create?.authorization, `Bearer ${SESSION_TOKEN}`);
    assert.deepStrictEqual(JSON.parse(create?.body ?? ""), { device_name: "testhost" });
    assert.deepStrictEqual(installs, [{ key: CLOUD_KEY, url: JOB_API }]);
    assert.isUndefined(cloud.find((r) => r.method === "DELETE"));
    // agentd alone keeps the key: no secret, status or log line here holds it.
    for (const value of secrets.values()) {
      assert.notInclude(new TextDecoder().decode(value), CLOUD_KEY);
    }
    assert.notInclude(JSON.stringify(exit), CLOUD_KEY);
    assert.notInclude(logs.join("\n"), CLOUD_KEY);
  }).pipe(Effect.provide(layer));
});

// A sign-in that issued both keys, on a device whose Claude settings hold the cloud one.
it.effect(
  "after a sign-in, Claude launches and lists models with the model key, never the cloud key",
  () => {
    const { installs, layer } = setup({ cloudKey: cloudKeyMade });
    return Effect.gen(function* () {
      const exit = yield* signIn();
      assert.isTrue(Exit.isSuccess(exit) && exit.value.connected);
      assert.deepStrictEqual(installs, [{ key: CLOUD_KEY, url: JOB_API }]);
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.refreshModels;
      const settings = yield* ServerSettingsService;
      const instance = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.claude];
      assert.isDefined(instance);
      // The agent keeps no copy: each launch reads the connected key.
      assert.notInclude(JSON.stringify(instance?.environment ?? []), SIGNED_IN_KEY);

      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-gateway-claude-home-" });
      yield* fileSystem.writeFileString(
        path.join(home, "settings.json"),
        JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: CLOUD_KEY } }),
      );
      const config = {
        ...(yield* decodeClaudeSettings(instance?.config ?? {})),
        homePath: home,
      };
      // The production wiring: the driver's process env and connected-key reader, and the launch's
      // and picker's key decision.
      const environment = yield* mergeClaudeProcessEnvironment(config, instance?.environment, {});
      const connectedKey = (yield* makeConnectedGatewayKey).pipe(Effect.map(Option.getOrUndefined));
      const keySettings = yield* readClaudeKeySettings({
        homePath: home,
        cwd: null,
        flagSettings: undefined,
        settingSources: CLAUDE_SETTING_SOURCES,
      });
      const launch = yield* withClaudeLaunchKey(keySettings, environment, connectedKey);
      assert.strictEqual(launch.environment.ANTHROPIC_BASE_URL, "https://api.libraos.com");
      assert.strictEqual(launch.environment.ANTHROPIC_API_KEY, SIGNED_IN_KEY);
      assert.isUndefined(launch.environment.ANTHROPIC_AUTH_TOKEN);
      assert.deepStrictEqual(launch.settingsEnv, {
        ANTHROPIC_AUTH_TOKEN: "",
        ANTHROPIC_API_KEY: SIGNED_IN_KEY,
      });
      const keyModels = yield* makeGatewayKeyModels("anthropic");
      const listed = yield* keyModels({
        endpoint: "https://api.libraos.com",
        key: claudeLaunchEndpointKey(keySettings, launch),
      });
      const slugs = (listed ?? []).map((model) => (typeof model === "string" ? model : model.slug));
      assert.include(slugs, "claude-opus-5-5");
      assert.notInclude(JSON.stringify(launch), CLOUD_KEY);

      // Signed out, no LibraOS key is left to send.
      yield* gateway.disconnect;
      const signedOut = yield* withClaudeLaunchKey(keySettings, environment, connectedKey);
      assert.notInclude(JSON.stringify(signedOut), SIGNED_IN_KEY);
    }).pipe(Effect.scoped, Effect.provide(layer));
  },
);

it.effect("sign-in asks Console for no cloud key where it would not be installed", () =>
  Effect.gen(function* () {
    const cases: ReadonlyArray<Partial<AgentdCloudSetup>> = [
      // A key is set up already, whoever installed it.
      { problem: null, balanceUsd: 3 },
      { problem: "credit" },
      // Another Job API, or one agentd did not name.
      { setupUrl: "https://jobs.example.com" },
      { setupUrl: "https://cloud-api.libraos.com.example.com" },
      { setupUrl: null },
      // An agentd without cloud setup, without Cloud Workers, or not answering.
      { canConfigure: false },
      { supported: false },
      { unreachable: true },
    ];
    for (const cloudSetup of cases) {
      const { cloud, installs, layer } = setup({ cloudKey: cloudKeyMade, cloudSetup });
      yield* Effect.gen(function* () {
        const exit = yield* signIn();
        assert.isTrue(Exit.isSuccess(exit) && exit.value.connected, JSON.stringify(cloudSetup));
        assert.isUndefined(cloud.find((r) => r.url.startsWith("/v1/cloud-keys")));
        assert.deepStrictEqual(installs, []);
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("a cloud key the Job API rejects is replaced by signing in again", () =>
  Effect.gen(function* () {
    const rejected = { problem: "setup", keyRejected: true } as const;
    // Signing in to LibraOS replaces it, as it installs a missing one.
    const atSignIn = setup({ cloudKey: cloudKeyMade, cloudSetup: rejected });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      assert.deepStrictEqual(atSignIn.installs, [{ key: CLOUD_KEY, url: JOB_API }]);
    }).pipe(Effect.provide(atSignIn.layer));

    // Replace key, once signed in: one more approval installs the new key.
    const replace = setup({ cloudSetup: rejected });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      assert.deepStrictEqual(replace.installs, []);
      replace.cloudKeys.answer = cloudKeyMade;
      const replaced = yield* signIn("cloud");
      assert.isTrue(Exit.isSuccess(replaced) && replaced.value.connected);
      assert.deepStrictEqual(replace.installs, [{ key: CLOUD_KEY, url: JOB_API }]);
      assert.isUndefined(replace.cloud.find((r) => r.method === "DELETE"));
    }).pipe(Effect.provide(replace.layer));

    // A rejected key for another Job API is still that Job API's to replace.
    const elsewhere = setup({
      cloudKey: cloudKeyMade,
      cloudSetup: { ...rejected, setupUrl: "https://jobs.example.com" },
    });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      const exit = yield* Effect.exit(
        LibraosGateway.LibraosGateway.pipe(Effect.flatMap((g) => g.signInStart("cloud"))),
      );
      assert.include(failureText(exit), "another Job API");
      assert.deepStrictEqual(elsewhere.installs, []);
    }).pipe(Effect.provide(elsewhere.layer));
  }),
);

it.effect("a Console that makes no cloud key leaves the sign-in as it was", () =>
  Effect.gen(function* () {
    const refusals = [
      undefined,
      { status: 501, body: { error: { code: "cloud_keys_disabled", message: "off" } } },
      { status: 403, body: { error: { code: "access_revoked", message: "revoked" } } },
      { status: 401, body: { error: { code: "sign_in_again", message: "sign in again" } } },
      { status: 429, body: { error: { code: "rate_limited", message: "slow down" } } },
      { status: 201, body: { id: "ck_1" } },
    ];
    for (const cloudKey of refusals) {
      const { secrets, cloud, installs, layer } = setup(cloudKey ? { cloudKey } : {});
      yield* Effect.gen(function* () {
        const exit = yield* signIn();
        assert.isTrue(Exit.isSuccess(exit) && exit.value.connected, JSON.stringify(cloudKey));
        assert.strictEqual(cloud.filter((r) => r.url === "/v1/cloud-keys").length, 1);
        assert.deepStrictEqual(installs, []);
        assert.isTrue(secrets.has("libraos-gateway-key"));
        assert.isUndefined(cloud.find((r) => r.method === "DELETE"));
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("a rate-limited Cloud Workers key revocation retries without blocking sign-in", () => {
  const { cloud, installs, logs, layer, cloudDeleteLimited, cloudKeyRevoked } = setup({
    cloudKey: cloudKeyMade,
    cloudDeleteScript: [
      {
        status: 429,
        body: { error: "rate_limited" },
        headers: { "Retry-After": "Thu, 01 Jan 1970 00:00:12 GMT" },
      },
      { status: 204, body: null },
    ],
    installFails: (key) => `the Job API refused the account key ${key} (HTTP 401).`,
  });
  return Effect.gen(function* () {
    const exit = yield* signIn();
    assert.isTrue(Exit.isSuccess(exit) && exit.value.connected);
    assert.strictEqual(installs.length, 1);
    const revocations = () => cloud.filter((r) => r.method === "DELETE");
    yield* Deferred.await(cloudDeleteLimited);
    yield* TestClock.adjust("6 seconds");
    assert.lengthOf(revocations(), 1);
    yield* TestClock.adjust("1 second");
    yield* Deferred.await(cloudKeyRevoked);
    assert.deepStrictEqual(
      revocations().map(({ url, authorization }) => ({ url, authorization })),
      Array.from({ length: 2 }, () => ({
        url: "/v1/cloud-keys/ck_1",
        authorization: `Bearer ${SESSION_TOKEN}`,
      })),
    );
    assert.include(logs.join("\n"), "the Job API refused the account key [redacted]");
    assert.notInclude(logs.join("\n"), CLOUD_KEY);
    assert.notInclude(JSON.stringify(exit), CLOUD_KEY);
  }).pipe(Effect.provide(layer));
});

it.effect("a cloud key Console made for another Job API goes to no one and is revoked", () => {
  const { cloud, installs, logs, layer, cloudKeyRevoked } = setup({
    cloudKey: { status: 201, body: { ...cloudKeyMade.body, url: "https://jobs.example.com" } },
  });
  return Effect.gen(function* () {
    const exit = yield* signIn();
    assert.isTrue(Exit.isSuccess(exit) && exit.value.connected);
    assert.deepStrictEqual(installs, []);
    yield* Deferred.await(cloudKeyRevoked);
    assert.strictEqual(cloud.find((r) => r.method === "DELETE")?.url, "/v1/cloud-keys/ck_1");
    assert.notInclude(logs.join("\n"), CLOUD_KEY);
  }).pipe(Effect.provide(layer));
});

it.effect("a signed-in account turns Cloud Workers on with one more approval", () => {
  const { secrets, cloud, cloudKeys, installs, logs, layer } = setup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    // Not signed in: there is no account to make the key for.
    assert.include(failureText(yield* Effect.exit(gateway.signInStart("cloud"))), "Sign in");
    // Signed in to a Console that made no cloud keys yet.
    assert.isTrue(Exit.isSuccess(yield* signIn()));
    assert.deepStrictEqual(installs, []);
    const key = secrets.get("libraos-gateway-key");

    // That Console still has none: the reason is shown, and nothing else changes.
    const refused = yield* signIn("cloud");
    assert.include(failureText(refused), "Create one in LibraOS Console and paste it.");
    assert.isNull((yield* gateway.status).signIn);
    assert.strictEqual(secrets.get("libraos-gateway-key"), key);

    // Once Console makes them, the approval alone installs the key; the model key is untouched.
    cloudKeys.answer = cloudKeyMade;
    const turnedOn = yield* signIn("cloud");
    assert.isTrue(Exit.isSuccess(turnedOn) && turnedOn.value.connected);
    assert.deepStrictEqual(installs, [{ key: CLOUD_KEY, url: JOB_API }]);
    assert.strictEqual(cloud.filter((r) => r.url === "/v1/gateway-keys").length, 1);
    assert.strictEqual(
      cloud.findLast((r) => r.url === "/v1/cloud-keys")?.authorization,
      `Bearer ${SESSION_TOKEN}`,
    );
    assert.isUndefined(cloud.find((r) => r.method === "DELETE"));
    assert.strictEqual(secrets.get("libraos-gateway-key"), key);
    for (const value of secrets.values()) {
      assert.notInclude(new TextDecoder().decode(value), CLOUD_KEY);
    }
    assert.notInclude(JSON.stringify(turnedOn), CLOUD_KEY);
    assert.notInclude(logs.join("\n"), CLOUD_KEY);
  }).pipe(Effect.provide(layer));
});

it.effect("turning Cloud Workers on installs the key, or says why not without showing it", () =>
  Effect.gen(function* () {
    const made = setup({ cloudKey: cloudKeyMade });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      // A pasted model key is no sign-in.
      assert.include(failureText(yield* Effect.exit(gateway.signInStart("cloud"))), "Sign in");
    }).pipe(Effect.provide(made.layer));

    const later = setup({
      cloudKey: cloudKeyMade,
      cloudSetup: { canConfigure: false, setupNeedsUpgrade: true },
    });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      // Refused before any code is asked for: no browser opens for a key agentd would not take.
      const gateway = yield* LibraosGateway.LibraosGateway;
      const codes = later.cloud.filter((r) => r.url === "/v1/device/code").length;
      const exit = yield* Effect.exit(gateway.signInStart("cloud"));
      assert.include(failureText(exit), "Update LibraOS Engine");
      assert.strictEqual(later.cloud.filter((r) => r.url === "/v1/device/code").length, codes);
    }).pipe(Effect.provide(later.layer));

    // The desktop app's own Engine is that old: a newer app brings setup, an upgrade doesn't.
    const bundledOlder = setup({ cloudKey: cloudKeyMade, cloudSetup: { canConfigure: false } });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      const gateway = yield* LibraosGateway.LibraosGateway;
      const codes = bundledOlder.cloud.filter((r) => r.url === "/v1/device/code").length;
      const exit = yield* Effect.exit(gateway.signInStart("cloud"));
      assert.include(failureText(exit), "Update LibraOS Next.");
      assert.notInclude(failureText(exit), "Update LibraOS Engine");
      assert.strictEqual(
        bundledOlder.cloud.filter((r) => r.url === "/v1/device/code").length,
        codes,
      );
    }).pipe(Effect.provide(bundledOlder.layer));

    // An Engine that didn't answer may need no update: try again.
    const unanswered = setup({ cloudKey: cloudKeyMade, cloudSetup: { unreachable: true } });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      const gateway = yield* LibraosGateway.LibraosGateway;
      const codes = unanswered.cloud.filter((r) => r.url === "/v1/device/code").length;
      const exit = yield* Effect.exit(gateway.signInStart("cloud"));
      assert.include(failureText(exit), "LibraOS Engine didn't answer. Try again.");
      assert.notInclude(failureText(exit), "Update");
      assert.strictEqual(unanswered.cloud.filter((r) => r.url === "/v1/device/code").length, codes);
    }).pipe(Effect.provide(unanswered.layer));

    // Engine named no Job API (its lookup failed): unknown, never another Job API. Try again.
    const nowhere = setup({ cloudKey: cloudKeyMade, cloudSetup: { setupUrl: null } });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      const gateway = yield* LibraosGateway.LibraosGateway;
      const codes = nowhere.cloud.filter((r) => r.url === "/v1/device/code").length;
      const exit = yield* Effect.exit(gateway.signInStart("cloud"));
      assert.include(failureText(exit), "Try again.");
      assert.notInclude(failureText(exit), "another Job API");
      assert.strictEqual(nowhere.cloud.filter((r) => r.url === "/v1/device/code").length, codes);
      assert.deepStrictEqual(nowhere.installs, []);
    }).pipe(Effect.provide(nowhere.layer));

    // An Engine that answered without `cloud setup` isn't shown older: no update is promised.
    const unoffered = setup({ cloudKey: cloudKeyMade, setupNotOffered: true });
    yield* Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      const gateway = yield* LibraosGateway.LibraosGateway;
      const codes = unoffered.cloud.filter((r) => r.url === "/v1/device/code").length;
      const exit = yield* Effect.exit(gateway.signInStart("cloud"));
      assert.include(failureText(exit), "Run libraos-engine cloud setup in a terminal instead.");
      assert.notInclude(failureText(exit), "Update");
      assert.strictEqual(unoffered.cloud.filter((r) => r.url === "/v1/device/code").length, codes);
    }).pipe(Effect.provide(unoffered.layer));

    const failing = setup({
      cloudKey: cloudKeyMade,
      installFails: (key) => `could not verify ${key}`,
    });
    yield* Effect.gen(function* () {
      // The sign-in's own attempt fails and revokes its key; the button's attempt says why.
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      const exit = yield* signIn("cloud");
      assert.include(failureText(exit), "could not verify [redacted]");
      assert.notInclude(failureText(exit), CLOUD_KEY);
      assert.strictEqual(failing.cloud.filter((r) => r.method === "DELETE").length, 2);
      assert.isTrue((yield* (yield* LibraosGateway.LibraosGateway).status).connected);
    }).pipe(Effect.provide(failing.layer));
  }),
);

const creditsBody = {
  available_usd: 12.34,
  held_usd: 0.5,
  enforced: true,
  amounts_usd: [50, 10, 20],
  credits_url: "https://console.libraos.com/credits?ws=acme",
  plan: { name: "Token Plan Pro", overage: false },
};

it.effect("credits reads Console's balance with the connected key", () => {
  const { cloud, layer } = setup({ credits: { status: 200, body: creditsBody } });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    assert.isNull(yield* gateway.credits);
    assert.lengthOf(cloud, 0);
    yield* gateway.connect(GOOD_KEY);
    assert.deepStrictEqual(yield* gateway.credits, {
      availableUsd: 12.34,
      heldUsd: 0.5,
      enforced: true,
      amountsUsd: [10, 20, 50],
      creditsUrl: "https://console.libraos.com/credits?ws=acme",
      plan: { name: "Token Plan Pro", overage: false },
      route: null,
    });
    assert.deepStrictEqual(cloud.at(-1), {
      method: "GET",
      url: "/v1/credits",
      authorization: `Bearer ${GOOD_KEY}`,
      body: "",
    });
  }).pipe(Effect.provide(layer));
});

it.effect("a Console without the balance endpoint or without credits answers no balance", () =>
  Effect.gen(function* () {
    for (const credits of [
      undefined,
      { status: 501, body: { error: { type: "credits_unavailable", message: "No credits." } } },
    ]) {
      const { layer } = setup(credits === undefined ? {} : { credits });
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* gateway.connect(GOOD_KEY);
        assert.isNull(yield* gateway.credits);
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect(
  "a key without the budget scope fails credits with missing_scope and stays usable",
  () => {
    const { layer } = setup({
      credits: {
        status: 403,
        body: { error: { type: "missing_scope", code: "missing_scope", scope: "budget" } },
      },
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      const error = yield* Effect.flip(gateway.credits);
      assert.strictEqual(error.reason, "missing_scope");
      assert.include(error.message, "can't read usage");
      assert.isNull((yield* gateway.status).refusal);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a key Console refuses fails credits with Console's message", () => {
  const { gatewayState, layer } = setup({
    credits: {
      status: 401,
      body: { error: { type: "invalid_api_key", message: "This API key was revoked." } },
    },
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.connect(GOOD_KEY);
    gatewayState.now = "revoked";
    const error = yield* Effect.flip(gateway.credits);
    assert.strictEqual(error._tag, "LibraosGatewayError");
    assert.strictEqual(
      error.message,
      "LibraOS could not read the balance: This API key was revoked.",
    );
    // A key revoked while the app runs shows as refused without waiting for the next start.
    assert.strictEqual((yield* gateway.status).refusal, "This API key is not valid.");
  }).pipe(Effect.provide(layer));
});

it.effect("plan overage is sent to Console with the connected key, as Run tasks on is", () =>
  Effect.gen(function* () {
    const saved = setup({ accountSettings: { status: 200, body: { plan_overage: true } } });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const before = yield* Effect.flip(gateway.setPlanOverage(true));
      assert.strictEqual(before.message, "Sign in to LibraOS to use credits after the plan limit.");
      yield* gateway.connect(GOOD_KEY);
      assert.deepStrictEqual(yield* gateway.setPlanOverage(true), { planOverage: true });
      assert.deepStrictEqual(saved.cloud.at(-1), {
        method: "PATCH",
        url: "/v1/account/settings",
        authorization: `Bearer ${GOOD_KEY}`,
        body: JSON.stringify({ plan_overage: true }),
      });
    }).pipe(Effect.provide(saved.layer));

    // An older Console without the setting: the app opens Console's page instead.
    const older = setup();
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      assert.deepStrictEqual(yield* gateway.setPlanOverage(true), { unsupported: true });
    }).pipe(Effect.provide(older.layer));

    const member = setup({
      accountSettings: { status: 403, body: { error: { type: "owner_only", message: "No." } } },
    });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      const error = yield* Effect.flip(gateway.setPlanOverage(true));
      assert.include(error.message, "Only your team's owner");
    }).pipe(Effect.provide(member.layer));
  }),
);

it.effect("usage limit resets are read and used with the connected key", () =>
  Effect.gen(function* () {
    const { cloud, layer } = setup({
      planResets: {
        status: 200,
        body: {
          can_use: true,
          available: [{ id: "rg/1", kind: "full", expires_at: "2026-12-27T00:00:00Z" }],
          history: [],
        },
      },
      planResetUse: { status: 200, body: { windows: [] } },
    });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      assert.isNull(yield* gateway.planResets);
      const before = yield* Effect.flip(gateway.usePlanReset("rg/1"));
      assert.strictEqual(before.message, "Sign in to LibraOS to use a reset.");
      yield* gateway.connect(GOOD_KEY);
      assert.deepStrictEqual(yield* gateway.planResets, {
        canUse: true,
        available: [{ id: "rg/1", kind: "full", expiresAt: "2026-12-27T00:00:00Z" }],
        history: [],
      });
      assert.deepStrictEqual(cloud.at(-1), {
        method: "GET",
        url: "/v1/plan/resets",
        authorization: `Bearer ${GOOD_KEY}`,
        body: "",
      });
      assert.deepStrictEqual(yield* gateway.usePlanReset("rg/1"), { used: true });
      assert.deepStrictEqual(cloud.at(-1), {
        method: "POST",
        url: "/v1/plan/resets/rg%2F1/use",
        authorization: `Bearer ${GOOD_KEY}`,
        body: "",
      });
    }).pipe(Effect.provide(layer));

    // An older Console without resets: the app shows none.
    const older = setup();
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      assert.isNull(yield* gateway.planResets);
    }).pipe(Effect.provide(older.layer));

    const refused = setup({
      planResetUse: {
        status: 409,
        body: { error: { type: "month_used_up", message: "Your monthly allowance is used up." } },
      },
    });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      assert.deepStrictEqual(yield* gateway.usePlanReset("rg_1"), { refused: "month_used_up" });
    }).pipe(Effect.provide(refused.layer));
  }),
);

it.effect("checkout returns Stripe's page for the amount chosen", () => {
  const url = "https://checkout.stripe.com/c/pay/cs_test_123";
  const { cloud, layer } = setup({ checkout: { status: 200, body: { url } } });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const before = yield* Effect.flip(gateway.checkout(20));
    assert.strictEqual(before.message, "Connect the LibraOS Gateway to buy credits.");
    yield* gateway.connect(GOOD_KEY);
    assert.deepStrictEqual(yield* gateway.checkout(20), { url });
    assert.deepStrictEqual(cloud.at(-1), {
      method: "POST",
      url: "/v1/credits/checkout",
      authorization: `Bearer ${GOOD_KEY}`,
      body: JSON.stringify({ usd: 20 }),
    });
  }).pipe(Effect.provide(layer));
});

it.effect("checkout refuses an amount Console refuses, and falls back while billing is down", () =>
  Effect.gen(function* () {
    const refused = setup({
      checkout: {
        status: 400,
        body: { error: { type: "invalid_amount", message: "Choose one of the listed amounts." } },
      },
    });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      const error = yield* Effect.flip(gateway.checkout(7));
      assert.strictEqual(
        error.message,
        "LibraOS could not start a checkout: Choose one of the listed amounts.",
      );
    }).pipe(Effect.provide(refused.layer));

    for (const answer of [
      { status: 503, body: { error: { type: "billing_unavailable", message: "Try later." } } },
      { status: 404, body: { error: "not_found" } },
    ]) {
      const { layer } = setup({ checkout: answer });
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* gateway.connect(GOOD_KEY);
        assert.deepStrictEqual(yield* gateway.checkout(20), {
          url: "https://console.libraos.com/credits",
        });
      }).pipe(Effect.provide(layer));
    }

    // Stripe failing is Console's message; the app links the Credits page beside it.
    const stripeDown = setup({
      checkout: {
        status: 502,
        body: { error: { type: "billing_error", message: "Stripe did not answer." } },
      },
    });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      const error = yield* Effect.flip(gateway.checkout(20));
      assert.strictEqual(
        error.message,
        "LibraOS could not start a checkout: Stripe did not answer.",
      );
    }).pipe(Effect.provide(stripeDown.layer));

    // A checkout page that is not https is never handed to the browser.
    const odd = setup({ checkout: { status: 200, body: { url: "javascript:alert(1)" } } });
    yield* Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* gateway.connect(GOOD_KEY);
      const error = yield* Effect.flip(gateway.checkout(20));
      assert.strictEqual(error.message, "LibraOS answered with an unreadable checkout.");
    }).pipe(Effect.provide(odd.layer));
  }),
);

const plansBody = {
  plans: [
    {
      id: "personal",
      name: "Plus",
      price_usd: 9,
      interval: "month",
      summary: "Model use and Cloud Worker time included.",
      allowance_usd: 4.5,
      state: "current",
    },
    {
      id: "pro",
      name: "Pro",
      price_usd: 200,
      interval: "year",
      summary: "More tokens.",
      includes: ["Five times Plus's model use.", 7, "", "Priority Cloud Workers."],
      state: "available",
    },
    {
      id: "team",
      name: "Team",
      price_usd: 50,
      interval: "month",
      summary: "",
      includes: "Shared credit.",
      state: "coming_soon",
    },
    // Unreadable entries are left out; an unknown state shows the plan with nothing to click.
    { id: "odd", name: "Odd", price_usd: "free", interval: "month", state: "available" },
    { id: "later", name: "Later", price_usd: 5, interval: "month", summary: "", state: "beta" },
  ],
  current: "personal",
  manage_url: "https://console.libraos.com/plans?ws=acme",
};

it.effect("plans reads Console's plans with the connected key", () => {
  const { cloud, layer } = setup({ plans: { status: 200, body: plansBody } });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    assert.isNull(yield* gateway.plans);
    assert.lengthOf(cloud, 0);
    yield* gateway.connect(GOOD_KEY);
    assert.deepStrictEqual(yield* gateway.plans, {
      plans: [
        {
          id: "personal",
          name: "Plus",
          priceUsd: 9,
          interval: "month",
          summary: "Model use and Cloud Worker time included.",
          state: "current",
        },
        {
          id: "pro",
          name: "Pro",
          priceUsd: 200,
          interval: "year",
          summary: "More tokens.",
          includes: ["Five times Plus's model use.", "Priority Cloud Workers."],
          state: "available",
        },
        {
          id: "team",
          name: "Team",
          priceUsd: 50,
          interval: "month",
          summary: "",
          state: "coming_soon",
        },
        {
          id: "later",
          name: "Later",
          priceUsd: 5,
          interval: "month",
          summary: "",
          state: "unavailable",
        },
      ],
      current: "personal",
      manageUrl: "https://console.libraos.com/plans?ws=acme",
    });
    assert.deepStrictEqual(cloud.at(-1), {
      method: "GET",
      url: "/v1/plans",
      authorization: `Bearer ${GOOD_KEY}`,
      body: "",
    });
  }).pipe(Effect.provide(layer));
});

it.effect(
  "a Console without plans answers none, and a manage page that is not https falls back",
  () =>
    Effect.gen(function* () {
      for (const plans of [
        undefined,
        { status: 501, body: { error: { type: "plans_unavailable", message: "No plans." } } },
      ]) {
        const { layer } = setup(plans === undefined ? {} : { plans });
        yield* Effect.gen(function* () {
          const gateway = yield* LibraosGateway.LibraosGateway;
          yield* gateway.connect(GOOD_KEY);
          assert.isNull(yield* gateway.plans);
        }).pipe(Effect.provide(layer));
      }

      const odd = setup({
        plans: { status: 200, body: { plans: [], current: null, manage_url: "http://evil.test" } },
      });
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* gateway.connect(GOOD_KEY);
        assert.deepStrictEqual(yield* gateway.plans, {
          plans: [],
          current: null,
          manageUrl: "https://console.libraos.com/credits",
        });
      }).pipe(Effect.provide(odd.layer));
    }),
);

it.effect("a key Console refuses fails plans with Console's message", () => {
  const { layer } = setup({
    plans: {
      status: 401,
      body: { error: { type: "invalid_api_key", message: "This API key was revoked." } },
    },
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.connect(GOOD_KEY);
    const error = yield* Effect.flip(gateway.plans);
    assert.strictEqual(
      error.message,
      "LibraOS could not read the plans: This API key was revoked.",
    );
  }).pipe(Effect.provide(layer));
});

it.effect("planCheckout uses Plus's API id and returns Stripe's page", () => {
  const url = "https://checkout.stripe.com/c/pay/cs_test_plan";
  const { cloud, layer } = setup({ planCheckout: { status: 200, body: { url } } });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const before = yield* Effect.flip(gateway.planCheckout("pro"));
    assert.strictEqual(before.message, "Connect the LibraOS Gateway to choose a plan.");
    yield* gateway.connect(GOOD_KEY);
    assert.deepStrictEqual(yield* gateway.planCheckout("personal"), { url });
    assert.deepStrictEqual(cloud.at(-1), {
      method: "POST",
      url: "/v1/plans/checkout",
      authorization: `Bearer ${GOOD_KEY}`,
      body: JSON.stringify({ plan: "personal" }),
    });
  }).pipe(Effect.provide(layer));
});

it.effect(
  "planCheckout says why Console refused, and falls back while plans or billing are down",
  () =>
    Effect.gen(function* () {
      for (const [answer, message] of [
        [
          {
            status: 409,
            body: { error: { type: "plan_active", message: "You already have Pro." } },
          },
          "LibraOS could not start a checkout: You already have Pro.",
        ],
        [
          { status: 400, body: { error: { type: "invalid_plan", message: "No such plan." } } },
          "LibraOS could not start a checkout: No such plan.",
        ],
        [
          { status: 429, body: { error: { type: "rate_limited", message: "Slow down." } } },
          "LibraOS could not start a checkout: Slow down.",
        ],
        [
          {
            status: 502,
            body: { error: { type: "billing_error", message: "Stripe did not answer." } },
          },
          "LibraOS could not start a checkout: Stripe did not answer.",
        ],
        [
          { status: 200, body: { url: "http://checkout.stripe.com/c/pay/cs_test" } },
          "LibraOS answered with an unreadable checkout.",
        ],
      ] as const) {
        const { layer } = setup({ planCheckout: answer });
        yield* Effect.gen(function* () {
          const gateway = yield* LibraosGateway.LibraosGateway;
          yield* gateway.connect(GOOD_KEY);
          const error = yield* Effect.flip(gateway.planCheckout("pro"));
          assert.strictEqual(error.message, message);
        }).pipe(Effect.provide(layer));
      }

      for (const answer of [
        undefined,
        { status: 503, body: { error: { type: "billing_unavailable", message: "Try later." } } },
      ]) {
        const { layer } = setup(answer === undefined ? {} : { planCheckout: answer });
        yield* Effect.gen(function* () {
          const gateway = yield* LibraosGateway.LibraosGateway;
          yield* gateway.connect(GOOD_KEY);
          assert.deepStrictEqual(yield* gateway.planCheckout("pro"), {
            url: "https://console.libraos.com/credits",
          });
        }).pipe(Effect.provide(layer));
      }
    }),
);

const HOST_TOKEN = "lrh_host_token_never_to_be_seen";
const hostRegistered = {
  status: 201,
  body: { host_id: "h1", host_token: HOST_TOKEN, name: "testhost" },
};
const hostRateLimited = {
  status: 429,
  body: { error: "rate_limited" },
  headers: { "Retry-After": "7" },
};

it.effect("turning on remote access registers this computer with Console's relay", () => {
  const { secrets, cloud, logs, layer } = setup({
    relayHost: { status: 201, body: { host_id: "h1", host_token: HOST_TOKEN, name: "testhost" } },
  });
  return Effect.gen(function* () {
    const exit = yield* signIn("relay");
    assert.isTrue(Exit.isSuccess(exit));
    const register = cloud.find((r) => r.url === "/v1/relay/hosts");
    assert.strictEqual(register?.method, "POST");
    assert.strictEqual(register?.authorization, `Bearer ${SESSION_TOKEN}`);
    // With the key phones check this computer by, and the environment they list and are told of.
    const registered = JSON.parse(register?.body ?? "") as Record<string, string>;
    assert.deepStrictEqual(Object.keys(registered).toSorted(), [
      "device_name",
      "environment_id",
      "environment_key",
      "host_key",
    ]);
    assert.strictEqual(registered.device_name, "testhost");
    assert.strictEqual(registered.environment_id, "env-testhost");
    assert.match(registered.environment_key ?? "", /^-----BEGIN PUBLIC KEY-----/);
    assert.match(registered.host_key ?? "", /^[A-Za-z0-9_-]{43}$/);
    // The relay alone: no Gateway key is made for it.
    assert.isUndefined(cloud.find((r) => r.url === "/v1/gateway-keys"));
    assert.strictEqual(
      new TextDecoder().decode(secrets.get("libraos-relay-host-token")),
      HOST_TOKEN,
    );
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const relayJson = yield* fs.readFileString(
      path.join((yield* ServerConfig.ServerConfig).stateDir, "relay", "relay.json"),
    );
    assert.deepStrictEqual(JSON.parse(relayJson), {
      relayUrl: "https://console.libraos.com",
      hostId: "h1",
      source: "libraos",
    });
    assert.notInclude(logs.join("\n"), HOST_TOKEN);
    assert.notInclude(JSON.stringify(exit), HOST_TOKEN);
  }).pipe(Effect.provide(layer));
});

it.effect("a plan whose computers are used up says so, with its own reason", () => {
  const { secrets, layer } = setup({
    relayHost: {
      status: 409,
      body: { error: "too_many_computers", message: "three computers", plan_needed: "pro" },
    },
  });
  return Effect.gen(function* () {
    const exit = yield* signIn("relay");
    assert.isTrue(Exit.isFailure(exit));
    if (Exit.isFailure(exit)) {
      const error = Cause.squash(exit.cause) as { reason?: string; message?: string };
      assert.strictEqual(error.reason, "too_many_computers");
      assert.include(error.message, "My computers");
      // The Console's own words are not quoted.
      assert.notInclude(error.message, "three computers");
    }
    assert.isFalse(secrets.has("libraos-relay-host-token"));
  }).pipe(Effect.provide(layer));
});

it.effect("a plan without remote access says so, and nothing is kept", () => {
  const { secrets, layer } = setup({
    relayHost: {
      status: 403,
      body: { error: "relay_not_allowed", message: "remote access is not in your plan" },
    },
  });
  return Effect.gen(function* () {
    const exit = yield* signIn("relay");
    assert.isTrue(Exit.isFailure(exit));
    if (Exit.isFailure(exit)) {
      const error = Cause.squash(exit.cause) as { reason?: string; message?: string };
      assert.strictEqual(error.reason, "relay_not_allowed");
      assert.include(error.message, "Plans");
    }
    assert.isFalse(secrets.has("libraos-relay-host-token"));
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    assert.isFalse(
      yield* fs.exists(
        path.join((yield* ServerConfig.ServerConfig).stateDir, "relay", "relay.json"),
      ),
    );
  }).pipe(Effect.provide(layer));
});

it.effect("host registration gives up after three rate-limit retries", () => {
  const { secrets, cloud, layer } = setup({
    relayScript: [{ ...hostRateLimited, headers: { "Retry-After": "0" } }],
  });
  return Effect.gen(function* () {
    assert.include(failureText(yield* signIn("relay")), "HTTP 429");
    assert.lengthOf(
      cloud.filter((request) => request.url === "/v1/relay/hosts"),
      4,
    );
    assert.isFalse(secrets.has("libraos-relay-host-token"));
  }).pipe(Effect.provide(layer));
});

it.effect(
  "signing in turns on remote access, signing out removes it, and one turned off here stays off",
  () => {
    const { secrets, cloud, layer, relayEnabled, relayLimited } = setup({
      cloudKey: cloudKeyMade,
      relayScript: [hostRateLimited, hostRegistered],
    });
    const registrations = () => cloud.filter((r) => r.url === "/v1/relay/hosts").length;
    const text = (name: string) => {
      const value = secrets.get(name);
      return value === undefined ? null : new TextDecoder().decode(value);
    };
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const relayDir = path.join((yield* ServerConfig.ServerConfig).stateDir, "relay");
      const relayJson = path.join(relayDir, "relay.json");

      const first = yield* signIn();
      assert.isTrue(Exit.isSuccess(first) && first.value.connected);
      yield* Deferred.await(relayLimited);
      yield* TestClock.adjust("6 seconds");
      assert.strictEqual(registrations(), 1);
      assert.isFalse(yield* fs.exists(relayJson));
      yield* TestClock.adjust("1 second");
      yield* Deferred.await(relayEnabled);
      assert.strictEqual(registrations(), 2);
      assert.isTrue(yield* fs.exists(relayJson));
      // The server tells the account's phones what its agents do, through the Console.
      assert.strictEqual(text("cloud-relay-url"), "https://console.libraos.com");
      assert.strictEqual(text("cloud-relay-environment-credential"), HOST_TOKEN);
      assert.strictEqual(text("cloud-publish-agent-activity"), "true");

      // A phone the account let in, and one paired with a code here.
      yield* fs.writeFileString(
        path.join(relayDir, "devices.json"),
        JSON.stringify([
          { deviceId: "d-account", publicKey: "k1", label: "Phone", addedAt: "t", kind: "account" },
          { deviceId: "d-paired", publicKey: "k2", label: "Tablet", addedAt: "t" },
        ]),
      );
      yield* gateway.disconnect;
      assert.isFalse(yield* fs.exists(relayJson));
      assert.isNull(text("libraos-relay-host-token"));
      assert.isNull(text("cloud-relay-environment-credential"));
      assert.isNull(text("cloud-publish-agent-activity"));
      const kept = JSON.parse(
        yield* fs.readFileString(path.join(relayDir, "devices.json")),
      ) as ReadonlyArray<{ deviceId: string }>;
      assert.deepStrictEqual(
        kept.map((device) => device.deviceId),
        ["d-paired"],
      );

      // Turned off on this computer: the next sign-in stands, and does not turn it on.
      yield* fs.writeFileString(path.join(relayDir, "preferences.json"), '{"off":true}');
      const second = yield* signIn();
      assert.isTrue(Exit.isSuccess(second) && second.value.connected);
      yield* TestClock.adjust("30 seconds");
      assert.strictEqual(registrations(), 2);
      assert.isFalse(yield* fs.exists(relayJson));
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "signing out stops rate-limited host registration and unused cloud-key revocation",
  () => {
    const { secrets, cloud, layer, relayLimited, cloudDeleteLimited } = setup({
      relayScript: [hostRateLimited, hostRegistered],
      cloudKey: cloudKeyMade,
      installFails: () => "Cloud Workers key was not accepted.",
      cloudDeleteScript: [
        { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "7" } },
        { status: 204, body: null },
      ],
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      assert.isTrue(Exit.isSuccess(yield* signIn()));
      yield* Deferred.await(relayLimited);
      yield* Deferred.await(cloudDeleteLimited);
      assert.isFalse((yield* gateway.disconnect).connected);
      yield* TestClock.adjust("30 seconds");
      assert.lengthOf(
        cloud.filter((r) => r.url === "/v1/relay/hosts"),
        1,
      );
      assert.lengthOf(
        cloud.filter((r) => r.url === "/v1/cloud-keys/ck_1"),
        1,
      );
      assert.isFalse(secrets.has("libraos-relay-host-token"));
    }).pipe(Effect.provide(layer));
  },
);

it.effect("remote access is refused before the browser opens while another relay is in use", () => {
  const { cloud, layer } = setup();
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join((yield* ServerConfig.ServerConfig).stateDir, "relay");
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(
      path.join(dir, "relay.json"),
      JSON.stringify({ relayUrl: "https://gateway.example", token: "t", hostId: "h" }),
    );
    const gateway = yield* LibraosGateway.LibraosGateway;
    const exit = yield* Effect.exit(gateway.signInStart("relay"));
    assert.include(failureText(exit), "https://gateway.example");
    assert.isUndefined(cloud.find((r) => r.url === "/v1/device/code"));
  }).pipe(Effect.provide(layer));
});

it.effect(
  "remote access is refused before the browser opens when the policy keeps clients local",
  () => {
    const { cloud, secrets, layer } = setup({
      relayHost: { status: 201, body: { host_id: "h1", host_token: HOST_TOKEN } },
      policy: {
        schemaVersion: 1,
        organization: "Example Corp",
        limits: { clients: ["desktop", "local-browser"] },
      },
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const exit = yield* Effect.exit(gateway.signInStart("relay"));
      assert.include(
        failureText(exit),
        "Example Corp's policy does not allow remote clients, so this computer cannot turn on remote access through LibraOS.",
      );
      assert.deepStrictEqual(cloud, []);
      assert.isFalse(secrets.has("libraos-relay-host-token"));
    }).pipe(Effect.provide(layer));
  },
);

const DEV_CONSOLE = "http://127.0.0.1:8080";
const DEV_GATEWAY = "http://localhost:8900";

it.effect(
  "a development run's Console and Gateway take the sign-in, the keys, the relay and the balance",
  () => {
    const { cloud, origins, logs, runs, layer } = setup({
      env: {
        LIBRAOS_DEV_CONSOLE_ORIGIN: `${DEV_CONSOLE}/`,
        LIBRAOS_DEV_GATEWAY_ORIGIN: DEV_GATEWAY,
      },
      consoleOrigin: DEV_CONSOLE,
      relayHost: { status: 201, body: { host_id: "h1", host_token: HOST_TOKEN } },
      credits: { status: 200, body: { available_usd: 3, credits_url: `${DEV_CONSOLE}/credits` } },
      checkout: { status: 503, body: {} },
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      // A local Console's own http:// sign-in page is the one the browser opens.
      const started = yield* gateway.signInStart("relay");
      assert.strictEqual(
        started.verificationUriComplete,
        `${DEV_CONSOLE}/device?user_code=ABCD-EFGH`,
      );
      const wait = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("5 seconds");
      assert.isTrue(Exit.isSuccess(yield* Effect.exit(Fiber.join(wait))));
      assert.isTrue(Exit.isSuccess(yield* signIn("connect")));

      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const config = JSON.parse(
        yield* fs.readFileString(
          path.join((yield* ServerConfig.ServerConfig).stateDir, "relay", "relay.json"),
        ),
      ) as { relayUrl: string };
      assert.strictEqual(config.relayUrl, DEV_CONSOLE);
      // The relay host's sockets go where relay.json says.
      assert.strictEqual(
        relayEndpoint(config.relayUrl, "/relay/v1/host", true),
        "ws://127.0.0.1:8080/relay/v1/host",
      );
      const credits = yield* gateway.credits;
      assert.strictEqual(libraosOwnerCredits(credits)?.creditsUrl, `${DEV_CONSOLE}/credits`);
      assert.deepStrictEqual(yield* gateway.checkout(10), { url: `${DEV_CONSOLE}/credits` });

      assert.includeMembers(
        cloud.map((r) => r.url),
        [
          "/v1/device/code",
          "/v1/device/token",
          "/v1/relay/hosts",
          "/v1/gateway-keys",
          "/v1/credits",
        ],
      );
      // Nothing of a development sign-in reaches LibraOS's own hosts, the Gateway included.
      assert.isEmpty(origins.filter((origin) => origin.endsWith("libraos.com")));
      assert.include(origins, DEV_GATEWAY);
      assert.include(logs.join("\n"), `uses ${DEV_CONSOLE}`);
      assert.include(logs.join("\n"), `uses ${DEV_GATEWAY}`);
      // agentd's workers and the Gateway agents send to the development Gateway too.
      const init = runs.find((run) => run.args.includes("--model-key"));
      assert.includeMembers([...(init?.args ?? [])], ["--model-base", DEV_GATEWAY]);
      const instances = (yield* (yield* ServerSettingsService).getSettings).providerInstances;
      assert.strictEqual(
        instances[GATEWAY_INSTANCE_IDS.claude]?.environment?.find(
          (variable) => variable.name === "ANTHROPIC_BASE_URL",
        )?.value,
        DEV_GATEWAY,
      );
      assert.include(
        String(
          (instances[GATEWAY_INSTANCE_IDS.codex]?.config as { launchArgs?: string } | undefined)
            ?.launchArgs,
        ),
        `${DEV_GATEWAY}/v1`,
      );
      assert.notInclude(logs.join("\n"), SESSION_TOKEN);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a development Console without a development Gateway stops the server", () => {
  const { origins, layer } = setup({ env: { LIBRAOS_DEV_CONSOLE_ORIGIN: DEV_CONSOLE } });
  return Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.provide(Effect.service(LibraosGateway.LibraosGateway), layer),
    );
    assert.include(
      failureText(exit),
      "LIBRAOS_DEV_CONSOLE_ORIGIN is set but LIBRAOS_DEV_GATEWAY_ORIGIN is not",
    );
    assert.deepStrictEqual(origins, []);
  });
});

it.effect("a development Console origin on plain http off this machine stops the server", () => {
  const { origins, layer } = setup({
    env: { LIBRAOS_DEV_CONSOLE_ORIGIN: "http://192.168.1.20:8080" },
  });
  return Effect.gen(function* () {
    const exit = yield* Effect.exit(
      Effect.provide(Effect.service(LibraosGateway.LibraosGateway), layer),
    );
    assert.isTrue(Exit.isFailure(exit));
    assert.include(
      failureText(exit),
      'LIBRAOS_DEV_CONSOLE_ORIGIN: "http://192.168.1.20:8080" must use https://',
    );
    assert.deepStrictEqual(origins, []);
  });
});

it.effect("switching a team connects the key Console makes for it in place of this one", () => {
  const acme = {
    account_id: "acc_acme",
    name: "Acme",
    role: "observer",
    kind: "viewer",
    billing_only: false,
    can_use_models: false,
    plan: "Team",
    status: "ok",
  };
  const { secrets, cloud, layer } = setup({
    teams: (path, method) =>
      path === "/v1/me/switch" && method === "POST"
        ? Response.json({
            key: GOOD_KEY,
            key_id: "key_2",
            hint: "lk_…6789",
            name: "LibraOS Next on testhost",
            account: acme,
          })
        : path === "/v1/me/accounts"
          ? Response.json([{ ...acme, current: true }])
          : undefined,
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.signInStart("connect");
    const wait = yield* Effect.forkChild(gateway.signInWait);
    yield* TestClock.adjust("5 seconds");
    yield* Fiber.join(wait);

    const switched = yield* gateway.switchTeam("acc_acme");
    assert.deepStrictEqual(switched.account, {
      accountId: "acc_acme",
      name: "Acme",
      role: "viewer",
      group: "viewer",
      billingOnly: false,
      canUseModels: false,
      plan: "Team",
      status: "ok",
      current: true,
    });
    const asked = cloud.find((r) => r.url === "/v1/me/switch");
    assert.strictEqual(asked?.authorization, `Bearer ${SIGNED_IN_KEY}`);
    assert.deepStrictEqual(JSON.parse(asked?.body ?? ""), { account_id: "acc_acme" });
    assert.strictEqual(new TextDecoder().decode(secrets.get("libraos-gateway-key")), GOOD_KEY);
    const status = yield* gateway.status;
    // Named as the account the sign-in was for, so only the id says that it is another one.
    assert.deepStrictEqual(status.account, {
      email: "jo@example.com",
      workspace: "Acme",
      accountId: "acc_acme",
    });
    assert.strictEqual((yield* gateway.teamAccounts)?.accounts[0]?.name, "Acme");
    assert.strictEqual(cloud.at(-1)?.authorization, `Bearer ${GOOD_KEY}`);
  }).pipe(Effect.provide(layer));
});

it.effect("a Console without the team API reads as no teams, and a refusal keeps its code", () => {
  const { layer } = setup({
    teams: (path, method) =>
      path === "/v1/me/switch" && method === "POST"
        ? Response.json(
            { code: "not_in_team", message: "You are not in that team.", action: "" },
            { status: 403 },
          )
        : undefined,
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.connect(GOOD_KEY);
    assert.isNull(yield* gateway.teamAccounts);
    assert.isNull(yield* gateway.teamsSummary);
    assert.isNull(yield* gateway.team);
    const refused = yield* Effect.flip(gateway.switchTeam("acc_other"));
    assert.strictEqual(refused.code, "not_in_team");
    assert.strictEqual(refused.message, "You are not in that team.");
  }).pipe(Effect.provide(layer));
});

const HOUR = 3_600_000;
const isoAt = (at: number) => DateTime.formatIso(DateTime.makeUnsafe(at));

/** Console and the company gateway for a person of an Enterprise team (libraos/cloud#937). */
function companyConsole() {
  const console = {
    /** Console's own clock, which needn't agree with this computer's. */
    time: Date.parse("2026-12-22T00:00:00Z"),
    onGateway: true,
    issuesKeys: true,
    made: 0,
    /** The one live key of this sign-in. */
    live: null as { readonly id: string; readonly made: number; readonly ends: number } | null,
    /** The person only views the team, on every account. */
    viewer: false,
    /** What the key routes answer instead. */
    refuses: null as { readonly status: number; readonly error: string } | null,
    retryAfter: "" as string,
    creditsFail: false,
    /** Runs once a new key is made, before the answer with it is out. */
    whileAnswering: Effect.void as Effect.Effect<unknown>,
    /** The gateway's list of the person's workspaces. */
    workspaces: [] as Array<{ name: string; state: string; saved_reason: string }>,
  };
  const keyAnswer = (path: string, body: string) => {
    const headers = { date: isoAt(console.time) };
    if (console.viewer)
      return Response.json({ code: "viewer_read_only", message: "Refused." }, { status: 403 });
    if (console.refuses !== null)
      return Response.json(
        { error: console.refuses.error, message: "Refused." },
        {
          status: console.refuses.status,
          headers: { ...headers, "retry-after": console.retryAfter },
        },
      );
    const { live, time } = console;
    const longest = (made: number) => made + 30 * 24 * HOUR;
    if (path.endsWith("/renew")) {
      const asked = (JSON.parse(body) as { key_id?: string }).key_id;
      if (live === null || asked !== live.id || time >= live.ends || time >= longest(live.made))
        return Response.json({ error: "key_ended", message: "Ended." }, { status: 409, headers });
      const ends = Math.min(time + 24 * HOUR, longest(live.made));
      console.live = { ...live, ends };
      return Response.json({ key_id: live.id, expires_at: isoAt(ends) }, { headers });
    }
    assert.deepStrictEqual(JSON.parse(body), {});
    console.made += 1;
    const id = String(100 + console.made);
    console.live = { id, made: time, ends: time + 24 * HOUR };
    return Response.json(
      {
        key_id: id,
        url: `${COMPANY_GATEWAY}/v1`,
        key: `${COMPANY_KEY}_${id}`,
        expires_at: isoAt(console.live.ends),
        workspace_limits: { per_day: 50, per_month: 400 },
      },
      { headers },
    );
  };
  const answer = (path: string, method: string, body: string) => {
    if (path === "/v1/me/switch" && method === "POST") {
      const own = (JSON.parse(body) as { account_id?: string }).account_id === "tenant-acme";
      return Response.json({
        key: GOOD_KEY,
        key_id: "key_2",
        hint: "lk_…6789",
        name: "LibraOS Next on testhost",
        account: {
          account_id: own ? "tenant-acme" : "acc_other",
          // As its accounts page words it, which needn't be how the sign-in did.
          name: own ? "Acme Inc" : "Other team",
          role: console.viewer ? "viewer" : "member",
          kind: console.viewer ? "viewer" : "member",
          billing_only: false,
          can_use_models: !console.viewer,
          plan: "Team",
          status: "ok",
        },
      });
    }
    if (path === "/v1/plans") return Response.json({ member: true, enterprise: true });
    if (path === "/v1/credits")
      return console.creditsFail
        ? Response.json({ error: "unavailable" }, { status: 503 })
        : Response.json({
            member: true,
            admin: { name: null, email: null },
            plan: { name: "Enterprise", member_limit: null },
            ...(console.onGateway
              ? {
                  gateway: {
                    url: COMPANY_GATEWAY,
                    message: "Model use for your team is on your company gateway.",
                    ...(console.issuesKeys
                      ? { issues_keys: true, workspace_limits: { per_day: 50, per_month: 400 } }
                      : {}),
                  },
                }
              : {}),
          });
    return path.startsWith("/v1/enterprise-gateway-key") && method === "POST"
      ? keyAnswer(path, body)
      : undefined;
  };
  const gateway = (path: string, key: string | undefined) =>
    path === "/workspaces/v1/workspaces" && key === `${COMPANY_KEY}_${console.live?.id}`
      ? Response.json({ workspaces: console.workspaces })
      : Response.json({ error: { code: "key_expired" } }, { status: 401 });
  /** Both clocks go on together. */
  const pass = (hours: number) =>
    Effect.suspend(() => {
      console.time += hours * HOUR;
      return TestClock.adjust(hours * HOUR);
    });
  /** True of a key it made that has ended. */
  const ended = (key: string) =>
    key.startsWith(COMPANY_KEY) &&
    (console.live === null ||
      key !== `${COMPANY_KEY}_${console.live.id}` ||
      console.time >= console.live.ends);
  return Object.assign(console, { answer, gateway, pass, ended });
}

const companySetup = (
  engine = engineGateway(),
  more: Omit<NonNullable<Parameters<typeof setup>[0]>, "teams" | "engine" | "company"> = {},
) => {
  const console = companyConsole();
  engine.keyRefused = console.ended;
  return {
    engine,
    console,
    ...setup({ ...more, engine, teams: console.answer, company: console.gateway }),
  };
};

/** Where the credits answer says the company gateway stands on this computer. */
const companyGateway = Effect.gen(function* () {
  const { gateway } = (yield* (yield* LibraosGateway.LibraosGateway).credits) ?? {};
  const setUp = gateway?.needsSignIn === true ? ("needs a sign-in" as const) : gateway?.setUp;
  return { setUp, limits: gateway?.workspaceLimits };
});
const HERE = { setUp: "here" as const, limits: { perDay: 50, perMonth: 400 } };
const NOT_HERE = { setUp: undefined, limits: undefined };
/** This computer's own sign-in is another account's than the one connected. */
const NEEDS_SIGN_IN = { ...HERE, setUp: "needs a sign-in" as const };
/** The key requests Console got, as `new` or the id renewed. */
const keyRequests = (cloud: ReadonlyArray<CloudRequest>) =>
  cloud.flatMap(({ url, body }) =>
    url.startsWith("/v1/enterprise-gateway-key")
      ? [(JSON.parse(body) as { key_id?: string }).key_id ?? "new"]
      : [],
  );

it.effect(
  "signing in sets the company gateway's key in Engine, and nowhere else (core#2155)",
  () => {
    const { engine, cloud, logs, secrets, layer } = companySetup();
    return Effect.gen(function* () {
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
      assert.deepStrictEqual(engine.held, { url: COMPANY_GATEWAY, key: `${COMPANY_KEY}_101` });
      const asked = cloud.filter((r) => r.url === "/v1/enterprise-gateway-key");
      assert.deepStrictEqual(
        asked.map((r) => r.authorization),
        [`Bearer ${SESSION_TOKEN}`],
      );
      // Read again, it is neither asked for nor set again.
      assert.deepStrictEqual(yield* companyGateway, HERE);
      assert.deepStrictEqual(keyRequests(cloud), ["new"]);
      assert.deepStrictEqual(engine.told, [`set ${COMPANY_GATEWAY}`]);

      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      const record = yield* fs.readFileString(
        path.join(stateDir, "agentd", "company-gateway.json"),
      );
      const { endsAt, ...rest } = JSON.parse(record);
      assert.isNumber(endsAt);
      assert.deepStrictEqual(rest, {
        origin: COMPANY_GATEWAY,
        keyId: "101",
        account: { email: "jo@example.com", workspace: "Acme", tenantId: "tenant-acme" },
        state: "set",
        change: "cfg-1",
      });
      const credits = yield* (yield* LibraosGateway.LibraosGateway).credits;
      const kept = [...secrets.values()].map((value) => new TextDecoder().decode(value));
      for (const text of [record, JSON.stringify(credits), ...logs, ...kept])
        assert.notInclude(text, COMPANY_KEY);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a credits read while the sign-in is still being kept says the gateway is on its way",
  () => {
    const seen: Array<unknown> = [];
    let read: Effect.Effect<unknown> = Effect.void;
    const { layer } = companySetup(undefined, { onUpsert: () => Effect.suspend(() => read) });
    return Effect.gen(function* () {
      const context = yield* Effect.context<LibraosGateway.LibraosGateway>();
      read = companyGateway.pipe(
        Effect.tap((at) => Effect.sync(() => seen.push(at.setUp))),
        Effect.provideContext(context),
        Effect.ignore,
      );
      yield* signIn();
      assert.isNotEmpty(seen);
      assert.deepStrictEqual([...new Set(seen)], ["pending"]);
      assert.deepStrictEqual(yield* companyGateway, HERE);
    }).pipe(Effect.provide(layer));
  },
);

/** The key's own rules over the same Console and Engine, with each look made by the test. */
const companyKey = Effect.fn(function* (
  console: ReturnType<typeof companyConsole>,
  engine: ReturnType<typeof engineGateway>,
) {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const asked: string[] = [];
  engine.keyRefused = console.ended;
  const company = yield* makeCompanyGatewayKey({
    file: companyKeyFile(yield* Path.Path, stateDir),
    account: Effect.succeed({ email: "jo@example.com", workspace: "Acme", tenantId: "t" }),
    revision: Effect.succeed(1),
    held: engine.bridge.workspaceGatewayHeld,
    changed: engine.bridge.workspaceGatewayChange,
    change: engine.bridge.workspaceGatewayKey,
    signIn: Effect.succeed("ready"),
    ask: (renew) =>
      Effect.gen(function* () {
        asked.push(renew ?? "new");
        const response = console.answer(
          `/v1/enterprise-gateway-key${renew === null ? "" : "/renew"}`,
          "POST",
          JSON.stringify(renew === null ? {} : { key_id: renew }),
        );
        if (response === undefined) return yield* Effect.die("not a key route");
        if (renew === null) yield* console.whileAnswering;
        return readCompanyKeyAnswer(
          {
            status: response.status,
            body: yield* Effect.promise(() => response.json()),
            retryAfter: response.headers.get("retry-after") ?? undefined,
            date: response.headers.get("date") ?? undefined,
          },
          yield* Clock.currentTimeMillis,
        );
      }),
    given: () => Effect.void,
  });
  return {
    ...company,
    asked,
    see: company.follow({ said: { workspaceLimits: HERE.limits }, revision: 1 }),
    stands: company.setUp(HERE.limits).pipe(Effect.map(({ setUp }) => setUp)),
    /** The app runs on for that long, with a look every four minutes: no sleep is in between. */
    runs: (hours: number) =>
      Effect.repeat(console.pass(1 / 15).pipe(Effect.andThen(company.look)), {
        times: hours * 15 - 1,
      }),
  };
});
const companyKeyLayer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-company-key-" }).pipe(
  Layer.provideMerge(NodeServices.layer),
);

it.effect("the key is renewed at half its life, with nothing changed in Engine", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    yield* company.runs(11);
    assert.deepStrictEqual(company.asked, ["new"]);
    yield* company.runs(36);
    assert.deepStrictEqual(company.asked, ["new", "101", "101", "101"]);
    assert.strictEqual(yield* company.stands, "here");
    // A start, over the same state directory, renews it whatever time it has left.
    const restarted = yield* companyKey(console, engine);
    yield* restarted.look;
    assert.deepStrictEqual(restarted.asked, ["101"]);
    assert.deepStrictEqual(engine.told, [`set ${COMPANY_GATEWAY}`]);
    // Once the gateway is the person's own, theirs stays and ours is renewed no more.
    const own = { url: COMPANY_GATEWAY, key: "own-key" };
    yield* restarted.byPerson({ action: "set", ...own });
    yield* restarted.runs(13);
    assert.deepStrictEqual(restarted.asked, ["101"]);
    assert.deepStrictEqual(engine.held, own);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("the first look after the computer slept renews the key, whatever time it has left", () =>
  Effect.gen(function* () {
    const console = companyConsole();
    const company = yield* companyKey(console, engineGateway());
    yield* company.see;
    yield* company.runs(1);
    assert.deepStrictEqual(company.asked, ["new"]);
    yield* console.pass(2);
    yield* company.look;
    assert.deepStrictEqual(company.asked, ["new", "101"]);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a key that ended while LibraOS couldn't be reached is replaced once it can", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    console.refuses = { status: 503, error: "gateway_unavailable" };
    yield* company.runs(25);
    assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_101`);
    assert.strictEqual(yield* company.stands, "pending");
    console.refuses = null;
    yield* company.runs(1);
    assert.deepStrictEqual(company.asked.slice(-2), ["101", "new"]);
    assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_102`);
    assert.strictEqual(yield* company.stands, "here");
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a key at its longest life is replaced while it still works", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    for (let day = 0; day < 31; day += 1) {
      yield* company.runs(24);
      assert.isAbove(console.live?.ends ?? 0, console.time);
      assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_${console.live?.id}`);
    }
    assert.strictEqual(console.made, 2);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a renewal removes the key only on Console's word that there is none", () =>
  Effect.gen(function* () {
    for (const [status, error, gone] of [
      [401, "unauthorized", false],
      [403, "forbidden", false],
      [409, "conflict", false],
      [429, "rate_limited", false],
      [503, "gateway_unavailable", false],
      [409, "not_on_gateway", true],
      [403, "gateway_account_disabled", true],
    ] as const) {
      const [console, engine] = [companyConsole(), engineGateway()];
      const company = yield* companyKey(console, engine);
      yield* company.see;
      console.refuses = { status, error };
      yield* company.runs(13);
      assert.strictEqual(engine.held?.key, gone ? undefined : `${COMPANY_KEY}_101`, error);
      assert.strictEqual(yield* company.stands, gone ? undefined : "here", error);
      yield* company.byPerson({ action: "clear" });
      yield* (yield* FileSystem.FileSystem).remove(
        companyKeyFile(yield* Path.Path, (yield* ServerConfig.ServerConfig).stateDir),
        { force: true },
      );
    }
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("LibraOS isn't asked again for the key before the time it names", () =>
  Effect.gen(function* () {
    const console = companyConsole();
    console.refuses = { status: 503, error: "gateway_unavailable" };
    console.retryAfter = "300";
    const company = yield* companyKey(console, engineGateway());
    for (let i = 0; i < 4; i += 1) yield* company.see;
    yield* TestClock.adjust("4 minutes");
    yield* company.see;
    assert.deepStrictEqual(company.asked, ["new"]);
    assert.strictEqual(yield* company.stands, "pending");
    console.refuses = null;
    yield* TestClock.adjust("1 minute");
    yield* company.see;
    assert.strictEqual(yield* company.stands, "here");
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a new key names the workspaces its gateway closed when the one before it ended", () => {
  const { console, layer } = companySetup();
  console.workspaces = [
    { name: "cloud", state: "saved", saved_reason: "entitlement_closed" },
    { name: "idle", state: "saved", saved_reason: "idle" },
    { name: "gone", state: "removed", saved_reason: "entitlement_closed" },
  ];
  return Effect.gen(function* () {
    yield* signIn();
    const { closedWorkspaces } = yield* LibraosGateway.LibraosGateway;
    assert.deepStrictEqual(yield* closedWorkspaces, ["cloud"]);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "each new company key is named once, and the same one read again isn't (core#2209)",
  () => {
    const { layer } = companySetup();
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const next = gateway.newCompanyKey.pipe(Effect.timeoutOption("1 minute"));
      yield* signIn();
      assert.strictEqual(yield* gateway.newCompanyKey, COMPANY_GATEWAY);
      assert.deepStrictEqual(yield* companyGateway, HERE);
      const none = yield* Effect.forkChild(next);
      yield* TestClock.adjust("1 minute");
      assert.isTrue(Option.isNone(yield* Fiber.join(none)));
      yield* gateway.disconnect;
      yield* signIn();
      assert.strictEqual(yield* gateway.newCompanyKey, COMPANY_GATEWAY);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a gateway key the person set themselves is never replaced or removed", () => {
  const own = { url: "https://own.example.com", key: "own-key" };
  const { engine, cloud, layer } = companySetup(engineGateway(own));
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    yield* gateway.disconnect;
    assert.deepStrictEqual(keyRequests(cloud), []);
    assert.deepStrictEqual(engine.told, []);
    assert.deepStrictEqual(engine.held, own);
  }).pipe(Effect.provide(layer));
});

/** The person's own key for the company gateway's very address, set with Engine in a terminal. */
const OWN_THERE = { url: COMPANY_GATEWAY, key: "own-key" };

it.effect("signing out leaves a key the person set in Engine for the same gateway", () =>
  Effect.gen(function* () {
    for (const change of [
      () => {},
      // Engine says nothing of who set a key its gateway refuses, nor of one it doesn't open on.
      (engine: ReturnType<typeof engineGateway>) => (engine.keyRefused = () => true),
      (engine: ReturnType<typeof engineGateway>) => (engine.cloudOnly = true),
      (engine: ReturnType<typeof engineGateway>) => {
        engine.cloudOnly = true;
        engine.showsHistory = false;
      },
    ]) {
      const { engine, layer } = companySetup();
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* signIn();
        assert.deepStrictEqual(yield* companyGateway, HERE);
        yield* engine.bridge.workspaceGatewayKey({ action: "set", ...OWN_THERE });
        change(engine);
        yield* gateway.disconnect;
        yield* TestClock.adjust("2 minutes");
        assert.deepStrictEqual(engine.held, OWN_THERE);
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("a key the person saves in Engine while the company's is being removed is kept", () =>
  Effect.gen(function* () {
    const elsewhere = { url: "https://own.example.com", key: "own-key" };
    // Whether Engine shows its settings history when it takes the company's key, and at the removal.
    for (const [atSetUp, atRemoval] of [
      [true, true],
      [false, true],
      [true, false],
      [false, false],
    ] as const)
      for (const by of ["sign-out", "credits"])
        for (const own of [elsewhere, OWN_THERE, null]) {
          const { engine, console, layer } = companySetup();
          engine.showsHistory = atSetUp;
          yield* Effect.gen(function* () {
            const gateway = yield* LibraosGateway.LibraosGateway;
            yield* signIn();
            assert.deepStrictEqual(yield* companyGateway, HERE);
            engine.showsHistory = atRemoval;
            // Engine answers with what it held before theirs.
            if (own !== null)
              engine.whileAnswering = Effect.suspend(() => {
                engine.whileAnswering = Effect.void;
                return engine.bridge.workspaceGatewayKey({ action: "set", ...own });
              }).pipe(Effect.orDie);
            console.onGateway = false;
            yield* by === "sign-out" ? gateway.disconnect : companyGateway;
            yield* TestClock.adjust("2 minutes");
            const seen = JSON.stringify({ atSetUp, atRemoval, by });
            assert.deepStrictEqual(engine.held, own, seen);
            assert.strictEqual(engine.told.includes("clear"), own === null, seen);
          }).pipe(Effect.provide(layer));
        }
  }),
);

it.effect("signing out leaves a key Engine is saving, which its history names first", () => {
  const { engine, layer } = companySetup();
  engine.showsHistory = false;
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, HERE);
    engine.showsHistory = true;
    engine.changes += 1;
    engine.changedTo = "https://own.example.com";
    yield* gateway.disconnect;
    assert.deepStrictEqual(engine.told, [`set ${COMPANY_GATEWAY}`]);
  }).pipe(Effect.provide(layer));
});

/** Engine's own commands, over the settings file and history it would keep. */
function engineCommands() {
  const settings = {
    url: null as string | null,
    account: false,
    /** Its gateway refuses the key, so Engine doesn't say whose it is. */
    refused: false,
    history: [] as Array<{
      id: string;
      key: string;
      new_value: string;
      state: string;
      created?: string;
    }>,
    /** Runs before each command, by its name; one it answers with false fails. */
    before: (_command: string): Effect.Effect<unknown> => Effect.void,
    /** Runs once Engine has read which key it holds, before that answer is out. */
    whileAnswering: Effect.void as Effect.Effect<unknown>,
  };
  const run = (command: string, args: ReadonlyArray<string>) => {
    const { url, account, refused, history } = settings;
    if (command === "config history") return history;
    if (command === "config get")
      return { "gateway.url": url, "gateway.key_file": url === null ? "" : "configured" };
    if (command === "workspace defaults") {
      const state = url === null || refused ? "none" : account ? "account" : "key_file";
      return { credential: { state, gateway: url } };
    }
    assert.strictEqual(command, "workspace credential");
    settings.url = args[2] === "set" ? args[args.indexOf("--url") + 1]! : null;
    settings.account = args.includes("--account");
    history.unshift({
      id: `cfg-${history.length + 1}`,
      key: "gateway.url",
      new_value: settings.url === null ? "(cleared)" : `${settings.url}/v1 (key changed)`,
      state: "applied",
    });
    return {};
  };
  const commands = makeWorkspaces({
    binary: Effect.succeed("engine"),
    runProcess: ({ args }) => {
      const command = args.slice(0, 2).join(" ");
      return Effect.suspend(() => settings.before(command)).pipe(
        Effect.map((goes) => (goes === false ? null : run(command, args))),
        Effect.tap(() => (args[1] === "defaults" ? settings.whileAnswering : Effect.void)),
        Effect.map((answer) => ({
          code: ChildProcessSpawner.ExitCode(answer === null ? 1 : 0),
          stdout: answer === null ? "" : JSON.stringify(answer),
          stderr: "",
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        })),
      );
    },
  });
  const engine = engineGateway();
  Object.assign(engine.bridge, {
    workspaceGatewayHeld: commands.gatewayHeld,
    workspaceGatewayChange: commands.gatewayChange,
    workspaceGatewayKey: commands.gatewayKey,
  });
  return Object.assign(settings, {
    layer: companySetup(engine).layer,
    /** The person's own key, saved in a terminal. */
    save: (url: string) =>
      commands.gatewayKey({ action: "set", url, key: "own-key" }).pipe(Effect.orDie),
    /** The same, which Engine has named in its history but not made yet: the answer makes it. */
    startSave: (url: string) =>
      Clock.currentTimeMillis.pipe(
        Effect.map((now) => {
          const change = {
            id: `cfg-${settings.history.length + 1}`,
            key: "gateway.url",
            new_value: `${url}/v1 (key changed)`,
            state: "pending",
            created: isoAt(now),
          };
          settings.history.unshift(change);
          return () => {
            Object.assign(settings, { url, account: false });
            change.state = "applied";
          };
        }),
      ),
  });
}

it.effect("signing out keeps a newer personal key when Engine's history failed once before", () =>
  Effect.gen(function* () {
    const own = "https://own.example.com";
    for (const failsOnce of [true, false]) {
      const engine = engineCommands();
      let fails = failsOnce;
      engine.before = (command) =>
        Effect.sync(() => {
          if (command !== "config history" || engine.history.length === 0 || !fails) return true;
          return (fails = false);
        });
      yield* Effect.gen(function* () {
        yield* signIn();
        assert.deepStrictEqual(yield* companyGateway, HERE);
        assert.isFalse(fails);
        engine.whileAnswering = Effect.suspend(() => {
          engine.whileAnswering = Effect.void;
          return engine.save(own);
        });
        yield* (yield* LibraosGateway.LibraosGateway).disconnect;
        assert.strictEqual(engine.url, own);
        assert.lengthOf(engine.history, 2);
      }).pipe(Effect.provide(engine.layer));
    }
  }),
);

it.effect("signing out keeps a personal key saved right after the company's was set", () =>
  Effect.gen(function* () {
    // The company gateway's own address, another one, and no such save.
    for (const own of [COMPANY_GATEWAY, "https://own.example.com", null])
      for (const refused of [true, false]) {
        const engine = engineCommands();
        let saved = own === null;
        // Engine has taken the company's key; its history is read after theirs.
        engine.before = (command) =>
          Effect.suspend(() => {
            if (command !== "config history" || engine.history.length === 0 || saved)
              return Effect.void;
            saved = true;
            return engine.save(own!);
          });
        yield* Effect.gen(function* () {
          yield* signIn();
          yield* companyGateway;
          assert.isTrue(saved);
          yield* TestClock.adjust("5 minutes");
          engine.refused = refused;
          yield* (yield* LibraosGateway.LibraosGateway).disconnect;
          yield* TestClock.adjust("2 minutes");
          assert.strictEqual(engine.url, own, JSON.stringify({ own, refused }));
          assert.isFalse(engine.account);
          assert.lengthOf(engine.history, 2);
        }).pipe(Effect.provide(engine.layer));
      }
  }),
);

it.effect(
  "a company key Engine is too busy to drop at sign-out is said to be leaving (core#2181)",
  () => {
    const { engine, layer } = companySetup();
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
      assert.isNull(yield* gateway.companyKeyLeaving);
      engine.refuses = "A workspace is being opened.";
      yield* gateway.disconnect;
      assert.isNotNull(engine.held);
      assert.strictEqual(yield* gateway.companyKeyLeaving, COMPANY_GATEWAY);
      // Their own again once they are back.
      engine.refuses = null;
      yield* signIn();
      assert.isNull(yield* gateway.companyKeyLeaving);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("signing out removes the key set here also while Engine doesn't say whose it is", () =>
  Effect.gen(function* () {
    for (const cloudOnly of [true, false]) {
      const { engine, layer } = companySetup();
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* signIn();
        assert.deepStrictEqual(yield* companyGateway, HERE);
        engine.cloudOnly = cloudOnly;
        engine.keyRefused = () => true;
        yield* gateway.disconnect;
        assert.isNull(engine.held);
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("a sign-in leaves the person's gateway key while Engine opens on LibraOS Cloud", () => {
  const own = { url: "https://own.example.com", key: "own-key" };
  const { engine, layer } = companySetup(engineGateway(own));
  engine.cloudOnly = true;
  return Effect.gen(function* () {
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    assert.deepStrictEqual(engine.held, own);
  }).pipe(Effect.provide(layer));
});

it.effect("a key that ended is not replaced over one the person set in Engine since", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    yield* engine.bridge.workspaceGatewayKey({ action: "set", ...OWN_THERE });
    // Theirs is refused too, as a paused one is.
    engine.keyRefused = () => true;
    yield* console.pass(25);
    yield* company.look;
    yield* company.see;
    assert.deepStrictEqual(engine.held, OWN_THERE);
    assert.isUndefined(yield* company.stands);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a key the person sets in Engine while the company's is on its way is kept", () =>
  Effect.gen(function* () {
    const elsewhere = { url: "https://own.example.com", key: "own-key" };
    const file = companyKeyFile(yield* Path.Path, (yield* ServerConfig.ServerConfig).stateDir);
    for (const [own, { replaces, showsHistory, during }] of [
      [elsewhere, { replaces: false, showsHistory: true, during: "console" }],
      [elsewhere, { replaces: true, showsHistory: true, during: "console" }],
      [OWN_THERE, { replaces: true, showsHistory: true, during: "console" }],
      [OWN_THERE, { replaces: false, showsHistory: false, during: "console" }],
      // Engine answers with what it held before theirs.
      [elsewhere, { replaces: false, showsHistory: true, during: "engine" }],
    ] as const) {
      yield* (yield* FileSystem.FileSystem).remove(file, { force: true });
      const [console, engine] = [companyConsole(), engineGateway()];
      const company = yield* companyKey(console, engine);
      engine.showsHistory = showsHistory;
      if (replaces) {
        yield* company.see;
        yield* console.pass(25);
      }
      const { made } = console;
      const theirs = Effect.suspend(() => {
        console.whileAnswering = engine.whileAnswering = Effect.void;
        return engine.bridge.workspaceGatewayKey({ action: "set", ...own });
      }).pipe(Effect.orDie);
      console.whileAnswering =
        during === "console" ? theirs : Effect.sync(() => void (engine.whileAnswering = theirs));
      yield* company.see;
      assert.strictEqual(console.made, made + 1);
      assert.deepStrictEqual(engine.held, own);
      yield* company.look;
      assert.deepStrictEqual(engine.held, own);
      assert.isUndefined(yield* company.stands);
      assert.strictEqual(console.made, made + 1);
    }
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a gateway written into Engine's own file while Console answers is kept", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    const own = { url: "https://own.example.com", key: "own-key" };
    // The file edited by hand: no change in Engine's history.
    console.whileAnswering = Effect.sync(() => void (engine.held = own));
    yield* company.see;
    assert.deepStrictEqual(engine.held, own);
    assert.isUndefined(yield* company.stands);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a key for LibraOS's address goes only when Engine can say it isn't the person's", () =>
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const file = companyKeyFile(yield* Path.Path, stateDir);
    const there = { url: "https://api.libraos.com", key: "a-key" };
    for (const [cloudOnly, replaced] of [
      // Engine opens on LibraOS Cloud over its own model key, and on the gateway over a saved one.
      [true, true],
      [false, false],
    ] as const) {
      yield* (yield* FileSystem.FileSystem).remove(file, { force: true });
      const [console, engine] = [companyConsole(), engineGateway(there)];
      engine.cloudOnly = cloudOnly;
      engine.showsHistory = false;
      const company = yield* companyKey(console, engine);
      yield* company.see;
      assert.strictEqual(engine.held?.url, replaced ? COMPANY_GATEWAY : there.url);
      const stands = yield* company.stands;
      if (replaced) assert.strictEqual(stands, "here");
      else assert.include(typeof stands === "object" ? stands.problem : stands, "doesn’t say who");
    }
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a refused key nobody can tell the owner of stays, and the person is told", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    engine.showsHistory = false;
    yield* company.see;
    const { held } = engine;
    yield* console.pass(25);
    yield* company.look;
    assert.deepStrictEqual(engine.held, held);
    const stands = yield* company.stands;
    assert.include(typeof stands === "object" ? stands.problem : stands, "credential clear");
    // Done as it says, the next look sets the company's.
    yield* engine.bridge.workspaceGatewayKey({ action: "clear" });
    yield* company.runs(0.1);
    assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_102`);
    assert.strictEqual(yield* company.stands, "here");
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a key that ended while Engine was busy is replaced once it isn't", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    yield* console.pass(25);
    engine.refuses = "A workspace is being opened.";
    yield* company.runs(0.2);
    assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_101`);
    engine.refuses = null;
    yield* company.look;
    assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_102`);
    assert.strictEqual(yield* company.stands, "here");
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a stop while Engine takes the key leaves one still known as set here", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    yield* (yield* companyKey(console, engine)).see;
    const fs = yield* FileSystem.FileSystem;
    const file = companyKeyFile(yield* Path.Path, (yield* ServerConfig.ServerConfig).stateDir);
    const record = JSON.parse(yield* fs.readFileString(file));
    yield* fs.writeFileString(file, JSON.stringify({ ...record, state: "setting", change: null }));
    const restarted = yield* companyKey(console, engine);
    yield* restarted.see;
    assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_102`);
    assert.strictEqual(yield* restarted.stands, "here");
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a gateway change in Settings isn't made while ours can't be forgotten", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const fs = yield* FileSystem.FileSystem;
    let full = false;
    const company = yield* companyKey(console, engine).pipe(
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        writeFileString: (path, ...rest) =>
          fs.writeFileString(full ? "/dev/null/full" : path, ...rest),
      }),
    );
    yield* company.see;
    const { held } = engine;
    full = true;
    const refused = yield* company.byPerson({ action: "set", ...OWN_THERE });
    assert.strictEqual(refused.kind, "error");
    assert.deepStrictEqual(engine.held, held);
    full = false;
    assert.strictEqual((yield* company.byPerson({ action: "set", ...OWN_THERE })).kind, "done");
    // Nothing of ours is recorded any more, so nothing stands in the way of the next one.
    full = true;
    assert.strictEqual((yield* company.byPerson({ action: "clear" })).kind, "done");
    assert.isNull(engine.held);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("the person's change in Settings counts also when its record can't be renamed", () => {
  const { engine, layer } = companySetup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const fs = yield* FileSystem.FileSystem;
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, HERE);
    const file = companyKeyFile(yield* Path.Path, (yield* ServerConfig.ServerConfig).stateDir);
    yield* fs.makeDirectory(`${file}.tmp`);
    assert.strictEqual((yield* gateway.workspaceGatewayKey({ action: "clear" })).kind, "done");
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    assert.isNull(engine.held);
    const set = yield* gateway.workspaceGatewayKey({ action: "set", ...OWN_THERE });
    assert.strictEqual(set.kind, "done");
    yield* gateway.disconnect;
    assert.deepStrictEqual(engine.held, OWN_THERE);
  }).pipe(Effect.provide(layer));
});

it.effect("LibraOS's own model key in Engine, which a sign-in writes, is not the person's", () => {
  const { engine, layer } = companySetup(
    engineGateway({ url: "https://api.libraos.com", key: SIGNED_IN_KEY }),
  );
  return Effect.gen(function* () {
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, HERE);
    assert.strictEqual(engine.held?.url, COMPANY_GATEWAY);
    // Written again by the next sign-in, after ours was cleared.
    yield* (yield* LibraosGateway.LibraosGateway).disconnect;
    engine.held = { url: "https://api.libraos.com", key: SIGNED_IN_KEY };
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, HERE);
  }).pipe(Effect.provide(layer));
});

it.effect("a key the person saved for LibraOS's own address is theirs, as for any other", () => {
  const own = { url: "https://api.libraos.com", key: "own-key" };
  const { engine, layer } = companySetup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* gateway.workspaceGatewayKey({ action: "set", ...own });
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    yield* gateway.disconnect;
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    assert.deepStrictEqual(engine.held, own);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "a gateway set or cleared in Settings stays the person's until they sign in again",
  () => {
    const { engine, layer } = companySetup();
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      yield* companyGateway;
      // Engine refuses the change: ours still stands.
      engine.refuses = "A workspace is being opened.";
      yield* gateway.workspaceGatewayKey({ action: "clear" });
      engine.refuses = null;
      assert.deepStrictEqual(yield* companyGateway, HERE);

      // Their own key for the very same gateway is theirs too.
      const own = { url: COMPANY_GATEWAY, key: "own-key" };
      yield* gateway.workspaceGatewayKey({ action: "set", ...own });
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      yield* gateway.disconnect;
      assert.deepStrictEqual(engine.held, own);

      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      yield* gateway.workspaceGatewayKey({ action: "clear" });
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.isNull(engine.held);
      // Nor does another team and back again count as a sign-in.
      yield* gateway.switchTeam("acc_other");
      yield* gateway.switchTeam("tenant-acme");
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.isNull(engine.held);
      yield* gateway.disconnect;
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("signing out or switching teams removes the company gateway's key", () => {
  const { engine, cloud, layer } = companySetup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    yield* companyGateway;
    yield* gateway.disconnect;
    assert.isNull(engine.held);

    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, HERE);
    // This computer's sign-in would get the first team's key for the other team.
    const before = keyRequests(cloud).length;
    yield* gateway.switchTeam("acc_other");
    assert.deepStrictEqual(yield* companyGateway, NEEDS_SIGN_IN);
    assert.isNull(engine.held);
    assert.strictEqual(keyRequests(cloud).length, before);
    // Back on the account it signed in to.
    yield* gateway.switchTeam("tenant-acme");
    assert.deepStrictEqual(yield* companyGateway, HERE);
    assert.strictEqual(engine.held?.["url"], COMPANY_GATEWAY);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "the team switched to gets the company gateway's key with a sign-in for it, and only for it (core#2188)",
  () => {
    const token = "session-token-of-the-other-team";
    const other = {
      ...granted,
      // The sign-in words the team's name in its own way.
      body: { ...granted.body, access_token: token, workspace: "Other", tenant_id: "acc_other" },
    };
    const { engine, cloud, layer } = companySetup(undefined, {
      tokenScript: [granted, granted, other],
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
      yield* gateway.switchTeam("acc_other");

      // Approved in the browser for the team it was before.
      const refused = yield* signIn();
      assert.isTrue(Exit.isFailure(refused));
      if (Exit.isFailure(refused))
        assert.deepInclude(Cause.squash(refused.cause), { code: "other_account" });
      assert.strictEqual((yield* gateway.status).account?.accountId, "acc_other");
      assert.deepStrictEqual(yield* companyGateway, NEEDS_SIGN_IN);
      assert.isNull(engine.held);
      assert.lengthOf(
        cloud.filter((r) => r.url === "/v1/device/sign-out"),
        1,
      );

      assert.isTrue(Exit.isSuccess(yield* signIn()));
      assert.strictEqual((yield* gateway.status).account?.accountId, "acc_other");
      assert.deepStrictEqual(yield* companyGateway, HERE);
      assert.strictEqual(engine.held?.["url"], COMPANY_GATEWAY);
      const asked = cloud.filter((r) => r.url === "/v1/enterprise-gateway-key");
      assert.strictEqual(asked.at(-1)?.authorization, `Bearer ${token}`);
      // The switch's key, which this one replaced, doesn't stay behind on the team.
      const revoked = cloud.filter((r) => r.url === "/v1/gateway-keys/key_2");
      assert.deepStrictEqual(
        revoked.map((r) => [r.method, r.authorization]),
        [["DELETE", `Bearer ${token}`]],
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a Viewer of a team, who gets no key there, is asked for no sign-in (core#2188)", () => {
  const { console, engine, layer } = companySetup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    console.viewer = true;
    yield* gateway.switchTeam("acc_other");
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    // Nor does one who signs in as a Viewer wait for a key that never comes.
    yield* gateway.disconnect;
    yield* signIn();
    assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
    assert.isNull(engine.held);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "a sign-in still waiting for a team ends once the team is switched again (core#2188)",
  () => {
    const { engine, layer } = companySetup(undefined, { tokenScript: [granted, pending] });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      yield* gateway.switchTeam("acc_other");
      yield* gateway.signInStart("connect");
      const wait = yield* Effect.forkChild(gateway.signInWait);
      yield* TestClock.adjust("1 second");
      yield* gateway.switchTeam("tenant-acme");
      assert.isTrue(Exit.isFailure(yield* Effect.exit(Fiber.join(wait))));
      assert.isNull((yield* gateway.status).signIn);
      assert.deepStrictEqual(yield* companyGateway, HERE);
      assert.strictEqual(engine.held?.["url"], COMPANY_GATEWAY);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a team switched to needs no sign-in for a gateway of the person's own (core#2188)",
  () => {
    const own = { url: "https://own.example.com", key: "own-key" };
    const { engine, layer } = companySetup(engineGateway(own));
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      yield* gateway.switchTeam("acc_other");
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.deepStrictEqual(engine.held, own);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a credits read without the gateway removes the key; a failed one changes nothing",
  () => {
    const { engine, console, layer } = companySetup();
    return Effect.gen(function* () {
      yield* signIn();
      yield* companyGateway;
      console.creditsFail = true;
      yield* Effect.exit(companyGateway);
      console.creditsFail = false;
      console.issuesKeys = false;
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_101`);
      console.onGateway = false;
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.isNull(engine.held);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("Engine missing or refusing at sign-in is asked again on later credits reads", () => {
  const { engine, cloud, layer } = companySetup();
  engine.installed = false;
  return Effect.gen(function* () {
    assert.isTrue(Exit.isSuccess(yield* signIn()));
    assert.deepStrictEqual(yield* companyGateway, { ...HERE, setUp: "pending" });
    engine.installed = true;
    engine.refuses = "A workspace is being opened.";
    assert.deepStrictEqual(yield* companyGateway, {
      ...HERE,
      setUp: { problem: "A workspace is being opened." },
    });
    engine.refuses = null;
    assert.deepStrictEqual(yield* companyGateway, HERE);
    // A second one would have ended the first.
    assert.deepStrictEqual(keyRequests(cloud), ["new"]);
  }).pipe(Effect.provide(layer));
});

it.effect("a sign-out while the key is being set ends with no key of ours", () => {
  const { engine, layer } = companySetup();
  const setting = Deferred.makeUnsafe<void>();
  const go = Deferred.makeUnsafe<void>();
  engine.beforeSet = Deferred.succeed(setting, undefined).pipe(Effect.andThen(Deferred.await(go)));
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    yield* Deferred.await(setting);
    const out = yield* Effect.forkChild(gateway.disconnect);
    yield* Effect.yieldNow;
    yield* Deferred.succeed(go, undefined);
    assert.isFalse((yield* Fiber.join(out)).connected);
    assert.deepStrictEqual(engine.told, [`set ${COMPANY_GATEWAY}`, "clear"]);
    assert.isNull(engine.held);
  }).pipe(Effect.provide(layer));
});

it.effect("a removal Engine is too busy for at sign-out is made once it can", () => {
  const { engine, layer } = companySetup();
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    yield* companyGateway;
    const cleared = yield* Queue.unbounded<void>();
    engine.afterClear = Queue.offer(cleared, undefined);
    engine.refuses = "A workspace is being opened.";
    yield* gateway.disconnect;
    yield* Queue.take(cleared);
    assert.isNotNull(engine.held);
    engine.refuses = null;
    yield* TestClock.adjust("1 minute");
    yield* Queue.take(cleared);
    assert.isNull(engine.held);
  }).pipe(Effect.provide(layer));
});

it.effect("a start sets the company gateway's key again when Engine no longer holds it", () => {
  const { engine, layer } = companySetup();
  return Effect.gen(function* () {
    yield* signIn();
    yield* companyGateway;
    engine.held = null;
    // A restart, over the same state directory.
    const restarted = yield* LibraosGateway.make();
    const credits = yield* restarted.credits;
    assert.strictEqual(credits?.gateway?.setUp, "here");
    assert.strictEqual(engine.held?.["url"], COMPANY_GATEWAY);
  }).pipe(Effect.scoped, Effect.provide(layer));
});

const PERSONAL = { url: "https://personal.example.com", key: "personal" };

it.effect(
  "a gateway the person sets in Engine later is not called the company's (core#2165)",
  () => {
    const { engine, layer } = companySetup();
    return Effect.gen(function* () {
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
      yield* engine.bridge.workspaceGatewayKey({ action: "set", ...PERSONAL });
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.deepStrictEqual(engine.held, PERSONAL);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a balance that names the company gateway says Enterprise when the plans can't be read (core#2165)",
  () => {
    const [console, engine] = [companyConsole(), engineGateway()];
    const { layer } = setup({
      engine,
      company: console.gateway,
      teams: (path, method, body) =>
        path === "/v1/plans"
          ? Response.json({ error: "unavailable" }, { status: 503 })
          : console.answer(path, method, body),
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      console.creditsFail = true;
      yield* signIn();
      const unread = yield* gateway.status;
      assert.deepInclude(unread, { enterprise: false, enterpriseUnread: true });
      console.creditsFail = false;
      assert.deepStrictEqual(yield* companyGateway, HERE);
      const status = yield* gateway.status;
      assert.isTrue(status.enterprise);
      assert.isUndefined(status.enterpriseUnread);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a key that ended is replaced as soon as Engine answers again (core#2165)", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    yield* console.pass(25);
    engine.installed = false;
    yield* company.look;
    engine.installed = true;
    yield* company.look;
    assert.strictEqual(yield* company.stands, "here");
    assert.deepStrictEqual(company.asked, ["new", "101", "new"]);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect(
  "what Engine was too busy for is tried again in seconds, then once a minute (core#2165)",
  () =>
    Effect.gen(function* () {
      const [console, engine] = [companyConsole(), engineGateway()];
      const company = yield* companyKey(console, engine);
      const dueAfter = Effect.fn(function* (seconds: number) {
        const next = yield* Effect.forkChild(company.nextLook);
        yield* TestClock.adjust((seconds - 1) * 1_000);
        assert.isUndefined(next.pollUnsafe());
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(next);
      });
      engine.refuses = "Busy.";
      yield* company.see;
      for (const seconds of [5, 10, 20, 40, 60, 60]) {
        yield* dueAfter(seconds);
        yield* company.look;
      }
      // The same key each time: asking for another would only end it.
      assert.deepStrictEqual(company.asked, ["new"]);
      engine.refuses = null;
      yield* dueAfter(60);
      yield* company.look;
      assert.strictEqual(yield* company.stands, "here");
      yield* dueAfter(60);
    }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a key Console ended for good is removed though Engine was busy then (core#2165)", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway()];
    const company = yield* companyKey(console, engine);
    yield* company.see;
    yield* console.pass(13);
    console.refuses = { status: 403, error: "gateway_account_disabled" };
    engine.refuses = "Busy.";
    yield* company.look;
    assert.isNotNull(engine.held);
    engine.refuses = null;
    console.refuses = { status: 503, error: "gateway_unavailable" };
    yield* company.look;
    assert.isNull(engine.held);
    assert.isUndefined(yield* company.stands);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect(
  "an answer without a gateway, read while its key is being set, still counts (core#2165)",
  () =>
    Effect.gen(function* () {
      const [console, engine] = [companyConsole(), engineGateway()];
      const company = yield* companyKey(console, engine);
      engine.beforeSet = company.hear({ said: "none", revision: 1 });
      yield* company.see;
      assert.deepStrictEqual(engine.told, [`set ${COMPANY_GATEWAY}`, "clear"]);
      assert.isNull(engine.held);
    }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect(
  "a gateway removed in Settings stays removed when LibraOS couldn't be asked then (core#2165)",
  () => {
    const { console, engine, layer } = companySetup(engineGateway(PERSONAL));
    console.creditsFail = true;
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      yield* Effect.exit(companyGateway);
      yield* gateway.workspaceGatewayKey({ action: "clear" });
      console.creditsFail = false;
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.isNull(engine.held);
      // Until they sign in again.
      yield* gateway.disconnect;
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a gateway removed in Settings stays removed through a change made on another team (core#2165)",
  () => {
    const { engine, layer } = companySetup();
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
      yield* gateway.workspaceGatewayKey({ action: "clear" });
      yield* gateway.switchTeam("acc_other");
      yield* companyGateway;
      yield* gateway.workspaceGatewayKey({ action: "set", ...PERSONAL });
      yield* gateway.workspaceGatewayKey({ action: "clear" });
      yield* gateway.switchTeam("tenant-acme");
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.isNull(engine.held);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a key Engine never took is not used once the person was off the gateway (core#2165)",
  () =>
    Effect.gen(function* () {
      const [console, engine] = [companyConsole(), engineGateway()];
      const company = yield* companyKey(console, engine);
      engine.refuses = "Busy.";
      yield* company.see;
      engine.refuses = null;
      yield* company.follow({ said: "none", revision: 1 });
      yield* company.see;
      assert.deepStrictEqual(company.asked, ["new", "new"]);
      assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_102`);
    }).pipe(Effect.provide(companyKeyLayer)),
);

/** Whether the credits answer says that the person's own choice of gateway stands here. */
const ownChoice = Effect.gen(function* () {
  const credits = yield* (yield* LibraosGateway.LibraosGateway).credits;
  return credits?.gateway?.ownChoice === true;
});

it.effect(
  "the person's own gateway key gives way to the company's with their yes (core#2211)",
  () =>
    Effect.gen(function* () {
      // Also theirs for the company gateway's own address.
      for (const own of [PERSONAL, OWN_THERE]) {
        const { engine, cloud, logs, layer } = companySetup(engineGateway(own));
        yield* Effect.gen(function* () {
          const gateway = yield* LibraosGateway.LibraosGateway;
          yield* signIn();
          assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
          assert.isTrue(yield* ownChoice);

          // Asked for without that yes, as where nobody saw that there is one.
          const kept = yield* gateway.workspaceGatewayKey({ action: "company" });
          assert.deepStrictEqual(kept, { kind: "held", key: { origin: own.url, change: null } });
          assert.deepStrictEqual(engine.held, own);
          assert.deepStrictEqual(keyRequests(cloud), []);
          assert.isTrue(yield* ownChoice);

          const set = yield* gateway.workspaceGatewayKey({
            action: "company",
            ...(kept.kind === "held" ? { replace: kept.key } : {}),
          });
          assert.deepStrictEqual(set, { kind: "done" });
          assert.deepStrictEqual(engine.held, { url: COMPANY_GATEWAY, key: `${COMPANY_KEY}_101` });
          assert.deepStrictEqual(yield* companyGateway, HERE);
          assert.isFalse(yield* ownChoice);
          // Theirs is there until the company's is.
          assert.deepStrictEqual(engine.told, [`set ${COMPANY_GATEWAY}`]);
          // It is the account's now, and leaves with it.
          yield* gateway.disconnect;
          assert.isNull(engine.held);
          for (const secret of [COMPANY_KEY, own.key]) assert.notInclude(logs.join("\n"), secret);
        }).pipe(Effect.provide(layer));
      }
    }),
);

it.effect(
  "a yes that comes to nothing leaves the person's own key, then and later (core#2211)",
  () =>
    Effect.gen(function* () {
      for (const [stops, code] of [
        ["console", "unreachable"],
        ["engine", "failed"],
      ] as const) {
        yield* (yield* FileSystem.FileSystem).remove(
          companyKeyFile(yield* Path.Path, (yield* ServerConfig.ServerConfig).stateDir),
          { force: true },
        );
        const [console, engine] = [companyConsole(), engineGateway(PERSONAL)];
        const company = yield* companyKey(console, engine);
        yield* company.see;
        if (stops === "console") console.refuses = { status: 503, error: "gateway_unavailable" };
        if (stops === "engine") engine.refuses = "Busy.";
        const answer = yield* company.byPerson({
          action: "company",
          replace: { origin: PERSONAL.url, change: null },
        });
        assert.strictEqual(answer.kind === "error" ? answer.error.code : answer.kind, code, stops);
        console.refuses = engine.refuses = null;
        yield* company.runs(2);
        yield* company.see;
        assert.deepStrictEqual(engine.held, PERSONAL, stops);
        assert.deepStrictEqual(yield* company.setUp(HERE.limits), { ownChoice: true }, stops);
      }
    }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect("a yes is for the key the person was asked about, and for none saved since", () =>
  Effect.gen(function* () {
    const file = companyKeyFile(yield* Path.Path, (yield* ServerConfig.ServerConfig).stateDir);
    // Also another key for the same gateway, which its address doesn't tell.
    for (const url of ["https://later.example.com", PERSONAL.url]) {
      for (const saved of ["before the yes", "as Engine is asked", "as LibraOS answers"] as const) {
        yield* (yield* FileSystem.FileSystem).remove(file, { force: true });
        const [console, engine] = [companyConsole(), engineGateway(PERSONAL)];
        const history = engine.bridge.workspaceGatewayChange;
        let asEngineIsAsked: Effect.Effect<unknown> = Effect.void;
        engine.bridge.workspaceGatewayChange = Effect.suspend(() => {
          const first = asEngineIsAsked;
          asEngineIsAsked = Effect.void;
          return first.pipe(Effect.andThen(history));
        });
        const company = yield* companyKey(console, engine);
        yield* company.see;
        const asked = yield* company.byPerson({ action: "company" });
        assert.deepStrictEqual(asked, {
          kind: "held",
          key: { origin: PERSONAL.url, change: null },
        });
        if (asked.kind !== "held") return;

        const later = { url, key: "later-key" };
        const save = engine.bridge
          .workspaceGatewayKey({ action: "set", ...later })
          .pipe(Effect.orDie);
        if (saved === "before the yes") yield* save;
        if (saved === "as LibraOS answers") console.whileAnswering = save;
        if (saved === "as Engine is asked") asEngineIsAsked = save;
        const again = yield* company.byPerson({ action: "company", replace: asked.key });
        assert.deepStrictEqual(engine.held, later, saved);
        // They are asked about that one now, and only a yes to it lets it go.
        assert.deepStrictEqual(
          again,
          { kind: "held", key: { origin: url, change: "cfg-1" } },
          saved,
        );
        console.whileAnswering = Effect.void;
        yield* company.runs(2);
        yield* company.see;
        assert.deepStrictEqual(engine.held, later, saved);
        assert.deepStrictEqual(yield* company.setUp(HERE.limits), { ownChoice: true }, saved);
        if (again.kind !== "held") return;
        const set = yield* company.byPerson({ action: "company", replace: again.key });
        assert.strictEqual(set.kind, "done", saved);
        assert.strictEqual(engine.held?.url, COMPANY_GATEWAY, saved);
      }
    }
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect(
  "a key saved up to Engine's last look before the company's is set stays (core#2211)",
  () =>
    Effect.gen(function* () {
      // With their yes to the key before it; with none held, asked for or at the sign-in itself.
      for (const start of ["a yes", "after Remove key", "the sign-in"] as const) {
        // The other one's gateway refuses it, so Engine doesn't say whose it is.
        for (const [later, refused] of [
          ["https://later.example.com", false],
          [COMPANY_GATEWAY, true],
        ] as const) {
          const [engine, at] = [engineCommands(), `${start}, ${later}`];
          yield* Effect.gen(function* () {
            const gateway = yield* LibraosGateway.LibraosGateway;
            const fs = yield* FileSystem.FileSystem;
            const file = companyKeyFile(
              yield* Path.Path,
              (yield* ServerConfig.ServerConfig).stateDir,
            );
            let saved = false;
            const saveAtLastLook = Effect.sync(() => {
              engine.before = (command) =>
                Effect.gen(function* () {
                  if (saved || command !== "config history" || !(yield* fs.exists(file))) return;
                  if (!(yield* fs.readFileString(file)).includes('"setting"')) return;
                  saved = true;
                  yield* engine.save(later);
                  engine.refused = refused;
                }).pipe(Effect.orDie);
            });
            if (start === "a yes") yield* engine.save(PERSONAL.url);
            if (start === "the sign-in") yield* saveAtLastLook;
            yield* signIn();
            yield* companyGateway;
            if (start === "after Remove key")
              yield* gateway.workspaceGatewayKey({ action: "clear" });
            if (start !== "the sign-in") {
              const asked =
                start === "a yes"
                  ? yield* gateway.workspaceGatewayKey({ action: "company" })
                  : null;
              yield* saveAtLastLook;
              const answer = yield* gateway.workspaceGatewayKey({
                action: "company",
                ...(asked?.kind === "held" ? { replace: asked.key } : {}),
              });
              // They are asked about that one now.
              const change = engine.history[0]!.id;
              assert.deepStrictEqual(answer, { kind: "held", key: { origin: later, change } }, at);
            }
            assert.isTrue(saved, at);
            const { length } = engine.history;
            yield* TestClock.adjust("5 minutes");
            assert.isTrue(yield* ownChoice, at);
            assert.deepStrictEqual([engine.url, engine.account], [later, false], at);
            assert.lengthOf(engine.history, length, at);

            engine.refused = false;
            const again = yield* gateway.workspaceGatewayKey({ action: "company" });
            if (again.kind !== "held") return assert.fail(`${at}: ${again.kind}`);
            yield* gateway.workspaceGatewayKey({ action: "company", replace: again.key });
            assert.deepStrictEqual(yield* companyGateway, HERE, at);
          }).pipe(Effect.provide(engine.layer));
        }
      }
    }),
);

it.effect("a key Engine is still saving is neither asked about nor replaced (core#2211)", () =>
  Effect.gen(function* () {
    for (const start of ["a key held", "after Remove key", "the sign-in"] as const) {
      // Saved just before each of Engine's commands in turn, until there are no more of them.
      let [turn, reached] = [0, true];
      for (; reached; turn += 1) {
        const [engine, at] = [engineCommands(), `${start}, command ${turn}`];
        yield* Effect.gen(function* () {
          const gateway = yield* LibraosGateway.LibraosGateway;
          let finish = () => {};
          const startSave = Effect.gen(function* () {
            finish = yield* engine.startSave(PERSONAL.url);
            let commands = 0;
            reached = false;
            engine.before = () =>
              Effect.sync(() => {
                if (commands === turn) {
                  finish();
                  reached = true;
                }
                commands += 1;
              });
          });
          // For the same gateway, so only the change tells it from the later one.
          if (start === "a key held") yield* engine.save(PERSONAL.url);
          if (start === "the sign-in") yield* startSave;
          yield* signIn();
          yield* companyGateway;
          if (start === "after Remove key") yield* gateway.workspaceGatewayKey({ action: "clear" });
          if (start !== "the sign-in") {
            assert.isTrue(yield* ownChoice, at);
            yield* startSave;
            const answer = yield* gateway.workspaceGatewayKey({ action: "company" });
            if (answer.kind === "held") assert.isTrue(reached, at);
            else assert.strictEqual(answer.kind, "error", at);
          }
          if (!reached) finish();
          engine.before = () => Effect.void;
          const { length } = engine.history;
          yield* TestClock.adjust("2 minutes");
          assert.isTrue(yield* ownChoice, at);
          assert.deepStrictEqual([engine.url, engine.account], [PERSONAL.url, false], at);
          assert.lengthOf(engine.history, length, at);

          const asked = yield* gateway.workspaceGatewayKey({ action: "company" });
          const key = { origin: PERSONAL.url, change: engine.history[0]!.id };
          assert.deepStrictEqual(asked, { kind: "held", key }, at);
          yield* gateway.workspaceGatewayKey({ action: "company", replace: key });
          assert.deepStrictEqual(yield* companyGateway, HERE, at);
        }).pipe(Effect.provide(engine.layer));
      }
      assert.isAbove(turn, 4, start);
    }
  }),
);

it.effect("a save Engine was stopped at doesn't keep the company gateway out for good", () =>
  Effect.gen(function* () {
    for (const own of [null, PERSONAL.url]) {
      const engine = engineCommands();
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        if (own !== null) yield* engine.save(own);
        yield* engine.startSave(PERSONAL.url);
        yield* signIn();
        yield* TestClock.adjust("4 minutes");
        assert.deepStrictEqual(yield* companyGateway, { ...HERE, setUp: "pending" });
        assert.strictEqual(engine.url, own);
        yield* TestClock.adjust("3 minutes");
        if (own !== null) {
          // Which key it holds can't be told, so none can be named to them.
          const answer = yield* gateway.workspaceGatewayKey({ action: "company" });
          assert.include(answer.kind === "error" ? answer.error.message : "", "Remove key");
          assert.strictEqual(engine.url, own);
          yield* gateway.workspaceGatewayKey({ action: "clear" });
          yield* gateway.workspaceGatewayKey({ action: "company" });
        }
        assert.deepStrictEqual(yield* companyGateway, HERE);
        yield* gateway.disconnect;
        assert.isNull(engine.url);
      }).pipe(Effect.provide(engine.layer));
    }
  }),
);

it.effect("a key Engine can't tell from a later one is never replaced, only removed first", () =>
  Effect.gen(function* () {
    const [console, engine] = [companyConsole(), engineGateway(PERSONAL)];
    // Read by a terminal user who isn't Engine's owner.
    engine.showsHistory = false;
    const company = yield* companyKey(console, engine);
    yield* company.see;
    assert.deepStrictEqual(yield* company.setUp(HERE.limits), { ownChoice: true });
    for (const input of [
      { action: "company" },
      { action: "company", replace: { origin: PERSONAL.url, change: null } },
    ] as const) {
      const answer = yield* company.byPerson(input);
      assert.deepStrictEqual(engine.held, PERSONAL);
      assert.include(answer.kind === "error" ? answer.error.message : answer.kind, "Remove key");
    }
    assert.deepStrictEqual(company.asked, []);
    yield* company.byPerson({ action: "clear" });
    assert.deepStrictEqual(yield* company.byPerson({ action: "company" }), { kind: "done" });
    assert.strictEqual(engine.held?.url, COMPANY_GATEWAY);
  }).pipe(Effect.provide(companyKeyLayer)),
);

it.effect(
  "after Remove key the company gateway comes back once it is asked for (core#2211)",
  () => {
    const { engine, layer } = companySetup();
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      yield* signIn();
      assert.deepStrictEqual(yield* companyGateway, HERE);
      yield* gateway.workspaceGatewayKey({ action: "clear" });
      assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
      assert.isTrue(yield* ownChoice);
      const set = yield* gateway.workspaceGatewayKey({ action: "company" });
      assert.deepStrictEqual(set, { kind: "done" });
      assert.deepStrictEqual(yield* companyGateway, HERE);
      assert.strictEqual(engine.held?.key, `${COMPANY_KEY}_102`);
    }).pipe(Effect.provide(layer));
  },
);

it.effect("finishing the sign-in after Remove key sets the company gateway too (core#2211)", () =>
  Effect.gen(function* () {
    for (const own of [null, PERSONAL]) {
      let linked = true;
      const { engine, layer } = companySetup(undefined, {
        cloudKey: cloudKeyMade,
        // Set up at the first sign-in, then taken out of Engine.
        cloudSetup: {
          get problem() {
            return linked ? null : ("setup" as const);
          },
        },
      });
      yield* Effect.gen(function* () {
        const gateway = yield* LibraosGateway.LibraosGateway;
        yield* signIn();
        yield* gateway.workspaceGatewayKey({ action: "clear" });
        if (own !== null) yield* engine.bridge.workspaceGatewayKey({ action: "set", ...own });
        assert.deepStrictEqual(yield* companyGateway, NOT_HERE);
        linked = false;
        assert.isTrue(Exit.isSuccess(yield* signIn("cloud")));
        assert.deepStrictEqual(yield* companyGateway, own === null ? HERE : NOT_HERE);
        assert.strictEqual(engine.held?.url, own === null ? COMPANY_GATEWAY : PERSONAL.url);
      }).pipe(Effect.provide(layer));
    }
  }),
);

it.effect("only an account on its company gateway is told of its own choice (core#2211)", () => {
  const { console, engine, layer } = companySetup(engineGateway(PERSONAL));
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    assert.isTrue(yield* ownChoice);
    // This computer's sign-in gets no key for the team switched to.
    yield* gateway.switchTeam("acc_other");
    const replace = { origin: PERSONAL.url, change: null };
    const other = yield* gateway.workspaceGatewayKey({ action: "company", replace });
    assert.strictEqual(other.kind === "error" ? other.error.code : other.kind, "no_credential");
    yield* gateway.switchTeam("tenant-acme");
    console.onGateway = false;
    assert.isFalse(yield* ownChoice);
    const none = yield* gateway.workspaceGatewayKey({ action: "company", replace });
    assert.strictEqual(none.kind, "error");
    assert.deepStrictEqual(engine.held, PERSONAL);
  }).pipe(Effect.provide(layer));
});

it.effect("a workspace the gateway closes just after the new key is named too (core#2165)", () => {
  const { console, layer } = companySetup();
  console.workspaces = [{ name: "early", state: "saved", saved_reason: "entitlement_closed" }];
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    yield* signIn();
    assert.deepStrictEqual(yield* gateway.closedWorkspaces, ["early"]);
    console.workspaces.push({ name: "late", state: "saved", saved_reason: "entitlement_closed" });
    const more = yield* Effect.forkChild(
      gateway.closedWorkspaces.pipe(Effect.timeoutOption("5 minutes")),
    );
    yield* TestClock.adjust("5 minutes");
    assert.deepStrictEqual(Option.getOrNull(yield* Fiber.join(more)), ["late"]);
    // Asked for a bounded time only.
    console.workspaces.push({ name: "later", state: "saved", saved_reason: "entitlement_closed" });
    const none = yield* Effect.forkChild(
      gateway.closedWorkspaces.pipe(Effect.timeoutOption("5 minutes")),
    );
    yield* TestClock.adjust("6 minutes");
    assert.isTrue(Option.isNone(yield* Fiber.join(none)));
  }).pipe(Effect.provide(layer));
});
