import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ManagedLimits from "../../policy/managedLimits.ts";
import * as ManagedPolicy from "../../policy/ManagedPolicy.ts";
import { parseRelayUrl, relayEndpoint, relayErrorCode } from "./relayApi.ts";
import { LIBRAOS_RELAY_TOKEN_SECRET, readRelayConfig, writeRelayConfig } from "./relayStore.ts";

// Remote access through the LibraOS Console's relay (libraos/cloud#642): a computer signed in to
// LibraOS registers with POST {console}/v1/relay/hosts, using the device sign-in's access token
// once, and connects to {console}/relay/v1 with the host token it gets, as to a Computing
// Gateway's relay.

const LIBRAOS_RELAY_NOT_ALLOWED_MESSAGE =
  "Remote access isn't included in your LibraOS plan. Choose a plan that includes it on Plans.";

const REGISTER_TIMEOUT = "20 seconds";

export class LibraosRelayError extends Schema.TaggedError<LibraosRelayError>()(
  "LibraosRelayError",
  {
    message: Schema.String,
    /** The Console answered 403 relay_not_allowed: the account's plan has no remote access. */
    notAllowed: Schema.Boolean,
  },
) {}

const fail = (message: string, notAllowed = false) =>
  Effect.fail(new LibraosRelayError({ message, notAllowed }));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A Computing Gateway relay this computer was connected to with `lnext relay connect`, if any. */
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
            `This computer already uses the relay at ${other.relayUrl}. Disconnect it with \`lnext relay disconnect\` first.`,
          ),
    ),
  );

/** Fails, as `lnext relay connect` does, while the managed policy keeps remote clients out. */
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
 * Registers this computer with the Console's relay and keeps what it answers: the host token in
 * the secret store, the relay and host id in relay.json. The relay host connects within seconds.
 * Never logs or returns the token.
 */
export const turnOnLibraosRelay = Effect.fn("LibraosRelay.turnOn")(function* (input: {
  readonly stateDir: string;
  readonly consoleUrl: string;
  /** The device sign-in's access token, used for this request only. */
  readonly accessToken: string;
  readonly deviceName: string;
}) {
  yield* ensureRemoteClientsAllowed;
  const relayUrl = parseRelayUrl(input.consoleUrl);
  if (typeof relayUrl === "string") return yield* fail(relayUrl);
  yield* ensureNoOtherRelay(input.stateDir);

  const http = yield* HttpClient.HttpClient;
  const request = HttpClientRequest.post(relayEndpoint(input.consoleUrl, "/v1/relay/hosts")).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bearerToken(input.accessToken),
    HttpClientRequest.bodyJsonUnsafe({ device_name: input.deviceName }),
  );
  const answer = yield* http.execute(request).pipe(
    // The token must not follow a redirect elsewhere.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeout(REGISTER_TIMEOUT),
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.orElseSucceed((): unknown => undefined),
        Effect.map((body) => ({ status: response.status, body })),
      ),
    ),
    Effect.catch(() =>
      fail("Couldn't reach LibraOS to turn on remote access. Check your connection."),
    ),
  );
  if (answer.status === 403 && relayErrorCode(answer.body) === "relay_not_allowed") {
    return yield* fail(LIBRAOS_RELAY_NOT_ALLOWED_MESSAGE, true);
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
  return { hostId };
});
