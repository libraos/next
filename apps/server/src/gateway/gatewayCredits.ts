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
} from "@t3tools/contracts";

import * as Schema from "effect/Schema";

import { consoleCreditsUrl, consolePageUrl } from "./consoleOrigin.ts";
import { cloudRefusal, cloudSaid } from "./deviceSignIn.ts";

const isRouteReason = Schema.is(LibraosCloudRouteReason);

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
        ? { name: plan.name.trim(), memberLimit: parseMemberLimit(plan.member_limit) }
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
        ? { name: plan.name, overage: plan.overage === true }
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
