import type { LibraosGatewayCredits } from "@t3tools/contracts";
import type { LibraosReading } from "@t3tools/shared/usageLimits";

const NO_MINUTES = {
  includedMinutes: null,
  usedMinutes: null,
  reservedMinutes: null,
  leftMinutes: null,
};

/**
 * The Usage page's LibraOS reading from Console's own credits answer, so the plan's bars do not
 * wait on LibraOS Engine holding the account. Engine's reading is used as it is where Console sent
 * no use (an older Console or server), and lends its worker minutes where it has the same plan.
 * A team member sees their own limit's use only: the team's use is its owner's to see.
 */
export function consoleLibraosReading(
  credits: LibraosGatewayCredits | null,
  checkedAt: number,
  engine: LibraosReading | null,
): LibraosReading | null {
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
