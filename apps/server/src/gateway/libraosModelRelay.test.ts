// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch -- the relay is node:http; these tests call it as agents do, over real sockets.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import { it as effectIt } from "@effect/vitest";
import { computeDpopJwkThumbprint, verifyDpopProof } from "@t3tools/shared/dpop";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { afterEach, assert, describe, it } from "vite-plus/test";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { newProofKey, proofPublicJwk, signDpopProof } from "./deviceProofKey.ts";
import {
  isRelayedRoute,
  layer,
  listenRelay,
  makeRelayHandler,
  relaySend,
} from "./libraosModelRelay.ts";
import { liveRelay, RelayTokens } from "./relayRoute.ts";

const KEY = "lk_next_model_key_0123456789";
/** The relay signs its proofs at this time in these tests. */
const NOW_MILLIS = 1_766_000_000_000;
const proofKey = { ...newProofKey(), binding: "bound" as const };

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** A Gateway stand-in; `respond` answers each call it records. */
async function upstream(
  respond: (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) => void = (
    _request,
    response,
  ) => {
    response.writeHead(200, { "content-type": "application/json", "x-request-id": "req_1" });
    response.end(JSON.stringify({ ok: true }));
  },
) {
  const seen: Array<Seen> = [];
  const server = NodeHttp.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on("end", () => {
      seen.push({
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        body,
      });
    });
    respond(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as NodeNet.AddressInfo;
  closers.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  return { origin: `http://127.0.0.1:${String(address.port)}`, seen };
}

async function relayTo(
  origin: string,
  options: {
    readonly key?: string | null;
    readonly proof?: boolean;
    readonly env?: NodeJS.ProcessEnv;
  } = {},
) {
  const tokens = new RelayTokens();
  const relay = await listenRelay(
    makeRelayHandler(tokens, {
      origin: () => origin,
      send: relaySend(options.env ?? {}),
      key: async () => (options.key === undefined ? KEY : options.key),
      proof: async (input) =>
        options.proof === false
          ? null
          : signDpopProof({
              key: proofKey,
              method: input.method,
              url: input.url,
              accessToken: input.key,
              nowMillis: NOW_MILLIS,
            }),
    }),
  );
  closers.push(relay.close);
  return { relay, tokens };
}

describe("isRelayedRoute", () => {
  it("forwards the model API routes the LibraOS agents call, and nothing else", () => {
    for (const path of [
      "/v1/messages",
      "/v1/messages/count_tokens",
      "/v1/responses",
      "/v1/chat/completions",
      "/v1/models",
      "/v1beta/models/gemini-3-pro:streamGenerateContent",
      "/v1beta/models/gemini-3-pro:countTokens",
      "/v1beta/models",
    ]) {
      assert.isTrue(isRelayedRoute(path), path);
    }
    for (const path of [
      "/",
      "/v1/files",
      "/v1/keys",
      "/v1/messages/batches",
      "/v1/models/../keys",
      "/v1beta/cachedContents",
      "/v1/device/proof-key",
      "/api/v1/messages",
    ]) {
      assert.isFalse(isRelayedRoute(path), path);
    }
  });
});

describe("the LibraOS model relay", () => {
  it("takes only a live token: wrong, missing and ended ones get 401 and reach nothing", async () => {
    const gateway = await upstream();
    const { relay, tokens } = await relayTo(gateway.origin);
    const minted = tokens.mint();
    const call = (headers: Record<string, string>) =>
      fetch(`${relay.origin}/v1/messages`, { method: "POST", headers, body: "{}" });

    assert.strictEqual((await call({})).status, 401);
    assert.strictEqual((await call({ "x-api-key": `${minted.token}x` })).status, 401);
    assert.strictEqual((await call({ authorization: `Bearer ${KEY}` })).status, 401);
    assert.strictEqual((await call({ "x-api-key": minted.token })).status, 200);
    minted.drop();
    assert.strictEqual((await call({ "x-api-key": minted.token })).status, 401);
    assert.strictEqual(gateway.seen.length, 1);
  });

  it("refuses a caller that is not on this computer", async () => {
    const tokens = new RelayTokens();
    const minted = tokens.mint();
    let forwarded = false;
    const handler = makeRelayHandler(tokens, {
      origin: () => "http://127.0.0.1:9",
      send: relaySend(),
      key: async () => {
        forwarded = true;
        return KEY;
      },
      proof: async () => null,
    });
    const socket = new NodeNet.Socket();
    Object.defineProperty(socket, "remoteAddress", { value: "192.168.1.20" });
    const request = new NodeHttp.IncomingMessage(socket);
    request.method = "POST";
    request.url = "/v1/messages";
    request.headers = { "x-api-key": minted.token };
    const response = new NodeHttp.ServerResponse(request);
    let status = 0;
    const writeHead = response.writeHead.bind(response);
    response.writeHead = ((code: number, ...rest: Array<never>) => {
      status = code;
      return writeHead(code, ...rest);
    }) as typeof response.writeHead;
    // The address is checked before anything is awaited.
    handler(request, response);
    assert.strictEqual(status, 403);
    assert.isFalse(forwarded);
    socket.destroy();
  });

  it("swaps the token for the key in the agent's own style, adds the proof and passes the rest", async () => {
    const gateway = await upstream();
    const { relay, tokens } = await relayTo(gateway.origin);
    const { token } = tokens.mint();

    const anthropic = await fetch(`${relay.origin}/v1/messages?beta=true`, {
      method: "POST",
      headers: {
        "x-api-key": token,
        "anthropic-beta": "interleaved-thinking-2025-05-14",
        "anthropic-version": "2023-06-01",
        "user-agent": "claude-cli/2.1.0",
        "content-type": "application/json",
      },
      body: JSON.stringify({ model: "anthropic/claude-opus-5-5" }),
    });
    assert.strictEqual(anthropic.status, 200);
    assert.strictEqual(anthropic.headers.get("x-request-id"), "req_1");
    await fetch(`${relay.origin}/v1/responses`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, originator: "libraos_next" },
      body: "{}",
    });
    await fetch(`${relay.origin}/v1beta/models/gemini-3-pro:generateContent?key=${token}&alt=sse`, {
      method: "POST",
      body: "{}",
    });
    await fetch(`${relay.origin}/v1beta/models/gemini-3-pro:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": token },
      body: "{}",
    });

    const [messages, responses, geminiQuery, geminiHeader] = gateway.seen;
    assert.strictEqual(messages?.url, "/v1/messages?beta=true");
    assert.strictEqual(messages?.headers["x-api-key"], KEY);
    assert.isUndefined(messages?.headers.authorization);
    assert.strictEqual(messages?.headers["anthropic-beta"], "interleaved-thinking-2025-05-14");
    assert.strictEqual(messages?.headers["anthropic-version"], "2023-06-01");
    assert.strictEqual(messages?.headers["user-agent"], "claude-cli/2.1.0");
    assert.strictEqual(messages?.body, JSON.stringify({ model: "anthropic/claude-opus-5-5" }));
    assert.strictEqual(responses?.headers.authorization, `Bearer ${KEY}`);
    assert.strictEqual(responses?.headers.originator, "libraos_next");
    assert.isUndefined(responses?.headers["x-api-key"]);
    assert.strictEqual(geminiQuery?.url, "/v1beta/models/gemini-3-pro:generateContent?alt=sse");
    assert.strictEqual(geminiQuery?.headers["x-goog-api-key"], KEY);
    assert.strictEqual(geminiHeader?.headers["x-goog-api-key"], KEY);
    for (const call of gateway.seen) {
      assert.notInclude(JSON.stringify(call), token);
      const path = call.url.split("?")[0];
      const verified = verifyDpopProof({
        proof: call.headers.dpop as string,
        method: call.method,
        url: `${gateway.origin}${path}`,
        nowEpochSeconds: NOW_MILLIS / 1000,
        expectedThumbprint: computeDpopJwkThumbprint(proofPublicJwk(proofKey)),
        expectedAccessToken: KEY,
      });
      assert.isTrue(verified.ok, `${call.url}: ${verified.ok ? "" : verified.reason}`);
    }
  });

  it("forwards without a proof when the key has none bound, and drops a proof the agent sent", async () => {
    const gateway = await upstream();
    const { relay, tokens } = await relayTo(gateway.origin, { proof: false });
    const { token } = tokens.mint();
    const answer = await fetch(`${relay.origin}/v1/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, dpop: "agent.made.proof" },
      body: "{}",
    });
    assert.strictEqual(answer.status, 200);
    assert.strictEqual(gateway.seen[0]?.headers.authorization, `Bearer ${KEY}`);
    assert.isUndefined(gateway.seen[0]?.headers.dpop);
  });

  it("answers 404 for other routes and 401 when signed out, without calling the Gateway", async () => {
    const gateway = await upstream();
    const { relay, tokens } = await relayTo(gateway.origin, { key: null });
    const { token } = tokens.mint();
    const other = await fetch(`${relay.origin}/v1/keys`, { headers: { "x-api-key": token } });
    assert.strictEqual(other.status, 404);
    const signedOut = await fetch(`${relay.origin}/v1/models`, { headers: { "x-api-key": token } });
    assert.strictEqual(signedOut.status, 401);
    assert.strictEqual(gateway.seen.length, 0);
  });

  it("streams an event stream as it comes, without waiting for its end", async () => {
    let finish: () => void = () => undefined;
    const gateway = await upstream((_request, response) => {
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write("event: message_start\ndata: {}\n\n");
      finish = () => {
        response.write("event: message_stop\ndata: {}\n\n");
        response.end();
      };
    });
    const { relay, tokens } = await relayTo(gateway.origin);
    const { token } = tokens.mint();
    const answer = await fetch(`${relay.origin}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": token },
      body: "{}",
    });
    assert.strictEqual(answer.headers.get("content-type"), "text/event-stream");
    const reader = answer.body!.getReader();
    const decoder = new TextDecoder();
    const first = await reader.read();
    // The Gateway has not ended the stream: this event came through on its own.
    assert.strictEqual(decoder.decode(first.value), "event: message_start\ndata: {}\n\n");
    finish();
    let rest = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      rest += decoder.decode(chunk.value);
    }
    assert.strictEqual(rest, "event: message_stop\ndata: {}\n\n");
  });

  it("listens on loopback only", async () => {
    const { relay } = await relayTo("http://127.0.0.1:9");
    assert.match(relay.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("sends through a proxy written host:port as plain HTTP to it", async () => {
    const gateway = await upstream();
    const proxy = await upstream();
    const address = proxy.origin.replace("http://", "");
    const { relay, tokens } = await relayTo(gateway.origin, {
      env: { http_proxy: address, HTTPS_PROXY: address },
    });
    const answer = await fetch(`${relay.origin}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": tokens.mint().token },
      body: "{}",
    });
    assert.strictEqual(answer.status, 200);
    assert.strictEqual(proxy.seen[0]?.url, `${gateway.origin}/v1/messages`);
    assert.strictEqual(proxy.seen[0]?.headers["x-api-key"], KEY);
    assert.strictEqual(gateway.seen.length, 0);
  });
});

describe("the relay layer", () => {
  const noSecrets = Layer.succeed(
    ServerSecretStore.ServerSecretStore,
    ServerSecretStore.ServerSecretStore.of({
      get: () => Effect.succeedNone,
      set: () => Effect.void,
      create: () => Effect.void,
      getOrCreateRandom: () => Effect.succeed(new Uint8Array()),
      remove: () => Effect.void,
    }),
  );
  /** The server's `https_proxy` set to `value`; returns the one it replaced. */
  const setHttpsProxy = (value: string | undefined) => {
    const before = process.env.https_proxy;
    if (value === undefined) delete process.env.https_proxy;
    else process.env.https_proxy = value;
    return before;
  };
  const startWithHttpsProxy = (value: string) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => setHttpsProxy(value)),
        (before) => Effect.sync(() => setHttpsProxy(before)),
      );
      return yield* Effect.exit(Layer.build(layer.pipe(Layer.provide(noSecrets))));
    });

  effectIt.effect("starts the relay behind a proxy written host:port", () =>
    Effect.gen(function* () {
      const started = yield* startWithHttpsProxy("127.0.0.1:3128");
      assert.strictEqual(started._tag, "Success");
      assert.isNotNull(liveRelay());
    }).pipe(Effect.scoped),
  );

  effectIt.effect(
    "leaves the server starting and the agents as before on a proxy that is no URL",
    () =>
      Effect.gen(function* () {
        const started = yield* startWithHttpsProxy("not a proxy");
        assert.strictEqual(started._tag, "Success");
        assert.isNull(liveRelay());
      }).pipe(Effect.scoped),
  );
});
