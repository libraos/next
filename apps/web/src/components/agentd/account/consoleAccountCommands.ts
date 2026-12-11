import {
  forgetAccountComputersWhenSignedOut,
  signOutConsoleAccount,
} from "@t3tools/client-runtime/account";
import { ConnectionOnboarding } from "@t3tools/client-runtime/connection";
import { Discovery } from "@t3tools/client-runtime/relay";
import {
  accountDevicesFromDiscovery,
  type DeviceUnavailableReason,
} from "@t3tools/client-runtime/state/all-devices";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { consoleAccount } from "./consoleAccount";

export const startConsoleSignIn = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:libraos-account:sign-in",
  concurrency: { mode: "singleFlight", key: () => "account" },
  execute: () =>
    Effect.promise(() => consoleAccount).pipe(Effect.flatMap((account) => account.startSignIn)),
});

export const cancelConsoleSignIn = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:libraos-account:cancel-sign-in",
  execute: () =>
    Effect.promise(() => consoleAccount).pipe(Effect.flatMap((account) => account.cancelSignIn)),
});

export const signOutOfConsole = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:libraos-account:sign-out",
  concurrency: { mode: "singleFlight", key: () => "account" },
  execute: () => Effect.promise(() => consoleAccount).pipe(Effect.flatMap(signOutConsoleAccount)),
});

/** Mounted for the app's lifetime: a session that ends anywhere takes its computers with it. */
export const accountSessionEndsAtom = connectionAtomRuntime.atom(
  Effect.promise(() => consoleAccount).pipe(Effect.flatMap(forgetAccountComputersWhenSignedOut)),
);

export const refreshAccountComputers = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:libraos-account:refresh",
  concurrency: { mode: "singleFlight", key: () => "account" },
  execute: () =>
    Discovery.RelayEnvironmentDiscovery.pipe(Effect.flatMap((discovery) => discovery.refresh)),
});

export interface AccountComputer {
  readonly environmentId: string;
  readonly name: string;
  readonly online: boolean;
  readonly unavailableReason?: DeviceUnavailableReason | undefined;
}

/** The account's computers, with the ones waiting for their owner's approval marked. */
export const accountComputersAtom = connectionAtomRuntime.atom(
  Stream.unwrap(
    Effect.gen(function* () {
      const discovery = yield* Discovery.RelayEnvironmentDiscovery;
      const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
      return Stream.zipLatest(
        SubscriptionRef.changes(discovery.state),
        SubscriptionRef.changes(onboarding.accountWaiting),
      ).pipe(
        Stream.map(([state, waiting]): ReadonlyArray<AccountComputer> =>
          accountDevicesFromDiscovery(state).map((device) =>
            waiting.has(device.environmentId)
              ? { ...device, online: false, unavailableReason: "pending-approval" as const }
              : device,
          ),
        ),
      );
    }),
  ),
);
