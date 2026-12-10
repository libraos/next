import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
}));

vi.mock("expo-secure-store", () => ({
  deleteItemAsync: vi.fn(),
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
}));

import { CONNECTION_CATALOG_KEY, LEGACY_CONNECTIONS_KEY, make } from "./catalog-store";
import * as MobileSecureStorage from "../persistence/mobile-secure-storage";

function makeStorage(initial: Readonly<Record<string, string>>) {
  const values = new Map(Object.entries(initial));
  const deleted: Array<string> = [];
  const storage = MobileSecureStorage.MobileSecureStorage.of({
    getItem: (key) => Effect.sync(() => values.get(key) ?? null),
    setItem: (key, value) =>
      Effect.sync(() => {
        values.set(key, value);
      }),
    removeItem: (key) =>
      Effect.sync(() => {
        deleted.push(key);
        values.delete(key);
      }),
  });
  return { deleted, storage, values };
}

describe("mobile connection catalog storage", () => {
  it.effect("falls back to valid legacy data when the current catalog is corrupt", () =>
    Effect.gen(function* () {
      const memory = makeStorage({
        [CONNECTION_CATALOG_KEY]: "{not-json",
        [LEGACY_CONNECTIONS_KEY]: JSON.stringify({
          connections: [
            {
              environmentId: "legacy-environment",
              environmentLabel: "Legacy",
              pairingUrl: "https://legacy.example.test/pair",
              displayUrl: "https://legacy.example.test",
              httpBaseUrl: "https://legacy.example.test",
              wsBaseUrl: "wss://legacy.example.test",
              bearerToken: "legacy-token",
              authenticationMethod: "bearer",
            },
          ],
        }),
      });
      const catalog = yield* make().pipe(
        Effect.provideService(MobileSecureStorage.MobileSecureStorage, memory.storage),
      );

      expect((yield* catalog.read).targets).toHaveLength(1);
      expect(memory.deleted).toEqual([CONNECTION_CATALOG_KEY, LEGACY_CONNECTIONS_KEY]);

      yield* catalog.update((document) => document);
      expect(memory.values.has(CONNECTION_CATALOG_KEY)).toBe(true);
      expect(memory.values.has(LEGACY_CONNECTIONS_KEY)).toBe(false);
    }),
  );

  it.effect("waits out a slow keychain read instead of reading no environments", () =>
    Effect.gen(function* () {
      // An iOS keychain read can take many seconds on a busy device; the catalog must not give up
      // and treat the saved environment and its credential as absent.
      const memory = makeStorage({
        [LEGACY_CONNECTIONS_KEY]: JSON.stringify({
          connections: [
            {
              environmentId: "slow-environment",
              environmentLabel: "Slow",
              pairingUrl: "https://slow.example.test/pair",
              displayUrl: "https://slow.example.test",
              httpBaseUrl: "https://slow.example.test",
              wsBaseUrl: "wss://slow.example.test",
              bearerToken: "slow-token",
              authenticationMethod: "bearer",
            },
          ],
        }),
      });
      const slowStorage = MobileSecureStorage.MobileSecureStorage.of({
        ...memory.storage,
        getItem: (key) =>
          Effect.sleep("30 seconds").pipe(Effect.andThen(memory.storage.getItem(key))),
      });
      const reading = yield* make().pipe(
        Effect.flatMap((catalog) => catalog.read),
        Effect.provideService(MobileSecureStorage.MobileSecureStorage, slowStorage),
        Effect.forkChild,
      );
      yield* TestClock.adjust("2 minutes");
      const document = yield* Fiber.join(reading);

      expect(document.targets).toHaveLength(1);
      expect(memory.deleted).toEqual([LEGACY_CONNECTIONS_KEY]);
    }),
  );
});
