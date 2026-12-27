// oxlint-disable effecttsgo/node-builtin-import -- Uses temporary connector manifests and local HTTP callbacks.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";

import * as NodeCryptoLayer from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { AgentdCustomizeAgentConnectors } from "@t3tools/contracts/agentdCustomize";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentdConnectors from "./AgentdConnectors.ts";
import * as AgentdPlugins from "./AgentdPlugins.ts";
import * as GatewayMcp from "./GatewayMcp.ts";

const SECRET = "sk-very-secret-value";
const projectId = ProjectId.make("project-1");
const claudeId = ProviderInstanceId.make("claude-test");
const codexId = ProviderInstanceId.make("codex-test");
const opencodeId = ProviderInstanceId.make("opencode-test");
const piId = ProviderInstanceId.make("pi-test");

const notFound = () =>
  Effect.succeed({
    stdout: "",
    stderr: "",
    code: ChildProcessSpawner.ExitCode(1),
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
  });

/** The service over temp homes: a Claude, a Codex whose binary is missing, and an OpenCode. */
const withService = <A, E>(
  use: (context: {
    readonly connectors: AgentdConnectors.AgentdConnectorsService["Service"];
    readonly configFile: string;
    readonly cwd: string;
    readonly fs: FileSystem.FileSystem;
    readonly settings: ServerSettings.ServerSettingsService["Service"];
  }) => Effect.Effect<A, E>,
  gatewayMcp?: Layer.Layer<GatewayMcp.GatewayMcpService>,
  app?: { readonly mcpGatewayEnabled: boolean },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped();
    const claudeHome = path.join(dir, "claude-home");
    const cwd = path.join(dir, "repo");
    yield* fs.makeDirectory(claudeHome);
    yield* fs.makeDirectory(cwd);
    const configFile = path.join(claudeHome, ".claude.json");
    yield* fs.writeFileString(
      configFile,
      JSON.stringify({
        mcpServers: { tools: { command: "t", env: { TOKEN: SECRET } } },
        projects: { [cwd]: { disabledMcpServers: [] } },
      }),
    );
    yield* fs.writeFileString(
      path.join(cwd, ".mcp.json"),
      JSON.stringify({ mcpServers: { shared: { command: "s" } } }),
    );
    const settings = ServerSettings.layerTest({
      providerInstances: {
        [claudeId]: { driver: "claudeAgent", enabled: true, config: { homePath: claudeHome } },
        [codexId]: {
          driver: "codex",
          enabled: true,
          config: {
            binaryPath: path.join(dir, "no-such-codex"),
            homePath: path.join(dir, "codex"),
          },
        },
        [opencodeId]: { driver: "opencode", enabled: true },
        [piId]: { driver: "pi", enabled: true },
      },
      ...(app === undefined ? {} : { mcpGatewayEnabled: app.mcpGatewayEnabled }),
    });
    const projects = Layer.mock(ProjectStore.ProjectStoreV2)({
      get: (id) =>
        Effect.succeed(
          id === projectId
            ? Option.some({ projectId, workspaceRoot: cwd } as ProjectStore.ProjectRow)
            : Option.none(),
        ),
    });
    const plugins = Layer.mock(AgentdPlugins.AgentdPluginsService)({
      connectors: () =>
        Effect.succeed([
          {
            plugin: "kit",
            name: "kit-search",
            server: { command: "search", env: { KEY: SECRET } },
            claudeOnly: false,
          },
          {
            plugin: "kit",
            name: "kit-sse",
            server: { type: "sse", url: "https://kit.example/sse" },
            claudeOnly: true,
          },
        ]),
    });
    // git: not a repository, so the project's own folder is Claude's key.
    const runner = Layer.succeed(ProcessRunner.ProcessRunner, { run: notFound });
    // Upstream's MCP sign-in, its secrets in a temp state folder.
    const oauth =
      app === undefined
        ? Layer.empty
        : McpClientOAuth.layer.pipe(
            Layer.provideMerge(ServerSecretStore.layer),
            Layer.provideMerge(
              ServerConfig.layerTest(process.cwd(), { prefix: "agentd-connectors-oauth-test-" }),
            ),
            Layer.provideMerge(NodeCryptoLayer.layer),
          );
    const layer = AgentdConnectors.layer.pipe(
      Layer.provideMerge(
        Layer.mergeAll(settings, projects, plugins, runner, gatewayMcp ?? Layer.empty, oauth),
      ),
    );
    // The default instances resolve their homes here too, never the real one.
    const inTempHome = Effect.provideService(HostProcess.HomeDirectory, dir);
    // Built in the test's scope: the sign-in's secret store lives as long as the test.
    const services = yield* Layer.build(layer).pipe(inTempHome);
    return yield* use({
      connectors: Context.get(services, AgentdConnectors.AgentdConnectorsService),
      configFile,
      cwd,
      fs,
      settings: Context.get(services, ServerSettings.ServerSettingsService),
    }).pipe(inTempHome);
  }).pipe(
    Effect.provideService(HostProcess.Environment, { PATH: "" }),
    Effect.scoped,
    Effect.provide(Layer.merge(NodeServices.layer, FetchHttpClient.layer)),
  );

const ours = (agents: ReadonlyArray<AgentdCustomizeAgentConnectors>) =>
  [claudeId, codexId, opencodeId].map((id) => agents.find((agent) => agent.instanceId === id));

/** One connected gateway with an endpoint; its switch as GatewayMcp keeps it. */
const gatewayMcpMock = () => {
  const switched: Array<{ enabled: boolean; projectId: string | undefined }> = [];
  let off = false;
  const layer = Layer.mock(GatewayMcp.GatewayMcpService)({
    connectors: (forProject) =>
      Effect.succeed([
        {
          gatewayId: GatewayMcp.LIBRAOS_GATEWAY_MCP_ID,
          name: "libraos-gateway",
          gateway: "LibraOS Gateway",
          url: "https://api.libraos.com/mcp",
          hasKey: true,
          enabled: !(off && forProject !== undefined),
        },
      ]),
    setEnabled: (input) =>
      Effect.sync(() => {
        switched.push({ enabled: input.enabled, projectId: input.projectId });
        off = !input.enabled;
      }),
  });
  return { layer, switched };
};

interface FakeOAuthMcp {
  readonly url: string;
  readonly tokens: Array<string>;
  /** Approves at the authorization page and returns where the browser lands. */
  readonly approve: (authorizationUrl: string) => string;
}

const base64Url = (bytes: Buffer) => bytes.toString("base64url");

/**
 * A remote MCP server that signs in with OAuth as the MCP authorization spec has it: a 401
 * naming its resource metadata, RFC 9728 and RFC 8414 metadata, dynamic client registration,
 * PKCE S256 and the resource parameter, which its token endpoint requires.
 */
const fakeOAuthMcp = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<FakeOAuthMcp & { readonly close: () => void }>((resolve) => {
        const challenges = new Map<string, { challenge: string; resource: string }>();
        const tokens: Array<string> = [];
        let base = "";
        const server = NodeHttp.createServer((request, response) => {
          let body = "";
          request.on("data", (chunk) => (body += chunk));
          request.on("end", () => {
            const json = (status: number, value: unknown) => {
              response.writeHead(status, { "content-type": "application/json" });
              response.end(JSON.stringify(value));
            };
            const path = (request.url ?? "").split("?")[0] ?? "";
            if (path === "/mcp") {
              const bearer = request.headers.authorization?.replace(/^Bearer /, "");
              if (bearer !== undefined && tokens.includes(bearer)) return json(200, {});
              response.writeHead(401, {
                "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"`,
              });
              return response.end();
            }
            if (path === "/.well-known/oauth-protected-resource/mcp") {
              return json(200, { resource: `${base}/mcp`, authorization_servers: [base] });
            }
            if (path === "/.well-known/oauth-authorization-server") {
              return json(200, {
                issuer: base,
                authorization_endpoint: `${base}/authorize`,
                token_endpoint: `${base}/token`,
                registration_endpoint: `${base}/register`,
                code_challenge_methods_supported: ["S256"],
                token_endpoint_auth_methods_supported: ["none"],
              });
            }
            if (path === "/register" && request.method === "POST") {
              return json(201, { client_id: "next-client" });
            }
            if (path === "/token" && request.method === "POST") {
              const form = new URLSearchParams(body);
              const code = form.get("code") ?? "";
              const expected = challenges.get(code);
              const verifier = form.get("code_verifier") ?? "";
              const computed = base64Url(NodeCrypto.createHash("sha256").update(verifier).digest());
              if (
                expected === undefined ||
                form.get("grant_type") !== "authorization_code" ||
                form.get("client_id") !== "next-client" ||
                form.get("resource") !== expected.resource ||
                computed !== expected.challenge
              ) {
                return json(400, { error: "invalid_grant" });
              }
              challenges.delete(code);
              const token = `token-${tokens.length + 1}`;
              tokens.push(token);
              return json(200, { access_token: token, token_type: "Bearer", expires_in: 3600 });
            }
            return json(404, {});
          });
        });
        server.listen(0, "127.0.0.1", () => {
          base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
          resolve({
            url: `${base}/mcp`,
            tokens,
            approve: (authorizationUrl) => {
              const page = new URL(authorizationUrl);
              const params = page.searchParams;
              if (
                `${page.origin}${page.pathname}` !== `${base}/authorize` ||
                params.get("code_challenge_method") !== "S256" ||
                params.get("resource") !== `${base}/mcp`
              ) {
                throw new Error("unexpected authorization request");
              }
              const code = `code-${challenges.size + 1}`;
              challenges.set(code, {
                challenge: params.get("code_challenge") ?? "",
                resource: params.get("resource") ?? "",
              });
              const landing = new URL(params.get("redirect_uri") ?? "");
              landing.searchParams.set("code", code);
              landing.searchParams.set("state", params.get("state") ?? "");
              return landing.toString();
            },
            close: () => server.close(),
          });
        });
      }),
  ),
  (server) => Effect.sync(server.close),
);

/** A browser on this machine following the service's redirect back to LibraOS Next. */
const browserReturns = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.map((response) => response.status),
    Effect.provide(FetchHttpClient.layer),
    Effect.orDie,
  );

describe("AgentdConnectors", () => {
  it.effect(
    "adds an OAuth server by its URL alone, and Connect signs it in until it is connected",
    () =>
      Effect.gen(function* () {
        const mcp = yield* fakeOAuthMcp;
        yield* withService(
          ({ connectors }) =>
            Effect.gen(function* () {
              expect(yield* connectors.probe({ url: mcp.url })).toEqual({ signIn: "oauth" });
              const added = yield* connectors.add({
                name: "casebook",
                scope: "app",
                server: { transport: "http", url: mcp.url, headers: {} },
              });
              expect(added.app?.connectors).toEqual([
                {
                  name: "casebook",
                  transport: "http",
                  url: mcp.url,
                  envNames: [],
                  headerNames: [],
                  scope: "app",
                  enabled: true,
                  toggle: "none",
                  removable: true,
                  signIn: "needsSignIn",
                  reach: "agent",
                },
              ]);

              const { authorizationUrl } = yield* connectors.connectStart({ name: "casebook" });
              const landing = mcp.approve(authorizationUrl);
              const connected = yield* connectors.connectComplete({
                name: "casebook",
                callbackUrl: landing,
              });
              expect(connected.app?.connectors[0]?.signIn).toBe("signedIn");
              expect(mcp.tokens).toEqual(["token-1"]);
              expect(JSON.stringify(connected)).not.toContain("token-1");

              // Sign out is the way back, and Connect works again after it: this time the
              // browser on this machine returns to LibraOS Next itself, with nothing pasted.
              const signedOut = yield* connectors.disconnect({ name: "casebook" });
              expect(signedOut.app?.connectors[0]?.signIn).toBe("needsSignIn");
              const again = yield* connectors.connectStart({ name: "casebook" });
              expect(again.listening).toBe(true);
              const returned = yield* browserReturns(mcp.approve(again.authorizationUrl));
              expect(returned).toBe(200);
              const reconnected = yield* connectors.list({});
              expect(reconnected.app?.connectors[0]?.signIn).toBe("signedIn");

              const removed = yield* connectors.remove({
                instanceId: claudeId,
                name: "casebook",
                scope: "app",
              });
              expect(removed.app?.connectors).toEqual([]);
            }),
          undefined,
          { mcpGatewayEnabled: true },
        );
      }).pipe(Effect.scoped),
  );

  it.effect("a server without OAuth keeps its headers, and Connect needs no Labs switch", () =>
    Effect.gen(function* () {
      const mcp = yield* fakeOAuthMcp;
      yield* withService(
        ({ connectors, settings }) =>
          Effect.gen(function* () {
            // Nothing listens on port 9 of this machine.
            expect(yield* connectors.probe({ url: "http://127.0.0.1:9/mcp" })).toEqual({
              signIn: "unreachable",
            });
            const withHeaders = yield* connectors.add({
              name: "keyed",
              scope: "app",
              server: {
                transport: "http",
                url: "http://127.0.0.1:9/mcp",
                headers: { Authorization: SECRET },
              },
            });
            const keyed = withHeaders.app?.connectors.find((row) => row.name === "keyed");
            expect(keyed).toMatchObject({ headerNames: ["Authorization"], signIn: "error" });
            expect(JSON.stringify(withHeaders)).not.toContain(SECRET);

            const added = yield* connectors.add({
              name: "casebook",
              scope: "app",
              server: { transport: "http", url: mcp.url, headers: {} },
            });
            expect(added.app?.gatewayEnabled).toBe(false);
            const unconnected = added.app?.connectors.find((row) => row.name === "casebook");
            expect(unconnected).toMatchObject({ signIn: "needsSignIn", reach: "agent" });
            expect(unconnected?.connectReason).toBeUndefined();
            expect(keyed?.reach).toBe("agent");

            const casebook = (yield* settings.getSettings).mcpServers.casebook!;
            const setEnabled = (enabled: boolean) =>
              settings.updateSettings({ mcpServers: { casebook: { ...casebook, enabled } } });
            yield* setEnabled(false);
            const startWhileOff = yield* Effect.flip(connectors.connectStart({ name: "casebook" }));
            expect(startWhileOff.reason).toBe("unsupported");
            yield* setEnabled(true);
            const { authorizationUrl } = yield* connectors.connectStart({ name: "casebook" });
            const completion = {
              name: "casebook",
              callbackUrl: mcp.approve(authorizationUrl),
            };
            yield* setEnabled(false);
            const completeWhileOff = yield* Effect.flip(connectors.connectComplete(completion));
            expect(completeWhileOff.reason).toBe("unsupported");
            yield* setEnabled(true);
            const connected = yield* connectors.connectComplete(completion);
            expect(connected.app?.connectors.find((row) => row.name === "casebook")).toMatchObject({
              signIn: "signedIn",
              reach: "libraosNext",
            });
            yield* setEnabled(false);
            yield* connectors.disconnect({ name: "casebook" });
            yield* setEnabled(true);
            const signedOut = yield* connectors.list({});
            expect(signedOut.app?.connectors.find((row) => row.name === "casebook")).toMatchObject({
              signIn: "needsSignIn",
              reach: "agent",
            });
          }),
        undefined,
        { mcpGatewayEnabled: false },
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a connected gateway's server is a row of Claude, Codex and OpenCode with one switch",
    () => {
      const gateway = gatewayMcpMock();
      return withService(
        ({ connectors }) =>
          Effect.gen(function* () {
            const [claude, codex, opencode] = ours((yield* connectors.list({ projectId })).agents);
            for (const agent of [claude, codex, opencode]) {
              expect(agent?.connectors.find((row) => row.scope === "gateway")).toEqual({
                name: "libraos-gateway",
                transport: "http",
                url: "https://api.libraos.com/mcp",
                envNames: [],
                headerNames: ["Authorization"],
                scope: "gateway",
                gateway: "LibraOS Gateway",
                enabled: true,
                toggle: "project",
                removable: false,
              });
            }
            // Without a project the switch is for every project.
            const [all] = ours((yield* connectors.list({})).agents);
            expect(all?.connectors.find((row) => row.scope === "gateway")?.toggle).toBe("user");

            const after = yield* connectors.setEnabled({
              instanceId: codexId,
              name: "libraos-gateway",
              scope: "gateway",
              enabled: false,
              projectId,
            });
            expect(gateway.switched).toEqual([{ enabled: false, projectId }]);
            // Off on one agent's row is off on every agent's, as threads of all three lose it.
            for (const agent of ours(after.agents)) {
              expect(agent?.connectors.find((row) => row.scope === "gateway")?.enabled).toBe(false);
            }
            const removed = yield* connectors
              .remove({ instanceId: claudeId, name: "libraos-gateway", scope: "gateway" })
              .pipe(Effect.flip);
            expect(removed.reason).toBe("locked");
          }),
        gateway.layer,
      );
    },
  );

  it.effect(
    "lists each agent's rows with the plugin rows it receives, and why the rest have none",
    () =>
      withService(({ connectors }) =>
        Effect.gen(function* () {
          const { agents } = yield* connectors.list({ projectId });
          const [claude, codex, opencode] = ours(agents);
          expect(claude?.supported).toBe(true);
          expect(claude?.connectors.map((row) => [row.scope, row.name, row.toggle])).toEqual([
            ["user", "tools", "project"],
            ["project", "shared", "project"],
            ["agentdPlugin", "kit-search", "none"],
            ["agentdPlugin", "kit-sse", "none"],
          ]);
          expect(codex?.supported).toBe(true);
          expect(codex?.reason).toContain("Codex");
          expect(codex?.connectors.map((row) => row.name)).toEqual(["kit-search"]);
          expect(opencode).toMatchObject({ supported: false, connectors: [] });
          expect(opencode?.reason).toContain("opencode’s own configuration");
          expect(agents.find((agent) => agent.instanceId === piId)).toMatchObject({
            supported: false,
            connectors: [],
            reason: expect.stringContaining("pi-mcp extension"),
          });
          expect(JSON.stringify(agents)).not.toContain(SECRET);
        }),
      ),
  );

  it.effect("switches a Claude server for the project and returns the new list", () =>
    withService(({ connectors, configFile, cwd, fs }) =>
      Effect.gen(function* () {
        const { agents } = yield* connectors.setEnabled({
          instanceId: claudeId,
          name: "tools",
          scope: "user",
          projectId,
          enabled: false,
        });
        expect(ours(agents)[0]?.connectors[0]).toMatchObject({ name: "tools", enabled: false });
        const config = JSON.parse(yield* fs.readFileString(configFile));
        expect(config.projects[cwd].disabledMcpServers).toEqual(["tools"]);
      }),
    ),
  );

  it.effect("refuses what can't be done here, each with its reason", () =>
    withService(({ connectors }) =>
      Effect.gen(function* () {
        const reasonOf = <A>(effect: Effect.Effect<A, { readonly reason: string }>) =>
          Effect.flip(effect).pipe(Effect.map((error) => error.reason));
        const ref = { instanceId: claudeId, name: "tools", scope: "user" as const };
        for (const instanceId of [opencodeId, piId]) {
          expect(
            yield* reasonOf(
              connectors.add({
                instanceId,
                name: "tools",
                scope: "user",
                server: { transport: "stdio", command: "tools", args: [], env: {} },
              }),
            ),
          ).toBe("unsupported");
          expect(
            yield* reasonOf(connectors.setEnabled({ ...ref, instanceId, enabled: false })),
          ).toBe("unsupported");
          expect(yield* reasonOf(connectors.remove({ ...ref, instanceId }))).toBe("unsupported");
        }
        expect(yield* reasonOf(connectors.setEnabled({ ...ref, enabled: false }))).toBe("invalid");
        expect(
          yield* reasonOf(
            connectors.setEnabled({ ...ref, scope: "agentdPlugin", projectId, enabled: false }),
          ),
        ).toBe("locked");
        expect(
          yield* reasonOf(
            connectors.remove({ ...ref, name: "shared", scope: "project", projectId }),
          ),
        ).toBe("locked");
        expect(yield* reasonOf(connectors.remove({ ...ref, name: "nothing", projectId }))).toBe(
          "notFound",
        );
        expect(
          yield* reasonOf(connectors.remove({ ...ref, instanceId: opencodeId, projectId })),
        ).toBe("unsupported");
        expect(
          yield* reasonOf(
            connectors.add({
              instanceId: claudeId,
              name: "has.dot",
              scope: "user",
              server: { transport: "stdio", command: "x", args: [], env: {} },
            }),
          ),
        ).toBe("invalid");
        expect(
          yield* reasonOf(
            connectors.add({
              instanceId: codexId,
              name: "ok",
              scope: "local",
              projectId,
              server: { transport: "http", url: "https://x.example/mcp", headers: {} },
            }),
          ),
        ).toBe("unsupported");
        expect(
          yield* reasonOf(connectors.list({ projectId: ProjectId.make("project-unknown") })),
        ).toBe("invalid");
      }),
    ),
  );
});
