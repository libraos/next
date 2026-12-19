import type { StoredRelayRoute } from "@t3tools/relay-session/deviceRouter";
import { relayBaseUrl, setRelayRouteOnUrl } from "@t3tools/relay-session/route";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { ConnectionTransientError } from "../connection/model.ts";
import {
  makeRelayRouteKeys,
  makeRelaySessionTransport,
  type RelayRouteStore,
} from "./relaySessionTransport.ts";

const ROUTE = {
  relayUrl: "https://relay.example.test",
  hostId: "0123456789abcdef0123456789abcdef",
  hostKey: "A".repeat(43),
  deviceToken: "cgrd-device-token",
};
const LINK = setRelayRouteOnUrl("https://next.example.test/pair#token=one-time", ROUTE);

const memoryStore = () => {
  const routes = new Map<string, StoredRelayRoute>();
  const store: RelayRouteStore = {
    load: async (label) => routes.get(label) ?? null,
    save: async (label, stored) => void routes.set(label, stored),
    markPaired: async () => undefined,
    remove: async (label) => void routes.delete(label),
  };
  return { routes, store };
};

const makeKeys = (store: RelayRouteStore, changed: Array<string> = []) =>
  makeRelayRouteKeys({
    transport: makeRelaySessionTransport({
      store,
      connect: () => {
        throw new Error("no relay in this test");
      },
      randomBytes: (length) => new Uint8Array(length),
    }),
    newSecretKey: () => new Uint8Array(32).fill(9),
    saveFailed: () =>
      new ConnectionTransientError({ reason: "remote-unavailable", detail: "save failed" }),
    onChanged: (label) => changed.push(label),
  });

describe("makeRelayRouteKeys", () => {
  it.effect("saves a fresh key with the link's route and code, and returns the relay address", () =>
    Effect.gen(function* () {
      const { routes, store } = memoryStore();
      const changed: Array<string> = [];
      const address = yield* makeKeys(store, changed).saveFromPairingUrl(LINK, "one-time");
      expect(address).toEqual(Option.some(relayBaseUrl(ROUTE)));
      expect([...routes.values()]).toEqual([
        { route: ROUTE, deviceSecretKey: new Uint8Array(32).fill(9), pairingCode: "one-time" },
      ]);
      expect(changed).toEqual([...routes.keys()]);
    }),
  );

  it.effect("ignores a link without a relay route", () =>
    Effect.gen(function* () {
      const { routes, store } = memoryStore();
      const address = yield* makeKeys(store).saveFromPairingUrl(
        "https://next.example.test/pair#token=one-time",
        "one-time",
      );
      expect(address).toEqual(Option.none());
      expect(routes.size).toBe(0);
    }),
  );

  it.effect("fails with the platform's error when the keys cannot be saved", () =>
    Effect.gen(function* () {
      const { store } = memoryStore();
      const failing = { ...store, save: () => Promise.reject(new Error("quota")) };
      const error = yield* Effect.flip(makeKeys(failing).saveFromPairingUrl(LINK, "one-time"));
      expect(error).toMatchObject({ _tag: "ConnectionTransientError", detail: "save failed" });
    }),
  );

  it.effect("removes the keys behind a relay address", () =>
    Effect.gen(function* () {
      const { routes, store } = memoryStore();
      const keys = makeKeys(store);
      const address = yield* keys.saveFromPairingUrl(LINK, "one-time");
      yield* keys.remove(Option.getOrThrow(address));
      expect(routes.size).toBe(0);
      yield* keys.remove("https://next.example.test/");
    }),
  );

  it.effect("saves an account route with no code and keeps its key while the token stays", () =>
    Effect.gen(function* () {
      const { routes, store } = memoryStore();
      let made = 0;
      const keys = makeRelayRouteKeys({
        transport: makeRelaySessionTransport({
          store,
          connect: () => {
            throw new Error("no relay in this test");
          },
          randomBytes: (length) => new Uint8Array(length),
        }),
        newSecretKey: () => new Uint8Array(32).fill(++made),
        saveFailed: () =>
          new ConnectionTransientError({ reason: "remote-unavailable", detail: "save failed" }),
      });
      expect(yield* keys.saveAccountRoute(ROUTE)).toBe(relayBaseUrl(ROUTE));
      yield* keys.saveAccountRoute({ ...ROUTE, relayUrl: "https://relay2.example.test" });
      expect([...routes.values()]).toEqual([
        {
          route: { ...ROUTE, relayUrl: "https://relay2.example.test" },
          deviceSecretKey: new Uint8Array(32).fill(1),
        },
      ]);
      yield* keys.saveAccountRoute({ ...ROUTE, deviceToken: "another-device-token" });
      expect([...routes.values()][0]?.deviceSecretKey).toEqual(new Uint8Array(32).fill(2));
    }),
  );
});
