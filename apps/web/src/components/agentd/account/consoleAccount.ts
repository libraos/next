/**
 * This browser's LibraOS account session: the person signs in once and the app lists the
 * computers they turned remote access on for. Kept apart from the commands that need the
 * connection runtime, which itself reads this session.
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

import { runtime } from "../../../lib/runtime";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { libraosConsoleOrigin } from "../libraosConsole";

const STORAGE_KEY = "libraos:account-session";

const SavedTokens = Schema.Struct({
  accountId: Schema.String,
  email: Schema.String,
  workspace: Schema.String,
  accessToken: Schema.String,
  refreshToken: Schema.NullOr(Schema.String),
  expiresAtMillis: Schema.Number,
});
const decodeSaved = Schema.decodeUnknownOption(Schema.fromJsonString(SavedTokens));

// Storage can be blocked; the session then lasts until the page closes.
const store: ConsoleAccountStore = {
  load: Effect.sync(() =>
    Option.flatMap(
      Option.liftThrowable(() => window.localStorage.getItem(STORAGE_KEY))(),
      (saved): Option.Option<ConsoleAccountTokens> =>
        saved === null ? Option.none() : decodeSaved(saved),
    ),
  ),
  save: (tokens) =>
    Effect.sync(() => {
      Option.liftThrowable(() =>
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tokens)),
      )();
    }),
  clear: Effect.sync(() => {
    Option.liftThrowable(() => window.localStorage.removeItem(STORAGE_KEY))();
  }),
};

export const consoleAccountStateAtom = Atom.make<ConsoleAccountState>({ _tag: "SignedOut" }).pipe(
  Atom.keepAlive,
  Atom.withLabel("libraos:account-session"),
);

export const consoleAccount: Promise<ConsoleAccount> = runtime.runPromise(
  makeConsoleAccount({ consoleUrl: libraosConsoleOrigin, clientId: "libraos-web", store }).pipe(
    Effect.tap((account) =>
      SubscriptionRef.changes(account.state).pipe(
        Stream.runForEach((state) =>
          Effect.sync(() => appAtomRegistry.set(consoleAccountStateAtom, state)),
        ),
        Effect.forkDetach,
      ),
    ),
  ),
);

/** Emits when the person signs in or out, not for each step of a sign-in. */
export const consoleAccountChanges = Stream.fromEffect(Effect.promise(() => consoleAccount)).pipe(
  Stream.flatMap((account) => SubscriptionRef.changes(account.state)),
  Stream.map((state) => (state._tag === "SignedIn" ? state.accountId : null)),
  Stream.changes,
  Stream.drop(1),
);
