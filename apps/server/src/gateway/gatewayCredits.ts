import {
  LIBRAOS_CLOUD_ORIGIN,
  LibraosCloudRouteReason,
  type LibraosCloudRoute,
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
} from "@t3tools/contracts";

import * as Schema from "effect/Schema";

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
  };
}

export type CreditsAnswer =
  | { readonly credits: LibraosGatewayCredits | null }
  | { readonly refusal: string };

export function readCreditsAnswer(
  status: number,
  body: unknown,
  origin: string = LIBRAOS_CLOUD_ORIGIN,
): CreditsAnswer {
  if (status >= 200 && status < 300) return { credits: parseCredits(body, origin) };
  if (status === 404 || status === 501) return { credits: null };
  return { refusal: cloudRefusal(status, body, "read the balance") };
}

/** PATCH /v1/account/settings: a team member's 403 says the owner decides. */
// Console's refusal code: `error.code` (missing_scope), else `error.type` (owner_only).
function refusalCode(body: unknown): string | null {
  if (!isRecord(body)) return null;
  const error = isRecord(body.error) ? body.error : body;
  const code = typeof error.code === "string" ? error.code : error.type;
  return typeof code === "string" && /^[\w.-]{1,64}$/.test(code) ? code : null;
}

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
  return {
    id,
    name,
    priceUsd: price,
    interval,
    summary: typeof summary === "string" ? summary : "",
    ...(lines.length > 0 ? { includes: lines } : {}),
    state: known ?? "unavailable",
  };
}

// A team member's answer (member true) holds only the team's plan, with no price or page: nothing
// on offer to them, as Console sells to the owner alone.
function parsePlans(body: unknown, origin: string): LibraosGatewayPlans | null {
  if (!isRecord(body) || body.member === true || !Array.isArray(body.plans)) return null;
  const plans = body.plans.flatMap((plan) => parsePlan(plan) ?? []);
  const current = typeof body.current === "string" && body.current !== "" ? body.current : null;
  return {
    plans,
    current,
    manageUrl: consolePageUrl(body.manage_url, origin) ?? consoleCreditsUrl(origin),
  };
}

export type PlansAnswer =
  | { readonly plans: LibraosGatewayPlans | null }
  | { readonly refusal: string };

export function readPlansAnswer(
  status: number,
  body: unknown,
  origin: string = LIBRAOS_CLOUD_ORIGIN,
): PlansAnswer {
  if (status >= 200 && status < 300) return { plans: parsePlans(body, origin) };
  if (status === 404 || status === 501) return { plans: null };
  return { refusal: cloudRefusal(status, body, "read the plans") };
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

export type PlanResetsAnswer =
  | { readonly resets: LibraosPlanResets | null }
  | { readonly refusal: string };

/** GET /v1/plan/resets: a Console from before resets answers 404, and the app shows none. */
export function readPlanResetsAnswer(status: number, body: unknown): PlanResetsAnswer {
  if (status >= 200 && status < 300) return { resets: parsePlanResets(body) };
  if (status === 404 || status === 501) return { resets: null };
  return { refusal: cloudRefusal(status, body, "read the usage limit resets") };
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

export type TeamUsageAnswer =
  | { readonly team: LibraosTeamUsage | null }
  | { readonly refusal: string };

/**
 * GET /v1/plan/members: a Console from before it answers 404, and a team member's key 403
 * owner_only, as the team's use is its owner's to see. Both show nothing.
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
  return { refusal: cloudRefusal(status, body, "read your team's use") };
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
