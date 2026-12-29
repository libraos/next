import { LIBRAOS_DEVICE_CLIENT_ID } from "@t3tools/contracts/libraosGateway";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClient from "effect/http/HttpClient";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  deviceSessionLock,
  readDeviceSession,
  removeDeviceSession,
  writeDeviceSession,
} from "../gateway/deviceSession.ts";
import {
  DEVICE_GRANT_TYPE,
  type DeviceCode,
  parseDeviceCode,
  parseGatewayKey,
  readTokenAnswer,
  SLOW_DOWN_SECONDS,
} from "../gateway/deviceSignIn.ts";
import { relayEndpoint, relayErrorCode } from "./relay/relayApi.ts";

// The Console ties a relay host to the device sign-in that registered it, and a second registration
// from one sign-in replaces the first: so each workspace gets a sign-in of its own (core#1941).
// This computer keeps its tokens, never the workspace; signing it out revokes the host.

const CONSOLE_TIMEOUT = Duration.seconds(20);

export class WorkspaceRelayError extends Schema.TaggedError<WorkspaceRelayError>()(
  "WorkspaceRelayError",
  { message: Schema.String },
) {}

const fail = (message: string) => Effect.fail(new WorkspaceRelayError({ message }));

/**
 * What this computer keeps for a workspace's sign-in, in its own secret store, from before the
 * registration until LibraOS confirms the host is gone. `hostId` is empty until registered.
 * `pending` covers incomplete registration and disconnect. `stuck` needs manual cleanup.
 */
export const WorkspaceHostRecord = Schema.Struct({
  consoleUrl: Schema.String,
  accountEmail: Schema.optionalKey(Schema.String),
  tenantId: Schema.optionalKey(Schema.String),
  hostId: Schema.String,
  hostKey: Schema.optionalKey(Schema.String),
  /** The hosts it was before, which LibraOS dropped: an app may still have the workspace saved there. */
  replacedHostIds: Schema.optionalKey(Schema.Array(Schema.String)),
  /** LibraOS dropped this host, and a new registration was begun: until one is in use, this stays. */
  dropped: Schema.optionalKey(Schema.Boolean),
  environmentId: Schema.String,
  refreshToken: Schema.String,
  accessToken: Schema.String,
  accessExpiresAt: Schema.Number,
  revoke: Schema.Literals(["none", "pending", "stuck"]),
  /** The Gateway key this sign-in made for the server inside, revoked before the sign-in ends. */
  gatewayKeyId: Schema.optionalKey(Schema.String),
  /** Keys it made before, out of use: each id stays until Console confirms that key revoked. */
  oldGatewayKeyIds: Schema.optionalKey(Schema.Array(Schema.String)),
  /** By id: each key's first characters, as Console's API keys page shows them beside its name. */
  gatewayKeyHints: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  /** LibraOS Engine inside may run its workers on that key: this computer set it, and clears it. */
  workersKey: Schema.optionalKey(Schema.Boolean),
});
export type WorkspaceHostRecord = typeof WorkspaceHostRecord.Type;

/** Every Gateway key a record names, each still to revoke before its sign-in ends. */
const gatewayKeyIdsOf = (record: WorkspaceHostRecord): ReadonlyArray<string> => [
  ...(record.gatewayKeyId === undefined ? [] : [record.gatewayKeyId]),
  ...(record.oldGatewayKeyIds ?? []),
];

/** The record naming a key out of use, still to revoke; as it is when there is none. */
export const withOldGatewayKey = (
  record: WorkspaceHostRecord,
  keyId: string | undefined,
): WorkspaceHostRecord =>
  keyId === undefined || record.oldGatewayKeyIds?.includes(keyId)
    ? record
    : { ...record, oldGatewayKeyIds: [...(record.oldGatewayKeyIds ?? []), keyId] };

/** The record naming a key's hint, when Console gave one. */
export const withGatewayKeyHint = (
  record: WorkspaceHostRecord,
  keyId: string,
  hint: string | undefined,
): WorkspaceHostRecord =>
  hint === undefined
    ? record
    : { ...record, gatewayKeyHints: { ...record.gatewayKeyHints, [keyId]: hint } };

/**
 * The record once Console confirms a key revoked. While Engine's workers may hold a key this
 * computer gave, every hint stays: it tells that key from one the person sets.
 */
export const withoutGatewayKey = (
  record: WorkspaceHostRecord,
  keyId: string,
): WorkspaceHostRecord => {
  const { gatewayKeyId, oldGatewayKeyIds, gatewayKeyHints, ...rest } = record;
  const old = (oldGatewayKeyIds ?? []).filter((id) => id !== keyId);
  const hints = Object.entries(gatewayKeyHints ?? {}).filter(
    ([id]) => id !== keyId || record.workersKey === true,
  );
  return {
    ...rest,
    ...(gatewayKeyId === undefined || gatewayKeyId === keyId ? {} : { gatewayKeyId }),
    ...(old.length === 0 ? {} : { oldGatewayKeyIds: old }),
    ...(hints.length === 0 ? {} : { gatewayKeyHints: Object.fromEntries(hints) }),
  };
};

const recordName = (name: string) => `libraos-workspace-host-${name}`;
const decodeRecord = Schema.decodeUnknownOption(Schema.fromJsonString(WorkspaceHostRecord));
const encodeRecord = Schema.encodeSync(Schema.fromJsonString(WorkspaceHostRecord));

/** Fails when the secret store can't be read, or the record there can't: neither is "none". */
export const readWorkspaceHost = Effect.fn("WorkspaceRelay.read")(function* (name: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const unreadable = new WorkspaceRelayError({
    message: "Could not read the workspace's sign-in on this computer.",
  });
  const raw = yield* secrets.get(recordName(name)).pipe(Effect.mapError(() => unreadable));
  if (Option.isNone(raw)) return null;
  const record = decodeRecord(new TextDecoder().decode(raw.value));
  if (Option.isNone(record)) return yield* unreadable;
  return record.value;
});

// The workspaces with a record, so revocations go on after a restart: the store can't list.
const INDEX_NAME = "libraos-workspace-hosts";
const WorkspaceIndex = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeIndex = Schema.decodeUnknownOption(WorkspaceIndex);
const encodeIndex = Schema.encodeSync(WorkspaceIndex);
const indexLock = Semaphore.makeUnsafe(1);
const indexError = new WorkspaceRelayError({
  message: "Could not keep the list of workspace sign-ins on this computer.",
});

/** The names of the workspaces that have a record. */
export const workspaceHostNames = Effect.fn("WorkspaceRelay.names")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets.get(INDEX_NAME).pipe(Effect.mapError(() => indexError));
  if (Option.isNone(raw)) return [] as ReadonlyArray<string>;
  const decoded = decodeIndex(new TextDecoder().decode(raw.value));
  if (Option.isNone(decoded)) return yield* indexError;
  return decoded.value;
});

const setIndex = Effect.fn("WorkspaceRelay.setIndex")(function* (
  change: (names: ReadonlyArray<string>) => ReadonlyArray<string>,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const before = yield* workspaceHostNames();
  const after = change(before);
  if (after.length === before.length && after.every((name, i) => name === before[i])) return;
  yield* secrets
    .set(INDEX_NAME, new TextEncoder().encode(encodeIndex(after)))
    .pipe(Effect.mapError(() => indexError));
}, indexLock.withPermit);

export const writeWorkspaceHost = Effect.fn("WorkspaceRelay.write")(function* (
  name: string,
  record: WorkspaceHostRecord,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* setIndex((names) => (names.includes(name) ? names : [...names, name]));
  yield* secrets.set(recordName(name), new TextEncoder().encode(encodeRecord(record))).pipe(
    Effect.tapError((error) =>
      Effect.logDebug("Workspace relay key could not be stored", { tag: error._tag }),
    ),
    Effect.mapError(
      () =>
        new WorkspaceRelayError({
          message: "Could not keep the workspace's sign-in on this computer.",
        }),
    ),
  );
});

export const removeWorkspaceHost = Effect.fn("WorkspaceRelay.remove")(function* (name: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  yield* secrets.remove(recordName(name)).pipe(
    Effect.tapError((error) =>
      Effect.logDebug("Workspace relay key could not be removed", { tag: error._tag }),
    ),
    Effect.mapError(
      () => new WorkspaceRelayError({ message: "Could not remove the workspace's sign-in." }),
    ),
  );
  yield* setIndex((names) => names.filter((entry) => entry !== name)).pipe(Effect.ignore);
});

/**
 * A removed workspace's record moves to a key of its own, so its revocation goes on without the
 * workspace, and a new workspace given the same name neither revokes it nor overwrites it.
 * Workspace names hold no dot.
 */
export const retiredKey = (name: string, suffix: string) => `${name}.${suffix}`;
/** The workspace a record's key belongs to. */
export const workspaceOfKey = (key: string) => key.split(".", 1)[0] ?? key;

// The relay routes of workspaces whose removal LibraOS confirmed, until the desktop app drops them.
const ROUTES_NAME = "libraos-workspace-routes";
const RelayRoute = Schema.Struct({ environmentId: Schema.String, relayHostId: Schema.String });
export type RelayRoute = typeof RelayRoute.Type;
/** Every relay route a record's workspace can be saved under, to go once its host is gone. */
export const relayRoutesOf = (record: WorkspaceHostRecord): ReadonlyArray<RelayRoute> =>
  record.environmentId === ""
    ? []
    : [record.hostId, ...(record.replacedHostIds ?? [])]
        .filter((hostId) => hostId !== "")
        .map((relayHostId) => ({ environmentId: record.environmentId, relayHostId }));

const RelayRoutes = Schema.fromJsonString(Schema.Array(RelayRoute));
const decodeRoutes = Schema.decodeUnknownOption(RelayRoutes);
const encodeRoutes = Schema.encodeSync(RelayRoutes);
const routesLock = Semaphore.makeUnsafe(1);
const routesError = new WorkspaceRelayError({
  message: "Could not keep the list of removed workspace connections on this computer.",
});
const sameRoute = (a: RelayRoute, b: RelayRoute) =>
  a.environmentId === b.environmentId && a.relayHostId === b.relayHostId;

const readRoutes = Effect.fn("WorkspaceRelay.readRoutes")(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets.get(ROUTES_NAME).pipe(Effect.mapError(() => routesError));
  if (Option.isNone(raw)) return [] as ReadonlyArray<RelayRoute>;
  const decoded = decodeRoutes(new TextDecoder().decode(raw.value));
  if (Option.isNone(decoded)) return yield* routesError;
  return decoded.value;
});

/** Adds the confirmed routes and drops the `removed` ones; answers the routes still to remove. */
export const updateConfirmedRoutes = Effect.fn("WorkspaceRelay.updateRoutes")(function* (change: {
  readonly add?: ReadonlyArray<RelayRoute>;
  readonly removed?: ReadonlyArray<RelayRoute>;
}) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const before = yield* readRoutes();
  const kept = before.filter((route) => !change.removed?.some((gone) => sameRoute(gone, route)));
  const after = [...kept];
  for (const route of change.add ?? [])
    if (!after.some((each) => sameRoute(each, route)))
      after.push({ environmentId: route.environmentId, relayHostId: route.relayHostId });
  if (after.length !== before.length || after.some((route, i) => !sameRoute(route, before[i]!)))
    yield* secrets
      .set(ROUTES_NAME, new TextEncoder().encode(encodeRoutes(after)))
      .pipe(Effect.mapError(() => routesError));
  return after as ReadonlyArray<RelayRoute>;
}, routesLock.withPermit);

type Answer = { readonly status: number; readonly body: unknown; readonly retryAfter: number };

/** One Console call; null when LibraOS couldn't be reached. Never puts a body in a message. */
const consoleCall = Effect.fn("WorkspaceRelay.consoleCall")(function* (
  request: HttpClientRequest.HttpClientRequest,
) {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    // A bearer must not follow a redirect elsewhere.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.flatMap((response) =>
      response.json.pipe(
        Effect.orElseSucceed((): unknown => undefined),
        Effect.map((body): Answer => ({
          status: response.status,
          body,
          retryAfter: Number(response.headers["retry-after"] ?? "") || 0,
        })),
      ),
    ),
    Effect.timeout(CONSOLE_TIMEOUT),
    Effect.orElseSucceed(() => null),
  );
});

const form = (consoleUrl: string, route: string, params: Record<string, string>) =>
  HttpClientRequest.post(`${consoleUrl}${route}`).pipe(
    HttpClientRequest.acceptJson,
    HttpClientRequest.bodyUrlParams(params),
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const refreshOf = (body: unknown) =>
  isRecord(body) && typeof body.refresh_token === "string" ? body.refresh_token.trim() : "";

/** When the access token stops working; Console's `expires_in`, or an hour when it named none. */
const expiresAtOf = (body: unknown, now: number) => {
  const seconds = isRecord(body) ? Number(body.expires_in) : Number.NaN;
  return now + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000;
};

// Console's display code (device.NewUserCode): 8 consonants in two groups, nothing else.
const USER_CODE = /^[BCDFGHJKMNPQRSTVWXZ]{4}-[BCDFGHJKMNPQRSTVWXZ]{4}$/;

/**
 * What the app shows and opens holds no part of the private polling code: the display code has
 * Console's shape, and the approval link names at most that code (RFC 8628 §3.3).
 */
const shownSafely = (code: DeviceCode) => {
  if (!USER_CODE.test(code.userCode)) return false;
  const complete = new URL(code.verificationUriComplete);
  const params = [...complete.searchParams];
  const linkQuery =
    complete.hash === "" &&
    params.every(([key, value]) => key === "user_code" && value === code.userCode);
  const shown = [code.userCode, code.verificationUri, code.verificationUriComplete];
  const decoded = shown.map((text) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  });
  return linkQuery && ![...shown, ...decoded].some((text) => text.includes(code.deviceCode));
};

/** Starts the workspace's own device sign-in; the person approves the code in a browser. */
export const startWorkspaceSignIn = Effect.fn("WorkspaceRelay.startSignIn")(function* (
  consoleUrl: string,
) {
  const answer = yield* consoleCall(
    form(consoleUrl, "/v1/device/code", { client_id: LIBRAOS_DEVICE_CLIENT_ID }),
  );
  const code =
    answer !== null && answer.status >= 200 && answer.status < 300
      ? parseDeviceCode(answer.body, consoleUrl)
      : null;
  // The page the app opens for the approval is the Console's own, never one an answer names.
  const verificationPage = new URL("/device", consoleUrl);
  const isVerificationPage = (value: string) => {
    const url = new URL(value);
    return (
      url.origin === verificationPage.origin &&
      url.pathname === verificationPage.pathname &&
      url.username === "" &&
      url.password === ""
    );
  };
  if (
    code === null ||
    !isVerificationPage(code.verificationUri) ||
    !isVerificationPage(code.verificationUriComplete) ||
    !shownSafely(code)
  )
    return yield* fail("LibraOS didn't start a sign-in for the workspace. Connect again.");
  return { code, expiresAt: (yield* Clock.currentTimeMillis) + code.expiresInSeconds * 1000 };
});

export interface WorkspaceSignIn {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly accessExpiresAt: number;
  readonly email: string;
  readonly tenantId: string;
}

/** Waits for the approval. Its failures are fixed texts: none quotes LibraOS's answer. */
export const awaitWorkspaceSignIn = Effect.fn("WorkspaceRelay.awaitSignIn")(function* (
  consoleUrl: string,
  code: DeviceCode,
  expiresAt: number,
) {
  let interval = code.intervalSeconds;
  while (true) {
    yield* Effect.sleep(Duration.seconds(interval));
    const now = yield* Clock.currentTimeMillis;
    if (now >= expiresAt)
      return yield* fail("The sign-in code expired before it was approved. Connect again.");
    const answer = yield* consoleCall(
      form(consoleUrl, "/v1/device/token", {
        grant_type: DEVICE_GRANT_TYPE,
        device_code: code.deviceCode,
        client_id: LIBRAOS_DEVICE_CLIENT_ID,
      }),
    );
    if (answer === null) continue;
    const read = readTokenAnswer(answer.status, answer.body);
    switch (read._tag) {
      case "Token":
        return {
          accessToken: read.token,
          refreshToken: refreshOf(answer.body),
          accessExpiresAt: expiresAtOf(answer.body, now),
          email: read.account.email,
          tenantId: read.account.tenantId ?? "",
        } satisfies WorkspaceSignIn;
      case "Pending":
        continue;
      case "SlowDown":
        interval += SLOW_DOWN_SECONDS;
        continue;
      case "Ended":
        return yield* fail(
          read.reason === "denied"
            ? "The workspace's sign-in was denied in the browser. Connect again."
            : read.reason === "expired"
              ? "The sign-in code expired before it was approved. Connect again."
              : "LibraOS didn't finish the workspace's sign-in. Connect again.",
        );
    }
  }
});

const TOKEN_EXCHANGE_GRANT = "urn:ietf:params:oauth:grant-type:token-exchange";
const ACCESS_TOKEN_TYPE = "urn:ietf:params:oauth:token-type:access_token";

const errorOf = (body: unknown) =>
  isRecord(body) && typeof body.error === "string" ? body.error : "";

export interface OwnSignIn {
  readonly token: string;
  /** Fresh from Console, so a refusal isn't one of an expired token. */
  readonly traded: boolean;
}

/**
 * This computer's own sign-in's access token, when it is kept for `account` on `consoleUrl`: the
 * kept one while it lasts and isn't `refused`, else one traded for with its refresh token. Null when
 * there is none to use.
 */
export const ownSignInToken = Effect.fn("WorkspaceRelay.ownSignInToken")(function* (
  consoleUrl: string,
  account: { readonly email: string; readonly tenantId: string },
  refused: string | null,
) {
  return yield* deviceSessionLock.withPermit(
    Effect.gen(function* () {
      const session = yield* readDeviceSession();
      if (
        session === null ||
        session.consoleUrl !== consoleUrl ||
        session.tenantId !== account.tenantId ||
        session.email !== account.email.toLowerCase()
      )
        return null;
      const now = yield* Clock.currentTimeMillis;
      if (
        session.accessToken !== "" &&
        session.accessToken !== refused &&
        session.accessExpiresAt > now
      )
        return { token: session.accessToken, traded: false } satisfies OwnSignIn;
      if (session.refreshToken === "") return null;
      const traded = yield* consoleCall(
        form(consoleUrl, "/v1/device/token", {
          grant_type: "refresh_token",
          refresh_token: session.refreshToken,
          client_id: LIBRAOS_DEVICE_CLIENT_ID,
        }),
      );
      if (traded === null) return null;
      const read = readTokenAnswer(traded.status, traded.body);
      if (read._tag !== "Token") {
        // Signed out on Console: nothing here can use it again.
        if (errorOf(traded.body) === "invalid_grant")
          yield* removeDeviceSession().pipe(Effect.ignore);
        return null;
      }
      // The one sent is spent: sent again, Console would sign this computer out. An answer without
      // a new one leaves the old one in use (RFC 6749, section 6).
      yield* writeDeviceSession({
        ...session,
        accessToken: read.token,
        accessExpiresAt: expiresAtOf(traded.body, now),
        refreshToken: refreshOf(traded.body) || session.refreshToken,
      }).pipe(Effect.catch(() => removeDeviceSession().pipe(Effect.ignore)));
      return { token: read.token, traded: true } satisfies OwnSignIn;
    }),
  );
});

export type WorkspaceExchange =
  | { readonly kind: "signedIn"; readonly signIn: WorkspaceSignIn }
  /** Nothing was minted, or what was is signed out again. `reason` is for the log alone. */
  | {
      readonly kind: "declined";
      readonly reason:
        | "unsupported"
        | "not_allowed"
        | "subject_refused"
        | "rate_limited"
        | "unreachable"
        | "unreadable";
      readonly status: number | null;
    };

/**
 * A sign-in of the workspace's own, minted from this computer's (`subjectToken`) by Console's token
 * exchange (RFC 8693, libraos/cloud#896): the tokens an approved device code gives, with no browser.
 * `audience` names the workspace: its Console id, or `gateway:NAME` on the company gateway
 * (core#2156). The answer names it by `workspaceId`. Never returns LibraOS's own words.
 */
export const exchangeWorkspaceSignIn = Effect.fn("WorkspaceRelay.exchangeSignIn")(
  function* (input: {
    readonly consoleUrl: string;
    readonly subjectToken: string;
    readonly audience: string;
    readonly workspaceId: string;
    readonly name: string;
  }) {
    const answer = yield* consoleCall(
      form(input.consoleUrl, "/oauth/token", {
        grant_type: TOKEN_EXCHANGE_GRANT,
        client_id: LIBRAOS_DEVICE_CLIENT_ID,
        subject_token: input.subjectToken,
        subject_token_type: ACCESS_TOKEN_TYPE,
        audience: input.audience,
        device_name: `Workspace ${input.name}`,
      }),
    );
    const declined = (reason: Extract<WorkspaceExchange, { kind: "declined" }>["reason"]) =>
      ({ kind: "declined", reason, status: answer?.status ?? null }) satisfies WorkspaceExchange;
    if (answer === null) return declined("unreachable");
    const read = readTokenAnswer(answer.status, answer.body);
    if (read._tag === "Token") {
      const body = isRecord(answer.body) ? answer.body : {};
      // Only the sign-in asked for: one for another workspace, or of another kind, goes again.
      if (
        body.issued_token_type !== ACCESS_TOKEN_TYPE ||
        body.workspace_id !== input.workspaceId ||
        read.token === input.subjectToken
      ) {
        if (read.token !== input.subjectToken)
          yield* signOutWorkspaceSignIn(input.consoleUrl, read.token);
        return declined("unreadable");
      }
      return {
        kind: "signedIn",
        signIn: {
          accessToken: read.token,
          refreshToken: read.refreshToken,
          accessExpiresAt: expiresAtOf(answer.body, yield* Clock.currentTimeMillis),
          email: read.account.email,
          tenantId: read.account.tenantId ?? "",
        },
      } satisfies WorkspaceExchange;
    }
    const error = errorOf(answer.body);
    // A Console without the exchange (before libraos/cloud#899), or a deployment that can't mint.
    if (answer.status === 404 || answer.status === 405 || error === "unsupported_grant_type")
      return declined("unsupported");
    if (answer.status === 429 || error === "slow_down") return declined("rate_limited");
    if (error === "invalid_grant") return declined("subject_refused");
    if (answer.status >= 500) return declined("unreachable");
    return declined("not_allowed");
  },
);

/** A sign-out with the sign-in's access token; null when LibraOS couldn't be reached. */
export const signOutWorkspaceSignIn = Effect.fn("WorkspaceRelay.signOut")(function* (
  consoleUrl: string,
  accessToken: string,
) {
  return yield* consoleCall(
    HttpClientRequest.post(`${consoleUrl}/v1/device/sign-out`).pipe(
      HttpClientRequest.bearerToken(accessToken),
    ),
  );
});

/**
 * The computers on the sign-in's account, by environment id, from the Console's own list (the
 * same one phones list). Null when it couldn't be read; "signed-out" once the token is refused.
 */
export const accountComputers = Effect.fn("WorkspaceRelay.accountComputers")(function* (
  consoleUrl: string,
  accessToken: string,
) {
  const answer = yield* consoleCall(
    HttpClientRequest.get(`${consoleUrl}/v1/environments`).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bearerToken(accessToken),
    ),
  );
  if (answer === null) return null;
  if (answer.status === 401) return "signed-out" as const;
  const environments = isRecord(answer.body) ? answer.body.environments : undefined;
  if (answer.status < 200 || answer.status >= 300 || !Array.isArray(environments)) return null;
  const ids = new Set<string>();
  for (const entry of environments as ReadonlyArray<unknown>) {
    if (!isRecord(entry) || typeof entry.environmentId !== "string" || entry.environmentId === "")
      return null;
    ids.add(entry.environmentId);
  }
  return ids;
});

// The Console's host tokens carry this prefix (relayhosts.HostTokenPrefix); anything else, such as
// an account token reflected back, never goes into a workspace.
const HOST_TOKEN = /^lrh_[A-Za-z0-9_-]{16,256}$/;
const HOST_ID = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

const COMPUTER_NAME_MAX = 64;

// A run of this many of a secret's characters in a name is taken for the secret.
const SECRET_RUN = 12;

/** Whether `text`, with spacing and controls dropped, holds part of any of `secrets`. */
const holdsSecret = (text: string, secrets: ReadonlyArray<string>) => {
  const squeezed = text.replace(/[\s\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "");
  return secrets.some((secret) => {
    if (secret === "") return false;
    const run = Math.min(SECRET_RUN, secret.length);
    for (let at = 0; at + run <= secret.length; at += 1)
      if (squeezed.includes(secret.slice(at, at + run))) return true;
    return false;
  });
};

/**
 * The name in a 409's `computer`, as one line of plain text of limited length; null without one,
 * or when it holds part of one of `secrets`: it goes into an answer.
 */
const computerNameOf = (computer: unknown, secrets: ReadonlyArray<string>) => {
  const raw = isRecord(computer) && typeof computer.name === "string" ? computer.name : "";
  if (holdsSecret(raw, secrets)) return null;
  // Control, format (bidi) and line characters would let a name pose as other text.
  const plain = raw
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (plain === "") return null;
  const chars = [...plain];
  return chars.length <= COMPUTER_NAME_MAX
    ? plain
    : `${chars.slice(0, COMPUTER_NAME_MAX - 1).join("")}…`;
};

export type Registration =
  | { readonly kind: "registered"; readonly hostId: string; readonly hostToken: string }
  /**
   * Another sign-in's computer has this environment id (Console's 409 environment_in_use). `computer`:
   * its name as Console gave it, as plain text, or null.
   */
  | { readonly kind: "in_use"; readonly computer: string | null }
  /** The plan's computers are used up (409 too_many_computers). */
  | { readonly kind: "too_many" }
  /** The account's plan has no remote access (403 relay_not_allowed). */
  | { readonly kind: "not_allowed" }
  /** The sign-in no longer stands (401): it registered nothing. */
  | { readonly kind: "signed_out" }
  /** No answer, a 5xx, or one that isn't readable: it may have registered. */
  | { readonly kind: "unclear" }
  /** Any other refusal: nothing was registered. */
  | { readonly kind: "refused" };

/** Registers the workspace with its own public keys; never returns LibraOS's own words. */
export const registerWorkspaceHost = Effect.fn("WorkspaceRelay.register")(function* (input: {
  readonly consoleUrl: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  /** The sign-in's private polling code: like the tokens, never in an answer. */
  readonly pollingCode?: string;
  readonly name: string;
  readonly identity: {
    readonly hostKey: string;
    readonly environmentId: string;
    readonly environmentKey: string;
  };
}) {
  const answer = yield* consoleCall(
    HttpClientRequest.post(relayEndpoint(input.consoleUrl, "/v1/relay/hosts")).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bearerToken(input.accessToken),
      HttpClientRequest.bodyJsonUnsafe({
        device_name: `Workspace ${input.name}`,
        host_key: input.identity.hostKey,
        environment_id: input.identity.environmentId,
        environment_key: input.identity.environmentKey,
      }),
    ),
  );
  if (answer === null || answer.status >= 500) return { kind: "unclear" } satisfies Registration;
  const code = relayErrorCode(answer.body);
  const body = isRecord(answer.body) ? answer.body : {};
  const signInSecrets = [input.accessToken, input.refreshToken, input.pollingCode ?? ""];
  if (answer.status === 409 && code === "environment_in_use")
    return {
      kind: "in_use",
      computer: computerNameOf(body.computer, signInSecrets),
    } satisfies Registration;
  if (answer.status === 409 && code === "too_many_computers")
    return { kind: "too_many" } satisfies Registration;
  if (answer.status === 403 && code === "relay_not_allowed")
    return { kind: "not_allowed" } satisfies Registration;
  if (answer.status === 401) return { kind: "signed_out" } satisfies Registration;
  if (answer.status < 200 || answer.status >= 300)
    return { kind: "refused" } satisfies Registration;
  const { host_id: hostId, host_token: hostToken } = body;
  if (
    typeof hostId !== "string" ||
    typeof hostToken !== "string" ||
    !HOST_ID.test(hostId) ||
    !HOST_TOKEN.test(hostToken) ||
    holdsSecret(hostId, signInSecrets) ||
    holdsSecret(hostToken, signInSecrets)
  )
    return { kind: "unclear" } satisfies Registration;
  return { kind: "registered", hostId, hostToken } satisfies Registration;
});

const GATEWAY_KEY_NAME_MAX = 64;
// Console's hint: a key's first characters, shown beside its name on the API keys page.
const KEY_HINT = /^[A-Za-z0-9_-]{4,11}$/;

/** How the key shows on Console's API keys page, within its 64-character limit. */
const workspaceGatewayKeyName = (name: string) =>
  `LibraOS Next in workspace ${name}`.slice(0, GATEWAY_KEY_NAME_MAX).trim();

/**
 * A LibraOS Gateway key for the server inside, made with the workspace's own sign-in, as this
 * computer's sign-in makes its own (core#2069). The key is never in an answer's failure.
 */
export const createWorkspaceGatewayKey = Effect.fn("WorkspaceRelay.createGatewayKey")(
  function* (input: {
    readonly consoleUrl: string;
    readonly accessToken: string;
    readonly name: string;
  }) {
    const answer = yield* consoleCall(
      HttpClientRequest.post(`${input.consoleUrl}/v1/gateway-keys`).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bearerToken(input.accessToken),
        HttpClientRequest.bodyJsonUnsafe({
          name: workspaceGatewayKeyName(input.name),
          device_name: `Workspace ${input.name}`,
        }),
      ),
    );
    const made =
      answer !== null && answer.status >= 200 && answer.status < 300
        ? parseGatewayKey(answer.body)
        : null;
    if (made === null) return { kind: "failed", status: answer?.status ?? null } as const;
    const hint = isRecord(answer?.body) ? answer.body.hint : undefined;
    // The key's first characters only: more would be a part of the key in what this computer shows.
    return {
      kind: "made",
      id: made.id,
      key: made.key,
      ...(typeof hint === "string" && KEY_HINT.test(hint) && made.key.startsWith(hint)
        ? { hint }
        : {}),
    } as const;
  },
);

/**
 * Revokes a workspace's Gateway key: `revoked` once Console has it no more, `retry` without an
 * answer, `signed_out` once the sign-in's token is refused, `refused` for any other refusal.
 */
export const revokeWorkspaceGatewayKey = Effect.fn("WorkspaceRelay.revokeGatewayKey")(
  function* (input: {
    readonly consoleUrl: string;
    readonly accessToken: string;
    readonly keyId: string;
  }) {
    const answer = yield* consoleCall(
      HttpClientRequest.make("DELETE")(
        `${input.consoleUrl}/v1/gateway-keys/${encodeURIComponent(input.keyId)}`,
      ).pipe(HttpClientRequest.acceptJson, HttpClientRequest.bearerToken(input.accessToken)),
    );
    if (answer === null || answer.status === 429 || answer.status >= 500) return "retry" as const;
    if ((answer.status >= 200 && answer.status < 300) || answer.status === 404)
      return "revoked" as const;
    return answer.status === 401 ? ("signed_out" as const) : ("refused" as const);
  },
);

/** A token for the record's sign-in: the kept one while it lasts, else a refresh trade. */
export const recordToken = Effect.fn("WorkspaceRelay.recordToken")(function* (
  name: string,
  record: WorkspaceHostRecord,
) {
  const now = yield* Clock.currentTimeMillis;
  if (record.accessToken !== "" && record.accessExpiresAt > now)
    return { token: record.accessToken, record };
  // A failed sign-out can leave the refresh token usable on newer Consoles.
  if (record.refreshToken === "") return "expired" as const;
  const traded = yield* consoleCall(
    form(record.consoleUrl, "/v1/device/token", {
      grant_type: "refresh_token",
      refresh_token: record.refreshToken,
      client_id: LIBRAOS_DEVICE_CLIENT_ID,
    }),
  );
  if (traded === null || traded.status === 429 || traded.status >= 500)
    return "unreachable" as const;
  const read = readTokenAnswer(traded.status, traded.body);
  if (read._tag !== "Token") return "expired" as const;
  // Keep the next refresh token before anything else can fail. An answer without one leaves the
  // old one in use (RFC 6749, section 6).
  const next = {
    ...record,
    accessToken: read.token,
    accessExpiresAt: expiresAtOf(traded.body, now),
    refreshToken: refreshOf(traded.body) || record.refreshToken,
  };
  yield* writeWorkspaceHost(name, next);
  return { token: read.token, record: next };
});

/**
 * Whether LibraOS dropped the computer a record registered, as it does once the sign-in that
 * registered it ends (core#2268). Only LibraOS's own answer says so: unreachable, or still on the
 * account's list, it stands. Asked with this computer's sign-in, else with the record's own.
 */
export const registrationDropped = Effect.fn("WorkspaceRelay.registrationDropped")(function* (
  name: string,
  record: WorkspaceHostRecord,
  account: { readonly email: string; readonly tenantId: string },
) {
  // Console can refuse a kept token before its recorded expiry: once more with a fresh one.
  let refused: string | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const own: OwnSignIn | null = yield* ownSignInToken(record.consoleUrl, account, refused);
    if (own === null) break;
    const listed = yield* accountComputers(record.consoleUrl, own.token);
    if (listed === null) return false;
    if (listed !== "signed-out") return !listed.has(record.environmentId);
    if (own.traded) break;
    refused = own.token;
  }
  let kept = record;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = yield* recordToken(name, kept);
    if (token === "unreachable") return false;
    // LibraOS refused its refresh token; with none kept, nothing was asked.
    if (token === "expired") return kept.refreshToken !== "";
    const listed = yield* accountComputers(record.consoleUrl, token.token);
    if (listed === null) return false;
    if (listed !== "signed-out") return !listed.has(record.environmentId);
    kept = { ...token.record, accessExpiresAt: 0 };
  }
  return true;
});

/** The name, on Console's API keys page, of the Gateway key a record still names, if any. */
export const heldGatewayKey = (name: string, record: WorkspaceHostRecord) =>
  gatewayKeyIdsOf(record).length === 0 ? undefined : workspaceGatewayKeyName(workspaceOfKey(name));

/**
 * A Gateway key a workspace was given that nothing here can revoke any more: its sign-in ended, or
 * LibraOS refused. Kept apart from the workspace's record, which goes with its host, until the person
 * says they revoked it on Console's API keys page.
 */
const GatewayKeyLeft = Schema.Struct({
  id: Schema.String,
  workspace: Schema.String,
  /** Its name on Console's API keys page: every key of one workspace has the same. */
  keyName: Schema.String,
  /** Its first characters, which that page shows beside the name, when Console gave them. */
  hint: Schema.optionalKey(Schema.String),
  consoleUrl: Schema.String,
  accountEmail: Schema.optionalKey(Schema.String),
  tenantId: Schema.optionalKey(Schema.String),
});
type GatewayKeyLeft = typeof GatewayKeyLeft.Type;

/** Each Gateway key a record still names, as one left to the person. */
export const gatewayKeysLeftOf = (
  name: string,
  record: WorkspaceHostRecord,
): ReadonlyArray<GatewayKeyLeft> => {
  const workspace = workspaceOfKey(name);
  return gatewayKeyIdsOf(record).map((id) => {
    const hint = record.gatewayKeyHints?.[id];
    return {
      id,
      workspace,
      keyName: workspaceGatewayKeyName(workspace),
      ...(hint === undefined ? {} : { hint }),
      consoleUrl: record.consoleUrl,
      ...(record.accountEmail === undefined ? {} : { accountEmail: record.accountEmail }),
      ...(record.tenantId === undefined ? {} : { tenantId: record.tenantId }),
    };
  });
};

const KEYS_LEFT_NAME = "libraos-workspace-keys-left";
const KeysLeft = Schema.fromJsonString(Schema.Array(GatewayKeyLeft));
const decodeKeysLeft = Schema.decodeUnknownOption(KeysLeft);
const encodeKeysLeft = Schema.encodeSync(KeysLeft);
const keysLeftLock = Semaphore.makeUnsafe(1);
const keysLeftError = new WorkspaceRelayError({
  message: "Could not keep the list of workspace keys to revoke on this computer.",
});

/** Adds the keys left and drops the `revoked` ones, by id; answers the keys still left. */
export const updateGatewayKeysLeft = Effect.fn("WorkspaceRelay.updateKeysLeft")(function* (change: {
  readonly add?: ReadonlyArray<GatewayKeyLeft>;
  readonly revoked?: ReadonlyArray<string>;
}) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const raw = yield* secrets.get(KEYS_LEFT_NAME).pipe(Effect.mapError(() => keysLeftError));
  let before: ReadonlyArray<GatewayKeyLeft> = [];
  if (Option.isSome(raw)) {
    const decoded = decodeKeysLeft(new TextDecoder().decode(raw.value));
    if (Option.isNone(decoded)) return yield* keysLeftError;
    before = decoded.value;
  }
  const after = before.filter(({ id }) => !change.revoked?.includes(id));
  for (const key of change.add ?? []) if (!after.some(({ id }) => id === key.id)) after.push(key);
  if (after.length !== before.length || after.some((key, i) => key.id !== before[i]?.id))
    yield* secrets
      .set(KEYS_LEFT_NAME, new TextEncoder().encode(encodeKeysLeft(after)))
      .pipe(Effect.mapError(() => keysLeftError));
  return after as ReadonlyArray<GatewayKeyLeft>;
}, keysLeftLock.withPermit);

export type RevokeAttempt =
  | { readonly kind: "revoked"; readonly keysLeft?: ReadonlyArray<GatewayKeyLeft> }
  /** Try again, not before `afterSeconds` when LibraOS named a time. */
  | {
      readonly kind: "retry";
      readonly afterSeconds: number;
      readonly keysLeft?: ReadonlyArray<GatewayKeyLeft>;
    }
  /** The sign-in's token ran out with the host maybe still listed: only My computers can now. */
  | { readonly kind: "stuck"; readonly record: WorkspaceHostRecord };

/**
 * One try at signing the workspace's sign-in out, which revokes its host and the devices paired
 * with it. Safe to repeat. A 204 alone isn't proof: the sign-in is out once its token is refused,
 * or its computer is gone from the account's list. `keysLeft`: the Gateway keys LibraOS refused to
 * revoke; once the host is gone only the person can.
 */
export const revokeAttempt = Effect.fn("WorkspaceRelay.revokeAttempt")(function* (
  name: string,
  record: WorkspaceHostRecord,
) {
  const token = yield* recordToken(name, record);
  if (token === "unreachable") return { kind: "retry", afterSeconds: 0 } satisfies RevokeAttempt;
  if (token === "expired") return { kind: "stuck", record } satisfies RevokeAttempt;
  // The Gateway keys go first: once the sign-in is out, nothing here can revoke them. An id goes
  // only once Console confirms; a refusal keeps it for the next try, and the host goes all the same.
  let kept = token.record;
  let refused = false;
  for (const keyId of gatewayKeyIdsOf(kept)) {
    const revoked = yield* revokeWorkspaceGatewayKey({
      consoleUrl: record.consoleUrl,
      accessToken: token.token,
      keyId,
    });
    if (revoked === "retry") return { kind: "retry", afterSeconds: 0 } satisfies RevokeAttempt;
    if (revoked === "revoked") {
      kept = withoutGatewayKey(kept, keyId);
      yield* writeWorkspaceHost(name, kept);
    }
    if (revoked === "refused") refused = true;
  }
  const keysLeft = gatewayKeysLeftOf(name, kept);
  const retry = (afterSeconds: number): RevokeAttempt =>
    refused && keysLeft.length > 0
      ? { kind: "retry", afterSeconds, keysLeft }
      : { kind: "retry", afterSeconds };
  const gone = (): RevokeAttempt =>
    keysLeft.length === 0 ? { kind: "revoked" } : { kind: "revoked", keysLeft };
  const out = yield* signOutWorkspaceSignIn(record.consoleUrl, token.token);
  if (out?.status === 401) {
    // Console can reject a saved bearer before our expiry estimate. Try its refresh token next.
    if (token.record === record && record.refreshToken !== "") {
      yield* writeWorkspaceHost(name, { ...kept, accessExpiresAt: 0 });
      return retry(0);
    }
    return { kind: "stuck", record: kept } satisfies RevokeAttempt;
  }
  if (out?.status !== 204) return retry(out?.status === 503 ? out.retryAfter : 0);
  const after = yield* accountComputers(record.consoleUrl, token.token);
  if (after === "signed-out") {
    const now = yield* Clock.currentTimeMillis;
    return now < token.record.accessExpiresAt ? gone() : retry(0);
  }
  if (after !== null && !after.has(record.environmentId)) return gone();
  return retry(0);
});
