import { LIBRAOS_DEVICE_CLIENT_ID } from "@t3tools/contracts/libraosGateway";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import {
  ACCOUNT_SECRET_NAME,
  cloudRefusal,
  DEVICE_GRANT_TYPE,
  type DeviceCode,
  parseDeviceCode,
  parseStoredAccount,
  readTokenAnswer,
  SLOW_DOWN_SECONDS,
} from "../../gateway/deviceSignIn.ts";
import {
  ensureNoOtherRelay,
  ensureRemoteClientsAllowed,
  setLibraosActivityPublishing,
  turnOnLibraosRelay,
} from "./libraosRelay.ts";
import { makeRelayHostRpc } from "./relayHostRpc.ts";

// `libraos remote-control`: what Settings → Phone and the composer's /remote-control do, from a
// terminal on a computer that may have no desktop app. It changes the same files and secrets the
// server reads, so a running server follows within seconds, as after `libraos relay connect`.

const CONSOLE_TIMEOUT = Duration.seconds(20);

export class RemoteControlError extends Schema.TaggedError<RemoteControlError>()(
  "RemoteControlError",
  { message: Schema.String },
) {}

const fail = (message: string) => Effect.fail(new RemoteControlError({ message }));

export type RemoteControlOutcome =
  | { readonly kind: "alreadyOn" }
  | { readonly kind: "turnedOn" }
  | { readonly kind: "signedIn"; readonly email: string }
  /** A relay set up with `libraos relay connect`: remote access is on through it, not LibraOS. */
  | { readonly kind: "otherRelay"; readonly relayUrl: string }
  | { readonly kind: "alreadyOff" }
  | { readonly kind: "turnedOff" };

const relayRpc = Effect.fn("RemoteControl.relayRpc")(function* (stateDir: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  return makeRelayHostRpc(stateDir, {
    setActivityPublishing: (on) =>
      setLibraosActivityPublishing(on).pipe(
        Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
      ),
  });
});

const relayStatus = (stateDir: string) =>
  relayRpc(stateDir).pipe(
    Effect.flatMap((rpc) => rpc.status()),
    Effect.mapError((error) => new RemoteControlError({ message: error.message })),
  );

/** The account a LibraOS sign-in on this computer kept; null when it has none. */
const readSignedInAccount = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets.get(ACCOUNT_SECRET_NAME).pipe(Effect.orElseSucceed(Option.none));
  return Option.isNone(raw) ? null : parseStoredAccount(new TextDecoder().decode(raw.value));
});

export const remoteControlStatus = Effect.fn("RemoteControl.status")(function* (stateDir: string) {
  const status: RelayHostStatus = yield* relayStatus(stateDir);
  return { status, account: yield* readSignedInAccount };
});

/** Off as the Settings → Phone switch turns it off: the registration stays for turning it on. */
export const remoteControlOff = Effect.fn("RemoteControl.off")(function* (stateDir: string) {
  const { relay } = yield* relayStatus(stateDir);
  if (relay === null) return { kind: "alreadyOff" } satisfies RemoteControlOutcome;
  if (!relay.libraos) {
    return { kind: "otherRelay", relayUrl: relay.relayUrl } satisfies RemoteControlOutcome;
  }
  if (relay.off) return { kind: "alreadyOff" } satisfies RemoteControlOutcome;
  const rpc = yield* relayRpc(stateDir);
  yield* rpc
    .setOff(true)
    .pipe(Effect.mapError((error) => new RemoteControlError({ message: error.message })));
  return { kind: "turnedOff" } satisfies RemoteControlOutcome;
});

const consoleCall = Effect.fn("RemoteControl.consoleCall")(function* (
  request: HttpClientRequest.HttpClientRequest,
  consoleUrl: string,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.timeout(CONSOLE_TIMEOUT),
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.orElseSucceed((): unknown => undefined),
        Effect.map((body) => ({ status: response.status, body })),
      ),
    ),
    Effect.catch(() =>
      fail(`Couldn't reach LibraOS at ${new URL(consoleUrl).host}. Check your connection.`),
    ),
  );
});

const consoleForm = (consoleUrl: string, route: string, params: Record<string, string>) =>
  HttpClientRequest.post(`${consoleUrl}${route}`).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bodyUrlParams(params),
  );

/** Polls as the server's sign-in does: Console's interval, slower after each slow_down. */
const waitForToken = Effect.fn("RemoteControl.waitForToken")(function* (
  consoleUrl: string,
  code: DeviceCode,
) {
  const expiresAt = (yield* Clock.currentTimeMillis) + code.expiresInSeconds * 1000;
  let interval = code.intervalSeconds;
  while (true) {
    yield* Effect.sleep(Duration.seconds(interval));
    if ((yield* Clock.currentTimeMillis) >= expiresAt) {
      return yield* fail("The sign-in code expired before it was approved.");
    }
    const answer = yield* consoleCall(
      consoleForm(consoleUrl, "/v1/device/token", {
        grant_type: DEVICE_GRANT_TYPE,
        device_code: code.deviceCode,
        client_id: LIBRAOS_DEVICE_CLIENT_ID,
      }),
      consoleUrl,
    ).pipe(Effect.option);
    if (Option.isNone(answer)) continue;
    const read = readTokenAnswer(answer.value.status, answer.value.body);
    switch (read._tag) {
      case "Token":
        return read;
      case "Pending":
        continue;
      case "SlowDown":
        interval += SLOW_DOWN_SECONDS;
        continue;
      case "Ended":
        return yield* fail(read.message);
    }
  }
});

/**
 * On as Settings → Phone turns it on: a registration that is only switched off is switched on
 * again with no sign-in; otherwise a device sign-in approved in a browser registers this computer
 * with the Console's relay, through the same `turnOnLibraosRelay` the app's sign-in uses.
 */
export const remoteControlOn = Effect.fn("RemoteControl.on")(function* (input: {
  readonly stateDir: string;
  readonly consoleUrl: string;
  readonly deviceName: string;
  readonly environmentId: string;
  readonly environmentKey: string;
  /** Shows the code to approve; called once, before waiting for the approval. */
  readonly showCode: (code: DeviceCode) => Effect.Effect<void>;
}) {
  const { relay } = yield* relayStatus(input.stateDir);
  if (relay !== null && !relay.libraos) {
    return { kind: "otherRelay", relayUrl: relay.relayUrl } satisfies RemoteControlOutcome;
  }
  if (relay !== null && !relay.removed) {
    if (!relay.off) return { kind: "alreadyOn" } satisfies RemoteControlOutcome;
    const rpc = yield* relayRpc(input.stateDir);
    yield* rpc
      .setOff(false)
      .pipe(Effect.mapError((error) => new RemoteControlError({ message: error.message })));
    return { kind: "turnedOn" } satisfies RemoteControlOutcome;
  }
  // Before a code is shown: nobody approves a sign-in that could not turn it on.
  const relayRefusal = (error: { readonly message: string }) =>
    new RemoteControlError({ message: error.message });
  yield* ensureRemoteClientsAllowed.pipe(Effect.mapError(relayRefusal));
  yield* ensureNoOtherRelay(input.stateDir).pipe(Effect.mapError(relayRefusal));

  const started = yield* consoleCall(
    consoleForm(input.consoleUrl, "/v1/device/code", { client_id: LIBRAOS_DEVICE_CLIENT_ID }),
    input.consoleUrl,
  );
  if (started.status < 200 || started.status >= 300) {
    return yield* fail(cloudRefusal(started.status, started.body, "start a sign-in"));
  }
  const code = parseDeviceCode(started.body, input.consoleUrl);
  if (code === null) return yield* fail("LibraOS answered with an unreadable sign-in code.");
  yield* input.showCode(code);
  const token = yield* waitForToken(input.consoleUrl, code);
  yield* turnOnLibraosRelay({
    stateDir: input.stateDir,
    consoleUrl: input.consoleUrl,
    accessToken: token.token,
    deviceName: input.deviceName,
    environmentId: input.environmentId,
    environmentKey: input.environmentKey,
  }).pipe(Effect.mapError(relayRefusal));
  return { kind: "signedIn", email: token.account.email } satisfies RemoteControlOutcome;
});
