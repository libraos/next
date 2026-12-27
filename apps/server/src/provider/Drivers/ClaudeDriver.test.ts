import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as AdapterHarness from "@t3tools/provider-testing/adapterHarness";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { vi } from "vite-plus/test";

import * as BackgroundPolicy from "../../background/BackgroundPolicy.ts";
import * as ServerConfig from "../../config.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ResetCreditCoordinator from "../resetCreditCoordinator.ts";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@t3tools/provider-core/server/ProviderEventLoggers";
import * as ModelManifest from "../ModelManifest.ts";
import { ClaudeDriver } from "./ClaudeDriver.ts";
import * as ClaudeAdapter from "../../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as PortScanner from "../../preview/PortScanner.ts";
import * as ProviderHostLive from "../ProviderHostLive.ts";
import * as ProviderInstallationGate from "../ProviderInstallationGate.ts";
import { makeFakeClaudeQueryRunner } from "../../orchestration-v2/Adapters/ClaudeQueryFake.ts";
import { GATEWAY_KEY_SECRET } from "../../gateway/gatewaySetup.ts";
import { isRelayToken, RelayTokens, setLiveRelay } from "../../gateway/relayRoute.ts";

const layerDeps = ServerConfig.layerTest(process.cwd(), {
  prefix: "t3-claude-driver-",
}).pipe(
  Layer.provideMerge(
    Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, SecureRandom.layerWebCrypto),
  ),
  Layer.provideMerge(IdAllocator.layer),
  Layer.provideMerge(McpProviderSessions.layer),
  Layer.provideMerge(PortScanner.layerTest),
  Layer.provideMerge(Layer.mock(ClaudeAdapter.ClaudeAgentSdkQueryRunner)({})),
  Layer.provideMerge(ProviderInstallationGate.layer),
  Layer.provideMerge(Layer.mock(ServerSecretStore.ServerSecretStore)({})),
  Layer.provideMerge(
    Layer.succeed(ServerEnvironment.ServerEnvironmentIdentity, {
      getEnvironmentId: Effect.succeed(EnvironmentId.make("00000000-0000-4000-8000-000000000001")),
    }),
  ),
  Layer.provideMerge(ServerSettings.layerTest()),
  Layer.provideMerge(ModelManifest.layerTest),
  Layer.provideMerge(ResetCreditCoordinator.layerTest),
  Layer.provideMerge(
    Layer.mock(BackgroundPolicy.BackgroundPolicy)({
      shouldRunScopeWork: () => Effect.succeed(false),
    }),
  ),
  Layer.provideMerge(
    Layer.succeed(
      ProviderEventLoggers.ProviderEventLoggers,
      ProviderEventLoggers.NoOpProviderEventLoggers,
    ),
  ),
  Layer.provideMerge(ProviderLatestVersions.layer),
  Layer.provideMerge(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make(() => Effect.die("Disabled Claude must not make an HTTP request")),
    ),
  ),
);
const layerTest = ProviderHostLive.layer.pipe(
  Layer.provideMerge(layerDeps),
  Layer.provide(SecureRandom.layerWebCrypto),
);

const noSpawn = ChildProcessSpawner.make(() =>
  Effect.die("Disabled Claude must not spawn a process"),
);

const CONNECTED_KEY = "lk_connected_model_key_2142";
const RELAY_ORIGIN = "http://127.0.0.1:43142";

const connectedKeyStore = ServerSecretStore.ServerSecretStore.of({
  get: (name) =>
    Effect.succeed(
      name === GATEWAY_KEY_SECRET
        ? Option.some(new TextEncoder().encode(CONNECTED_KEY))
        : Option.none(),
    ),
  set: () => Effect.die("unused"),
  remove: () => Effect.die("unused"),
  create: () => Effect.die("unused"),
  getOrCreateRandom: () => Effect.die("unused"),
});

// A Claude Code CLI that logs each launch's endpoint and key, then answers the capability probe.
const fakeClaudeCli = (capturePath: string) =>
  [
    "#!/usr/bin/env node",
    'import * as fs from "node:fs";',
    'import * as readline from "node:readline";',
    'if (process.argv.includes("--version")) {',
    '  process.stdout.write("2.1.351 (Claude Code)\\n");',
    "  process.exit(0);",
    "}",
    // As Claude Code does, the settings a launch passes win over the person's own, and both
    // over its process environment.
    "const own = `${process.env.CLAUDE_CONFIG_DIR}/settings.json`;",
    'const ownEnv = fs.existsSync(own) ? (JSON.parse(fs.readFileSync(own, "utf8")).env ?? {}) : {};',
    'const flag = process.argv.indexOf("--settings");',
    'const given = flag < 0 ? "{}" : process.argv[flag + 1];',
    'const settingsEnv = JSON.parse(given.startsWith("{") ? given : fs.readFileSync(given, "utf8")).env ?? {};',
    "const sent = { ...process.env, ...ownEnv, ...settingsEnv };",
    `fs.appendFileSync(${JSON.stringify(capturePath)}, JSON.stringify({ baseUrl: sent.ANTHROPIC_BASE_URL ?? null, apiKey: sent.ANTHROPIC_API_KEY ?? null }) + "\\n");`,
    'const reply = (message, response) => process.stdout.write(JSON.stringify({ type: "control_response", response: { request_id: message.request_id, ...response } }) + "\\n");',
    "const lines = readline.createInterface({ input: process.stdin });",
    'lines.on("line", (line) => {',
    "  const message = JSON.parse(line);",
    '  if (message.type !== "control_request") return;',
    "  const subtype = message.request?.subtype;",
    '  if (subtype === "initialize") reply(message, { subtype: "success", response: { commands: [], agents: [], models: [], output_style: "default", available_output_styles: ["default"] } });',
    '  else if (subtype === "get_settings") reply(message, { subtype: "success", response: { effective: {}, sources: [] } });',
    '  else reply(message, { subtype: "error", error: "unsupported" });',
    "});",
    "const keepAlive = setInterval(() => {}, 1_000);",
    'lines.on("close", () => { clearInterval(keepAlive); process.exit(0); });',
  ].join("\n");

// The host's own Claude variables would mask a launch that lost the connected key.
const withoutHostClaudeKeys = Effect.acquireRelease(
  Effect.sync(() => {
    for (const name of ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) {
      vi.stubEnv(name, undefined);
    }
  }),
  () => Effect.sync(() => vi.unstubAllEnvs()),
);

it.layer(layerTest)("ClaudeDriver", (it) => {
  it.effect("limits a Gateway agent saved by an older build to its key's models", () =>
    Effect.gen(function* () {
      const snapshot = (instanceId: string) =>
        ClaudeDriver.create({
          instanceId: ProviderInstanceId.make(instanceId),
          displayName: instanceId,
          enabled: false,
          environment: [],
          // No `onlyCustomModels`, as an older build saved it.
          config: {
            ...ClaudeDriver.defaultConfig(),
            customModels: [
              { slug: "claude-opus-5-5" },
              { slug: "gemini/gemini-2.5-pro", name: "Gemini 2.5 Pro", subProvider: "gemini" },
              { slug: "anthropic/claude-sonnet-4-6", subProvider: "anthropic" },
            ],
          },
        }).pipe(Effect.flatMap((instance) => instance.snapshot.getSnapshot));

      // Claude's own model keeps its catalog entry; another family's sits under its family.
      const gateway = yield* snapshot("libraosClaude");
      expect(
        gateway.models.map((model) => [model.slug, model.isCustom, model.subProvider]),
      ).toEqual([
        ["claude-opus-5-5", false, undefined],
        ["gemini/gemini-2.5-pro", true, "gemini"],
        ["anthropic/claude-sonnet-4-6", true, "anthropic"],
      ]);
      // Each family is a section the picker folds.
      expect(gateway.subProviders).toEqual([{ name: "gemini" }, { name: "anthropic" }]);
      expect(gateway.models[0]?.capabilities?.optionDescriptors?.length).toBeGreaterThan(0);
      // A full id shows the controls its turns compile with: effort, but not the suffix-only 1M.
      const fullIdOptions = gateway.models[2]?.capabilities?.optionDescriptors?.map(
        (descriptor) => descriptor.id,
      );
      expect(fullIdOptions).toContain("effort");
      expect(fullIdOptions).not.toContain("contextWindow");
      const own = yield* snapshot("claudeAgent");
      expect(own.models.length).toBeGreaterThan(1);
    }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, noSpawn)),
  );

  // libraos/core#2142: an upstream sync rebuilt the adapter call and dropped these lines unnoticed.
  it.effect.each([
    { relay: false, ownKey: false },
    { relay: true, ownKey: false },
    // A key in the person's own Claude settings would win over the environment's.
    { relay: false, ownKey: true },
  ])(
    "a signed-in LibraOS Gateway Claude launches, probes and routes with the connected key (relay: $relay, own key: $ownKey)",
    ({ relay, ownKey }) =>
      Effect.gen(function* () {
        yield* withoutHostClaudeKeys;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-gateway-" });
        const capturePath = path.join(dir, "launches.jsonl");
        const binaryPath = path.join(dir, "claude.mjs");
        const homePath = path.join(dir, "home");
        const cwd = path.join(dir, "workspace");
        yield* fileSystem.writeFileString(binaryPath, fakeClaudeCli(capturePath));
        yield* fileSystem.chmod(binaryPath, 0o755);
        yield* fileSystem.makeDirectory(homePath);
        yield* fileSystem.makeDirectory(cwd);
        if (ownKey) {
          yield* fileSystem.writeFileString(
            path.join(homePath, "settings.json"),
            JSON.stringify({ env: { ANTHROPIC_API_KEY: "sk-the-persons-own-key" } }),
          );
        }

        const tokens = new RelayTokens();
        if (relay) {
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              setLiveRelay({ origin: RELAY_ORIGIN, tokens, key: async () => CONNECTED_KEY }),
            ),
            () => Effect.sync(() => setLiveRelay(null)),
          );
        }
        // The connected key lists Opus by its bare alias.
        const http = HttpClient.make((request) =>
          Effect.sync(() =>
            HttpClientResponse.fromWeb(
              request,
              request.url === `${libraosGatewayOrigin()}/v1/models` &&
                request.headers.authorization === `Bearer ${CONNECTED_KEY}`
                ? Response.json({
                    data: [
                      { id: "opus" },
                      { id: "anthropic/claude-opus-5-5" },
                      { id: "openai/gpt-5.5" },
                    ],
                  })
                : new Response(null, { status: 404 }),
            ),
          ),
        );
        const fake = yield* makeFakeClaudeQueryRunner({ manual: true });
        const instanceId = ProviderInstanceId.make("libraosClaude");
        const instance = yield* ClaudeDriver.create({
          instanceId,
          displayName: "Claude Code · LibraOS",
          enabled: true,
          environment: [
            { name: "ANTHROPIC_BASE_URL", value: libraosGatewayOrigin(), sensitive: false },
          ],
          config: { ...ClaudeDriver.defaultConfig(), binaryPath, homePath },
        }).pipe(
          Effect.provideService(ClaudeAdapter.ClaudeAgentSdkQueryRunner, fake.runner),
          Effect.provideService(ServerSecretStore.ServerSecretStore, connectedKeyStore),
          Effect.provideService(HttpClient.HttpClient, http),
        );

        const harness = yield* AdapterHarness.open(instance.orchestrationAdapter, {
          modelSelection: { instanceId, model: "opus" },
          cwd,
        });
        const thread = yield* harness.ensureThread();
        // The turn waits for the status check, so its capability probe has launched by now.
        yield* thread.startTurn("Hello");

        const sendsConnectedKey = (launch: {
          readonly baseUrl?: string | null | undefined;
          readonly apiKey?: string | null | undefined;
        }) =>
          relay
            ? launch.baseUrl === RELAY_ORIGIN &&
              isRelayToken(launch.apiKey ?? undefined) &&
              tokens.has(launch.apiKey ?? "")
            : launch.baseUrl === libraosGatewayOrigin() && launch.apiKey === CONNECTED_KEY;
        const options = fake.controller.latestOptions();
        const flagSettings = typeof options?.settings === "object" ? options.settings : undefined;
        const chat = {
          baseUrl: options?.env?.ANTHROPIC_BASE_URL,
          apiKey: flagSettings?.env?.ANTHROPIC_API_KEY ?? options?.env?.ANTHROPIC_API_KEY,
        };
        expect(chat.apiKey, "chat launch key").toBeDefined();
        expect(sendsConnectedKey(chat), "chat launch sends the connected key").toBe(true);
        expect(options?.env?.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
        // Routed by the key's list: Claude Code sends the Gateway its `opus`, not the model its
        // own alias names.
        expect(options?.model).toBe("opus");
        if (!ownKey) expect(flagSettings?.env?.ANTHROPIC_DEFAULT_OPUS_MODEL).toBe("opus");

        // Every other way this agent starts Claude Code sends the same key: a folder's own
        // snapshot, the usage check and a generated title.
        const launches = fileSystem
          .readFileString(capturePath)
          .pipe(Effect.map((text) => text.trim().split("\n").length));
        const otherFolder = path.join(dir, "other");
        yield* fileSystem.makeDirectory(otherFolder);
        for (const launch of [
          Effect.exit(instance.snapshotForCwd!(otherFolder)),
          Effect.exit(instance.snapshot.refreshUsage!({ fresh: true })),
          Effect.exit(
            instance.textGeneration.generateThreadTitle({
              cwd,
              message: "Hello",
              modelSelection: { instanceId, model: "opus" },
            }),
          ),
        ]) {
          const before = yield* launches;
          yield* launch;
          expect(yield* launches).toBeGreaterThan(before);
        }

        // The picker lists what the key serves, another family's model included.
        const listed = (yield* instance.snapshot.getSnapshot).models.map((model) => model.slug);
        expect(listed).toEqual([
          "claude-opus-5-5",
          "anthropic/claude-opus-5-5",
          "opus",
          "openai/gpt-5.5",
        ]);
        expect(instance.skillSwitch).toMatchObject({ kind: "claudeSettings", configDir: homePath });

        const probes = (yield* fileSystem.readFileString(capturePath))
          .trim()
          .split("\n")
          .map(
            (line) =>
              JSON.parse(line) as {
                readonly baseUrl: string | null;
                readonly apiKey: string | null;
              },
          );
        expect(probes.length).toBeGreaterThan(0);
        for (const probe of probes) {
          expect(probe.apiKey, "capability probe key").not.toBeNull();
          expect(sendsConnectedKey(probe), "capability probe sends the connected key").toBe(true);
        }
      }),
  );
});
