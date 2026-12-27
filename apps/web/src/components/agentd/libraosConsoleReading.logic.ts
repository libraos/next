import type { LibraosGatewayCredits } from "@t3tools/contracts/libraosGateway";
import type { LibraosReading } from "@t3tools/shared/usageLimits";

const NO_MINUTES = {
  includedMinutes: null,
  usedMinutes: null,
  reservedMinutes: null,
  leftMinutes: null,
};

const originOf = (url: string | null | undefined) => URL.parse(url ?? "")?.origin ?? null;

/**
 * The gateway at `url` is the account's company gateway, on the key the sign-in got for it, and
 * Console counts its use on the plan.
 */
export function isCompanyPlan(credits: LibraosGatewayCredits | null, url: string): boolean {
  const company = credits?.gateway;
  return (
    company?.usageCounted === true &&
    company.setUp !== undefined &&
    originOf(url) !== null &&
    originOf(url) === originOf(company.url)
  );
}

/**
 * The Usage page's LibraOS reading from Console's own credits answer, so the plan's bars do not
 * wait on LibraOS Engine holding the account. Engine's reading is used as it is where Console sent
 * no use (an older Console or server), and lends its worker minutes where it has the same plan.
 * A team member sees their own limit's use only: the team's use is its owner's to see.
 */
export function consoleLibraosReading(
  credits: LibraosGatewayCredits | null,
  checkedAt: number,
  engineReading: LibraosReading | null,
): LibraosReading | null {
  // Engine reads what Cloud Workers may use, which a plan used on a company gateway doesn't pay.
  const engine = credits?.gateway?.usageCounted === true ? null : engineReading;
  if (credits !== null && "member" in credits) {
    const limit = credits.plan?.memberLimit ?? null;
    if (credits.plan === null || limit === null) return null;
    return {
      checkedAt,
      balanceUsd: null,
      plan: {
        name: credits.plan.name,
        ...NO_MINUTES,
        windows: [
          {
            name: "month",
            usedPercent: Math.min(limit.usedPercent, 100),
            resetsAt: limit.resetsAt,
          },
        ],
        monthEndsAt: limit.resetsAt,
      },
      workerTimeUnknown: true,
      memberLimitPercent: limit.limitPercent,
    };
  }
  const usage = credits?.plan?.usage ?? null;
  if (credits === null || credits.plan === null || usage === null) return engine;
  const month = usage.windows.find((window) => window.name === "month");
  const minutes = engine?.plan ?? null;
  return {
    checkedAt,
    balanceUsd: credits.availableUsd,
    plan: {
      name: credits.plan.name,
      includedMinutes: minutes?.includedMinutes ?? null,
      usedMinutes: minutes?.usedMinutes ?? null,
      reservedMinutes: minutes?.reservedMinutes ?? null,
      leftMinutes: minutes?.leftMinutes ?? null,
      usedPercent: usage.usedPercent,
      reservedPercent: month?.reservedPercent ?? null,
      windows: usage.windows.map(({ name, usedPercent, resetsAt }) => ({
        name,
        usedPercent,
        resetsAt,
      })),
      monthEndsAt: usage.resetsAt,
    },
    ...(minutes === null ? { workerTimeUnknown: true } : {}),
  };
}
