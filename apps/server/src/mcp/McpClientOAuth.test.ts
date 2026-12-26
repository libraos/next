// oxlint-disable effecttsgo/node-builtin-import -- the fake OAuth server is a plain node:http server the client reaches over a real socket
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
<<<<<<< HEAD
import { EnvironmentId, type ResolvedMcpServer } from "@t3tools/contracts";
=======
import type { ResolvedMcpServer } from "@t3tools/contracts/agentTools";
>>>>>>> upstream/main
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as NodeNet from "node:net";
import { FetchHttpClient, HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
<<<<<<< HEAD
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
=======
import * as FetchHttpClient from "effect/http/FetchHttpClient";
>>>>>>> upstream/main

import { SignInCallbackListen } from "../agentd/mcpSignInCallback.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as McpClientOAuth from "./McpClientOAuth.ts";

interface TokenRequest {
  readonly grant: string;
  readonly basic: boolean;
  readonly secretInBody: boolean;
}

interface RevocationRequest {
  readonly token: string;
  readonly hint: string;
  readonly clientId: string;
}

/**
 * An OAuth MCP server that registers clients itself; its first token expires in a minute.
 * Options point its resource at another authorization server or change what its metadata says.
 */
const oauthServer = (
  options: {
    readonly tokenEndpointBase?: string;
    readonly authorizationServer?: string;
    readonly issuer?: string;
    readonly basicOnly?: boolean;
    readonly tokenError?: string;
    /** Where the metadata lives: the usual well-knowns, only under an issuer's path (OpenID
     * Connect), or only in the challenge to an unauthenticated request. */
    readonly discovery?: "standard" | "oidc-appended" | "challenge";
    /** Metadata past the size T3 reads. */
    readonly oversizedMetadata?: boolean;
    /** Advertise `revocation_endpoint`, which answers with this status. */
    readonly revocationStatus?: number;
    /** Grant an access token with no refresh token. */
    readonly accessOnly?: boolean;
    readonly register?: (redirectUri: string, reply: () => void) => void;
    readonly grant?: (reply: () => void) => void;
  } = {},
) =>
  Effect.acquireRelease(
    Effect.promise(
      () =>
        new Promise<{
          readonly base: string;
          readonly url: string;
          readonly grants: Array<string>;
          readonly tokenRequests: Array<TokenRequest>;
          /** The client_name of each dynamic registration, as the service would show it. */
          readonly registeredNames: Array<unknown>;
          /** Every request to `/revoke`, advertised or not. */
          readonly revocations: Array<RevocationRequest>;
          /** What the next refresh answers; a normal grant when unset. */
          refresh: { readonly status: number; readonly body: unknown } | undefined;
          /** A refresh with a set answer says it arrived, and sends it once released. */
          held: { readonly arrived: () => void; readonly release: Promise<void> } | undefined;
          readonly close: () => void;
        }>((resolve) => {
          const discovery = options.discovery ?? "standard";
          const grants: Array<string> = [];
          const tokenRequests: Array<TokenRequest> = [];
          const registeredNames: Array<unknown> = [];
          const revocations: Array<RevocationRequest> = [];
          const server = NodeHttp.createServer((request, response) => {
            let body = "";
            request.on("data", (chunk) => (body += chunk));
            request.on("end", () => {
              const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
              const json = (status: number, value: unknown) => {
                response.writeHead(status, { "content-type": "application/json" });
                response.end(JSON.stringify(value));
              };
              const path = (request.url ?? "").split("?")[0] ?? "";
              const issuer =
                options.issuer ?? (discovery === "oidc-appended" ? `${base}/tenant` : base);
              const resourceDocument = {
                resource: `${base}/mcp`,
                authorization_servers: [options.authorizationServer ?? issuer],
              };
              if (path.startsWith("/.well-known/oauth-protected-resource")) {
                return discovery === "challenge" ? json(404, {}) : json(200, resourceDocument);
              }
              if (discovery === "challenge" && path === "/prm") return json(200, resourceDocument);
              if (discovery === "challenge" && path === "/mcp" && request.method === "GET") {
                response.writeHead(401, {
                  "www-authenticate": `Bearer resource_metadata="${base}/prm"`,
                });
                return response.end();
              }
              const metadataPath =
                discovery === "oidc-appended"
                  ? "/tenant/.well-known/openid-configuration"
                  : "/.well-known/oauth-authorization-server";
              if (path === metadataPath) {
                if (options.oversizedMetadata) {
                  response.writeHead(200, { "content-type": "application/json" });
                  return response.end(JSON.stringify({ issuer, padding: "x".repeat(1024 * 1024) }));
                }
                return json(200, {
                  issuer,
                  authorization_endpoint: `${base}/authorize`,
                  token_endpoint: `${options.tokenEndpointBase ?? base}/token`,
                  registration_endpoint: `${options.tokenEndpointBase ?? base}/register`,
                  ...(options.revocationStatus === undefined
                    ? {}
                    : { revocation_endpoint: `${base}/revoke` }),
                  ...(options.basicOnly
                    ? { token_endpoint_auth_methods_supported: ["client_secret_basic"] }
                    : {}),
                });
              }
              if (path === "/register") {
                const registration = JSON.parse(body) as {
                  client_name?: unknown;
                  redirect_uris: [string];
                };
                registeredNames.push(registration.client_name);
                const reply = () => json(201, { client_id: "registered" });
                if (options.register === undefined) return reply();
                return options.register(registration.redirect_uris[0], reply);
              }
              // The person approves at once: the browser is sent on to the client's redirect.
              if (path === "/authorize") {
                const asked = new URL(request.url ?? "", base).searchParams;
                const back = new URL(asked.get("redirect_uri") ?? "");
                back.searchParams.set("code", "c");
                back.searchParams.set("state", asked.get("state") ?? "");
                response.writeHead(302, { location: back.toString() });
                return response.end();
              }
              if (path === "/revoke") {
                const form = new URLSearchParams(body);
                revocations.push({
                  token: form.get("token") ?? "",
                  hint: form.get("token_type_hint") ?? "",
                  clientId: form.get("client_id") ?? "",
                });
                return json(options.revocationStatus ?? 404, {});
              }
              if (path === "/token") {
                const form = new URLSearchParams(body);
                grants.push(form.get("grant_type") ?? "");
                tokenRequests.push({
                  grant: form.get("grant_type") ?? "",
                  basic: (request.headers.authorization ?? "").startsWith("Basic "),
                  secretInBody: form.has("client_secret"),
                });
                if (options.tokenError !== undefined) {
                  return json(400, { error: options.tokenError });
                }
                const refresh = mock.refresh;
                if (form.get("grant_type") === "refresh_token" && refresh !== undefined) {
                  const answer = () => json(refresh.status, refresh.body);
                  if (mock.held === undefined) return answer();
                  mock.held.arrived();
                  return void mock.held.release.then(answer);
                }
                if (form.get("grant_type") === "refresh_token") {
                  return json(200, { access_token: "second", expires_in: 3600 });
                }
                const reply = () =>
                  json(200, {
                    access_token: "first",
                    expires_in: 60,
                    ...(options.accessOnly ? {} : { refresh_token: "r" }),
                  });
                return options.grant === undefined ? reply() : options.grant(reply);
              }
              return json(404, {});
            });
          });
          const mock = {
            base: "",
            url: "",
            grants,
            tokenRequests,
            registeredNames,
            revocations,
            refresh: undefined as { readonly status: number; readonly body: unknown } | undefined,
            held: undefined as
              | { readonly arrived: () => void; readonly release: Promise<void> }
              | undefined,
            close: () => server.close(),
          };
          server.listen(0, "127.0.0.1", () => {
            mock.base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
            mock.url = `${mock.base}/mcp`;
            resolve(mock);
          });
        }),
    ),
    (server) => Effect.sync(server.close),
  );

/** Approves at the mock and returns the address the browser would land on. */
const approve = (authorizationUrl: string) => {
  const approved = new URL(authorizationUrl);
  const callback = new URL(approved.searchParams.get("redirect_uri")!);
  callback.searchParams.set("code", "c");
  callback.searchParams.set("state", approved.searchParams.get("state")!);
  return callback;
};

const layer = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-mcp-oauth-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);

it.effect("signs a server in, hands sessions its token and refreshes it before it expires", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "logs",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    assert.strictEqual(yield* oauth.status(server), "signedOut");

    const { authorizationUrl } = yield* oauth.start(server);
    const approved = new URL(authorizationUrl);
    assert.strictEqual(approved.searchParams.get("client_id"), "registered");
    assert.deepStrictEqual(mock.registeredNames, ["LibraOS Next"]);
    const callback = new URL(approved.searchParams.get("redirect_uri")!);
    callback.searchParams.set("code", "c");
    callback.searchParams.set("state", approved.searchParams.get("state")!);
    // A pasted address from another sign-in, or another page with this state, is refused.
    const stale = yield* Effect.flip(oauth.complete(server, `${callback.origin}/?code=c&state=x`));
    assert.include(stale.detail, "isn't from this sign-in");
    const elsewhere = new URL(callback);
    elsewhere.pathname = "/elsewhere";
    const misrouted = yield* Effect.flip(oauth.complete(server, elsewhere.toString()));
    assert.include(misrouted.detail, "isn't from this sign-in");
    yield* oauth.complete(server, callback.toString());
    assert.strictEqual(yield* oauth.status(server), "signedIn");

    // The first token is inside the refresh margin, so reading it refreshes it once.
    assert.strictEqual(yield* oauth.accessToken(server), "second");
    assert.strictEqual(yield* oauth.accessToken(server), "second");
    assert.deepStrictEqual(mock.grants, ["authorization_code", "refresh_token"]);
    // A moved server needs its own sign-in: the token is bound to the URL it was granted for.
    const moved: ResolvedMcpServer = {
      ...server,
      transport: { type: "http", url: `${mock.url}/elsewhere`, headers: [] },
    };
    assert.isUndefined(yield* oauth.accessToken(moved));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("registers with this computer's name so two computers' sign-ins tell apart", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    yield* oauth.start({ name: "logs", transport: { type: "http", url: mock.url, headers: [] } });
    assert.deepStrictEqual(mock.registeredNames, ["LibraOS Next · Studio Mac"]);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      layer.pipe(
        Layer.provideMerge(
          Layer.mock(ServerEnvironment.ServerEnvironment)({
            getDescriptor: Effect.succeed({
              environmentId: EnvironmentId.make("mcp-oauth-environment"),
              label: "Studio Mac",
              platform: { os: "darwin", arch: "arm64" },
              serverVersion: "0.0.0-test",
              capabilities: { repositoryIdentity: true },
            }),
          }),
        ),
      ),
    ),
  ),
);

it.effect("refuses a sign-in whose token endpoint is plain HTTP off this machine", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer({ tokenEndpointBase: "http://attacker.example" });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "leaky",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const error = yield* Effect.flip(oauth.start(server));
    assert.include(error.detail, "doesn't offer an OAuth sign-in");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("sends a configured client secret only to the sign-in server settings trust", () =>
  Effect.gen(function* () {
    const elsewhere = yield* oauthServer();
    const mock = yield* oauthServer({ authorizationServer: elsewhere.base });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const confidential = (issuer?: string): ResolvedMcpServer => ({
      name: "mail",
      transport: {
        type: "http",
        url: mock.url,
        headers: [],
        oauth: {
          clientId: "mine",
          clientSecret: { value: "client-secret", sensitive: true },
          ...(issuer === undefined ? {} : { issuer }),
        },
      },
    });
    // The resource names a sign-in server on another origin, which settings never pinned.
    const refused = yield* Effect.flip(oauth.start(confidential()));
    assert.include(refused.detail, "to a server it doesn't trust");
    assert.include(
      (yield* Effect.flip(oauth.start(confidential("https://accounts.example")))).detail,
      "to a server it doesn't trust",
    );

    // Pinned, it signs in there; repinning retires the grant before its secret goes anywhere.
    const pinned = confidential(elsewhere.base);
    yield* oauth.complete(
      pinned,
      approve((yield* oauth.start(pinned)).authorizationUrl).toString(),
    );
    assert.deepStrictEqual(elsewhere.grants, ["authorization_code"]);
    assert.isUndefined(yield* oauth.accessToken(confidential("https://accounts.example")));
    assert.isUndefined(yield* oauth.accessToken(confidential()));
    assert.deepStrictEqual(elsewhere.grants, ["authorization_code"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("ignores metadata that names another issuer", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer({ issuer: "https://issuer.example" });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "spoofed",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    assert.strictEqual(yield* oauth.status(server), "noSignIn");
    assert.deepStrictEqual(mock.grants, []);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("refreshes a Basic-only client with Basic, and a new client ID needs a new sign-in", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer({ basicOnly: true });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server = (clientId: string): ResolvedMcpServer => ({
      name: "basic",
      transport: {
        type: "http",
        url: mock.url,
        headers: [],
        oauth: { clientId, clientSecret: { value: "client-secret", sensitive: true } },
      },
    });
    const current = server("mine");
    yield* oauth.complete(
      current,
      approve((yield* oauth.start(current)).authorizationUrl).toString(),
    );
    assert.strictEqual(yield* oauth.accessToken(current), "second");
    assert.deepStrictEqual(mock.tokenRequests, [
      { grant: "authorization_code", basic: true, secretInBody: false },
      { grant: "refresh_token", basic: true, secretInBody: false },
    ]);
    assert.isUndefined(yield* oauth.accessToken(server("someone-else")));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("shows only standard OAuth error codes from a token endpoint", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer({ tokenError: "see https://upstream.example/?token=abc" });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "noisy",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const callback = approve((yield* oauth.start(server)).authorizationUrl);
    const error = yield* Effect.flip(oauth.complete(server, callback.toString()));
    assert.notInclude(error.detail, "upstream.example");
    assert.include(error.detail, "didn't accept the sign-in");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("refuses a token endpoint off the trusted issuer's origin unless settings pin it", () =>
  Effect.gen(function* () {
    const elsewhere = yield* oauthServer();
    const mock = yield* oauthServer({ tokenEndpointBase: elsewhere.base });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server = (tokenEndpoint?: string): ResolvedMcpServer => ({
      name: "split",
      transport: {
        type: "http",
        url: mock.url,
        headers: [],
        oauth: {
          clientId: "mine",
          clientSecret: { value: "client-secret", sensitive: true },
          ...(tokenEndpoint === undefined ? {} : { tokenEndpoint }),
        },
      },
    });
    // The issuer is the server's own, but its metadata sends the token exchange elsewhere.
    const refused = yield* Effect.flip(oauth.start(server()));
    assert.isTrue(refused.untrusted);
    const pinned = server(`${elsewhere.base}/token`);
    yield* oauth.complete(
      pinned,
      approve((yield* oauth.start(pinned)).authorizationUrl).toString(),
    );
    assert.deepStrictEqual(elsewhere.grants, ["authorization_code"]);
    // A pin matches only that exact address.
    const slashed = server(`${elsewhere.base}/token/`);
    assert.isTrue((yield* Effect.flip(oauth.start(slashed))).untrusted);
    // Unpinned again, the grant is retired before a refresh could send the secret there.
    assert.isUndefined(yield* oauth.accessToken(server()));
    assert.deepStrictEqual(elsewhere.grants, ["authorization_code"]);
    assert.deepStrictEqual(mock.grants, []);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("signs a registered client in where the issuer's metadata puts its endpoints", () =>
  Effect.gen(function* () {
    // As PlanetScale does: registration and tokens on another host than the issuer.
    const elsewhere = yield* oauthServer();
    const mock = yield* oauthServer({ tokenEndpointBase: elsewhere.base });
    const server: ResolvedMcpServer = {
      name: "split",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const oauth = yield* signedIn(server);
    // The first token is near expiry, so it's refreshed, also at the issuer's token endpoint.
    assert.strictEqual(yield* oauth.accessToken(server), "second");
    assert.deepStrictEqual(elsewhere.grants, ["authorization_code", "refresh_token"]);
    assert.deepStrictEqual(mock.grants, []);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

const signedIn = Effect.fn("signedIn")(function* (server: ResolvedMcpServer) {
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  yield* oauth.complete(server, approve((yield* oauth.start(server)).authorizationUrl).toString());
  return oauth;
});

it.effect("keeps a grant through a token-endpoint outage, and forgets one the issuer refuses", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const server: ResolvedMcpServer = {
      name: "flaky",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const oauth = yield* signedIn(server);

    // The upstream refused "first" and the token endpoint is down: no token now, grant kept.
    mock.refresh = { status: 503, body: {} };
    assert.isUndefined(yield* oauth.accessToken(server, "first"));
    assert.isTrue(yield* oauth.holdsToken(server));

    // Back up, and answering without `expires_in`: the new token carries no old expiry.
    mock.refresh = { status: 200, body: { access_token: "third" } };
    assert.strictEqual(yield* oauth.accessToken(server, "first"), "third");
    assert.strictEqual(yield* oauth.accessToken(server), "third");

    // A refused client is a settings problem: the grant stays for when it's fixed.
    mock.refresh = { status: 401, body: { error: "invalid_client" } };
    assert.isUndefined(yield* oauth.accessToken(server, "third"));
    assert.isTrue(yield* oauth.holdsToken(server));

    // The issuer says the grant is gone for good: it is forgotten.
    mock.refresh = { status: 400, body: { error: "invalid_grant" } };
    assert.isUndefined(yield* oauth.accessToken(server, "third"));
    assert.isFalse(yield* oauth.holdsToken(server));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("keeps a rotated grant when the request that started its refresh is cancelled", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const server: ResolvedMcpServer = {
      name: "rotating",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const oauth = yield* signedIn(server);

    // The issuer retires "r" as it answers, and the caller stops before that answer lands.
    const arrived = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    mock.refresh = {
      status: 200,
      body: { access_token: "second", refresh_token: "r2", expires_in: 3600 },
    };
    mock.held = { arrived: arrived.resolve, release: release.promise };
    const request = yield* oauth.accessToken(server).pipe(Effect.forkChild);
    yield* Effect.promise(() => arrived.promise);
    const waiting = yield* oauth.accessToken(server).pipe(Effect.forkChild);
    const cancelling = yield* Fiber.interrupt(request).pipe(
      Effect.forkChild({ startImmediately: true }),
    );
    mock.held = undefined;
    mock.refresh = { status: 400, body: { error: "invalid_grant" } };
    release.resolve();
    yield* Fiber.join(cancelling);

    // The refresh finished and saved: a caller waiting behind it never presents "r" again.
    assert.strictEqual(yield* Fiber.join(waiting), "second");
    assert.strictEqual(yield* oauth.accessToken(server), "second");
    assert.deepStrictEqual(mock.grants, ["authorization_code", "refresh_token"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("refreshes an idle sign-in ahead of its expiry", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const server: ResolvedMcpServer = {
      name: "idle",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    /** Resolves once the next refresh reaches the token endpoint, with no caller asking. */
    const nextRefresh = (accessToken: string) => {
      const arrived = Promise.withResolvers<void>();
      mock.refresh = { status: 200, body: { access_token: accessToken, expires_in: 3600 } };
      mock.held = { arrived: arrived.resolve, release: Promise.resolve() };
      return Effect.promise(() => arrived.promise);
    };
    const oauth = yield* signedIn(server);

    // The first token is already inside the margin: refreshed after the minimum wait.
    const second = nextRefresh("second");
    yield* TestClock.adjust("1 minute");
    yield* second;
    assert.strictEqual(yield* oauth.accessToken(server), "second");

    // Its replacement lasts an hour, so the next refresh comes five minutes before it ends.
    const third = nextRefresh("third");
    yield* TestClock.adjust("55 minutes");
    yield* third;
    assert.strictEqual(yield* oauth.accessToken(server), "third");
    assert.deepStrictEqual(mock.grants, ["authorization_code", "refresh_token", "refresh_token"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("keeps one grant per server address, even when two share a name", () =>
  Effect.gen(function* () {
    const first = yield* oauthServer();
    const second = yield* oauthServer();
    const named = (url: string): ResolvedMcpServer => ({
      name: "notes",
      transport: { type: "http", url, headers: [] },
    });
    const oauth = yield* signedIn(named(first.url));
    yield* signedIn(named(second.url));
    assert.isTrue(yield* oauth.holdsToken(named(first.url)));
    assert.isTrue(yield* oauth.holdsToken(named(second.url)));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("finds metadata under an issuer's path and in a sign-in challenge", () =>
  Effect.gen(function* () {
    for (const discovery of ["oidc-appended", "challenge"] as const) {
      const mock = yield* oauthServer({ discovery });
      const oauth = yield* McpClientOAuth.McpClientOAuth;
      const server: ResolvedMcpServer = {
        name: `found-${discovery}`,
        transport: { type: "http", url: mock.url, headers: [] },
      };
      assert.strictEqual(yield* oauth.status(server), "signedOut", discovery);
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect(
  "distinguishes an untrusted MCP certificate from a failed connection and an HTTP 405",
  () =>
    Effect.gen(function* () {
      const oauth = yield* McpClientOAuth.McpClientOAuth;
      const server: ResolvedMcpServer = {
        name: "private",
        transport: {
          type: "http",
          url: "https://private.example/mcp",
          headers: [{ name: "Authorization", value: "secret", sensitive: true }],
        },
      };
      const check = (code?: string) =>
        oauth.status(server).pipe(
          Effect.provideService(FetchHttpClient.Fetch, async (_, init) => {
            if (init?.method === "HEAD" && code !== undefined) {
              throw new TypeError("fetch failed", {
                cause: Object.assign(new Error("private details"), { code }),
              });
            }
            return new Response(null, { status: 405 });
          }),
        );
      assert.strictEqual(yield* check("UNABLE_TO_GET_ISSUER_CERT_LOCALLY"), "untrustedCertificate");
      assert.strictEqual(yield* check("ECONNREFUSED"), "unreachable");
      assert.strictEqual(yield* check(), "noSignIn");
    }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("reads no metadata past its size limit", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer({ oversizedMetadata: true });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "huge",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    assert.strictEqual(yield* oauth.status(server), "noSignIn");
    // Nothing listening is told apart from a server without a sign-in.
    mock.close();
    assert.strictEqual(yield* oauth.status(server), "unreachable");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("authenticates a confidential client with Basic when the server lists no method", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const server: ResolvedMcpServer = {
      name: "default-basic",
      transport: {
        type: "http",
        url: mock.url,
        headers: [],
        oauth: { clientId: "mine", clientSecret: { value: "client-secret", sensitive: true } },
      },
    };
    yield* signedIn(server);
    assert.deepStrictEqual(mock.tokenRequests, [
      { grant: "authorization_code", basic: true, secretInBody: false },
    ]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("revokes the grant at the issuer on sign-out, and signs out even when that fails", () =>
  Effect.gen(function* () {
    const cases = [
      { revocationStatus: 200, sent: { token: "r", hint: "refresh_token" } },
      { revocationStatus: 503, sent: { token: "r", hint: "refresh_token" } },
      // Without a refresh token, the access token is what the issuer revokes.
      { revocationStatus: 200, accessOnly: true, sent: { token: "first", hint: "access_token" } },
    ];
    for (const [index, { sent, ...options }] of cases.entries()) {
      const mock = yield* oauthServer(options);
      const server: ResolvedMcpServer = {
        name: `revoked-${index}`,
        transport: { type: "http", url: mock.url, headers: [] },
      };
      const oauth = yield* signedIn(server);
      yield* oauth.signOut(server);
      assert.deepStrictEqual(mock.revocations, [{ ...sent, clientId: "registered" }]);
      assert.isFalse(yield* oauth.holdsToken(server));
      // Nothing is left to revoke a second time.
      yield* oauth.signOut(server);
      assert.strictEqual(mock.revocations.length, 1);
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("sends no revocation when the issuer offers none", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const server: ResolvedMcpServer = {
      name: "unrevocable",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const oauth = yield* signedIn(server);
    yield* oauth.signOut(server);
    assert.deepStrictEqual(mock.revocations, []);
    assert.isFalse(yield* oauth.holdsToken(server));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

/** A browser on this machine: follows redirects to wherever they lead, as one would. */
const browse = (url: string, method: "GET" | "POST" = "GET") =>
  (method === "GET" ? HttpClient.get(url) : HttpClient.post(url)).pipe(
    Effect.flatMap((response) =>
      response.text.pipe(
        Effect.map((body) => ({ status: response.status, headers: response.headers, body })),
      ),
    ),
    Effect.timeout("5 seconds"),
    Effect.provide(FetchHttpClient.layer),
    Effect.orDie,
  );
/** Whether anything still answers at the address; a closed listener refuses the connection. */
const answers = (url: string) =>
  HttpClient.get(url).pipe(
    Effect.timeout("2 seconds"),
    Effect.provide(FetchHttpClient.layer),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
const progressOf = (oauth: McpClientOAuth.McpClientOAuth["Service"], attemptId: string) =>
  oauth.watch(attemptId).pipe(Stream.runCollect);

it.effect("finishes when the browser returns to the listener, with nothing pasted", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "direct",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const started = yield* oauth.start(server);
    assert.isTrue(started.listening);
    const redirect = new URL(new URL(started.authorizationUrl).searchParams.get("redirect_uri")!);
    assert.strictEqual(redirect.hostname, "127.0.0.1");
    assert.strictEqual(
      Option.getOrUndefined(yield* oauth.watch(started.attemptId).pipe(Stream.runHead))?.state,
      "waiting",
    );

    const page = yield* browse(started.authorizationUrl);
    assert.strictEqual(page.status, 200);
    assert.include(page.body, "Signed in");
    // The page carries nothing from the request, and isn't kept or passed on.
    assert.notInclude(page.body, "state=");
    assert.notInclude(page.body, "direct");
    assert.strictEqual(page.headers["cache-control"], "no-store");
    assert.strictEqual(page.headers["referrer-policy"], "no-referrer");
    assert.isTrue(yield* oauth.holdsToken(server));
    assert.deepStrictEqual(mock.grants, ["authorization_code"]);
    const [progress] = yield* progressOf(oauth, started.attemptId);
    assert.include(progress, { state: "signed-in", listening: false });
    assert.isString(progress?.signedInAt);

    // The port is closed; pasting the same address afterwards changes nothing.
    const landed = approve(started.authorizationUrl).toString();
    assert.isFalse(yield* answers(landed));
    assert.isFalse(yield* oauth.complete(server, landed));
    yield* oauth.signOut(server);
    const replay = yield* Effect.flip(oauth.complete(server, landed));
    assert.include(replay.detail, "Start the sign-in");
    assert.strictEqual((yield* progressOf(oauth, started.attemptId))[0]?.state, "expired");
    assert.isFalse(yield* oauth.holdsToken(server));
    assert.deepStrictEqual(mock.grants, ["authorization_code"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("answers only GET /callback with the attempt's state, and only once", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "strict",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const started = yield* oauth.start(server);
    const callback = approve(started.authorizationUrl);
    const wrongState = new URL(callback);
    wrongState.searchParams.set("state", "guess");
    const otherPath = new URL(callback);
    otherPath.pathname = "/elsewhere";
    const duplicate = new URL(callback);
    duplicate.searchParams.append("state", "duplicate");
    const noResult = new URL(callback);
    noResult.searchParams.delete("code");
    const conflictingResult = new URL(callback);
    conflictingResult.searchParams.set("error", "access_denied");
    for (const [url, method] of [
      [wrongState.toString(), "GET"],
      [otherPath.toString(), "GET"],
      [`${callback.origin}/callback`, "GET"],
      [callback.toString(), "POST"],
      [duplicate.toString(), "GET"],
      [noResult.toString(), "GET"],
      [conflictingResult.toString(), "GET"],
    ] as const) {
      assert.strictEqual((yield* browse(url, method)).status, 404, url);
    }
    for (const invalid of [duplicate, noResult, conflictingResult]) {
      yield* Effect.flip(oauth.complete(server, invalid.toString()));
    }
    assert.deepStrictEqual(mock.grants, []);
    assert.isFalse(yield* oauth.holdsToken(server));

    assert.strictEqual((yield* browse(callback.toString())).status, 200);
    // A second call finds nothing listening, and the code is spent only once.
    assert.isFalse(yield* answers(callback.toString()));
    assert.deepStrictEqual(mock.grants, ["authorization_code"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("stops listening on sign-out, expiry and a newer attempt, which change nothing", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "ended",
      transport: { type: "http", url: mock.url, headers: [] },
    };

    const signedOut = yield* oauth.start(server);
    yield* oauth.signOut(server);
    const afterSignOut = approve(signedOut.authorizationUrl);
    assert.isFalse(yield* answers(afterSignOut.toString()));
    assert.strictEqual((yield* progressOf(oauth, signedOut.attemptId))[0]?.state, "expired");
    assert.include(
      (yield* Effect.flip(oauth.complete(server, afterSignOut.toString()))).detail,
      "Start the sign-in",
    );

    const older = yield* oauth.start(server);
    const newer = yield* oauth.start(server);
    assert.isFalse(yield* answers(approve(older.authorizationUrl).toString()));
    // The replaced attempt is forgotten: its watcher hears it is over.
    assert.strictEqual((yield* progressOf(oauth, older.attemptId))[0]?.state, "expired");

    yield* TestClock.adjust("11 minutes");
    const expired = approve(newer.authorizationUrl);
    assert.isFalse(yield* answers(expired.toString()));
    assert.deepStrictEqual(yield* progressOf(oauth, newer.attemptId), [
      {
        state: "expired",
        listening: false,
        detail: "The sign-in to ended expired. Start again.",
      },
    ]);
    assert.include(
      (yield* Effect.flip(oauth.complete(server, expired.toString()))).detail,
      "Start the sign-in",
    );
    assert.deepStrictEqual(mock.grants, []);
    assert.isFalse(yield* oauth.holdsToken(server));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("reports a declined sign-in from the listener and closes it", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "declined",
      transport: { type: "http", url: mock.url, headers: [] },
    };
    const started = yield* oauth.start(server);
    const callback = approve(started.authorizationUrl);
    callback.searchParams.delete("code");
    callback.searchParams.set("error", "access_denied");
    const page = yield* browse(callback.toString());
    assert.strictEqual(page.status, 400);
    assert.notInclude(page.body, "access_denied");
    assert.deepStrictEqual(yield* progressOf(oauth, started.attemptId), [
      { state: "declined", listening: false, detail: "The sign-in to declined was declined." },
    ]);
    assert.isFalse(yield* answers(callback.toString()));
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("still signs in by pasting, with the listener on or when no port opens", () =>
  Effect.gen(function* () {
    for (const portOpens of [true, false]) {
      const mock = yield* oauthServer();
      const oauth = yield* McpClientOAuth.McpClientOAuth;
      const server: ResolvedMcpServer = {
        name: `pasted-${portOpens}`,
        transport: { type: "http", url: mock.url, headers: [] },
      };
      const started = yield* oauth.start(server);
      assert.strictEqual(started.listening, portOpens);
      const callback = approve(started.authorizationUrl);
      // The sign-in page's own address, or one with no code, gets its own message.
      assert.include(
        (yield* Effect.flip(oauth.complete(server, started.authorizationUrl))).detail,
        "sign-in page",
      );
      const noCode = new URL(callback);
      noCode.searchParams.delete("code");
      assert.include(
        (yield* Effect.flip(oauth.complete(server, noCode.toString()))).detail,
        "has no sign-in code",
      );
      // Pasted as a browser on another device would show it, scheme and all dropped.
      yield* oauth.complete(server, callback.toString().replace(/^http:\/\//, ""));
      assert.isTrue(yield* oauth.holdsToken(server), String(portOpens));
      assert.include((yield* progressOf(oauth, started.attemptId))[0], {
        state: "signed-in",
        listening: false,
      });
      // The listener closed with it: a browser arriving late spends nothing.
      assert.isFalse(yield* answers(callback.toString()));
      assert.deepStrictEqual(mock.grants, ["authorization_code"]);
    }
  }).pipe(
    Effect.scoped,
    Effect.provide(layer),
    // The second round stands in for a machine where no loopback port can be opened.
    Effect.provideServiceEffect(
      SignInCallbackListen,
      Effect.sync(() => {
        let calls = 0;
        return (input) => {
          calls += 1;
          return calls === 1 ? SignInCallbackListen.defaultValue()(input) : Effect.undefined;
        };
      }),
    ),
  ),
);

it.effect("closes the listener if the client leaves while registration is pending", () =>
  Effect.gen(function* () {
    const registered = Promise.withResolvers<string>();
    const mock = yield* oauthServer({
      register: (redirect) => registered.resolve(redirect),
    });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "interrupted",
      transport: { type: "http", url: mock.url, headers: [] },
    };

    const start = yield* oauth.start(server).pipe(Effect.forkScoped);
    const redirect = yield* Effect.promise(() => registered.promise);
    assert.isTrue(yield* answers(redirect));
    yield* Fiber.interrupt(start);
    assert.isFalse(yield* answers(redirect));
    assert.deepStrictEqual(mock.grants, []);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("does not publish a slow start after a later start or sign-out", () =>
  Effect.gen(function* () {
    for (const action of ["start", "sign-out"] as const) {
      const registered = Promise.withResolvers<{ redirect: string; reply: () => void }>();
      let holdRegistration = true;
      const mock = yield* oauthServer({
        register: (redirect, reply) => {
          if (!holdRegistration) return reply();
          holdRegistration = false;
          registered.resolve({ redirect, reply });
        },
      });
      const oauth = yield* McpClientOAuth.McpClientOAuth;
      const server: ResolvedMcpServer = {
        name: action,
        transport: { type: "http", url: mock.url, headers: [] },
      };

      const old = yield* oauth.start(server).pipe(Effect.result, Effect.forkScoped);
      const { redirect, reply } = yield* Effect.promise(() => registered.promise);
      const next = action === "start" ? yield* oauth.start(server) : undefined;
      if (action === "sign-out") yield* oauth.signOut(server);
      yield* Effect.sync(reply);

      assert.strictEqual((yield* Fiber.join(old))._tag, "Failure");
      assert.isFalse(yield* answers(redirect));
      if (next !== undefined) {
        assert.strictEqual((yield* browse(next.authorizationUrl)).status, 200);
        assert.deepStrictEqual(mock.grants, ["authorization_code"]);
      } else {
        assert.deepStrictEqual(mock.grants, []);
        assert.isFalse(yield* oauth.holdsToken(server));
      }
    }
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("spends the code once when the browser and the paste arrive together", () =>
  Effect.gen(function* () {
    const exchanging = Promise.withResolvers<() => void>();
    const mock = yield* oauthServer({
      grant: (reply) => exchanging.resolve(reply),
    });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "concurrent",
      transport: { type: "http", url: mock.url, headers: [] },
    };

    const started = yield* oauth.start(server);
    const callback = approve(started.authorizationUrl).toString();
    const browser = yield* browse(callback).pipe(Effect.forkScoped);
    const reply = yield* Effect.promise(() => exchanging.promise);
    const paste = yield* oauth.complete(server, callback).pipe(Effect.forkScoped);
    yield* Effect.sync(reply);
    assert.strictEqual((yield* Fiber.join(browser)).status, 200);
    assert.isFalse(yield* Fiber.join(paste));
    assert.deepStrictEqual(mock.grants, ["authorization_code"]);
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("does not save a grant delivered after sign-out", () =>
  Effect.gen(function* () {
    const exchanging = Promise.withResolvers<() => void>();
    const mock = yield* oauthServer({
      grant: (reply) => exchanging.resolve(reply),
    });
    const oauth = yield* McpClientOAuth.McpClientOAuth;
    const server: ResolvedMcpServer = {
      name: "sign-out-during-exchange",
      transport: { type: "http", url: mock.url, headers: [] },
    };

    const started = yield* oauth.start(server);
    const browser = yield* browse(approve(started.authorizationUrl).toString()).pipe(
      Effect.forkScoped,
    );
    const reply = yield* Effect.promise(() => exchanging.promise);
    yield* oauth.signOut(server);
    yield* Effect.sync(reply);
    assert.strictEqual((yield* Fiber.join(browser)).status, 400);
    assert.isFalse(yield* oauth.holdsToken(server));
    assert.strictEqual((yield* progressOf(oauth, started.attemptId))[0]?.state, "expired");
  }).pipe(Effect.scoped, Effect.provide(layer)),
);

it.effect("closes the port and incomplete connections when the OAuth service shuts down", () =>
  Effect.gen(function* () {
    const mock = yield* oauthServer();
    const connection = yield* Effect.gen(function* () {
      const oauth = yield* McpClientOAuth.McpClientOAuth;
      const server: ResolvedMcpServer = {
        name: "shutdown",
        transport: { type: "http", url: mock.url, headers: [] },
      };
      const started = yield* oauth.start(server);
      const redirect = approve(started.authorizationUrl);
      const closed = Promise.withResolvers<void>();
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            const socket = NodeNet.connect(Number(redirect.port), "127.0.0.1");
            socket.once("close", () => closed.resolve());
            socket.once("connect", () => resolve());
          }),
      );
      return { redirect, closed: closed.promise };
    }).pipe(Effect.provide(layer));
    yield* Effect.promise(() => connection.closed);
    assert.isFalse(yield* answers(connection.redirect.toString()));
  }).pipe(Effect.scoped),
);
