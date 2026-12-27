import { describe, expect, it } from "@effect/vitest";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import { ConnectionBlockedError } from "../connection/model.ts";
import * as ConnectionOnboarding from "../connection/onboarding.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Discovery from "../relay/discovery.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import * as RpcHttp from "../rpc/http.ts";
import {
  forgetAccountComputersWhenSignedOut,
  pairAccountEnvironment,
  recheckRefusedSession,
  signOutConsoleAccount,
} from "./accountConnections.ts";
import { deleteConsoleAccount, requestAccountDeleteCode } from "./accountDeletion.ts";
import {
  type ConsoleAccountStore,
  type ConsoleAccountTokens,
  consoleCloudSession,
  makeConsoleAccount,
} from "./consoleAccount.ts";

const CONSOLE = "https://console.example.test";
const ENVIRONMENT_ID = EnvironmentId.make("env-desk");

/** A Console that approves the device code on the second ask and rotates refresh tokens. */
const fakeConsole = (options?: {
  readonly refuseRefresh?: boolean;
  readonly refreshDown?: boolean;
}) => {
  const forms: Array<Record<string, string>> = [];
  let polls = 0;
  let issued = 0;
  const grant = () => {
    issued += 1;
    return Response.json({
      access_token: `access-${issued}`,
      refresh_token: `refresh-${issued}`,
      expires_in: 3600,
      email: "jo@example.com",
      tenant_id: "t1",
      workspace: "jo",
    });
  };
  const fetchFn = ((input, init = {}) => {
    const url = new URL(String(input));
    const body =
      init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init.body);
    const form = Object.fromEntries(new URLSearchParams(body));
    const auth = new Headers(init.headers).get("authorization");
    forms.push({ path: url.pathname, ...form, ...(auth === null ? {} : { auth }) });
    if (url.pathname === "/v1/device/sign-out") {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (url.pathname === "/v1/device/code") {
      return Promise.resolve(
        Response.json({
          device_code: "dc",
          user_code: "ABCD-EFGH",
          verification_uri: `${CONSOLE}/device`,
          verification_uri_complete: `${CONSOLE}/device?user_code=ABCD-EFGH`,
          expires_in: 600,
          interval: 5,
        }),
      );
    }
    if (form.grant_type === "refresh_token") {
      if (options?.refreshDown === true) {
        return Promise.resolve(new Response("<html>bad gateway</html>", { status: 502 }));
      }
      return Promise.resolve(
        options?.refuseRefresh === true || form.refresh_token !== `refresh-${issued}`
          ? Response.json({ error: "invalid_grant" }, { status: 400 })
          : grant(),
      );
    }
    polls += 1;
    return Promise.resolve(
      polls < 2 ? Response.json({ error: "authorization_pending" }, { status: 400 }) : grant(),
    );
  }) satisfies typeof fetch;
  return { forms, layer: RpcHttp.layerRemoteHttpClient(fetchFn) };
};

const memoryStore = () => {
  let saved: ConsoleAccountTokens | null = null;
  const store: ConsoleAccountStore = {
    load: Effect.sync(() => Option.fromNullishOr(saved)),
    save: (tokens) => Effect.sync(() => void (saved = tokens)),
    clear: Effect.sync(() => void (saved = null)),
  };
  return { store, saved: () => saved };
};

describe("Console account session", () => {
  it.effect(
    "signs in with a code, then trades its refresh token before the access token ends",
    () => {
      const console_ = fakeConsole();
      const memory = memoryStore();
      return Effect.gen(function* () {
        const account = yield* makeConsoleAccount({
          consoleUrl: CONSOLE,
          clientId: "libraos-web",
          store: memory.store,
        });
        expect((yield* account.accessToken.pipe(Effect.flip)).reason).toBe("authentication");

        const code = yield* account.startSignIn;
        expect(code.verificationUriComplete).toBe(`${CONSOLE}/device?user_code=ABCD-EFGH`);
        yield* TestClock.adjust("5 seconds");
        expect((yield* SubscriptionRef.get(account.state))._tag).toBe("SigningIn");
        yield* TestClock.adjust("5 seconds");
        expect(yield* SubscriptionRef.get(account.state)).toEqual({
          _tag: "SignedIn",
          accountId: "t1:jo@example.com",
          email: "jo@example.com",
          workspace: "jo",
        });
        expect(yield* account.accessToken).toBe("access-1");

        yield* TestClock.adjust("3570 seconds");
        expect(yield* account.accessToken).toBe("access-2");
        expect(memory.saved()?.refreshToken).toBe("refresh-2");
        expect(console_.forms.at(-1)).toMatchObject({
          grant_type: "refresh_token",
          refresh_token: "refresh-1",
          client_id: "libraos-web",
        });

        // A session saved on this device is still signed in after a restart.
        const again = yield* makeConsoleAccount({
          consoleUrl: CONSOLE,
          clientId: "libraos-web",
          store: memory.store,
        });
        expect((yield* SubscriptionRef.get(again.state))._tag).toBe("SignedIn");
      }).pipe(Effect.provide(console_.layer));
    },
  );

  it.effect("signs out here when Console refuses the refresh token", () => {
    const console_ = fakeConsole({ refuseRefresh: true });
    const memory = memoryStore();
    return Effect.gen(function* () {
      const account = yield* makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-mobile",
        store: memory.store,
      });
      yield* account.startSignIn;
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.adjust("2 hours");
      expect((yield* account.accessToken.pipe(Effect.flip)).reason).toBe("authentication");
      expect(yield* SubscriptionRef.get(account.state)).toEqual({
        _tag: "SignedOut",
        ended: "revoked",
      });
      expect(memory.saved()).toBeNull();
      const session = consoleCloudSession(account);
      expect(Option.isNone(yield* session.identity)).toBe(true);
    }).pipe(Effect.provide(console_.layer));
  });

  it.effect("stays signed in when Console cannot answer a refresh", () => {
    const console_ = fakeConsole({ refreshDown: true });
    const memory = memoryStore();
    return Effect.gen(function* () {
      const account = yield* makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-web",
        store: memory.store,
      });
      yield* account.startSignIn;
      yield* TestClock.adjust("10 seconds");
      yield* TestClock.adjust("2 hours");
      expect((yield* account.accessToken.pipe(Effect.flip))._tag).toBe("ConnectionTransientError");
      expect((yield* SubscriptionRef.get(account.state))._tag).toBe("SignedIn");
      expect(memory.saved()?.refreshToken).toBe("refresh-1");
    }).pipe(Effect.provide(console_.layer));
  });

  it.effect("signs out here when Console refuses a token it has not expired yet", () => {
    const console_ = fakeConsole({ refuseRefresh: true });
    const memory = memoryStore();
    return Effect.gen(function* () {
      const account = yield* makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-web",
        store: memory.store,
      });
      yield* account.startSignIn;
      yield* TestClock.adjust("10 seconds");
      // The account was deleted or signed out on another device; the token here looks current.
      yield* account.recheck;
      expect(yield* SubscriptionRef.get(account.state)).toEqual({
        _tag: "SignedOut",
        ended: "revoked",
      });
      expect(memory.saved()).toBeNull();
    }).pipe(Effect.provide(console_.layer));
  });

  it.effect("trades a refused token once, and not again for the one it got", () => {
    const console_ = fakeConsole();
    const memory = memoryStore();
    return Effect.gen(function* () {
      const account = yield* makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-web",
        store: memory.store,
      });
      yield* account.startSignIn;
      yield* TestClock.adjust("10 seconds");
      yield* account.recheck;
      expect(yield* account.accessToken).toBe("access-2");
      yield* account.recheck;
      expect(yield* account.accessToken).toBe("access-2");
      expect(console_.forms.filter((form) => form.grant_type === "refresh_token")).toHaveLength(1);
      expect((yield* SubscriptionRef.get(account.state))._tag).toBe("SignedIn");
    }).pipe(Effect.provide(console_.layer));
  });

  it.effect("uses the pair another tab already traded for instead of reusing a spent one", () => {
    const console_ = fakeConsole();
    const memory = memoryStore();
    return Effect.gen(function* () {
      const make = makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-web",
        store: memory.store,
      });
      const first = yield* make;
      yield* first.startSignIn;
      yield* TestClock.adjust("10 seconds");
      const second = yield* make;
      yield* TestClock.adjust("2 hours");
      expect(yield* first.accessToken).toBe("access-2");
      expect(yield* second.accessToken).toBe("access-2");
      expect(console_.forms.filter((form) => form.grant_type === "refresh_token")).toHaveLength(1);
      expect((yield* SubscriptionRef.get(second.state))._tag).toBe("SignedIn");
    }).pipe(Effect.provide(console_.layer));
  });
});

describe("the account's computers", () => {
  const route = {
    relayUrl: "https://relay.example.test",
    hostId: "0123456789abcdef0123456789abcdef",
    hostKey: "A".repeat(43),
    deviceToken: "account-device-token",
  };
  const layerSession = Layer.mergeAll(
    Layer.succeed(
      ClientCapabilities.CloudSession,
      ClientCapabilities.CloudSession.of({
        identity: Effect.succeedSome({ accountId: "t1:jo@example.com" }),
        clerkToken: Effect.succeed("access-1"),
      }),
    ),
    Layer.succeed(
      ClientCapabilities.RelayDeviceIdentity,
      ClientCapabilities.RelayDeviceIdentity.of({ deviceId: Effect.succeedSome("phone-1") }),
    ),
  );

  it.effect("pairs through the relay route in Console's connect answer", () => {
    const registered: Array<unknown> = [];
    const asked: Array<unknown> = [];
    return Effect.gen(function* () {
      expect(yield* pairAccountEnvironment({ environmentId: ENVIRONMENT_ID, adopt: 3 })).toBe(true);
      expect(asked).toEqual([
        expect.objectContaining({
          clerkToken: "access-1",
          environmentId: ENVIRONMENT_ID,
          deviceId: "phone-1",
        }),
      ]);
      expect(registered).toEqual([{ environmentId: ENVIRONMENT_ID, route, adopt: 3 }]);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          layerSession,
          Layer.mock(ManagedRelay.ManagedRelayClient)({
            relayUrl: CONSOLE,
            connectEnvironment: (input) =>
              Effect.sync(() => {
                asked.push(input);
                return {
                  environmentId: ENVIRONMENT_ID,
                  endpoint: {
                    httpBaseUrl: "https://console.example.test/",
                    wsBaseUrl: "wss://console.example.test/",
                    providerKind: "t3_relay",
                  },
                  credential: "unused",
                  expiresAt: "2026-01-01T00:00:00.000Z",
                  relayRoute: { ...route, libraos: true },
                };
              }),
          }),
          Layer.effect(
            ConnectionOnboarding.ConnectionOnboarding,
            Effect.map(SubscriptionRef.make<ReadonlySet<string>>(new Set()), (accountWaiting) =>
              ConnectionOnboarding.ConnectionOnboarding.of({
                accountWaiting,
                registerAccount: (input: ConnectionOnboarding.AccountConnectionInput) =>
                  Effect.sync(() => {
                    registered.push(input);
                    return input.environmentId;
                  }),
              } as never),
            ),
          ),
        ),
      ),
    );
  });

  const layerCleanup = (steps: Array<string>) =>
    Layer.mergeAll(
      Layer.mock(ManagedRelay.ManagedRelayClient)({
        relayUrl: CONSOLE,
        unregisterDevice: (input) =>
          Effect.sync(() => {
            steps.push(`unregister ${input.clerkToken} ${input.deviceId}`);
            return { ok: true as const };
          }),
        resetTokenCache: Effect.sync(() => void steps.push("reset tokens")),
      }),
      Layer.effect(
        EnvironmentRegistry.EnvironmentRegistry,
        Effect.map(SubscriptionRef.make(new Map()), (entries) =>
          EnvironmentRegistry.EnvironmentRegistry.of({
            entries,
            removeRelayEnvironments: () => Effect.sync(() => void steps.push("remove computers")),
          } as never),
        ),
      ),
      // A pairing that never finished (still waiting for approval) left its relay key behind.
      Layer.effect(
        ConnectionOnboarding.ConnectionOnboarding,
        Effect.gen(function* () {
          const accountWaiting = yield* SubscriptionRef.make<ReadonlySet<string>>(
            new Set([ENVIRONMENT_ID]),
          );
          const accountRouteAddresses = yield* SubscriptionRef.make<ReadonlySet<string>>(
            new Set(["https://relay.example.test/waiting"]),
          );
          return ConnectionOnboarding.ConnectionOnboarding.of({
            accountWaiting,
            accountRouteAddresses,
          } as never);
        }),
      ),
      Layer.succeed(
        ClientCapabilities.RelayRouteKeys,
        ClientCapabilities.RelayRouteKeys.of({
          remove: (address: string) => Effect.sync(() => void steps.push(`remove key ${address}`)),
        } as never),
      ),
    );

  it.effect(
    "signing out tells Console, unregisters notifications, removes the account's computers and keys",
    () => {
      const console_ = fakeConsole();
      const memory = memoryStore();
      const steps: Array<string> = [];
      return Effect.gen(function* () {
        const account = yield* makeConsoleAccount({
          consoleUrl: CONSOLE,
          clientId: "libraos-mobile",
          store: memory.store,
        });
        yield* account.startSignIn;
        yield* TestClock.adjust("10 seconds");

        yield* signOutConsoleAccount(account);

        expect(steps).toEqual([
          "unregister access-1 phone-1",
          "remove computers",
          "remove key https://relay.example.test/waiting",
          "reset tokens",
        ]);
        expect(console_.forms.at(-1)).toMatchObject({
          path: "/v1/device/sign-out",
          auth: "Bearer access-1",
        });
        expect(memory.saved()).toBeNull();
        expect(yield* SubscriptionRef.get(account.state)).toEqual({ _tag: "SignedOut" });
        const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
        expect((yield* SubscriptionRef.get(onboarding.accountWaiting)).size).toBe(0);
      }).pipe(Effect.provide(Layer.mergeAll(console_.layer, layerSession, layerCleanup(steps))));
    },
  );

  it.effect("a session Console ended takes the account's computers with it", () => {
    const console_ = fakeConsole({ refuseRefresh: true });
    const memory = memoryStore();
    const steps: Array<string> = [];
    return Effect.gen(function* () {
      const account = yield* makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-web",
        store: memory.store,
      });
      yield* account.startSignIn;
      yield* TestClock.adjust("10 seconds");
      yield* forgetAccountComputersWhenSignedOut(account).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(steps).toEqual([]);

      yield* TestClock.adjust("2 hours");
      yield* account.accessToken.pipe(Effect.flip);
      yield* Effect.yieldNow;
      expect(steps).toEqual([
        "remove computers",
        "remove key https://relay.example.test/waiting",
        "reset tokens",
      ]);
    }).pipe(Effect.provide(Layer.mergeAll(console_.layer, layerSession, layerCleanup(steps))));
  });

  it.effect(
    "a session the relay refuses is checked with Console, then the list is asked again",
    () => {
      const console_ = fakeConsole({ refuseRefresh: true });
      const memory = memoryStore();
      const relisted: Array<string> = [];
      return Effect.gen(function* () {
        const discovery = yield* Discovery.RelayEnvironmentDiscovery;
        const account = yield* makeConsoleAccount({
          consoleUrl: CONSOLE,
          clientId: "libraos-web",
          store: memory.store,
        });
        yield* account.startSignIn;
        yield* TestClock.adjust("10 seconds");
        yield* recheckRefusedSession(account).pipe(Effect.forkChild);
        yield* Effect.yieldNow;

        // A refused DPoP proof is this device's problem, not the session's.
        yield* SubscriptionRef.update(discovery.state, (current) => ({
          ...current,
          error: Option.some(
            new ConnectionBlockedError({
              reason: "authentication",
              detail: "proof",
              hop: "relay",
              failureCause: "dpop_proof_rejected",
            }),
          ),
        }));
        yield* Effect.yieldNow;
        expect((yield* SubscriptionRef.get(account.state))._tag).toBe("SignedIn");

        yield* SubscriptionRef.update(discovery.state, (current) => ({
          ...current,
          error: Option.some(
            new ConnectionBlockedError({ reason: "authentication", detail: "token", hop: "relay" }),
          ),
        }));
        yield* Effect.yieldNow;
        expect(yield* SubscriptionRef.get(account.state)).toEqual({
          _tag: "SignedOut",
          ended: "revoked",
        });
        expect(relisted).toEqual(["refresh"]);
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            console_.layer,
            Layer.effect(
              Discovery.RelayEnvironmentDiscovery,
              Effect.map(
                SubscriptionRef.make<Discovery.RelayEnvironmentDiscoveryState>({
                  environments: new Map(),
                  listed: true,
                  refreshing: false,
                  offline: false,
                  error: Option.none(),
                }),
                (state) =>
                  Discovery.RelayEnvironmentDiscovery.of({
                    state,
                    refresh: Effect.sync(() => void relisted.push("refresh")),
                  }),
              ),
            ),
          ),
        ),
      );
    },
  );

  it.effect("deletes the account with the mailed code and reads the Console's refusals", () => {
    const sent: Array<{ method: string; path: string; auth: string | null; body: string }> = [];
    const answers = [
      Response.json({ sent: true }, { status: 202 }),
      Response.json({ error: "invalid_code" }, { status: 400 }),
      Response.json({ error: "team_owner" }, { status: 409 }),
      Response.json({ deleted: true, restoreUntil: "2027-01-10T00:00:00Z" }, { status: 202 }),
    ];
    const fetchFn = ((input, init = {}) => {
      const body =
        init.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : String(init.body);
      sent.push({
        method: init.method ?? "GET",
        path: new URL(String(input)).pathname,
        auth: new Headers(init.headers).get("authorization"),
        body,
      });
      const answer = answers.shift();
      return answer === undefined
        ? Promise.reject(new TypeError("Network request failed"))
        : Promise.resolve(answer);
    }) satisfies typeof fetch;
    const memory = memoryStore();
    return Effect.gen(function* () {
      yield* memory.store.save({
        accountId: "t1:jo@example.com",
        email: "jo@example.com",
        workspace: "jo",
        accessToken: "access-1",
        refreshToken: "refresh-1",
        expiresAtMillis: 3_600_000,
      });
      const account = yield* makeConsoleAccount({
        consoleUrl: CONSOLE,
        clientId: "libraos-mobile",
        store: memory.store,
      });
      expect(yield* requestAccountDeleteCode(account)).toEqual({ _tag: "Sent" });
      expect(yield* deleteConsoleAccount(account, "000000")).toEqual({
        _tag: "Refused",
        reason: "invalid-code",
      });
      expect(yield* deleteConsoleAccount(account, "123456")).toEqual({
        _tag: "Refused",
        reason: "team-owner",
      });
      expect(yield* deleteConsoleAccount(account, " 123456 ")).toEqual({
        _tag: "Deleted",
        restoreUntil: "2027-01-10T00:00:00Z",
      });
      // No answer at all is a refusal too, never a thrown error on the confirm screen.
      expect(yield* deleteConsoleAccount(account, "123456")).toEqual({
        _tag: "Refused",
        reason: "unreachable",
      });
      expect(sent.slice(0, 4)).toEqual([
        {
          method: "POST",
          path: "/v1/account/delete-code",
          auth: "Bearer access-1",
          body: "undefined",
        },
        {
          method: "DELETE",
          path: "/v1/account",
          auth: "Bearer access-1",
          body: '{"code":"000000"}',
        },
        {
          method: "DELETE",
          path: "/v1/account",
          auth: "Bearer access-1",
          body: '{"code":"123456"}',
        },
        {
          method: "DELETE",
          path: "/v1/account",
          auth: "Bearer access-1",
          body: '{"code":"123456"}',
        },
      ]);
    }).pipe(Effect.provide(RpcHttp.layerRemoteHttpClient(fetchFn)));
  });
});
