import {
  LIBRAOS_CLOUD_ORIGIN,
  LibraosGatewayError,
  type LibraosNewTeam,
  type LibraosTeam,
  type LibraosTeamAccount,
  type LibraosTeamAccounts,
  type LibraosTeamBillingOnlyResult,
  type LibraosTeamGroup,
  type LibraosTeamInvite,
  type LibraosTeamInviteByLinkResult,
  type LibraosTeamInviteEffect,
  type LibraosTeamInviteInput,
  type LibraosTeamInviteResult,
  type LibraosTeamMemberLimitResult,
  type LibraosTeamPerson,
  type LibraosTeamRole,
  type LibraosTeamSeats,
  type LibraosTeamSentInvite,
  type LibraosTeamStatus,
  type LibraosTeamSummaryRow,
  type LibraosTeamsSummary,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { consolePageUrl } from "./consoleOrigin.ts";
import { cloudRefusal, cloudSaid } from "./deviceSignIn.ts";

// Console's team API for Next's key (libraos/cloud#864): the person's accounts, All teams, the
// current Team, invites, limits, the owner's seat, switching and New team. JSON in and out; a
// refusal is `{code, message, action}`. A Console from before it answers 404 (or 405), which is
// "nothing to show" for a read, so the app keeps its earlier pages.

/** One call to Console with the connected key: its status and JSON body. */
export type ConsoleSend = (
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
) => Effect.Effect<{ readonly status: number; readonly body: unknown }, LibraosGatewayError>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
/** Console sends dollar amounts as decimal strings ("12.30"); a number is taken as well. */
const usd = (value: unknown): number | null => {
  if (typeof value === "number") return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== "string" || !/^\d+(\.\d+)?$/.test(value.trim())) return null;
  return Number(value.trim());
};
const ok = (status: number) => status >= 200 && status < 300;
const absent = (status: number) => status === 404 || status === 405 || status === 501;

/** Console's refusal code: the contract's `code`, else an older answer's `error.type` or `error.code`. */
function teamRefusalCode(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const error = isRecord(body.error) ? body.error : body;
  const code = typeof error.code === "string" ? error.code : error.type;
  return typeof code === "string" && /^[\w.-]{1,64}$/.test(code) ? code : null;
}

/** A refused call, carrying Console's code for the app to word and its own English line. */
function teamFailure(status: number, body: unknown, what: string): LibraosGatewayError {
  const code = teamRefusalCode(body);
  const said = cloudSaid(body);
  return new LibraosGatewayError({
    message: said || cloudRefusal(status, body, what),
    ...(code === null ? {} : { code }),
  });
}

const ROLES: Record<string, LibraosTeamRole> = {
  owner: "owner",
  member: "member",
  observer: "viewer",
  viewer: "viewer",
};
const GROUPS: ReadonlyArray<LibraosTeamGroup> = ["own", "managed", "member", "viewer"];
const STATUSES: ReadonlyArray<LibraosTeamStatus> = [
  "ok",
  "payment_failed",
  "limit_reached",
  "overage_on",
];

// Agreed with cloud A+B beyond cloud#864's table, and pinned by cloud's own tests: each account
// names its group in `kind`, and only the key's own account carries `current: true`.
function parseAccount(value: unknown): LibraosTeamAccount | null {
  if (!isRecord(value)) return null;
  const accountId = text(value.account_id);
  const role = ROLES[text(value.role)];
  if (accountId === "" || role === undefined) return null;
  const kind = GROUPS.find((group) => group === value.kind);
  // An answer naming no group is grouped by the role, as Console groups it.
  const group =
    kind ?? (role === "owner" ? "own" : role === "member" ? "member" : ("viewer" as const));
  const status = STATUSES.find((known) => known === value.status) ?? "ok";
  return {
    accountId,
    name: text(value.name) || accountId,
    role,
    group,
    billingOnly: value.billing_only === true,
    canUseModels: value.can_use_models !== false,
    plan: text(value.plan),
    status,
    current: value.current === true,
  };
}

function readAccountsAnswer(status: number, body: unknown): LibraosTeamAccounts | null {
  if (!ok(status) || !Array.isArray(body)) return null;
  return { accounts: body.flatMap((entry) => parseAccount(entry) ?? []) };
}

function parseSummaryRow(value: unknown): LibraosTeamSummaryRow | null {
  const account = parseAccount(value);
  if (account === null || !isRecord(value)) return null;
  return {
    ...account,
    seatsUsed: count(value.seats_used),
    seatsIncluded: count(value.seats_included),
    members: count(value.members),
    viewers: count(value.viewers),
    spendUsd: usd(value.spend_usd),
    weeklyUsedPercent: finite(value.weekly_used_percent),
    needsAttention: value.needs_attention === true || account.status !== "ok",
  };
}

function readSummaryAnswer(status: number, body: unknown): LibraosTeamsSummary | null {
  if (!ok(status) || !isRecord(body) || !Array.isArray(body.rows)) return null;
  const rows = body.rows.flatMap((row) => parseSummaryRow(row) ?? []);
  const totals = isRecord(body.totals) ? body.totals : {};
  return {
    rows,
    totals: {
      teams: count(totals.teams) ?? rows.length,
      spendUsd: usd(totals.spend_usd) ?? rows.reduce((sum, row) => sum + (row.spendUsd ?? 0), 0),
      needsAttention:
        count(totals.needs_attention) ?? rows.filter((row) => row.needsAttention).length,
    },
    ...(typeof body.can_open_team === "boolean" ? { canOpenTeam: body.can_open_team } : {}),
  };
}

function parsePerson(value: unknown): LibraosTeamPerson | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const email = text(value.email);
  const role = ROLES[text(value.role)];
  if (id === "" || email === "" || role === undefined) return null;
  const limit = count(value.limit_pct);
  return {
    id,
    email,
    role,
    billingOnly: value.billing_only === true,
    spendUsd: usd(value.spend_usd),
    usedPercent: finite(value.used_percent),
    limitPercent: limit !== null && limit > 0 ? limit : null,
    limitDefault: value.limit_default === true,
  };
}

function parseInvite(value: unknown): LibraosTeamInvite | null {
  if (!isRecord(value)) return null;
  const id = text(value.id);
  const email = text(value.email);
  if (id === "" || email === "") return null;
  return {
    id,
    email,
    role: ROLES[text(value.role)] === "viewer" ? "viewer" : "member",
    expiresAt: text(value.expires_at),
    byLink: value.by_link === true,
  };
}

/** A sent invite; a link-mode one carries its join link, a page of Console's (libraos/cloud#886). */
function parseSentInvite(value: unknown, origin: string): LibraosTeamSentInvite | null {
  const invite = parseInvite(value);
  if (invite === null || !isRecord(value)) return null;
  return {
    ...invite,
    inviteUrl: invite.byLink ? consolePageUrl(value.invite_url, origin) : null,
  };
}

function parseSeats(value: unknown): LibraosTeamSeats {
  const seats = isRecord(value) ? value : {};
  const included = count(seats.included);
  return {
    used: count(seats.used) ?? 0,
    included: included !== null && included > 0 ? included : null,
    extra: count(seats.extra) ?? 0,
    extraSeatUsd: usd(seats.extra_seat_usd),
    capped: seats.capped === true,
    ownerTakesSeat: seats.owner_takes_seat === true,
  };
}

export type TeamAnswer = { readonly team: LibraosTeam | null } | LibraosGatewayError;

/** GET /v1/team: a Member's key is refused (owner_only), as the team's use is its owner's to see. */
function readTeamAnswer(status: number, body: unknown): TeamAnswer {
  if (ok(status)) {
    if (!isRecord(body)) return { team: null };
    const account = parseAccount(body.account);
    if (account === null) return { team: null };
    const list = <A>(value: unknown, parse: (item: unknown) => A | null): A[] =>
      Array.isArray(value) ? value.flatMap((item) => parse(item) ?? []) : [];
    const inviteByLink = isRecord(body.account) ? body.account.invite_by_link : undefined;
    return {
      team: {
        account,
        seats: parseSeats(body.seats),
        people: list(body.people, parsePerson),
        invites: list(body.invites, parseInvite),
        ...(typeof inviteByLink === "boolean" ? { inviteByLink } : {}),
      },
    };
  }
  if (absent(status)) return { team: null };
  if (status === 403 && teamRefusalCode(body) === "owner_only") return { team: null };
  return teamFailure(status, body, "read your team");
}

function parseEffect(
  value: unknown,
  asked: LibraosTeamInviteInput["role"],
): LibraosTeamInviteEffect {
  const effect = isRecord(value) ? value : {};
  const code = text(effect.code);
  const refusal = text(effect.refusal);
  return {
    role: asked,
    seatsLeft: count(effect.seats_left),
    seatsIncluded: count(effect.seats_included),
    seatsAdded: count(effect.seats_added) ?? 0,
    extraSeats: count(effect.extra_seats) ?? 0,
    extraSeatUsd: usd(effect.extra_seat_usd),
    monthlyChangeUsd: usd(effect.monthly_change_usd) ?? 0,
    needsConfirm: effect.needs_confirm === true,
    refusal: refusal === "" ? null : { code: code || "refused", message: refusal },
  };
}

function readInviteAnswer(
  status: number,
  body: unknown,
  input: LibraosTeamInviteInput,
  origin: string,
): LibraosTeamInviteResult | LibraosGatewayError {
  if (!ok(status)) return teamFailure(status, body, "send the invites");
  const answer = isRecord(body) ? body : {};
  const sent = Array.isArray(answer.invites)
    ? answer.invites.flatMap((invite) => parseSentInvite(invite, origin) ?? [])
    : [];
  const refused = Array.isArray(answer.refused)
    ? answer.refused.flatMap((entry) =>
        isRecord(entry) && text(entry.email) !== ""
          ? [
              {
                email: text(entry.email),
                code: text(entry.code) || "refused",
                message: text(entry.message),
              },
            ]
          : [],
      )
    : [];
  return { effect: parseEffect(answer.effect, input.role), sent, refused };
}

/** POST /v1/me/switch: the new key (the secret, shown once), its `key_id` and the account it is for. */
export interface SwitchAnswer {
  readonly key: string;
  readonly keyId: string;
  readonly account: LibraosTeamAccount;
}

function readSwitchAnswer(status: number, body: unknown): SwitchAnswer | LibraosGatewayError {
  if (!ok(status)) return teamFailure(status, body, "switch teams");
  const answer = isRecord(body) ? body : {};
  const key = text(answer.key);
  const keyId = text(answer.key_id);
  const account = parseAccount(answer.account);
  if (!key.startsWith("lk_") || keyId === "" || account === null) {
    return new LibraosGatewayError({
      message: "LibraOS answered the switch with an unreadable key.",
    });
  }
  return { key, keyId, account: { ...account, current: true } };
}

const httpsUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  try {
    return new URL(value.trim()).protocol === "https:" ? value.trim() : null;
  } catch {
    return null;
  }
};

function readNewTeamAnswer(status: number, body: unknown): LibraosNewTeam | LibraosGatewayError {
  if (!ok(status)) {
    // A New team refused for who may open one (libraos/cloud#877) says what to do in `action`.
    const refused = teamFailure(status, body, "open a team");
    const action = isRecord(body) ? (text(body.action).split("\n")[0]?.slice(0, 300) ?? "") : "";
    return action === ""
      ? refused
      : new LibraosGatewayError({
          message: `${refused.message} ${action}`,
          ...(refused.code === undefined ? {} : { code: refused.code }),
        });
  }
  const answer = isRecord(body) ? body : {};
  const accountId = text(answer.account_id);
  const checkoutUrl = httpsUrl(answer.checkout_url);
  if (accountId === "" || checkoutUrl === null) {
    return new LibraosGatewayError({ message: "LibraOS answered with an unreadable checkout." });
  }
  return { accountId, name: text(answer.name), checkoutUrl };
}

const isGatewayError = Schema.is(LibraosGatewayError);
const failIfError = <A>(read: A | LibraosGatewayError): Effect.Effect<A, LibraosGatewayError> =>
  isGatewayError(read) ? Effect.fail(read) : Effect.succeed(read as A);
const path = (prefix: string, id: string) => `${prefix}/${encodeURIComponent(id)}`;

/**
 * The team API over `send`; LibraosGateway sends with the connected key to Console at `origin`,
 * whose own http:// links a development Console answers are accepted with its https ones.
 */
export function consoleTeamsClient(send: ConsoleSend, origin: string = LIBRAOS_CLOUD_ORIGIN) {
  const write = (method: "POST" | "PATCH" | "DELETE", route: string, body: unknown, what: string) =>
    send(method, route, body).pipe(
      Effect.flatMap((answer) =>
        ok(answer.status)
          ? Effect.succeed(answer.body)
          : Effect.fail(teamFailure(answer.status, answer.body, what)),
      ),
    );
  return {
    accounts: send("GET", "/v1/me/accounts").pipe(
      Effect.flatMap((answer) =>
        absent(answer.status) || ok(answer.status)
          ? Effect.succeed(readAccountsAnswer(answer.status, answer.body))
          : Effect.fail(teamFailure(answer.status, answer.body, "read your teams")),
      ),
    ),
    summary: send("GET", "/v1/me/teams/summary").pipe(
      Effect.flatMap((answer) =>
        absent(answer.status) || ok(answer.status)
          ? Effect.succeed(readSummaryAnswer(answer.status, answer.body))
          : Effect.fail(teamFailure(answer.status, answer.body, "read all teams")),
      ),
    ),
    team: send("GET", "/v1/team").pipe(
      Effect.map((answer) => readTeamAnswer(answer.status, answer.body)),
      Effect.flatMap(failIfError),
      Effect.map((read) => read.team),
    ),
    invite: (input: LibraosTeamInviteInput) =>
      send("POST", "/v1/team/invites", {
        emails: input.emails,
        role: input.role === "viewer" ? "observer" : "member",
        dry_run: input.dryRun,
        confirm_extra_seat: input.confirmExtraSeat,
      }).pipe(
        Effect.map((answer) => readInviteAnswer(answer.status, answer.body, input, origin)),
        Effect.flatMap(failIfError),
      ),
    revokeInvite: (id: string) =>
      write("DELETE", path("/v1/team/invites", id), undefined, "revoke the invite").pipe(
        Effect.as({}),
      ),
    removeMember: (id: string) =>
      write("DELETE", path("/v1/team/members", id), undefined, "remove the person").pipe(
        Effect.as({}),
      ),
    setMemberLimit: (id: string, limitPercent: number | null) =>
      write(
        "PATCH",
        path("/v1/team/members", id),
        { limit_pct: limitPercent },
        "change the limit",
      ).pipe(
        Effect.map((body): LibraosTeamMemberLimitResult => ({
          id,
          limitPercent:
            isRecord(body) && "limit_pct" in body ? count(body.limit_pct) : limitPercent,
        })),
      ),
    setBillingOnly: (billingOnly: boolean, confirmExtraSeat: boolean) =>
      write(
        "PATCH",
        "/v1/account/settings",
        { billing_only: billingOnly, confirm_extra_seat: confirmExtraSeat },
        "change your seat",
      ).pipe(
        Effect.map((body): LibraosTeamBillingOnlyResult => ({
          billingOnly:
            isRecord(body) && typeof body.billing_only === "boolean"
              ? body.billing_only
              : billingOnly,
        })),
      ),
    // Same route and refusals as billing_only: owner only, a Member or Viewer refused.
    setInviteByLink: (inviteByLink: boolean) =>
      write(
        "PATCH",
        "/v1/account/settings",
        { invite_by_link: inviteByLink },
        "change how invites are sent",
      ).pipe(
        Effect.map((body): LibraosTeamInviteByLinkResult => ({
          inviteByLink:
            isRecord(body) && typeof body.invite_by_link === "boolean"
              ? body.invite_by_link
              : inviteByLink,
        })),
      ),
    switchTo: (accountId: string) =>
      send("POST", "/v1/me/switch", { account_id: accountId }).pipe(
        Effect.map((answer) => readSwitchAnswer(answer.status, answer.body)),
        Effect.flatMap(failIfError),
      ),
    newTeam: (name: string) =>
      send("POST", "/v1/teams", { name }).pipe(
        Effect.map((answer) => readNewTeamAnswer(answer.status, answer.body)),
        Effect.flatMap(failIfError),
      ),
  };
}
