import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import {
  PUBLISH_AGENT_ACTIVITY_SECRET,
  RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
  RELAY_ISSUER_SECRET,
  RELAY_URL_SECRET,
} from "../../cloud/config.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { retryConsoleRateLimit } from "../consoleRateLimit.ts";
import { parseRelayUrl, relayEndpoint, relayErrorCode } from "./relayApi.ts";
import {
  LIBRAOS_RELAY_TOKEN_SECRET,
  listPendingRelayDevices,
  listRelayDevices,
  listRelaySessionLinks,
  loadOrCreateHostKey,
  type RelayDevice,
  readRelayConfig,
  readRelayPreferences,
  removeAccountRelayDevices,
  removePendingRelayDevice,
  removeRelayConfig,
  removeRelaySessionLink,
  toBase64Url,
  writeRelayConfig,
  writeRelayPreferences,
} from "./relayStore.ts";

// A computer signed in to LibraOS registers with the Console's relay using the sign-in's access
// token once, then connects with the host token it gets. The registration names its Noise key,
// its environment and the key that signs its agent-activity proofs; never an address.

const LIBRAOS_RELAY_NOT_ALLOWED_MESSAGE =
  "Remote access isn't included in your LibraOS plan. Choose a plan that includes it on Plans.";

const REGISTER_TIMEOUT = "20 seconds";

export class LibraosRelayError extends Schema.TaggedError<LibraosRelayError>()(
  "LibraosRelayError",
  {
    message: Schema.String,
    /** The Console answered 403 relay_not_allowed: the account's plan has no remote access. */
    notAllowed: Schema.Boolean,
    /** The Console's 409: the plan's computers are used up, or another computer has this id. */
    conflict: Schema.optionalKey(Schema.Literals(["too_many_computers", "environment_in_use"])),
  },
) {}

const fail = (message: string, notAllowed = false) =>
  Effect.fail(new LibraosRelayError({ message, notAllowed }));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A Computing Gateway relay this computer was connected to with `libraos relay connect`, if any. */
const otherRelayInUse = (stateDir: string) =>
  Effect.promise(() => readRelayConfig(stateDir).catch(() => null)).pipe(
    Effect.map((config) => (config === null || config.source === "libraos" ? null : config)),
  );

/** Fails while a Computing Gateway relay is in use: turning on LibraOS's would replace it. */
export const ensureNoOtherRelay = (stateDir: string) =>
  otherRelayInUse(stateDir).pipe(
    Effect.flatMap((other) =>
      other === null
        ? Effect.void
        : fail(
            `This computer already uses the relay at ${other.relayUrl}. Disconnect it with \`libraos relay disconnect\` first.`,
          ),
    ),
  );

/** Fails, as `libraos relay connect` does, while the managed policy keeps remote clients out. */
export const ensureRemoteClientsAllowed = Effect.gen(function* () {
  const policy = yield* ManagedPolicy.ManagedPolicy;
  if (ManagedLimits.allowsRemoteClients(policy)) return;
  return yield* fail(
    ManagedLimits.refuseRemoteClients(
      policy,
      "so this computer cannot turn on remote access through LibraOS",
    ).message,
  );
});

/**
 * `POST {console}/v1/relay/hosts` with a device sign-in's access token: the Console answers the
 * host's id and its token, the token once. The caller keeps it; nothing here logs or stores it.
 */
const registerLibraosHost = Effect.fn("LibraosRelay.register")(function* (input: {
  readonly stateDir: string;
  readonly consoleUrl: string;
  /** The device sign-in's access token, used for this request only. */
  readonly accessToken: string;
  readonly deviceName: string;
  /** The host's static Noise public key, base64url. */
  readonly hostKey: string;
  /** The host server's environment id: phones list and open the computer by it. */
  readonly environmentId: string;
  /** The SPKI PEM of the key the host server signs agent-activity proofs with. */
  readonly environmentKey: string;
  /** Automatic registration respects the local Off preference even while retrying. */
  readonly automatic?: boolean;
}) {
  const relayUrl = parseRelayUrl(input.consoleUrl);
  if (typeof relayUrl === "string") return yield* fail(relayUrl);
  const http = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(relayEndpoint(input.consoleUrl, "/v1/relay/hosts")).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bearerToken(input.accessToken),
    HttpClientRequest.bodyJsonUnsafe({
      device_name: input.deviceName,
      host_key: input.hostKey,
      environment_id: input.environmentId,
      environment_key: input.environmentKey,
    }),
  );
  const send = http.execute(request).pipe(
    // The token must not follow a redirect elsewhere.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.orElseSucceed((): unknown => undefined),
        Effect.map((body) => ({
          status: response.status,
          retryAfter: response.headers["retry-after"],
          body,
        })),
      ),
    ),
    Effect.timeout(REGISTER_TIMEOUT),
    Effect.catch(() =>
      fail("Couldn't reach LibraOS to turn on remote access. Check your connection."),
    ),
  );
  const checkRegistration = Effect.gen(function* () {
    if (input.automatic && (yield* relayTurnedOff(input.stateDir))) {
      return yield* fail("Remote access is turned off on this computer.");
    }
    yield* ensureNoOtherRelay(input.stateDir);
  });
  const answer = yield* retryConsoleRateLimit(checkRegistration.pipe(Effect.andThen(send)));
  if (answer.status === 403 && relayErrorCode(answer.body) === "relay_not_allowed") {
    return yield* fail(LIBRAOS_RELAY_NOT_ALLOWED_MESSAGE, true);
  }
  const conflict = answer.status === 409 ? relayErrorCode(answer.body) : "";
  if (conflict === "too_many_computers" || conflict === "environment_in_use") {
    return yield* new LibraosRelayError({
      message:
        conflict === "too_many_computers"
          ? "Your LibraOS plan's computers are all in use, so remote access wasn't turned on. Remove one on My computers, then turn it on again."
          : "Another computer on your LibraOS account has this computer's id, so remote access wasn't turned on. Remove it on My computers, then turn it on again.",
      notAllowed: false,
      conflict,
    });
  }
  if (answer.status === 404 || answer.status === 501) {
    return yield* fail("LibraOS can't turn on remote access for this computer yet.");
  }
  if (answer.status < 200 || answer.status >= 300) {
    const said =
      isRecord(answer.body) && typeof answer.body.message === "string"
        ? answer.body.message.split("\n")[0]!.slice(0, 300)
        : "";
    return yield* fail(
      said
        ? `LibraOS did not turn on remote access: ${said}`
        : `LibraOS did not turn on remote access (HTTP ${String(answer.status)}).`,
    );
  }
  const hostId = isRecord(answer.body) ? answer.body.host_id : undefined;
  const hostToken = isRecord(answer.body) ? answer.body.host_token : undefined;
  if (typeof hostId !== "string" || hostId === "" || typeof hostToken !== "string" || !hostToken) {
    return yield* fail("LibraOS answered with an unreadable relay registration.");
  }
  return { hostId, hostToken };
});

/**
 * Keeps a host registration with the Console's relay: the host token in the secret store, the
 * relay and host id in relay.json. The relay host connects within seconds. Never logs the token.
 */
export const adoptLibraosHost = Effect.fn("LibraosRelay.adopt")(function* (input: {
  readonly stateDir: string;
  readonly consoleUrl: string;
  readonly hostId: string;
  readonly hostToken: string;
  readonly automatic?: boolean;
}) {
  return yield* persistLibraosRelay(input, input.hostId, input.hostToken).pipe(
    Effect.uninterruptible,
  );
});

// Sign-out waits for a local write already in progress before deleting the relay settings.
const persistLibraosRelay = Effect.fn("LibraosRelay.persist")(function* (
  input: { readonly stateDir: string; readonly consoleUrl: string; readonly automatic?: boolean },
  hostId: string,
  hostToken: string,
) {
  yield* ensureNoOtherRelay(input.stateDir);
  if (input.automatic && (yield* relayTurnedOff(input.stateDir))) {
    return yield* fail("Remote access is turned off on this computer.");
  }
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets
    .set(LIBRAOS_RELAY_TOKEN_SECRET, new TextEncoder().encode(hostToken))
    .pipe(Effect.catch(() => fail("Could not store the relay's host token on this computer.")));
  yield* Effect.tryPromise({
    try: () =>
      writeRelayConfig(input.stateDir, {
        relayUrl: input.consoleUrl,
        token: hostToken,
        hostId,
        source: "libraos",
      }),
    catch: () =>
      new LibraosRelayError({ message: "Could not save the relay settings.", notAllowed: false }),
  }).pipe(Effect.tapError(() => secrets.remove(LIBRAOS_RELAY_TOKEN_SECRET).pipe(Effect.ignore)));
  // The phones signed in to the account are told what the agents here are doing: the server
  // publishes each thread's state to the Console with the host token and its environment key.
  const text = (value: string) => new TextEncoder().encode(value);
  yield* Effect.all([
    secrets.set(RELAY_URL_SECRET, text(input.consoleUrl)),
    secrets.set(RELAY_ISSUER_SECRET, text(input.consoleUrl)),
    secrets.set(RELAY_ENVIRONMENT_CREDENTIAL_SECRET, text(hostToken)),
    secrets.set(PUBLISH_AGENT_ACTIVITY_SECRET, text("true")),
  ]).pipe(
    // Remote access works without notifications; the next sign-in sets them up again.
    Effect.catch(() => Effect.logWarning("LibraOS relay: could not set up phone notifications")),
  );
  // Turning it on is the person's choice too: an earlier "off" no longer holds.
  if (!input.automatic) {
    yield* Effect.tryPromise({
      try: () => writeRelayPreferences(input.stateDir, { off: false }),
      catch: () =>
        new LibraosRelayError({ message: "Could not save the relay settings.", notAllowed: false }),
    });
  }
  return { hostId };
});

/**
 * Registers this computer with the Console's relay and keeps what it answers. Never logs or
 * returns the token.
 */
export const turnOnLibraosRelay = Effect.fn("LibraosRelay.turnOn")(function* (input: {
  readonly stateDir: string;
  readonly consoleUrl: string;
  /** The device sign-in's access token, used for this request only. */
  readonly accessToken: string;
  readonly deviceName: string;
  /** This server's environment id: phones list and open the computer by it. */
  readonly environmentId: string;
  /** The SPKI PEM of the key this server signs agent-activity proofs with. */
  readonly environmentKey: string;
  /** Automatic registration respects the local Off preference even while retrying. */
  readonly automatic?: boolean;
}) {
  yield* ensureRemoteClientsAllowed;
  const relayUrl = parseRelayUrl(input.consoleUrl);
  if (typeof relayUrl === "string") return yield* fail(relayUrl);
  yield* ensureNoOtherRelay(input.stateDir);
  const hostKey = yield* Effect.tryPromise({
    try: () => loadOrCreateHostKey(input.stateDir),
    catch: () =>
      new LibraosRelayError({
        message: "Could not read this computer's relay key.",
        notAllowed: false,
      }),
  });
  const registered = yield* registerLibraosHost({
    stateDir: input.stateDir,
    consoleUrl: input.consoleUrl,
    accessToken: input.accessToken,
    deviceName: input.deviceName,
    hostKey: toBase64Url(hostKey.publicKey),
    environmentId: input.environmentId,
    environmentKey: input.environmentKey,
    ...(input.automatic === undefined ? {} : { automatic: input.automatic }),
  });
  return yield* adoptLibraosHost({
    stateDir: input.stateDir,
    consoleUrl: input.consoleUrl,
    ...registered,
    ...(input.automatic === undefined ? {} : { automatic: input.automatic }),
  });
});

/** Whether the person turned remote access off here; signing in leaves it off then. */
export const relayTurnedOff = (stateDir: string) =>
  Effect.promise(() => readRelayPreferences(stateDir).then((preferences) => preferences.off));

/**
 * Stops or resumes telling the account's phones what the agents here do, with remote access: a
 * computer whose remote access is off sends the Console nothing.
 */
export const setLibraosActivityPublishing = Effect.fn("LibraosRelay.setActivityPublishing")(
  function* (on: boolean) {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    yield* secrets
      .set(PUBLISH_AGENT_ACTIVITY_SECRET, new TextEncoder().encode(on ? "true" : "false"))
      .pipe(Effect.ignore);
  },
);

/**
 * Signing out of LibraOS: the Console's relay, its account phones and what is published go; code
 * pairings and a hand-set relay stay. `endSession` ends an account phone's session here, since a
 * phone on the same network reaches this computer without the relay. After a failure, calling it
 * again goes on with what is left.
 */
export const forgetLibraosRelay = Effect.fn("LibraosRelay.forget")(function* <E = never>(
  stateDir: string,
  endSession: (sessionId: string) => Effect.Effect<unknown, E> = () => Effect.void,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const files = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: () =>
        new LibraosRelayError({
          message: "Could not remove the relay settings.",
          notAllowed: false,
        }),
    });
  const endSessionsOf = Effect.fnUntraced(function* (devices: ReadonlyArray<RelayDevice>) {
    const hashes = new Set(
      devices.flatMap((device) =>
        device.kind === "account" ? (device.pairingCodeHash ?? []) : [],
      ),
    );
    for (const link of yield* files(() => listRelaySessionLinks(stateDir))) {
      if (!hashes.has(link.pairingCodeHash)) continue;
      yield* endSession(link.sessionId);
      yield* files(() => removeRelaySessionLink(stateDir, link.sessionId));
    }
  });
  yield* files(async () => {
    const config = await readRelayConfig(stateDir).catch(() => null);
    // None: a LibraOS relay whose token is already gone, or settings no relay can use.
    if (config === null || config.source === "libraos") await removeRelayConfig(stateDir);
    for (const pending of await listPendingRelayDevices(stateDir)) {
      await removePendingRelayDevice(stateDir, pending.deviceId);
    }
  });
  // The sessions before the devices: only the device says whose a session is. Again after them,
  // for one a phone made in between.
  yield* endSessionsOf(yield* files(() => listRelayDevices(stateDir)));
  yield* endSessionsOf(yield* files(() => removeAccountRelayDevices(stateDir)));
  yield* Effect.forEach(
    [
      LIBRAOS_RELAY_TOKEN_SECRET,
      RELAY_URL_SECRET,
      RELAY_ISSUER_SECRET,
      RELAY_ENVIRONMENT_CREDENTIAL_SECRET,
      PUBLISH_AGENT_ACTIVITY_SECRET,
    ],
    (name) => secrets.remove(name),
  ).pipe(Effect.ignore);
});
