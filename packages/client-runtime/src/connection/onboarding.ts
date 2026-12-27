import { msg } from "gt-i18n";
import { detailFromError, translatableDetail } from "../errors/translatable.ts";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import type { DesktopSshEnvironmentTarget } from "@t3tools/contracts/ipc";
import { resolveRemotePairingTarget } from "@t3tools/shared/remote";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import { RELAY_PENDING_APPROVAL_CODE } from "@t3tools/relay-session/deviceRouter";
import type { RelayRoute } from "@t3tools/relay-session/route";

import {
  bootstrapRemoteBearerSession,
  exchangeRemoteDpopAccessToken,
} from "../authorization/remote.ts";
import {
  deriveWsBaseUrl,
  environmentEndpointUrl,
  normalizeHttpBaseUrl,
} from "../environment/endpoint.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import * as ClientCapabilities from "../platform/capabilities.ts";
import * as ManagedRelay from "../relay/managedRelay.ts";
import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
  type ConnectionCredential,
  DpopConnectionCredential,
  SshConnectionProfile,
  SshConnectionRegistration,
} from "./catalog.ts";
import * as ConnectionCredentialStore from "./credentialStore.ts";
import { mapRemoteDpopEnvironmentError, mapRemoteEnvironmentError } from "./errors.ts";
import {
  BearerConnectionTarget,
  ConnectionBlockedError,
  ConnectionTransientError,
  SshConnectionTarget,
  type ConnectionAttemptError,
} from "./model.ts";
import * as Persistence from "../platform/persistence.ts";
import * as EnvironmentRegistry from "./registry.ts";
import * as EnvironmentSupervisor from "./supervisor.ts";
import { executeConnectedEnvironmentHttpRequest } from "../state/environmentHttpAuth.ts";
import { orchestrationProtocolCompatibilityError } from "./compatibility.ts";
import {
  connectionRouteId,
  connectionRoutes,
  isRelayLearnedRoute,
  relayAddressConnectionId,
  routeEntry,
  signsInThroughConnect,
  sshTargetKey,
} from "./routes.ts";

export interface PairingConnectionInput {
  readonly pairingUrl?: string;
  readonly host?: string;
  readonly pairingCode?: string;
  readonly expectedEnvironmentId?: EnvironmentId;
  /** Refuse a new address for an already saved environment, including when its ID was expected. */
  readonly knownAddressOnly?: boolean;
}

export interface SshConnectionInput {
  readonly target: DesktopSshEnvironmentTarget;
  readonly label?: string;
  readonly expectedEnvironmentId?: EnvironmentId;
}

export interface DirectPairingInput {
  readonly environmentId: EnvironmentId;
  /** A route hosted relay found (`isRelayLearnedRoute`). */
  readonly routeId: string;
}

export interface AccountConnectionInput {
  readonly environmentId: EnvironmentId;
  /** The route in Console's connect answer for this device. */
  readonly route: RelayRoute;
  /** The `relayGeneration` of the account listing that found it. */
  readonly adopt?: number;
}

export interface BearerConnectionUpdateInput {
  readonly environmentId: EnvironmentId;
  readonly httpBaseUrl: string;
}

export class ConnectionOnboarding extends Context.Service<
  ConnectionOnboarding,
  {
    readonly registerPairing: (
      input: PairingConnectionInput,
    ) => Effect.Effect<
      EnvironmentId,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
    readonly registerSsh: (
      input: SshConnectionInput,
    ) => Effect.Effect<
      EnvironmentId,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
    /**
     * Pairs this device with an address hosted relay found, using a code the host mints over the
     * live Connect session and binds to this device's key. The host lists the new session like
     * any paired device; a hosted relay sign-out removes it from this device.
     */
    readonly pairDirectly: (
      input: DirectPairingInput,
    ) => Effect.Effect<void, ConnectionAttemptError | Persistence.ConnectionPersistenceError>;
    /** The account's computers whose owner has yet to approve this device there. */
    readonly accountWaiting: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>;
    /** Relay addresses whose keys account pairings saved here, finished or not. */
    readonly accountRouteAddresses: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>;
    /** Pairs with a computer the signed-in account lists; see `AccountConnectionInput`. */
    readonly registerAccount: (
      input: AccountConnectionInput,
    ) => Effect.Effect<
      EnvironmentId,
      ConnectionAttemptError | Persistence.ConnectionPersistenceError
    >;
    readonly updateBearer: (
      input: BearerConnectionUpdateInput,
    ) => Effect.Effect<void, ConnectionAttemptError | Persistence.ConnectionPersistenceError>;
    /** Whether `host` answers this device as `environmentId`. Nothing is sent but the question. */
    readonly reaches: (input: {
      readonly host: string;
      readonly environmentId: EnvironmentId;
    }) => Effect.Effect<boolean>;
  }
>()("@t3tools/client-runtime/connection/onboarding/ConnectionOnboarding") {}

const resolvePairingTarget = Effect.fn("clientRuntime.connection.onboarding.resolvePairingTarget")(
  function* (input: PairingConnectionInput) {
    return yield* Effect.try({
      try: () => resolveRemotePairingTarget(input),
      catch: (cause) =>
        new ConnectionBlockedError({
          reason: "configuration",
          ...(cause instanceof Error
            ? detailFromError(cause)
            : translatableDetail(msg("The pairing details are invalid."))),
        }),
    });
  },
);

export function bearerConnectionId(environmentId: EnvironmentId, httpBaseUrl: string): string {
  return `bearer:${environmentId}:${new URL(httpBaseUrl).origin}`;
}

function differentMachineError(label: string) {
  return new ConnectionBlockedError({
    reason: "configuration",
    ...translatableDetail(
      msg`That address reaches ${{ host: label }}, a different machine. Add it as its own environment instead.`,
    ),
  });
}

const preparePairingRegistration = Effect.fn(
  "clientRuntime.connection.onboarding.preparePairingRegistration",
)(function* (
  input: PairingConnectionInput,
  /** Where to reach the host while pairing, when not at the link's own address: its relay address. */
  via?: string,
) {
  const target = yield* resolvePairingTarget(input);
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const exchangeBaseUrl = via ?? target.httpBaseUrl;
  const descriptor = yield* fetchRemoteEnvironmentDescriptor({
    httpBaseUrl: exchangeBaseUrl,
  }).pipe(Effect.mapError(mapRemoteEnvironmentError));
  // Checked before redeeming the one-time code, so a wrong link is not spent.
  if (
    input.expectedEnvironmentId !== undefined &&
    descriptor.environmentId !== input.expectedEnvironmentId
  ) {
    return yield* differentMachineError(descriptor.label);
  }
  const connectionId = bearerConnectionId(descriptor.environmentId, target.httpBaseUrl);
  const route = {
    target: new BearerConnectionTarget({
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      connectionId,
    }),
    profile: new BearerConnectionProfile({
      connectionId,
      environmentId: descriptor.environmentId,
      label: descriptor.label,
      httpBaseUrl: target.httpBaseUrl,
      wsBaseUrl: target.wsBaseUrl,
    }),
  };
  // The registry checks again under its lease; this early check keeps a refused code unspent.
  if (input.knownAddressOnly ?? input.expectedEnvironmentId === undefined) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    yield* registry.assertKnownAddress({ ...route, profile: Option.some(route.profile) });
  }
  const compatibilityError = orchestrationProtocolCompatibilityError(descriptor);
  // An outdated server is still saved so it can be updated from this client.
  if (compatibilityError !== null && compatibilityError.serverUpdateRequired !== true) {
    return yield* compatibilityError;
  }
  // A key-bound session renews itself, but only on a host that can renew it. The proof is made
  // before the one-time code is sent, so a device that cannot sign keeps the code for bearer.
  const signer = yield* Effect.serviceOption(ManagedRelay.ManagedRelayDpopSigner);
  const dpopProof =
    descriptor.capabilities.accessTokenRenewal === true && Option.isSome(signer)
      ? yield* signer.value
          .createProof({
            method: "POST",
            url: environmentEndpointUrl(exchangeBaseUrl, "/oauth/token"),
          })
          .pipe(Effect.option)
      : Option.none<string>();
  if (Option.isSome(dpopProof)) {
    const access = yield* exchangeRemoteDpopAccessToken({
      httpBaseUrl: exchangeBaseUrl,
      credential: target.credential,
      clientMetadata: presentation.metadata,
      dpopProof: dpopProof.value,
    }).pipe(
      // A rejected pairing code carries no DPoP reason; only a reported DPoP failure gets its hint.
      Effect.mapError((error) =>
        error._tag === "EnvironmentAuthInvalidError" && error.dpopFailureReason !== undefined
          ? mapRemoteDpopEnvironmentError(error, "direct")
          : mapRemoteEnvironmentError(error),
      ),
    );
    return new BearerConnectionRegistration({
      ...route,
      credential: new DpopConnectionCredential({
        accessToken: access.access_token,
        expiresAtEpochMs: (yield* Clock.currentTimeMillis) + access.expires_in * 1_000,
      }),
    });
  }
  const access = yield* bootstrapRemoteBearerSession({
    httpBaseUrl: exchangeBaseUrl,
    credential: target.credential,
    clientMetadata: presentation.metadata,
  }).pipe(Effect.mapError(mapRemoteEnvironmentError));

  return new BearerConnectionRegistration({
    ...route,
    credential: new BearerConnectionCredential({
      token: access.access_token,
    }),
  });
});

const RELAY_CHECK_TIMEOUT_MS = 15_000;

/**
 * Pairs over the link's own address, or through the relay its link names when that address does
 * not answer. With a relay, the registration also gets a route through it, which borrows the
 * paired credential; the relay pairs this device's key on first contact, so that contact happens
 * now, while the link's code is still valid.
 */
const preparePairingWithRelay = Effect.fn(
  "clientRuntime.connection.onboarding.preparePairingWithRelay",
)(function* (
  input: PairingConnectionInput,
  /** The relay address of an account route already saved (see `saveAccountRoute`); it stays saved. */
  accountRelayBaseUrl?: string,
) {
  const relayKeys = yield* Effect.serviceOption(ClientCapabilities.RelayRouteKeys);
  const pairingUrl = input.pairingUrl?.trim() ?? "";
  if (accountRelayBaseUrl === undefined && (Option.isNone(relayKeys) || pairingUrl === "")) {
    return { registration: yield* preparePairingRegistration(input), relayRoute: undefined };
  }
  const target = yield* resolvePairingTarget(input);
  const relayBaseUrl =
    accountRelayBaseUrl !== undefined
      ? Option.some(accountRelayBaseUrl)
      : Option.isSome(relayKeys)
        ? yield* relayKeys.value.saveFromPairingUrl(pairingUrl, target.credential)
        : Option.none<string>();
  if (Option.isNone(relayBaseUrl)) {
    return { registration: yield* preparePairingRegistration(input), relayRoute: undefined };
  }
  const forgetRelay =
    accountRelayBaseUrl !== undefined || Option.isNone(relayKeys)
      ? Effect.void
      : relayKeys.value.remove(relayBaseUrl.value);
  if (target.httpBaseUrl === relayBaseUrl.value) {
    // The host's only address is its relay one, so there is no second route to add.
    return { registration: yield* preparePairingRegistration(input), relayRoute: undefined };
  }
  const direct = yield* preparePairingRegistration(input).pipe(Effect.result);
  const registration =
    direct._tag === "Success"
      ? direct.success
      : direct.failure._tag === "ConnectionTransientError"
        ? yield* preparePairingRegistration(input, relayBaseUrl.value).pipe(
            Effect.tapError(() => forgetRelay),
          )
        : yield* forgetRelay.pipe(Effect.andThen(Effect.fail(direct.failure)));
  const { environmentId, label } = registration.target;
  if (direct._tag === "Success") {
    const reached = yield* fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: relayBaseUrl.value,
      timeoutMs: RELAY_CHECK_TIMEOUT_MS,
    }).pipe(
      Effect.map((descriptor) => descriptor.environmentId === environmentId),
      Effect.orElseSucceed(() => false),
    );
    if (!reached) {
      yield* Effect.logWarning("The pairing link's relay did not reach the host; it is not saved.");
      yield* forgetRelay;
      return { registration, relayRoute: undefined };
    }
  }
  const connectionId = relayAddressConnectionId(
    environmentId,
    relayBaseUrl.value,
    registration.target.connectionId,
  );
  const relayRoute: ConnectionRoute = {
    target: new BearerConnectionTarget({ environmentId, label, connectionId }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId,
        environmentId,
        label,
        httpBaseUrl: relayBaseUrl.value,
        wsBaseUrl: deriveWsBaseUrl(relayBaseUrl.value),
      }),
    ),
  };
  return { registration, relayRoute };
});

const registerPairingConnection = Effect.fn(
  "clientRuntime.connection.onboarding.registerPairingConnection",
)(function* (input: PairingConnectionInput, account?: AccountPairing) {
  const prepared = yield* preparePairingWithRelay(input, account?.relayBaseUrl);
  const { registration, relayRoute } =
    account === undefined ? prepared : pairedOverAccount(prepared);
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const knownAddressOnly = input.knownAddressOnly ?? input.expectedEnvironmentId === undefined;
  const registered = yield* registry.register(registration, {
    knownAddressOnly,
    ...(account?.adopt === undefined ? {} : { adopt: account.adopt }),
  });
  if (!registered) {
    return registration.target.environmentId;
  }
  if (relayRoute !== undefined) {
    yield* registry.addRoute(relayRoute).pipe(
      Effect.catchTags({
        EnvironmentNotRegisteredError: () => Effect.void,
        PlatformEnvironmentRemovalError: () => Effect.void,
      }),
    );
  }
  yield* registry.setCompatibility(registration.target.environmentId, null);
  yield* registry
    .setEnabled(registration.target.environmentId, true)
    .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
  return registration.target.environmentId;
});

interface AccountPairing {
  readonly relayBaseUrl: string;
  readonly adopt?: number;
}

// Marked like a direct pairing over the account, so signing out removes it with the account.
const pairedOverAccount = (prepared: {
  readonly registration: BearerConnectionRegistration;
  readonly relayRoute: ConnectionRoute | undefined;
}) => {
  const markProfile = (profile: BearerConnectionProfile) =>
    new BearerConnectionProfile({ ...profile, pairedOver: "t3-connect" });
  const { registration, relayRoute } = prepared;
  const relayProfile = relayRoute === undefined ? null : Option.getOrNull(relayRoute.profile);
  return {
    registration: new BearerConnectionRegistration({
      target: registration.target,
      credential: registration.credential,
      profile: markProfile(registration.profile),
    }),
    relayRoute:
      relayRoute === undefined || relayProfile?._tag !== "BearerConnectionProfile"
        ? relayRoute
        : { ...relayRoute, profile: Option.some(markProfile(relayProfile)) },
  };
};

/** The host's answer on an account relay session: a one-time pairing code and its own addresses. */
const AccountSessionAnswer = Schema.Struct({
  credential: Schema.String.check(Schema.isNonEmpty()),
  directEndpoints: Schema.optional(
    Schema.Array(
      Schema.Struct({
        kind: Schema.String,
        httpBaseUrl: Schema.String,
      }),
    ),
  ),
});
const decodeAccountSessionAnswer = Schema.decodeUnknownEffect(AccountSessionAnswer);

// Mirrors the relay host's RELAY_ACCOUNT_SESSION_PATH; the host answers it inside the tunnel.
const ACCOUNT_SESSION_PATH = "/.relay/v1/account-session";
const ACCOUNT_SESSION_TIMEOUT_MS = 15_000;

const accountSessionFailed = () =>
  new ConnectionTransientError({
    reason: "remote-unavailable",
    ...translatableDetail(msg("The computer did not open a session for this account.")),
  });

// The relay transport's answer while the computer's owner has not approved this device.
const isPendingApproval = (answer: { readonly status: number; readonly body: unknown }) =>
  answer.status === 403 &&
  typeof answer.body === "object" &&
  answer.body !== null &&
  "code" in answer.body &&
  answer.body.code === RELAY_PENDING_APPROVAL_CODE;

/**
 * Pairs with a computer the signed-in account lists, through the route Console's connect answer
 * carries: the host admits this device as the account's, mints a pairing code inside the
 * encrypted session, and the code is redeemed like a scanned link's, over the host's LAN address
 * first and its relay address when that does not answer.
 */
const registerAccountConnection = Effect.fn(
  "clientRuntime.connection.onboarding.registerAccountConnection",
)(function* (
  input: AccountConnectionInput,
  accountWaiting: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>,
  accountRouteAddresses: SubscriptionRef.SubscriptionRef<ReadonlySet<string>>,
) {
  const waits = (waiting: boolean) =>
    SubscriptionRef.update(accountWaiting, (current) => {
      if (current.has(input.environmentId) === waiting) return current;
      const next = new Set(current);
      if (waiting) next.add(input.environmentId);
      else next.delete(input.environmentId);
      return next;
    });
  const relayKeys = yield* Effect.serviceOption(ClientCapabilities.RelayRouteKeys);
  if (Option.isNone(relayKeys)) {
    return yield* new ConnectionBlockedError({
      reason: "unsupported",
      ...translatableDetail(msg("This app cannot reach computers through the relay.")),
    });
  }
  const relayBaseUrl = yield* relayKeys.value.saveAccountRoute(input.route);
  yield* SubscriptionRef.update(accountRouteAddresses, (current) =>
    current.has(relayBaseUrl) ? current : new Set([...current, relayBaseUrl]),
  );
  const httpClient = yield* HttpClient.HttpClient;
  const answered = yield* httpClient
    .execute(
      HttpClientRequest.post(environmentEndpointUrl(relayBaseUrl, ACCOUNT_SESSION_PATH)).pipe(
        HttpClientRequest.acceptJson,
      ),
    )
    .pipe(
      Effect.flatMap((response) =>
        Effect.map(response.json, (body) => ({ status: response.status, body })),
      ),
      Effect.timeout(ACCOUNT_SESSION_TIMEOUT_MS),
      Effect.mapError(() => accountSessionFailed()),
    );
  yield* waits(isPendingApproval(answered));
  if (isPendingApproval(answered)) {
    return yield* new ConnectionBlockedError({
      reason: "permission",
      ...translatableDetail(msg("Waiting for approval on that computer.")),
    });
  }
  const answer = yield* decodeAccountSessionAnswer(
    answered.status >= 200 && answered.status < 300 ? answered.body : null,
  ).pipe(Effect.mapError(() => accountSessionFailed()));
  const direct =
    answer.directEndpoints?.find((endpoint) => endpoint.kind === "lan") ??
    answer.directEndpoints?.[0];
  return yield* registerPairingConnection(
    {
      host: direct?.httpBaseUrl ?? relayBaseUrl,
      pairingCode: answer.credential,
      expectedEnvironmentId: input.environmentId,
    },
    { relayBaseUrl, ...(input.adopt === undefined ? {} : { adopt: input.adopt }) },
  );
});

const DIRECT_PAIRING_REQUEST_TIMEOUT_MS = 8_000;

/** Whether a host can bind a pairing code to this device's key and renew what it redeems. */
export function supportsDirectPairing(
  descriptor: Pick<ExecutionEnvironmentDescriptor, "capabilities"> | undefined,
): boolean {
  return (
    descriptor?.capabilities.sessionKeyPairing === true &&
    descriptor.capabilities.accessTokenRenewal === true
  );
}

const directPairingError = (detail: string) =>
  new ConnectionBlockedError({ reason: "configuration", ...translatableDetail(detail) });

const pairDirectlyConnection = Effect.fn("clientRuntime.connection.onboarding.pairDirectly")(
  function* (input: DirectPairingInput) {
    const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
    const generation = yield* registry.relayGeneration;
    const saved = (yield* SubscriptionRef.get(registry.entries)).get(input.environmentId);
    const savedRoutes = saved === undefined ? [] : connectionRoutes(saved);
    const route = savedRoutes.find(
      (candidate) => connectionRouteId(candidate.target) === input.routeId,
    );
    const learned = route === undefined ? null : Option.getOrNull(route.profile);
    if (
      route === undefined ||
      !isRelayLearnedRoute(route) ||
      learned?._tag !== "BearerConnectionProfile"
    ) {
      return yield* directPairingError(
        msg("Only an address the hosted relay found can be paired directly."),
      );
    }
    const mintCode = Effect.gen(function* () {
      const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
      const prepared = Option.getOrNull(yield* SubscriptionRef.get(supervisor.prepared));
      if (prepared === null) {
        return yield* new ConnectionTransientError({
          reason: "endpoint-unavailable",
          ...translatableDetail(msg("Connect to this environment before pairing directly.")),
        });
      }
      const active = savedRoutes.find(
        (candidate) => connectionRouteId(candidate.target) === connectionRouteId(prepared.target),
      );
      if (!signsInThroughConnect(active)) {
        return yield* directPairingError(
          msg("Connect to this environment through the hosted relay before pairing directly."),
        );
      }
      if (!supportsDirectPairing(prepared.descriptor)) {
        return yield* directPairingError(
          msg("Update LibraOS Next on this environment to pair directly."),
        );
      }
      return yield* executeConnectedEnvironmentHttpRequest({
        group: "auth",
        method: "POST",
        url: (urls) => urls.pairingCredential(),
        timeoutMs: DIRECT_PAIRING_REQUEST_TIMEOUT_MS,
        request: ({ client, headers }) =>
          client.pairingCredential({ headers, payload: { bindToSessionKey: true } }),
      }).pipe(
        Effect.mapError(
          (cause) =>
            new ConnectionTransientError({
              reason: "remote-unavailable",
              ...translatableDetail(
                msg`The environment could not issue a pairing code: ${{ cause: cause.message }}`,
              ),
            }),
        ),
      );
    });
    const issued = yield* registry.run(input.environmentId, mintCode).pipe(
      Effect.catchTags({
        EnvironmentNotRegisteredError: () =>
          Effect.fail(directPairingError(msg("This environment is no longer saved."))),
      }),
    );
    const revokeUnusedCode = registry
      .run(
        input.environmentId,
        executeConnectedEnvironmentHttpRequest({
          group: "auth",
          method: "POST",
          url: (urls) => urls.revokePairingLink(),
          timeoutMs: DIRECT_PAIRING_REQUEST_TIMEOUT_MS,
          request: ({ client, headers }) =>
            client.revokePairingLink({ headers, payload: { id: issued.id } }),
        }),
      )
      .pipe(Effect.ignore);
    // The code is redeemed only after the address answers as this environment.
    const paired = yield* preparePairingRegistration({
      host: learned.httpBaseUrl,
      pairingCode: issued.credential,
      expectedEnvironmentId: input.environmentId,
    }).pipe(Effect.tapError(() => revokeUnusedCode));
    if (paired.credential._tag !== "DpopConnectionCredential") {
      return yield* directPairingError(msg("This device could not sign the pairing request."));
    }
    const registration = new BearerConnectionRegistration({
      target: paired.target,
      credential: paired.credential,
      profile: new BearerConnectionProfile({
        ...paired.profile,
        ...(learned.network === undefined ? {} : { network: learned.network }),
        pairedOver: "t3-connect",
      }),
    });
    const directPairing = { generation, routeId: input.routeId };
    if (!(yield* registry.register(registration, { directPairing }))) {
      return yield* directPairingError(msg("You signed out of the hosted relay while pairing."));
    }
  },
);

const REACHABILITY_TIMEOUT_MS = 6_000;

const reachesEnvironment = Effect.fn("clientRuntime.connection.onboarding.reachesEnvironment")(
  function* (input: { readonly host: string; readonly environmentId: EnvironmentId }) {
    const httpBaseUrl = yield* Effect.try({
      try: () => normalizeHttpBaseUrl(input.host),
      catch: () =>
        new ConnectionBlockedError({
          reason: "configuration",
          ...translatableDetail(msg("The environment URL is invalid.")),
        }),
    });
    const descriptor = yield* fetchRemoteEnvironmentDescriptor({
      httpBaseUrl,
      timeoutMs: REACHABILITY_TIMEOUT_MS,
    });
    return descriptor.environmentId === input.environmentId;
  },
  Effect.orElseSucceed(() => false),
);

const isBearerProfile = Schema.is(BearerConnectionProfile);

const updateBearerConnection = Effect.fn(
  "clientRuntime.connection.onboarding.updateBearerConnection",
)(function* (input: BearerConnectionUpdateInput) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const saved = (yield* SubscriptionRef.get(registry.entries)).get(input.environmentId);
  const route =
    saved === undefined
      ? undefined
      : connectionRoutes(saved).find(
          (candidate) => candidate.target._tag === "BearerConnectionTarget",
        );
  const entry = saved === undefined || route === undefined ? saved : routeEntry(saved, route);
  const credential =
    entry?.target._tag === "BearerConnectionTarget"
      ? yield* credentials.get(entry.target.connectionId)
      : Option.none();
  const registration = yield* prepareBearerConnectionUpdate({
    input,
    entry: Option.fromUndefinedOr(entry),
    credential,
  });
  yield* registry.register(registration);
});

export const prepareBearerConnectionUpdate = Effect.fn(
  "clientRuntime.connection.onboarding.prepareBearerConnectionUpdate",
)(function* (options: {
  readonly input: BearerConnectionUpdateInput;
  readonly entry: Option.Option<ConnectionCatalogEntry>;
  readonly credential: Option.Option<ConnectionCredential>;
}) {
  const entry = Option.getOrNull(options.entry);
  if (
    entry === undefined ||
    entry === null ||
    entry.target._tag !== "BearerConnectionTarget" ||
    Option.isNone(entry.profile) ||
    !isBearerProfile(entry.profile.value)
  ) {
    return yield* new ConnectionBlockedError({
      reason: "configuration",
      ...translatableDetail(msg("Only saved bearer environments can be edited.")),
    });
  }

  const credential = options.credential;
  if (Option.isNone(credential)) {
    return yield* new ConnectionBlockedError({
      reason: "authentication",
      ...translatableDetail(msg("The saved bearer credential is unavailable.")),
    });
  }

  // The server names itself, so a new address keeps the saved name.
  const label = entry.target.label;
  const httpBaseUrl = yield* Effect.try({
    try: () => normalizeHttpBaseUrl(options.input.httpBaseUrl),
    catch: (cause) =>
      new ConnectionBlockedError({
        reason: "configuration",
        ...(cause instanceof Error
          ? detailFromError(cause)
          : translatableDetail(msg("The environment URL is invalid."))),
      }),
  });
  const connectionId = entry.target.connectionId;
  return new BearerConnectionRegistration({
    target: new BearerConnectionTarget({
      environmentId: options.input.environmentId,
      label,
      connectionId,
    }),
    profile: new BearerConnectionProfile({
      connectionId,
      environmentId: options.input.environmentId,
      label,
      httpBaseUrl,
      wsBaseUrl: deriveWsBaseUrl(httpBaseUrl),
      ...(entry.profile.value.pairedOver === undefined
        ? {}
        : { pairedOver: entry.profile.value.pairedOver }),
    }),
    credential: credential.value,
  });
});

const provisionSshRegistration = Effect.fn(
  "clientRuntime.connection.onboarding.prepareSshRegistration",
)(function* (input: SshConnectionInput) {
  const gateway = yield* ClientCapabilities.SshEnvironmentGateway;
  const provisioned = yield* gateway.provision(input.target, input.expectedEnvironmentId);
  const connectionId = `ssh:${provisioned.environmentId}:${sshTargetKey(provisioned.bootstrap.target)}`;
  const label = input.label?.trim() || provisioned.label || provisioned.bootstrap.target.alias;

  const registration = new SshConnectionRegistration({
    target: new SshConnectionTarget({
      environmentId: provisioned.environmentId,
      label,
      connectionId,
    }),
    profile: new SshConnectionProfile({
      connectionId,
      environmentId: provisioned.environmentId,
      label,
      target: provisioned.bootstrap.target,
    }),
    credential: new BearerConnectionCredential({ token: provisioned.bearerToken }),
  });
  return {
    registration,
    finishTunnelClaim: provisioned.finishTunnelClaim,
    sshTunnelClaim: provisioned.bootstrap.tunnelClaim,
  };
});

const registerSshConnection = Effect.fn(
  "clientRuntime.connection.onboarding.registerSshConnection",
)(function* (input: SshConnectionInput) {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { registration, finishTunnelClaim, sshTunnelClaim } = yield* restore(
        provisionSshRegistration(input),
      );
      const { environmentId, label } = registration.target;
      // Once the write starts, its outcome must decide whether the tunnel is retained.
      const registered = yield* Effect.gen(function* () {
        if (
          input.expectedEnvironmentId !== undefined &&
          environmentId !== input.expectedEnvironmentId
        ) {
          return yield* differentMachineError(label);
        }
        return yield* registry.register(registration, {
          knownAddressOnly: input.expectedEnvironmentId === undefined,
          ...(sshTunnelClaim === undefined ? {} : { sshTunnelClaim }),
        });
      }).pipe(
        Effect.onExit(
          (exit) => finishTunnelClaim?.(Exit.isSuccess(exit) && exit.value) ?? Effect.void,
        ),
      );
      if (registered) {
        yield* registry.setCompatibility(environmentId, null);
        yield* registry
          .setEnabled(environmentId, true)
          .pipe(Effect.catchTags({ EnvironmentNotRegisteredError: () => Effect.void }));
      }
      return environmentId;
    }),
  );
});

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* EnvironmentRegistry.EnvironmentRegistry;
  const presentation = yield* ClientCapabilities.ClientPresentation;
  const httpClient = yield* HttpClient.HttpClient;
  const ssh = yield* ClientCapabilities.SshEnvironmentGateway;
  const credentials = yield* ConnectionCredentialStore.ConnectionCredentialStore;
  const relayKeys = yield* Effect.serviceOption(ClientCapabilities.RelayRouteKeys);
  const accountWaiting = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  const accountRouteAddresses = yield* SubscriptionRef.make<ReadonlySet<string>>(new Set());
  const withRelayKeys = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Option.isSome(relayKeys)
      ? Effect.provideService(effect, ClientCapabilities.RelayRouteKeys, relayKeys.value)
      : effect;

  // Provisioning retains the delegated onboarding operation spans.
  return ConnectionOnboarding.of({
    registerPairing: Effect.fnUntraced(
      function* (input) {
        return yield* registerPairingConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.ClientPresentation, presentation),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      withRelayKeys,
    ),
    accountWaiting,
    accountRouteAddresses,
    registerAccount: Effect.fnUntraced(
      function* (input) {
        return yield* registerAccountConnection(input, accountWaiting, accountRouteAddresses);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.ClientPresentation, presentation),
      Effect.provideService(HttpClient.HttpClient, httpClient),
      withRelayKeys,
    ),
    pairDirectly: Effect.fnUntraced(
      function* (input) {
        return yield* pairDirectlyConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.ClientPresentation, presentation),
      Effect.provideService(HttpClient.HttpClient, httpClient),
    ),
    registerSsh: Effect.fnUntraced(
      function* (input) {
        return yield* registerSshConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ClientCapabilities.SshEnvironmentGateway, ssh),
    ),
    updateBearer: Effect.fnUntraced(
      function* (input) {
        return yield* updateBearerConnection(input);
      },
      Effect.provideService(EnvironmentRegistry.EnvironmentRegistry, registry),
      Effect.provideService(ConnectionCredentialStore.ConnectionCredentialStore, credentials),
    ),
    reaches: Effect.fnUntraced(
      function* (input) {
        return yield* reachesEnvironment(input);
      },
      Effect.provideService(HttpClient.HttpClient, httpClient),
    ),
  });
});

export const layer = Layer.effect(ConnectionOnboarding, make);
