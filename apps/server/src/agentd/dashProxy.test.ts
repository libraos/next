// @effect-diagnostics nodeBuiltinImport:off - the test serves a stand-in for Engine's dash forward and reads what reaches it.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { WebSocket, WebSocketServer } from "ws";

import { cookieForWorkspace, serveDashProxy, setCookieForBrowser } from "./dashProxy.ts";

const CODE = "0123456789abcdef0123456789abcdef";
// What a browser holds for 127.0.0.1 after using Next, this computer's dash and the workspace's.
const BROWSER_COOKIES =
  "t3_session_3773=next-session; agentd_dash=local-dash; ws-dev.agentd_dash=inside";

/** Engine's forward to the inside dash: answers with the Cookie header it got, and sets one. */
const serveForward = Effect.acquireRelease(
  Effect.promise(async () => {
    const upgrades: Array<string | null> = [];
    const server = NodeHttp.createServer((request, response) => {
      response.setHeader("set-cookie", ["agentd_dash=renewed; Path=/; HttpOnly; SameSite=Strict"]);
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ cookie: request.headers.cookie ?? null, path: request.url }));
    });
    const sockets = new WebSocketServer({ server });
    sockets.on("connection", (socket, request) => {
      upgrades.push(request.headers.cookie ?? null);
      socket.send(request.headers.origin ?? "");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as NodeNet.AddressInfo).port;
    return { server, sockets, upgrades, link: `http://127.0.0.1:${port}/login?code=${CODE}` };
  }),
  ({ server, sockets }) =>
    Effect.promise(
      () =>
        new Promise<void>((resolve) => {
          sockets.close();
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
);

/** A browser's GET: the body read as JSON and the Set-Cookie headers; null when refused. */
function browserGet(url: string, cookie?: string) {
  return new Promise<{ body: unknown; setCookie: Array<string> } | null>((resolve) => {
    const request = NodeHttp.get(
      url,
      { headers: cookie === undefined ? {} : { cookie } },
      (response) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (text += chunk));
        response.on("end", () =>
          resolve({ body: JSON.parse(text), setCookie: response.headers["set-cookie"] ?? [] }),
        );
      },
    );
    request.on("error", () => resolve(null));
  });
}

const get = (url: string, cookie: string) =>
  Effect.promise(() => browserGet(url, cookie)).pipe(
    Effect.map((answer) => ({
      body: answer?.body as { cookie: string | null; path: string },
      setCookie: answer?.setCookie,
    })),
  );

describe("cookieForWorkspace", () => {
  it("passes on only the workspace's own cookies, under the names its dash gave them", () => {
    expect(cookieForWorkspace(BROWSER_COOKIES, "dev")).toBe("agentd_dash=inside");
    expect(cookieForWorkspace("ws-dev.a=1;ws-dev.b=2", "dev")).toBe("a=1; b=2");
  });

  it("passes on nothing of this computer's, nor another workspace's", () => {
    expect(cookieForWorkspace("t3_session=x; agentd_dash=local", "dev")).toBeUndefined();
    expect(cookieForWorkspace("ws-dev.agentd_dash=other", "dev2")).toBeUndefined();
    expect(cookieForWorkspace(undefined, "dev")).toBeUndefined();
  });
});

describe("setCookieForBrowser", () => {
  it("renames the cookie, attributes kept, so it never replaces one of this computer's", () => {
    expect(setCookieForBrowser("agentd_dash=v; Path=/; HttpOnly", "dev")).toBe(
      "ws-dev.agentd_dash=v; Path=/; HttpOnly",
    );
  });
});

describe("serveDashProxy", () => {
  it.effect("keeps this computer's Next and dash cookies out of the workspace", () =>
    Effect.gen(function* () {
      const forward = yield* serveForward;
      const link = yield* serveDashProxy(forward.link, "dev");
      expect(new URL(link).port).not.toBe(new URL(forward.link).port);
      expect(link).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+/login\\?code=${CODE}$`));

      const { body, setCookie } = yield* get(link, BROWSER_COOKIES);
      expect(body).toEqual({ cookie: "agentd_dash=inside", path: `/login?code=${CODE}` });
      expect(setCookie).toEqual(["ws-dev.agentd_dash=renewed; Path=/; HttpOnly; SameSite=Strict"]);

      const signedOut = yield* get(link, "t3_session_3773=next-session");
      expect(signedOut.body.cookie).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("does the same for the dash terminal's WebSocket, Origin kept", () =>
    Effect.gen(function* () {
      const forward = yield* serveForward;
      const link = new URL(yield* serveDashProxy(forward.link, "dev"));
      const origin = yield* Effect.promise(
        () =>
          new Promise<string>((resolve, reject) => {
            const socket = new WebSocket(`ws://${link.host}/api/terminal`, {
              headers: { cookie: BROWSER_COOKIES, origin: link.origin },
            });
            socket.once("message", (data) => {
              resolve(String(data));
              socket.close();
            });
            socket.once("error", reject);
          }),
      );
      expect(origin).toBe(link.origin);
      expect(forward.upgrades).toEqual(["agentd_dash=inside"]);
    }).pipe(Effect.scoped),
  );

  it.effect("stops serving when its scope closes", () =>
    Effect.gen(function* () {
      const forward = yield* serveForward;
      const link = yield* serveDashProxy(forward.link, "dev").pipe(Effect.scoped);
      expect(yield* Effect.promise(() => browserGet(link))).toBeNull();
    }).pipe(Effect.scoped),
  );
});
