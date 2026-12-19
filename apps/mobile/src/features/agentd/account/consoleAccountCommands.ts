import {
  type AccountDeleteAnswer,
  accountComputersChanges,
  deleteConsoleAccount,
  forgetAccountComputersWhenSignedOut,
  recheckRefusedSession,
  requestAccountDeleteCode,
  signOutConsoleAccount,
} from "@t3tools/client-runtime/account";
import { Discovery } from "@t3tools/client-runtime/relay";
import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { followConsoleAccount } from "./consoleAccount";

const account = Effect.promise(followConsoleAccount);
const oneAtATime = { mode: "singleFlight", key: () => "account" } as const;

export const startConsoleSignIn = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:libraos-account:sign-in",
  concurrency: oneAtATime,
  execute: () => account.pipe(Effect.flatMap((session) => session.startSignIn)),
});

export const cancelConsoleSignIn = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:libraos-account:cancel-sign-in",
  execute: () => account.pipe(Effect.flatMap((session) => session.cancelSignIn)),
});

export const signOutOfConsole = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:libraos-account:sign-out",
  concurrency: oneAtATime,
  execute: () => account.pipe(Effect.flatMap(signOutConsoleAccount)),
});

/**
 * Mounted for the app's lifetime: a session that ends anywhere takes its computers with it, and one
 * the relay refuses is checked with Console instead of showing the refusal for good.
 */
export const accountSessionEndsAtom = connectionAtomRuntime.atom(
  account.pipe(
    Effect.flatMap((current) =>
      Effect.all([forgetAccountComputersWhenSignedOut(current), recheckRefusedSession(current)], {
        concurrency: "unbounded",
        discard: true,
      }),
    ),
  ),
);

export const refreshAccountComputers = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:libraos-account:refresh",
  concurrency: oneAtATime,
  execute: () =>
    Discovery.RelayEnvironmentDiscovery.pipe(Effect.flatMap((discovery) => discovery.refresh)),
});

export const requestDeleteAccountCode = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:libraos-account:delete-code",
  concurrency: oneAtATime,
  execute: () => account.pipe(Effect.flatMap(requestAccountDeleteCode)),
});

/** Deletes the account, then signs this phone out: the Console has already ended its session. */
export const deleteAccount = createRuntimeCommand(connectionAtomRuntime, {
  label: "mobile:libraos-account:delete",
  concurrency: oneAtATime,
  execute: Effect.fn("mobile.deleteAccount")(function* (code: string) {
    const session = yield* account;
    const answer: AccountDeleteAnswer = yield* deleteConsoleAccount(session, code);
    if (answer._tag === "Deleted") yield* signOutConsoleAccount(session);
    return answer;
  }),
});

export const accountComputersAtom = connectionAtomRuntime.atom(accountComputersChanges);
