// oxlint-disable effecttsgo/node-builtin-import -- a temporary home stands in for the workspace's.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import { CustomGateway, type CustomGatewaySync } from "../gateway/CustomGateway.ts";
import { LibraosGateway } from "../gateway/LibraosGateway.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  type EngineWorkerRoute,
  keepWorkspaceModelGateway,
  make,
  WorkspaceModelGateway,
  workspaceDefaultModel,
  workspaceKeyRoute,
  workspaceTextModel,
} from "./WorkspaceModelGateway.ts";

const GATEWAY = "https://gateway.example.com";
const HOME = "/home/person";
const KEY_FILE = `${HOME}/.config/libraos/workspace-model-key`;

// What Engine's workspace key writes for its workers (Engine's modelURLs).
const engineRoute = (keyFile: string, origin = GATEWAY): EngineWorkerRoute => ({
  claudeBaseUrl: origin,
  claudeKeyFile: keyFile,
  codexBaseUrl: `${origin}/v1`,
  codexKeyFile: keyFile,
});

describe("workspaceKeyRoute", () => {
  it("takes the gateway Engine names the workspace's own key for", () => {
    expect(workspaceKeyRoute(engineRoute(KEY_FILE), HOME)).toEqual({
      origin: GATEWAY,
      keyFile: KEY_FILE,
    });
    expect(workspaceKeyRoute(engineRoute("~/.config/libraos/workspace-model-key"), HOME)).toEqual({
      origin: GATEWAY,
      keyFile: KEY_FILE,
    });
    // Only Codex's setting names it: its /v1 is taken off.
    expect(
      workspaceKeyRoute(
        {
          claudeBaseUrl: null,
          claudeKeyFile: null,
          codexBaseUrl: `${GATEWAY}/v1`,
          codexKeyFile: KEY_FILE,
        },
        HOME,
      ),
    ).toEqual({ origin: GATEWAY, keyFile: KEY_FILE });
  });

  it("leaves a key of the person's own, and an address no workspace tool can use, alone", () => {
    expect(workspaceKeyRoute(engineRoute(`${HOME}/.config/libraos/model-key`), HOME)).toBeNull();
    expect(workspaceKeyRoute(engineRoute(KEY_FILE, "http://gateway.example.com"), HOME)).toBeNull();
    expect(
      workspaceKeyRoute(
        { claudeBaseUrl: null, claudeKeyFile: null, codexBaseUrl: null, codexKeyFile: null },
        HOME,
      ),
    ).toBeNull();
  });
});

describe("keepWorkspaceModelGateway", () => {
  it.effect("tells the workers key an earlier build gave from one the person set since", () =>
    Effect.gen(function* () {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-gateway-"));
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
      );
      const file = NodePath.join(home, ".config", "libraos", "model-key");
      NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
      const told = (givenKeyHints?: ReadonlyArray<string>) =>
        keepWorkspaceModelGateway({
          stateDir: NodePath.join(home, "t3"),
          raw: JSON.stringify({ origin: GATEWAY, givenKeyHints }),
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
      expect(yield* told(["lk_Ab3x9Q"])).toBe("none");
      NodeFS.writeFileSync(file, "lk_Ab3x9Q-the-rest-of-it\n");
      expect(yield* told(["lk_zzzzzz", "lk_Ab3x9Q"])).toBe("given");
      expect(yield* told(["lk_zzzzzz"])).toBe("other");
      expect(yield* told()).toBe("other");
      // Too short to name one key: it could be another of the account's.
      expect(yield* told(["lk_A"])).toBe("other");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("workspaceDefaultModel", () => {
  const listing = (instanceId: string, slugs: ReadonlyArray<string>) => ({
    [instanceId]: {
      driver: "claudeAgent",
      config: { customModels: slugs.map((slug) => ({ slug })) },
    },
  });

  it("points new threads at a Claude model on the gateway's Claude Code, else GPT on its Codex", () => {
    const both = {
      ...listing("gw-workspace-claude", ["acme/coder", "claude-haiku-5-5"]),
      ...listing("gw-workspace-codex", ["gpt-9.2-sol"]),
    } as never;
    expect(workspaceDefaultModel(both, null)).toEqual({
      instanceId: "gw-workspace-claude",
      model: "claude-haiku-5-5",
    });
    // LibraOS's own default before the first one listed, which can be the dearest (core#2179).
    const dearestFirst = listing("gw-workspace-claude", [
      "claude-fable-5-2",
      "anthropic/claude-opus-5-6",
    ]) as never;
    expect(workspaceDefaultModel(dearestFirst, null)?.model).toBe("anthropic/claude-opus-5-6");
    const codexOnly = listing("gw-workspace-codex", ["acme/coder", "gpt-9.2-sol"]) as never;
    expect(workspaceDefaultModel(codexOnly, null)).toEqual({
      instanceId: "gw-workspace-codex",
      model: "gpt-9.2-sol",
    });
  });

  it("never picks an agent that is off, and takes Gemini where nothing else is offered (core#2143)", () => {
    const claude = listing("gw-workspace-claude", ["claude-opus-5-6"])["gw-workspace-claude"];
    const current = {
      "gw-workspace-claude": { ...claude, enabled: false },
      ...listing("gw-workspace-codex", ["gpt-9.2-sol"]),
      ...listing("gw-workspace-antigravity", ["gemini-3.1-pro"]),
    };
    const codex = { instanceId: "gw-workspace-codex", model: "gpt-9.2-sol" };
    expect(workspaceDefaultModel(current as never, null)).toEqual(codex);
    // A default on an agent turned off since can start no thread either.
    const off = {
      instanceId: ProviderInstanceId.make("gw-workspace-claude"),
      model: "claude-opus-5-6",
    };
    expect(workspaceDefaultModel(current as never, off)).toEqual(codex);
    const geminiOnly = listing("gw-workspace-antigravity", ["gemini-3.1-pro"]) as never;
    expect(workspaceDefaultModel(geminiOnly, null)).toEqual({
      instanceId: "gw-workspace-antigravity",
      model: "gemini-3.1-pro",
    });
  });

  it("keeps a default the person chose that is still there, and replaces one that went", () => {
    const current = {
      ...listing("gw-workspace-claude", ["claude-haiku-5-5"]),
      ...listing("claudeAgent", ["claude-opus-5-6"]),
    } as never;
    const mine = { instanceId: ProviderInstanceId.make("claudeAgent"), model: "claude-opus-5-6" };
    expect(workspaceDefaultModel(current, mine)).toBeNull();
    // The LibraOS agent an earlier build added, dropped with its handed key.
    const gone = { instanceId: ProviderInstanceId.make("libraosClaude"), model: "claude-opus-5-6" };
    expect(workspaceDefaultModel(current, gone)?.instanceId).toBe("gw-workspace-claude");
  });
});

describe("workspaceTextModel", () => {
  const listing = (driver: string, slugs?: ReadonlyArray<string>, enabled = true) => ({
    driver: ProviderDriverKind.make(driver),
    enabled,
    config: slugs === undefined ? {} : { customModels: slugs.map((slug) => ({ slug })) },
  });
  const settingsWith = (
    providerInstances: Record<string, unknown>,
    chosen: Partial<ServerSettings> = {},
  ) => ({ ...DEFAULT_SERVER_SETTINGS, providerInstances, ...chosen }) as ServerSettings;
  const on = (instanceId: string, model: string) => ({
    instanceId: ProviderInstanceId.make(instanceId),
    model,
  });
  const claude = on("gw-workspace-claude", "claude-haiku-5-5");
  /** The text model after a look at the gateway, as the settings keep it. */
  const looked = (settings: ServerSettings) => {
    const patch = workspaceTextModel(settings);
    return (patch === null ? settings : applyServerSettingsPatch(settings, patch))
      .textGenerationModelSelection;
  };

  it("takes a small Claude model the gateway lists, else a small GPT model, else the default", () => {
    const codex = listing("codex", ["gpt-5.6-sol", "gpt-realtime-mini", "openai/gpt-5.6-mini"]);
    const dear = listing("claudeAgent", ["claude-fable-5-2", "claude-opus-5-6"]);
    const both = {
      "gw-workspace-claude": listing("claudeAgent", [
        "claude-opus-5-6",
        "anthropic/claude-3-haiku",
        "anthropic/claude-haiku-5-5",
      ]),
      "gw-workspace-codex": codex,
    };
    expect(looked(settingsWith(both))).toEqual(
      on("gw-workspace-claude", "anthropic/claude-haiku-5-5"),
    );
    const noHaiku = { "gw-workspace-claude": dear, "gw-workspace-codex": codex };
    expect(looked(settingsWith(noHaiku))).toEqual(on("gw-workspace-codex", "openai/gpt-5.6-mini"));
    // Neither is small: the workspace's default, never a model the gateway doesn't list.
    const large = {
      "gw-workspace-claude": dear,
      "gw-workspace-codex": listing("codex", ["gpt-5.6-sol"]),
    };
    expect(looked(settingsWith(large))).toEqual(on("gw-workspace-claude", "claude-opus-5-6"));
    const threads = on("gw-workspace-codex", "gpt-5.6-sol");
    expect(looked(settingsWith(large, { defaultModelSelection: threads }))).toEqual(threads);
    // Threads on an agent off the gateway don't take text there.
    const own = { ...large, claudeAgent: listing("claudeAgent") };
    const ownThreads = { defaultModelSelection: on("claudeAgent", "claude-opus-5-6") };
    expect(looked(settingsWith(own, ownThreads))).toEqual(
      on("gw-workspace-claude", "claude-opus-5-6"),
    );
    // An agent that is off runs nothing.
    const off = {
      ...both,
      "gw-workspace-claude": listing("claudeAgent", ["claude-haiku-5-5"], false),
    };
    expect(looked(settingsWith(off)).instanceId).toBe("gw-workspace-codex");
    // No model of a known maker: still the gateway's own, not the built-in Codex.
    const unknown = { "gw-workspace-pi": listing("pi", ["acme/coder"]) };
    expect(looked(settingsWith(unknown))).toEqual(on("gw-workspace-pi", "acme/coder"));
  });

  it("names the gateway rather than the person's own Codex while it has nothing to offer", () => {
    // No agents yet, none that lists a model in the settings, and one that is off.
    expect(looked(settingsWith({}))).toEqual(claude);
    const onlyOpenCode = {
      "gw-workspace-claude": listing("claudeAgent", []),
      "gw-workspace-opencode": listing("opencode"),
    };
    expect(looked(settingsWith(onlyOpenCode))).toEqual(claude);
    const off = { "gw-workspace-claude": listing("claudeAgent", [claude.model], false) };
    expect(looked(settingsWith(off))).toEqual(claude);
    // It moves on with the gateway's list.
    const waiting = {
      workspaceTextModel: claude,
      textGenerationModelSelection: claude,
    };
    const dear = { "gw-workspace-claude": listing("claudeAgent", ["claude-opus-5-6"]) };
    expect(looked(settingsWith(dear, waiting))).toEqual(
      on("gw-workspace-claude", "claude-opus-5-6"),
    );
  });

  it("keeps a choice the person made that still works, and replaces one that went", () => {
    const instances = {
      "gw-workspace-claude": listing("claudeAgent", ["claude-opus-5-6", "claude-haiku-5-5"]),
      "gw-workspace-opencode": listing("opencode"),
    };
    const chose = (selection: ModelSelection, made: ModelSelection | null = claude) =>
      looked(
        settingsWith(instances, {
          textGenerationModelSelection: selection,
          workspaceTextModel: made,
        }),
      );
    // On the gateway, on an agent of the person's own, and OpenCode's public model itself.
    for (const mine of [
      on("gw-workspace-claude", "claude-opus-5-6"),
      on("gw-workspace-opencode", "gw_workspace/coder"),
      on("claudeAgent", "claude-sonnet-5-6"),
      on("opencode", "opencode/big-pickle"),
    ]) {
      expect(chose(mine, null)).toEqual(mine);
    }
    // Settings hold the built-in default and the same model picked by hand alike: it is replaced
    // once, and stands when it comes back, whatever became of the gateway's own meanwhile.
    const { textGenerationModelSelection: builtIn } = DEFAULT_SERVER_SETTINGS;
    expect(chose(builtIn, null)).toEqual(claude);
    expect(chose(builtIn)).toEqual(builtIn);
    expect(chose(builtIn, on("gw-workspace-claude", "claude-haiku-4-5"))).toEqual(builtIn);
    // Models the gateway no longer lists, and an agent that is gone.
    expect(chose(on("gw-workspace-claude", "claude-haiku-4-5"))).toEqual(claude);
    expect(chose(on("libraosClaude", "claude-haiku-5-5"))).toEqual(claude);
  });
});

describe("WorkspaceModelGateway", () => {
  /** A workspace's home and this server's state, with Engine's settings as `route` says. */
  const workspace = Effect.gen(function* () {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-gateway-"));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
    );
    const keyFile = NodePath.join(home, ".config", "libraos", "workspace-model-key");
    NodeFS.mkdirSync(NodePath.dirname(keyFile), { recursive: true });
    let route: EngineWorkerRoute | null = engineRoute(keyFile);
    const synced = yield* Queue.unbounded<{ readonly url: string; readonly key: string }>();
    const answers: Array<CustomGatewaySync> = [];
    let dropped = 0;
    const settings = yield* Layer.build(
      ServerSettingsService.layerTest({
        providerInstances: {
          [ProviderInstanceId.make("gw-workspace-claude")]: {
            driver: ProviderDriverKind.make("claudeAgent"),
            config: { customModels: [{ slug: "claude-opus-5-6" }, { slug: "claude-haiku-5-5" }] },
          },
        },
      }),
    ).pipe(Effect.map((context) => Context.get(context, ServerSettingsService)));
    const start = Effect.gen(function* () {
      const context = yield* Layer.build(
        Layer.effect(WorkspaceModelGateway, make(Effect.sync(() => route))).pipe(
          Layer.provide(Layer.succeed(ServerSettingsService, settings)),
          Layer.provide(ServerConfig.layerTest(home, NodePath.join(home, "t3"))),
        ),
      ).pipe(
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(LibraosGateway, {
          dropHandedKey: Effect.sync(() => {
            dropped += 1;
            return false;
          }),
        } as never),
        Effect.provideService(CustomGateway, {
          syncWorkspace: (input: { readonly url: string; readonly key: string }) =>
            Queue.offer(synced, input).pipe(
              Effect.as(answers.shift() ?? ({ kind: "updated" } as const)),
            ),
        } as never),
        Effect.provide(NodeServices.layer),
      );
      return Context.get(context, WorkspaceModelGateway);
    });
    const stateDir = NodePath.join(home, "t3", "userdata");
    return {
      home,
      keyFile,
      synced,
      answers,
      settings,
      start,
      dropped: () => dropped,
      setRoute: (next: EngineWorkerRoute | null) => void (route = next),
      /** What `relay workspace model-gateway` writes inside. */
      mark: (origin: string | null) => {
        NodeFS.mkdirSync(NodePath.join(stateDir, "agentd"), { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(stateDir, "agentd", "workspace-model-gateway"),
          JSON.stringify({ origin }),
        );
      },
    };
  });

  it.effect("gives a workspace from an earlier version its text model, and only once", () =>
    Effect.gen(function* () {
      const { start, keyFile, mark, answers, setRoute, settings } = yield* workspace;
      const textModel = settings.getSettings.pipe(
        Effect.map((current) => current.textGenerationModelSelection),
      );
      mark(GATEWAY);
      NodeFS.writeFileSync(keyFile, "cgwk-one\n");
      // Its agents are there already, so this waits for neither LibraOS Engine nor the gateway.
      setRoute(null);
      expect(yield* (yield* start).sync).toBe("unknown");
      expect(yield* textModel).toEqual({
        instanceId: "gw-workspace-claude",
        model: "claude-haiku-5-5",
      });
      // The person signs in to Codex and picks its small model, which is also the built-in default.
      const { textGenerationModelSelection: codex } = DEFAULT_SERVER_SETTINGS;
      yield* settings.updateSettings({ textGenerationModelSelection: codex });
      setRoute(engineRoute(keyFile));
      answers.push({ kind: "unchanged" }, { kind: "unchanged" });
      expect(yield* (yield* start).sync).toBe("ready");
      expect(yield* textModel).toEqual(codex);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps text on the gateway where Codex was off and is turned on again", () =>
    Effect.gen(function* () {
      const { start, mark, setRoute, settings } = yield* workspace;
      const textModel = settings.getSettings.pipe(
        Effect.map((current) => current.textGenerationModelSelection),
      );
      const haiku = { instanceId: "gw-workspace-claude", model: "claude-haiku-5-5" };
      const codex = (enabled: boolean) =>
        settings.updateProviderInstance({
          operation: "upsert",
          instanceId: ProviderInstanceId.make("codex"),
          instance: { driver: ProviderDriverKind.make("codex"), enabled },
        });
      yield* codex(false);
      mark(GATEWAY);
      setRoute(null);
      const service = yield* start;
      yield* service.sync;
      expect(yield* textModel).toEqual(haiku);
      yield* codex(true);
      expect(yield* textModel).toEqual(haiku);
    }).pipe(Effect.scoped),
  );

  // Reported on a fresh workspace whose first list failed: text went to whichever agent of the
  // person's own was signed in (core#2263).
  it.effect.each(["codex", "claudeAgent"])(
    "leaves text to nobody, not to the person's own %s, until the gateway lists a model",
    (own) =>
      Effect.gen(function* () {
        const { start, keyFile, mark, answers, settings } = yield* workspace;
        const listed = (yield* settings.getSettings).providerInstances;
        const textModel = settings.getSettings.pipe(
          Effect.map((current) => current.textGenerationModelSelection),
        );
        const codex = {
          [ProviderInstanceId.make("codex")]: {
            driver: ProviderDriverKind.make("codex"),
            enabled: own === "codex",
          },
        };
        const haiku = { instanceId: "gw-workspace-claude", model: "claude-haiku-5-5" };
        yield* settings.updateProviderInstances(() => codex);
        expect((yield* textModel).instanceId).toBe(own);
        mark(GATEWAY);
        NodeFS.writeFileSync(keyFile, "cgwk-one\n");
        answers.push({ kind: "modelsProblem", message: "gateway.example.com answered HTTP 503." });
        const service = yield* start;
        yield* service.sync;
        expect(yield* textModel).toEqual(haiku);
        // One the person picks meanwhile stands, also once the gateway answers.
        const mine = DEFAULT_SERVER_SETTINGS.textGenerationModelSelection;
        yield* settings.updateProviderInstances(() => listed);
        yield* settings.updateSettings({ textGenerationModelSelection: mine });
        answers.push({ kind: "added" });
        yield* service.sync;
        expect(yield* textModel).toEqual(mine);
      }).pipe(Effect.scoped),
  );

  it.effect("does nothing on a server no computer told it is on its own gateway", () =>
    Effect.gen(function* () {
      const { start, keyFile, synced, dropped, settings } = yield* workspace;
      NodeFS.writeFileSync(keyFile, "cgwk-one\n");
      const service = yield* start;
      expect(yield* service.sync).toBe("off");
      expect((yield* settings.getSettings).textGenerationModelSelection).toEqual(
        DEFAULT_SERVER_SETTINGS.textGenerationModelSelection,
      );
      expect(yield* Queue.size(synced)).toBe(0);
      expect(dropped()).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "follows the key Engine names as it rotates, while running and after a restart, and drops a handed LibraOS key",
    () =>
      Effect.gen(function* () {
        const { start, keyFile, synced, mark, dropped } = yield* workspace;
        mark(GATEWAY);
        NodeFS.writeFileSync(keyFile, "cgwk-one\n");
        yield* start;
        // Its first look, as the server starts.
        expect(yield* Queue.take(synced)).toEqual({ url: GATEWAY, key: "cgwk-one" });
        expect(dropped()).toBe(1);
        // Engine replaced the key at a wake (the server kept running through the save).
        NodeFS.writeFileSync(keyFile, "cgwk-two\n");
        // Within seconds, as the message that woke the workspace follows (core#2271).
        yield* TestClock.adjust("2 seconds");
        expect(yield* Queue.take(synced)).toEqual({ url: GATEWAY, key: "cgwk-two" });
        // A restart reads the key the file holds then, never a copy kept from before.
        NodeFS.writeFileSync(keyFile, "cgwk-three\n");
        const restarted = yield* start;
        expect(yield* Queue.take(synced)).toEqual({ url: GATEWAY, key: "cgwk-three" });
        expect(yield* restarted.sync).toBe("ready");
      }).pipe(Effect.scoped),
  );

  it.effect("tries again on its own when the gateway's models can't be read", () =>
    Effect.gen(function* () {
      const { start, keyFile, synced, mark, answers } = yield* workspace;
      mark(null);
      NodeFS.writeFileSync(keyFile, "cgwk-one\n");
      answers.push({ kind: "modelsProblem", message: "gateway.example.com answered HTTP 503." });
      yield* start;
      expect(yield* Queue.take(synced)).toEqual({ url: GATEWAY, key: "cgwk-one" });
      // Nothing changed, but the last try fell short: asked again, though not at every look.
      let looks = 0;
      yield* TestClock.adjust("2 seconds").pipe(
        Effect.andThen(Effect.sync(() => (looks += 1))),
        Effect.forever,
        Effect.forkScoped,
      );
      expect(yield* Queue.take(synced)).toEqual({ url: GATEWAY, key: "cgwk-one" });
      expect(looks).toBeGreaterThanOrEqual(14);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "takes no key of the person's own, nor one Engine names at another gateway than the workspace's",
    () =>
      Effect.gen(function* () {
        const { start, home, keyFile, synced, mark, setRoute } = yield* workspace;
        NodeFS.writeFileSync(keyFile, "cgwk-one\n");
        mark(GATEWAY);
        setRoute(engineRoute(NodePath.join(home, ".config", "libraos", "model-key")));
        const service = yield* start;
        expect(yield* service.sync).toBe("no_key");
        setRoute(engineRoute(keyFile, "https://other.example.com"));
        expect(yield* service.sync).toBe("other_gateway");
        setRoute(null);
        expect(yield* service.sync).toBe("unknown");
        expect(yield* Queue.size(synced)).toBe(0);
      }).pipe(Effect.scoped),
  );
});
