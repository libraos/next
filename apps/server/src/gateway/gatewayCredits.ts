import {
  LIBRAOS_CLOUD_ORIGIN,
  LibraosCloudRouteReason,
  type LibraosCloudRoute,
  type LibraosCompanyGateway,
  type LibraosGatewayCheckout,
  type LibraosGatewayCredits,
  type LibraosGatewayMemberCredits,
  type LibraosGatewayMemberLimit,
  type LibraosGatewayPlan,
  type LibraosGatewayPlans,
  type LibraosPlanReset,
  type LibraosPlanResetPast,
  type LibraosPlanResetRefusal,
  type LibraosPlanResetUseResult,
  type LibraosPlanResets,
  type LibraosPlanUsage,
  type LibraosTeamMemberUsage,
  type LibraosTeamUsage,
  LibraosPlanResetKind,
} from "@t3tools/contracts/libraosGateway";

import * as Schema from "effect/Schema";

import { gatewayOriginOf } from "../agentd/agentdWorkspaces.ts";
import { consoleCreditsUrl, consolePageUrl } from "./consoleOrigin.ts";
import { cloudRefusal, cloudSaid } from "./deviceSignIn.ts";

const isRouteReason = Schema.is(LibraosCloudRouteReason);
const isResetKind = Schema.is(LibraosPlanResetKind);

// Console's balance, plans and checkout answers for the connected key. Read here so the service only
// moves bytes. A Console without these endpoints answers 404, and a deployment without credits or
// plans 501: both are "nothing to show", not a failure.

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isAmount = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const httpsUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  try {
    return new URL(value.trim()).protocol === "https:" ? value.trim() : null;
  } catch {
    return null;
  }
};

const adminText = (field: unknown) =>
  typeof field === "string" && field.trim() !== "" && field.length <= 200 ? field.trim() : null;
const isPercent = (value: unknown): value is number =>
  isAmount(value) && value >= 0 && value <= 100;

/**
 * Console's route block; null when Console sent none (it does not route tasks yet). `forMember`:
 * the answer around it is a team member's, whatever the block itself says.
 */
function parseCloudRoute(
  value: unknown,
  origin: string,
  forMember = false,
): LibraosCloudRoute | null {
  if (!isRecord(value)) return null;
  const setting = value.setting === "auto" || value.setting === "local" ? value.setting : null;
  const percent = value.available_now_percent;
  const maxRunning = value.max_running;
  const member = forMember || value.member === true;
  const admin = isRecord(value.admin) ? value.admin : null;
  // A member's money pages are the owner's: never offered, whatever Console sent.
  const moneyUrl = (field: unknown) => (member ? null : consolePageUrl(field, origin));
  return {
    setting,
    eligible: value.eligible === true,
    reason: isRouteReason(value.reason) ? value.reason : null,
    funding: value.funding === "plan" || value.funding === "credits" ? value.funding : null,
    availableNowPercent: isPercent(percent) ? percent : null,
    maxRunning:
      isAmount(maxRunning) && Number.isInteger(maxRunning) && maxRunning > 0 ? maxRunning : null,
    busy: value.busy === true,
    upgradeUrl: moneyUrl(value.upgrade_url),
    creditsUrl: moneyUrl(value.credits_url),
    overageUrl: moneyUrl(value.overage_url),
    ...(member ? { member } : {}),
    ...(admin === null
      ? {}
      : { admin: { name: adminText(admin.name), email: adminText(admin.email) } }),
  };
}

/**
 * Cloud's `gateway` field: the account's, or a member's team's, models run on its company gateway
 * (libraos/cloud#938). Nothing when absent, or when it says the plan includes LibraOS model use.
 */
function parseCompanyGateway(value: unknown): { gateway?: LibraosCompanyGateway } {
  if (!isRecord(value) || value.model_use_included === true) return {};
  // The owner's switch comes in the same field, alone for a team on no company gateway.
  if ("localModels" in value && Object.keys(value).length === 1) return {};
  const url = httpsUrl(value.url);
  const said =
    typeof value.message === "string" && value.message.trim() !== "" && value.message.length <= 500
      ? value.message.trim()
      : null;
  const message =
    said ??
    (url === null
      ? "Model use for your team is on your company gateway."
      : `Model use for your team is on your company gateway: ${url}`);
  const counted = value.usage_counted === true ? { usageCounted: true as const } : {};
  return { gateway: { url, message, ...counted } };
}

/** The owner's switch for LibraOS models on the team's computers; anything but its "off" is on. */
const parseLocalModels = (gateway: unknown): { localModels?: false } =>
  isRecord(gateway) && gateway.localModels === false ? { localModels: false } : {};

export type CompanyWorkspaceLimits = NonNullable<LibraosCompanyGateway["workspaceLimits"]>;

/**
 * A credits answer on the person's key for their company gateway (core#2155): Console can get one,
 * `unissued` when it can't for this gateway, `none` for an account that is on no such gateway.
 */
export type CompanyKeySaid =
  | { readonly workspaceLimits: CompanyWorkspaceLimits }
  | "unissued"
  | "none";

/** Null when the read says nothing: it failed, or can't be read. */
export function companyKeyOf(status: number, body: unknown): CompanyKeySaid | null {
  if (status < 200 || status >= 300 || parseCredits(body, LIBRAOS_CLOUD_ORIGIN) === null)
    return null;
  const value = isRecord(body) ? body.gateway : undefined;
  if (!isRecord(value) || parseCompanyGateway(value).gateway === undefined) return "none";
  const limits = isRecord(value.workspace_limits) ? value.workspace_limits : {};
  const { per_day: perDay, per_month: perMonth } = limits;
  if (value.issues_keys !== true) return "unissued";
  if (!isAmount(perDay) || !isAmount(perMonth) || perDay <= 0 || perMonth <= 0) return "unissued";
  return { workspaceLimits: { perDay, perMonth } };
}

/** Where the person's key for its company gateway stands here; `origin`, the gateway it is for. */
export type CompanySetUp = Pick<
  LibraosCompanyGateway,
  "setUp" | "needsSignIn" | "ownChoice" | "workspaceLimits"
> & {
  readonly origin?: string;
};

/** The balance with that. It names the key's own gateway, which a chat is only sent to. */
export function withCompanySetUp(
  credits: LibraosGatewayCredits | null,
  { origin, ...added }: CompanySetUp,
): LibraosGatewayCredits | null {
  if (credits?.gateway === undefined) return credits;
  const { url } = credits.gateway;
  const named = origin === undefined || (url !== null && gatewayOriginOf(url) === origin);
  const gateway = { ...credits.gateway, ...added, ...(named ? {} : { url: origin }) };
  return "member" in credits ? { ...credits, gateway } : { ...credits, gateway };
}

export type CompanyKeyAnswer =
  | {
      readonly kind: "issued";
      readonly keyId: string;
      readonly origin: string;
      readonly key: string;
      /** By this computer's clock, as below. */
      readonly endsAt: number;
    }
  | { readonly kind: "renewed"; readonly endsAt: number }
  /** The key can't be renewed any more: a new one is to be asked for. */
  | { readonly kind: "ended" }
  /** Console's word that there is no key for the person now. */
  | { readonly kind: "none" }
  /** Anything else changes nothing here. `retryAfter`: at least how long Console asks to wait. */
  | { readonly kind: "failed"; readonly retryAfter: number };

/**
 * POST /v1/enterprise-gateway-key and its /renew. The key's end is counted from Console's own
 * clock (its Date header), so one that differs here makes no fresh key look ended.
 */
export function readCompanyKeyAnswer(
  answer: {
    readonly status: number;
    readonly body: unknown;
    readonly retryAfter: string | undefined;
    readonly date: string | undefined;
  },
  now: number,
): CompanyKeyAnswer {
  const { status, body } = answer;
  const failed = {
    kind: "failed",
    retryAfter: Math.max(0, Number(answer.retryAfter ?? "") || 0) * 1000,
  } as const;
  if (!isRecord(body)) return failed;
  if (status === 409 && body.error === "key_ended") return { kind: "ended" };
  if (status === 409 && body.error === "not_on_gateway") return { kind: "none" };
  if (status === 403 && body.error === "gateway_account_disabled") return { kind: "none" };
  if (status === 403 && body.code === "viewer_read_only") return { kind: "none" };
  const { key_id: keyId, url, key, expires_at: expiresAt } = body;
  if (status < 200 || status >= 300 || typeof keyId !== "string" || !isTime(expiresAt))
    return failed;
  const sent = Date.parse(answer.date ?? "");
  const endsAt = now + Date.parse(expiresAt) - (Number.isNaN(sent) ? now : sent);
  if (key === undefined) return { kind: "renewed", endsAt };
  const origin = typeof url === "string" ? gatewayOriginOf(url) : null;
  if (
    origin === null ||
    typeof key !== "string" ||
    key.trim() === "" ||
    /[\r\n\0]/.test(key.trim())
  )
    return failed;
  return { kind: "issued", keyId, origin, key: key.trim(), endsAt };
}

/**
 * The gateway's list of the person's workspaces: the names of those it saved because the key they
 * rested on had ended, which a new key opens again. Null when it can't be read.
 */
export function closedWithKey(status: number, body: unknown): ReadonlyArray<string> | null {
  if (status < 200 || status >= 300 || !isRecord(body) || !Array.isArray(body.workspaces))
    return null;
  return body.workspaces.flatMap((row) =>
    isRecord(row) &&
    typeof row.name === "string" &&
    row.state === "saved" &&
    row.saved_reason === "entitlement_closed"
      ? [row.name]
      : [],
  );
}

function parseMemberLimit(value: unknown): LibraosGatewayMemberLimit | null {
  if (!isRecord(value)) return null;
  const { limit_percent: limit, used_percent: used, resets_at: resetsAt } = value;
  if (!isPercent(limit) || !isAmount(used) || used < 0) return null;
  return {
    limitPercent: limit,
    usedPercent: used,
    resetsAt: typeof resetsAt === "string" && !Number.isNaN(Date.parse(resetsAt)) ? resetsAt : null,
  };
}

const WINDOW_NAMES = ["5h", "7d", "month"] as const;
const instant = (value: unknown) =>
  typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null;
const share = (value: unknown) => (isAmount(value) && value >= 0 ? value : null);

/** The plan's use Console sends with its name; nothing when it sent none (no running plan). */
function parsePlanUsage(plan: Record<string, unknown>): { usage?: LibraosPlanUsage } {
  const windows = (Array.isArray(plan.windows) ? plan.windows : []).flatMap((entry) => {
    if (!isRecord(entry)) return [];
    const name = WINDOW_NAMES.find((known) => known === entry.name);
    const usedPercent = share(entry.used_percent);
    if (name === undefined || usedPercent === null) return [];
    const reserved = share(entry.reserved_percent);
    return [
      {
        name,
        usedPercent,
        reservedPercent: reserved !== null && reserved > 0 ? reserved : null,
        resetsAt: instant(entry.resets_at),
      },
    ];
  });
  const usedPercent = share(plan.used_percent);
  if (usedPercent === null && windows.length === 0) return {};
  return { usage: { usedPercent, windows, resetsAt: instant(plan.resets_at) } };
}

/** A team member's answer: the team pays, so it carries no amount and no purchase page. */
function parseMemberCredits(
  body: Record<string, unknown>,
  origin: string,
): LibraosGatewayMemberCredits {
  const admin = isRecord(body.admin) ? body.admin : {};
  const plan = body.plan;
  return {
    member: true,
    admin: { name: adminText(admin.name), email: adminText(admin.email) },
    plan:
      isRecord(plan) && typeof plan.name === "string" && plan.name.trim() !== ""
        ? {
            name: plan.name.trim(),
            memberLimit: parseMemberLimit(plan.member_limit),
            ...parsePlanUsage(plan),
          }
        : null,
    route: parseCloudRoute(body.route, origin, true),
    ...parseCompanyGateway(body.gateway),
    ...parseLocalModels(body.gateway),
  };
}

function parseCredits(body: unknown, origin: string): LibraosGatewayCredits | null {
  if (!isRecord(body)) return null;
  if (body.member === true) return parseMemberCredits(body, origin);
  if (!isAmount(body.available_usd)) return null;
  const amounts = Array.isArray(body.amounts_usd)
    ? [...new Set(body.amounts_usd.filter((amount) => isAmount(amount) && amount > 0))]
    : [];
  const plan = body.plan;
  return {
    availableUsd: body.available_usd,
    heldUsd: isAmount(body.held_usd) ? body.held_usd : 0,
    enforced: body.enforced === true,
    amountsUsd: amounts.toSorted((a, b) => a - b),
    creditsUrl: consolePageUrl(body.credits_url, origin) ?? consoleCreditsUrl(origin),
    plan:
      isRecord(plan) && typeof plan.name === "string"
        ? { name: plan.name, overage: plan.overage === true, ...parsePlanUsage(plan) }
        : null,
    route: parseCloudRoute(body.route, origin),
    ...parseCompanyGateway(body.gateway),
    ...parseLocalModels(body.gateway),
  };
}

// Console's refusal code: `error.code` (missing_scope), else `error.type` (owner_only).
function refusalCode(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const error = isRecord(body.error) ? body.error : body;
  const code = typeof error.code === "string" ? error.code : error.type;
  return typeof code === "string" && /^[\w.-]{1,64}$/.test(code) ? code : null;
}

/** A usage read refused; `missingScope`: the key lacks the `budget` scope every usage read needs. */
export interface UsageRefusal {
  readonly refusal: string;
  readonly missingScope?: true;
}

const MISSING_BUDGET_SCOPE =
  "This LibraOS key can't read usage. Sign out and sign in again, or connect a key that has the budget scope.";

/** Console's 403 missing_scope for the `budget` scope (an answer naming no scope is taken as it). */
function missingBudgetScope(status: number, body: unknown): UsageRefusal | null {
  if (status !== 403 || refusalCode(body) !== "missing_scope") return null;
  const error = isRecord(body) && isRecord(body.error) ? body.error : body;
  const scope = isRecord(error) ? error.scope : undefined;
  return scope === undefined || scope === "budget"
    ? { refusal: MISSING_BUDGET_SCOPE, missingScope: true }
    : null;
}

export type CreditsAnswer = { readonly credits: LibraosGatewayCredits | null } | UsageRefusal;

export function readCreditsAnswer(
  status: number,
  body: unknown,
  origin: string = LIBRAOS_CLOUD_ORIGIN,
): CreditsAnswer {
  if (status >= 200 && status < 300) return { credits: parseCredits(body, origin) };
  if (status === 404 || status === 501) return { credits: null };
  return (
    missingBudgetScope(status, body) ?? { refusal: cloudRefusal(status, body, "read the balance") }
  );
}

/** PATCH /v1/account/settings: a team member's 403 says the owner decides. */
export function readCloudRouteAnswer(status: number, body: unknown): { readonly refusal?: string } {
  if (status >= 200 && status < 300) return {};
  if (status === 403) {
    const code = refusalCode(body);
    if (code === "owner_only")
      return {
        refusal:
          "Only your team's owner can change where tasks run. Ask them to change it in LibraOS.",
      };
    if (code === "missing_scope")
      return {
        refusal:
          "This sign-in can't change where tasks run. Sign out of LibraOS and sign in again, or change it in Console under Workers.",
      };
    return {
      refusal: `LibraOS refused to change where tasks run (${code ?? `HTTP ${status}`}).`,
    };
  }
  if (status === 404 || status === 501)
    return { refusal: "LibraOS can't change where tasks run for this account yet." };
  return { refusal: cloudRefusal(status, body, "change where tasks run") };
}

export type PlanOverageAnswer =
  | { readonly planOverage: boolean }
  | { readonly unsupported: true }
  | { readonly refusal: string };

/**
 * PATCH /v1/account/settings `plan_overage`: a Console from before the setting answers 404 or 405,
 * and the owner turns it on on Console's Plans page instead.
 */
export function readPlanOverageAnswer(
  status: number,
  body: unknown,
  asked: boolean,
): PlanOverageAnswer {
  if (status >= 200 && status < 300) {
    const saved = isRecord(body) ? body.plan_overage : undefined;
    return { planOverage: typeof saved === "boolean" ? saved : asked };
  }
  if (status === 404 || status === 405) return { unsupported: true };
  const code = refusalCode(body);
  if (status === 403 && code === "owner_only")
    return {
      refusal:
        "Only your team's owner can turn on credits after the plan limit. Ask them to turn it on in LibraOS.",
    };
  if (status === 409 && code === "overage_unavailable")
    return {
      refusal: cloudSaid(body) || "Your plan has no setting to use credits after its limit.",
    };
  if (status === 403)
    return {
      refusal: `LibraOS refused to change credits after the plan limit (${code ?? `HTTP ${status}`}).`,
    };
  return { refusal: cloudRefusal(status, body, "change credits after the plan limit") };
}

export type CheckoutAnswer = LibraosGatewayCheckout | { readonly refusal: string };

/**
 * Stripe Checkout's page, for credits or a plan; Console's Credits page when Console has no
 * checkout or billing is down.
 */
export function readCheckoutAnswer(
  status: number,
  body: unknown,
  origin: string = LIBRAOS_CLOUD_ORIGIN,
): CheckoutAnswer {
  if (status >= 200 && status < 300) {
    const url = isRecord(body) ? httpsUrl(body.url) : null;
    return url === null ? { refusal: "LibraOS answered with an unreadable checkout." } : { url };
  }
  if (status === 404 || status === 503) return { url: consoleCreditsUrl(origin) };
  // A team member's key: Console's own words say who buys ("Only the team's owner can …").
  if (status === 403 && refusalCode(body) === "owner_only")
    return {
      refusal:
        cloudSaid(body) ||
        "Only your team's owner can buy credits or plans. Ask them if the team needs more.",
    };
  return { refusal: cloudRefusal(status, body, "start a checkout") };
}

const PLAN_STATES: ReadonlyArray<LibraosGatewayPlan["state"]> = [
  "available",
  "current",
  "coming_soon",
  "unavailable",
];

const sentText = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

// A plan this app cannot read is left out rather than failing the list.
function parsePlan(value: unknown): LibraosGatewayPlan | null {
  if (!isRecord(value)) return null;
  const { id, name, price_usd: price, interval, summary, includes, state } = value;
  if (typeof id !== "string" || id.trim() === "" || typeof name !== "string") return null;
  if (!isAmount(price) || price < 0) return null;
  if (interval !== "month" && interval !== "year") return null;
  const known = PLAN_STATES.find((candidate) => candidate === state);
  const lines = Array.isArray(includes)
    ? includes.flatMap((line) => (typeof line === "string" && line.trim() !== "" ? [line] : []))
    : [];
  const includesLead = sentText(value.lead);
  return {
    id,
    name,
    priceUsd: price,
    interval,
    summary: typeof summary === "string" ? summary : "",
    ...(lines.length > 0 ? { includes: lines } : {}),
    ...(includesLead === null ? {} : { includesLead }),
    ...(value.per_seat === true ? { perSeat: true } : {}),
    state: known ?? "unavailable",
  };
}

// A team member's answer (member true) holds only the team's plan, with no price or page: nothing
// on offer to them, as Console sells to the owner alone.
function parsePlans(body: unknown, origin: string): LibraosGatewayPlans | null {
  if (!isRecord(body) || body.member === true || !Array.isArray(body.plans)) return null;
  const plans = body.plans.flatMap((plan) => parsePlan(plan) ?? []);
  const current = typeof body.current === "string" && body.current !== "" ? body.current : null;
  const note = sentText(body.note);
  return {
    plans,
    current,
    manageUrl: consolePageUrl(body.manage_url, origin) ?? consoleCreditsUrl(origin),
    ...(note === null ? {} : { note }),
    ...parseCompanyGateway(body.gateway),
  };
}

export type PlansAnswer =
  | {
      readonly plans: LibraosGatewayPlans | null;
      /** The account, or a member's team, is on Enterprise; older Consoles never say so. */
      readonly enterprise: boolean;
      /** As in the credits. */
      readonly localModels?: false;
    }
  | UsageRefusal;

export function readPlansAnswer(
  status: number,
  body: unknown,
  origin: string = LIBRAOS_CLOUD_ORIGIN,
): PlansAnswer {
  if (status >= 200 && status < 300)
    return {
      plans: parsePlans(body, origin),
      enterprise: isRecord(body) && body.enterprise === true,
      ...(isRecord(body) ? parseLocalModels(body.gateway) : {}),
    };
  if (status === 404 || status === 501) return { plans: null, enterprise: false };
  return (
    missingBudgetScope(status, body) ?? { refusal: cloudRefusal(status, body, "read the plans") }
  );
}

/** What the app names the plan of an account Console's plans say is on Enterprise. */
const ENTERPRISE_PLAN_NAME = "Enterprise";

/** The plans with the account's own named Enterprise, when it is on it; the others as sold. */
export function withEnterprisePlans(
  plans: LibraosGatewayPlans | null,
  enterprise: boolean,
): LibraosGatewayPlans | null {
  if (plans === null || !enterprise) return plans;
  const current =
    plans.plans.find((plan) => plan.id === plans.current) ??
    plans.plans.find((plan) => plan.state === "current");
  return {
    ...plans,
    plans: plans.plans.map((plan) =>
      plan === current ? { ...plan, name: ENTERPRISE_PLAN_NAME } : plan,
    ),
  };
}

/**
 * The balance with its plan named Enterprise, the owner's or a member's, when it is on it: the
 * plans said so, or this answer does, as only Enterprise counts a company gateway's use.
 */
export function withEnterpriseCredits(
  credits: LibraosGatewayCredits | null,
  enterprise: boolean,
): LibraosGatewayCredits | null {
  if (credits === null || credits.plan === null) return credits;
  if (!enterprise && credits.gateway?.usageCounted !== true) return credits;
  return "member" in credits
    ? { ...credits, plan: { ...credits.plan, name: ENTERPRISE_PLAN_NAME } }
    : { ...credits, plan: { ...credits.plan, name: ENTERPRISE_PLAN_NAME } };
}

/** The current account's row named Enterprise, when it is on it; other accounts as Console says. */
export function withEnterpriseAccount<
  A extends { readonly current: boolean; readonly plan: string },
>(rows: ReadonlyArray<A>, enterprise: boolean): ReadonlyArray<A> {
  return enterprise
    ? rows.map((row) => (row.current ? { ...row, plan: ENTERPRISE_PLAN_NAME } : row))
    : rows;
}

const isTime = (value: unknown): value is string =>
  typeof value === "string" && !Number.isNaN(Date.parse(value));
const grantId = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" && value.length <= 200 ? value : null;

// A grant this app cannot read (a kind it does not know) is left out rather than failing the list.
function parseReset(value: unknown): LibraosPlanReset | null {
  if (!isRecord(value)) return null;
  const id = grantId(value.id);
  if (id === null || !isResetKind(value.kind) || !isTime(value.expires_at)) return null;
  return { id, kind: value.kind, expiresAt: value.expires_at };
}

function parseResetPast(value: unknown): LibraosPlanResetPast | null {
  if (!isRecord(value)) return null;
  const { kind, state, at } = value;
  const id = grantId(value.id);
  if (id === null || !isResetKind(kind) || !isTime(at)) return null;
  if (state !== "used" && state !== "expired" && state !== "revoked") return null;
  return { id, kind, state, at };
}

function parsePlanResets(body: unknown): LibraosPlanResets | null {
  if (!isRecord(body)) return null;
  const list = <A>(value: unknown, parse: (item: unknown) => A | null): A[] =>
    Array.isArray(value) ? value.flatMap((item) => parse(item) ?? []) : [];
  return {
    canUse: body.can_use === true,
    available: list(body.available, parseReset),
    history: list(body.history, parseResetPast),
  };
}

export type PlanResetsAnswer = { readonly resets: LibraosPlanResets | null } | UsageRefusal;

/** GET /v1/plan/resets: a Console from before resets answers 404, and the app shows none. */
export function readPlanResetsAnswer(status: number, body: unknown): PlanResetsAnswer {
  if (status >= 200 && status < 300) return { resets: parsePlanResets(body) };
  if (status === 404 || status === 501) return { resets: null };
  return (
    missingBudgetScope(status, body) ?? {
      refusal: cloudRefusal(status, body, "read the usage limit resets"),
    }
  );
}

function parseTeamMember(value: unknown): LibraosTeamMemberUsage | null {
  if (!isRecord(value) || typeof value.email !== "string" || value.email.trim() === "") return null;
  const used = share(value.used_percent);
  if (used === null) return null;
  const reserved = share(value.reserved_percent);
  const limit = share(value.limit_percent);
  return {
    email: value.email.trim(),
    owner: value.owner === true,
    usedPercent: used,
    reservedPercent: reserved !== null && reserved > 0 ? reserved : null,
    limitPercent: limit !== null && limit > 0 ? limit : null,
    limitUsedPercent: limit !== null && limit > 0 ? share(value.limit_used_percent) : null,
    limitDefault: value.limit_default === true,
  };
}

export type TeamUsageAnswer = { readonly team: LibraosTeamUsage | null } | UsageRefusal;

/**
 * GET /v1/plan/members: a Console from before it answers 404, and a team member's key 403
 * owner_only, as the team's use is its owner's to see. Both show nothing. A key without the
 * `budget` scope (403 missing_scope) is no sign of a member: it fails as such.
 */
export function readTeamUsageAnswer(status: number, body: unknown): TeamUsageAnswer {
  if (status >= 200 && status < 300) {
    if (!isRecord(body)) return { team: null };
    const members = Array.isArray(body.members) ? body.members : [];
    return {
      team: {
        resetsAt: instant(body.resets_at),
        members: members.flatMap((member) => parseTeamMember(member) ?? []),
      },
    };
  }
  if (status === 404 || status === 501) return { team: null };
  if (status === 403 && refusalCode(body) === "owner_only") return { team: null };
  return (
    missingBudgetScope(status, body) ?? {
      refusal: cloudRefusal(status, body, "read your team's use"),
    }
  );
}

const RESET_REFUSALS: ReadonlyArray<LibraosPlanResetRefusal> = [
  "used",
  "expired",
  "revoked",
  "nothing_to_reset",
  "month_used_up",
  "owner_only",
  "no_plan",
];

/**
 * POST /v1/plan/resets/{id}/use: Console's refusals come back as their code, which the app words
 * in the person's language; anything else fails with Console's message.
 */
export function readPlanResetUseAnswer(
  status: number,
  body: unknown,
): LibraosPlanResetUseResult | { readonly refusal: string } {
  if (status >= 200 && status < 300) return { used: true };
  const code = refusalCode(body);
  const known = RESET_REFUSALS.find((refusal) => refusal === code);
  if (known !== undefined && (status === 402 || status === 403 || status === 409))
    return { refused: known };
  if (status === 404) return { refused: "unknown" };
  if (status === 402) return { refused: "no_plan" };
  return { refusal: cloudRefusal(status, body, "use the reset") };
}
