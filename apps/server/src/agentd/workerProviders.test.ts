// oxlint-disable effecttsgo/node-builtin-import -- Builds filesystem fixtures for installed provider discovery.
import * as NodeHttp from "node:http";

import { describe, expect, it } from "@effect/vitest";
import type { AgentdWorkerProviderInput } from "@t3tools/contracts/agentd";
import * as Effect from "effect/Effect";

import { loopbackRequest, runCheckoutAdd, runProviderAction } from "./AgentdWorkerProviders.ts";
import {
  appLineOf,
  providerErrorOf,
  providerRefusalOf,
  providerSettingsBody,
  workerProvidersOf,
} from "./workerProviders.ts";

const KEY = "sk-live-secret-0123456789";
const CODE = "0123456789abcdef0123456789abcdef";

describe("providerRefusalOf", () => {
  it("reads Engine's dispatch refusals for an unbound tool and an unusable key", () => {
    expect(
      providerRefusalOf(
        "dispatch refused: provider gateway for a codex worker needs dispatch.codex_base_url, which is not set: bind it in Settings > Worker providers (an owner, signed in to the dash or the app), or offer with --provider direct",
      ),
    ).toEqual({ tool: "codex", problem: "unbound" });
    expect(
      providerRefusalOf(
        "provider gateway for a pi worker has no usable key: dispatch.pi_key_file is not private; bind it again in Settings > Worker providers",
      ),
    ).toEqual({ tool: "pi", problem: "key" });
  });

  it("leaves other refusals and unknown tools alone", () => {
    expect(providerRefusalOf("dispatch refused: already has handoff hof-abc123")).toBeNull();
    expect(
      providerRefusalOf("provider gateway for a cursor worker needs dispatch.x, which is not set"),
    ).toBeNull();
  });
});

describe("workerProvidersOf", () => {
  it("shows endpoints as origins and never the key file or a path", () => {
    const view = workerProvidersOf(
      JSON.stringify({
        tools: [
          {
            tool: "claude",
            base_url: "https://user:pw@gw.example.com/team/v1?token=x",
            key_file: "/home/me/.agentd/.secrets/worker-gateway-key-claude-1",
            usable: true,
            requests: [],
          },
          {
            tool: "codex",
            base_url: null,
            key_file: null,
            usable: false,
            requests: [
              {
                approval: "apr-1",
                tool: "codex",
                url: "https://new.example.com/v1",
                key_file: "/keys/codex",
                requester: "bob",
              },
              { approval: "apr-2", tool: "claude", url: "https://elsewhere.example.com/v1" },
            ],
          },
          { tool: "cursor", base_url: "https://x.example.com" },
        ],
      }),
    );
    expect(view.supported).toBe(true);
    expect(view.tools.map((tool) => tool.tool)).toEqual(["claude", "codex"]);
    expect(view.tools[0]).toMatchObject({ origin: "https://gw.example.com", hasKeyFile: true });
    expect(JSON.stringify(view.tools[0])).not.toContain("secrets");
    expect(view.tools[1]!.requests).toEqual([
      {
        approval: "apr-1",
        url: "https://new.example.com/v1",
        origin: "https://new.example.com",
        keyFile: "/keys/codex",
        requester: "bob",
      },
    ]);
  });

  it("is unsupported when Engine's answer isn't its status", () => {
    expect(workerProvidersOf("usage: libraos-engine ...")).toEqual({ supported: false, tools: [] });
  });
});

describe("appLineOf", () => {
  it("takes only a loopback sign-in link on the port this server chose", () => {
    const line = (url: string) => `Sign in as alice (good once, for 2 minutes): ${url}`;
    expect(appLineOf(line(`http://127.0.0.1:4100/login?code=${CODE}`), 4100)).toEqual({
      kind: "signed-in",
      user: "alice",
      path: `/login?code=${CODE}`,
    });
    for (const url of [
      `http://127.0.0.1:4101/login?code=${CODE}`,
      `http://evil.example.com:4100/login?code=${CODE}`,
      `https://127.0.0.1:4100/login?code=${CODE}`,
      `http://127.0.0.1:4100/api/settings?code=${CODE}`,
    ]) {
      expect(appLineOf(line(url), 4100)?.kind).toBe("refused");
    }
  });

  it("passes on why Engine made no link", () => {
    expect(
      appLineOf("libraos-core app: no sign-in link: refused in an agent session", 4100),
    ).toEqual({ kind: "refused", message: "refused in an agent session" });
    expect(appLineOf("libraos-core app: no watchdog is running", 4100)).toBeNull();
  });
});

describe("providerSettingsBody", () => {
  it("names only Engine's documented provider actions", () => {
    const inputs: ReadonlyArray<AgentdWorkerProviderInput> = [
      { action: "bind", tool: "claude", url: "https://gw.example.com/v1", key: KEY },
      {
        action: "approve",
        id: "apr-1",
        tool: "codex",
        url: "https://gw.example.com/v1",
        shownKeyFile: null,
      },
      { action: "cancel", id: "apr-1" },
      { action: "revoke", tool: "pi" },
    ];
    expect(inputs.map((input) => providerSettingsBody(input).action)).toEqual([
      "provider_bind",
      "provider_approve",
      "provider_cancel",
      "provider_revoke",
    ]);
    expect(providerSettingsBody(inputs[1]!)).toEqual({
      action: "provider_approve",
      id: "apr-1",
      tool: "codex",
      url: "https://gw.example.com/v1",
      shown_key_file: "",
    });
  });
});

describe("providerErrorOf", () => {
  it("reads who-asked refusals as sentences and never repeats the pasted key", () => {
    expect(
      providerErrorOf(
        403,
        JSON.stringify({ error: "you filed this request (provider_own_request)" }),
        KEY,
      ),
    ).toBe(
      "You filed this request from your own terminal, so another owner approves it, or use Bind.",
    );
    expect(
      providerErrorOf(
        400,
        JSON.stringify({ error: `gateway said 401 for ${KEY} (provider_compat_failed)` }),
        KEY,
      ),
    ).toBe("gateway said 401 for [key] (provider_compat_failed)");
    expect(providerErrorOf(502, "<html>", KEY)).toBe(
      "LibraOS Engine refused the change (HTTP 502).",
    );
  });
});

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}

/** Engine's app as far as the provider actions go: one-time link, cookie, owner gate. */
function fakeEngineApp(options: { owner: boolean; echoKey?: boolean }) {
  const seen: Array<Seen> = [];
  let spent = false;
  const server = NodeHttp.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
    request.on("end", () => {
      seen.push({
        method: request.method ?? "",
        path: request.url ?? "",
        headers: request.headers,
        body,
      });
      if (request.url === `/login?code=${CODE}` && !spent) {
        spent = true;
        response.writeHead(303, {
          location: "/",
          "set-cookie": "agentd_dash_1=signed; Path=/; HttpOnly; SameSite=Strict",
        });
        return response.end();
      }
      if (request.url === "/api/settings" && request.method === "POST") {
        if (request.headers.cookie !== "agentd_dash_1=signed") {
          response.writeHead(401);
          return response.end('{"error":"Sign in to view Settings"}');
        }
        if (!options.owner || options.echoKey) {
          const pasted = (JSON.parse(body) as { gateway_key?: string }).gateway_key ?? "";
          response.writeHead(options.owner ? 400 : 403, { "content-type": "application/json" });
          return response.end(
            JSON.stringify({
              error: options.owner
                ? `gateway refused key ${pasted}`
                : "only an owner may change worker providers (provider_not_owner)",
            }),
          );
        }
        response.writeHead(200, { "content-type": "application/json" });
        return response.end('{"changed":true}');
      }
      response.writeHead(404);
      response.end();
    });
  });
  return { server, seen };
}

const withEngine = <A, E>(
  options: { owner: boolean; echoKey?: boolean },
  use: (seen: ReadonlyArray<Seen>, port: number) => Effect.Effect<A, E>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() => {
      const engine = fakeEngineApp(options);
      return new Promise<ReturnType<typeof fakeEngineApp> & { port: number }>((resolve) =>
        engine.server.listen(0, "127.0.0.1", () => {
          const address = engine.server.address();
          resolve({ ...engine, port: typeof address === "object" && address ? address.port : 0 });
        }),
      );
    }),
    (engine) => use(engine.seen, engine.port),
    (engine) =>
      Effect.promise(() => new Promise<void>((resolve) => engine.server.close(() => resolve()))),
  );

const depsFor = (port: number, line?: string) => ({
  freePort: () => Promise.resolve(port),
  request: loopbackRequest,
  startApp: (chosen: number) =>
    Effect.succeed(
      appLineOf(
        line ??
          `Sign in as alice (good once, for 2 minutes): http://127.0.0.1:${chosen}/login?code=${CODE}`,
        chosen,
      ) ?? { kind: "refused" as const, message: "no line" },
    ),
});

const BIND = {
  action: "bind",
  tool: "codex",
  url: "https://gw.example.com/v1",
  key: KEY,
} as const satisfies AgentdWorkerProviderInput;

describe("runProviderAction", () => {
  it.live("ends Engine's app when the action ends, refused or not", () =>
    withEngine({ owner: false }, (_seen, port) =>
      Effect.gen(function* () {
        let ended = 0;
        const deps = {
          ...depsFor(port),
          startApp: (chosen: number) =>
            Effect.addFinalizer(() => Effect.sync(() => (ended += 1))).pipe(
              Effect.andThen(depsFor(port).startApp(chosen)),
            ),
        };
        yield* Effect.flip(runProviderAction(deps, BIND));
        expect(ended).toBe(1);
      }),
    ),
  );

  it.live("signs in with the one-time link and posts one Settings action as that person", () =>
    withEngine({ owner: true }, (seen, port) =>
      Effect.gen(function* () {
        yield* runProviderAction(depsFor(port), BIND);
        expect(seen.map((request) => `${request.method} ${request.path}`)).toEqual([
          `GET /login?code=${CODE}`,
          "POST /api/settings",
        ]);
        const post = seen[1]!;
        expect(JSON.parse(post.body)).toEqual({
          action: "provider_bind",
          tool: "codex",
          url: "https://gw.example.com/v1",
          gateway_key: KEY,
        });
        expect(post.headers.origin).toBe(`http://127.0.0.1:${port}`);
        // Engine refuses an agent's session headers; a person's click carries none.
        expect(post.headers["mcp-session-id"]).toBeUndefined();
        expect(post.headers["x-agentd-session"]).toBeUndefined();
        // The key is in the action's body only, never in the sign-in.
        expect(JSON.stringify(seen[0])).not.toContain(KEY);
      }),
    ),
  );

  it.live("registers a checkout by its folder alone, and fails where Engine refuses it", () =>
    Effect.gen(function* () {
      yield* withEngine({ owner: true }, (seen, port) =>
        Effect.gen(function* () {
          yield* runCheckoutAdd(depsFor(port), "/work/app");
          expect(JSON.parse(seen[1]!.body)).toEqual({ action: "checkout_add", dir: "/work/app" });
        }),
      );
      yield* withEngine({ owner: false }, (_seen, port) =>
        Effect.flip(runCheckoutAdd(depsFor(port), "/work/app")),
      );
    }),
  );

  it.live("passes on Engine's refusal of someone who isn't an owner, without the key", () =>
    withEngine({ owner: false }, (_seen, port) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(runProviderAction(depsFor(port), BIND));
        expect(error.message).toBe(
          "Only an owner of this LibraOS Engine can change worker providers.",
        );
        expect(error.message).not.toContain(KEY);
      }),
    ),
  );

  it.live("removes a key Engine's answer echoed before showing it", () =>
    withEngine({ owner: true, echoKey: true }, (_seen, port) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(runProviderAction(depsFor(port), BIND));
        expect(error.message).toBe("gateway refused key [key]");
      }),
    ),
  );

  it.live("sends nothing when Engine made no sign-in link or one for elsewhere", () =>
    Effect.gen(function* () {
      for (const line of [
        "libraos-core app: no sign-in link: refused under a worker",
        `Sign in as alice (good once, for 2 minutes): http://evil.example.com/login?code=${CODE}`,
      ]) {
        yield* withEngine({ owner: true }, (seen, port) =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(runProviderAction(depsFor(port, line), BIND));
            expect(error.message).toContain("didn't sign you in");
            expect(seen).toEqual([]);
          }),
        );
      }
    }),
  );
});
