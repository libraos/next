import {
  LIBRAOS_CLOUD_ORIGIN,
  type LibraosGatewayAccount,
} from "@t3tools/contracts/libraosGateway";

import { consolePageUrl } from "./consoleOrigin.ts";

// LibraOS Cloud's device sign-in (RFC 8628, client agentd-desktop) and the Gateway key a sign-in
// token may create. Answers are read here so the service only moves bytes.

export const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
/** RFC 8628 §3.5: each slow_down adds five seconds to the interval. */
export const SLOW_DOWN_SECONDS = 5;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export interface DeviceCode {
  readonly deviceCode: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly verificationUriComplete: string;
  readonly expiresInSeconds: number;
  readonly intervalSeconds: number;
}

export function parseDeviceCode(
  body: unknown,
  consoleOrigin: string = LIBRAOS_CLOUD_ORIGIN,
): DeviceCode | null {
  if (!isRecord(body)) return null;
  const deviceCode = text(body.device_code);
  const userCode = text(body.user_code);
  const verificationUri = text(body.verification_uri);
  const isPage = (value: string) => consolePageUrl(value, consoleOrigin) !== null;
  if (!deviceCode || !userCode || !isPage(verificationUri)) return null;
  const complete = text(body.verification_uri_complete);
  const expires = Number(body.expires_in);
  const interval = Number(body.interval);
  return {
    deviceCode,
    userCode,
    verificationUri,
    verificationUriComplete: isPage(complete) ? complete : verificationUri,
    expiresInSeconds: Number.isFinite(expires) && expires > 0 ? expires : 600,
    intervalSeconds: Number.isFinite(interval) && interval > 0 ? interval : 5,
  };
}

export type TokenAnswer =
  | {
      readonly _tag: "Token";
      readonly token: string;
      readonly account: DeviceAccount;
      /** Empty when Console gave none. */
      readonly refreshToken: string;
      /** Console's `expires_in`, or an hour when it named none. */
      readonly expiresInSeconds: number;
    }
  | { readonly _tag: "Pending" }
  | { readonly _tag: "SlowDown" }
  | {
      readonly _tag: "Ended";
      readonly reason: "expired" | "denied" | "failed";
      readonly message: string;
    };

/** One poll's answer. Never put the body in a message: a success carries the session token. */
export function readTokenAnswer(status: number, body: unknown): TokenAnswer {
  if (status >= 200 && status < 300 && isRecord(body)) {
    const token = text(body.access_token);
    if (token) {
      const tenantId = text(body.tenant_id);
      const expires = Number(body.expires_in);
      return {
        _tag: "Token",
        token,
        account: {
          email: text(body.email),
          workspace: text(body.workspace),
          ...(tenantId === "" ? {} : { tenantId }),
        },
        refreshToken: text(body.refresh_token),
        expiresInSeconds: Number.isFinite(expires) && expires > 0 ? expires : 3600,
      };
    }
  }
  const error = isRecord(body) ? text(body.error) : "";
  switch (error) {
    case "authorization_pending":
      return { _tag: "Pending" };
    case "slow_down":
      return { _tag: "SlowDown" };
    case "expired_token":
      return {
        _tag: "Ended",
        reason: "expired",
        message: "The sign-in code expired before it was approved.",
      };
    case "access_denied":
      return { _tag: "Ended", reason: "denied", message: "The sign-in was denied in the browser." };
  }
  return { _tag: "Ended", reason: "failed", message: cloudRefusal(status, body, "sign in") };
}

export interface GatewayKey {
  readonly id: string;
  readonly key: string;
}

export function parseGatewayKey(body: unknown): GatewayKey | null {
  if (!isRecord(body)) return null;
  const id = text(body.id);
  const key = text(body.key);
  return id && key.startsWith("lk_") ? { id, key } : null;
}

export interface CloudKey extends GatewayKey {
  /** The Job API the key is for; empty when Console named none. */
  readonly url: string;
}

/** Console's answer to POST /v1/cloud-keys: this device's Cloud Workers key, shown once. */
export function parseCloudKey(body: unknown): CloudKey | null {
  if (!isRecord(body)) return null;
  const id = text(body.id);
  const key = text(body.key);
  return id && key && !/[\r\n\0]/.test(key) ? { id, key, url: text(body.url) } : null;
}

export const sameJobApi = (a: string, b: string) =>
  a !== "" && a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/** Cloud's own first line (`message`, `error_description`, or the API's `{"error":{"message"}}`). */
export function cloudSaid(body: unknown): string {
  const nested = isRecord(body) && isRecord(body.error) ? text(body.error.message) : "";
  const said = isRecord(body) ? text(body.message) || text(body.error_description) || nested : "";
  return said.split("\n")[0]?.slice(0, 300) ?? "";
}

/** Cloud's own one-line message for a refusal, or the status. */
export function cloudRefusal(status: number, body: unknown, what: string): string {
  const line = cloudSaid(body);
  return line
    ? `LibraOS could not ${what}: ${line}`
    : `LibraOS could not ${what} (HTTP ${status}).`;
}

/** "LibraOS Next on <host>", within Cloud's 64-character key name limit. */
export function gatewayKeyName(hostname: string): string {
  const host = hostname.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (host ? `LibraOS Next on ${host}` : "LibraOS Next").slice(0, 64).trim();
}

/** The secret a sign-in keeps its account in; `libraos remote-control status` reads it too. */
export const ACCOUNT_SECRET_NAME = "libraos-gateway-account";

export interface DeviceAccount extends LibraosGatewayAccount {
  /** Only of the account this computer signed in to; one switched to has just its `accountId`. */
  readonly tenantId?: string;
  /** Switched to as a Viewer, who gets no company gateway key by any sign-in. */
  readonly viewer?: true;
}

/** The account as clients are told it. */
export function clientAccount(account: DeviceAccount): LibraosGatewayAccount {
  const accountId = account.tenantId ?? account.accountId;
  return {
    email: account.email,
    workspace: account.workspace,
    ...(accountId === undefined ? {} : { accountId }),
  };
}

export interface StoredAccount extends DeviceAccount {
  readonly keyId: string;
}

export function serializeStoredAccount(account: StoredAccount): string {
  return JSON.stringify({
    keyId: account.keyId,
    email: account.email,
    workspace: account.workspace,
    tenantId: account.tenantId,
    accountId: account.accountId,
    viewer: account.viewer,
  });
}

export function parseStoredAccount(raw: string): StoredAccount | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value) || !text(value.keyId)) return null;
    const tenantId = text(value.tenantId);
    const accountId = text(value.accountId);
    return {
      keyId: text(value.keyId),
      email: text(value.email),
      workspace: text(value.workspace),
      ...(tenantId === "" ? {} : { tenantId }),
      ...(accountId === "" ? {} : { accountId }),
      ...(value.viewer === true ? { viewer: true } : {}),
    };
  } catch {
    return null;
  }
}
