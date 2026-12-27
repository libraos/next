import {
  CustomGatewayError,
  type CustomGatewaySaveInput,
  type CustomGatewayAddResult,
  type CustomGatewayList,
  type CustomGatewaySetting,
  type CustomGatewaySummary,
  customGatewayAgentsOf,
  customGatewayOffers,
  defaultGatewayName,
} from "@t3tools/contracts/customGateway";
import type { LibraosGatewayModel } from "@t3tools/contracts/libraosGateway";
import type { ProviderInstanceConfigMap } from "@t3tools/contracts/providerInstance";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { askCodingAgents, askGeminiModels, askModels } from "./gatewayKeyModels.ts";
import { SystemCertificateRefresh } from "../agentd/systemCertificates.ts";
import { GatewayMcpService } from "../agentd/GatewayMcp.ts";
import {
  customGatewayInstanceIds,
  customGatewayInstances,
  extendCustomGatewayInstances,
  nextGatewayAccentColor,
  customGatewayKeySecret,
  customGatewayModelAgents,
  customGatewayModels,
  customPiTarget,
  newCustomGatewayId,
  trimGatewayUrl,
  withCustomGateway,
  withCustomGatewayKey,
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

export class CustomGateway extends Context.Service<
  CustomGateway,
  {
    readonly list: Effect.Effect<CustomGatewayList, CustomGatewayError>;
    /**
     * Adds a gateway using the fetched or supplied models, or extends a saved gateway to both
     * formats using its existing models. An unreadable model list leaves the gateway unsaved.
     */
    readonly add: (
      input: CustomGatewaySaveInput,
    ) => Effect.Effect<CustomGatewayAddResult, CustomGatewayError>;
    /** A blank name names the gateway after its URL's host. */
    readonly rename: (
      id: string,
      name: string,
    ) => Effect.Effect<CustomGatewayList, CustomGatewayError>;
    /** Turns off the listed models for every agent of the gateway; at least one stays on. */
    readonly setHiddenModels: (
      id: string,
      hiddenModels: ReadonlyArray<string>,
    ) => Effect.Effect<CustomGatewayList, CustomGatewayError>;
    /** Removes the gateway's agents and key; nothing else. */
    readonly remove: (id: string) => Effect.Effect<CustomGatewayList, CustomGatewayError>;
    /** Gives the agents the gateway's current list; one it cannot read leaves the last one. */
    readonly refreshModels: (id: string) => Effect.Effect<CustomGatewayList, CustomGatewayError>;
    /** Where to send requests and with which key; for the server only, never a client. */
    readonly connection: (id: string) => Effect.Effect<CustomGatewayConnection, CustomGatewayError>;
    /** Gives OpenAI-format gateways added before they had a Pi agent that agent, once; runs at start. */
    readonly backfillPi: Effect.Effect<void>;
    /**
     * A cloud workspace's own gateway (core#2138), kept under `WORKSPACE_GATEWAY_ID` so it is
     * updated in place: added at `url` with `key`, or its agents given `key` when the key or the
     * address changed. An unreadable model list adds nothing, or leaves the agents' last list.
     */
    readonly syncWorkspace: (input: {
      readonly url: string;
      readonly key: string;
    }) => Effect.Effect<CustomGatewaySync, CustomGatewayError>;
  }
>()("t3/gateway/CustomGateway") {}

/** The id of a cloud workspace's own gateway: 9 characters, so never one `newCustomGatewayId` makes. */
export const WORKSPACE_GATEWAY_ID = "workspace";

export type CustomGatewaySync =
  | { readonly kind: "added" | "updated" | "unchanged" }
  | { readonly kind: "modelsProblem"; readonly message: string };

export interface CustomGatewayConnection {
  readonly id: string;
  readonly name: string;
  readonly base: string;
  readonly key: string | null;
}

const fail = (message: string) => new CustomGatewayError({ message });
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/** The URL as typed without trailing slashes, if it is http(s). */
function readGatewayUrl(raw: string): string | null {
  const url = trimGatewayUrl(raw);
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

const ALL_AGENTS = ["claude", "codex", "opencode", "pi", "antigravity"] as const;

const agentsOf = (instances: Record<string, unknown>, id: string) => {
  const ids = customGatewayInstanceIds(id);
  return ALL_AGENTS.filter((agent) => Object.hasOwn(instances, ids[agent]));
};

function summarize(
  instances: ProviderInstanceConfigMap,
  gateway: CustomGatewaySetting,
  hasKey: boolean,
): CustomGatewaySummary {
  const models = (customGatewayModels(instances, gateway.id) ?? []).map((model) => model.id);
  // Which agent offers a model shows in the agents' own lists.
  const { modelAgents: _agents, ...setting } = gateway;
  return {
    ...setting,
    hasKey,
    agents: agentsOf(instances, gateway.id),
    modelCount: models.length,
    models,
    hiddenModels: gateway.hiddenModels ?? [],
    mediaModels: gateway.mediaModels ?? [],
  };
}

const sameMedia = (
  a: CustomGatewaySetting["mediaModels"],
  b: CustomGatewaySetting["mediaModels"],
) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

const baseOf = (url: string) => `${url.replace(/\/v1$/, "")}/v1`;

const sameAgents = (
  a: CustomGatewaySetting["modelAgents"],
  b: CustomGatewaySetting["modelAgents"],
) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function typedModels(ids: ReadonlyArray<string>): ReadonlyArray<LibraosGatewayModel> {
  const unique = new Set(ids.map((id) => id.trim()).filter((id) => id !== ""));
  return Array.from(unique, (id) => ({ id }));
}

export const make = Effect.fn("CustomGateway.make")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettingsService;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const lock = yield* Semaphore.make(1);
  const gatewayMcp = yield* Effect.serviceOption(GatewayMcpService);
  const probeMcp = (gateway: CustomGatewaySetting, key: string | null) =>
    Option.isNone(gatewayMcp)
      ? Effect.void
      : gatewayMcp.value.probe({ id: gateway.id, base: gateway.url, key });
  const withFiles = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
    );
  const piDirOf = (id: string) =>
    piGatewayAgentDir(path, stateDir, customGatewayInstanceIds(id).pi);

  const storageFailure = (what: string) => (cause: unknown) =>
    Effect.logWarning(`Custom gateway: failed to ${what}`, { cause }).pipe(
      Effect.andThen(Effect.fail(fail(`Could not ${what} on this host.`))),
    );

  const readSettings = settings.getSettings.pipe(Effect.catch(storageFailure("read settings")));

  const readKey = (id: string) =>
    secrets
      .get(customGatewayKeySecret(id))
      .pipe(
        Effect.map(Option.map((bytes) => textDecoder.decode(bytes).trim())),
        Effect.map(Option.filter((key) => key !== "")),
        Effect.map(Option.getOrNull),
        Effect.catch(storageFailure("read the gateway's key")),
      );

  const writePi = (
    gateway: CustomGatewaySetting,
    hasKey: boolean,
    models: ReadonlyArray<LibraosGatewayModel>,
  ) =>
    withFiles(
      writePiGatewayAgentDir(
        piDirOf(gateway.id),
        customPiTarget(gateway, hasKey),
        models.filter((model) => customGatewayOffers(gateway.modelAgents, model.id, "pi")),
      ),
    ).pipe(Effect.catch(storageFailure("write the Pi agent's model list")));

  /** Before the agents get `models`, so the Pi agent's next start already reads them. */
  const syncPi = Effect.fn("CustomGateway.syncPi")(function* (
    gateway: CustomGatewaySetting,
    models: ReadonlyArray<LibraosGatewayModel>,
  ) {
    const current = yield* readSettings;
    if (current.providerInstances[customGatewayInstanceIds(gateway.id).pi] === undefined) return;
    yield* writePi(gateway, (yield* readKey(gateway.id)) !== null, models);
  });

  const askOnce = (gateway: CustomGatewaySetting, key: string | null) =>
    askModels({ base: baseOf(gateway.url), name: gateway.name, key }).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
    );
  /**
   * The listed models with the agents each may be used from, where the gateway says (a Computing
   * Gateway's coding agents and Gemini lists); none of it read, every model goes to every agent.
   */
  const readAgents = Effect.fn("CustomGateway.readAgents")(function* (
    gateway: CustomGatewaySetting,
    key: string | null,
    listed: ReadonlyArray<LibraosGatewayModel>,
    endpoints: ReadonlyMap<string, { readonly only: boolean }>,
  ) {
    const held = yield* askCodingAgents({ base: baseOf(gateway.url), key }).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
    );
    const gemini = new Map(endpoints);
    let models = listed;
    // A gateway whose list does not say which models Gemini's own API serves may list them there.
    if (endpoints.size === 0 && customGatewayAgentsOf(gateway.format).includes("antigravity")) {
      const origin = baseOf(gateway.url).replace(/\/v1$/, "");
      const native = yield* askGeminiModels({ origin, key }).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );
      for (const id of native ?? []) gemini.set(id, { only: true });
      const missing = (native ?? []).filter((id) => !listed.some((model) => model.id === id));
      if (missing.length > 0) models = [...listed, ...missing.map((id) => ({ id }))];
    }
    // Empty when the gateway said nothing: a gateway saved without it predates this read.
    return { models, modelAgents: customGatewayModelAgents(models, held, gemini) ?? {} };
  });
  // A CA installed in the system store since the last read counts without a restart.
  const ask = Effect.fn("CustomGateway.ask")(function* (
    gateway: CustomGatewaySetting,
    key: string | null,
  ) {
    const answer = yield* askOnce(gateway, key);
    if (answer.kind !== "unavailable" || answer.untrusted !== true) return answer;
    yield* yield* SystemCertificateRefresh;
    return yield* askOnce(gateway, key);
  });

  const list: CustomGateway["Service"]["list"] = Effect.gen(function* () {
    const current = yield* readSettings;
    const gateways = yield* Effect.forEach(current.customGateways, (gateway) =>
      readKey(gateway.id).pipe(
        Effect.map((key) => summarize(current.providerInstances, gateway, key !== null)),
      ),
    );
    return { gateways };
  }).pipe(Effect.withSpan("CustomGateway.list"));

  const find = Effect.fn("CustomGateway.find")(function* (id: string) {
    const gateway = (yield* readSettings).customGateways.find((entry) => entry.id === id);
    if (gateway === undefined) return yield* fail("That gateway is no longer here.");
    return gateway;
  });

  const extend = Effect.fn("CustomGateway.extend")(function* (
    input: Extract<CustomGatewaySaveInput, { extendId: string }>,
  ) {
    const id = input.extendId;
    const current = yield* readSettings;
    const gateway = current.customGateways.find((entry) => entry.id === id);
    if (gateway === undefined) return yield* fail("That gateway is no longer here.");
    const storedKey = yield* readKey(id);
    if (gateway.format === "both") {
      return {
        kind: "added",
        gateway: summarize(current.providerInstances, gateway, storedKey !== null),
      } satisfies CustomGatewayAddResult;
    }
    const key = storedKey ?? (input.key?.trim() || null);
    if (key === null) return yield* fail("Claude Code needs a key for this gateway.");
    const models = customGatewayModels(current.providerInstances, id);
    if (!models?.length) return yield* fail("This gateway has no models to share.");
    const updated = { ...gateway, format: "both" } as const;
    const addedKey = storedKey === null;
    const piId = customGatewayInstanceIds(id).pi;
    const hasPi = current.providerInstances[piId] !== undefined;
    const addPi = gateway.format === "anthropic" && !hasPi;
    const updatePi = addedKey && hasPi;
    const writeKey = secrets
      .set(customGatewayKeySecret(id), textEncoder.encode(key))
      .pipe(Effect.catch(storageFailure("store the gateway's key")));

    const saved = yield* Effect.gen(function* () {
      if (addedKey) yield* writeKey;
      if (addPi || updatePi) yield* writePi(updated, true, models);
      return yield* settings
        .updateProviderInstances(
          (instances) =>
            extendCustomGatewayInstances(
              instances,
              { ...updated, key, models, piAgentDir: piDirOf(id) },
              gateway.format === "openai" ? "claude" : "codex",
              addedKey,
              addPi,
            ),
          {
            customGateways: current.customGateways.map((entry) =>
              entry.id === id ? updated : entry,
            ),
          },
        )
        .pipe(Effect.catch(storageFailure("save the gateway and its agents")));
    }).pipe(
      Effect.onError(() =>
        Effect.gen(function* () {
          if (addPi) {
            yield* withFiles(removePiGatewayAgentDir(piDirOf(id))).pipe(
              Effect.ignore({ log: true }),
            );
          }
          if (updatePi) {
            yield* writePi(gateway, false, models).pipe(Effect.ignore({ log: true }));
          }
          if (addedKey) {
            yield* secrets.remove(customGatewayKeySecret(id)).pipe(Effect.ignore({ log: true }));
          }
        }),
      ),
      Effect.uninterruptible,
    );
    if (addPi) {
      yield* withFiles(choosePiFirstRunDefault(settings, piId, stateDir)).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Custom gateway: could not make Pi the default agent", { cause }),
        ),
      );
    }
    // Probed without a key when added, its MCP endpoint may have refused it.
    if (addedKey) yield* probeMcp(updated, key);
    return {
      kind: "added",
      gateway: summarize(saved.providerInstances, updated, true),
    } satisfies CustomGatewayAddResult;
  });

  /** A new gateway under `id`; `piDefault`: its Pi may become the first-run default. */
  const addNew = Effect.fn("CustomGateway.addNew")(function* (
    input: Exclude<CustomGatewaySaveInput, { extendId: string }>,
    id: string,
    piDefault: boolean,
  ) {
    const url = readGatewayUrl(input.url);
    if (url === null) return yield* fail("Enter the gateway's http:// or https:// URL.");
    const key = input.key?.trim() || null;
    // Without one, Claude Code would send the person's own Claude login to this gateway.
    if (input.format !== "openai" && key === null) {
      return yield* fail("An Anthropic-format gateway needs a key.");
    }
    const agents = customGatewayAgentsOf(input.format).filter(
      (agent) => input.agents === undefined || input.agents.includes(agent),
    );
    if (agents.length === 0) {
      return yield* fail("Pick at least one agent that works with this format.");
    }
    const existing = (yield* readSettings).customGateways;
    const base: CustomGatewaySetting = {
      id,
      name: input.name?.trim() || defaultGatewayName(url),
      url,
      format: input.format,
    };
    let models: ReadonlyArray<LibraosGatewayModel>;
    let gateway: CustomGatewaySetting = { ...base, modelAgents: {} };
    if (input.models !== undefined) {
      models = typedModels(input.models);
      if (models.length === 0) return yield* fail("Enter at least one model id.");
    } else {
      const answer = yield* ask(base, key);
      if (answer.kind !== "models") {
        return {
          kind: "modelsProblem",
          message: answer.message,
        } satisfies CustomGatewayAddResult;
      }
      if (answer.models.length === 0) {
        return {
          kind: "modelsProblem",
          message: `${base.name} lists no models.`,
        } satisfies CustomGatewayAddResult;
      }
      const read = yield* readAgents(base, key, answer.models, answer.gemini);
      models = read.models;
      if (answer.media.length > 0) gateway = { ...gateway, mediaModels: answer.media };
      gateway = { ...gateway, modelAgents: read.modelAgents };
    }
    const ids = customGatewayInstanceIds(id);
    const withPi = agents.includes("pi");
    const instances = customGatewayInstances({
      ...gateway,
      key,
      models,
      piAgentDir: piDirOf(id),
    }).filter(({ instanceId }) => agents.some((agent) => ids[agent] === instanceId));
    yield* Effect.gen(function* () {
      if (key !== null) {
        yield* secrets
          .set(customGatewayKeySecret(id), textEncoder.encode(key))
          .pipe(Effect.catch(storageFailure("store the gateway's key")));
      }
      if (withPi) yield* writePi(gateway, key !== null, models);
      yield* settings
        .updateProviderInstances(
          (current) => {
            const accentColor = nextGatewayAccentColor(current);
            return {
              ...current,
              ...Object.fromEntries(
                instances.map(({ instanceId, instance }) => [
                  instanceId,
                  { ...instance, accentColor },
                ]),
              ),
            };
          },
          { customGateways: [...existing, gateway] },
        )
        .pipe(Effect.catch(storageFailure("save the gateway and its agents")));
    }).pipe(
      Effect.onError(() =>
        Effect.gen(function* () {
          if (withPi) {
            yield* withFiles(removePiGatewayAgentDir(piDirOf(id))).pipe(
              Effect.ignore({ log: true }),
            );
          }
          if (key !== null) {
            yield* secrets.remove(customGatewayKeySecret(id)).pipe(Effect.ignore({ log: true }));
          }
        }),
      ),
      Effect.uninterruptible,
    );
    if (withPi && piDefault) {
      yield* withFiles(choosePiFirstRunDefault(settings, ids.pi, stateDir)).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Custom gateway: could not make Pi the default agent", { cause }),
        ),
      );
    }
    yield* probeMcp(gateway, key);
    return {
      kind: "added",
      gateway: {
        ...summarize({}, gateway, key !== null),
        modelCount: models.length,
        models: models.map((model) => model.id),
        agents,
      },
    } satisfies CustomGatewayAddResult;
  });

  const add: CustomGateway["Service"]["add"] = (input) => {
    if ("extendId" in input) return lock.withPermits(1)(extend(input));
    return lock
      .withPermits(1)(
        Effect.gen(function* () {
          const existing = (yield* readSettings).customGateways;
          let id = newCustomGatewayId();
          while (existing.some((entry) => entry.id === id)) id = newCustomGatewayId();
          return yield* addNew(input, id, true);
        }),
      )
      .pipe(Effect.withSpan("CustomGateway.add"));
  };

  const syncWorkspace: CustomGateway["Service"]["syncWorkspace"] = (input) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const id = WORKSPACE_GATEWAY_ID;
          const current = yield* readSettings;
          const gateway = current.customGateways.find((entry) => entry.id === id);
          if (gateway === undefined) {
            const added = yield* addNew(
              { url: input.url, key: input.key, format: "both" },
              id,
              false,
            );
            return added.kind === "added"
              ? ({ kind: "added" } as const)
              : ({ kind: "modelsProblem", message: added.message } as const);
          }
          const url = readGatewayUrl(input.url);
          if (url === null) return yield* fail("Enter the gateway's http:// or https:// URL.");
          if (url === gateway.url && (yield* readKey(id)) === input.key)
            return { kind: "unchanged" } as const;
          const updated = { ...gateway, url };
          const models = customGatewayModels(current.providerInstances, id) ?? [];
          yield* Effect.gen(function* () {
            if (current.providerInstances[customGatewayInstanceIds(id).pi] !== undefined)
              yield* writePi(updated, true, models);
            yield* settings
              .updateProviderInstances(
                (instances) =>
                  withCustomGatewayKey(instances, {
                    ...updated,
                    key: input.key,
                    models,
                    piAgentDir: piDirOf(id),
                  }),
                {
                  customGateways: current.customGateways.map((entry) =>
                    entry.id === id ? updated : entry,
                  ),
                },
              )
              .pipe(Effect.catch(storageFailure("save the gateway and its agents")));
            // Last: a stored key says the agents have it, so a try that fell short runs again.
            yield* secrets
              .set(customGatewayKeySecret(id), textEncoder.encode(input.key))
              .pipe(Effect.catch(storageFailure("store the gateway's key")));
          }).pipe(Effect.uninterruptible);
          yield* probeMcp(updated, input.key);
          return { kind: "updated" } as const;
        }),
      )
      .pipe(Effect.withSpan("CustomGateway.syncWorkspace"));

  const rename: CustomGateway["Service"]["rename"] = (id, name) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const gateway = yield* find(id);
          const renamed = { ...gateway, name: name.trim() || defaultGatewayName(gateway.url) };
          yield* settings
            .updateProviderInstances((current) => withCustomGateway(current, renamed, null))
            .pipe(Effect.catch(storageFailure("rename the gateway's agents")));
          const stored = (yield* readSettings).customGateways;
          yield* settings
            .updateSettings({
              customGateways: stored.map((entry) => (entry.id === id ? renamed : entry)),
            })
            .pipe(Effect.catch(storageFailure("save the gateway")));
        }),
      )
      .pipe(Effect.andThen(list), Effect.withSpan("CustomGateway.rename"));

  const setHiddenModels: CustomGateway["Service"]["setHiddenModels"] = (id, hiddenModels) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const gateway = yield* find(id);
          const current = yield* readSettings;
          const shown = customGatewayModels(current.providerInstances, id) ?? [];
          const known = [
            ...shown,
            ...(gateway.hiddenModels ?? [])
              .filter((model) => !shown.some((entry) => entry.id === model))
              .map((model) => ({ id: model })),
          ];
          const hidden = known
            .map((model) => model.id)
            .filter((model) => hiddenModels.includes(model));
          const models = known.filter((model) => !hidden.includes(model.id));
          if (models.length === 0) return yield* fail("Keep at least one model on.");
          const updated = { ...gateway, hiddenModels: hidden };
          yield* syncPi(gateway, models);
          yield* settings
            .updateProviderInstances((instances) => withCustomGateway(instances, gateway, models))
            .pipe(Effect.catch(storageFailure("update the gateway's agents")));
          yield* settings
            .updateSettings({
              customGateways: current.customGateways.map((entry) =>
                entry.id === id ? updated : entry,
              ),
            })
            .pipe(Effect.catch(storageFailure("save the gateway")));
        }),
      )
      // A client that goes away mid-save must not leave a model off with no record of it.
      .pipe(
        Effect.uninterruptible,
        Effect.andThen(list),
        Effect.withSpan("CustomGateway.setHiddenModels"),
      );

  const remove: CustomGateway["Service"]["remove"] = (id) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const current = yield* readSettings;
          for (const instanceId of Object.values(customGatewayInstanceIds(id))) {
            if (!Object.hasOwn(current.providerInstances, instanceId)) continue;
            yield* settings
              .updateProviderInstance({ operation: "remove", instanceId })
              .pipe(Effect.catch(storageFailure("remove the gateway's agents")));
          }
          yield* secrets
            .remove(customGatewayKeySecret(id))
            .pipe(Effect.catch(storageFailure("remove the gateway's key")));
          yield* withFiles(removePiGatewayAgentDir(piDirOf(id))).pipe(
            Effect.catch(storageFailure("remove the Pi agent's directory")),
          );
          yield* withFiles(
            clearFirstRunDefault(settings, customGatewayInstanceIds(id), stateDir),
          ).pipe(Effect.catch(storageFailure("clear the default agent")));
          const stored = (yield* readSettings).customGateways;
          yield* settings
            .updateSettings({ customGateways: stored.filter((entry) => entry.id !== id) })
            .pipe(Effect.catch(storageFailure("remove the gateway")));
          if (Option.isSome(gatewayMcp)) yield* gatewayMcp.value.forget(id);
        }),
      )
      .pipe(Effect.andThen(list), Effect.withSpan("CustomGateway.remove"));

  const refreshModels: CustomGateway["Service"]["refreshModels"] = (id) =>
    lock
      .withPermits(1)(
        Effect.gen(function* () {
          const gateway = yield* find(id);
          const key = yield* readKey(id);
          yield* probeMcp(gateway, key);
          const answer = yield* ask(gateway, key);
          // Ids typed because the list was unreadable stay until it can be read.
          if (answer.kind !== "models") return yield* fail(answer.message);
          if (answer.models.length === 0) return yield* fail(`${gateway.name} lists no models.`);
          const read = yield* readAgents(gateway, key, answer.models, answer.gemini);
          const updated = { ...gateway, modelAgents: read.modelAgents };
          const hidden = gateway.hiddenModels ?? [];
          const offered = read.models.filter((model) => !hidden.includes(model.id));
          // Every listed model turned off would leave agents with nothing: offer the list again.
          const models = offered.length > 0 ? offered : read.models;
          yield* syncPi(updated, models);
          yield* settings
            .updateProviderInstances((current) => withCustomGateway(current, updated, models))
            .pipe(Effect.catch(storageFailure("update the gateway's agents")));
          if (
            sameMedia(gateway.mediaModels, answer.media) &&
            sameAgents(gateway.modelAgents, read.modelAgents)
          ) {
            return;
          }
          const stored = (yield* readSettings).customGateways;
          yield* settings
            .updateSettings({
              customGateways: stored.map((entry) =>
                entry.id === id
                  ? { ...entry, mediaModels: answer.media, modelAgents: read.modelAgents }
                  : entry,
              ),
            })
            .pipe(Effect.catch(storageFailure("save the gateway")));
        }),
      )
      .pipe(Effect.andThen(list), Effect.withSpan("CustomGateway.refreshModels"));

  const connection: CustomGateway["Service"]["connection"] = Effect.fn("CustomGateway.connection")(
    function* (id) {
      const gateway = yield* find(id);
      return { id, name: gateway.name, base: baseOf(gateway.url), key: yield* readKey(id) };
    },
  );

  const backfillPi: CustomGateway["Service"]["backfillPi"] = lock
    .withPermits(1)(
      withFiles(
        backfillPiOnce(
          stateDir,
          "custom",
          Effect.gen(function* () {
            const current = yield* readSettings;
            for (const gateway of current.customGateways) {
              if (gateway.format !== "openai") continue;
              const ids = customGatewayInstanceIds(gateway.id);
              const present = current.providerInstances[ids.pi] !== undefined;
              if (yield* hadPiGatewayAgent(present, piDirOf(gateway.id))) continue;
              const models = customGatewayModels(current.providerInstances, gateway.id);
              if (models === null || models.length === 0) continue;
              const key = yield* readKey(gateway.id);
              yield* writePi(gateway, key !== null, models);
              const accentColor =
                current.providerInstances[ids.codex]?.accentColor ??
                current.providerInstances[ids.opencode]?.accentColor;
              for (const { instanceId, instance } of customGatewayInstances({
                ...gateway,
                key,
                models,
                piAgentDir: piDirOf(gateway.id),
              })) {
                if (instanceId !== ids.pi) continue;
                yield* settings.updateProviderInstance({
                  operation: "upsert",
                  instanceId,
                  instance: accentColor === undefined ? instance : { ...instance, accentColor },
                });
              }
              yield* choosePiFirstRunDefault(settings, ids.pi, stateDir);
            }
            return true;
          }),
        ),
      ),
    )
    .pipe(
      Effect.catch((cause) =>
        Effect.logWarning("Custom gateway: could not add the Pi agents", { cause }),
      ),
      Effect.withSpan("CustomGateway.backfillPi"),
    );

  // Gateways added before their agents were read get their split once; one that cannot be read
  // keeps its lists until a refresh.
  const readAgentsOnce = withFiles(
    Effect.gen(function* () {
      const marker = path.join(stateDir, "pi-gateway", ".read-custom-gateway-agents");
      if (yield* fs.exists(marker)) return;
      for (const gateway of (yield* readSettings).customGateways) {
        if (gateway.modelAgents !== undefined) continue;
        yield* refreshModels(gateway.id).pipe(Effect.ignore({ log: true }));
      }
      yield* fs.makeDirectory(path.dirname(marker), { recursive: true, mode: 0o700 });
      yield* fs.writeFileString(marker, "");
    }),
  ).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Custom gateway: could not read the gateways' agents", { cause }),
    ),
  );

  yield* settings.ready.pipe(
    Effect.andThen(backfillPi),
    Effect.andThen(readAgentsOnce),
    Effect.catch((cause) =>
      Effect.logWarning("Custom gateway: startup backfill failed", { cause }),
    ),
    Effect.forkScoped,
  );

  return CustomGateway.of({
    backfillPi,
    list,
    add,
    rename,
    setHiddenModels,
    remove,
    refreshModels,
    connection,
    syncWorkspace,
  });
});

export const layer = Layer.effect(CustomGateway, make()).pipe(Layer.provide(FetchHttpClient.layer));
