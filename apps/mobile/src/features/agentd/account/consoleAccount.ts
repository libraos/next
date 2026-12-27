/**
 * This phone's LibraOS account session. Signed in, the app lists the person's computers and
 * registers for their notifications; the tokens stay in the keychain.
 */
import {
  type ConsoleAccount,
  type ConsoleAccountState,
  type ConsoleAccountStore,
  type ConsoleAccountTokens,
  makeConsoleAccount,
} from "@t3tools/client-runtime/account";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Atom from "effect/reactivity/Atom";
import * as SecureStore from "expo-secure-store";

import { runtime } from "../../../lib/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";
import {
  activateCloudRelayAccount,
  deactivateCloudRelayAccount,
} from "../../cloud/cloudAccountService";
import { libraosConsoleOrigin } from "./consoleOrigin";

const STORAGE_KEY = "libraos.account-session";
// Notifications register after a restart, before the phone is unlocked again.
const KEYCHAIN = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

const SavedTokens = Schema.Struct({
  accountId: Schema.String,
  email: Schema.String,
  workspace: Schema.String,
  accessToken: Schema.String,
  refreshToken: Schema.NullOr(Schema.String),
  expiresAtMillis: Schema.Number,
});
const decodeSaved = Schema.decodeUnknownOption(Schema.fromJsonString(SavedTokens));

// A keychain that cannot be read or written leaves the session in memory until the app closes.
const readSaved = () => SecureStore.getItemAsync(STORAGE_KEY, KEYCHAIN).catch(() => null);
const writeSaved = (tokens: ConsoleAccountTokens) =>
  SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(tokens), KEYCHAIN).catch(() => undefined);
const clearSaved = () => SecureStore.deleteItemAsync(STORAGE_KEY, KEYCHAIN).catch(() => undefined);

const store: ConsoleAccountStore = {
  load: Effect.promise(readSaved).pipe(
    Effect.map((saved) => (saved === null ? Option.none() : decodeSaved(saved))),
  ),
  save: (tokens) => Effect.promise(() => writeSaved(tokens)),
  clear: Effect.promise(clearSaved),
};

export const consoleAccountStateAtom = Atom.make<ConsoleAccountState>({ _tag: "SignedOut" }).pipe(
  Atom.keepAlive,
  Atom.withLabel("libraos:account-session"),
);

let following: Promise<ConsoleAccount> | null = null;

const follow = (account: ConsoleAccount) => {
  // Null when signed out; a failed refresh rejects, so the caller tries again later.
  const readToken = () =>
    runtime.runPromise(
      account.accessToken.pipe(
        Effect.catchTags({ ConnectionBlockedError: () => Effect.succeed(null) }),
      ),
    );
  return SubscriptionRef.changes(account.state).pipe(
    Stream.tap((state) => Effect.sync(() => appAtomRegistry.set(consoleAccountStateAtom, state))),
    Stream.map((state) => (state._tag === "SignedIn" ? state.accountId : null)),
    Stream.changes,
    Stream.runForEach((accountId) =>
      Effect.sync(() => {
        if (accountId === null) deactivateCloudRelayAccount();
        else activateCloudRelayAccount(accountId, readToken);
      }),
    ),
    Effect.forkDetach,
  );
};

/** The session, read from the keychain once; discovery and notifications follow its sign-ins. */
export function followConsoleAccount(): Promise<ConsoleAccount> {
  following ??= runtime.runPromise(
    makeConsoleAccount({
      consoleUrl: libraosConsoleOrigin,
      clientId: "libraos-mobile",
      store,
    }).pipe(Effect.tap(follow)),
  );
  return following;
}
