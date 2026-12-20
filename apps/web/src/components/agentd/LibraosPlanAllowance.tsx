import type { LibraosAllowance } from "@t3tools/shared/usageLimits";
import { useGT, useLocale, useMessages } from "gt-react";
import { useId } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { formatUpcomingTimestamp } from "../../timestampFormat";

export function LibraosPlanAllowance({
  allowance,
  now,
}: {
  readonly allowance: LibraosAllowance;
  readonly now: number;
}) {
  const headingId = useId();
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const labels = { "5h": gt`5-hour`, "7d": gt`Weekly`, month: gt`Monthly` };

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-lg border border-border/60 p-4"
    >
      <div className="space-y-1">
        <h3 id={headingId} className="text-sm font-medium text-foreground">
          {allowance.memberLimitPercent === undefined ? gt`Plan allowance` : gt`Your limit`}
        </h3>
        {allowance.memberLimitPercent === undefined ? null : (
          <p className="text-xs text-muted-foreground">
            {gt`${{ limit: percent.format(allowance.memberLimitPercent / 100) }} of your team’s monthly allowance.`}
          </p>
        )}
        {allowance.includesWorkerTime === null ? null : (
          <p className="text-xs text-muted-foreground">
            {allowance.includesWorkerTime
              ? gt`Shared by model use and Cloud Worker time.`
              : gt`For model use.`}
          </p>
        )}
      </div>
      {allowance.windows.length > 0 ? (
        <dl className="grid gap-4 md:grid-cols-3">
          {allowance.windows.map((window) => (
            <div key={window.name} className="space-y-1.5">
              <dt className="text-xs font-medium text-foreground">{labels[window.name]}</dt>
              <dd className="space-y-1.5">
                <div className="text-sm font-semibold text-foreground tabular-nums">
                  {gt`${{ percent: percent.format(window.usedPercent / 100) }} used`}
                </div>
                <div aria-hidden className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${window.usedPercent}%` }}
                  />
                </div>
                {window.resetsAt ? (
                  <time
                    dateTime={window.resetsAt}
                    className="block text-xs text-muted-foreground tabular-nums"
                  >
                    {gt`Resets ${{
                      resetsAt: formatUpcomingTimestamp(
                        window.resetsAt,
                        timestampFormat,
                        now,
                        undefined,
                        m,
                      ),
                    }}`}
                  </time>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {allowance.reservedPercent !== null ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          {gt`${{ percent: percent.format(allowance.reservedPercent / 100) }} reserved by open jobs`}
        </p>
      ) : null}
    </section>
  );
}
