// @effect-diagnostics nodeBuiltinImport:off -- model calls stream through node:http both ways, unbuffered.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";

import { libraosGatewayOrigin } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { modelCallProof } from "./deviceProofKey.ts";
import { GATEWAY_KEY_SECRET } from "./gatewaySetup.ts";
import { liveRelay, RelayTokens, setLiveRelay } from "./relayRoute.ts";

// The LibraOS agents' way to the Gateway (libraos/cloud#917). They get this relay's loopback
// address and a token of their own instead of the Next key; the relay swaps the token for the key,
// adds the device's DPoP proof, and streams the call on. A key copied out of an agent's
// environment, a log or a screen is then only a token that works here, while that agent lasts.

/** The model API routes the LibraOS agents call; anything else is not the relay's to forward. */
const MODEL_ROUTES = [
  /^\/v1\/messages$/,
  /^\/v1\/messages\/count_tokens$/,
  /^\/v1\/responses$/,
  /^\/v1\/chat\/completions$/,
  /^\/v1\/models$/,
  /^\/v1beta\/models(?:\/[\w.:~@%+-]+)+$/,
];

export const isRelayedRoute = (pathname: string) =>
  MODEL_ROUTES.some((route) => route.test(pathname));

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
]);
const KEY_HEADERS = new Set(["authorization", "x-api-key", "x-goog-api-key", "dpop"]);

type KeyStyle = "bearer" | "x-api-key" | "x-goog-api-key";

const presentedToken = (
  headers: NodeHttp.IncomingHttpHeaders,
  url: URL,
): { readonly token: string; readonly style: KeyStyle } | null => {
  const bearer = /^Bearer\s+(\S+)$/i.exec(headers.authorization ?? "")?.[1];
  if (bearer) return { token: bearer, style: "bearer" };
  const single = (value: string | Array<string> | undefined) =>
    typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
  const apiKey = single(headers["x-api-key"]);
  if (apiKey) return { token: apiKey, style: "x-api-key" };
  const googKey = single(headers["x-goog-api-key"]) ?? url.searchParams.get("key") ?? undefined;
  return googKey ? { token: googKey, style: "x-goog-api-key" } : null;
};

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

const refuse = (response: NodeHttp.ServerResponse, status: number, message: string) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: { type: "libraos_relay", message } }));
};

/** Where a call goes and with what; read at each call, so a new key or binding counts at once. */
export interface RelayUpstream {
  readonly origin: () => string;
  readonly key: () => Promise<string | null>;
  readonly proof: (input: {
    readonly method: string;
    readonly url: string;
    readonly key: string;
  }) => Promise<string | null>;
}

export const makeRelayHandler =
  (tokens: RelayTokens, upstream: RelayUpstream): NodeHttp.RequestListener =>
  (request, response) => {
    void relay(tokens, upstream, request, response).catch(() => {
      if (!response.headersSent) refuse(response, 502, "LibraOS Next could not relay the call.");
      else response.destroy();
    });
  };

async function relay(
  tokens: RelayTokens,
  upstream: RelayUpstream,
  request: NodeHttp.IncomingMessage,
  response: NodeHttp.ServerResponse,
) {
  if (!LOOPBACK.has(request.socket.remoteAddress ?? "")) {
    return refuse(response, 403, "Only this computer may call LibraOS Next's model relay.");
  }
  const url = new URL(request.url ?? "/", "http://relay.invalid");
  if (!isRelayedRoute(url.pathname)) return refuse(response, 404, "Not a model API route.");
  const presented = presentedToken(request.headers, url);
  if (presented === null || !tokens.has(presented.token)) {
    return refuse(response, 401, "This agent's LibraOS Next token is missing or has ended.");
  }
  const key = await upstream.key();
  if (key === null) return refuse(response, 401, "Sign in to LibraOS in LibraOS Next.");
  url.searchParams.delete("key");
  const target = new URL(`${url.pathname}${url.search}`, upstream.origin());
  const headers: NodeHttp.OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP_BY_HOP.has(name) || KEY_HEADERS.has(name)) continue;
    headers[name] = value;
  }
  if (presented.style === "bearer") headers.authorization = `Bearer ${key}`;
  else headers[presented.style] = key;
  const proof = await upstream
    .proof({ method: request.method ?? "GET", url: `${target.origin}${target.pathname}`, key })
    .catch(() => null);
  if (proof !== null) headers.dpop = proof;

  const client = target.protocol === "https:" ? NodeHttps : NodeHttp;
  const outgoing = client.request(target, { method: request.method, headers }, (incoming) => {
    const answered: NodeHttp.OutgoingHttpHeaders = {};
    for (const [name, value] of Object.entries(incoming.headers)) {
      if (value !== undefined && !HOP_BY_HOP.has(name)) answered[name] = value;
    }
    response.writeHead(incoming.statusCode ?? 502, answered);
    // An event stream's first bytes may be minutes away; the agent sees the status now.
    response.flushHeaders();
    incoming.on("error", () => response.destroy());
    incoming.pipe(response);
  });
  outgoing.on("error", () => {
    if (!response.headersSent)
      refuse(response, 502, "LibraOS Next could not reach LibraOS Gateway.");
    else response.destroy();
  });
  response.on("close", () => {
    if (!response.writableFinished) outgoing.destroy();
  });
  request.pipe(outgoing);
}

/** Listens on a random loopback port; no timeout of its own cuts a long answer short. */
export const listenRelay = (handler: NodeHttp.RequestListener) =>
  new Promise<{ readonly origin: string; readonly close: () => Promise<void> }>(
    (resolve, reject) => {
      const server = NodeHttp.createServer({ requestTimeout: 0 }, handler);
      server.headersTimeout = 0;
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        resolve({
          origin: `http://127.0.0.1:${String(port)}`,
          close: () =>
            new Promise<void>((done) => {
              server.close(() => done());
              server.closeAllConnections();
            }),
        });
      });
    },
  );

/** Runs the relay for the server's life; a relay that cannot start leaves the agents as before. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    const withSecrets = <A>(effect: Effect.Effect<A, never, ServerSecretStore.ServerSecretStore>) =>
      run(Effect.provideService(effect, ServerSecretStore.ServerSecretStore, secrets));
    const tokens = new RelayTokens();
    const key = () =>
      withSecrets(
        secrets.get(GATEWAY_KEY_SECRET).pipe(
          Effect.map(Option.map((bytes) => new TextDecoder().decode(bytes).trim())),
          Effect.map((read) => (Option.isSome(read) && read.value !== "" ? read.value : null)),
          Effect.orElseSucceed(() => null),
        ),
      );
    const handler = makeRelayHandler(tokens, {
      origin: libraosGatewayOrigin,
      key,
      proof: (input) => withSecrets(modelCallProof(input).pipe(Effect.orElseSucceed(() => null))),
    });
    const server = yield* Effect.acquireRelease(
      Effect.promise(() =>
        listenRelay(handler).then(
          (started) => Option.some(started),
          () => Option.none(),
        ),
      ),
      (started) => (Option.isSome(started) ? Effect.promise(started.value.close) : Effect.void),
    );
    if (Option.isNone(server)) {
      yield* Effect.logWarning(
        "LibraOS model relay did not start; LibraOS agents call the Gateway",
      );
      return;
    }
    const started = { origin: server.value.origin, tokens, key };
    yield* Effect.acquireRelease(
      Effect.sync(() => setLiveRelay(started)),
      () => Effect.sync(() => liveRelay() === started && setLiveRelay(null)),
    );
  }),
);
