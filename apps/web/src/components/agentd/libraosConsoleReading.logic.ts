import type { LibraosGatewayCredits } from "@t3tools/contracts";
import type { LibraosReading } from "@t3tools/shared/usageLimits";

/**
 * The Usage page's LibraOS reading from Console's own credits answer, so the plan's bars do not
 * wait on LibraOS Engine holding the account. Engine's reading is used as it is where Console sent
 * no use (an older Console or server), and lends its worker minutes where it has the same plan.
 */
export function consoleLibraosReading(
  credits: LibraosGatewayCredits | null,
  checkedAt: number,
  engine: LibraosReading | null,
): LibraosReading | null {
  const usage = credits?.plan?.usage ?? null;
  if (credits === null || credits.plan === null || usage === null) return engine;
  const month = usage.windows.find((window) => window.name === "month");
  const minutes = engine?.plan ?? null;
  return {
    checkedAt,
    balanceUsd: "availableUsd" in credits ? credits.availableUsd : (engine?.balanceUsd ?? null),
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
