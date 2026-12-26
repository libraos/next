// oxlint-disable effecttsgo/node-builtin-import -- The MCP sign-in's loopback callback is a Node HTTP boundary.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

/** Where the browser lands after approving a sign-in LibraOS Next runs itself. */
export interface SignInCallbackListener {
  readonly port: number;
  /** Stops taking connections at once; a callback being answered still gets its page. */
  readonly close: Effect.Effect<void>;
}

// Static pages: no code, state, server name or upstream text ever reaches them.
const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
  connection: "close",
} as const;

const page = (title: string, text: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title}</title><style>body{font-family:ui-sans-serif,-apple-system,"Segoe UI",sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;box-sizing:border-box}main{max-width:28rem}</style></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

const SIGNED_IN = page(
  "Signed in",
  "LibraOS Next is signed in. You can close this tab and go back to LibraOS Next.",
);
const NOT_FINISHED = page(
  "Sign-in not finished",
  "The sign-in didn't finish. Go back to LibraOS Next to see why, or start again there.",
);
const NOT_HERE = page("Nothing here", "No LibraOS Next sign-in is waiting for this page.");

export function signInCallbackResult(params: URLSearchParams) {
  const codes = params.getAll("code");
  const errors = params.getAll("error");
  if (codes.length === 1 && codes[0] && errors.length === 0) return { code: codes[0] };
  if (errors.length === 1 && errors[0] && codes.length === 0) return { error: errors[0] };
  return undefined;
}

/**
 * Listens on 127.0.0.1 at a port the system picks, for one GET /callback carrying `state`.
 * `finish` runs at most once and says whether the sign-in ended signed in. Undefined when no
 * port can be opened: the person then pastes the address instead.
 */
export const listenForSignInCallback = (input: {
  readonly state: string;
  readonly finish: (callbackUrl: string) => Promise<boolean>;
}): Effect.Effect<SignInCallbackListener | undefined> =>
  Effect.callback<SignInCallbackListener | undefined>((resume) => {
    let taken = false;
    let port = 0;
    let answering: NodeNet.Socket | undefined;
    const sockets = new Set<NodeNet.Socket>();
    const server = NodeHttp.createServer({ maxHeaderSize: 16_384 }, (request, response) => {
      const answer = (status: number, html: string) => {
        response.writeHead(status, HEADERS);
        response.end(html);
      };
      const target = request.url ?? "";
      // The request target as sent, so `//host/callback` can't stand in for this listener's path.
      const query = target.startsWith("/callback?") ? target.slice("/callback".length) : undefined;
      const params = new URLSearchParams(query);
      const states = params.getAll("state");
      if (
        taken ||
        request.method !== "GET" ||
        query === undefined ||
        request.headers.host !== `127.0.0.1:${port}` ||
        request.headers["transfer-encoding"] !== undefined ||
        (request.headers["content-length"] ?? "0") !== "0" ||
        states.length !== 1 ||
        states[0] !== input.state ||
        signInCallbackResult(params) === undefined
      ) {
        return answer(404, NOT_HERE);
      }
      taken = true;
      answering = request.socket;
      answering.setTimeout(30_000);
      input.finish(`http://127.0.0.1:${port}/callback${query}`).then(
        (signedIn) => answer(signedIn ? 200 : 400, signedIn ? SIGNED_IN : NOT_FINISHED),
        () => answer(500, NOT_FINISHED),
      );
    });
    server.maxConnections = 16;
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.setTimeout(5_000, () => socket.destroy());
      socket.once("close", () => sockets.delete(socket));
    });
    server.once("error", () => resume(Effect.undefined));
    server.listen(0, "127.0.0.1", () => {
      port = (server.address() as NodeNet.AddressInfo).port;
      resume(
        Effect.succeed({
          port,
          close: Effect.sync(() => {
            server.close();
            for (const socket of sockets) {
              if (socket !== answering) socket.destroy();
            }
          }),
        }),
      );
    });
  });

/** How a sign-in listens; tests swap it to stand in for a port that can't be opened. */
export class SignInCallbackListen extends Context.Reference<typeof listenForSignInCallback>(
  "t3/agentd/SignInCallbackListen",
  { defaultValue: () => listenForSignInCallback },
) {}
