import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type ProviderInstanceConfig,
  ProviderDriverKind,
  ProviderInstanceId,
  type ResolvedProviderInstanceEnvironment,
} from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { AnyProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  antigravityGatewayKeyIssue,
  type AntigravityAuthConfig,
} from "../provider/antigravityAuthSupport.ts";
import { buildCodexInitializeParams } from "../provider/CodexProvider.ts";
import { withClaudeLaunchKey, withLibraosClaudeKey } from "./claudeGatewayKey.ts";
import {
  customGatewayInstances,
  GATEWAY_KEY_SECRET,
  gatewayProviderInstances,
  piGatewayFiles,
} from "./gatewaySetup.ts";
import { withLibraosRelay } from "./libraosRelayAgents.ts";
import { RelayTokens, setLiveRelay } from "./relayRoute.ts";

const GATEWAY = "https://api.libraos.com";
const RELAY = "http://127.0.0.1:43123";
const KEY = "lk_next_model_key_0123456789";
const OWN_KEY = "lk_own_opencode_key_987654321";
const MODELS = [{ id: "anthropic/claude-opus-5-5" }, { id: "openai/gpt-5.5" }];

/** The relay as the server runs it, for the length of one test. */
const withRelay = <A, E, R>(effect: (tokens: RelayTokens) => Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const tokens = new RelayTokens();
      setLiveRelay({ origin: RELAY, tokens, key: async () => KEY });
      return tokens;
    }),
    effect,
    () => Effect.sync(() => setLiveRelay(null)),
  );

const secretStore = ServerSecretStore.ServerSecretStore.of({
  get: (name) =>
    Effect.succeed(
      name === GATEWAY_KEY_SECRET ? Option.some(new TextEncoder().encode(KEY)) : Option.none(),
    ),
  set: () => Effect.void,
  remove: () => Effect.void,
  create: () => Effect.void,
  getOrCreateRandom: () => Effect.die("unused"),
});

interface Started {
  readonly environment: ResolvedProviderInstanceEnvironment;
  readonly config: unknown;
}

/** A driver that records what it was started with. */
const recordingDriver = (kind: string, started: Array<Started>): AnyProviderDriver<never> => ({
  driverKind: ProviderDriverKind.make(kind),
  metadata: { displayName: kind },
  configSchema: Schema.Unknown,
  defaultConfig: () => ({}),
  create: (input) =>
    Effect.sync(() => started.push({ environment: input.environment, config: input.config })).pipe(
      Effect.andThen(
        Effect.fail(
          new ProviderDriverError({
            driver: ProviderDriverKind.make(kind),
            instanceId: input.instanceId,
            detail: "recorded",
          }),
        ),
      ),
    ),
});

const resolved = (instance: ProviderInstanceConfig): ResolvedProviderInstanceEnvironment =>
  (instance.environment ?? []).flatMap((variable) =>
    typeof variable.value === "string" ? [{ ...variable, value: variable.value }] : [],
  );

/** Starts `instance` through the relay wrapper in `scope`, and returns what the driver got. */
const start = Effect.fn("test.start")(function* (
  instanceId: string,
  instance: ProviderInstanceConfig,
  scope: Scope.Scope,
) {
  const started: Array<Started> = [];
  const driver = withLibraosRelay(recordingDriver(instance.driver, started));
  yield* driver
    .create({
      instanceId: ProviderInstanceId.make(instanceId),
      displayName: instance.displayName,
      environment: resolved(instance),
      enabled: true,
      config: instance.config ?? {},
    })
    .pipe(Effect.provideService(Scope.Scope, scope), Effect.exit);
  assert.strictEqual(started.length, 1);
  return started[0]!;
});

const liveTokenIn = (started: Started, tokens: RelayTokens) => {
  const text = JSON.stringify(started);
  const token = /lnr_[A-Za-z0-9_-]{43}/.exec(text)?.[0];
  assert.isDefined(token, text);
  assert.isTrue(tokens.has(token!));
  return token!;
};

describe("LibraOS agents behind the relay", () => {
  it.effect(
    "Codex, opencode, Pi and Antigravity start with the relay and a token, never the key",
    () =>
      withRelay((tokens) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const piDir = yield* fs.makeTempDirectoryScoped({ prefix: "pi-gateway-" });
          // models.json as an earlier run wrote it: the Gateway itself.
          const files = piGatewayFiles(
            { providerId: "libraos", base: `${GATEWAY}/v1`, keyEnv: "LIBRAOS_API_KEY" },
            MODELS,
            undefined,
          );
          yield* fs.writeFileString(path.join(piDir, "models.json"), files.models);

          const scope = yield* Scope.make();
          const instances = gatewayProviderInstances(KEY, MODELS, piDir);
          const seen = new Map<string, Started>();
          for (const { instanceId, instance } of instances) {
            if (instance.driver === "claudeAgent") continue;
            seen.set(instance.driver, yield* start(instanceId, instance, scope));
          }
          assert.deepStrictEqual([...seen.keys()].sort(), [
            "antigravity",
            "codex",
            "opencode",
            "pi",
          ]);
          const tokensSeen = new Set<string>();
          for (const [driver, started] of seen) {
            const text = JSON.stringify(started);
            assert.notInclude(text, KEY, driver);
            assert.notInclude(text, GATEWAY, driver);
            tokensSeen.add(liveTokenIn(started, tokens));
          }
          // One token per agent.
          assert.strictEqual(tokensSeen.size, 4);

          const value = (started: Started | undefined, name: string) =>
            started?.environment.find((variable) => variable.name === name)?.value;
          const codex = seen.get("codex");
          assert.include(String(Reflect.get(Object(codex?.config), "launchArgs")), `${RELAY}/v1`);
          assert.match(value(codex, "LIBRAOS_API_KEY") ?? "", /^lnr_/);
          const opencode = JSON.parse(
            value(seen.get("opencode"), "OPENCODE_CONFIG_CONTENT") ?? "{}",
          );
          assert.strictEqual(opencode.provider.libraos.options.baseURL, `${RELAY}/v1`);
          assert.match(value(seen.get("opencode"), "LIBRAOS_API_KEY") ?? "", /^lnr_/);
          assert.match(value(seen.get("pi"), "LIBRAOS_API_KEY") ?? "", /^lnr_/);
          const models = JSON.parse(yield* fs.readFileString(path.join(piDir, "models.json")));
          assert.strictEqual(models.providers.libraos.baseUrl, `${RELAY}/v1`);
          assert.strictEqual(models.providers.libraos.apiKey, "$LIBRAOS_API_KEY");
          const antigravity = seen.get("antigravity");
          assert.strictEqual(value(antigravity, "GOOGLE_GEMINI_BASE_URL"), RELAY);
          assert.match(String(Reflect.get(Object(antigravity?.config), "apiKey")), /^lnr_/);

          // The agents still read as at the Gateway: its originator, and no key warning.
          const launchArgs = String(Reflect.get(Object(codex?.config), "launchArgs"));
          assert.strictEqual(
            buildCodexInitializeParams(launchArgs).clientInfo.name,
            "LibraOS Next",
          );
          const auth: AntigravityAuthConfig = {
            authMethod: "gemini-api-key",
            apiKey: String(Reflect.get(Object(antigravity?.config), "apiKey")),
            gcpProject: "",
            gcpLocation: "",
          };
          assert.isNull(
            antigravityGatewayKeyIssue(
              auth,
              { GOOGLE_GEMINI_BASE_URL: RELAY },
              ProviderInstanceId.make("libraosAntigravity"),
            ),
          );

          // An agent that ends takes its token with it.
          yield* Scope.close(scope, Exit.void);
          for (const token of tokensSeen) assert.isFalse(tokens.has(token));
        }),
      ).pipe(
        Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
        Effect.scoped,
        Effect.provide(NodeServices.layer),
      ),
  );

  it.effect("Claude Code launches send their token to the relay, never the key", () =>
    withRelay((tokens) =>
      Effect.gen(function* () {
        const { token } = tokens.mint();
        const launch = withLibraosClaudeKey({}, { ANTHROPIC_BASE_URL: GATEWAY }, token);
        assert.deepStrictEqual(launch.environment, {
          ANTHROPIC_BASE_URL: RELAY,
          ANTHROPIC_API_KEY: token,
        });
        assert.isUndefined(launch.settingsEnv);
        // A settings file naming the Gateway is outranked by flag settings naming the relay.
        const fromFile = withLibraosClaudeKey(
          { ANTHROPIC_BASE_URL: GATEWAY },
          { ANTHROPIC_BASE_URL: GATEWAY, ANTHROPIC_AUTH_TOKEN: KEY },
          token,
        );
        assert.deepStrictEqual(fromFile.settingsEnv, {
          ANTHROPIC_AUTH_TOKEN: "",
          ANTHROPIC_API_KEY: token,
          ANTHROPIC_BASE_URL: RELAY,
        });
        assert.notInclude(JSON.stringify(fromFile), KEY);
        // The managed tier's endpoint outranks the launch's: that Claude goes to the Gateway itself.
        const managed = yield* withClaudeLaunchKey(
          {
            settingsEnv: { ANTHROPIC_BASE_URL: GATEWAY },
            managedEnv: { ANTHROPIC_BASE_URL: GATEWAY },
          },
          {},
          Effect.succeed(token),
        );
        assert.strictEqual(managed.environment.ANTHROPIC_API_KEY, KEY);
        assert.isUndefined(managed.environment.ANTHROPIC_BASE_URL);
      }),
    ),
  );
});

describe("what relayed agents report", () => {
  it.effect("their snapshots name the Gateway, not the relay, as clients and checks expect", () =>
    withRelay(() =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const [, , opencode] = gatewayProviderInstances(KEY, MODELS, "/pi");
        const reported = (endpoint: string) =>
          ({ auth: { status: "authenticated", endpoint } }) as unknown as ServerProvider;
        const driver = withLibraosRelay<never, unknown>({
          ...recordingDriver("opencode", []),
          create: (input) =>
            Effect.succeed({
              instanceId: input.instanceId,
              driverKind: ProviderDriverKind.make("opencode"),
              continuationIdentity: {
                driverKind: ProviderDriverKind.make("opencode"),
                continuationKey: "opencode",
              },
              displayName: undefined,
              enabled: true,
              snapshot: {
                getSnapshot: Effect.succeed(reported(RELAY)),
                refresh: Effect.succeed(reported(RELAY)),
                streamChanges: Stream.make(reported(RELAY)),
              } as unknown as ProviderInstance["snapshot"],
              orchestrationAdapter: {} as ProviderInstance["orchestrationAdapter"],
              textGeneration: {} as ProviderInstance["textGeneration"],
            }),
        });
        const instance = yield* driver
          .create({
            instanceId: ProviderInstanceId.make(opencode!.instanceId),
            displayName: undefined,
            environment: resolved(opencode!.instance),
            enabled: true,
            config: opencode!.instance.config ?? {},
          })
          .pipe(Effect.provideService(Scope.Scope, scope));
        assert.strictEqual((yield* instance.snapshot.getSnapshot).auth.endpoint, GATEWAY);
        assert.strictEqual((yield* instance.snapshot.refresh).auth.endpoint, GATEWAY);
        const streamed = yield* Stream.runCollect(instance.snapshot.streamChanges);
        assert.deepStrictEqual(
          [...streamed].map((snapshot) => snapshot.auth.endpoint),
          [GATEWAY],
        );
        yield* Scope.close(scope, Exit.void);
      }),
    ).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore)),
  );
});

describe("other sources", () => {
  it.effect("custom gateways, an agent's own key and other endpoints stay as they were", () =>
    withRelay((tokens) =>
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const custom = customGatewayInstances({
          id: "abc12345",
          name: "Company proxy",
          url: "https://llm.example.com/v1",
          format: "both",
          key: KEY,
          models: MODELS,
          piAgentDir: "/pi-custom",
        });
        for (const { instanceId, instance } of custom) {
          if (instance.driver === "claudeAgent") continue;
          const started = yield* start(instanceId, instance, scope);
          assert.deepStrictEqual(started.environment, resolved(instance), instanceId);
          assert.deepStrictEqual(started.config, instance.config ?? {}, instanceId);
        }
        // opencode · LibraOS sending a key of its own keeps it, and the Gateway.
        const [, , opencode] = gatewayProviderInstances(OWN_KEY, MODELS, "/pi");
        const own = yield* start(opencode!.instanceId, opencode!.instance, scope);
        assert.deepStrictEqual(own.environment, resolved(opencode!.instance));
        // Claude at another endpoint keeps its own key; nothing of this app's goes there.
        const { token } = tokens.mint();
        const elsewhere = { ANTHROPIC_BASE_URL: "https://gw.example.com", ANTHROPIC_API_KEY: "sk" };
        assert.deepStrictEqual(withLibraosClaudeKey({}, elsewhere, token).environment, elsewhere);
        yield* Scope.close(scope, Exit.void);
      }),
    ).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore)),
  );

  it.effect("without a running relay the LibraOS agents call the Gateway as before", () =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const [, codex] = gatewayProviderInstances(KEY, MODELS, "/pi");
      const started = yield* start(codex!.instanceId, codex!.instance, scope);
      assert.deepStrictEqual(started.environment, resolved(codex!.instance));
      yield* Scope.close(scope, Exit.void);
    }).pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore)),
  );
});
