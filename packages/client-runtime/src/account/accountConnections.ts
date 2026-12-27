/**
 * The signed-in account's computers on this device: paired through Console's connect answer when
 * the account lists them, and gone again, with their keys and this device's push registration,
 * when the person signs out.
 */
import { RelayEnvironmentConnectScope } from "@t3tools/contracts/relay";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { mapManagedRelayError } from "../connection/errors.ts";
import type { ConnectionAttemptError } from "../connection/model.ts";
import * as ConnectionOnboarding from "../connection/onboarding.ts";
import * as EnvironmentRegistry from "../connection/registry.ts";
import {
  connectionRoutes,
  isRelayAddressRoute,
  routeHttpBaseUrl,
  routesAfterSignOut,
} from "../connection/routes.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as Discovery from "../relay/discovery.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import { accountDevicesFromDiscovery, type DeviceUnavailableReason } from "../state/allDevices.ts";
import type { ConsoleAccount } from "./consoleAccount.ts";

/**
 * Asks Console to connect this device to a listed computer and pairs through the relay route its
 * answer carries. False when the answer has no route: that relay is not LibraOS Console's.
 */
export const pairAccountEnvironment = Effect.fn("account.pairAccountEnvironment")(
  function* (input: { readonly environmentId: EnvironmentId; readonly adopt?: number }) {
    const session = yield* ClientCapabilities.CloudSession;
    const devices = yield* ClientCapabilities.RelayDeviceIdentity;
    const relay = yield* ManagedRelay.ManagedRelayClient;
    const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
    const clerkToken = yield* session.clerkToken;
    const deviceId = yield* devices.deviceId;
    const connected = yield* relay
      .connectEnvironment({
        clerkToken,
        scopes: [RelayEnvironmentConnectScope],
        environmentId: input.environmentId,
        ...(Option.isSome(deviceId) ? { deviceId: deviceId.value } : {}),
      })
      .pipe(Effect.mapError(mapManagedRelayError));
    if (connected.relayRoute === undefined || connected.environmentId !== input.environmentId) {
      return false;
    }
    const { libraos: _libraos, ...route } = connected.relayRoute;
    yield* onboarding.registerAccount({
      environmentId: input.environmentId,
      route,
      ...(input.adopt === undefined ? {} : { adopt: input.adopt }),
    });
    return true;
  },
);

/**
 * Relay addresses that only the account's routes use, so their keys go with the account: those of
 * the account's computers, and of pairings that never finished (`saved`), unless a computer paired
 * another way still uses them.
 */
const accountRelayAddresses = (
  entries: Iterable<Parameters<typeof connectionRoutes>[0]>,
  saved: ReadonlySet<string>,
): ReadonlyArray<string> => {
  const addresses = new Set<string>(saved);
  const kept = new Set<string>();
  for (const entry of entries) {
    const routes = connectionRoutes(entry);
    const remaining = new Set(routesAfterSignOut(routes));
    for (const route of routes) {
      const address = routeHttpBaseUrl(route);
      if (address === null || !isRelayAddressRoute(route)) continue;
      if (remaining.has(route)) kept.add(address);
      else addresses.add(address);
    }
  }
  return [...addresses].filter((address) => !kept.has(address));
};

/**
 * Removes what this device reached through the account: its computers, their relay keys and the
 * cached relay tokens. Computers paired by scanning stay. Runs on every way a session ends.
 */
const forgetAccountComputers = Effect.fn("account.forgetAccountComputers")(function* () {
  const relay = yield* ManagedRelay.ManagedRelayClient;
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const onboarding = yield* ConnectionOnboarding.ConnectionOnboarding;
  const relayKeys = yield* Effect.serviceOption(ClientCapabilities.RelayRouteKeys);

  const addresses = accountRelayAddresses(
    (yield* SubscriptionRef.get(registry.entries)).values(),
    yield* SubscriptionRef.get(onboarding.accountRouteAddresses),
  );
  yield* registry.removeRelayEnvironments().pipe(
    Effect.catch((error) =>
      Effect.logWarning("Could not remove every computer reached through the account.", {
        error,
      }),
    ),
  );
  if (Option.isSome(relayKeys)) {
    yield* Effect.forEach(addresses, (address) => relayKeys.value.remove(address), {
      discard: true,
    });
  }
  yield* SubscriptionRef.set(onboarding.accountRouteAddresses, new Set());
  yield* SubscriptionRef.set(onboarding.accountWaiting, new Set());
  yield* relay.resetTokenCache;
});

/**
 * Runs `forgetAccountComputers` whenever the signed-in person goes away without the sign-out
 * button: Console ended the session, another tab signed out, or another person signed in.
 */
export const forgetAccountComputersWhenSignedOut = (account: ConsoleAccount) =>
  SubscriptionRef.changes(account.state).pipe(
    Stream.map((state) => (state._tag === "SignedIn" ? state.accountId : null)),
    Stream.changes,
    Stream.sliding(2),
    Stream.filter(([before, after]) => before !== null && before !== after),
    Stream.runForEach(() => forgetAccountComputers()),
  );

/**
 * The relay refused the account's token although this device thought it current: the account was
 * deleted or signed out on another device. Checks with Console once (signing out here if Console
 * agrees), then asks for the list again so the error does not stay.
 */
export const recheckRefusedSession = Effect.fn("account.recheckRefusedSession")(function* (
  account: ConsoleAccount,
) {
  const discovery = yield* Discovery.RelayEnvironmentDiscovery;
  yield* SubscriptionRef.changes(discovery.state).pipe(
    Stream.map((state) => Option.exists(state.error, isRefusedSession)),
    Stream.changes,
    Stream.filter((refused) => refused),
    Stream.runForEach(() => account.recheck.pipe(Effect.andThen(discovery.refresh))),
  );
});

// A refused DPoP proof (failureCause) or one made on this device (hop) is not the session's fault.
const isRefusedSession = (error: ConnectionAttemptError) =>
  error._tag === "ConnectionBlockedError" &&
  error.reason === "authentication" &&
  error.hop === "relay" &&
  error.failureCause === undefined;

/**
 * Signs this device out of the account: unregisters its push notifications and ends its Console
 * session while the session can still ask, then removes what it reached through the account.
 */
export const signOutConsoleAccount = Effect.fn("account.signOutConsoleAccount")(function* (
  account: ConsoleAccount,
) {
  const relay = yield* ManagedRelay.ManagedRelayClient;
  const devices = yield* ClientCapabilities.RelayDeviceIdentity;

  const token = yield* account.accessToken.pipe(Effect.option);
  const deviceId = yield* devices.deviceId.pipe(Effect.orElseSucceed(() => Option.none<string>()));
  if (Option.isSome(token) && Option.isSome(deviceId)) {
    yield* relay
      .unregisterDevice({ clerkToken: token.value, deviceId: deviceId.value })
      .pipe(
        Effect.catch((error) =>
          ManagedRelay.isDeviceNotRegisteredError(error)
            ? Effect.void
            : Effect.logWarning("Could not unregister this device's notifications.", { error }),
        ),
      );
  }
  yield* account.endConsoleSession;
  yield* forgetAccountComputers();
  yield* account.forget;
});

export interface AccountComputer {
  readonly environmentId: string;
  readonly name: string;
  readonly online: boolean;
  readonly unavailableReason?: DeviceUnavailableReason | undefined;
}

/** The account's computers, with the ones waiting for their owner's approval marked. */
export const accountComputersChanges = Stream.unwrap(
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
);
