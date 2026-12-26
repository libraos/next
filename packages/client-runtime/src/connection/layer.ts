import type { EnvironmentId } from "@t3tools/contracts";
import type { RelayEnvironmentStatusResponse } from "@t3tools/contracts/relay";
import { HOSTED_RELAY_ENABLED } from "@t3tools/shared/hostedRelay";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { RelayConnectionRegistration } from "./catalog.ts";
import { orchestrationProtocolCompatibilityError } from "./compatibility.ts";
import { type ConnectionAttemptError, RelayConnectionTarget } from "./model.ts";

import * as ConnectionResolver from "./resolver.ts";
import * as ConnectionDriver from "./driver.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as ConnectionOnboarding from "./onboarding.ts";
import { connectionRoutes, hasRelayRoute, isRelayLearnedRoute } from "./routes.ts";
import type { ConnectionPersistenceError } from "../platform/persistence.ts";
import * as PlatformConnectionSource from "../platform/source.ts";
import * as RelayEnvironmentDiscovery from "../relay/discovery.ts";
import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import { pairAccountEnvironment } from "../account/accountConnections.ts";

const watchDiscoveredCompatibility = Effect.fn("connection.watchDiscoveredCompatibility")(
  function* () {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const discovery = yield* RelayEnvironmentDiscovery.RelayEnvironmentDiscovery;
    const seenChecks = new Map<string, RelayEnvironmentStatusResponse>();
    yield* Stream.merge(
      SubscriptionRef.changes(discovery.state),
      SubscriptionRef.changes(registry.entries),
    ).pipe(
      Stream.runForEach(() =>
        Effect.gen(function* () {
          const current = yield* SubscriptionRef.get(discovery.state);
          if (!current.refreshing) {
            for (const environmentId of seenChecks.keys()) {
              if (!current.environments.has(environmentId)) seenChecks.delete(environmentId);
            }
          }
          const registered = yield* SubscriptionRef.get(registry.entries);
          for (const entry of current.environments.values()) {
            const status = Option.getOrNull(entry.status);
            const descriptor = status?.descriptor;
            if (status === null || descriptor === undefined) continue;
            const environmentId = entry.environment.environmentId;
            // A route learned through hosted relay is another address for the relay host.
            // An independently saved route can reach a different server with the same
            // environment id, such as a preview app that shares the home directory.
            const saved = registered.get(environmentId);
            if (saved === undefined || !hasRelayRoute(saved)) continue;
            const independentRoutes = connectionRoutes(saved).filter(
              (route) => !isRelayLearnedRoute(route),
            );
            if (independentRoutes.length !== 1) continue;
            const previous = seenChecks.get(environmentId);
            const fresh =
              previous?.checkedAt !== status.checkedAt ||
              (previous.descriptor?.orchestrationProtocolVersion ?? 1) !==
                (descriptor.orchestrationProtocolVersion ?? 1) ||
              previous.descriptor?.serverVersion !== descriptor.serverVersion;
            const error = orchestrationProtocolCompatibilityError(descriptor);
            // A replayed health result must not clear a newer socket rejection.
            if (error !== null || fresh) yield* registry.setCompatibility(environmentId, error);
            seenChecks.set(environmentId, status);
          }
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning("Could not apply discovered environment compatibility.", { error }),
          ),
        ),
      ),
    );
  },
);

/**
 * Cuts a hosted relay environment's retry backoff short once a fresh discovery health check
 * confirms the host is online again, such as when the user refocuses the app.
 */
const wakeBackedOffDiscoveredEnvironments = Effect.fn(
  "connection.wakeBackedOffDiscoveredEnvironments",
)(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const discovery = yield* RelayEnvironmentDiscovery.RelayEnvironmentDiscovery;
  const seenOnlineChecks = new Map<string, string>();
  yield* SubscriptionRef.changes(discovery.state).pipe(
    Stream.runForEach((current) =>
      Effect.gen(function* () {
        if (!current.refreshing) {
          for (const environmentId of seenOnlineChecks.keys()) {
            if (!current.environments.has(environmentId)) seenOnlineChecks.delete(environmentId);
          }
        }
        const registered = yield* SubscriptionRef.get(registry.entries);
        for (const entry of current.environments.values()) {
          const environmentId = entry.environment.environmentId;
          const status = Option.getOrNull(entry.status);
          if (entry.availability !== "online" || status === null) continue;
          if (seenOnlineChecks.get(environmentId) === status.checkedAt) continue;
          seenOnlineChecks.set(environmentId, status.checkedAt);
          const saved = registered.get(environmentId);
          if (saved === undefined || !saved.enabled || !hasRelayRoute(saved)) continue;
          if (
            status.descriptor !== undefined &&
            orchestrationProtocolCompatibilityError(status.descriptor) !== null
          ) {
            continue;
          }
          const connectionState = yield* registry.state(environmentId).pipe(
            Effect.catchTags({
              EnvironmentNotRegisteredError: () => Effect.undefined,
            }),
          );
          if (connectionState?.phase === "backoff") {
            yield* registry.retryNow(environmentId);
          }
        }
      }),
    ),
  );
});

/**
<<<<<<< HEAD
 * Saves every compatible environment the hosted relay account lists, so a signed-in client
 * connects to all of them. A listing saves only in the relay generation it started in, so a
 * listing still in memory does not undo the sign-out cleanup.
=======
 * Saves every compatible environment the T3 Connect account lists, so a signed-in client
 * connects to all of them. Each state carries the relay generation captured when its refresh
 * started, so a listing queued across sign-out cannot re-adopt old environments.
>>>>>>> upstream/main
 */
const adoptDiscoveredEnvironments = Effect.fn("connection.adoptDiscoveredEnvironments")(
  function* (options?: {
    readonly pair?: (input: {
      readonly environmentId: EnvironmentId;
      readonly adopt: number;
    }) => Effect.Effect<unknown, ConnectionAttemptError | ConnectionPersistenceError>;
  }) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const discovery = yield* RelayEnvironmentDiscovery.RelayEnvironmentDiscovery;
    let asked = false;
    // One pairing attempt per computer and listing; the next listing tries a refused one again.
    const attempted = new Set<string>();
    const scope = yield* Effect.scope;
    yield* SubscriptionRef.changes(discovery.state).pipe(
      Stream.runForEach(
        Effect.fnUntraced(function* (current) {
          if (!asked) {
            // The first state replays what discovery holds. Discovery lists only on request, and
            // nothing else asks before a settings page opens, so ask once this subscription is live.
            asked = true;
            yield* discovery.refresh.pipe(Effect.forkIn(scope));
<<<<<<< HEAD
          } else if (!current.listed && current.refreshing) {
            // Only a refresh that starts. A reset or an offline update is not a new listing.
            listingGeneration = yield* registry.relayGeneration;
            attempted.clear();
=======
            return;
>>>>>>> upstream/main
          }
          const generation = current.relayGeneration;
          if (!current.listed || generation === undefined) return;
          const saved = yield* SubscriptionRef.get(registry.entries);
          for (const { environment, availability, status } of current.environments.values()) {
            const environmentId = environment.environmentId;
            // A machine saved over another route gets no hosted relay route. An incompatible host
            // is saved when a later health check accepts it.
            const descriptor = Option.getOrUndefined(status)?.descriptor;
            if (
              saved.has(environmentId) ||
              availability === "checking" ||
              (descriptor !== undefined &&
                orchestrationProtocolCompatibilityError(descriptor) !== null)
            ) {
              continue;
            }
            if (options?.pair !== undefined) {
              // A sleeping computer is paired once a later listing finds it online.
              if (availability !== "online" || attempted.has(environmentId)) continue;
              attempted.add(environmentId);
              yield* options.pair({ environmentId, adopt: generation }).pipe(
                Effect.catch((error) =>
                  Effect.logWarning("Could not open a computer the account lists.", {
                    environmentId,
                    error,
                  }),
                ),
              );
              continue;
            }
            yield* registry
              .register(
                new RelayConnectionRegistration({
                  target: new RelayConnectionTarget({ environmentId, label: environment.label }),
                }),
                { adopt: generation },
              )
              .pipe(
                Effect.catch((error) =>
                  Effect.logWarning("Could not save a discovered hosted relay environment.", {
                    environmentId,
                    error,
                  }),
                ),
              );
          }
        }),
      ),
    );
  },
);

/** Startup adoption. Off with the hosted relay: this build asks no hosted relay account for machines. */
export const startDiscoveredEnvironmentAdoption = (enabled: boolean = HOSTED_RELAY_ENABLED) =>
  enabled ? adoptDiscoveredEnvironments() : Effect.void;

/** With a LibraOS Console configured, the signed-in account's computers are paired through it. */
const adoptAccountEnvironments = Effect.fn("connection.adoptAccountEnvironments")(function* () {
  const context =
    yield* Effect.context<Effect.Services<ReturnType<typeof pairAccountEnvironment>>>();
  return yield* adoptDiscoveredEnvironments({
    pair: (input) => pairAccountEnvironment(input).pipe(Effect.provide(context)),
  });
});

export type ConnectionLayerOptions = RpcSession.RpcSessionOptions &
  RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorizationOptions & {
    readonly routeOrder?: ConnectionDriver.RouteOrder;
    /** A LibraOS Console is configured: adopt the signed-in account's computers through it. */
    readonly accountPairing?: boolean;
  };

export function layerWithOptions(options: ConnectionLayerOptions) {
  const layerDriver = ConnectionDriver.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        ConnectionResolver.layer,
        RpcSession.layer(options),
        Layer.succeed(ConnectionDriver.ConnectionRouteOrder, options.routeOrder ?? "responsive"),
      ),
    ),
  );
  const layerRegistry = EnvironmentRegistry.layer.pipe(Layer.provide(layerDriver));
  const layerOnboarding = ConnectionOnboarding.layer.pipe(Layer.provide(layerRegistry));
  const layerDiscovery = Layer.effect(
    RelayEnvironmentDiscovery.RelayEnvironmentDiscovery,
    Effect.gen(function* () {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      return yield* RelayEnvironmentDiscovery.make({
        readRelayGeneration: registry.relayGeneration,
      });
    }),
  ).pipe(Layer.provide(layerRegistry));
  const layerConnectionServices = Layer.mergeAll(
    layerRegistry,
    layerDiscovery,
    layerOnboarding,
    ConnectionResolver.layer,
  );
  const layerConnectionStartup = Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
      const platformSource = yield* PlatformConnectionSource.PlatformConnectionSource;
      yield* watchDiscoveredCompatibility().pipe(Effect.forkScoped);
      yield* registry.start;
      if (HOSTED_RELAY_ENABLED || options.accountPairing) {
        yield* wakeBackedOffDiscoveredEnvironments().pipe(Effect.forkScoped);
      }
      // Platform environments are applied first, or this machine's own environment, which the
      // account also lists, would be saved as a hosted relay one. An empty scan is a local backend
      // that has not answered yet. The wait is bounded so a dead one does not block the rest.
      const platformApplied = yield* Deferred.make<void>();
      const markPlatformApplied = Deferred.succeed(platformApplied, undefined);
      yield* platformSource.registrations.pipe(
        Stream.runForEach((registrations) =>
          registry
            .reconcilePlatform(registrations)
            .pipe(Effect.andThen(registrations.length > 0 ? markPlatformApplied : Effect.void)),
        ),
        Effect.ensuring(markPlatformApplied),
        Effect.forkScoped,
      );
      yield* Deferred.await(platformApplied).pipe(
        Effect.timeoutOption("10 seconds"),
        Effect.andThen(
          options.accountPairing === true
            ? adoptAccountEnvironments()
            : startDiscoveredEnvironmentAdoption(),
        ),
        Effect.forkScoped,
      );
    }).pipe(Effect.withSpan("clientRuntime.connection.application.start")),
  );
  const layerServerConfigSubscription = Layer.succeed(RpcSession.ServerConfigSubscription, options);
  return layerConnectionStartup.pipe(
    Layer.provideMerge(layerConnectionServices),
    Layer.provideMerge(layerServerConfigSubscription),
    Layer.provideMerge(
      RemoteEnvironmentAuthorization.layerWithOptions(
        options.directWebSocketHeaders === true ? { directWebSocketHeaders: true } : {},
      ),
    ),
  );
}

export const layer = layerWithOptions({});
