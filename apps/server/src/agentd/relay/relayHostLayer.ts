import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpServer from "effect/http/HttpServer";

import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../../config.ts";
import { DirectEndpoints } from "../../environment/DirectEndpoints.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import * as ServerActivation from "../../serverActivation.ts";
import { loopbackUrlHostForAddress } from "../../startupAccess.ts";
import { type RelayAccountSession, startRelayHost } from "./relayHost.ts";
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
    // Optional so the relay host runs in tests without them; the server always provides both.
    const auth = yield* Effect.serviceOption(EnvironmentAuth);
    const endpoints = yield* Effect.serviceOption(DirectEndpoints);
    const accountSession = Effect.fn("RelayHost.accountSession")(function* (label: string) {
      if (Option.isNone(auth)) return yield* Effect.die(new Error("No sign-in service."));
      const issued = yield* auth.value.issuePairingCredential({
        label: label === "" ? "Phone" : label,
      });
      const directEndpoints = Option.isNone(endpoints)
        ? []
        : yield* endpoints.value.resolveAvailable();
      return {
        credential: issued.credential,
        expiresAt: DateTime.formatIso(issued.expiresAt),
        directEndpoints: directEndpoints.map(({ kind, httpBaseUrl }) => ({ kind, httpBaseUrl })),
      } satisfies RelayAccountSession;
    });
    // Parked until activation, so a standby server does not take over the relay's control socket.
    yield* ServerActivation.forkParked(
      Effect.gen(function* () {
        const context = yield* Effect.context<never>();
        const runFork = Effect.runForkWith(context);
        const runPromise = Effect.runPromiseWith(context);
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            startRelayHost({
              stateDir: config.stateDir,
              target,
              issueAccountSession: (device) => runPromise(accountSession(device.label)),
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
