import { createRelayRouter, type RelayRouter } from "@t3tools/relay-session/deviceRouter";
import type { RelayRouterOptions, StoredRelayRoute } from "@t3tools/relay-session/deviceRouter";
import {
  readRelayRouteFromUrl,
  relayBaseUrl,
  relayHostLabel,
  relayHostLabelOfUrl,
} from "@t3tools/relay-session/route";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Socket from "effect/socket/Socket";

import type { ConnectionAttemptError } from "../connection/model.ts";
import { RelayRouteKeys } from "../platform/capabilities.ts";

/** Where a client keeps the routes of hosts it reaches through the relay; all of it is secret. */
export interface RelayRouteStore {
  readonly load: (hostLabel: string) => Promise<StoredRelayRoute | null>;
  readonly save: (hostLabel: string, stored: StoredRelayRoute) => Promise<void>;
  /** Drops the spent pairing code, keeping the key it paired. */
  readonly markPaired: (hostLabel: string) => Promise<void>;
  readonly remove: (hostLabel: string) => Promise<void>;
}

export interface RelaySessionTransportOptions extends Pick<
  RelayRouterOptions,
  "connect" | "randomBytes" | "onOpened" | "onRefused" | "tunnel"
> {
  readonly store: RelayRouteStore;
}

/**
 * A client's relay transport: requests for relay addresses (see relayBaseUrl) go through one
 * end-to-end encrypted tunnel per host, every other request through the platform's own.
 */
export interface RelaySessionTransport {
  readonly router: RelayRouter;
  readonly store: RelayRouteStore;
  readonly fetch: (fallback: typeof globalThis.fetch) => typeof globalThis.fetch;
  /** Wraps the client's WebSocket constructor so relay addresses go through the relay tunnel. */
  readonly withWebSockets: <E, R>(
    base: Layer.Layer<Socket.WebSocketConstructor, E, R>,
  ) => Layer.Layer<Socket.WebSocketConstructor, E, R>;
}

export const makeRelaySessionTransport = (
  options: RelaySessionTransportOptions,
): RelaySessionTransport => {
  const { store, ...routerOptions } = options;
  const router = createRelayRouter({
    ...routerOptions,
    load: (label) => store.load(label),
    onPaired: (label) => store.markPaired(label),
  });
  return {
    router,
    store,
    fetch: (fallback) => router.fetch(fallback),
    withWebSockets: (base) =>
      Layer.effect(
        Socket.WebSocketConstructor,
        Effect.gen(function* () {
          const open = yield* Socket.WebSocketConstructor;
          const route = router.webSocket<Socket.WebSocketLike>((url, protocols) =>
            open(url, protocols),
          );
          return (url, socketOptions) =>
            socketOptions !== undefined &&
            typeof socketOptions !== "string" &&
            !Array.isArray(socketOptions)
              ? open(url, socketOptions)
              : route(url, socketOptions);
        }),
      ).pipe(Layer.provide(base)),
  };
};

/** The RelayRouteKeys capability over a client's relay transport. */
export const makeRelayRouteKeys = (input: {
  readonly transport: RelaySessionTransport;
  /** This device's new static secret key for a host: 32 random bytes. */
  readonly newSecretKey: () => Uint8Array;
  readonly saveFailed: () => ConnectionAttemptError;
  /** The keys for a host were saved or removed, so an earlier refusal no longer holds. */
  readonly onChanged?: (hostLabel: string) => void;
}) =>
  RelayRouteKeys.of({
    saveFromPairingUrl: Effect.fn("RelayRouteKeys.saveFromPairingUrl")(
      function* (pairingUrl, pairingCode) {
        const route = readRelayRouteFromUrl(pairingUrl);
        const label = route === null ? null : relayHostLabel(route.hostId);
        if (route === null || label === null) return Option.none<string>();
        // A new link brings a new device token and code, so the key is made fresh with them.
        const deviceSecretKey = input.newSecretKey();
        yield* Effect.tryPromise({
          try: () => input.transport.store.save(label, { route, deviceSecretKey, pairingCode }),
          catch: input.saveFailed,
        });
        input.transport.router.forget(label);
        input.onChanged?.(label);
        return Option.some(relayBaseUrl(route));
      },
    ),
    saveAccountRoute: Effect.fn("RelayRouteKeys.saveAccountRoute")(function* (route) {
      const label = relayHostLabel(route.hostId);
      if (label === null) return yield* input.saveFailed();
      const saved = yield* Effect.tryPromise({
        try: () => input.transport.store.load(label),
        catch: input.saveFailed,
      });
      const sameDevice =
        saved !== null &&
        saved.pairingCode === undefined &&
        saved.route.hostKey === route.hostKey &&
        saved.route.deviceToken === route.deviceToken;
      if (sameDevice && saved.route.relayUrl === route.relayUrl) return relayBaseUrl(route);
      const deviceSecretKey = sameDevice ? saved.deviceSecretKey : input.newSecretKey();
      yield* Effect.tryPromise({
        try: () => input.transport.store.save(label, { route, deviceSecretKey }),
        catch: input.saveFailed,
      });
      input.transport.router.forget(label);
      input.onChanged?.(label);
      return relayBaseUrl(route);
    }),
    remove: Effect.fn("RelayRouteKeys.remove")(function* (httpBaseUrl) {
      const label = relayHostLabelOfUrl(httpBaseUrl);
      if (label === null) return;
      input.transport.router.forget(label);
      yield* Effect.promise(() => input.transport.store.remove(label).catch(() => undefined));
      input.onChanged?.(label);
    }),
  });
