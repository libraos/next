import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpServer } from "effect/http";

import * as ServerConfig from "../../config.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ServerActivation from "../../serverActivation.ts";
import { loopbackUrlHostForAddress } from "../../startupAccess.ts";
import { startRelayHost } from "./relayHost.ts";
import { readRelayConfig } from "./relayStore.ts";

const hasRelayConfig = (stateDir: string) =>
  readRelayConfig(stateDir).then(
    (config) => config !== null,
    () => false,
  );

/**
 * Runs the relay host for as long as the server serves. It idles until a relay is stored (`relay
 * connect`, or remote access through LibraOS), so a server never connects to one unless asked. A
 * policy without remote clients turns it off: the policy applies when the server starts, so a host
 * registered before then stays registered but never opens its control socket.
 */
export const layerWithPolicy = Layer.effectDiscard(
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    if (!ManagedLimits.allowsRemoteClients(yield* ManagedPolicy.ManagedPolicy)) {
      if (yield* Effect.promise(() => hasRelayConfig(config.stateDir))) {
        yield* Effect.logInfo(
          "The managed policy does not allow remote clients; the relay is off.",
        );
      }
      return;
    }
    const server = yield* HttpServer.HttpServer;
    const address = server.address;
    if (typeof address === "string" || !("port" in address)) return;
    const target = { host: loopbackUrlHostForAddress(address), port: address.port };
    // Parked until activation, so a standby server does not take over the relay's control socket.
    yield* ServerActivation.forkParked(
      Effect.gen(function* () {
        const runFork = Effect.runForkWith(yield* Effect.context<never>());
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            startRelayHost({
              stateDir: config.stateDir,
              target,
              log: (level, message, fields) =>
                void runFork(
                  level === "info"
                    ? Effect.logInfo(message, fields ?? {})
                    : Effect.logWarning(message, fields ?? {}),
                ),
            }),
          ),
          (host) => Effect.promise(() => host.stop()),
        );
        return yield* Effect.never;
      }),
    );
  }),
);

export const layer = layerWithPolicy.pipe(Layer.provide(ManagedPolicy.layer));
