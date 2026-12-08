import type { LibraosGatewayOwnerCredits } from "@t3tools/contracts";

/** Below this, with enforcement on, the balance is shown as a warning. */
const LOW_BALANCE_USD = 2;

export function isLowLibraosBalance(
  credits: Pick<LibraosGatewayOwnerCredits, "enforced" | "availableUsd">,
): boolean {
  return credits.enforced && credits.availableUsd < LOW_BALANCE_USD;
}

export function formatCreditsUsd(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    ...(Number.isInteger(amount) ? { maximumFractionDigits: 0 } : {}),
  }).format(amount);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * When a plan-limit refusal's window ends (RFC 3339), from the Gateway's "until 9 Dec 2026 08:05
 * UTC" in the refused turn's text; null when it names no time.
 */
export function libraosPlanLimitUntil(message: string | null | undefined): string | null {
  const match = /\buntil (\d{1,2}) ([A-Za-z]{3})[A-Za-z]* (\d{4}),? (\d{1,2}):(\d{2}) UTC\b/.exec(
    message ?? "",
  );
  if (match === null) return null;
  const [day, year, hour, minute] = [match[1], match[3], match[4], match[5]].map(Number);
  const month = MONTHS.indexOf(match[2]!.toLowerCase());
  if (month < 0 || hour! > 23 || minute! > 59) return null;
  const until = new Date(Date.UTC(year!, month, day, hour, minute));
  return until.getUTCDate() === day ? until.toISOString() : null;
}
