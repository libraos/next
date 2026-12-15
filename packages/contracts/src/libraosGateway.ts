import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

// The LibraOS Gateway: a Console API key (lk_…) that agentd's workers and the app's chats use for
// model access, pay as you go. The server keeps the key; clients only see whether it is connected.

export const LIBRAOS_GATEWAY_ORIGIN = "https://api.libraos.com";
/** LibraOS Cloud (Console): device sign-in (RFC 8628) and the Gateway keys a sign-in may make. */
export const LIBRAOS_CLOUD_ORIGIN = "https://console.libraos.com";
export const LIBRAOS_DEVICE_CLIENT_ID = "agentd-desktop";

/**
 * A development run may point everything that goes to the Console at another origin, such as a
 * Console on this machine: this variable for the server, `VITE_` + it for the web app. Packed and
 * production builds never read it.
 */
export const LIBRAOS_DEV_CONSOLE_ORIGIN_ENV = "LIBRAOS_DEV_CONSOLE_ORIGIN";

const isLoopbackHostname = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "[::1]" ||
  /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(hostname);

/**
 * A Console origin a development run may use instead of LIBRAOS_CLOUD_ORIGIN: https, or http on
 * this machine only, since device sign-in tokens and relay host tokens travel to it.
 */
export function parseLibraosConsoleOrigin(
  value: string,
):
  | { readonly ok: true; readonly origin: string }
  | { readonly ok: false; readonly message: string } {
  const trimmed = value.trim();
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, message: `"${trimmed}" is not a URL, such as http://localhost:8080.` };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, message: `"${trimmed}" must start with https:// or http://.` };
  }
  if (url.protocol === "http:" && !isLoopbackHostname(url.hostname)) {
    return {
      ok: false,
      message: `"${trimmed}" must use https://; http:// works only for a Console on this machine (localhost, 127.0.0.1 or [::1]).`,
    };
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return {
      ok: false,
      message: `"${trimmed}" must be an origin only, such as http://localhost:8080.`,
    };
  }
  if (url.pathname !== "/") {
    return {
      ok: false,
      message: `"${trimmed}" must be an origin without a path, such as http://localhost:8080.`,
    };
  }
  return { ok: true, origin: url.origin };
}

/** LibraOS's own Job API for Cloud Workers: the only one a signed-in device's cloud key goes to. */
export const LIBRAOS_JOB_API_URL = "https://cloud-api.libraos.com";

export const LibraosGatewaySignInPurpose = Schema.Literals(["connect", "revoke", "cloud", "relay"]);
export type LibraosGatewaySignInPurpose = typeof LibraosGatewaySignInPurpose.Type;

/** A device sign-in waiting for the person to approve its code in the browser. */
export const LibraosGatewaySignIn = Schema.Struct({
  /**
   * connect: make a Gateway key and connect it; revoke: revoke the connected key, then disconnect;
   * cloud: give LibraOS Engine this device's Cloud Workers key, for an account already signed in;
   * relay: register this computer with the LibraOS Console's relay (remote access).
   */
  purpose: LibraosGatewaySignInPurpose,
  userCode: Schema.String,
  verificationUri: Schema.String,
  /** The verification page with the code filled in. */
  verificationUriComplete: Schema.String,
  /** Epoch milliseconds. */
  expiresAt: Schema.Number,
});
export type LibraosGatewaySignIn = typeof LibraosGatewaySignIn.Type;

export const LibraosGatewayAccount = Schema.Struct({
  email: Schema.String,
  workspace: Schema.String,
});
export type LibraosGatewayAccount = typeof LibraosGatewayAccount.Type;

/** The provider instances a connected key adds; their models are the key's, not the user's. */
export const LIBRAOS_GATEWAY_INSTANCE_IDS = {
  claude: "libraosClaude",
  codex: "libraosCodex",
  opencode: "libraosOpencode",
  pi: "libraosPi",
} as const;

export const isLibraosGatewayInstanceId = (instanceId: string): boolean =>
  Object.values(LIBRAOS_GATEWAY_INSTANCE_IDS).some((id) => id === instanceId);

// The Gateway's refusals: 402 `insufficient_credits`, a used-up plan's 429 `plan_limit_reached`,
// and a team member's own limit's 429 `member_limit`. Each agent words the failed turn its own way;
// some keep the error type, some keep only the Gateway's message, so both are matched. The owner's
// own limit says "Your own limit on your team's plan" and stays a plan limit.
const OUT_OF_CREDITS = /\binsufficient_credits\b|LibraOS credits have run out/i;
const MEMBER_LIMIT = /\bmember_limit\b|\bYour limit on your team's plan\b/i;
const PLAN_LIMIT =
  /\bplan_limit_reached\b|\bplan['’]s usage limit is reached\b|\bUse credits after the plan limit\b/i;

export type LibraosCreditsRefusal = "out-of-credits" | "plan-limit" | "member-limit";

/** The Gateway refused a team member at their own limit, whatever agent words the refusal. */
export const isLibraosMemberLimitError = (error: string): boolean => MEMBER_LIMIT.test(error);

/** The Gateway refused a call at the plan's limit, whatever agent words the refusal. */
export const isLibraosPlanLimitError = (error: string): boolean => PLAN_LIMIT.test(error);

/** Which credit refusal a failed turn on a LibraOS Gateway agent is, or null for any other error. */
export function libraosCreditsRefusal(
  instanceId: string | null | undefined,
  error: string | null | undefined,
): LibraosCreditsRefusal | null {
  if (error == null || instanceId == null || !isLibraosGatewayInstanceId(instanceId)) return null;
  if (OUT_OF_CREDITS.test(error)) return "out-of-credits";
  if (isLibraosMemberLimitError(error)) return "member-limit";
  if (isLibraosPlanLimitError(error)) return "plan-limit";
  return null;
}

/** The model is one of a sub-provider whose list the key it sends to its endpoint decides. */
export const isEndpointDecidedModel = (
  auth: { readonly endpointProviders?: ReadonlyArray<string> | undefined },
  slug: string,
): boolean => {
  const separator = slug.indexOf("/");
  return separator > 0 && (auth.endpointProviders?.includes(slug.slice(0, separator)) ?? false);
};

export const LibraosGatewayModel = Schema.Struct({
  /** The Gateway's id, such as `anthropic/claude-opus-5-5`. */
  id: Schema.String,
  name: Schema.optional(Schema.String),
});
export type LibraosGatewayModel = typeof LibraosGatewayModel.Type;

export const LibraosGatewayAgentdSetup = Schema.Struct({
  /** agentd took the key: `init --model-key` exited 0. */
  ok: Schema.Boolean,
  /** What agentd printed, or why it did not run. */
  output: Schema.String,
});
export type LibraosGatewayAgentdSetup = typeof LibraosGatewayAgentdSetup.Type;

export const LibraosGatewayStatus = Schema.Struct({
  connected: Schema.Boolean,
  /** The models the key may use, from its last check; empty while not connected. */
  models: Schema.Array(LibraosGatewayModel),
  /** agentd's answer to the last connect since the server started; null before one. */
  agentd: Schema.NullOr(LibraosGatewayAgentdSetup),
  /** The Gateway's reason for refusing the key at its last refresh; null while it serves it. */
  refusal: Schema.optional(Schema.NullOr(Schema.String)),
  /** The account a sign-in made the key for; null for a pasted key. Disconnect then revokes it. */
  account: Schema.NullOr(LibraosGatewayAccount),
  /** The device sign-in waiting for approval, if any. */
  signIn: Schema.NullOr(LibraosGatewaySignIn),
  /** What the last disconnect did to the key in LibraOS (revoked, or why not). */
  notice: Schema.NullOr(Schema.String),
});
export type LibraosGatewayStatus = typeof LibraosGatewayStatus.Type;

export const LibraosGatewayConnectInput = Schema.Struct({
  key: Schema.String.check(Schema.isMaxLength(4096)),
});
export type LibraosGatewayConnectInput = typeof LibraosGatewayConnectInput.Type;

export const LibraosGatewaySignInStartInput = Schema.Struct({
  purpose: LibraosGatewaySignInPurpose,
});
export type LibraosGatewaySignInStartInput = typeof LibraosGatewaySignInStartInput.Type;

/** The account's "Run tasks on": Cloud Workers first (auto) or this machine (local). */
export const LibraosCloudRouteSetting = Schema.Literals(["auto", "local"]);
export type LibraosCloudRouteSetting = typeof LibraosCloudRouteSetting.Type;

/** Why Console says the account's tasks can't go to Cloud Workers now. */
export const LibraosCloudRouteReason = Schema.Literals([
  "route_off",
  "plan_past_due",
  "allowance_exhausted",
  "no_credit",
  "not_enabled",
  "suspended",
  /** A team member's own share of the team's allowance is used up (the pool may not be). */
  "member_limit",
]);
export type LibraosCloudRouteReason = typeof LibraosCloudRouteReason.Type;

/**
 * Console's route block: where the account's tasks go and whether its allowance or credits cover
 * one now. Percentages only; dollar amounts stay between Console and LibraOS Engine.
 */
export const LibraosCloudRoute = Schema.Struct({
  /** Null when Console named neither value. */
  setting: Schema.NullOr(LibraosCloudRouteSetting),
  eligible: Schema.Boolean,
  /** Null while eligible, or for a reason this app does not know. */
  reason: Schema.NullOr(LibraosCloudRouteReason),
  funding: Schema.NullOr(Schema.Literals(["plan", "credits"])),
  availableNowPercent: Schema.NullOr(Schema.Finite),
  /** How many cloud tasks the plan runs at once; null when Console sets no limit. */
  maxRunning: Schema.NullOr(Schema.Int),
  busy: Schema.Boolean,
  upgradeUrl: Schema.NullOr(Schema.String),
  creditsUrl: Schema.NullOr(Schema.String),
  overageUrl: Schema.NullOr(Schema.String),
  /** The answer is for a team member: only the team's admin pays, raises limits or sets routing. */
  member: Schema.optionalKey(Schema.Boolean),
  /** The team admin a member asks, when Console names one. */
  admin: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({ name: Schema.NullOr(Schema.String), email: Schema.NullOr(Schema.String) }),
    ),
  ),
});
export type LibraosCloudRoute = typeof LibraosCloudRoute.Type;

export const LibraosCloudRouteInput = Schema.Struct({ setting: LibraosCloudRouteSetting });
export type LibraosCloudRouteInput = typeof LibraosCloudRouteInput.Type;

/** The account's "Use credits after the plan limit" in Console; owners only. */
export const LibraosPlanOverageInput = Schema.Struct({ on: Schema.Boolean });
export type LibraosPlanOverageInput = typeof LibraosPlanOverageInput.Type;

export const LibraosPlanOverageResult = Schema.Union([
  /** Console saved it; the credits read shows it as `plan.overage` once read again. */
  Schema.Struct({ planOverage: Schema.Boolean }),
  /** An older Console cannot change it from the app (404/405): the owner turns it on in Console. */
  Schema.Struct({ unsupported: Schema.Literal(true) }),
]);
export type LibraosPlanOverageResult = typeof LibraosPlanOverageResult.Type;

/**
 * A running plan's use as Console reports it with the balance: shares of the allowance, never an
 * amount. A window is the 5-hour, weekly or monthly limit.
 */
export const LibraosPlanUsage = Schema.Struct({
  /** The plan month's share used; null when Console named none. */
  usedPercent: Schema.NullOr(Schema.Finite),
  windows: Schema.Array(
    Schema.Struct({
      name: Schema.Literals(["5h", "7d", "month"]),
      usedPercent: Schema.Finite,
      /** The share open Cloud Worker jobs hold of the month; null with none. */
      reservedPercent: Schema.NullOr(Schema.Finite),
      resetsAt: Schema.NullOr(Schema.String),
    }),
  ),
  /** When the plan month resets (RFC 3339). */
  resetsAt: Schema.NullOr(Schema.String),
});
export type LibraosPlanUsage = typeof LibraosPlanUsage.Type;

/**
 * One person's use of a Team's monthly allowance, as Console tells the team's owner: shares only,
 * never an amount. The limit fields are null for someone with no limit.
 */
export const LibraosTeamMemberUsage = Schema.Struct({
  email: Schema.String,
  owner: Schema.Boolean,
  usedPercent: Schema.Finite,
  /** What their running Cloud Worker jobs reserved and have not used; null with none. */
  reservedPercent: Schema.NullOr(Schema.Finite),
  limitPercent: Schema.NullOr(Schema.Finite),
  /** How much of their limit is used or reserved. */
  limitUsedPercent: Schema.NullOr(Schema.Finite),
  /** The limit is the team's default for members, as they have none of their own. */
  limitDefault: Schema.Boolean,
});
export type LibraosTeamMemberUsage = typeof LibraosTeamMemberUsage.Type;

/** Each person's use of the Team plan, the owner first; empty without a Team plan. */
export const LibraosTeamUsage = Schema.Struct({
  /** When the plan month, and each person's use with it, resets (RFC 3339). */
  resetsAt: Schema.NullOr(Schema.String),
  members: Schema.Array(LibraosTeamMemberUsage),
});
export type LibraosTeamUsage = typeof LibraosTeamUsage.Type;

/** The connected key's account balance, as Console reports it to the account's owner. */
export const LibraosGatewayOwnerCredits = Schema.Struct({
  availableUsd: Schema.Finite,
  /** Reserved by running work, not yet spent. */
  heldUsd: Schema.Finite,
  /** Whether model calls are refused once the balance runs out. */
  enforced: Schema.Boolean,
  /** The amounts a checkout may buy; the only ones the app offers. */
  amountsUsd: Schema.Array(Schema.Finite),
  creditsUrl: Schema.String,
  plan: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      overage: Schema.Boolean,
      /** Absent when Console sent no use (no running plan, or an older Console or server). */
      usage: Schema.optionalKey(LibraosPlanUsage),
    }),
  ),
  /** Absent from an older server, null from a Console that does not route tasks yet. */
  route: Schema.optionalKey(Schema.NullOr(LibraosCloudRoute)),
});
export type LibraosGatewayOwnerCredits = typeof LibraosGatewayOwnerCredits.Type;

/** A team member's own limit on the team plan's monthly allowance, as shares. */
export const LibraosGatewayMemberLimit = Schema.Struct({
  /** The limit, as a share of the plan's monthly allowance. */
  limitPercent: Schema.Finite,
  /** How much of the limit is used or reserved. */
  usedPercent: Schema.Finite,
  /** When the plan month, and the use with it, resets (RFC 3339); null when Console named none. */
  resetsAt: Schema.NullOr(Schema.String),
});
export type LibraosGatewayMemberLimit = typeof LibraosGatewayMemberLimit.Type;

/**
 * What Console tells a team member's key: the team pays, so no amount, price or purchase page of
 * the team's; the team's owner, whom they ask; the plan's name and their own limit.
 */
export const LibraosGatewayMemberCredits = Schema.Struct({
  member: Schema.Literal(true),
  /** The team's owner; either field null when Console did not name it. */
  admin: Schema.Struct({ name: Schema.NullOr(Schema.String), email: Schema.NullOr(Schema.String) }),
  /** The team's running plan; null when it has none that allows use. */
  plan: Schema.NullOr(
    Schema.Struct({
      name: Schema.String,
      /** Null when the owner set no limit of the member's own. */
      memberLimit: Schema.NullOr(LibraosGatewayMemberLimit),
      /** The team plan's use; absent when Console sent none. */
      usage: Schema.optionalKey(LibraosPlanUsage),
    }),
  ),
  route: Schema.optionalKey(Schema.NullOr(LibraosCloudRoute)),
});
export type LibraosGatewayMemberCredits = typeof LibraosGatewayMemberCredits.Type;

/** Console's credits answer for the connected key: the owner's balance or a member's share. */
export const LibraosGatewayCredits = Schema.Union([
  LibraosGatewayOwnerCredits,
  LibraosGatewayMemberCredits,
]);
export type LibraosGatewayCredits = typeof LibraosGatewayCredits.Type;

/** The owner's balance, or null for a team member's answer, which has no amount to show. */
export const libraosOwnerCredits = (
  credits: LibraosGatewayCredits | null | undefined,
): LibraosGatewayOwnerCredits | null => (credits == null || "member" in credits ? null : credits);

/** A team member's answer, or null for the owner's. */
export const libraosMemberCredits = (
  credits: LibraosGatewayCredits | null | undefined,
): LibraosGatewayMemberCredits | null => (credits != null && "member" in credits ? credits : null);

/** A usage limit reset restores the plan's 5-hour limit, its weekly limit, or both (`full`). */
export const LibraosPlanResetKind = Schema.Literals(["full", "five_hour", "weekly"]);
export type LibraosPlanResetKind = typeof LibraosPlanResetKind.Type;

/** A reset an admin granted the plan's account, not used yet. */
export const LibraosPlanReset = Schema.Struct({
  id: Schema.String,
  kind: LibraosPlanResetKind,
  /** RFC 3339. */
  expiresAt: Schema.String,
});
export type LibraosPlanReset = typeof LibraosPlanReset.Type;

export const LibraosPlanResetPast = Schema.Struct({
  id: Schema.String,
  kind: LibraosPlanResetKind,
  state: Schema.Literals(["used", "expired", "revoked"]),
  /** When it was used, expired or was revoked (RFC 3339). */
  at: Schema.String,
});
export type LibraosPlanResetPast = typeof LibraosPlanResetPast.Type;

/** The account's usage limit resets (GET /v1/plan/resets); a team member's key reads the team's. */
export const LibraosPlanResets = Schema.Struct({
  /** Only the plan's owner may use one. */
  canUse: Schema.Boolean,
  available: Schema.Array(LibraosPlanReset),
  history: Schema.Array(LibraosPlanResetPast),
});
export type LibraosPlanResets = typeof LibraosPlanResets.Type;

export const LibraosPlanResetUseInput = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type LibraosPlanResetUseInput = typeof LibraosPlanResetUseInput.Type;

/** Why Console refused a reset; `unknown`: it knows no such grant (404). */
export const LibraosPlanResetRefusal = Schema.Literals([
  "used",
  "expired",
  "revoked",
  "nothing_to_reset",
  "month_used_up",
  "owner_only",
  "no_plan",
  "unknown",
]);
export type LibraosPlanResetRefusal = typeof LibraosPlanResetRefusal.Type;

export const LibraosPlanResetUseResult = Schema.Union([
  /** The windows are restored; the balance read again shows them. */
  Schema.Struct({ used: Schema.Literal(true) }),
  Schema.Struct({ refused: LibraosPlanResetRefusal }),
]);
export type LibraosPlanResetUseResult = typeof LibraosPlanResetUseResult.Type;

export const LibraosGatewayCheckoutInput = Schema.Struct({
  usd: Schema.Finite.check(Schema.isBetween({ minimum: 1, maximum: 100_000 })),
});
export type LibraosGatewayCheckoutInput = typeof LibraosGatewayCheckoutInput.Type;

export const LibraosGatewayCheckout = Schema.Struct({
  /** Stripe Checkout, or Console's Credits page when Console cannot start a checkout. */
  url: Schema.String,
});
export type LibraosGatewayCheckout = typeof LibraosGatewayCheckout.Type;

/**
 * available: can be subscribed to; current: the account's plan; coming_soon: shown, not sold yet;
 * unavailable: shown, nothing to click.
 */
export const LibraosGatewayPlanState = Schema.Literals([
  "available",
  "current",
  "coming_soon",
  "unavailable",
]);
export type LibraosGatewayPlanState = typeof LibraosGatewayPlanState.Type;

/** One of Console's plans; the app never names or prices a plan itself. */
export const LibraosGatewayPlan = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  priceUsd: Schema.Finite,
  interval: Schema.Literals(["month", "year"]),
  /** Console's English summary, shown as is. */
  summary: Schema.String,
  /** Console's lines of what the plan includes, as on its Plans page; older Consoles send none. */
  includes: Schema.optional(Schema.Array(Schema.String)),
  state: LibraosGatewayPlanState,
});
export type LibraosGatewayPlan = typeof LibraosGatewayPlan.Type;

export const LibraosGatewayPlans = Schema.Struct({
  plans: Schema.Array(LibraosGatewayPlan),
  /** The id of the account's plan, if it has one. */
  current: Schema.NullOr(Schema.String),
  /** Console's page for changing or cancelling a plan; the app never does either. */
  manageUrl: Schema.String,
});
export type LibraosGatewayPlans = typeof LibraosGatewayPlans.Type;

export const LibraosGatewayPlanCheckoutInput = Schema.Struct({
  plan: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type LibraosGatewayPlanCheckoutInput = typeof LibraosGatewayPlanCheckoutInput.Type;

export class LibraosGatewayError extends Schema.TaggedError<LibraosGatewayError>()(
  "LibraosGatewayError",
  {
    /** The Gateway's own message for a refused key, or what went wrong on this host. */
    message: Schema.String,
    /** relay_not_allowed: turning on remote access failed because the plan does not include it. */
    reason: Schema.optionalKey(Schema.Literal("relay_not_allowed")),
  },
) {}
