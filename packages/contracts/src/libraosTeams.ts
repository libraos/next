import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { isLibraosGatewayInstanceId } from "./libraosGateway.ts";

// A person's LibraOS accounts and Teams, as Console's team API answers Next's key (libraos/cloud#864):
// the switcher, All teams, one Team's people, invites, the owner's seat and New team. Console's
// own words for a role (`observer`) never reach a client: it is a Viewer here.

/** Someone's role in one account. */
export const LibraosTeamRole = Schema.Literals(["owner", "member", "viewer"]);
export type LibraosTeamRole = typeof LibraosTeamRole.Type;

/** Where an account is listed: their own, a Team they manage, the Team they have a seat in, or one they view. */
export const LibraosTeamGroup = Schema.Literals(["own", "managed", "member", "viewer"]);
export type LibraosTeamGroup = typeof LibraosTeamGroup.Type;

/** ok, or what needs the owner's attention: a failed payment, the plan used up, or credits paying past it. */
export const LibraosTeamStatus = Schema.Literals([
  "ok",
  "payment_failed",
  "limit_reached",
  "overage_on",
]);
export type LibraosTeamStatus = typeof LibraosTeamStatus.Type;

export const LibraosTeamAccount = Schema.Struct({
  accountId: Schema.String,
  name: Schema.String,
  role: LibraosTeamRole,
  group: LibraosTeamGroup,
  /** The owner gave their seat to the team: they manage and pay, and use no LibraOS models. */
  billingOnly: Schema.Boolean,
  /** Whether this person may use LibraOS models with this account's key. */
  canUseModels: Schema.Boolean,
  /** Console's plan name, shown as is. */
  plan: Schema.String,
  status: LibraosTeamStatus,
  /** The account the connected key is for. */
  current: Schema.Boolean,
});
export type LibraosTeamAccount = typeof LibraosTeamAccount.Type;

/** The person's accounts: their own first, then managed, seat and viewed Teams, each by name. */
export const LibraosTeamAccounts = Schema.Struct({
  accounts: Schema.Array(LibraosTeamAccount),
});
export type LibraosTeamAccounts = typeof LibraosTeamAccounts.Type;

/** One row of All teams. A seat member's row has no numbers: a member sees no one else's use. */
export const LibraosTeamSummaryRow = Schema.Struct({
  ...LibraosTeamAccount.fields,
  seatsUsed: Schema.NullOr(Schema.Int),
  /** Null when the plan has no included seats (a Team priced by the seat). */
  seatsIncluded: Schema.NullOr(Schema.Int),
  members: Schema.NullOr(Schema.Int),
  viewers: Schema.NullOr(Schema.Int),
  /** What was charged to credits this month (UTC month), in US dollars. */
  spendUsd: Schema.NullOr(Schema.Finite),
  /** The plan's weekly window used; null without a running plan. */
  weeklyUsedPercent: Schema.NullOr(Schema.Finite),
  needsAttention: Schema.Boolean,
});
export type LibraosTeamSummaryRow = typeof LibraosTeamSummaryRow.Type;

export const LibraosTeamsSummary = Schema.Struct({
  rows: Schema.Array(LibraosTeamSummaryRow),
  totals: Schema.Struct({
    teams: Schema.Int,
    spendUsd: Schema.Finite,
    needsAttention: Schema.Int,
  }),
  /**
   * Console's word on whether the person may open a new team (libraos/cloud#877); absent from a
   * Console that does not say.
   */
  canOpenTeam: Schema.optionalKey(Schema.Boolean),
});
export type LibraosTeamsSummary = typeof LibraosTeamsSummary.Type;

/** A person in one Team: its owner (id `owner`), a Member or a Viewer. */
export const LibraosTeamPerson = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: LibraosTeamRole,
  billingOnly: Schema.Boolean,
  /** Their Cloud Workers spend this month, in US dollars. */
  spendUsd: Schema.NullOr(Schema.Finite),
  /** Their share of the plan's monthly allowance used; null without a shared plan. */
  usedPercent: Schema.NullOr(Schema.Finite),
  /** Their limit, as a share of the allowance; null for none. */
  limitPercent: Schema.NullOr(Schema.Int),
  /** The limit is the team's default, as they have none of their own. */
  limitDefault: Schema.Boolean,
});
export type LibraosTeamPerson = typeof LibraosTeamPerson.Type;

export const LibraosTeamInviteRole = Schema.Literals(["member", "viewer"]);
export type LibraosTeamInviteRole = typeof LibraosTeamInviteRole.Type;

export const LibraosTeamInvite = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  role: LibraosTeamInviteRole,
  /** RFC 3339. */
  expiresAt: Schema.String,
  /** Not emailed: the owner sends its link themselves (libraos/cloud#886). */
  byLink: Schema.Boolean,
});
export type LibraosTeamInvite = typeof LibraosTeamInvite.Type;

/**
 * An invite just sent. A link-mode invite carries its join link, which Console answers only here
 * and only once: the app shows it to the owner and keeps it nowhere.
 */
export const LibraosTeamSentInvite = Schema.Struct({
  ...LibraosTeamInvite.fields,
  inviteUrl: Schema.NullOr(Schema.String),
});
export type LibraosTeamSentInvite = typeof LibraosTeamSentInvite.Type;

export const LibraosTeamSeats = Schema.Struct({
  /** Seats taken: the owner's (unless billing only) and the Members'. Viewers take none. */
  used: Schema.Int,
  /** Null when the plan includes no seats (priced by the seat). */
  included: Schema.NullOr(Schema.Int),
  extra: Schema.Int,
  /** An extra seat's monthly price; null when none are sold. */
  extraSeatUsd: Schema.NullOr(Schema.Finite),
  /** No extra seats are sold past the included ones. */
  capped: Schema.Boolean,
  ownerTakesSeat: Schema.Boolean,
});
export type LibraosTeamSeats = typeof LibraosTeamSeats.Type;

/** The connected key's account, as its owner or a Viewer sees it. */
export const LibraosTeam = Schema.Struct({
  account: LibraosTeamAccount,
  seats: LibraosTeamSeats,
  people: Schema.Array(LibraosTeamPerson),
  invites: Schema.Array(LibraosTeamInvite),
  /**
   * The owner sends invite links themselves and LibraOS emails none (libraos/cloud#886); absent
   * from a Console that does not have the setting.
   */
  inviteByLink: Schema.optionalKey(Schema.Boolean),
});
export type LibraosTeam = typeof LibraosTeam.Type;

/** A refusal in Console's contract: its code, and its own English words. */
export const LibraosTeamRefusal = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
});
export type LibraosTeamRefusal = typeof LibraosTeamRefusal.Type;

export const LibraosTeamInviteInput = Schema.Struct({
  emails: Schema.Array(Schema.String.check(Schema.isMaxLength(320))).check(Schema.isMaxLength(50)),
  role: LibraosTeamInviteRole,
  /** Only the seat and price effect is answered; nobody is invited. */
  dryRun: Schema.Boolean,
  /** The owner agreed to the extra seats' price the effect named. */
  confirmExtraSeat: Schema.Boolean,
});
export type LibraosTeamInviteInput = typeof LibraosTeamInviteInput.Type;

/** What an invite would do to the Team's seats and bill. */
export const LibraosTeamInviteEffect = Schema.Struct({
  role: LibraosTeamInviteRole,
  seatsLeft: Schema.NullOr(Schema.Int),
  seatsIncluded: Schema.NullOr(Schema.Int),
  seatsAdded: Schema.Int,
  extraSeats: Schema.Int,
  extraSeatUsd: Schema.NullOr(Schema.Finite),
  monthlyChangeUsd: Schema.Finite,
  /** Sending needs the owner's agreement to the extra seats' price. */
  needsConfirm: Schema.Boolean,
  /** Why it can't be sent as it is (no seat left and none sold). */
  refusal: Schema.NullOr(LibraosTeamRefusal),
});
export type LibraosTeamInviteEffect = typeof LibraosTeamInviteEffect.Type;

export const LibraosTeamInviteResult = Schema.Struct({
  effect: LibraosTeamInviteEffect,
  /** Empty for a dry run. */
  sent: Schema.Array(LibraosTeamSentInvite),
  refused: Schema.Array(Schema.Struct({ email: Schema.String, ...LibraosTeamRefusal.fields })),
});
export type LibraosTeamInviteResult = typeof LibraosTeamInviteResult.Type;

export const LibraosTeamIdInput = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type LibraosTeamIdInput = typeof LibraosTeamIdInput.Type;

export const LibraosTeamMemberLimitInput = Schema.Struct({
  /** A person's id, or `owner` for the owner's own. */
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  /** Null removes the limit. */
  limitPercent: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
});
export type LibraosTeamMemberLimitInput = typeof LibraosTeamMemberLimitInput.Type;

export const LibraosTeamMemberLimitResult = Schema.Struct({
  id: Schema.String,
  limitPercent: Schema.NullOr(Schema.Int),
});
export type LibraosTeamMemberLimitResult = typeof LibraosTeamMemberLimitResult.Type;

export const LibraosTeamBillingOnlyInput = Schema.Struct({
  billingOnly: Schema.Boolean,
  /** Taking a seat again with every included seat in use adds an extra seat, at its price. */
  confirmExtraSeat: Schema.Boolean,
});
export type LibraosTeamBillingOnlyInput = typeof LibraosTeamBillingOnlyInput.Type;

export const LibraosTeamBillingOnlyResult = Schema.Struct({ billingOnly: Schema.Boolean });
export type LibraosTeamBillingOnlyResult = typeof LibraosTeamBillingOnlyResult.Type;

/** "I'll send invite links myself": owner only, each Team its own. */
export const LibraosTeamInviteByLinkInput = Schema.Struct({ inviteByLink: Schema.Boolean });
export type LibraosTeamInviteByLinkInput = typeof LibraosTeamInviteByLinkInput.Type;

export const LibraosTeamInviteByLinkResult = Schema.Struct({ inviteByLink: Schema.Boolean });
export type LibraosTeamInviteByLinkResult = typeof LibraosTeamInviteByLinkResult.Type;

export const LibraosTeamSwitchInput = Schema.Struct({
  accountId: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
});
export type LibraosTeamSwitchInput = typeof LibraosTeamSwitchInput.Type;

/** The account the new key is for; the old key is revoked in LibraOS. */
export const LibraosTeamSwitchResult = Schema.Struct({ account: LibraosTeamAccount });
export type LibraosTeamSwitchResult = typeof LibraosTeamSwitchResult.Type;

export const LibraosNewTeamInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});
export type LibraosNewTeamInput = typeof LibraosNewTeamInput.Type;

/** A Team opened and waiting for its first payment: it is listed once the checkout is paid. */
export const LibraosNewTeam = Schema.Struct({
  accountId: Schema.String,
  name: Schema.String,
  checkoutUrl: Schema.String,
});
export type LibraosNewTeam = typeof LibraosNewTeam.Type;

// The Gateway refuses a model call for someone with no seat: a billing-only owner
// (billing_only_no_models), or a Viewer (seat_needed). Agents word the refusal their own way, so
// both the code and Console's words are matched.
const BILLING_ONLY = /\bbilling_only_no_models\b|\bis billing only, so LibraOS models\b/i;
const VIEWER = /\bseat_needed\b|\bas a Viewer, so LibraOS models\b/i;

export type LibraosNoModelsRefusal = "billing-only" | "viewer";

/** Why a failed turn on a LibraOS Gateway agent was refused for want of a seat, or null. */
export function libraosNoModelsRefusal(
  instanceId: string | null | undefined,
  error: string | null | undefined,
): LibraosNoModelsRefusal | null {
  if (error == null || instanceId == null || !isLibraosGatewayInstanceId(instanceId)) return null;
  if (BILLING_ONLY.test(error)) return "billing-only";
  if (VIEWER.test(error)) return "viewer";
  return null;
}
