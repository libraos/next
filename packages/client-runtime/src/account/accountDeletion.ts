/**
 * Deleting the person's LibraOS account from a client. The Console mails a code to the signed-in
 * person, and the code confirms the deletion; the owner can restore the account by signing in to
 * the Console again before `restoreUntil`.
 */
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import type { ConsoleAccount } from "./consoleAccount.ts";

export type AccountDeleteRefusal =
  | "invalid-code"
  | "code-expired"
  /** The account owns a team that still has members. */
  | "team-owner"
  | "rate-limited"
  | "unavailable"
  | "unreachable"
  | "failed";

export type AccountDeleteCodeAnswer =
  | { readonly _tag: "Sent" }
  | { readonly _tag: "Refused"; readonly reason: AccountDeleteRefusal };

export type AccountDeleteAnswer =
  /** restoreUntil is null for a team member, who only leaves the team. */
  | { readonly _tag: "Deleted"; readonly restoreUntil: string | null }
  | { readonly _tag: "Refused"; readonly reason: AccountDeleteRefusal };

const REFUSALS: Record<string, AccountDeleteRefusal> = {
  invalid_code: "invalid-code",
  invalid_request: "invalid-code",
  code_expired: "code-expired",
  team_owner: "team-owner",
  rate_limited: "rate-limited",
  account_unavailable: "unavailable",
  mail_unavailable: "unavailable",
};

const refusalOf = (body: unknown): AccountDeleteRefusal => {
  const tag =
    typeof body === "object" && body !== null && "error" in body ? String(body.error) : "";
  return REFUSALS[tag] ?? "failed";
};

const send = Effect.fn("AccountDeletion.send")(function* (
  account: ConsoleAccount,
  request: (url: string) => HttpClientRequest.HttpClientRequest,
) {
  const client = yield* HttpClient.HttpClient;
  const token = yield* account.accessToken;
  const response = yield* client.execute(
    request(account.consoleUrl).pipe(
      HttpClientRequest.acceptJson,
      HttpClientRequest.bearerToken(token),
    ),
  );
  const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));
  return { ok: response.status >= 200 && response.status < 300, body };
});

const unreachable = { _tag: "Refused", reason: "unreachable" } as const;

/** Mails the signed-in person the code that confirms deleting the account. */
export const requestAccountDeleteCode = (account: ConsoleAccount) =>
  send(account, (consoleUrl) =>
    HttpClientRequest.post(new URL("/v1/account/delete-code", consoleUrl).toString()),
  ).pipe(
    Effect.map(({ ok, body }): AccountDeleteCodeAnswer =>
      ok ? { _tag: "Sent" } : { _tag: "Refused", reason: refusalOf(body) },
    ),
    Effect.orElseSucceed((): AccountDeleteCodeAnswer => unreachable),
  );

/** Deletes the account with the mailed code. The caller then signs this device out. */
export const deleteConsoleAccount = (account: ConsoleAccount, code: string) =>
  send(account, (consoleUrl) =>
    HttpClientRequest.delete(new URL("/v1/account", consoleUrl).toString()).pipe(
      HttpClientRequest.bodyJsonUnsafe({ code: code.trim() }),
    ),
  ).pipe(
    Effect.map(({ ok, body }): AccountDeleteAnswer => {
      if (!ok) return { _tag: "Refused", reason: refusalOf(body) };
      const until =
        typeof body === "object" && body !== null && "restoreUntil" in body
          ? body.restoreUntil
          : null;
      return { _tag: "Deleted", restoreUntil: typeof until === "string" ? until : null };
    }),
    Effect.orElseSucceed((): AccountDeleteAnswer => unreachable),
  );
