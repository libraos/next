import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  launchMcpServers,
  type McpProviderSessionConfig,
} from "@t3tools/provider-core/server/mcpSession";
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
import { customGatewayKeySecret, GATEWAY_KEY_SECRET } from "../gateway/gatewaySetup.ts";
import * as ClaudeAdapter from "../orchestration-v2/Adapters/ClaudeAdapter.ts";
import * as CodexAdapter from "../orchestration-v2/Adapters/CodexAdapter.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import * as GatewayMcp from "./GatewayMcp.ts";

const KEY = "lk_gateway_sentinel_7c3e91";
const CUSTOM_KEY = "sk-custom-sentinel-0d4a";
const PROJECT = ProjectId.make("project-a");
const OTHER = ProjectId.make("project-b");
const THREAD = ThreadId.make("thread-gateway-mcp");

const initialized = () =>
  Response.json({
    jsonrpc: "2.0",
    id: 1,
    result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: {} },
  });

function setup() {
  const secrets = new Map<string, Uint8Array>([
    [GATEWAY_KEY_SECRET, new TextEncoder().encode(KEY)],
    [customGatewayKeySecret("abc123"), new TextEncoder().encode(CUSTOM_KEY)],
  ]);
  const asked: Array<{ url: string; method: string; authorization: string | undefined }> = [];
  /** An Error is what fetch throws when the request fails before any answer. */
  let answer: () => Response | Error = initialized;
  const http = HttpClient.make((request) =>
    Effect.suspend(() => {
      asked.push({
        url: request.url,
        method: request.method,
        authorization: request.headers.authorization,
      });
      const answered = answer();
      return answered instanceof Error
        ? Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.TransportError({ request, cause: answered }),
            }),
          )
        : Effect.succeed(HttpClientResponse.fromWeb(request, answered));
    }),
  );
  const layer = GatewayMcp.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(
          ServerSecretStore.ServerSecretStore,
          ServerSecretStore.ServerSecretStore.of({
            get: (name) => Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
            set: (name, value) => Effect.sync(() => void secrets.set(name, value)),
            remove: (name) => Effect.sync(() => void secrets.delete(name)),
            create: () => Effect.die("unused"),
            getOrCreateRandom: () => Effect.die("unused"),
          }),
        ),
        Layer.succeed(HttpClient.HttpClient, http),
        ServerSettingsService.layerTest({
          customGateways: [
            {
              id: "abc123",
              name: "Company proxy",
              url: "https://proxy.example.com/v1",
              format: "openai",
            },
          ],
        }),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3-gateway-mcp-test-" }),
      ),
    ),
    Layer.provideMerge(NodeServices.layer),
  );
  return {
    secrets,
    asked,
    answer: (next: () => Response | Error) => {
      answer = next;
    },
    layer,
  };
}

const libraos = GatewayMcp.libraosGatewayMcpTarget(KEY);

it.effect("a gateway that answers initialize is attached with its key, for every project", () => {
  const h = setup();
  return Effect.gen(function* () {
    const service = yield* GatewayMcp.GatewayMcpService;
    yield* service.probe(libraos);
    // The probe goes to the gateway's own origin only, signed with its key.
    assert.deepStrictEqual(h.asked, [
      {
        url: "https://api.libraos.com/mcp",
        method: "POST",
        authorization: `Bearer ${KEY}`,
      },
    ]);
    const attached = {
      "libraos-gateway": {
        url: "https://api.libraos.com/mcp",
        headers: { Authorization: `Bearer ${KEY}` },
      },
    };
    assert.deepStrictEqual(yield* service.servers(PROJECT), attached);
    assert.deepStrictEqual(yield* service.servers(OTHER), attached);

    // A custom gateway is probed at its origin, whatever path its URL has.
    yield* service.probe({ id: "abc123", base: "https://proxy.example.com/v1", key: CUSTOM_KEY });
    assert.strictEqual(h.asked[1]?.url, "https://proxy.example.com/mcp");
    assert.deepStrictEqual(
      (yield* service.connectors(PROJECT)).map(({ name, gateway, enabled }) => ({
        name,
        gateway,
        enabled,
      })),
      [
        { name: "gateway-abc123", gateway: "Company proxy", enabled: true },
        { name: "libraos-gateway", gateway: "LibraOS Gateway", enabled: true },
      ],
    );
  }).pipe(Effect.provide(h.layer));
});

it.effect("an answer over streamable HTTP's event stream counts too", () => {
  const h = setup();
  h.answer(
    () =>
      new Response(
        `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} })}\n\n`,
        { headers: { "content-type": "text/event-stream" } },
      ),
  );
  return Effect.gen(function* () {
    const service = yield* GatewayMcp.GatewayMcpService;
    yield* service.probe(libraos);
    assert.deepStrictEqual(Object.keys(yield* service.servers(PROJECT)), ["libraos-gateway"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect("a gateway without the endpoint attaches nothing and the probe does not fail", () => {
  const h = setup();
  return Effect.gen(function* () {
    const service = yield* GatewayMcp.GatewayMcpService;
    for (const missing of [
      () => new Response("Not Found", { status: 404 }),
      () => new Response("Method Not Allowed", { status: 405 }),
      // A model list or an HTML page at /mcp is not MCP.
      () => Response.json({ data: [{ id: "m1" }] }),
      () => new Response("<html></html>", { headers: { "content-type": "text/html" } }),
    ]) {
      h.answer(missing);
      yield* service.probe(libraos);
      assert.deepStrictEqual(yield* service.servers(PROJECT), {});
      assert.deepStrictEqual(yield* service.connectors(PROJECT), []);
    }
  }).pipe(Effect.provide(h.layer));
});

it.effect("an unreachable gateway keeps its last answer; a refused key drops it", () => {
  const h = setup();
  return Effect.gen(function* () {
    const service = yield* GatewayMcp.GatewayMcpService;
    yield* service.probe(libraos);
    for (const down of [
      () => new Error("ECONNREFUSED"),
      () => new Response("Bad Gateway", { status: 502 }),
    ]) {
      h.answer(down);
      yield* service.probe(libraos);
      assert.deepStrictEqual(Object.keys(yield* service.servers(PROJECT)), ["libraos-gateway"]);
    }
    h.answer(() => new Response("Unauthorized", { status: 401 }));
    yield* service.probe(libraos);
    assert.deepStrictEqual(yield* service.servers(PROJECT), {});
  }).pipe(Effect.provide(h.layer));
});

it.effect("off for every project or for one project; on again brings it back", () => {
  const h = setup();
  return Effect.gen(function* () {
    const service = yield* GatewayMcp.GatewayMcpService;
    yield* service.probe(libraos);
    const names = (projectId: ProjectId) =>
      service.servers(projectId).pipe(Effect.map((servers) => Object.keys(servers)));

    yield* service.setEnabled({ name: "libraos-gateway", enabled: false, projectId: PROJECT });
    assert.deepStrictEqual(yield* names(PROJECT), []);
    assert.deepStrictEqual(yield* names(OTHER), ["libraos-gateway"]);
    assert.isFalse((yield* service.connectors(PROJECT))[0]?.enabled);
    assert.isTrue((yield* service.connectors(undefined))[0]?.enabled);
    yield* service.setEnabled({ name: "libraos-gateway", enabled: true, projectId: PROJECT });
    assert.deepStrictEqual(yield* names(PROJECT), ["libraos-gateway"]);

    yield* service.setEnabled({ name: "libraos-gateway", enabled: false });
    assert.deepStrictEqual(yield* names(PROJECT), []);
    assert.deepStrictEqual(yield* names(OTHER), []);
    // A project can keep it on while it is off for the rest.
    yield* service.setEnabled({ name: "libraos-gateway", enabled: true, projectId: OTHER });
    assert.deepStrictEqual(yield* names(OTHER), ["libraos-gateway"]);
    yield* service.setEnabled({ name: "libraos-gateway", enabled: true });
    assert.deepStrictEqual(yield* names(PROJECT), ["libraos-gateway"]);

    const refused = yield* service
      .setEnabled({ name: "gateway-nope", enabled: false })
      .pipe(Effect.flip);
    assert.strictEqual(refused._tag, "GatewayMcpError");
  }).pipe(Effect.provide(h.layer));
});

it.effect("a disconnected or removed gateway is not attached", () => {
  const h = setup();
  return Effect.gen(function* () {
    const service = yield* GatewayMcp.GatewayMcpService;
    yield* service.probe(libraos);
    yield* service.probe({ id: "gone", base: "https://gone.example.com", key: null });
    // Not in the settings any more: a removed custom gateway.
    assert.deepStrictEqual(Object.keys(yield* service.servers(PROJECT)), ["libraos-gateway"]);
    h.secrets.delete(GATEWAY_KEY_SECRET);
    assert.deepStrictEqual(yield* service.servers(PROJECT), {});
    h.secrets.set(GATEWAY_KEY_SECRET, new TextEncoder().encode(KEY));
    yield* service.setEnabled({ name: "libraos-gateway", enabled: false, projectId: PROJECT });
    yield* service.forget(GatewayMcp.LIBRAOS_GATEWAY_MCP_ID);
    assert.deepStrictEqual(yield* service.servers(OTHER), {});
    // Connecting again starts from on, not from the forgotten switch.
    yield* service.probe(libraos);
    assert.deepStrictEqual(Object.keys(yield* service.servers(PROJECT)), ["libraos-gateway"]);
  }).pipe(Effect.provide(h.layer));
});

it.effect(
  "Claude Code, Codex and OpenCode launches get the server; the key stays out of files",
  () => {
    const h = setup();
    return Effect.gen(function* () {
      const service = yield* GatewayMcp.GatewayMcpService;
      yield* service.probe(libraos);
      const mcpSession: McpProviderSessionConfig = {
        environmentId: EnvironmentId.make("environment-1"),
        threadId: THREAD,
        providerSessionId: "mcp-session-1",
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        endpoint: "http://127.0.0.1:43123/mcp",
        authorizationHeader: "Bearer t",
        browserToolsAvailable: true,
        gatewayMcpServers: service.servers(PROJECT),
        // A plugin's server of the same name keeps it.
        pluginMcpServers: Effect.succeed({
          docs: { url: "https://docs.example/mcp", headers: {} },
        }),
      };
      const gatewayMcpServers = yield* service.servers(PROJECT);
      const claude = ClaudeAdapter.claudeMcpQueryOverrides({
        mcpSession,
        readOnlySandbox: false,
        gatewayMcpServers,
      }).mcpServers;
      assert.deepStrictEqual(claude?.["libraos-gateway"], {
        type: "http",
        url: "https://api.libraos.com/mcp",
        headers: { Authorization: `Bearer ${KEY}` },
      });

      // Codex and OpenCode are handed the same merged list.
      const handed = yield* launchMcpServers(mcpSession);
      assert.deepStrictEqual(Object.keys(handed).toSorted(), ["docs", "libraos-gateway"]);
      const codex = CodexAdapter.codexThreadRuntimeParams({
        threadId: THREAD,
        mcpSession,
        pluginMcpServers: handed,
      }).config;
      assert.deepStrictEqual(codex["mcp_servers.libraos-gateway"], {
        url: "https://api.libraos.com/mcp",
        http_headers: { Authorization: `Bearer ${KEY}` },
      });

      // Off for the project: none of the three gets it.
      yield* service.setEnabled({ name: "libraos-gateway", enabled: false, projectId: PROJECT });
      assert.deepStrictEqual(Object.keys(yield* launchMcpServers(mcpSession)), ["docs"]);

      // The key is only in the secret store: not in the state file or the listing a client gets.
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { stateDir } = yield* ServerConfig.ServerConfig;
      for (const seen of [
        yield* fs.readFileString(path.join(stateDir, "gateway-mcp.json")),
        JSON.stringify(yield* service.connectors(PROJECT)),
      ]) {
        assert.notInclude(seen, KEY);
      }
    }).pipe(Effect.provide(h.layer));
  },
);
