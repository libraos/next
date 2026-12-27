import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import { ServerSettingsError, type ServerSettings } from "@t3tools/contracts/settings";
import { CommandAvailability } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import * as CustomGateway from "./CustomGateway.ts";
import { customGatewayInstances, gatewayProviderInstances } from "./gatewaySetup.ts";
import { SystemCertificateRefresh } from "../agentd/systemCertificates.ts";
import * as GatewayMcp from "../agentd/GatewayMcp.ts";

const URL = "https://gw.example.com";
const HOST = "gw.example.com";

const instance = (settings: ServerSettings, id: string) =>
  settings.providerInstances[ProviderInstanceId.make(id)];

function setup(
  /** An Error is what fetch throws when the request fails before any answer. */
  answer: (url: string) => Response | Error,
  options: {
    /** Settings beside the user's own agents; the startup backfill then waits for the test. */
    readonly before?: Pick<ServerSettings, "customGateways" | "providerInstances">;
    readonly gatewayMcp?: Layer.Layer<GatewayMcp.GatewayMcpService>;
  } = {},
) {
  const secrets = new Map<string, Uint8Array>();
  const asked: Array<{ readonly url: string; readonly authorization: string | undefined }> = [];
  const secretStore = ServerSecretStore.ServerSecretStore.of({
    get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
    set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
    remove: (name) => Effect.sync(() => void secrets.delete(name)),
    create: () => Effect.die("unused"),
    getOrCreateRandom: () => Effect.die("unused"),
  });
  const http = HttpClient.make((request) =>
    Effect.suspend(() => {
      asked.push({ url: request.url, authorization: request.headers.authorization });
      const answered = answer(request.url);
      return answered instanceof Error
        ? Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, cause: answered }),
            }),
          )
        : Effect.succeed(HttpClientResponse.fromWeb(request, answered));
    }),
  );
  // The user's own Codex agent and a connected LibraOS Gateway, which a custom gateway leaves be.
  const own = {
    codex: { driver: "codex", displayName: "My Codex", enabled: true, config: {} },
    ...Object.fromEntries(
      gatewayProviderInstances("lk_test_key_123456", [{ id: "openai/gpt-5.5" }], "/pi").map(
        ({ instanceId, instance }) => [instanceId, instance],
      ),
    ),
  };
  const layer = Layer.effect(CustomGateway.CustomGateway, CustomGateway.make()).pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(ServerSecretStore.ServerSecretStore, secretStore),
        Layer.succeed(HttpClient.HttpClient, http),
        options.before === undefined
          ? ServerSettingsService.layerTest({ providerInstances: own as never })
          : Layer.effect(
              ServerSettingsService,
              Effect.map(Effect.service(ServerSettingsService), (service) =>
                ServerSettingsService.of({ ...service, ready: Effect.never }),
              ),
            ).pipe(
              Layer.provide(
                ServerSettingsService.layerTest({
                  customGateways: options.before.customGateways,
                  providerInstances: { ...own, ...options.before.providerInstances } as never,
                }),
              ),
            ),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-custom-gateway-test-" }),
        // No other agent on the host, so a gateway's Pi agent becomes the first-run default.
        Layer.succeed(CommandAvailability, () => Effect.succeed(false)),
        options.gatewayMcp ?? Layer.empty,
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return { secrets, asked, own, layer };
}

const served = () => Response.json({ data: [{ id: "m1" }] });

it.effect("add leaves the models a gateway marks as video or audio out of chat", () => {
  const { layer } = setup(() =>
    Response.json({
      data: [{ id: "m1" }, { id: "minimax-h3", type: "video" }, { id: "tts-1", type: "audio" }],
    }),
  );
  return Effect.gen(function* () {
    const result = yield* (yield* CustomGateway.CustomGateway).add({
      url: URL,
      format: "openai",
      key: "k1",
      name: "GW",
    });
    assert.strictEqual(result.kind, "added");
    if (result.kind !== "added") return;
    assert.strictEqual(result.gateway.modelCount, 1);
    const settings = yield* (yield* ServerSettingsService).getSettings;
    const codex = instance(settings, `gw-${result.gateway.id}-codex`);
    assert.deepStrictEqual(
      (codex?.config as { customModels?: unknown } | undefined)?.customModels,
      [{ slug: "m1" }],
    );
  }).pipe(Effect.provide(layer));
});

it.effect("a gateway's video, image and audio models are listed beside its chat models", () => {
  let data: ReadonlyArray<{ id: string; type?: string }> = [
    { id: "m1" },
    { id: "minimax-h3", type: "video" },
    { id: "flux-2", type: "image" },
    { id: "tts-1", type: "audio" },
    { id: "embed-3", type: "embedding" },
  ];
  const { layer } = setup(() => Response.json({ data }));
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const added = yield* gateways.add({ url: URL, format: "openai", key: "k1", name: "GW" });
    if (added.kind !== "added") return assert.fail(added.message);
    const media = [
      { id: "minimax-h3", kind: "video" },
      { id: "flux-2", kind: "image" },
      { id: "tts-1", kind: "audio" },
      { id: "embed-3", kind: "other" },
    ] as const;
    assert.deepStrictEqual(added.gateway.models, ["m1"]);
    assert.deepStrictEqual(added.gateway.mediaModels, media);
    assert.deepStrictEqual((yield* gateways.list).gateways[0]?.mediaModels, media);

    data = [{ id: "m1" }, { id: "veo-4", type: "video" }];
    const refreshed = yield* gateways.refreshModels(added.gateway.id);
    assert.deepStrictEqual(refreshed.gateways[0]?.models, ["m1"]);
    assert.deepStrictEqual(refreshed.gateways[0]?.mediaModels, [{ id: "veo-4", kind: "video" }]);
  }).pipe(Effect.provide(layer));
});

it.effect("add makes only the agents asked for", () => {
  const { layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({
      url: URL,
      format: "openai",
      key: "k1",
      agents: ["opencode"],
    });
    assert.strictEqual(result.kind, "added");
    if (result.kind !== "added") return;
    const id = result.gateway.id;
    const instances = Object.keys(
      (yield* (yield* ServerSettingsService).getSettings).providerInstances,
    );
    assert.include(instances, `gw-${id}-opencode`);
    assert.notInclude(instances, `gw-${id}-codex`);
    assert.deepStrictEqual((yield* gateways.list).gateways, [
      {
        id,
        name: HOST,
        url: URL,
        format: "openai",
        hasKey: true,
        agents: ["opencode"],
        modelCount: 1,
        models: ["m1"],
        hiddenModels: [],
        mediaModels: [],
      },
    ]);
    const none = yield* gateways
      .add({ url: URL, format: "openai", key: "k1", agents: ["claude"] })
      .pipe(Effect.flip);
    assert.strictEqual(none.message, "Pick at least one agent that works with this format.");
  }).pipe(Effect.provide(layer));
});

it.effect("add names the gateway after its url's host", () => {
  const { secrets, asked, layer } = setup(served);
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({
      url: `${URL}/`,
      format: "openai",
      key: " k1 ",
      name: " ",
    });
    assert.strictEqual(result.kind, "added");
    if (result.kind !== "added") return;
    assert.deepInclude(result.gateway, { name: HOST, url: URL, hasKey: true, modelCount: 1 });
    assert.deepStrictEqual(asked, [
      { url: `${URL}/v1/models`, authorization: "Bearer k1" },
      { url: `${URL}/v1/coding-agents`, authorization: "Bearer k1" },
    ]);
    const id = result.gateway.id;
    assert.match(id, /^[a-z0-9]{8}$/);
    assert.strictEqual(new TextDecoder().decode(secrets.get(`custom-gateway-key-${id}`)), "k1");
    const settings = yield* (yield* ServerSettingsService).getSettings;
    assert.deepStrictEqual(settings.customGateways, [
      { id, name: HOST, url: URL, format: "openai", modelAgents: {} },
    ]);
    const instances = Object.keys(settings.providerInstances);
    assert.include(instances, `gw-${id}-codex`);
    assert.include(instances, `gw-${id}-opencode`);
    assert.include(instances, `gw-${id}-pi`);
    assert.notInclude(instances, `gw-${id}-claude`);
    assert.deepStrictEqual(result.gateway.agents, ["codex", "opencode", "pi"]);
    assert.deepStrictEqual(yield* gateways.list, { gateways: [result.gateway] });

    // Pi reaches this gateway alone; models.json names the key's variable, not the key.
    const piDir = path.join(
      (yield* ServerConfig.ServerConfig).stateDir,
      "pi-gateway",
      `gw-${id}-pi`,
    );
    const pi = instance(settings, `gw-${id}-pi`);
    assert.strictEqual(pi?.displayName, `Pi · ${HOST}`);
    assert.deepStrictEqual(pi?.environment, [
      { name: "CUSTOM_GATEWAY_API_KEY", value: "k1", sensitive: true },
      { name: "PI_CODING_AGENT_DIR", value: piDir, sensitive: false },
    ]);
    assert.deepStrictEqual(pi?.config, { customModels: [{ slug: `gw_${id}/m1` }] });
    assert.deepStrictEqual(JSON.parse(yield* fs.readFileString(path.join(piDir, "models.json"))), {
      providers: {
        [`gw_${id}`]: {
          baseUrl: `${URL}/v1`,
          api: "openai-completions",
          apiKey: "$CUSTOM_GATEWAY_API_KEY",
          models: [{ id: "m1" }],
        },
      },
    });
    assert.deepStrictEqual(settings.defaultModelSelection, {
      instanceId: ProviderInstanceId.make(`gw-${id}-pi`),
      model: "default",
    });
  }).pipe(Effect.provide(layer));
});

it.effect("adding both formats reads one model list and saves one gateway with five agents", () => {
  const { asked, layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({ url: `${URL}/v1/`, format: "both", key: "k1" });
    if (result.kind !== "added") return assert.fail(result.message);
    assert.deepStrictEqual(result.gateway.agents, [
      "claude",
      "codex",
      "opencode",
      "pi",
      "antigravity",
    ]);
    // An endpoint without a coding agents read or a Gemini list gives every agent every model.
    assert.deepStrictEqual(asked, [
      { url: `${URL}/v1/models`, authorization: "Bearer k1" },
      { url: `${URL}/v1/coding-agents`, authorization: "Bearer k1" },
      { url: `${URL}/v1beta/models`, authorization: undefined },
    ]);
    assert.deepStrictEqual(yield* gateways.list, { gateways: [result.gateway] });
    const settings = yield* ServerSettingsService;
    const antigravity = instance(
      yield* settings.getSettings,
      `gw-${result.gateway.id}-antigravity`,
    );
    assert.strictEqual(antigravity?.displayName, `Antigravity · ${HOST}`);
    assert.deepStrictEqual(antigravity?.environment, [
      { name: "GOOGLE_GEMINI_BASE_URL", value: URL, sensitive: false },
    ]);
    // The key is the secret `apiKey` setting only, never an environment variable.
    assert.deepInclude(antigravity?.config, { authMethod: "gemini-api-key", apiKey: "k1" });
    yield* gateways.remove(result.gateway.id);
    assert.isUndefined(
      instance(yield* settings.getSettings, `gw-${result.gateway.id}-antigravity`),
    );
  }).pipe(Effect.provide(layer));
});

it.effect("a Computing Gateway's models reach only the agents it lets use them", () => {
  const chat = { "/v1/chat/completions": "yes", "/v1/messages": "yes" };
  const held = (model: string, agents: ReadonlyArray<string>) => ({
    model,
    subscription_login: agents.length > 0 ? "yes" : "no",
    subscription_held_to: agents,
    coding_agent_rule: "no",
    coding_agent_rule_held_to: [],
  });
  const { layer } = setup((url) =>
    url.endsWith("/v1/models")
      ? Response.json({
          data: [
            { id: "acme/coder-35b", type: "chat", endpoints: chat },
            { id: "acme/embedding-8b", type: "chat", endpoints: chat },
            { id: "claude-sonnet-9-1", type: "chat", endpoints: chat },
            { id: "gpt-9.2-sol", type: "chat", endpoints: chat },
            {
              id: "gemini-9-flash",
              type: "chat",
              endpoints: {
                "/v1/chat/completions": "no",
                "/v1beta/models/{model}:generateContent": "yes",
              },
            },
          ],
        })
      : url.endsWith("/v1/coding-agents")
        ? Response.json({
            coding_agent_rule: { enabled: false, setting_read: true },
            models: [
              held("acme/coder-35b", []),
              held("claude-sonnet-9-1", ["claude_code"]),
              held("gpt-9.2-sol", ["codex"]),
            ],
          })
        : new Response("not found", { status: 404 }),
  );
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({ url: URL, format: "both", key: "k1", name: "GW" });
    if (result.kind !== "added") return assert.fail(result.message);
    const id = result.gateway.id;
    assert.deepStrictEqual(result.gateway.mediaModels, [
      { id: "acme/embedding-8b", kind: "other" },
    ]);
    const settings = yield* (yield* ServerSettingsService).getSettings;
    assert.deepStrictEqual(settings.customGateways[0]?.modelAgents, {
      "claude-sonnet-9-1": ["claude"],
      "gpt-9.2-sol": ["codex"],
      "gemini-9-flash": ["antigravity"],
    });
    const slugs = (agent: string) =>
      (
        instance(settings, `gw-${id}-${agent}`)?.config as
          | { customModels?: ReadonlyArray<{ slug: string }> }
          | undefined
      )?.customModels?.map((model) => model.slug);
    assert.deepStrictEqual(slugs("claude"), ["acme/coder-35b", "claude-sonnet-9-1"]);
    assert.deepStrictEqual(slugs("codex"), ["acme/coder-35b", "gpt-9.2-sol"]);
    assert.deepStrictEqual(slugs("antigravity"), ["gemini-9-flash"]);
    // The list keeps every model its agents share among them.
    assert.sameMembers(
      [...(yield* gateways.list).gateways[0]!.models],
      ["acme/coder-35b", "claude-sonnet-9-1", "gpt-9.2-sol", "gemini-9-flash"],
    );
  }).pipe(Effect.provide(layer));
});

it.effect("a gateway in both formats leaves Antigravity out when it is unchecked", () => {
  const { layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({
      url: URL,
      format: "both",
      key: "k1",
      agents: ["claude", "codex", "opencode", "pi"],
    });
    if (result.kind !== "added") return assert.fail(result.message);
    assert.deepStrictEqual(result.gateway.agents, ["claude", "codex", "opencode", "pi"]);
    const instances = Object.keys(
      (yield* (yield* ServerSettingsService).getSettings).providerInstances,
    );
    assert.notInclude(instances, `gw-${result.gateway.id}-antigravity`);
    // One format alone serves no Gemini: Antigravity asked for there is refused.
    const refused = yield* gateways
      .add({ url: URL, format: "openai", key: "k1", agents: ["antigravity"] })
      .pipe(Effect.flip);
    assert.strictEqual(refused.message, "Pick at least one agent that works with this format.");
  }).pipe(Effect.provide(layer));
});

it.effect("extending either legacy format adds the other agent to the same saved gateway", () => {
  const { layer, secrets, asked } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const settings = yield* ServerSettingsService;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    for (const format of ["openai", "anthropic"] as const) {
      const added = yield* gateways.add({
        url: `${URL}/v1`,
        name: "Work",
        format,
        ...(format === "anthropic" ? { key: "k1" } : {}),
        models: ["vendor/m1", "m2"],
      });
      if (added.kind !== "added") return assert.fail(added.message);
      const id = added.gateway.id;
      yield* gateways.setHiddenModels(id, ["m2"]);
      if (format === "openai") {
        const error = yield* gateways.add({ extendId: id }).pipe(Effect.flip);
        assert.strictEqual(error.message, "Claude Code needs a key for this gateway.");
        assert.strictEqual(
          (yield* settings.getSettings).customGateways.find((g) => g.id === id)?.format,
          "openai",
        );
      }

      const extended = yield* gateways.add({
        extendId: id,
        ...(format === "openai" ? { key: "k1" } : {}),
      });
      if (extended.kind !== "added") return assert.fail(extended.message);
      assert.deepInclude(extended.gateway, {
        id,
        name: "Work",
        url: `${URL}/v1`,
        format: "both",
        hasKey: true,
      });
      assert.deepStrictEqual(extended.gateway.agents, ["claude", "codex", "opencode", "pi"]);
      const piModels = yield* fs.readFileString(
        path.join(stateDir, "pi-gateway", `gw-${id}-pi`, "models.json"),
      );
      assert.deepInclude(JSON.parse(piModels).providers[`gw_${id}`], {
        baseUrl: `${URL}/v1`,
        apiKey: "$CUSTOM_GATEWAY_API_KEY",
        models: [{ id: "vendor/m1" }],
      });
      assert.deepStrictEqual(extended.gateway.hiddenModels, ["m2"]);
      assert.deepStrictEqual(extended.gateway.models, ["vendor/m1"]);
      const current = yield* settings.getSettings;
      const claude = instance(current, `gw-${id}-claude`);
      const codex = instance(current, `gw-${id}-codex`);
      assert.includeDeepMembers(
        [...(claude?.environment ?? [])],
        [
          { name: "ANTHROPIC_BASE_URL", value: URL, sensitive: false },
          { name: "ANTHROPIC_API_KEY", value: "k1", sensitive: true },
        ],
      );
      assert.includeDeepMembers(
        [...(codex?.environment ?? [])],
        [{ name: "CUSTOM_GATEWAY_API_KEY", value: "k1", sensitive: true }],
      );
      for (const agent of [claude, codex]) {
        const config = agent?.config as { customModels?: unknown } | undefined;
        assert.deepStrictEqual(config?.customModels, [{ slug: "vendor/m1" }]);
      }
      const inline = instance(current, `gw-${id}-opencode`)?.environment?.find(
        (variable) => variable.name === "OPENCODE_CONFIG_CONTENT",
      )?.value;
      assert.include(
        String(inline),
        format === "anthropic" ? "@ai-sdk/anthropic" : "@ai-sdk/openai-compatible",
      );
      assert.deepStrictEqual(yield* gateways.add({ extendId: id }), extended);
    }
    assert.lengthOf((yield* gateways.list).gateways, 2);
    assert.strictEqual(secrets.size, 2);
    assert.lengthOf(asked, 0);
  }).pipe(Effect.provide(layer));
});

it.effect("a refused model list is redacted and nothing is saved", () => {
  const { secrets, own, layer } = setup(() =>
    Response.json(
      { error: { message: "bad key sk-abcdef123456 or my-secret-key-9" } },
      { status: 401 },
    ),
  );
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({ url: URL, format: "openai", key: "my-secret-key-9" });
    assert.strictEqual(result.kind, "modelsProblem");
    if (result.kind !== "modelsProblem") return;
    assert.strictEqual(result.message, "bad key [redacted] or [redacted]");
    assert.strictEqual(secrets.size, 0);
    const settings = yield* (yield* ServerSettingsService).getSettings;
    assert.deepStrictEqual(settings.customGateways, []);
    assert.deepStrictEqual(Object.keys(settings.providerInstances), Object.keys(own));
  }).pipe(Effect.provide(layer));
});

// What Node's fetch throws for a certificate from a CA it does not trust.
const untrustedCertificate = () =>
  new TypeError("fetch failed", {
    cause: Object.assign(new Error("unable to verify the first certificate"), {
      code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
    }),
  });

it.effect("an untrusted certificate re-reads the system store and asks again", () => {
  let trusted = false;
  let refreshes = 0;
  const { asked, layer } = setup(() => (trusted ? served() : untrustedCertificate()));
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const refused = yield* gateways.add({ url: URL, format: "openai", key: "k1", name: "GW" });
    assert.strictEqual(refused.kind, "modelsProblem");
    if (refused.kind !== "modelsProblem") return;
    assert.include(refused.message, `GW's certificate at ${HOST} isn't trusted`);
    assert.notInclude(refused.message, "Check your connection");
    assert.strictEqual(refreshes, 1);
    assert.strictEqual(asked.length, 2);

    // The CA is installed while the app runs: the next add's fresh read trusts it.
    const added = yield* gateways.add({ url: URL, format: "openai", key: "k1", name: "GW" }).pipe(
      Effect.provideService(
        SystemCertificateRefresh,
        Effect.sync(() => void (refreshes++, (trusted = true))),
      ),
    );
    assert.strictEqual(added.kind, "added");
    assert.strictEqual(refreshes, 2);
  }).pipe(
    Effect.provideService(
      SystemCertificateRefresh,
      Effect.sync(() => void refreshes++),
    ),
    Effect.provide(layer),
  );
});

it.effect("an unreachable gateway asks once and says to check the connection", () => {
  let refreshes = 0;
  const { asked, layer } = setup(
    () =>
      new TypeError("fetch failed", {
        cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }),
      }),
  );
  return Effect.gen(function* () {
    const result = yield* (yield* CustomGateway.CustomGateway).add({
      url: URL,
      format: "openai",
      key: "k1",
      name: "GW",
    });
    assert.strictEqual(result.kind, "modelsProblem");
    if (result.kind !== "modelsProblem") return;
    assert.strictEqual(result.message, `Couldn't reach GW at ${HOST}. Check your connection.`);
    assert.strictEqual(refreshes, 0);
    assert.strictEqual(asked.length, 1);
  }).pipe(
    Effect.provideService(
      SystemCertificateRefresh,
      Effect.sync(() => void refreshes++),
    ),
    Effect.provide(layer),
  );
});

it.effect("typed ids save without asking", () => {
  const { asked, layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const result = yield* gateways.add({
      url: URL,
      format: "anthropic",
      key: "k1",
      models: ["a", " b ", "", "a"],
    });
    assert.strictEqual(result.kind, "added");
    if (result.kind !== "added") return;
    assert.deepInclude(result.gateway, { hasKey: true, modelCount: 2 });
    assert.strictEqual(asked.length, 0);
    const settings = yield* (yield* ServerSettingsService).getSettings;
    assert.deepStrictEqual(instance(settings, `gw-${result.gateway.id}-claude`)?.config, {
      customModels: [{ slug: "a" }, { slug: "b" }],
      onlyCustomModels: true,
    });
  }).pipe(Effect.provide(layer));
});

it.effect("formats that include Anthropic require a key before saving", () => {
  const { asked, layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    for (const format of ["anthropic", "both"] as const) {
      const error = yield* Effect.flip(
        gateways.add({ url: URL, format, key: "  ", models: ["a"] }),
      );
      assert.include(error.message, "needs a key");
    }
    assert.strictEqual(asked.length, 0);
    const settings = yield* (yield* ServerSettingsService).getSettings;
    assert.deepStrictEqual(settings.customGateways, []);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "a model turned off leaves every agent of the gateway and stays off after a refresh",
  () => {
    const { layer } = setup(() =>
      Response.json({ data: [{ id: "m1" }, { id: "m2" }, { id: "m3" }] }),
    );
    return Effect.gen(function* () {
      const gateways = yield* CustomGateway.CustomGateway;
      const added = yield* gateways.add({ url: URL, format: "openai", key: "k1", name: "Work" });
      if (added.kind !== "added") return assert.fail(added.message);
      const id = added.gateway.id;
      const offered = Effect.gen(function* () {
        const settings = yield* (yield* ServerSettingsService).getSettings;
        const codex = instance(settings, `gw-${id}-codex`)?.config as
          | { customModels?: ReadonlyArray<{ slug: string }> }
          | undefined;
        const opencode = JSON.parse(
          String(
            instance(settings, `gw-${id}-opencode`)?.environment?.find(
              (variable) => variable.name === "OPENCODE_CONFIG_CONTENT",
            )?.value,
          ),
        ) as { provider: Record<string, { models: Record<string, unknown> }> };
        const piDir = String(
          instance(settings, `gw-${id}-pi`)?.environment?.find(
            (variable) => variable.name === "PI_CODING_AGENT_DIR",
          )?.value,
        );
        const fs = yield* FileSystem.FileSystem;
        const modelsJson = JSON.parse(yield* fs.readFileString(`${piDir}/models.json`)) as {
          providers: Record<string, { models: ReadonlyArray<{ id: string }> }>;
        };
        const pi = instance(settings, `gw-${id}-pi`)?.config as {
          customModels: ReadonlyArray<{ slug: string }>;
        };
        assert.deepStrictEqual(
          pi.customModels.map((model) => model.slug),
          modelsJson.providers[`gw_${id}`]!.models.map((model) => `gw_${id}/${model.id}`),
        );
        return {
          codex: codex?.customModels?.map((model) => model.slug),
          opencode: Object.keys(opencode.provider[`gw_${id}`]!.models),
          pi: modelsJson.providers[`gw_${id}`]!.models.map((model) => model.id),
        };
      });

      const listed = yield* gateways.setHiddenModels(id, ["m2"]);
      assert.deepStrictEqual(listed.gateways[0]?.models, ["m1", "m3"]);
      assert.deepStrictEqual(listed.gateways[0]?.hiddenModels, ["m2"]);
      const twoOf3 = { codex: ["m1", "m3"], opencode: ["m1", "m3"], pi: ["m1", "m3"] };
      assert.deepStrictEqual(yield* offered, twoOf3);

      yield* gateways.refreshModels(id);
      assert.deepStrictEqual(yield* offered, twoOf3);

      const restored = yield* gateways.setHiddenModels(id, []);
      assert.deepStrictEqual([...(restored.gateways[0]?.models ?? [])].sort(), ["m1", "m2", "m3"]);

      const none = yield* gateways.setHiddenModels(id, ["m1", "m2", "m3"]).pipe(Effect.flip);
      assert.strictEqual(none.message, "Keep at least one model on.");
    }).pipe(Effect.provide(layer));
  },
);

it.effect("rename to blank falls back to the url's host", () => {
  const { layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const added = yield* gateways.add({ url: URL, format: "openai", key: "k1", name: "Work" });
    if (added.kind !== "added") return assert.fail(added.message);
    const id = added.gateway.id;
    const listed = yield* gateways.rename(id, "  ");
    assert.strictEqual(listed.gateways[0]?.name, HOST);
    const settings = yield* (yield* ServerSettingsService).getSettings;
    assert.strictEqual(settings.customGateways[0]?.name, HOST);
    assert.strictEqual(instance(settings, `gw-${id}-codex`)?.displayName, `Codex · ${HOST}`);
    assert.strictEqual(instance(settings, `gw-${id}-opencode`)?.displayName, `opencode · ${HOST}`);
    assert.strictEqual(instance(settings, `gw-${id}-pi`)?.displayName, `Pi · ${HOST}`);
  }).pipe(Effect.provide(layer));
});

it.effect("each gateway's agents get a color of their own", () => {
  const { layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const first = yield* gateways.add({ url: URL, format: "openai", key: "k1" });
    const second = yield* gateways.add({
      url: "http://localhost:4000",
      format: "openai",
      key: "k2",
    });
    if (first.kind !== "added" || second.kind !== "added") return assert.fail("not added");
    const settings = yield* (yield* ServerSettingsService).getSettings;
    const color = (id: string, agent: string) =>
      instance(settings, `gw-${id}-${agent}`)?.accentColor;
    assert.deepStrictEqual(
      [
        color(first.gateway.id, "codex"),
        color(first.gateway.id, "opencode"),
        color(second.gateway.id, "codex"),
      ],
      ["#2563eb", "#2563eb", "#16a34a"],
    );
  }).pipe(Effect.provide(layer));
});

it.effect("remove leaves the other gateway and the user's instances", () => {
  const { secrets, own, layer } = setup(served);
  return Effect.gen(function* () {
    const gateways = yield* CustomGateway.CustomGateway;
    const first = yield* gateways.add({ url: URL, format: "openai", key: "k1" });
    const second = yield* gateways.add({
      url: "http://localhost:4000",
      format: "anthropic",
      key: "k2",
    });
    if (first.kind !== "added" || second.kind !== "added") return assert.fail("not added");
    const before = (yield* (yield* ServerSettingsService).getSettings).providerInstances;
    const piDir = String(
      before[ProviderInstanceId.make(`gw-${first.gateway.id}-pi`)]?.environment?.find(
        (variable) => variable.name === "PI_CODING_AGENT_DIR",
      )?.value,
    );
    const fs = yield* FileSystem.FileSystem;
    assert.isTrue(yield* fs.exists(piDir));

    const listed = yield* gateways.remove(first.gateway.id);
    assert.deepStrictEqual(listed, { gateways: [second.gateway] });
    const after = (yield* (yield* ServerSettingsService).getSettings).providerInstances;
    const secondIds = [`gw-${second.gateway.id}-claude`, `gw-${second.gateway.id}-opencode`];
    assert.deepStrictEqual(
      Object.keys(after).toSorted(),
      [...Object.keys(own), ...secondIds].toSorted(),
    );
    for (const id of [...Object.keys(own), ...secondIds])
      assert.deepStrictEqual(
        after[ProviderInstanceId.make(id)],
        before[ProviderInstanceId.make(id)],
      );
    assert.deepStrictEqual([...secrets.keys()], [`custom-gateway-key-${second.gateway.id}`]);
    assert.isFalse(yield* fs.exists(piDir));
    // The default pointed at the removed gateway's Pi agent, so it goes too.
    assert.isNull((yield* (yield* ServerSettingsService).getSettings).defaultModelSelection);
  }).pipe(Effect.provide(layer));
});

it.effect(
  "gateways added before they had Pi get it once at start, unless it was removed or turned off",
  () => {
    // Three OpenAI-format gateways from before Pi shipped: one never had it, one has it turned off, and
    // one had it removed (its directory is left).
    const old = (id: string) => ({ id, name: `Old ${id}`, url: URL, format: "openai" as const });
    const instancesOf = (id: string, pi: "none" | "off") =>
      customGatewayInstances({
        ...old(id),
        key: "k1",
        models: [{ id: "m1" }],
        piAgentDir: "/elsewhere",
      }).flatMap(({ instanceId, instance }): Array<[string, ProviderInstanceConfig]> =>
        instanceId === `gw-${id}-pi`
          ? pi === "off"
            ? [[instanceId, { ...instance, enabled: false }]]
            : []
          : [[instanceId, { ...instance, accentColor: "#123456" }]],
      );
    const { secrets, layer } = setup(served, {
      before: {
        customGateways: [old("never"), old("off"), old("removed")],
        providerInstances: Object.fromEntries([
          ...instancesOf("never", "none"),
          ...instancesOf("off", "off"),
          ...instancesOf("removed", "none"),
        ]) as ServerSettings["providerInstances"],
      },
    });
    secrets.set("custom-gateway-key-never", new TextEncoder().encode("k1"));
    return Effect.gen(function* () {
      const gateways = yield* CustomGateway.CustomGateway;
      const settings = yield* ServerSettingsService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const stateDir = (yield* ServerConfig.ServerConfig).stateDir;
      yield* fs.makeDirectory(path.join(stateDir, "pi-gateway", "gw-removed-pi"), {
        recursive: true,
      });

      yield* gateways.backfillPi;
      let current = yield* settings.getSettings;
      const piDir = path.join(stateDir, "pi-gateway", "gw-never-pi");
      const pi = instance(current, "gw-never-pi");
      assert.strictEqual(pi?.accentColor, "#123456");
      assert.deepStrictEqual(pi?.environment, [
        { name: "CUSTOM_GATEWAY_API_KEY", value: "k1", sensitive: true },
        { name: "PI_CODING_AGENT_DIR", value: piDir, sensitive: false },
      ]);
      const modelsJson = yield* fs.readFileString(path.join(piDir, "models.json"));
      assert.notInclude(modelsJson, "k1");
      assert.deepStrictEqual(JSON.parse(modelsJson).providers.gw_never.models, [{ id: "m1" }]);
      assert.isFalse(instance(current, "gw-off-pi")?.enabled);
      assert.isUndefined(instance(current, "gw-removed-pi"));

      // Once: a gateway added later without Pi stays without it.
      const added = yield* gateways.add({
        url: URL,
        format: "openai",
        key: "k2",
        agents: ["codex"],
      });
      if (added.kind !== "added") return assert.fail(added.message);
      yield* gateways.backfillPi;
      current = yield* settings.getSettings;
      assert.isUndefined(instance(current, `gw-${added.gateway.id}-pi`));
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a gateway's MCP endpoint is probed on add, key added and refresh, forgotten on remove",
  () => {
    const calls: Array<string> = [];
    const gatewayMcp = Layer.mock(GatewayMcp.GatewayMcpService)({
      probe: (target) =>
        Effect.sync(() => void calls.push(`probe ${target.id} ${target.base} ${target.key}`)),
      forget: (gatewayId) => Effect.sync(() => void calls.push(`forget ${gatewayId}`)),
    });
    const { layer } = setup(served, { gatewayMcp });
    return Effect.gen(function* () {
      const gateways = yield* CustomGateway.CustomGateway;
      // Added without a key, so its MCP endpoint is probed without one.
      const added = yield* gateways.add({ url: `${URL}/v1`, format: "openai" });
      if (added.kind !== "added") return assert.fail(added.message);
      const id = added.gateway.id;
      assert.deepStrictEqual(calls, [`probe ${id} ${URL}/v1 null`]);

      // The key added for Claude Code is tried at once, not at the next refresh.
      const extended = yield* gateways.add({ extendId: id, key: "k1" });
      if (extended.kind !== "added") return assert.fail(extended.message);
      assert.deepStrictEqual(calls.slice(1), [`probe ${id} ${URL}/v1 k1`]);
      // Nothing new to try when the gateway already had its key.
      yield* gateways.add({ extendId: id });
      assert.lengthOf(calls, 2);

      yield* gateways.refreshModels(id);
      assert.deepStrictEqual(calls.slice(2), [`probe ${id} ${URL}/v1 k1`]);
      yield* gateways.remove(id);
      assert.deepStrictEqual(calls.slice(3), [`forget ${id}`]);
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a cloud workspace's own gateway is kept under one id, its agents given each new key in place (core#2138)",
  () => {
    let up = false;
    const { layer, secrets, asked } = setup((url) =>
      !up
        ? new Response("busy", { status: 503 })
        : url.endsWith("/v1/models")
          ? Response.json({ data: [{ id: "claude-haiku-5-5" }, { id: "gpt-9.2-sol" }] })
          : new Response("{}", { status: 404 }),
    );
    return Effect.gen(function* () {
      const gateways = yield* CustomGateway.CustomGateway;
      const settings = yield* ServerSettingsService;
      // The person's own gateway, added by hand, which the workspace's never replaces.
      up = true;
      const mine = yield* gateways.add({ url: URL, format: "openai", key: "mine", name: "Mine" });
      if (mine.kind !== "added") return assert.fail(mine.message);
      up = false;
      // An unreadable model list adds nothing; the next try does.
      const first = yield* gateways.syncWorkspace({ url: URL, key: "cgwk-one" });
      assert.strictEqual(first.kind, "modelsProblem");
      assert.deepStrictEqual(
        (yield* gateways.list).gateways.map((gateway) => gateway.id),
        [mine.gateway.id],
      );
      up = true;
      assert.deepStrictEqual(yield* gateways.syncWorkspace({ url: URL, key: "cgwk-one" }), {
        kind: "added",
      });
      assert.deepStrictEqual(yield* gateways.syncWorkspace({ url: URL, key: "cgwk-one" }), {
        kind: "unchanged",
      });
      const keyOf = (instanceId: string, name: string) =>
        Effect.map(
          settings.getSettings,
          (current) =>
            instance(current, instanceId)?.environment?.find((variable) => variable.name === name)
              ?.value,
        );
      assert.strictEqual(yield* keyOf("gw-workspace-claude", "ANTHROPIC_API_KEY"), "cgwk-one");
      // Engine replaced the key: the same agents send the new one, the old one nowhere.
      assert.deepStrictEqual(yield* gateways.syncWorkspace({ url: URL, key: "cgwk-two" }), {
        kind: "updated",
      });
      assert.strictEqual(yield* keyOf("gw-workspace-claude", "ANTHROPIC_API_KEY"), "cgwk-two");
      assert.strictEqual(yield* keyOf("gw-workspace-codex", "CUSTOM_GATEWAY_API_KEY"), "cgwk-two");
      const antigravity = instance(yield* settings.getSettings, "gw-workspace-antigravity");
      assert.strictEqual(
        (antigravity?.config as { apiKey?: string } | undefined)?.apiKey,
        "cgwk-two",
      );
      assert.strictEqual(
        new TextDecoder().decode(secrets.get("custom-gateway-key-workspace")),
        "cgwk-two",
      );
      const listed = (yield* gateways.list).gateways;
      assert.deepStrictEqual(
        listed.map((gateway) => gateway.id),
        [mine.gateway.id, CustomGateway.WORKSPACE_GATEWAY_ID],
      );
      assert.strictEqual(
        yield* keyOf(`gw-${mine.gateway.id}-codex`, "CUSTOM_GATEWAY_API_KEY"),
        "mine",
      );
      // Its models were read with the workspace's key, at its own gateway only.
      assert.isTrue(asked.every(({ url }) => url.startsWith(URL)));
    }).pipe(Effect.provide(layer));
  },
);

it.effect(
  "a rotated workspace key keeps what the person added, and a rotation that failed runs again (core#2143)",
  () => {
    const { layer, secrets } = setup((url) =>
      url.endsWith("/v1/models")
        ? Response.json({ data: [{ id: "claude-haiku-5-5" }, { id: "gpt-9.2-sol" }] })
        : new Response("{}", { status: 404 }),
    );
    return Effect.gen(function* () {
      const settings = yield* ServerSettingsService;
      let failing = false;
      const gateways = yield* CustomGateway.make().pipe(
        Effect.provideService(
          ServerSettingsService,
          ServerSettingsService.of({
            ...settings,
            updateProviderInstances: (update, patch) =>
              failing
                ? Effect.fail(
                    new ServerSettingsError({
                      settingsPath: "settings.json",
                      operation: "write-file",
                    }),
                  )
                : settings.updateProviderInstances(update, patch),
          }),
        ),
      );
      const sync = (key: string) => gateways.syncWorkspace({ url: URL, key });
      assert.deepStrictEqual(yield* sync("cgwk-one"), { kind: "added" });
      const mine = { name: "MINE", value: "1", sensitive: false };
      const added = `-c 'model_reasoning_effort="high"'`;
      yield* settings.updateProviderInstances((current) =>
        Object.fromEntries(
          Object.entries(current).map(([id, entry]) => {
            if (!id.startsWith("gw-workspace-")) return [id, entry];
            const config = entry.config as { launchArgs?: string };
            return [
              id,
              {
                ...entry,
                environment: [
                  ...(entry.environment ?? []).map((variable) =>
                    variable.name === "OPENCODE_CONFIG_CONTENT"
                      ? {
                          ...variable,
                          value: JSON.stringify({
                            ...JSON.parse(String(variable.value)),
                            theme: "mine",
                          }),
                        }
                      : variable,
                  ),
                  mine,
                ],
                config: id.endsWith("-codex")
                  ? { ...config, launchArgs: `${config.launchArgs} ${added}` }
                  : config,
              },
            ];
          }),
        ),
      );
      failing = true;
      yield* Effect.flip(sync("cgwk-two"));
      failing = false;
      assert.deepStrictEqual(yield* sync("cgwk-two"), { kind: "updated" });
      assert.strictEqual(
        new TextDecoder().decode(secrets.get("custom-gateway-key-workspace")),
        "cgwk-two",
      );
      // A refresh writes the Codex arguments too.
      yield* gateways.refreshModels(CustomGateway.WORKSPACE_GATEWAY_ID);
      const current = yield* settings.getSettings;
      const valueOf = (agent: string, name: string) =>
        instance(current, `gw-workspace-${agent}`)?.environment?.find(
          (variable) => variable.name === name,
        )?.value;
      for (const agent of ["claude", "codex", "opencode", "pi", "antigravity"])
        assert.strictEqual(valueOf(agent, "MINE"), "1", agent);
      assert.strictEqual(valueOf("claude", "ANTHROPIC_API_KEY"), "cgwk-two");
      for (const agent of ["codex", "opencode", "pi"])
        assert.strictEqual(valueOf(agent, "CUSTOM_GATEWAY_API_KEY"), "cgwk-two", agent);
      assert.strictEqual(
        JSON.parse(String(valueOf("opencode", "OPENCODE_CONFIG_CONTENT"))).theme,
        "mine",
      );
      const codex = instance(current, "gw-workspace-codex")?.config as
        | { readonly launchArgs?: string }
        | undefined;
      const launchArgs = codex?.launchArgs ?? "";
      assert.isTrue(launchArgs.endsWith(added));
      assert.strictEqual(launchArgs.split("base_url").length, 2);
    }).pipe(Effect.provide(layer));
  },
);
