import type { AgentdCloudEstimate, AgentdTask } from "@t3tools/contracts/agentd";
import { T, useGT, useLocale, Var, plural, part } from "gt-react";

import { useAmountsHidden } from "./amounts";
import { ExternalLinkButton } from "./GitHubAppInstall";
import { budgetDollarLimit, usdAmount } from "./startTask.logic";

/**
 * A cloud job's cost page in Console, its cap beside it; nothing while Engine names no page, or for
 * a team member, whose job's cost is the team's.
 */
export function CloudTaskCostLink({ task }: { readonly task: AgentdTask | null }) {
  const locale = useLocale();
  const amountsHidden = useAmountsHidden();
  const url = task?.cloud?.costUrl;
  if (!url || amountsHidden) return null;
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

/** What a task's cap does, for a team member, who sees no amounts. */
export function TaskCapLine() {
  return (
    <p className="text-muted-foreground text-xs">
      <T>The task stops when it reaches its budget.</T>
    </p>
  );
}

/**
 * Before a cloud Start: the cap it stops at, and what recent jobs cost when Engine has enough of
 * them to say. Either may be missing; neither holds Start. A team member reads what the cap does.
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
  if (useAmountsHidden()) return cap === null ? null : <TaskCapLine />;
  return (
    <>
      {cap === null ? null : (
        <p className="text-muted-foreground text-xs">
          {gt`Stops at US$${{ cap: usdAmount(cap, locale) }}`}
        </p>
      )}
      {estimate === null ? null : (
        <p className="text-muted-foreground text-xs">
          {gt`Usually US$${{ low: usdAmount(estimate.lowUsd, locale) }}–US$${{ high: usdAmount(estimate.highUsd, locale) }} (median US$${{ median: usdAmount(estimate.medianUsd, locale) }}, from ${plural({ jobs: estimate.jobs }, { one: part`${{ jobs: estimate.jobs }} recent job`, other: part`${{ jobs: estimate.jobs }} recent jobs` })})`}
        </p>
      )}
    </>
  );
}
