// @effect-diagnostics nodeBuiltinImport:off - rewrites cookie headers of each request, WebSocket upgrades included, on node:http's and node:net's sockets.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import * as Effect from "effect/Effect";

const RESPONSE_HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding"]);

/** The browser-side prefix of the cookies a workspace's dash sets; names are `[a-z0-9-]`. */
const cookiePrefix = (name: string) => `ws-${name}.`;

/**
 * The cookies the workspace's dash set, under their own names; every other cookie the browser
 * holds for 127.0.0.1 (this computer's Next session, its own dash) stays out.
 */
export function cookieForWorkspace(header: string | undefined, name: string): string | undefined {
  const prefix = cookiePrefix(name);
  const kept = (header ?? "")
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => pair.startsWith(prefix))
    .map((pair) => pair.slice(prefix.length));
  return kept.length === 0 ? undefined : kept.join("; ");
}

/** A Set-Cookie of the workspace's dash, renamed so it never replaces a cookie of this computer's. */
export function setCookieForBrowser(header: string, name: string): string {
  return `${cookiePrefix(name)}${header.trimStart()}`;
}

/** An upgrade request's head as it goes on, Host and Origin kept for the dash's same-origin check. */
function upgradeHead(request: NodeHttp.IncomingMessage, name: string): string {
  const lines = [`${request.method ?? "GET"} ${request.url ?? "/"} HTTP/1.1`];
  const raw = request.rawHeaders;
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const header = raw[i] ?? "";
    const value =
      header.toLowerCase() === "cookie" ? cookieForWorkspace(raw[i + 1], name) : raw[i + 1];
    if (value !== undefined) lines.push(`${header}: ${value}`);
  }
  return `${lines.join("\r\n")}\r\n\r\n`;
}

/**
 * Serves `workspace dash`'s loopback forward on a loopback port of its own until the scope closes,
 * and returns the sign-in link moved to that port. A browser sends its cookies for 127.0.0.1 to
 * every port there, Next's session among them, and Engine's forward carries what it gets into the
 * workspace unread, so only the cookies the workspace's dash set go on.
 */
export const serveDashProxy = Effect.fn("AgentdWorkspaceSessions.serveDashProxy")(function* (
  signInUrl: string,
  name: string,
) {
  const target = new URL(signInUrl);
  const port = Number(target.port);
  const upgraded = new Set<NodeNet.Socket>();

  const server = NodeHttp.createServer((request, response) => {
    const { cookie: _cookie, ...headers } = request.headers;
    const cookie = cookieForWorkspace(request.headers.cookie, name);
    const onward = NodeHttp.request(
      {
        host: target.hostname,
        port,
        method: request.method,
        path: request.url,
        headers: cookie === undefined ? headers : { ...headers, cookie },
        agent: false,
      },
      (answer) => {
        const back: NodeHttp.OutgoingHttpHeaders = {};
        for (const [header, value] of Object.entries(answer.headers)) {
          if (value === undefined || RESPONSE_HOP_BY_HOP.has(header)) continue;
          back[header] =
            header === "set-cookie" && Array.isArray(value)
              ? value.map((set) => setCookieForBrowser(set, name))
              : value;
        }
        response.writeHead(answer.statusCode ?? 502, answer.statusMessage, back);
        answer.pipe(response);
      },
    );
    onward.on("error", () => {
      if (!response.headersSent) response.writeHead(502);
      response.end();
    });
    request.pipe(onward);
  });

  server.on(
    "upgrade",
    (request: NodeHttp.IncomingMessage, socket: NodeNet.Socket, head: Buffer) => {
      const onward = NodeNet.connect(port, target.hostname);
      upgraded.add(socket).add(onward);
      const end = () => {
        socket.destroy();
        onward.destroy();
        upgraded.delete(socket);
        upgraded.delete(onward);
      };
      socket.on("error", end).on("close", end);
      onward.on("error", end).on("close", end);
      onward.on("connect", () => {
        onward.write(upgradeHead(request, name));
        if (head.length > 0) onward.write(head);
        socket.pipe(onward);
        onward.pipe(socket);
      });
    },
  );

  const address = yield* Effect.acquireRelease(
    Effect.callback<NodeNet.AddressInfo, Error>((resume) => {
      server.once("error", (cause) => resume(Effect.fail(cause)));
      server.listen(0, "127.0.0.1", () =>
        resume(Effect.succeed(server.address() as NodeNet.AddressInfo)),
      );
    }),
    () =>
      Effect.sync(() => {
        for (const socket of upgraded) socket.destroy();
        server.closeAllConnections();
        server.close();
      }),
  );
  const link = new URL(signInUrl);
  link.port = String(address.port);
  return link.toString();
});
