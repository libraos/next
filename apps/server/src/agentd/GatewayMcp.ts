import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import { libraosGatewayOrigin } from "@t3tools/contracts/libraosGateway";
import type { McpHttpServer } from "@t3tools/provider-core/server/mcpSession";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { customGatewayKeySecret, GATEWAY_KEY_SECRET } from "../gateway/gatewaySetup.ts";
import { ServerSettingsService } from "../serverSettings.ts";

/** The LibraOS Gateway's id here; a custom gateway goes by its own id. */
export const LIBRAOS_GATEWAY_MCP_ID = "libraos";
const LIBRAOS_GATEWAY_NAME = "LibraOS Gateway";

/** No dots: Codex splits config keys on them. Stable across a rename, so a thread's tools keep their names. */
const gatewayMcpServerName = (gatewayId: string) =>
  gatewayId === LIBRAOS_GATEWAY_MCP_ID ? "libraos-gateway" : `gateway-${gatewayId}`;

/** Where a gateway serves MCP: `/mcp` at the origin of its base URL. */
const gatewayMcpUrl = (base: string) => `${new URL(base).origin}/mcp`;

export interface GatewayMcpTarget {
  readonly id: string;
  /** Any URL of the gateway; its origin is probed. */
  readonly base: string;
  readonly key: string | null;
}

export interface GatewayMcpConnector {
  readonly gatewayId: string;
  /** The server name agents know it by. */
  readonly name: string;
  /** The gateway's name, as Providers shows it. */
  readonly gateway: string;
  readonly url: string;
  readonly hasKey: boolean;
  readonly enabled: boolean;
}

export class GatewayMcpError extends Schema.TaggedError<GatewayMcpError>()("GatewayMcpError", {
  message: Schema.String,
}) {}

/** The MCP servers connected gateways serve; attached to agent threads as plugin servers are. */
export class GatewayMcpService extends Context.Service<
  GatewayMcpService,
  {
    /**
     * Asks the gateway whether it serves MCP and keeps the answer. Never fails: no endpoint
     * attaches nothing, and an unreachable gateway keeps the last answer.
     */
    readonly probe: (target: GatewayMcpTarget) => Effect.Effect<void>;
    /** Forgets a removed gateway's endpoint and switches. */
    readonly forget: (gatewayId: string) => Effect.Effect<void>;
    /** The servers on in the project, by name, each with the gateway's key read now. */
    readonly servers: (
      projectId: ProjectId,
    ) => Effect.Effect<Readonly<Record<string, McpHttpServer>>>;
    /** For listing: no key, only whether one is kept. Without a project, the all-projects switch. */
    readonly connectors: (
      projectId: ProjectId | undefined,
    ) => Effect.Effect<ReadonlyArray<GatewayMcpConnector>>;
    /** Without a project, for every project; with one, for that project only. */
    readonly setEnabled: (input: {
      readonly name: string;
      readonly enabled: boolean;
      readonly projectId?: ProjectId | undefined;
    }) => Effect.Effect<void, GatewayMcpError>;
  }
>()("t3/agentd/GatewayMcp/GatewayMcpService") {}

const GatewayMcpState = Schema.Struct({
  /** Gateway id to the MCP URL it answered on. */
  endpoints: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** Gateway id to its all-projects switch; absent is on. */
  enabled: Schema.optionalKey(Schema.Record(Schema.String, Schema.Boolean)),
  /** Project id to gateway id to that project's switch. */
  projects: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Boolean)),
  ),
});
type GatewayMcpState = typeof GatewayMcpState.Type;

const decodeState = Schema.decodeUnknownOption(Schema.fromJsonString(GatewayMcpState));
const encodeState = Schema.encodeSync(Schema.fromJsonString(GatewayMcpState));

function gatewayMcpEnabled(state: GatewayMcpState, gatewayId: string, projectId?: string): boolean {
  const override = projectId === undefined ? undefined : state.projects?.[projectId]?.[gatewayId];
  return override ?? state.enabled?.[gatewayId] ?? true;
}

/** A project's switch equal to the all-projects one is dropped, so the project follows it again. */
function withGatewayMcpEnabled(
  state: GatewayMcpState,
  gatewayId: string,
  enabled: boolean,
  projectId?: string,
): GatewayMcpState {
  if (projectId === undefined) {
    const { [gatewayId]: _previous, ...rest } = state.enabled ?? {};
    return { ...state, enabled: enabled ? rest : { ...rest, [gatewayId]: false } };
  }
  const { [gatewayId]: _old, ...others } = state.projects?.[projectId] ?? {};
  const overrides =
    enabled === gatewayMcpEnabled(state, gatewayId) ? others : { ...others, [gatewayId]: enabled };
  const { [projectId]: _project, ...projects } = state.projects ?? {};
  return {
    ...state,
    projects:
      Object.keys(overrides).length === 0 ? projects : { ...projects, [projectId]: overrides },
  };
}

function withoutGateway(state: GatewayMcpState, gatewayId: string): GatewayMcpState {
  const { [gatewayId]: _endpoint, ...endpoints } = state.endpoints ?? {};
  const { [gatewayId]: _enabled, ...enabled } = state.enabled ?? {};
  const projects = Object.fromEntries(
    Object.entries(state.projects ?? {}).flatMap(([projectId, overrides]) => {
      const { [gatewayId]: _override, ...rest } = overrides;
      return Object.keys(rest).length === 0 ? [] : [[projectId, rest] as const];
    }),
  );
  return { endpoints, enabled, projects };
}

const PROBE_TIMEOUT = Duration.seconds(10);
const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "libraos-next", version: "1" },
  },
};

/** A JSON-RPC answer with a result, as JSON or as the data of a streamable HTTP event. */
function hasInitializeResult(text: string, contentType: string): boolean {
  const bodies = contentType.includes("text/event-stream")
    ? text
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
    : [text];
  return bodies.some((body) => {
    try {
      const parsed: unknown = JSON.parse(body);
      if (typeof parsed !== "object" || parsed === null) return false;
      const result = Reflect.get(parsed, "result");
      return (
        Reflect.get(parsed, "jsonrpc") === "2.0" && typeof result === "object" && result !== null
      );
    } catch {
      return false;
    }
  });
}

type GatewayMcpProbe = "present" | "absent" | "unreachable";

/**
 * Sends MCP's `initialize` to `url`. A 5xx, a timeout or no answer is unreachable; any other
 * answer without an initialize result means the gateway serves no MCP. Never logs the answer.
 */
const probeGatewayMcp = Effect.fn("GatewayMcp.probeEndpoint")(function* (target: {
  readonly url: string;
  readonly key: string | null;
}) {
  const http = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(target.url).pipe(
    HttpClientRequest.setHeader("accept", "application/json, text/event-stream"),
    HttpClientRequest.bodyJsonUnsafe(INITIALIZE),
  );
  const ask = Effect.gen(function* () {
    const response = yield* http
      .execute(target.key === null ? request : HttpClientRequest.bearerToken(request, target.key))
      .pipe(
        // A redirect could carry the key to another origin.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      );
    if (response.status >= 500) return "unreachable" as const;
    if (response.status < 200 || response.status >= 300) return "absent" as const;
    const text = yield* response.text;
    return hasInitializeResult(text, response.headers["content-type"] ?? "")
      ? ("present" as const)
      : ("absent" as const);
  });
  return yield* ask.pipe(
    Effect.timeoutOption(PROBE_TIMEOUT),
    Effect.map(Option.getOrElse((): GatewayMcpProbe => "unreachable")),
    Effect.orElseSucceed((): GatewayMcpProbe => "unreachable"),
  );
});

const textDecoder = new TextDecoder();

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const settings = yield* ServerSettingsService;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const file = path.join(stateDir, "gateway-mcp.json");
  const lock = yield* Semaphore.make(1);

  const readState = fs.readFileString(file).pipe(
    Effect.map((text) => Option.getOrElse(decodeState(text), (): GatewayMcpState => ({}))),
    Effect.orElseSucceed((): GatewayMcpState => ({})),
  );
  const writeState = (state: GatewayMcpState) =>
    fs
      .makeDirectory(stateDir, { recursive: true })
      .pipe(
        Effect.andThen(fs.writeFileString(`${file}.tmp`, encodeState(state))),
        Effect.andThen(fs.rename(`${file}.tmp`, file)),
      );
  const update = (change: (state: GatewayMcpState) => GatewayMcpState) =>
    lock.withPermits(1)(
      Effect.gen(function* () {
        const before = yield* readState;
        const after = change(before);
        if (encodeState(after) !== encodeState(before)) yield* writeState(after);
      }),
    );

  const readKey = (gatewayId: string) =>
    secrets
      .get(
        gatewayId === LIBRAOS_GATEWAY_MCP_ID
          ? GATEWAY_KEY_SECRET
          : customGatewayKeySecret(gatewayId),
      )
      .pipe(
        Effect.map(Option.map((bytes) => textDecoder.decode(bytes).trim())),
        Effect.map(Option.filter((key) => key !== "")),
        Effect.map(Option.getOrNull),
        Effect.orElseSucceed(() => null),
      );

  /** Gateways still here with an endpoint, by id, with their names; LibraOS only while its key is kept. */
  const present = Effect.gen(function* () {
    const state = yield* readState;
    const custom = yield* settings.getSettings.pipe(
      Effect.map((current) => current.customGateways),
      Effect.orElseSucceed(() => []),
    );
    const found: Array<{ id: string; gateway: string; url: string; key: string | null }> = [];
    for (const [id, url] of Object.entries(state.endpoints ?? {}).toSorted(([a], [b]) =>
      a.localeCompare(b),
    )) {
      const key = yield* readKey(id);
      if (id === LIBRAOS_GATEWAY_MCP_ID) {
        if (key !== null) found.push({ id, gateway: LIBRAOS_GATEWAY_NAME, url, key });
        continue;
      }
      const gateway = custom.find((entry) => entry.id === id);
      if (gateway !== undefined) found.push({ id, gateway: gateway.name, url, key });
    }
    return { state, found };
  });

  const probe: GatewayMcpService["Service"]["probe"] = Effect.fn("GatewayMcp.probe")(
    function* (target) {
      const url = gatewayMcpUrl(target.base);
      const answer = yield* probeGatewayMcp({ url, key: target.key }).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );
      if (answer === "unreachable") return;
      yield* update((state) => {
        const { [target.id]: _previous, ...endpoints } = state.endpoints ?? {};
        return {
          ...state,
          endpoints: answer === "present" ? { ...endpoints, [target.id]: url } : endpoints,
        };
      });
    },
    Effect.catch((cause) =>
      Effect.logWarning("Gateway MCP: could not keep the probe's answer", { cause }),
    ),
  );

  const forget: GatewayMcpService["Service"]["forget"] = Effect.fn("GatewayMcp.forget")(
    function* (gatewayId) {
      yield* update((state) => withoutGateway(state, gatewayId));
    },
    Effect.catch((cause) =>
      Effect.logWarning("Gateway MCP: could not forget a gateway", { cause }),
    ),
  );

  const servers: GatewayMcpService["Service"]["servers"] = Effect.fn("GatewayMcp.servers")(
    function* (projectId) {
      const { state, found } = yield* present;
      const result: Record<string, McpHttpServer> = {};
      for (const { id, url, key } of found) {
        if (!gatewayMcpEnabled(state, id, projectId)) continue;
        result[gatewayMcpServerName(id)] = {
          url,
          headers: key === null ? {} : { Authorization: `Bearer ${key}` },
        };
      }
      return result;
    },
  );

  const connectors: GatewayMcpService["Service"]["connectors"] = Effect.fn("GatewayMcp.connectors")(
    function* (projectId) {
      const { state, found } = yield* present;
      return found.map(({ id, gateway, url, key }): GatewayMcpConnector => ({
        gatewayId: id,
        name: gatewayMcpServerName(id),
        gateway,
        url,
        hasKey: key !== null,
        enabled: gatewayMcpEnabled(state, id, projectId),
      }));
    },
  );

  const setEnabled: GatewayMcpService["Service"]["setEnabled"] = Effect.fn("GatewayMcp.setEnabled")(
    function* (input) {
      const { found } = yield* present;
      const target = found.find((entry) => gatewayMcpServerName(entry.id) === input.name);
      if (target === undefined) {
        return yield* new GatewayMcpError({
          message: `No connected gateway serves ${input.name}.`,
        });
      }
      yield* update((state) =>
        withGatewayMcpEnabled(state, target.id, input.enabled, input.projectId),
      ).pipe(
        Effect.tapError((error) =>
          Effect.logDebug("Gateway MCP setting write failed", { tag: error._tag }),
        ),
        Effect.mapError(() => new GatewayMcpError({ message: "The switch couldn’t be saved." })),
      );
    },
  );

  return GatewayMcpService.of({ probe, forget, servers, connectors, setEnabled });
});

export const layer = Layer.effect(GatewayMcpService, make);
export const layerLive = layer.pipe(Layer.provide(FetchHttpClient.layer));

export const libraosGatewayMcpTarget = (key: string | null): GatewayMcpTarget => ({
  id: LIBRAOS_GATEWAY_MCP_ID,
  base: libraosGatewayOrigin(),
  key,
});
