import {
  type AccountComputer,
  accountComputersChanges,
  forgetAccountComputersWhenSignedOut,
  recheckRefusedSession,
  signOutConsoleAccount,
} from "@t3tools/client-runtime/account";
import { Discovery } from "@t3tools/client-runtime/relay";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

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

export type { AccountComputer };

export const accountComputersAtom = connectionAtomRuntime.atom(accountComputersChanges);
