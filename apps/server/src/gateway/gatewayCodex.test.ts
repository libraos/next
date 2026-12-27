import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderInstallState } from "@t3tools/contracts/providerSetup";
import type { ServerProvider } from "@t3tools/contracts/server";
import { CodexSettings } from "@t3tools/contracts/settings";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HttpClient from "effect/http/HttpClient";

import * as ServerConfig from "../config.ts";
import * as CodexInstallation from "../provider/CodexInstallation.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { makeGatewayCodex } from "./gatewayCodex.ts";
import * as GatewayCodexDefault from "./gatewayCodexDefault.ts";
import { readFirstRunChoice, writeFirstRunChoice } from "./firstRunChoice.ts";
import { GATEWAY_INSTANCE_IDS } from "./gatewaySetup.ts";

const SHIPPED = "/app/codex.tar.gz";
const BIN = "/data/tools/codex/0.166.0/bin";
const custom = ProviderInstanceId.make("gw-firm-codex");
const decodeCodexSettings = Schema.decodeEffect(CodexSettings);

const installState = (phase: ProviderInstallState["phase"], message: string | null = null) =>
  ({
    driver: ProviderDriverKind.make("codex"),
    operationId: "one",
    phase,
    message,
  }) as ProviderInstallState;

const draft = (over: Partial<ServerProviderDraft> = {}) =>
  ({
    enabled: true,
    installed: true,
    status: "ready",
    message: undefined,
    ...over,
  }) as ServerProviderDraft;

const make = Effect.fnUntraced(function* (input: {
  readonly instanceId: ProviderInstanceId;
  readonly path?: string;
  readonly binaryPath?: string;
  readonly state?: ProviderInstallState;
  readonly respond?: () => Response;
}) {
  let starts = 0;
  let requests = 0;
  const state = yield* SubscriptionRef.make(input.state ?? installState("idle"));
  const codex = yield* makeGatewayCodex({
    instanceId: input.instanceId,
    enabled: true,
    config: yield* decodeCodexSettings({
      binaryPath: input.binaryPath ?? "codex",
      launchArgs: `-c 'model_providers.gw_firm.base_url="https://gw.firm.test/v1"'`,
    }),
    environment: { PATH: input.path ?? "/nothing-here" },
  }).pipe(
    Effect.provideService(CodexInstallation.BundledCodexArchive, SHIPPED),
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(CodexInstallation.CodexInstallation)({
          managedDirectory: "/data/tools/codex",
          agentBinDirectory: Effect.succeed(BIN),
          state: SubscriptionRef.get(state),
          changes: SubscriptionRef.changes(state),
          resolve: () =>
            Effect.fail(
              new CodexInstallation.CodexInstallationError({
                operation: "resolve",
                detail: "none",
              }),
            ),
          start: Effect.sync(() => {
            starts++;
            return installState("extracting");
          }),
        }),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              requests++;
              return HttpClientResponse.fromWeb(
                request,
                input.respond?.() ?? new Response("{}", { status: 400 }),
              );
            }),
          ),
        ),
      ),
    ),
  );
  return { codex, starts: () => starts, requests: () => requests };
});

it.layer(NodeServices.layer)("a gateway's Codex", (it) => {
  it.effect("uses the shipped Codex only after everything else on PATH", () =>
    Effect.gen(function* () {
      const h = yield* make({ instanceId: custom, path: "/mine" });
      expect(h.codex.environment.PATH).toBe(`/mine:${BIN}`);
      yield* h.codex.setUp(Effect.void);
      expect(h.starts()).toBe(1);
      const own = ProviderInstanceId.make("codex");
      expect((yield* make({ instanceId: own, path: "/mine" })).codex.environment.PATH).toBe(
        "/mine",
      );
      const chosen = yield* make({ instanceId: custom, path: "/mine", binaryPath: "/opt/codex" });
      yield* chosen.codex.setUp(Effect.void);
      expect([chosen.codex.environment.PATH, chosen.starts()]).toEqual(["/mine", 0]);
    }).pipe(Effect.scoped),
  );

  it.effect("sets nothing up when the person already has a codex", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${directory}/codex`, "#!/bin/sh\n", { mode: 0o755 });
      const h = yield* make({ instanceId: custom, path: directory });
      yield* h.codex.setUp(Effect.void);
      expect(h.starts()).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("offers no update for the shipped Codex, which changes with the app", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const mine = yield* fs.makeTempDirectoryScoped();
      const npm = makeManualOnlyProviderMaintenanceCapabilities({
        provider: ProviderDriverKind.make("codex"),
        packageName: "@openai/codex",
      });
      yield* fs.writeFileString(`${mine}/codex`, "#!/bin/sh\n", { mode: 0o755 });
      const ours = yield* make({ instanceId: custom });
      expect((yield* ours.codex.maintenance(npm)).packageName).toBeNull();
      const theirs = yield* make({ instanceId: custom, path: mine });
      expect(yield* theirs.codex.maintenance(npm)).toBe(npm);
    }).pipe(Effect.scoped),
  );

  it.effect("says that Codex is being set up, and why it could not be", () =>
    Effect.gen(function* () {
      const missing = draft({ installed: false, status: "error", message: "Not found." });
      const running = yield* make({ instanceId: custom, state: installState("extracting") });
      expect(yield* running.codex.explain(missing)).toMatchObject({
        status: "warning",
        message: "Setting up Codex. This can take a minute.",
      });
      const failed = yield* make({ instanceId: custom, state: installState("failed", "Damaged.") });
      expect((yield* failed.codex.explain(missing)).message).toBe("Damaged.");
    }),
  );

  it.effect("names the missing Responses API, and leaves an unclear answer alone", () =>
    Effect.gen(function* () {
      const answer = Effect.fnUntraced(function* (status: number, body: string) {
        const h = yield* make({
          instanceId: custom,
          respond: () => new Response(body, { status }),
        });
        const first = yield* h.codex.explain(draft());
        yield* h.codex.explain(draft());
        return [first.status, h.requests()] as const;
      });
      expect(yield* answer(404, "404 page not found")).toEqual(["error", 2]);
      expect(yield* answer(400, `{"error":"model is required"}`)).toEqual(["ready", 1]);
      expect(yield* answer(404, `{"error":"model not found"}`)).toEqual(["ready", 2]);
      expect(yield* answer(401, "{}")).toEqual(["ready", 2]);
      // LibraOS Gateway serves it, so it is never asked.
      const h = yield* make({ instanceId: GATEWAY_INSTANCE_IDS.codex });
      yield* h.codex.explain(draft());
      expect(h.requests()).toBe(0);
    }),
  );
});

const codexProvider = (status: ServerProvider["status"]) =>
  ({
    instanceId: GATEWAY_INSTANCE_IDS.codex,
    installed: true,
    enabled: true,
    status,
    models: [{ slug: "anthropic/claude-opus-5-5" }, { slug: "openai/gpt-5.5" }],
  }) as unknown as ServerProvider;

const runDefault = Effect.fnUntraced(function* (chosenSince?: ModelSelection) {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* SubscriptionRef.make<ReadonlyArray<ServerProvider>>([
    codexProvider("warning"),
  ]);
  const pi = { instanceId: GATEWAY_INSTANCE_IDS.pi, model: "default" };
  yield* writeFirstRunChoice(stateDir, { by: "pi", instanceId: GATEWAY_INSTANCE_IDS.pi });
  yield* settings.updateSettings({ defaultModelSelection: chosenSince ?? pi });
  yield* Layer.build(
    GatewayCodexDefault.layer.pipe(
      Layer.provide(
        Layer.mock(ProviderRegistry.ProviderRegistry)({
          getProviders: SubscriptionRef.get(providers),
          streamChanges: SubscriptionRef.changes(providers),
        }),
      ),
    ),
  ).pipe(Effect.provideService(CodexInstallation.BundledCodexArchive, SHIPPED));
  yield* SubscriptionRef.set(providers, [codexProvider("ready")]);
  const settled = chosenSince ? null : "codex";
  yield* Effect.yieldNow.pipe(
    Effect.andThen(readFirstRunChoice(stateDir)),
    Effect.repeat({ until: (choice) => (choice?.by ?? null) === settled }),
    Effect.timeout("5 seconds"),
  );
  return (yield* settings.getSettings).defaultModelSelection;
});

const layerDefault = () =>
  Layer.mergeAll(
    ServerSettings.layerTest(),
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-gateway-codex-default-" }),
  ).pipe(Layer.provideMerge(NodeServices.layer));

it.live("the gateway's Codex takes the first-run default from Pi once it is ready", () =>
  Effect.gen(function* () {
    expect(yield* runDefault()).toEqual({
      instanceId: GATEWAY_INSTANCE_IDS.codex,
      model: "openai/gpt-5.5",
    });
  }).pipe(Effect.scoped, Effect.provide(layerDefault())),
);

it.live.each([
  { instanceId: GATEWAY_INSTANCE_IDS.claude, model: "default" },
  { instanceId: GATEWAY_INSTANCE_IDS.pi, model: "openai/gpt-5.5" },
])("a default chosen since stays: $instanceId $model", (chosen) =>
  Effect.gen(function* () {
    expect(yield* runDefault(chosen)).toEqual(chosen);
  }).pipe(Effect.scoped, Effect.provide(layerDefault())),
);

it("offers no default model until Codex is ready with one of OpenAI's", () => {
  expect(GatewayCodexDefault.codexDefaultModel(codexProvider("warning"))).toBeNull();
  expect(
    GatewayCodexDefault.codexDefaultModel({
      ...codexProvider("ready"),
      models: codexProvider("ready").models.slice(0, 1),
    }),
  ).toBeNull();
});
