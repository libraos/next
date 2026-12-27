import { Persistence } from "@t3tools/client-runtime/platform";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  clearOutbox: vi.fn<(environmentId: string) => Promise<void>>(),
  clearDrafts: vi.fn<(environmentId: string) => Promise<void>>(),
  clearComposerErrors: vi.fn(),
  clearTriageOutbox: vi.fn<(environmentId: EnvironmentId) => void>(),
}));

vi.mock("../state/thread-outbox-removal", () => ({
  clearThreadOutboxEnvironment: harness.clearOutbox,
}));
vi.mock("../state/use-composer-drafts", () => ({
  clearComposerDraftsEnvironment: harness.clearDrafts,
}));
vi.mock("../state/thread-composer-error", () => ({
  clearThreadComposerErrorsForEnvironment: harness.clearComposerErrors,
}));
vi.mock("../state/thread-triage-outbox-storage", () => ({
  mobileThreadTriageOutboxStore: {
    clearEnvironment: (environmentId: EnvironmentId) =>
      Effect.sync(() => harness.clearTriageOutbox(environmentId)),
  },
}));

import * as EnvironmentOwnedDataCleanup from "./environment-owned-data-cleanup";

const ENVIRONMENT_ID = EnvironmentId.make("environment-1");

describe("EnvironmentOwnedDataCleanup", () => {
  it.effect("waits for the other clears and logs a bounded warning when one rejects", () => {
    const log = vi.fn();
    return Effect.gen(function* () {
      const warned = yield* Deferred.make<void>();
      const logger = Logger.make(({ logLevel, message }) => {
        log(logLevel, message);
        Deferred.doneUnsafe(warned, Effect.void);
      });
      const drafts = Promise.withResolvers<void>();
      let draftsCleared = false;
      const stack = "    at clearOutbox (outbox.ts:1:1)";
      const error = new Error("Some queued messages could not be read.");
      error.stack = `${error}\n${stack}`;
      harness.clearOutbox.mockRejectedValue(error);
      harness.clearDrafts.mockImplementation(() =>
        drafts.promise.then(() => {
          draftsCleared = true;
        }),
      );

      const cleanup = yield* Persistence.EnvironmentOwnedDataCleanup;
      const clearing = yield* cleanup.clear(ENVIRONMENT_ID).pipe(
        Effect.tap(() => Effect.sync(() => expect(draftsCleared).toBe(true))),
        Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
        Effect.forkChild({ startImmediately: true }),
      );
      yield* Effect.sleep("2 seconds").pipe(
        Effect.andThen(Effect.sync(drafts.resolve)),
        Effect.forkChild({ startImmediately: true }),
      );

      yield* Deferred.await(warned);
      expect(log).toHaveBeenCalledTimes(1);
      expect(draftsCleared).toBe(false);
      expect(clearing.pollUnsafe()).toBeUndefined();

      yield* TestClock.adjust("2 seconds");
      yield* Fiber.join(clearing);
      expect(harness.clearComposerErrors).toHaveBeenCalledExactlyOnceWith(ENVIRONMENT_ID);
      expect(harness.clearTriageOutbox).toHaveBeenCalledExactlyOnceWith(ENVIRONMENT_ID);
      expect(log).toHaveBeenCalledExactlyOnceWith("Warn", [
        "Could not clear mobile environment-owned data.",
        {
          environmentId: ENVIRONMENT_ID,
          operation: "outbox",
          errorType: "error",
          errorName: "Error",
          stack,
        },
      ]);
    }).pipe(Effect.provide(EnvironmentOwnedDataCleanup.layer));
  });
});
