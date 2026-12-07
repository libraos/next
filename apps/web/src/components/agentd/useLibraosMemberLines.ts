import { libraosMemberCredits, type LibraosGatewayCredits } from "@t3tools/contracts";
import { useGT, useLocale } from "gt-react";

import { libraosMemberLimitReached, libraosTeamOwner } from "./libraosAccount.logic";

/**
 * A team member's view of the team's plan in words: the team pays (and who its owner is), the
 * plan, and their own limit and its use as shares. Never an amount: the team's money is the
 * owner's, as are buying credits and changing the plan. Null for the owner's own answer.
 */
export function useLibraosMemberLines(answer: LibraosGatewayCredits | null | undefined) {
  const gt = useGT();
  const locale = useLocale();
  const credits = libraosMemberCredits(answer);
  if (credits === null) return null;
  const owner = libraosTeamOwner(credits.admin);
  const limit = credits.plan?.memberLimit ?? null;
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  // The day Console's own pages show: the reset's date in UTC.
  const resets = limit?.resetsAt
    ? new Date(limit.resetsAt).toLocaleDateString(locale, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : null;
  const shares =
    limit === null
      ? null
      : {
          limit: percent.format(limit.limitPercent / 100),
          used: percent.format(Math.min(limit.usedPercent, 100) / 100),
        };
  return {
    paidBy:
      owner === null
        ? gt("Paid by your team")
        : gt("Paid by your team (owner: {owner})", { owner }),
    plan: credits.plan === null ? null : gt("Plan: {plan}", { plan: credits.plan.name }),
    limit:
      shares === null
        ? null
        : resets === null
          ? gt("Your limit: {limit} of the monthly allowance, {used} used", shares)
          : gt("Your limit: {limit} of the monthly allowance, {used} used, resets {date}", {
              ...shares,
              date: resets,
            }),
    reached: libraosMemberLimitReached(credits),
  };
}
