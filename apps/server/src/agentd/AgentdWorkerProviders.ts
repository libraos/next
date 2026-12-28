// oxlint-disable effecttsgo/node-builtin-import -- Loopback requests use a fresh agent, so no environment proxy sees the cookie or key.
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";

import {
  AgentdCommandError,
  type AgentdError,
  type AgentdWorkerProviderInput,
  type AgentdWorkerProviders as AgentdWorkerProvidersView,
} from "@t3tools/contracts/agentd";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { AgentdBridge } from "./AgentdBridge.ts";
import {
  type AppLine,
  appLineOf,
  checkoutAddJson,
  cookieHeaderOf,
  providerErrorOf,
  providerSettingsJson,
  redactKey,
} from "./workerProviders.ts";

const isCommandError = Schema.is(AgentdCommandError);
const fail = (message: string) => new AgentdCommandError({ message, notSetUp: false });

export interface LoopbackAnswer {
  readonly status: number;
  readonly setCookie: ReadonlyArray<string>;
  readonly body: string;
}

/**
 * One request to Engine's app on this computer's loopback. A fresh agent, never the global one, so
 * no proxy from the environment ever sees the sign-in cookie or a pasted key.
 */
export function loopbackRequest(
  port: number,
  path: string,
  options: { readonly cookie?: string; readonly body?: string },
): Promise<LoopbackAnswer> {
  return new Promise((resolve, reject) => {
    const agent = new NodeHttp.Agent({ keepAlive: false });
    const origin = `http://127.0.0.1:${port}`;
    const request = NodeHttp.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: options.body === undefined ? "GET" : "POST",
        agent,
        timeout: 120_000,
        headers: {
          ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
          ...(options.body === undefined
            ? {}
            : {
                "content-type": "application/json",
                "content-length": Buffer.byteLength(options.body),
                origin,
              }),
        },
      },
      (response) => {
        const chunks: Array<Buffer> = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          // Settings answers are small; a larger one is not Engine's.
          if (size > 1 << 20) request.destroy(new Error("answer too large"));
          else chunks.push(chunk);
        });
        response.on("end", () => {
          agent.destroy();
          resolve({
            status: response.statusCode ?? 0,
            setCookie: response.headers["set-cookie"] ?? [],
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        response.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error("timed out")));
    request.on("error", (error) => {
      agent.destroy();
      reject(error);
    });
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

function freeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      server.close(() => (port > 0 ? resolve(port) : reject(new Error("no port"))));
    });
  });
}

export interface ProviderActionDeps {
  /** Starts Engine's app on `port` and answers with its first sign-in line; the scope ends it. */
  readonly startApp: (port: number) => Effect.Effect<AppLine, AgentdError, Scope.Scope>;
  readonly request: typeof loopbackRequest;
  readonly freePort: () => Promise<number>;
}

/**
 * One Settings action as the person Engine's app signs in: start the app, spend its one-time link
 * for the cookie, post the action, and end the app. Engine decides whether that person is an owner;
 * nothing here is kept after the action, and the key appears only in the posted body.
 */
const runSettingsAction = Effect.fn("AgentdWorkerProviders.runSettingsAction")(function* (
  deps: ProviderActionDeps,
  body: string,
  key?: string,
) {
  const port = yield* Effect.tryPromise({
    try: deps.freePort,
    catch: () => fail("No port on this computer was free for LibraOS Engine's Settings."),
  });
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const line = yield* deps.startApp(port);
      if (line.kind === "refused") {
        return yield* fail(`LibraOS Engine didn't sign you in to Settings: ${line.message}`);
      }
      const call = (path: string, options: { cookie?: string; body?: string }) =>
        Effect.tryPromise({
          try: () => deps.request(port, path, options),
          catch: () => fail("LibraOS Engine's Settings didn't answer."),
        });
      const signedIn = yield* call(line.path, {});
      const cookie = cookieHeaderOf(signedIn.setCookie);
      if (cookie === null) {
        return yield* fail("LibraOS Engine didn't sign you in to Settings. Try again.");
      }
      const answer = yield* call("/api/settings", {
        cookie,
        body,
      });
      if (answer.status !== 200) {
        return yield* fail(providerErrorOf(answer.status, answer.body, key));
      }
    }),
  ).pipe(
    // A failure's text is shown and logged; it never carries the key, even if Engine echoed it.
    Effect.mapError((error) =>
      error._tag === "AgentdCommandError" ? fail(redactKey(error.message, key)) : error,
    ),
  );
});

export const runProviderAction = (deps: ProviderActionDeps, input: AgentdWorkerProviderInput) =>
  runSettingsAction(deps, providerSettingsJson(input), "key" in input ? input.key : undefined);

export const runCheckoutAdd = (deps: ProviderActionDeps, dir: string) =>
  runSettingsAction(deps, checkoutAddJson(dir));

export class AgentdWorkerProviders extends Context.Service<
  AgentdWorkerProviders,
  {
    readonly status: Effect.Effect<AgentdWorkerProvidersView, AgentdError>;
    /** Runs the action as Engine's signed-in person, then reads the status again. */
    readonly act: (
      input: AgentdWorkerProviderInput,
    ) => Effect.Effect<AgentdWorkerProvidersView, AgentdError>;
    /** Registers a checkout with Engine; an Engine without the action, or a refusal, fails. */
    readonly addCheckout: (dir: string) => Effect.Effect<void, AgentdError>;
  }
>()("t3/agentd/AgentdWorkerProviders") {}

const make = Effect.fn("AgentdWorkerProviders.make")(function* () {
  const bridge = yield* AgentdBridge;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  // One action at a time: each starts and ends its own app.
  const lock = yield* Semaphore.make(1);

  const startApp = Effect.fn("AgentdWorkerProviders.startApp")(function* (port: number) {
    const binary = yield* bridge.binary;
    const spawn = yield* resolveSpawnCommand(binary, [
      "app",
      "--no-open",
      "--port",
      String(port),
    ]).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.mapError(() => fail("LibraOS Engine could not be started.")),
    );
    const child = yield* spawner
      .spawn(
        ChildProcess.make(spawn.command, spawn.args, {
          cwd: home,
          shell: spawn.shell,
          windowsHide: true,
          forceKillAfter: Duration.seconds(5),
        }),
      )
      .pipe(Effect.mapError(() => fail("LibraOS Engine could not be started.")));
    const first = yield* Stream.merge(child.stdout, child.stderr).pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.map((line) => appLineOf(line, port)),
      Stream.filter((read): read is AppLine => read !== null),
      Stream.runHead,
      Effect.timeoutOrElse({
        duration: Duration.seconds(30),
        orElse: () => Effect.fail(fail("LibraOS Engine's Settings didn't start.")),
      }),
      Effect.mapError((error) =>
        isCommandError(error) ? error : fail("LibraOS Engine's Settings didn't start."),
      ),
    );
    if (first._tag === "None") return yield* fail("LibraOS Engine's Settings didn't start.");
    return first.value;
  });

  const deps = { startApp, request: loopbackRequest, freePort: freeLoopbackPort };
  const status = bridge.workerProviders.pipe(Effect.withSpan("AgentdWorkerProviders.status"));

  return AgentdWorkerProviders.of({
    status,
    act: Effect.fn("AgentdWorkerProviders.act")(function* (input) {
      yield* lock.withPermits(1)(runProviderAction(deps, input));
      return yield* status;
    }),
    addCheckout: Effect.fn("AgentdWorkerProviders.addCheckout")((dir) =>
      lock.withPermits(1)(runCheckoutAdd(deps, dir)),
    ),
  });
});

export const layer = Layer.effect(AgentdWorkerProviders, make());
