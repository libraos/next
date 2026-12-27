import {
  isLibraosGatewayInstanceId,
  LIBRAOS_GATEWAY_INSTANCE_IDS,
  libraosMemberCredits,
  type LibraosGatewayAccount,
  type LibraosGatewayCredits,
  type LibraosGatewayMemberCredits,
  type LibraosGatewayOwnerCredits,
  type LibraosGatewayPlans,
  type LibraosGatewayStatus,
} from "@t3tools/contracts/libraosGateway";
import type { LibraosTeamAccount, LibraosTeamRole } from "@t3tools/contracts/libraosTeams";
import type { ServerProvider } from "@t3tools/contracts/server";

import { welcomeAgentState } from "../../onboarding/welcomePage.logic";
import { isLowLibraosBalance } from "./libraosCredits.logic";

/** What the welcome row and the Settings card know of a read: never a guess while it is not in. */
interface Read<A> {
  readonly data: A | null;
  readonly error: string | null;
  readonly isSuccess: boolean;
}

export type LibraosConnection =
  | { readonly kind: "checking" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "signedOut" }
  | { readonly kind: "rejected"; readonly reason: string }
  | { readonly kind: "connected" };

/** The Gateway as the server last reported it; a stored key the Gateway refuses is not connected. */
export function libraosConnection(
  status: Read<Pick<LibraosGatewayStatus, "connected" | "refusal">>,
): LibraosConnection {
  const data = status.data;
  if (data === null) {
    return status.error === null ? { kind: "checking" } : { kind: "failed", error: status.error };
  }
  if (!data.connected) return { kind: "signedOut" };
  return data.refusal ? { kind: "rejected", reason: data.refusal } : { kind: "connected" };
}

export type LibraosBalance =
  | { readonly kind: "reading" }
  | { readonly kind: "failed"; readonly error: string }
  /** Console gives no balance for this account. */
  | { readonly kind: "none" }
  /** A team member's key: the team pays, so there is no balance of theirs, only their share. */
  | { readonly kind: "member"; readonly credits: LibraosGatewayMemberCredits }
  | {
      readonly kind: "usedUp" | "low" | "ok";
      readonly credits: LibraosGatewayOwnerCredits;
    };

/**
 * The balance, and whether it stops Gateway agents: used up at zero with enforcement on and no
 * plan paying for use; low below a few dollars. A plan holder at zero is not warned.
 */
export function libraosBalance(
  credits: Read<LibraosGatewayCredits>,
  onPlan: boolean,
): LibraosBalance {
  const data = credits.data;
  if (data === null) {
    if (credits.isSuccess) return { kind: "none" };
    return credits.error === null ? { kind: "reading" } : { kind: "failed", error: credits.error };
  }
  if ("member" in data) return { kind: "member", credits: data };
  if (!data.enforced) return { kind: "ok", credits: data };
  if (data.availableUsd <= 0) return { kind: onPlan ? "ok" : "usedUp", credits: data };
  return { kind: isLowLibraosBalance(data) ? "low" : "ok", credits: data };
}

export type LibraosPlan =
  | { readonly kind: "reading" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "none" }
  | { readonly kind: "active" }
  | { readonly kind: "named"; readonly name: string };

/**
 * The account's plan: named by Console's plans or by the balance, "none" only once the plans read
 * says so (an older Console with no plans sells none). A plan can be active without a display name.
 */
export function libraosPlan(
  balance: Pick<LibraosGatewayCredits, "plan"> | null,
  plans: Read<LibraosGatewayPlans>,
): LibraosPlan {
  const data = plans.data;
  const current =
    data?.plans.find((plan) => plan.id === data.current) ??
    data?.plans.find((plan) => plan.state === "current");
  if (current !== undefined) return { kind: "named", name: current.name };
  if (balance?.plan) return { kind: "named", name: balance.plan.name };
  if (data === null) {
    if (plans.isSuccess) return { kind: "none" };
    return plans.error === null ? { kind: "reading" } : { kind: "failed", error: plans.error };
  }
  return data.current === null ? { kind: "none" } : { kind: "active" };
}

/** Whom a team member asks: the owner's email, else their name; null when Console named neither. */
export function libraosTeamOwner(
  admin: { readonly name?: string | null; readonly email?: string | null } | null | undefined,
): string | null {
  return admin?.email || admin?.name || null;
}

export type LibraosSignedInAs =
  /** A pasted key: Console never told the app whose it is. */
  | { readonly kind: "apiKey" }
  | { readonly kind: "owner"; readonly email: string; readonly workspace: string | null }
  | { readonly kind: "member"; readonly email: string; readonly owner: string | null }
  /** Views a Team: no seat, no models, no limit of their own. */
  | { readonly kind: "viewer"; readonly email: string; readonly team: string };

/**
 * Whose key is connected: the account a sign-in made it for, a team member's with their team's
 * owner, a Viewer's with the Team they view (Console's teams, when read); null for a sign-in whose
 * answer named no email. A workspace that only repeats the email is not shown twice.
 */
export function libraosSignedInAs(
  account: LibraosGatewayAccount | null,
  credits: LibraosGatewayCredits | null | undefined,
  team: Pick<LibraosTeamAccount, "role" | "name"> | null = null,
): LibraosSignedInAs | null {
  if (account === null) return { kind: "apiKey" };
  const email = account.email.trim();
  if (email === "") return null;
  if (team?.role === "viewer") return { kind: "viewer", email, team: team.name };
  const member = libraosMemberCredits(credits);
  if (member !== null) return { kind: "member", email, owner: libraosTeamOwner(member.admin) };
  return { kind: "owner", email, workspace: libraosWorkspace(account) };
}

/**
 * Whether the connected account is a team member's, who sees no money amount; undefined while
 * LibraOS hasn't said. Undefined `credits` or `role`: not read, or the read failed; null: LibraOS
 * gives none. A Viewer's key gets a member's balance answer, so only the role tells them apart.
 */
export function isLibraosTeamMember(
  credits: LibraosGatewayCredits | null | undefined,
  role: LibraosTeamRole | null | undefined,
): boolean | undefined {
  // A role read earlier can be behind the balance: by itself it only ever hides.
  if (credits === undefined) return role === "member" ? true : undefined;
  if (credits === null) return role == null ? undefined : role === "member";
  if (libraosMemberCredits(credits) === null) return false;
  return role === undefined ? undefined : role !== "viewer";
}

const NUMBER = String.raw`\d+(?:[.,]\d+)*(?:e-?\d+)?`;
const AMOUNT = String.raw`(?:(?:(?:US)?[$€£]|\bUSD)\s?${NUMBER}|${NUMBER}\s?(?:[€£]|\$(?!\w)|USD\b))`;
const LIMIT = "limit|cap|budget";
// "($1.90 spent this day)", "its $2 budget" and "a limit of $2": the sentence stands without them.
const SPARE_AMOUNT = new RegExp(
  String.raw`\s*\([^()]*${AMOUNT}[^()]*\)|[\s,]${AMOUNT}(?=\s+(?:${LIMIT})\b)|\b(${LIMIT})(?:\s+of)?\s+${AMOUNT}`,
  "gi",
);
const ANY_AMOUNT = new RegExp(AMOUNT, "gi");

/**
 * A reason in LibraOS Engine's, a gateway's or LibraOS's own words without its amounts: "Today's
 * spending limit of $2.00 is reached." still says that the limit is reached, and what to do next.
 */
export const withoutAmounts = (reason: string): string =>
  reason.replace(SPARE_AMOUNT, "$1").replace(ANY_AMOUNT, "…");

/** The sign-in's workspace name; null when there is none or it only repeats the email. */
export function libraosWorkspace(account: LibraosGatewayAccount | null): string | null {
  const workspace = account?.workspace.trim() ?? "";
  if (workspace === "") return null;
  return workspace.toLowerCase() === account?.email.trim().toLowerCase() ? null : workspace;
}

/** A team member's own limit on the team's plan is used up (what is reserved counts). */
export function libraosMemberLimitReached(credits: LibraosGatewayMemberCredits): boolean {
  const limit = credits.plan?.memberLimit;
  return limit != null && limit.usedPercent >= 100;
}

export type LibraosPlansList =
  | { readonly kind: "reading" }
  | { readonly kind: "failed"; readonly error: string }
  | { readonly kind: "empty" }
  | { readonly kind: "listed"; readonly plans: LibraosGatewayPlans };

/** The Plans popover's contents: empty once Console confirms it sells none. */
export function libraosPlansList(plans: Read<LibraosGatewayPlans>): LibraosPlansList {
  const data = plans.data;
  if (data !== null)
    return data.plans.length === 0 ? { kind: "empty" } : { kind: "listed", plans: data };
  if (plans.isSuccess) return { kind: "empty" };
  return plans.error === null ? { kind: "reading" } : { kind: "failed", error: plans.error };
}

/**
 * The built-in Gateway's agents that are ready, by name, and whether any other agent is: those keep
 * their own sign-in and billing. `bundledOnly` names only the bundled Pi, for setup that must not
 * mention a coding agent.
 */
export function libraosReadyAgents(
  providers: ReadonlyArray<ServerProvider> | null | undefined,
  settings: Parameters<typeof welcomeAgentState>[1],
  nameOf: (provider: ServerProvider) => string,
  bundledOnly = false,
) {
  const gateway: string[] = [];
  let othersReady = false;
  for (const provider of providers ?? []) {
    if (welcomeAgentState(provider, settings) !== "ready") continue;
    if (!isLibraosGatewayInstanceId(provider.instanceId)) othersReady = true;
    else if (!bundledOnly || provider.instanceId === LIBRAOS_GATEWAY_INSTANCE_IDS.pi)
      gateway.push(nameOf(provider));
  }
  return { gateway: gateway.toSorted((a, b) => a.localeCompare(b)), othersReady };
}
