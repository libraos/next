import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";

/**
 * This computer's own LibraOS device sign-in, kept from sign-in until sign-out so a Cloud
 * workspace's sign-in can be minted from it with no browser step (libraos/cloud#896). Secret like
 * the workspace sign-ins kept beside it: never logged, never in an answer.
 */
export const DEVICE_SESSION_SECRET_NAME = "libraos-device-session";

export const DeviceSession = Schema.Struct({
  consoleUrl: Schema.String,
  /** Lowercase. */
  email: Schema.String,
  tenantId: Schema.String,
  accessToken: Schema.String,
  refreshToken: Schema.String,
  accessExpiresAt: Schema.Number,
});
export type DeviceSession = typeof DeviceSession.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(DeviceSession));
const encode = Schema.encodeSync(Schema.fromJsonString(DeviceSession));

// A refresh token is single use, and a spent one coming back signs this computer out on Console:
// one trade at a time, and a sign-in or sign-out here waits for the trade's write.
export const deviceSessionLock = Semaphore.makeUnsafe(1);

/** Null when there is none, or it can't be read: either way nothing is minted from it. */
export const readDeviceSession = Effect.fn("DeviceSession.read")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets
    .get(DEVICE_SESSION_SECRET_NAME)
    .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
  if (Option.isNone(raw)) return null;
  return Option.getOrNull(decode(new TextDecoder().decode(raw.value)));
});

/** Without the lock: for a caller that holds it. */
export const writeDeviceSession = Effect.fn("DeviceSession.write")(function* (
  session: DeviceSession,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.set(DEVICE_SESSION_SECRET_NAME, new TextEncoder().encode(encode(session)));
});

/** Without the lock: for a caller that holds it. */
export const removeDeviceSession = Effect.fn("DeviceSession.remove")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.remove(DEVICE_SESSION_SECRET_NAME);
});

export const keepDeviceSession = (session: DeviceSession) =>
  deviceSessionLock.withPermit(writeDeviceSession(session));

export const forgetDeviceSession = () => deviceSessionLock.withPermit(removeDeviceSession());
