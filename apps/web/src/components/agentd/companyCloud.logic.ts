import type {
  LibraosGatewayAccount,
  LibraosGatewayCredits,
  LibraosGatewayStatus,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { CloudLimits } from "./cloudRun.logic";

/**
 * Whether the signed-in person's chats run on Cloud on their company's gateway (core#2155).
 * `account` is what this app keeps their workspaces and limits under, null while nobody is signed
 * in to an Enterprise account.
 */
export type CompanyCloud =
  | { readonly state: "none"; readonly account: string | null }
  /**
   * Not known yet: the app just started where an account on a company gateway was signed in, or
   * LibraOS hasn't said yet whether this Enterprise account is on one.
   */
  | { readonly state: "unread"; readonly account: string }
  | {
      /** `pending`: LibraOS Engine here doesn't hold the gateway's key yet; `problem` says why. */
      readonly state: "pending" | "here";
      readonly account: string;
      readonly limits: CloudLimits;
      readonly problem: string | null;
    };

/** By account: its workspace limits when last read, or null for one not on a company gateway. */
export const CompanyAccounts = Schema.Record(
  Schema.String,
  Schema.NullOr(Schema.Struct({ perDay: Schema.Number, perMonth: Schema.Number })),
);
export type CompanyAccounts = typeof CompanyAccounts.Type;

// Apart from the account's own entry: what a person confirmed for LibraOS Cloud is not the
// company's, and the company's limits confirm nothing for LibraOS Cloud.
const companyAccount = ({ email, workspace }: LibraosGatewayAccount) =>
  `company-gateway\n${email.toLowerCase()}\n${workspace}`;

export const enterpriseAccount = (
  status: Pick<LibraosGatewayStatus, "account" | "enterprise"> | null,
): string | null =>
  status?.enterprise === true && status.account !== null ? companyAccount(status.account) : null;

/** An account last seen on its company gateway, while this computer hasn't said who is signed in. */
export const rememberedCompany = (accounts: CompanyAccounts): string | null =>
  Object.entries(accounts).find(([, limits]) => limits !== null)?.[0] ?? null;

/** `credits` undefined: not read for this account yet, or the read failed. */
export function companyCloudOf(
  account: string | null,
  credits: LibraosGatewayCredits | null | undefined,
  remembered: CloudLimits | null | undefined,
): CompanyCloud {
  if (account === null) return { state: "none", account };
  if (credits === undefined) {
    if (remembered === undefined) return { state: "unread", account };
    // As it last was: a LibraOS that doesn't answer moves no chat to this computer.
    return remembered === null
      ? { state: "none", account }
      : { state: "here", account, limits: remembered, problem: null };
  }
  const { setUp, workspaceLimits: limits } = credits?.gateway ?? {};
  if (setUp === undefined || limits === undefined) return { state: "none", account };
  return {
    state: setUp === "here" ? "here" : "pending",
    account,
    limits,
    problem: typeof setUp === "string" ? null : setUp.problem,
  };
}

export const sameCompanyCloud = (a: CompanyCloud, b: CompanyCloud) =>
  JSON.stringify(a) === JSON.stringify(b);
