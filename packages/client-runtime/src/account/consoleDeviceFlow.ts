/**
 * LibraOS Console's device sign-in (RFC 8628) for phones and the web app, with refresh. Answers are
 * read here so the session only moves bytes; a success body carries tokens, so never log it.
 */
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

const CONSOLE_DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
/** RFC 8628 §3.5: each slow_down adds five seconds to the interval. */
export const CONSOLE_SLOW_DOWN_SECONDS = 5;

export type ConsoleClientId = "libraos-web" | "libraos-mobile";

export interface ConsoleDeviceCode {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly verificationUriComplete: string;
  readonly expiresInSeconds: number;
  readonly intervalSeconds: number;
}

export interface ConsoleTokenGrant {
  readonly accessToken: string;
  readonly refreshToken: string | null;
  readonly expiresInSeconds: number;
  readonly email: string;
  readonly tenantId: string;
  readonly workspace: string;
}

export type ConsoleTokenAnswer =
  | { readonly _tag: "Token"; readonly grant: ConsoleTokenGrant }
  | { readonly _tag: "Pending" }
  | { readonly _tag: "SlowDown" }
  /** Not an answer Console gives on purpose (an outage, a proxy page): try again later. */
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Ended"; readonly reason: "expired" | "denied" | "revoked" | "failed" };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** A page on the Console's own origin, so a sign-in never opens anywhere else. */
const consolePage = (value: string, consoleUrl: string): string | null => {
  try {
    const url = new URL(value);
    return url.origin === new URL(consoleUrl).origin ? url.toString() : null;
  } catch {
    return null;
  }
};

export function parseConsoleDeviceCode(
  body: unknown,
  consoleUrl: string,
): ConsoleDeviceCode | null {
  if (!isRecord(body)) return null;
  const deviceCode = text(body.device_code);
  const userCode = text(body.user_code);
  const verificationUri = consolePage(text(body.verification_uri), consoleUrl);
  if (!deviceCode || !userCode || verificationUri === null) return null;
  const expires = Number(body.expires_in);
  const interval = Number(body.interval);
  return {
    deviceCode,
    userCode,
    verificationUri,
    verificationUriComplete:
      consolePage(text(body.verification_uri_complete), consoleUrl) ?? verificationUri,
    expiresInSeconds: Number.isFinite(expires) && expires > 0 ? expires : 600,
    intervalSeconds: Number.isFinite(interval) && interval > 0 ? interval : 5,
  };
}

function readConsoleTokenAnswer(status: number, body: unknown): ConsoleTokenAnswer {
  if (status >= 200 && status < 300 && isRecord(body)) {
    const accessToken = text(body.access_token);
    if (accessToken) {
      const expires = Number(body.expires_in);
      return {
        _tag: "Token",
        grant: {
          accessToken,
          refreshToken: text(body.refresh_token) || null,
          expiresInSeconds: Number.isFinite(expires) && expires > 0 ? expires : 3600,
          email: text(body.email),
          tenantId: text(body.tenant_id),
          workspace: text(body.workspace),
        },
      };
    }
  }
  switch (isRecord(body) ? text(body.error) : "") {
    case "authorization_pending":
      return { _tag: "Pending" };
    case "slow_down":
      return { _tag: "SlowDown" };
    case "expired_token":
      return { _tag: "Ended", reason: "expired" };
    case "access_denied":
      return { _tag: "Ended", reason: "denied" };
    case "invalid_grant":
      return { _tag: "Ended", reason: "revoked" };
  }
  return { _tag: "Unavailable" };
}

const postForm = Effect.fn("ConsoleDeviceFlow.postForm")(function* (
  consoleUrl: string,
  route: string,
  params: Record<string, string>,
) {
  const client = yield* HttpClient.HttpClient;
  const response = yield* client.execute(
    HttpClientRequest.post(new URL(route, consoleUrl).toString()).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bodyUrlParams(params),
    ),
  );
  const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));
  return { status: response.status, body };
});

export const requestConsoleDeviceCode = (consoleUrl: string, clientId: ConsoleClientId) =>
  postForm(consoleUrl, "/v1/device/code", { client_id: clientId });

export const pollConsoleDeviceToken = (
  consoleUrl: string,
  clientId: ConsoleClientId,
  deviceCode: string,
) =>
  postForm(consoleUrl, "/v1/device/token", {
    grant_type: CONSOLE_DEVICE_GRANT_TYPE,
    device_code: deviceCode,
    client_id: clientId,
  }).pipe(Effect.map(({ status, body }) => readConsoleTokenAnswer(status, body)));

/** Ends this device's Console session: its keys, relay devices and refresh tokens. */
export const signOutConsoleDevice = Effect.fn("ConsoleDeviceFlow.signOut")(function* (
  consoleUrl: string,
  accessToken: string,
) {
  const client = yield* HttpClient.HttpClient;
  yield* client.execute(
    HttpClientRequest.post(new URL("/v1/device/sign-out", consoleUrl).toString()).pipe(
      HttpClientRequest.bearerToken(accessToken),
    ),
  );
});

/** Refresh tokens rotate: the answer's pair replaces the one sent, which is spent. */
export const refreshConsoleToken = (
  consoleUrl: string,
  clientId: ConsoleClientId,
  refreshToken: string,
) =>
  postForm(consoleUrl, "/v1/device/token", {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  }).pipe(Effect.map(({ status, body }) => readConsoleTokenAnswer(status, body)));
