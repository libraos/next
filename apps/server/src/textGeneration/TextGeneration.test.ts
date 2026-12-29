import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { TextGenerationError } from "@t3tools/contracts/git";
import { DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  DEFAULT_SERVER_SETTINGS,
  type ServerSettings as ServerSettingsValue,
} from "@t3tools/contracts/settings";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Quiescence from "@t3tools/shared/Quiescence";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import * as Calls from "../../testkit/story/Calls.ts";
import * as StubAdapter from "../../testkit/story/StubAdapter.ts";
import { workspaceTextModel } from "../agentd/WorkspaceModelGateway.ts";
import { LibraosModelsHere } from "../gateway/libraosModelsHere.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TextGeneration from "./TextGeneration.ts";
import * as TextGenerators from "./TextGenerators.ts";

const makeStaticSnapshot = (snapshot: ServerProvider): ManagedServerProvider => ({
  resolveMaintenance: () =>
    Effect.succeed({ provider: snapshot.driver, packageName: null, update: null }),
  getSnapshot: Effect.succeed(snapshot),
  refresh: Effect.succeed(snapshot),
  streamChanges: Stream.empty,
  applyUsageLimits: () => Effect.void,
});

const makeTestOrchestrationAdapter = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) =>
  StubAdapter.make({
    key: instanceId,
    config: { driver },
    calls: Calls.make(Quiescence.makeController().tracker),
    turns: new Map(),
  });

const makeRecordingTextGeneration = (
  calls: ModelSelection[],
  replyJson: string,
  options: { readonly investigatesCheckout?: boolean } = {},
) => {
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      calls.push(request.modelSelection);
    }).pipe(Effect.andThen(TextGenerationOperations.decodeJsonReply(request, "Test", replyJson)));
  return TextGenerationOperations.fromRunner(
    "Test",
    options.investigatesCheckout === false
      ? TextGenerationOperations.withoutInvestigation("Test", runner)
      : runner,
  );
};

const layerProviderInstanceRegistry = (instances: ReadonlyArray<ProviderInstance>) =>
  Layer.effect(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
      ProviderInstanceRegistry.ProviderInstanceRegistry.of({
        ...empty,
        listInstances: Effect.succeed(instances),
        getInstance: (id) =>
          Effect.succeed(instances.find((instance) => instance.instanceId === id)),
      }),
    ),
  ).pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty));

const layerEmptySourceControlRegistry = Layer.effect(
  SourceControlProviderRegistry.SourceControlProviderRegistry,
  SourceControlProviderRegistry.makeWithProviders([]),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer)),
      TestSourceControlHost.layer(),
      ServerConfig.layerTest(process.cwd(), { prefix: "t3code-text-generation-test-" }),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const PREFLIGHT_PRIMARY_STATES = [
  "ready",
  "pending",
  "exhausted",
  "not installed",
  "disabled",
  "disabled, thread default model cannot generate text",
  "disabled, fallback disabled for project",
] as const;

it.effect.each(PREFLIGHT_PRIMARY_STATES)("text generation preflight: %s", (primaryState) =>
  Effect.gen(function* () {
    const primary = ProviderInstanceId.make("codex");
    const fallback = ProviderInstanceId.make("claude_work");
    const projectId = ProjectId.make("project-a");
    const selection = {
      instanceId: primary,
      model: "chat-model",
      options: [{ id: "effort", value: "high" }],
    };
    const threadDefault = {
      instanceId: fallback,
      model: "z-ai/glm-5.3-flash",
      options: [{ id: "thinking", value: false }],
    };
    const calls: ModelSelection[] = [];
    const instances: ProviderInstance[] = [primary, fallback].map((instanceId) => {
      const driver = ProviderDriverKind.make(instanceId === primary ? "codex" : "claudeAgent");
      const snapshot: ServerProvider = {
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
        ...(primaryState === "pending" && instanceId === primary
          ? { installed: false, status: "warning", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "not installed" && instanceId === primary
          ? { installed: false, status: "error", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "disabled, thread default model cannot generate text" &&
        instanceId === fallback
          ? {
              models: [
                {
                  slug: threadDefault.model,
                  name: threadDefault.model,
                  isCustom: true,
                  supportsTextGeneration: false,
                  capabilities: null,
                },
              ],
            }
          : {}),
        ...(primaryState.startsWith("disabled") && instanceId === primary
          ? { enabled: false, status: "disabled" }
          : {}),
        ...(primaryState === "exhausted" && instanceId === primary
          ? {
              usageLimits: {
                checkedAt: "1970-01-01T00:00:00Z",
                windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
              },
            }
          : {}),
      };
      return {
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(snapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: makeRecordingTextGeneration(
          calls,
          JSON.stringify({ title: "Generated title" }),
        ),
      };
    });
    const settingsLayer = ServerSettings.layerTest({
      providerInstances: {
        [fallback]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          config: { customModels: [threadDefault.model] },
        },
      },
      defaultModelSelection: threadDefault,
      ...(primaryState === "disabled, fallback disabled for project"
        ? {
            projectSettingsOverrides: {
              [projectId]: { providerInstances: { [fallback]: { enabled: false } } },
            },
          }
        : {}),
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry(instances),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(Layer.provideMerge(settingsLayer)),
      ),
    );
    const generated = yield* service
      .generateThreadTitle({
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection:
          primaryState === "disabled, thread default model cannot generate text"
            ? threadDefault
            : selection,
        projectId,
      })
      .pipe(Effect.exit);
    if (primaryState === "disabled, fallback disabled for project") {
      expect(Exit.isFailure(generated)).toBe(true);
      expect(calls).toEqual([]);
      return;
    }
    expect(generated).toEqual(Exit.succeed({ title: "Generated title" }));
    expect(calls).toEqual([
      primaryState === "ready" || primaryState === "pending"
        ? selection
        : primaryState === "disabled, thread default model cannot generate text"
          ? {
              instanceId: fallback,
              model:
                DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[ProviderDriverKind.make("claudeAgent")],
            }
          : threadDefault,
    ]);
  }),
);

const WORKSPACE_STATES = [
  "gateway ready",
  "gateway without a small model",
  "gateway not checked yet",
  "gateway chosen, not checked yet",
  "gateway Claude missing, own Codex signed in",
  "gateway agents missing, own Codex signed in",
  "nothing listed yet, own Codex signed in",
  "only OpenCode lists a model, own Codex signed in",
  "own Claude chosen and signed out, own Codex signed in",
  "no gateway",
  "OpenCode chosen",
] as const;

// What a cloud workspace reports: Codex was never signed in to, and OpenCode needs no sign-in.
it.effect.each(WORKSPACE_STATES)("text in a cloud workspace (core#2263): %s", (state) =>
  Effect.gen(function* () {
    const calls: ModelSelection[] = [];
    const listed = (slug: string) => ({ slug, name: slug, isCustom: true, capabilities: null });
    const unchecked = state.endsWith("not checked yet");
    const gatewayModels =
      state === "gateway without a small model"
        ? { claude: ["claude-opus-5-6"], codex: ["gpt-5.6-sol", "gpt-6-luna"] }
        : state === "gateway Claude missing, own Codex signed in"
          ? { claude: ["claude-opus-5-6", "claude-haiku-5-5"], codex: ["gpt-6-luna"] }
          : { claude: ["claude-opus-5-6", "claude-haiku-5-5"], codex: ["gpt-5.6-sol"] };
    const agent = (
      id: string,
      driverName: string,
      snapshot: Pick<ServerProvider, "installed" | "status" | "auth"> & Partial<ServerProvider>,
    ): ProviderInstance => {
      const instanceId = ProviderInstanceId.make(id);
      const driver = ProviderDriverKind.make(driverName);
      return {
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot({
          instanceId,
          driver,
          enabled: true,
          version: null,
          checkedAt: "1970-01-01T00:00:00Z",
          models: [],
          slashCommands: [],
          skills: [],
          ...snapshot,
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ title: "Named" })),
      };
    };
    const signedOut = {
      installed: true,
      status: "error",
      auth: { status: "unauthenticated" },
    } as const;
    const signedIn = {
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
    } as const;
    const empty = state.startsWith("nothing") || state.startsWith("only");
    const missing = (id: string) =>
      state === "gateway agents missing, own Codex signed in" ||
      (state === "gateway Claude missing, own Codex signed in" && id === "gw-workspace-claude");
    const onGateway = (id: string, driver: string, models: ReadonlyArray<string>) =>
      agent(id, driver, {
        ...(unchecked
          ? { installed: false, status: "warning", auth: { status: "unknown" } }
          : missing(id)
            ? { installed: false, status: "error", auth: { status: "unknown" } }
            : signedIn),
        models: models.map(listed),
      });
    const instances = [
      agent("codex", "codex", state.endsWith("own Codex signed in") ? signedIn : signedOut),
      agent("claudeAgent", "claudeAgent", signedOut),
      agent("opencode", "opencode", {
        installed: true,
        status: "ready",
        auth: { status: "authenticated", type: "opencode", anonymous: true },
        models: [{ ...listed("opencode/big-pickle"), isCustom: false }],
      }),
      ...(state === "no gateway" || state.startsWith("nothing")
        ? []
        : [
            onGateway("gw-workspace-claude", "claudeAgent", empty ? [] : gatewayModels.claude),
            onGateway("gw-workspace-codex", "codex", empty ? [] : gatewayModels.codex),
          ]),
    ];
    const configured = (driver: string, models: ReadonlyArray<string>) => ({
      driver: ProviderDriverKind.make(driver),
      config: { customModels: models },
    });
    const settings: ServerSettingsValue = {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances:
        state === "no gateway" || state.startsWith("nothing")
          ? {}
          : {
              [ProviderInstanceId.make("gw-workspace-claude")]: configured(
                "claudeAgent",
                empty ? [] : gatewayModels.claude,
              ),
              [ProviderInstanceId.make("gw-workspace-codex")]: configured(
                "codex",
                empty ? [] : gatewayModels.codex,
              ),
              ...(empty
                ? {
                    [ProviderInstanceId.make("gw-workspace-opencode")]: {
                      driver: ProviderDriverKind.make("opencode"),
                      config: {},
                    },
                  }
                : {}),
            },
    };
    // As the server of a computer told it is on its own gateway keeps them.
    const kept = applyServerSettingsPatch(settings, workspaceTextModel(settings) ?? {});
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry(instances),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(
          Layer.provideMerge(
            ServerSettings.layerTest({
              providerInstances: settings.providerInstances,
              ...(empty ? { workspaceTextModel: kept.workspaceTextModel } : {}),
            }),
          ),
        ),
      ),
    );
    const chosen = empty
      ? kept.textGenerationModelSelection
      : state === "OpenCode chosen"
        ? { instanceId: ProviderInstanceId.make("opencode"), model: "opencode/big-pickle" }
        : state === "own Claude chosen and signed out, own Codex signed in"
          ? { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-haiku-5-5" }
          : state === "gateway chosen, not checked yet" ||
              (state.startsWith("gateway") && state.endsWith("own Codex signed in"))
            ? {
                instanceId: ProviderInstanceId.make("gw-workspace-claude"),
                model: "claude-haiku-5-5",
              }
            : { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" };
    const generated = yield* service
      .generateThreadTitle({
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection: chosen,
      })
      .pipe(Effect.exit);
    const expected: Record<(typeof WORKSPACE_STATES)[number], ReadonlyArray<unknown>> = {
      "gateway ready": [{ instanceId: "gw-workspace-claude", model: "claude-haiku-5-5" }],
      // Never the agent's usual small model where the gateway doesn't list it.
      "gateway without a small model": [{ instanceId: "gw-workspace-codex", model: "gpt-6-luna" }],
      // Nobody is asked, so the title stays the person's own words.
      "gateway not checked yet": [],
      "gateway chosen, not checked yet": [chosen],
      // The person's own Codex is ready, but nobody chose it for text.
      "gateway Claude missing, own Codex signed in": [
        { instanceId: "gw-workspace-codex", model: "gpt-6-luna" },
      ],
      "gateway agents missing, own Codex signed in": [],
      "nothing listed yet, own Codex signed in": [],
      "only OpenCode lists a model, own Codex signed in": [],
      "own Claude chosen and signed out, own Codex signed in": [
        { instanceId: "gw-workspace-claude", model: "claude-haiku-5-5" },
      ],
      "no gateway": [],
      "OpenCode chosen": [chosen],
    };
    expect(calls).toEqual(expected[state]);
    expect(Exit.isSuccess(generated)).toBe(expected[state].length > 0);
  }),
);

const LIBRAOS_OFF_STATES = [
  "off, own Claude ready",
  "off, nobody else ready",
  "off, built-in Codex signed out",
  "refused before the plan was read, own Claude ready",
  "refused before the plan was read, nobody else ready",
  "on",
] as const;

it.effect.each(LIBRAOS_OFF_STATES)("texts with LibraOS models on this computer %s", (state) =>
  Effect.gen(function* () {
    const libraos = ProviderInstanceId.make("libraosClaude");
    const claude = ProviderInstanceId.make("claudeAgent");
    const codex = ProviderInstanceId.make("codex");
    const calls: string[] = [];
    const here = yield* Ref.make(!state.startsWith("off"));
    const agent = (instanceId: ProviderInstanceId, ready: boolean): ProviderInstance => {
      const driver = ProviderDriverKind.make(instanceId === codex ? "codex" : "claudeAgent");
      const runner: TextGenerationOperations.Runner = (request) =>
        Effect.sync(() => calls.push(instanceId)).pipe(
          Effect.andThen(
            instanceId === libraos && state !== "on"
              ? Effect.fail(
                  new TextGenerationError({
                    operation: request.operation,
                    detail:
                      "API Error: 403 Your team's Enterprise plan's model use is on your company gateway. Your team's owner turned off LibraOS models on this computer. Continue this chat in Cloud.",
                  }),
                )
              : TextGenerationOperations.decodeJsonReply(
                  request,
                  "Test",
                  JSON.stringify({ title: "Written", subject: "Written", body: "" }),
                ),
          ),
        );
      return {
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot({
          instanceId,
          driver,
          enabled: true,
          installed: true,
          status: ready ? "ready" : "error",
          auth: { status: ready ? "authenticated" : "unauthenticated" },
          version: null,
          checkedAt: "1970-01-01T00:00:00Z",
          models: [],
          slashCommands: [],
          skills: [],
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: TextGenerationOperations.fromRunner("Test", runner),
      };
    };
    const service = yield* TextGeneration.make.pipe(
      Effect.provideService(LibraosModelsHere, here),
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry([
            agent(libraos, true),
            agent(codex, false),
            agent(claude, state.endsWith("own Claude ready")),
          ]),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(
          Layer.provideMerge(
            ServerSettings.layerTest({
              providerInstances: {
                [libraos]: { driver: ProviderDriverKind.make("claudeAgent"), config: {} },
              },
            }),
          ),
        ),
      ),
    );
    const modelSelection = {
      instanceId: state === "off, built-in Codex signed out" ? codex : libraos,
      model: "claude-haiku-5-5",
    };
    const commit = (stagedSummary: string, policy?: { kind: "conventional_commits" }) =>
      service.generateCommitMessage({
        cwd: "/tmp",
        branch: "main",
        stagedSummary,
        stagedPatch: "",
        modelSelection,
        ...(policy ? { policy: { ...policy, inferRepositoryConventions: false } } : {}),
      });
    const pullRequest = service.generatePrContent({
      cwd: "/tmp",
      baseBranch: "main",
      headBranch: "feature",
      commitSummary: "abc1235 Fix the test\nabc1234 Add the parser\n",
      diffSummary: "",
      diffPatch: "",
      modelSelection,
    });
    const title = yield* service
      .generateThreadTitle({ cwd: "/tmp", message: "hello", linkedContext: "", modelSelection })
      .pipe(Effect.exit);
    const refusedFirst = state.startsWith("refused") ? [libraos] : [];
    if (state === "on" || state.endsWith("own Claude ready")) {
      const writer = state === "on" ? libraos : claude;
      expect(title).toEqual(Exit.succeed({ title: "Written" }));
      expect((yield* commit("M\tsrc/a.ts")).subject).toBe("Written");
      expect((yield* pullRequest).title).toBe("Written");
      // The refused one is asked once, and never again.
      expect(calls).toEqual([...refusedFirst, writer, writer, writer]);
      return;
    }
    // The title stays the person's own words.
    expect(Exit.isFailure(title)).toBe(true);
    expect((yield* commit("M\tsrc/a.ts")).subject).toBe("Update a.ts");
    expect((yield* commit("R100\told.ts\tsrc/new.ts")).subject).toBe("Rename new.ts");
    expect((yield* commit("A\ta.ts\nA\tb.ts")).subject).toBe("Add 2 files");
    expect((yield* commit("A\ta.ts\nD\tb.ts", { kind: "conventional_commits" })).subject).toBe(
      "chore: update 2 files",
    );
    expect((yield* commit("A\ta.ts\n\n[truncated]")).subject).toBe("Update project files");
    expect(yield* pullRequest).toEqual({
      title: "Add the parser",
      body: "- Add the parser\n- Fix the test",
    });
    expect(calls).toEqual(refusedFirst);
  }),
);

it.effect.each(["openrouter", "opencode"] as const)(
  "a review guide aimed at %s falls back to an agent that can read the checkout",
  (writer) =>
    Effect.gen(function* () {
      const claude = ProviderInstanceId.make("claudeAgent");
      const driver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];
      const claudeSnapshot: ServerProvider = {
        instanceId: claude,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      };
      const instance = {
        instanceId: claude,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: claude },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(claudeSnapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(claude, driver),
        investigatesCheckout: true,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] })),
      } satisfies ProviderInstance;
      const writerId = ProviderInstanceId.make(writer);
      const openCodeDriver = ProviderDriverKind.make("opencode");
      const openCode = {
        ...instance,
        instanceId: writerId,
        driverKind: openCodeDriver,
        continuationIdentity: { driverKind: openCodeDriver, continuationKey: writerId },
        snapshot: makeStaticSnapshot({
          ...claudeSnapshot,
          instanceId: writerId,
          driver: openCodeDriver,
          supportsTextGeneration: true,
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(writerId, openCodeDriver),
        investigatesCheckout: false,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] }), {
          investigatesCheckout: false,
        }),
      } satisfies ProviderInstance;
      const serviceWith = (instances: ReadonlyArray<ProviderInstance>) =>
        TextGeneration.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerProviderInstanceRegistry(instances),
              TextGenerators.layer.pipe(
                Layer.provide(
                  Layer.succeed(
                    HttpClient.HttpClient,
                    HttpClient.make(() => Effect.die("a text generator cannot investigate")),
                  ),
                ),
                Layer.provide(NodeServices.layer),
                Layer.provide(NodeCrypto.layer),
              ),
              layerEmptySourceControlRegistry,
              ProviderInstallationGate.layer,
            ).pipe(
              Layer.provideMerge(
                ServerSettings.layerTest({
                  textGenerators: {
                    [ProviderInstanceId.make("openrouter")]: {
                      kind: "openaiCompatible",
                      baseUrl: "https://openrouter.test/v1",
                      apiKey: "test-key",
                      enabled: true,
                    },
                  },
                }),
              ),
            ),
          ),
        );
      const input = {
        cwd: "/tmp",
        projectCwd: "/tmp",
        number: 1,
        title: "Change",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: { instanceId: writerId, model: "some/model" },
      };
      const writers = writer === "opencode" ? [openCode] : [];
      yield* (yield* serviceWith([...writers, instance])).generateReviewGuide(input);
      expect(calls.map((selection) => selection.instanceId)).toEqual([claude]);

      // With no agent ready, it says what is missing instead of calling the selected writer.
      const failure = yield* Effect.flip((yield* serviceWith(writers)).generateReviewGuide(input));
      expect(failure.detail).toMatch(
        /^Review guides need a coding agent that can read the checkout/,
      );
    }),
);

it.effect("a provider update does not hold a branch name past its timeout", () =>
  Effect.gen(function* () {
    const instanceId = ProviderInstanceId.make("codex");
    const driver = ProviderDriverKind.make("codex");
    const calls: ModelSelection[] = [];
    const instance = {
      instanceId,
      driverKind: driver,
      continuationIdentity: { driverKind: driver, continuationKey: instanceId },
      displayName: undefined,
      enabled: true,
      snapshot: makeStaticSnapshot({
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      }),
      orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
      textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ branch: "named" })),
    } satisfies ProviderInstance;
    const gate = ProviderInstallationGate.make({
      isInstalling: () => Effect.succeed(false),
      hold: () => Effect.void,
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry([instance]),
          TextGenerators.layer.pipe(
            Layer.provide(
              Layer.succeed(
                HttpClient.HttpClient,
                HttpClient.make(() => Effect.die("unexpected http request")),
              ),
            ),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          ),
          layerEmptySourceControlRegistry,
          Layer.succeed(ProviderInstallationGate.ProviderInstallationGate, gate),
        ).pipe(Layer.provideMerge(ServerSettings.layerTest({}))),
      ),
    );
    const installing = yield* Deferred.make<void>();
    const update = yield* gate
      .update(
        [instanceId],
        Deferred.succeed(installing, undefined).pipe(Effect.andThen(Effect.never)),
      )
      .pipe(Effect.forkChild);
    yield* Deferred.await(installing);
    const generate = service.generateBranchName({
      cwd: "/tmp",
      message: "hello",
      modelSelection: { instanceId, model: "chat-model" },
      responseTimeout: "20 seconds",
    });

    const blocked = yield* generate.pipe(Effect.flip, Effect.forkChild);
    yield* TestClock.adjust("20 seconds");
    expect((yield* Fiber.join(blocked)).detail).toBe("Timed out after 20 seconds.");
    expect(calls).toEqual([]);

    yield* Fiber.interrupt(update);
    expect((yield* generate).branch).toContain("named");
  }),
);
