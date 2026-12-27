import type {
  LibraosGatewayAccount,
  LibraosGatewayCredits,
} from "@t3tools/contracts/libraosGateway";
import * as Schema from "effect/Schema";

import { type CloudLimits, originOf } from "./cloudRun.logic";

/**
 * Whether the signed-in person's chats run on Cloud on their company's gateway (core#2155).
 * `account` is what this app keeps their workspaces and limits under, null while nobody is signed
 * in.
 */
export type CompanyCloud =
  | { readonly state: "none"; readonly account: string | null; readonly ownChoice?: never }
  /**
   * It is on one, but this computer keeps to the person's own choice: a gateway key of theirs in
   * LibraOS Engine, or none since they removed the company's (core#2211). All is as for an account
   * on none, except that a chat they put on Cloud asks whether to use the company gateway.
   */
  | { readonly state: "none"; readonly account: string; readonly ownChoice: true }
  /**
   * Not known yet: the app just started where an account on a company gateway was signed in, or
   * LibraOS hasn't said yet whether this account is on one.
   */
  | { readonly state: "unread"; readonly account: string }
  | {
      /**
       * `pending`: LibraOS Engine here doesn't hold the gateway's key yet; `problem` says why.
       * `signIn`: it can't before the person signs in to LibraOS with this account, as after a
       * switch of teams, and no chat goes there until then (core#2188).
       */
      readonly state: "pending" | "here" | "signIn";
      readonly account: string;
      readonly limits: CloudLimits;
      /** The company gateway's; null while LibraOS doesn't name it. */
      readonly origin: string | null;
      readonly problem: string | null;
    };

/** The account is on its company gateway, whether or not it can be used from here yet. */
export const isOnCompanyGateway = ({ state }: CompanyCloud) =>
  state === "here" || state === "pending" || state === "signIn";

/** The account's company gateway isn't used on this computer, by the person's own choice. */
export const isOwnChoice = (
  company: CompanyCloud,
): company is Extract<CompanyCloud, { readonly ownChoice: true }> =>
  company.state === "none" && company.ownChoice === true;

/** By account: its limits and gateway when last read, or null for one not on a company gateway. */
export const CompanyAccounts = Schema.Record(
  Schema.String,
  Schema.NullOr(
    Schema.Struct({
      perDay: Schema.Number,
      perMonth: Schema.Number,
      origin: Schema.NullOr(Schema.String),
    }),
  ),
);
export type CompanyAccounts = typeof CompanyAccounts.Type;
export const COMPANY_ACCOUNTS_KEY = "libraos:company-gateway:v1";
export const NO_ACCOUNTS: CompanyAccounts = {};

// Apart from the account's own entry: what a person confirmed for LibraOS Cloud is not the
// company's, and the company's limits confirm nothing for LibraOS Cloud. By LibraOS's id of the
// account when it is known: one person's teams can share a name (core#2188).
export const companyAccount = ({ email, workspace, accountId }: LibraosGatewayAccount) =>
  `company-gateway\n${email.toLowerCase()}\n${accountId ?? workspace}`;

/** An account last seen on its company gateway, while this computer hasn't said who is signed in. */
export const rememberedCompany = (accounts: CompanyAccounts): string | null =>
  Object.entries(accounts).find(([, limits]) => limits !== null)?.[0] ?? null;

export function companyCloudOf(input: {
  readonly account: string;
  /** Console's plans say Enterprise, or haven't said yet. */
  readonly expected: boolean;
  /** Undefined: not read for this account yet, or the read failed. */
  readonly credits: LibraosGatewayCredits | null | undefined;
  /** They are being asked for, and that didn't fail before. */
  readonly reading: boolean;
  readonly remembered: CompanyAccounts[string] | undefined;
}): CompanyCloud {
  const { account, expected, credits, reading, remembered } = input;
  const {
    setUp,
    needsSignIn,
    ownChoice,
    workspaceLimits: limits,
    url = null,
  } = credits?.gateway ?? {};
  if (needsSignIn === true && limits !== undefined)
    return { state: "signIn", account, limits, origin: null, problem: null };
  // Enough by itself: the plans can have failed.
  if (setUp !== undefined && limits !== undefined)
    return {
      state: setUp === "here" ? "here" : "pending",
      account,
      limits,
      origin: url === null ? null : originOf(url),
      problem: typeof setUp === "string" ? null : setUp.problem,
    };
  // Nothing says that it could be on one, and no account waits for that.
  if (!expected && ownChoice !== true)
    return { state: "none", account: credits === undefined ? null : account };
  // As it last was: a LibraOS that doesn't answer moves no chat to this computer.
  if (credits === undefined && remembered) {
    const { origin, ...limits } = remembered;
    return { state: "here", account, limits, origin, problem: null };
  }
  // "No company gateway" stands while it is asked again, but not after a sign-in, which sets the
  // gateway again and forgets that there was none.
  const none =
    credits === undefined ? remembered === null && !reading : !reading || remembered === null;
  if (!none) return { state: "unread", account };
  return ownChoice === true ? { state: "none", account, ownChoice } : { state: "none", account };
}

/** After a sign-in: "no company gateway" was said of the one before it. */
export const withoutNoCompany = (accounts: CompanyAccounts): CompanyAccounts =>
  Object.fromEntries(Object.entries(accounts).filter(([, company]) => company !== null));

export const sameCompanyCloud = (a: CompanyCloud, b: CompanyCloud) =>
  JSON.stringify(a) === JSON.stringify(b);
