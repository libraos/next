import type { AgentdCloudEstimate, AgentdTask } from "@t3tools/contracts";
import { T, useGT, useLocale, Var } from "gt-react";

import { ExternalLinkButton } from "./GitHubAppInstall";
import { budgetDollarLimit, usdAmount } from "./startTask.logic";

/** A cloud job's cost page in Console, its cap beside it; nothing while Engine names no page. */
export function CloudTaskCostLink({ task }: { readonly task: AgentdTask | null }) {
  const locale = useLocale();
  const url = task?.cloud?.costUrl;
  if (!url) return null;
  const cap = budgetDollarLimit(task.budget);
  return (
    <span className="inline-flex items-center gap-1.5">
      {cap === null ? null : (
        <span className="text-xs text-muted-foreground">
          <T>
            Cap US$<Var>{usdAmount(cap, locale)}</Var>
          </T>
        </span>
      )}
      <ExternalLinkButton href={url}>
        <T>View cost</T>
      </ExternalLinkButton>
    </span>
  );
}

/**
 * Before a cloud Start: the cap it stops at, and what recent jobs cost when Engine has enough of
 * them to say. Either may be missing; neither holds Start.
 */
export function CloudCostLines({
  cap,
  estimate,
}: {
  readonly cap: number | null;
  readonly estimate: AgentdCloudEstimate | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  return (
    <>
      {cap === null ? null : (
        <p className="text-muted-foreground text-xs">
          {gt("Stops at US${cap}", { cap: usdAmount(cap, locale) })}
        </p>
      )}
      {estimate === null ? null : (
        <p className="text-muted-foreground text-xs">
          {gt(
            "Usually US${low}–US${high} (median US${median}, from {jobs, plural, one {{jobs} recent job} other {{jobs} recent jobs}})",
            {
              low: usdAmount(estimate.lowUsd, locale),
              high: usdAmount(estimate.highUsd, locale),
              median: usdAmount(estimate.medianUsd, locale),
              jobs: estimate.jobs,
            },
          )}
        </p>
      )}
    </>
  );
}
