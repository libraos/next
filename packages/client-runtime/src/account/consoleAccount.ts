/**
 * The person's LibraOS Console session on this device: device-flow sign-in, rotating refresh, and
 * the token the account's relay calls send (in place of the hosted relay's own sign-in).
 */
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SynchronizedRef from "effect/SynchronizedRef";
import type * as HttpClient from "effect/http/HttpClient";
import { msg } from "gt-i18n";

import { ConnectionBlockedError, ConnectionTransientError } from "../connection/model.ts";
import { translatableDetail } from "../errors/translatable.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import {
  CONSOLE_SLOW_DOWN_SECONDS,
  type ConsoleClientId,
  type ConsoleDeviceCode,
  type ConsoleTokenGrant,
  parseConsoleDeviceCode,
  pollConsoleDeviceToken,
  refreshConsoleToken,
  requestConsoleDeviceCode,
  signOutConsoleDevice,
} from "./consoleDeviceFlow.ts";

/** What a device keeps for its Console session; all of it but the email is secret. */
export interface ConsoleAccountTokens {
  /** Stable for one person: a team member and its owner differ. */
  readonly accountId: string;
  readonly email: string;
  readonly workspace: string;
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresAtMillis: number;
}

export interface ConsoleAccountStore {
  readonly load: Effect.Effect<Option.Option<ConsoleAccountTokens>>;
  readonly save: (tokens: ConsoleAccountTokens) => Effect.Effect<void>;
  readonly clear: Effect.Effect<void>;
}

export interface ConsoleSignInCode {
  readonly userCode: string;
  /** Opens Console's approval page with the code filled in. */
  readonly verificationUriComplete: string;
  readonly verificationUri: string;
  readonly expiresAtMillis: number;
}

/** Why the last sign-in or session ended; each client words it. */
export type ConsoleSignInEnd = "expired" | "denied" | "revoked" | "failed";

export type ConsoleAccountState =
  | { readonly _tag: "SignedOut"; readonly ended?: ConsoleSignInEnd }
  | { readonly _tag: "SigningIn"; readonly code: ConsoleSignInCode }
  | {
      readonly _tag: "SignedIn";
      readonly accountId: string;
      readonly email: string;
      readonly workspace: string;
    };

export interface ConsoleAccountOptions {
  readonly consoleUrl: string;
  readonly clientId: ConsoleClientId;
  readonly store: ConsoleAccountStore;
}

export interface ConsoleAccount {
  readonly consoleUrl: string;
  readonly state: SubscriptionRef.SubscriptionRef<ConsoleAccountState>;
  /** Asks Console for a code and waits for its approval in the background. */
  readonly startSignIn: Effect.Effect<ConsoleSignInCode, ConnectionTransientError>;
  readonly cancelSignIn: Effect.Effect<void>;
  /** A current access token, refreshed first when it is about to expire. */
  readonly accessToken: Effect.Effect<string, ConnectionBlockedError | ConnectionTransientError>;
  /**
   * The relay refused this device's access token before it expired (the account was deleted or
   * signed out elsewhere): trades the refresh token now, and signs out here if Console refuses it.
   * A token a recheck just got is not traded again.
   */
  readonly recheck: Effect.Effect<void>;
  /** Asks Console to end this device's session; best effort, the device forgets it regardless. */
  readonly endConsoleSession: Effect.Effect<void>;
  /** Forgets this device's session. See `signOutConsoleAccount` for what else goes with it. */
  readonly forget: Effect.Effect<void>;
}

// A token this close to expiry is refreshed first, so a request never carries a dying one.
const REFRESH_SKEW_MS = 60_000;

const consoleAccountId = (grant: Pick<ConsoleTokenGrant, "tenantId" | "email">) =>
  `${grant.tenantId}:${grant.email.toLowerCase()}`;

const signedInState = (tokens: ConsoleAccountTokens): ConsoleAccountState => ({
  _tag: "SignedIn",
  accountId: tokens.accountId,
  email: tokens.email,
  workspace: tokens.workspace,
});

const signInRequired = () =>
  new ConnectionBlockedError({
    reason: "authentication",
    ...translatableDetail(msg("Sign in to LibraOS to reach your computers.")),
  });

const consoleUnreachable = () =>
  new ConnectionTransientError({
    reason: "network",
    ...translatableDetail(msg("Could not reach LibraOS. Check your connection and try again.")),
  });

export const makeConsoleAccount = Effect.fn("ConsoleAccount.make")(function* (
  options: ConsoleAccountOptions,
) {
  const services = yield* Effect.context<HttpClient.HttpClient>();
  const saved = yield* options.store.load;
  const tokens = yield* SynchronizedRef.make(saved);
  const state = yield* SubscriptionRef.make<ConsoleAccountState>(
    Option.match(saved, {
      onNone: () => ({ _tag: "SignedOut" }),
      onSome: signedInState,
    }),
  );
  const waiting = yield* Ref.make<Option.Option<Fiber.Fiber<void>>>(Option.none());

  const remember = Effect.fn("ConsoleAccount.remember")(function* (grant: ConsoleTokenGrant) {
    const now = yield* Clock.currentTimeMillis;
    const next: ConsoleAccountTokens = {
      accountId: consoleAccountId(grant),
      email: grant.email,
      workspace: grant.workspace,
      accessToken: grant.accessToken,
      refreshToken: grant.refreshToken,
      expiresAtMillis: now + grant.expiresInSeconds * 1_000,
    };
    yield* options.store.save(next);
    return next;
  });

  const endSession = Effect.fn("ConsoleAccount.endSession")(function* (ended?: ConsoleSignInEnd) {
    yield* options.store.clear;
    yield* SubscriptionRef.set(
      state,
      ended === undefined ? { _tag: "SignedOut" } : { _tag: "SignedOut", ended },
    );
  });

  const waitForApproval = Effect.fn("ConsoleAccount.waitForApproval")(function* (
    code: ConsoleDeviceCode,
    expiresAtMillis: number,
  ) {
    let interval = code.intervalSeconds;
    while (true) {
      yield* Effect.sleep(Duration.seconds(interval));
      if ((yield* Clock.currentTimeMillis) >= expiresAtMillis) {
        return yield* SubscriptionRef.set(state, { _tag: "SignedOut", ended: "expired" });
      }
      const answer = yield* pollConsoleDeviceToken(
        options.consoleUrl,
        options.clientId,
        code.deviceCode,
      ).pipe(Effect.option);
      if (Option.isNone(answer)) continue;
      switch (answer.value._tag) {
        case "Pending":
        case "Unavailable":
          continue;
        case "SlowDown":
          interval += CONSOLE_SLOW_DOWN_SECONDS;
          continue;
        case "Ended":
          return yield* SubscriptionRef.set(state, {
            _tag: "SignedOut",
            ended: answer.value.reason,
          });
        case "Token": {
          const grant = answer.value.grant;
          const next = yield* remember(grant);
          yield* SynchronizedRef.set(tokens, Option.some(next));
          return yield* SubscriptionRef.set(state, signedInState(next));
        }
      }
    }
  });

  const cancelSignIn = Effect.gen(function* () {
    const fiber = yield* Ref.getAndSet(waiting, Option.none());
    if (Option.isSome(fiber)) yield* Fiber.interrupt(fiber.value);
    const current = yield* SubscriptionRef.get(state);
    if (current._tag === "SigningIn") yield* SubscriptionRef.set(state, { _tag: "SignedOut" });
  }).pipe(Effect.withSpan("ConsoleAccount.cancelSignIn"));

  const startSignIn = Effect.gen(function* () {
    yield* cancelSignIn;
    const answer = yield* requestConsoleDeviceCode(options.consoleUrl, options.clientId).pipe(
      Effect.mapError(consoleUnreachable),
    );
    const code =
      answer.status >= 200 && answer.status < 300
        ? parseConsoleDeviceCode(answer.body, options.consoleUrl)
        : null;
    if (code === null) {
      return yield* new ConnectionTransientError({
        reason: "remote-unavailable",
        ...translatableDetail(msg("LibraOS could not start a sign-in. Try again in a moment.")),
      });
    }
    const signInCode: ConsoleSignInCode = {
      userCode: code.userCode,
      verificationUri: code.verificationUri,
      verificationUriComplete: code.verificationUriComplete,
      expiresAtMillis: (yield* Clock.currentTimeMillis) + code.expiresInSeconds * 1_000,
    };
    yield* SubscriptionRef.set(state, { _tag: "SigningIn", code: signInCode });
    const fiber = yield* waitForApproval(code, signInCode.expiresAtMillis).pipe(
      Effect.ensuring(Ref.set(waiting, Option.none())),
      Effect.forkDetach,
    );
    yield* Ref.set(waiting, Option.some(fiber));
    return signInCode;
  }).pipe(Effect.provide(services), Effect.withSpan("ConsoleAccount.startSignIn"));

  const recheckedInto = yield* Ref.make<string | null>(null);

  const currentToken = (force: boolean) =>
    SynchronizedRef.modifyEffect(tokens, (held) =>
      Effect.gen(function* () {
        if (Option.isNone(held)) return yield* signInRequired();
        const now = yield* Clock.currentTimeMillis;
        if (!force && held.value.expiresAtMillis > now + REFRESH_SKEW_MS) {
          return [held.value.accessToken, held] as const;
        }
        // Another tab or window on this device may have traded the refresh token already, or signed
        // out; trading the spent one again would sign every one of them out.
        const current = yield* options.store.load;
        if (Option.isNone(current)) {
          yield* SubscriptionRef.set(state, { _tag: "SignedOut" });
          return [null, current] as const;
        }
        if (current.value.refreshToken !== held.value.refreshToken) {
          yield* SubscriptionRef.set(state, signedInState(current.value));
        }
        const traded = current.value.accessToken !== held.value.accessToken;
        if (force ? traded : current.value.expiresAtMillis > now + REFRESH_SKEW_MS) {
          return [current.value.accessToken, current] as const;
        }
        const refreshToken = current.value.refreshToken;
        if (refreshToken === null) {
          yield* endSession("expired");
          return [null, Option.none<ConsoleAccountTokens>()] as const;
        }
        const answer = yield* refreshConsoleToken(
          options.consoleUrl,
          options.clientId,
          refreshToken,
        ).pipe(Effect.mapError(consoleUnreachable));
        switch (answer._tag) {
          case "Token": {
            const next = yield* remember(answer.grant);
            if (force) yield* Ref.set(recheckedInto, next.accessToken);
            return [next.accessToken, Option.some(next)] as const;
          }
          case "Ended":
            // A spent or revoked refresh token cannot come back; the person signs in again.
            yield* endSession(answer.reason);
            return [null, Option.none<ConsoleAccountTokens>()] as const;
          default:
            return yield* consoleUnreachable();
        }
      }).pipe(
        // A trade cut off midway would leave this device holding the spent token.
        Effect.uninterruptible,
      ),
    ).pipe(
      Effect.filterOrFail(
        (token): token is string => token !== null,
        () => signInRequired(),
      ),
      Effect.provide(services),
    );

  const accessToken = currentToken(false).pipe(Effect.withSpan("ConsoleAccount.accessToken"));

  const recheck = Effect.gen(function* () {
    const held = yield* SynchronizedRef.get(tokens);
    if (Option.isNone(held) || held.value.accessToken === (yield* Ref.get(recheckedInto))) return;
    yield* currentToken(true).pipe(Effect.ignore);
  }).pipe(Effect.withSpan("ConsoleAccount.recheck"));

  const endConsoleSession = Effect.gen(function* () {
    const token = yield* accessToken.pipe(Effect.option);
    if (Option.isNone(token)) return;
    yield* signOutConsoleDevice(options.consoleUrl, token.value).pipe(
      Effect.catch((error) =>
        Effect.logWarning("Could not tell LibraOS this device signed out.", { error }),
      ),
    );
  }).pipe(Effect.provide(services), Effect.withSpan("ConsoleAccount.endConsoleSession"));

  const forget = Effect.gen(function* () {
    yield* cancelSignIn;
    yield* SynchronizedRef.set(tokens, Option.none());
    yield* endSession();
  }).pipe(Effect.withSpan("ConsoleAccount.forget"));

  return {
    consoleUrl: options.consoleUrl,
    state,
    startSignIn,
    cancelSignIn,
    accessToken,
    recheck,
    endConsoleSession,
    forget,
  } satisfies ConsoleAccount;
});

/** The account's relay calls sign in with the Console session; see `CloudSession`. */
export const consoleCloudSession = (account: ConsoleAccount) => {
  // One object per signed-in person: callers compare identities by reference.
  let identity: ClientCapabilities.CloudSessionIdentity | null = null;
  return ClientCapabilities.CloudSession.of({
    identity: SubscriptionRef.get(account.state).pipe(
      Effect.map((current) => {
        if (current._tag !== "SignedIn") return Option.none();
        if (identity?.accountId !== current.accountId) identity = { accountId: current.accountId };
        return Option.some(identity);
      }),
    ),
    clerkToken: account.accessToken,
  });
};
