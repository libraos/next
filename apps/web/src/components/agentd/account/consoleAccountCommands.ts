import {
  type AccountComputer,
  accountComputersChanges,
  forgetAccountComputersWhenSignedOut,
  recheckRefusedSession,
  signOutConsoleAccount,
} from "@t3tools/client-runtime/account";
import { Discovery, ManagedRelay } from "@t3tools/client-runtime/relay";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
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

/**
 * Mounted for the app's lifetime: a session that ends anywhere takes its computers with it, and one
 * the relay refuses is checked with Console instead of showing the refusal for good.
 */
export const accountSessionEndsAtom = connectionAtomRuntime.atom(
  Effect.promise(() => consoleAccount).pipe(
    Effect.flatMap((current) =>
      Effect.all([forgetAccountComputersWhenSignedOut(current), recheckRefusedSession(current)], {
        concurrency: "unbounded",
        discard: true,
      }),
    ),
  ),
);

export const refreshAccountComputers = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:libraos-account:refresh",
  concurrency: { mode: "singleFlight", key: () => "account" },
  execute: () =>
    Discovery.RelayEnvironmentDiscovery.pipe(Effect.flatMap((discovery) => discovery.refresh)),
});

/** Read the current list with the account that registered the workspace. */
export const readWorkspaceAccountComputers = createRuntimeCommand(connectionAtomRuntime, {
  label: "web:libraos-account:read-workspace-computers",
  execute: Effect.fn("ConsoleAccount.readWorkspaceComputers")(function* ({
    id,
    consoleUrl,
  }: {
    readonly id: string;
    readonly consoleUrl: string;
  }) {
    const account = yield* Effect.promise(() => consoleAccount);
    const relay = yield* ManagedRelay.ManagedRelayClient;
    const before = yield* SubscriptionRef.get(account.state);
    if (
      account.consoleUrl !== consoleUrl ||
      relay.relayUrl !== consoleUrl ||
      before._tag !== "SignedIn" ||
      before.accountId !== id
    )
      return null;
    const clerkToken = yield* account.accessToken;
    if ((yield* SubscriptionRef.get(account.state)) !== before) return null;
    const environments = yield* relay
      .listEnvironments({ clerkToken })
      .pipe(Effect.timeout("20 seconds"));
    return (yield* SubscriptionRef.get(account.state)) === before ? environments : null;
  }),
});

export type { AccountComputer };

export const accountComputersAtom = connectionAtomRuntime.atom(accountComputersChanges);
