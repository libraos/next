import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AgentdCommandError,
  type AgentdCloudSetup,
  libraosOwnerCredits,
  type ManagedPolicyDocument,
  type ServerSettingsError,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandAvailability } from "@t3tools/shared/shell";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";

import { AgentdBridge } from "../agentd/AgentdBridge.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import { relayEndpoint } from "../agentd/relay/relayApi.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  layer as ServerSettingsLive,
  redactServerSettingsForClient,
  ServerSettingsService,
} from "../serverSettings.ts";
import {
  codexGatewayLaunchArgs,
  GATEWAY_INSTANCE_IDS,
  gatewayProviderInstances,
} from "./gatewaySetup.ts";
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

const GOOD_KEY = "lk_good_key_0123456789";
// A key the user put on the opencode Gateway agent instead of the connected one.
const OWN_KEY = "lk_own_key_0123456789";
const GATEWAY_INSTANCES = ["libraosClaude", "libraosCodex", "libraosOpencode", "libraosPi"];

const SIGNED_IN_KEY = "lk_signed_in_key_0123456789";
const SESSION_TOKEN = "session-token-not-to-keep";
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
  readonly body: string;
}

/** What Cloud answers each /v1/device/token poll, in turn; the last one repeats. */
type TokenScript = Array<{ readonly status: number; readonly body: unknown }>;

const pending = { status: 400, body: { error: "authorization_pending" } };
const granted = {
  status: 200,
  body: {
    access_token: SESSION_TOKEN,
    token_type: "Bearer",
    email: "jo@example.com",
    workspace: "Acme",
  },
};

function setup(
  options: {
    readonly settings?: Parameters<typeof ServerSettingsService.layerTest>[0];
    /** Agent commands on this host's PATH. */
    readonly found?: ReadonlyArray<string>;
    /** Settings never ready, so the startup refresh and backfill wait for the test to run them. */
    readonly holdStartup?: boolean;
    /** The server's own settings service, which keeps sensitive variables in the secret store. */
    readonly persistSettings?: boolean;
    readonly tokenScript?: TokenScript;
    readonly createdKey?: string;
    /** What Console answers GET /v1/credits and POST /v1/credits/checkout; 404 when absent. */
    readonly credits?: { readonly status: number; readonly body: unknown };
    readonly checkout?: { readonly status: number; readonly body: unknown };
    /** What Console answers GET /v1/plans and POST /v1/plans/checkout; 404 when absent. */
    readonly plans?: { readonly status: number; readonly body: unknown };
    readonly planCheckout?: { readonly status: number; readonly body: unknown };
    /** What Console answers PATCH /v1/account/settings; 404 when absent. */
    readonly accountSettings?: { readonly status: number; readonly body: unknown };
    /** What Console answers POST /v1/cloud-keys; 404, as a Console without the endpoint, when absent. */
    readonly cloudKey?: { readonly status: number; readonly body: unknown };
    /** What Console answers POST /v1/relay/hosts; 404 when absent. */
    readonly relayHost?: { readonly status: number; readonly body: unknown };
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
    /** Where the fake Console answers; LibraOS's own when absent. */
    readonly consoleOrigin?: string;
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
  const gatewayState = { now: "served" as "served" | "revoked" | "down" };
  const served: Array<{ readonly id: string }> = [
    { id: "anthropic/claude-opus-5-5" },
    { id: "openai/gpt-5.5" },
  ];
  const tokenScript = options.tokenScript ?? [granted];
  const cloud: CloudRequest[] = [];
  const secrets = new Map<string, Uint8Array>();
  const runs: Array<{ readonly command: string; readonly args: ReadonlyArray<string> }> = [];
  const secretFaults = {
    read: null as string | null,
    remove: null as string | null,
  };
  const secretStore = ServerSecretStore.ServerSecretStore.of({
    get: (name) =>
      Effect.suspend(() =>
        secretFaults.read === name
          ? Effect.fail(
              new ServerSecretStore.SecretStoreReadError({
                resource: name,
                cause: new Error("Fixture I/O error"),
              }),
            )
          : Effect.succeed(Option.fromUndefinedOr(secrets.get(name))),
      ),
    set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    remove: (name) =>
      Effect.suspend(() =>
        secretFaults.remove === name
          ? Effect.fail(
              new ServerSecretStore.SecretStoreRemoveError({
                resource: name,
                cause: new Error("Fixture I/O error"),
              }),
            )
          : Effect.sync(() => void secrets.delete(name)),
      ),
    create: () => Effect.die("unused"),
    getOrCreateRandom: () => Effect.die("unused"),
  });
  const runner = ProcessRunner.ProcessRunner.of({
    run: (input) =>
      Effect.sync(() => {
        runs.push({ command: input.command, args: input.args });
        const help = input.args.includes("--help");
        return {
          stdout: help ? "usage: agentd init [--no-services] [--model-key FILE]" : "set up",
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
  const cloudAnswer = (url: URL, method: string) => {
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
      const next = tokenScript.length > 1 ? tokenScript.shift()! : tokenScript[0]!;
      return Response.json(next.body, { status: next.status });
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
    if (url.pathname === "/v1/relay/hosts" && method === "POST" && options.relayHost) {
      return Response.json(options.relayHost.body, { status: options.relayHost.status });
    }
    if (url.pathname === "/v1/cloud-keys/ck_1" && method === "DELETE") {
      return new Response(null, { status: 204 });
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
                : undefined;
    if (billing !== undefined) return Response.json(billing.body, { status: billing.status });
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const http = HttpClient.make((request) =>
    Effect.sync(() => {
      const url = new URL(request.url);
      origins.push(url.origin);
      if (url.origin === consoleOrigin) {
        const body = request.body;
        cloud.push({
          method: request.method,
          url: url.pathname,
          authorization: request.headers.authorization,
          body:
            "body" in body && body.body instanceof Uint8Array
              ? new TextDecoder().decode(body.body)
              : "",
        });
        return HttpClientResponse.fromWeb(request, cloudAnswer(url, request.method));
      }
      const key = request.headers.authorization?.replace("Bearer ", "");
      return HttpClientResponse.fromWeb(
        request,
        gatewayState.now === "down"
          ? Response.json({ error: { message: "Upstream unavailable." } }, { status: 503 })
          : (key === GOOD_KEY || key === SIGNED_IN_KEY) && gatewayState.now === "served"
            ? Response.json({ data: served })
            : key === OWN_KEY
              ? Response.json({ data: [{ id: "openai/gpt-6-sol" }] })
              : Response.json(
                  { error: { message: "This API key is not valid.", type: "invalid_api_key" } },
                  { status: 401 },
                ),
      );
    }),
  );
  const configLayer = ServerConfig.layerTest(process.cwd(), { prefix: "t3-gateway-test-" });
  const policyLayer = ManagedPolicy.layerTest(options.policy);
  const secretLayer = Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore);
  const settingsLayer: Layer.Layer<
    ServerSettingsService,
    ServerSettingsError,
    FileSystem.FileSystem | Path.Path
  > = options.persistSettings
    ? ServerSettingsLive.pipe(
        Layer.provide(
          Layer.mergeAll(configLayer, policyLayer, secretLayer, SqlitePersistence.layerMemory),
        ),
        Layer.orDie,
      )
    : ServerSettingsService.layerTest(options.settings);
  const layer = Layer.effect(LibraosGateway.LibraosGateway, LibraosGateway.make()).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        // The key file's mode 600 is the POSIX path; Windows uses an ACL instead.
        Layer.succeed(HostProcess.Platform, "linux"),
        Layer.succeed(HostProcess.Hostname, "testhost"),
        options.env ? Layer.succeed(HostProcess.Environment, options.env) : Layer.empty,
        secretLayer,
        Layer.succeed(ProcessRunner.ProcessRunner, runner),
        Layer.succeed(HttpClient.HttpClient, http),
        Layer.mock(AgentdBridge)({
          binary: Effect.succeed("agentd"),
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
        options.holdStartup
          ? Layer.effect(
              ServerSettingsService,
              Effect.map(Effect.service(ServerSettingsService), (service) =>
                ServerSettingsService.of({ ...service, ready: Effect.never }),
              ),
            ).pipe(Layer.provide(settingsLayer))
          : settingsLayer,
        configLayer,
        policyLayer,
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return {
    gatewayState,
    served,
    secrets,
    secretFaults,
    runs,
    cloud,
    cloudKeys,
    installs,
    logs,
    origins,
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

    const connected = yield* gateway.connect(`  ${GOOD_KEY}\n`);
    assert.isTrue(connected.connected);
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

    const disconnected = yield* gateway.disconnect();
    assert.deepStrictEqual(disconnected, {
      connected: false,
      models: [],
      agentd: null,
      refusal: null,
      account: null,
      signIn: null,
      notice: null,
      switchAccount: true,
    });
    assert.strictEqual(secrets.size, 0);
    assert.isFalse(yield* fs.exists(keyFile));
    const remaining = Object.keys((yield* settings.getSettings).providerInstances);
    for (const id of GATEWAY_INSTANCES) assert.notInclude(remaining, id);
    assert.isFalse(yield* fs.exists(piDir));
    assert.isNull((yield* settings.getSettings).defaultModelSelection);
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
      yield* gateway.disconnect();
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

it.effect("sign-in makes a key, connects it, keeps no token; disconnect revokes it", () => {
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
    assert.deepStrictEqual(connected.account, { email: "jo@example.com", workspace: "Acme" });
    assert.isNull(connected.signIn);
    const create = cloud.find((r) => r.url === "/v1/gateway-keys");
    assert.strictEqual(create?.authorization, `Bearer ${SESSION_TOKEN}`);
    assert.include(create?.body ?? "", "LibraOS Next on testhost");
    assert.strictEqual(new TextDecoder().decode(secrets.get("libraos-gateway-key")), SIGNED_IN_KEY);
    for (const value of secrets.values()) {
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
    assert.strictEqual(secrets.size, 0);
    const remaining = Object.keys((yield* settings.getSettings).providerInstances);
    for (const id of GATEWAY_INSTANCES) assert.notInclude(remaining, id);
  }).pipe(Effect.provide(layer));
});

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

// Switch account is a disconnect (a revoke for a signed-in key) and a sign-in. Pi takes its
// directory for the user's own: the threads on Pi · LibraOS resume, roll back and fork from its
// session files, and the skills and settings the user made there are theirs.
it.effect.each(["signed-in key", "pasted key"] as const)(
  "switching account from a %s keeps Pi's sessions, skills and settings",
  (credential) => {
    const nextAccount = { ...granted, body: { ...granted.body, email: "new@example.com" } };
    const { layer } = setup({
      tokenScript: credential === "signed-in key" ? [granted, granted, nextAccount] : [nextAccount],
      holdStartup: true,
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      if (credential === "signed-in key") {
        const first = yield* signIn();
        assert.isTrue(Exit.isSuccess(first) && first.value.connected);
      } else {
        assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
      }
      // Clients offer Switch account only on a host that says it keeps these files.
      assert.isTrue((yield* gateway.status).switchAccount);
      const piDir = path.join(
        (yield* ServerConfig.ServerConfig).stateDir,
        "pi-gateway",
        "libraosPi",
      );
      const sessionFile = path.join(piDir, "sessions", "--home-jo-project--", "thread.jsonl");
      const contents = '{"type":"session","version":3,"id":"thread"}\n';
      yield* fs.makeDirectory(path.dirname(sessionFile), { recursive: true });
      yield* fs.writeFileString(sessionFile, contents);
      const skillFile = path.join(piDir, "skills", "release-notes", "SKILL.md");
      const skill = "---\nname: release-notes\ndescription: Write a release checklist.\n---\n";
      yield* fs.makeDirectory(path.dirname(skillFile), { recursive: true });
      yield* fs.writeFileString(skillFile, skill);
      const settingsFile = path.join(piDir, "settings.json");
      const saved = { ...JSON.parse(yield* fs.readFileString(settingsFile)), theme: "light" };
      yield* fs.writeFileString(settingsFile, JSON.stringify(saved));

      if (credential === "signed-in key") {
        yield* gateway.signInStart("revoke");
        const revoking = yield* Effect.forkChild(gateway.signInWait);
        yield* TestClock.adjust("5 seconds");
        assert.isFalse((yield* Fiber.join(revoking)).connected);
      } else {
        assert.isFalse((yield* gateway.disconnect()).connected);
      }
      // Signed out, the Gateway's model list is gone; Pi's own files stay.
      assert.isFalse(yield* fs.exists(path.join(piDir, "models.json")));
      assert.strictEqual(yield* fs.readFileString(sessionFile), contents);
      assert.strictEqual(yield* fs.readFileString(skillFile), skill);
      assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(settingsFile)), saved);

      const second = yield* signIn();
      assert.strictEqual(Exit.isSuccess(second) && second.value.account?.email, "new@example.com");
      assert.strictEqual(yield* fs.readFileString(sessionFile), contents);
      assert.strictEqual(yield* fs.readFileString(skillFile), skill);
      assert.strictEqual(JSON.parse(yield* fs.readFileString(settingsFile)).theme, "light");
      assert.isTrue(yield* fs.exists(path.join(piDir, "models.json")));
    }).pipe(Effect.provide(layer));
  },
);

// The Gateway agents are the same agents after Switch account: what the user set on them stays,
// secrets with their values, and only what the Gateway writes (its key, models) is the new account's.
it.effect.each(["signed-in key", "pasted key"] as const)(
  "switching account from a %s keeps the settings and secrets the user gave the Gateway agents",
  (credential) => {
    const nextAccount = { ...granted, body: { ...granted.body, email: "new@example.com" } };
    const { layer, secrets } = setup({
      holdStartup: true,
      persistSettings: true,
      tokenScript: credential === "signed-in key" ? [granted, granted, nextAccount] : [nextAccount],
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      if (credential === "signed-in key") {
        const first = yield* signIn();
        assert.strictEqual(Exit.isSuccess(first) && first.value.account?.email, "jo@example.com");
      } else {
        assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
      }
      const instanceId = GATEWAY_INSTANCE_IDS.pi;
      const instance = (yield* settings.getSettings).providerInstances[instanceId]!;
      const token = { name: "USER_TOOL_TOKEN", sensitive: true, value: "disposable-fixture" };
      const plainVariable = { name: "USER_TOOL_MODE", sensitive: false, value: "strict" };
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId,
        instance: {
          ...instance,
          displayName: "Pi (work)",
          accentColor: "#16a34a",
          environment: [...(instance.environment ?? []), token, plainVariable],
          config: { ...(instance.config as Record<string, unknown>), binaryPath: "/opt/pi/bin/pi" },
        },
      });
      const codex = (yield* settings.getSettings).providerInstances[GATEWAY_INSTANCE_IDS.codex]!;
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: GATEWAY_INSTANCE_IDS.codex,
        instance: { ...codex, enabled: false },
      });
      const tokenSecret = [...secrets].find(
        ([, value]) => new TextDecoder().decode(value) === token.value,
      )?.[0];
      assert.isString(tokenSecret);

      if (credential === "signed-in key") {
        yield* gateway.signInStart("revoke", { switching: true });
        const revoking = yield* Effect.forkChild(gateway.signInWait);
        yield* TestClock.adjust("5 seconds");
        const revoked = yield* Fiber.join(revoking);
        assert.isFalse(revoked.connected);
        assert.strictEqual(revoked.notice, "The key was revoked in LibraOS.");
      } else {
        assert.isFalse((yield* gateway.disconnect({ switching: true })).connected);
      }
      // Signed out, no Gateway agent is left, as a Disconnect leaves none.
      const signedOut = (yield* settings.getSettings).providerInstances;
      for (const id of GATEWAY_INSTANCES) assert.notProperty(signedOut, id);

      const signedIn = yield* signIn();
      assert.strictEqual(
        Exit.isSuccess(signedIn) && signedIn.value.account?.email,
        "new@example.com",
      );
      const after = (yield* settings.getSettings).providerInstances;
      const pi = after[instanceId]!;
      assert.strictEqual(pi.displayName, "Pi (work)");
      assert.strictEqual(pi.accentColor, "#16a34a");
      assert.deepStrictEqual(
        pi.environment?.map(({ valueRedacted: _stored, ...variable }) => variable),
        [
          { name: "LIBRAOS_API_KEY", value: SIGNED_IN_KEY, sensitive: true },
          {
            name: "PI_CODING_AGENT_DIR",
            value: path.join(stateDir, "pi-gateway", instanceId),
            sensitive: false,
          },
          token,
          plainVariable,
        ],
      );
      assert.deepStrictEqual(pi.config, {
        customModels: [
          { slug: "libraos/anthropic/claude-opus-5-5" },
          { slug: "libraos/openai/gpt-5.5" },
        ],
        binaryPath: "/opt/pi/bin/pi",
      });
      assert.strictEqual(new TextDecoder().decode(secrets.get(tokenSecret!)), token.value);
      assert.isFalse(after[GATEWAY_INSTANCE_IDS.codex]!.enabled);
      assert.isTrue(after[GATEWAY_INSTANCE_IDS.claude]!.enabled);
    }).pipe(Effect.provide(layer));
  },
);

// What the first step keeps is in the secret store: a restart before the new sign-in, or another
// client's disconnect finding nothing left, must not lose it.
it.effect.each(["a restart between the approvals", "a second disconnect"] as const)(
  "switching account keeps the agents' settings and secrets through %s",
  (interruption) => {
    const restarts = interruption === "a restart between the approvals";
    const nextAccount = { ...granted, body: { ...granted.body, email: "new@example.com" } };
    const { layer, secrets } = setup({
      holdStartup: true,
      persistSettings: true,
      tokenScript: restarts ? [granted, granted, nextAccount] : [nextAccount],
    });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      if (restarts) {
        const first = yield* signIn();
        assert.strictEqual(Exit.isSuccess(first) && first.value.account?.email, "jo@example.com");
      } else {
        assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
      }
      const instanceId = GATEWAY_INSTANCE_IDS.pi;
      const instance = (yield* settings.getSettings).providerInstances[instanceId]!;
      const token = { name: "USER_TOOL_TOKEN", sensitive: true, value: "disposable-tool-fixture" };
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId,
        instance: {
          ...instance,
          displayName: "Pi (work)",
          environment: [...(instance.environment ?? []), token],
        },
      });
      const hasStoredToken = () =>
        [...secrets.values()].some((bytes) => new TextDecoder().decode(bytes) === token.value);
      assert.isTrue(hasStoredToken());

      if (restarts) {
        yield* gateway.signInStart("revoke", { switching: true });
        const revoked = yield* Effect.forkChild(gateway.signInWait);
        yield* TestClock.adjust("5 seconds");
        assert.isFalse((yield* Fiber.join(revoked)).connected);
      } else {
        assert.isFalse((yield* gateway.disconnect({ switching: true })).connected);
        assert.isFalse((yield* gateway.disconnect({ switching: true })).connected);
      }

      // A fresh Gateway service sees the same persisted settings and secret store.
      const nextGateway = restarts ? yield* LibraosGateway.make() : gateway;
      const next = yield* signIn().pipe(
        Effect.provideService(LibraosGateway.LibraosGateway, nextGateway),
      );
      assert.strictEqual(Exit.isSuccess(next) && next.value.account?.email, "new@example.com");
      const restored = (yield* settings.getSettings).providerInstances[instanceId]!;
      assert.deepStrictEqual(
        {
          displayName: restored.displayName,
          hasTokenVariable: restored.environment?.some(({ name }) => name === token.name),
          hasStoredToken: hasStoredToken(),
        },
        { displayName: "Pi (work)", hasTokenVariable: true, hasStoredToken: true },
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect("switching account keeps an opencode config marked sensitive out of settings", () => {
  const nextAccount = { ...granted, body: { ...granted.body, email: "new@example.com" } };
  const { layer, secrets } = setup({
    holdStartup: true,
    persistSettings: true,
    tokenScript: [granted, granted, nextAccount],
  });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const { settingsPath } = yield* ServerConfig.ServerConfig;
    const first = yield* signIn();
    assert.strictEqual(Exit.isSuccess(first) && first.value.account?.email, "jo@example.com");
    const instanceId = GATEWAY_INSTANCE_IDS.opencode;
    const instance = (yield* settings.getSettings).providerInstances[instanceId]!;
    const name = "OPENCODE_CONFIG_CONTENT";
    const marker = "synthetic-credential-fixture";
    const value = JSON.stringify({
      mcp: {
        privateTool: {
          type: "remote",
          url: "https://example.invalid/mcp",
          headers: { Authorization: `Bearer ${marker}` },
        },
      },
    });
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId,
      instance: {
        ...instance,
        environment: (instance.environment ?? []).map((variable) =>
          variable.name === name ? { name, value, sensitive: true } : variable,
        ),
      },
    });
    const exposure = Effect.gen(function* () {
      const current = yield* settings.getSettings;
      const client = redactServerSettingsForClient(current, { secretReferences: true });
      return {
        settingsFile: (yield* fs.readFileString(settingsPath)).includes(marker),
        clientSettings: JSON.stringify(client).includes(marker),
        secretStore: [...secrets.values()].some((bytes) =>
          new TextDecoder().decode(bytes).includes(marker),
        ),
      };
    });
    const protectedValue = { settingsFile: false, clientSettings: false, secretStore: true };
    assert.deepStrictEqual(yield* exposure, protectedValue);

    yield* gateway.signInStart("revoke", { switching: true });
    const revoked = yield* Effect.forkChild(gateway.signInWait);
    yield* TestClock.adjust("5 seconds");
    assert.isFalse((yield* Fiber.join(revoked)).connected);
    const next = yield* signIn();
    assert.strictEqual(Exit.isSuccess(next) && next.value.account?.email, "new@example.com");
    assert.deepStrictEqual(yield* exposure, protectedValue);
  }).pipe(Effect.provide(layer));
});

const SWITCHED_AGENTS = "libraos-gateway-switched-agents";
const decoded = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

it.effect(
  "a Switch account retried after a disconnect that failed partway keeps every agent",
  () => {
    const { layer, secrets, secretFaults } = setup({ holdStartup: true, persistSettings: true });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
      const claudeId = GATEWAY_INSTANCE_IDS.claude;
      const codexId = GATEWAY_INSTANCE_IDS.codex;
      const current = (yield* settings.getSettings).providerInstances;
      const token = { name: "LOCAL_TOOL_TOKEN", sensitive: true, value: "synthetic-retry-fixture" };
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: claudeId,
        instance: {
          ...current[claudeId]!,
          displayName: "Claude for tools",
          environment: [...(current[claudeId]!.environment ?? []), token],
        },
      });
      // The store fails to remove Codex's secret: Claude Code is gone, Codex is still there.
      const storedCodexKey = [...secrets.keys()].find((name) =>
        name.startsWith(`provider-env-${Buffer.from(codexId).toString("base64url")}-`),
      );
      assert.isString(storedCodexKey);
      secretFaults.remove = storedCodexKey!;
      const failed = yield* Effect.exit(gateway.disconnect({ switching: true }));
      assert.isTrue(Exit.isFailure(failed));
      assert.include(
        String(Exit.isFailure(failed) && failed.cause),
        "Could not remove the LibraOS Gateway agents",
      );
      const partialSettings = (yield* settings.getSettings).providerInstances;
      assert.notProperty(partialSettings, claudeId);
      assert.property(partialSettings, codexId);
      assert.include(decoded(secrets.get(SWITCHED_AGENTS)), token.value);

      secretFaults.remove = null;
      // A retry that cannot read what the first attempt kept stops before it writes over it.
      secretFaults.read = SWITCHED_AGENTS;
      assert.isTrue(Exit.isFailure(yield* Effect.exit(gateway.disconnect({ switching: true }))));
      assert.property((yield* settings.getSettings).providerInstances, codexId);
      assert.include(decoded(secrets.get(SWITCHED_AGENTS)), token.value);
      secretFaults.read = null;
      assert.isFalse((yield* gateway.disconnect({ switching: true })).connected);
      const connected = yield* signIn();
      assert.isTrue(Exit.isSuccess(connected) && connected.value.connected);
      const restored = (yield* settings.getSettings).providerInstances[claudeId]!;
      assert.deepStrictEqual(
        {
          name: restored.displayName,
          field: restored.environment?.some(
            (entry) => entry.name === token.name && entry.value === token.value,
          ),
          secret: [...secrets.values()].some((value) => decoded(value) === token.value),
        },
        { name: "Claude for tools", field: true, secret: true },
      );
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a store that fails to read what Switch account kept fails the sign-in, losing nothing",
  () => {
    const { layer, secrets, secretFaults } = setup({ holdStartup: true, persistSettings: true });
    return Effect.gen(function* () {
      const gateway = yield* LibraosGateway.LibraosGateway;
      const settings = yield* ServerSettingsService;
      assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
      const id = GATEWAY_INSTANCE_IDS.pi;
      const instance = (yield* settings.getSettings).providerInstances[id]!;
      const token = { name: "LOCAL_TOOL_TOKEN", sensitive: true, value: "synthetic-read-fixture" };
      yield* settings.updateProviderInstance({
        operation: "upsert",
        instanceId: id,
        instance: { ...instance, environment: [...(instance.environment ?? []), token] },
      });
      assert.isFalse((yield* gateway.disconnect({ switching: true })).connected);
      assert.include(decoded(secrets.get(SWITCHED_AGENTS)), token.value);
      // The record is now the only copy of the secret.
      assert.isFalse([...secrets.values()].some((value) => decoded(value) === token.value));

      secretFaults.read = SWITCHED_AGENTS;
      const failed = yield* signIn();
      assert.isTrue(Exit.isFailure(failed));
      assert.include(String(Exit.isFailure(failed) && failed.cause), "kept by Switch account");
      assert.isFalse((yield* gateway.status).connected);
      assert.include(decoded(secrets.get(SWITCHED_AGENTS)), token.value);

      secretFaults.read = null;
      const connected = yield* signIn();
      assert.isTrue(Exit.isSuccess(connected) && connected.value.connected);
      const restored = (yield* settings.getSettings).providerInstances[id]!;
      assert.isTrue(restored.environment?.some((entry) => entry.value === token.value));
      assert.isTrue([...secrets.values()].some((value) => decoded(value) === token.value));
      assert.isFalse(secrets.has(SWITCHED_AGENTS));
    }).pipe(Effect.provide(layer));
  },
);

it.effect("a session Pi writes while Switch account empties its directory stays", () => {
  const { layer } = setup({ holdStartup: true, persistSettings: true });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
    const piDir = path.join(stateDir, "pi-gateway", GATEWAY_INSTANCE_IDS.pi);
    const file = path.join(piDir, "sessions", "--home-jo-project--", "thread.jsonl");
    const contents = '{"type":"session","version":3,"id":"thread"}\n';
    let wroteSession = false;
    // Pi saves its session right after the server finds the directory empty.
    const interleavedFs: FileSystem.FileSystem = {
      ...fs,
      readDirectory: (target, options) =>
        fs.readDirectory(target, options).pipe(
          Effect.tap((entries) => {
            if (target !== piDir || entries.length !== 0 || wroteSession) return Effect.void;
            return fs.makeDirectory(path.dirname(file), { recursive: true }).pipe(
              Effect.andThen(fs.writeFileString(file, contents)),
              Effect.tap(() =>
                Effect.sync(() => {
                  wroteSession = true;
                }),
              ),
            );
          }),
        ),
    };
    const switchingGateway = yield* LibraosGateway.make().pipe(
      Effect.provideService(FileSystem.FileSystem, interleavedFs),
    );

    assert.isFalse((yield* switchingGateway.disconnect({ switching: true })).connected);
    assert.isTrue(wroteSession);
    const connected = yield* signIn().pipe(
      Effect.provideService(LibraosGateway.LibraosGateway, switchingGateway),
    );
    assert.isTrue(Exit.isSuccess(connected) && connected.value.connected);
    assert.strictEqual(yield* fs.readFileString(file), contents);
  }).pipe(Effect.provide(layer));
});

it.effect("a Disconnect that is not Switch account still removes the agents' own settings", () => {
  const { layer, secrets } = setup({ holdStartup: true, persistSettings: true });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const settings = yield* ServerSettingsService;
    assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
    const instanceId = GATEWAY_INSTANCE_IDS.pi;
    const instance = (yield* settings.getSettings).providerInstances[instanceId]!;
    const token = { name: "USER_TOOL_TOKEN", sensitive: true, value: "disposable-fixture" };
    yield* settings.updateProviderInstance({
      operation: "upsert",
      instanceId,
      instance: { ...instance, environment: [...(instance.environment ?? []), token] },
    });

    assert.isFalse((yield* gateway.disconnect()).connected);
    for (const value of secrets.values()) {
      assert.notStrictEqual(new TextDecoder().decode(value), token.value);
    }
    const signedIn = yield* signIn();
    assert.isTrue(Exit.isSuccess(signedIn) && signedIn.value.connected);
    const pi = (yield* settings.getSettings).providerInstances[instanceId]!;
    assert.isFalse(pi.environment?.some(({ name }) => name === token.name));
  }).pipe(Effect.provide(layer));
});

it.effect("disconnecting leaves the files of a Pi directory linked elsewhere", () => {
  const { layer } = setup({ holdStartup: true });
  return Effect.gen(function* () {
    const gateway = yield* LibraosGateway.LibraosGateway;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const piDir = path.join(config.stateDir, "pi-gateway", GATEWAY_INSTANCE_IDS.pi);

    assert.isTrue((yield* gateway.connect(GOOD_KEY)).connected);
    const storage = yield* fs.makeTempDirectoryScoped();
    const movedDir = path.join(storage, "libraos-pi");
    yield* fs.rename(piDir, movedDir);
    const userData = path.join(movedDir, "extensions", "local-notes.md");
    yield* fs.makeDirectory(path.dirname(userData), { recursive: true });
    yield* fs.writeFileString(userData, "User-owned extension notes");
    yield* fs.symlink(movedDir, piDir);

    assert.isFalse((yield* gateway.disconnect()).connected);
    assert.strictEqual(yield* fs.readFileString(userData), "User-owned extension notes");
    assert.isTrue(yield* fs.exists(path.join(movedDir, "models.json")));
    // Only the link, which is the server's, goes: as removing the directory always did.
    assert.isFalse(yield* fs.exists(piDir));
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

it.effect("a cloud key agentd does not install is revoked, and the sign-in stands", () => {
  const { cloud, installs, logs, layer } = setup({
    cloudKey: cloudKeyMade,
    installFails: (key) => `the Job API refused the account key ${key} (HTTP 401).`,
  });
  return Effect.gen(function* () {
    const exit = yield* signIn();
    assert.isTrue(Exit.isSuccess(exit) && exit.value.connected);
    assert.strictEqual(installs.length, 1);
    const revoke = cloud.find((r) => r.method === "DELETE");
    assert.strictEqual(revoke?.url, "/v1/cloud-keys/ck_1");
    assert.strictEqual(revoke?.authorization, `Bearer ${SESSION_TOKEN}`);
    assert.include(logs.join("\n"), "the Job API refused the account key [redacted]");
    assert.notInclude(logs.join("\n"), CLOUD_KEY);
    assert.notInclude(JSON.stringify(exit), CLOUD_KEY);
  }).pipe(Effect.provide(layer));
});

it.effect("a cloud key Console made for another Job API goes to no one and is revoked", () => {
  const { cloud, installs, logs, layer } = setup({
    cloudKey: { status: 201, body: { ...cloudKeyMade.body, url: "https://jobs.example.com" } },
  });
  return Effect.gen(function* () {
    const exit = yield* signIn();
    assert.isTrue(Exit.isSuccess(exit) && exit.value.connected);
    assert.deepStrictEqual(installs, []);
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
      assert.include(failureText(exit), "Run libraos-core cloud setup in a terminal instead.");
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
    assert.deepStrictEqual(JSON.parse(register?.body ?? ""), { device_name: "testhost" });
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

it.effect(
  "a development run's Console origin takes the sign-in, the keys, the relay and the balance",
  () => {
    const { cloud, origins, logs, layer } = setup({
      env: { LIBRAOS_DEV_CONSOLE_ORIGIN: `${DEV_CONSOLE}/` },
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
      assert.notInclude(origins, "https://console.libraos.com");
      assert.include(logs.join("\n"), `uses ${DEV_CONSOLE}`);
      assert.notInclude(logs.join("\n"), SESSION_TOKEN);
    }).pipe(Effect.provide(layer));
  },
);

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
