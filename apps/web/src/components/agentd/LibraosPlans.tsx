import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  libraosCompanyGateway,
  libraosMemberCredits,
  type LibraosGatewayPlan,
} from "@t3tools/contracts/libraosGateway";
import { T, useGT, useLocale } from "gt-react";
import { useId } from "react";

import {
  useLibraosCredits,
  useLibraosPlans,
  useSubscribeLibraosPlan,
} from "../../lib/libraosGatewayState";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { useAmountsHidden } from "./amounts";
import { libraosPlansList } from "./libraosAccount.logic";
import { ExternalLink } from "./LibraosCredits";
import { libraosConsoleUrl } from "./libraosConsole";
import { formatCreditsUsd } from "./libraosCredits.logic";
import { useMissingUsageScopeLine } from "./useMissingUsageScopeLine";

/**
 * Console's plans, one card each, with Subscribe for those it sells; none, reading or failed says
 * so (failed with Retry). Nothing for a team member's key: only the owner changes the plan. A key
 * without the budget scope gets the one line, no Retry (it is refused again), and nothing beside a
 * balance panel that already says it.
 */
export function LibraosPlansPanel({
  environmentId: target,
  heading = true,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
  /** Off where the card around it already says Plans. */
  readonly heading?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const id = useId();
  const plans = useLibraosPlans(target);
  const credits = useLibraosCredits(target);
  const subscribing = useSubscribeLibraosPlan(plans.environmentId);
  const list = libraosPlansList(plans);
  const missingScope = useMissingUsageScopeLine();
  const amountsHidden = useAmountsHidden();

  if (amountsHidden || libraosMemberCredits(credits.data) !== null) return null;
  if (credits.missingScope) return null;
  if (plans.missingScope) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {missingScope}
      </p>
    );
  }
  if (list.kind !== "listed") {
    return (
      <div className="space-y-2 text-sm" role="status">
        {list.kind === "reading" ? (
          <p className="text-muted-foreground">
            <T>Reading plans…</T>
          </p>
        ) : list.kind === "failed" ? (
          <>
            <p className="text-muted-foreground">{list.error}</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" variant="outline" onClick={plans.refresh}>
                <T>Retry</T>
              </Button>
              <ExternalLink href={libraosConsoleUrl("/credits")}>{gt`See plans`}</ExternalLink>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted-foreground">
              <T>No plans on offer right now.</T>
            </p>
            <ExternalLink href={libraosConsoleUrl("/credits")}>{gt`See plans`}</ExternalLink>
          </>
        )}
      </div>
    );
  }
  const data = list.plans;

  const price = (plan: LibraosGatewayPlan) => {
    const amount = formatCreditsUsd(plan.priceUsd, locale);
    return plan.interval === "year"
      ? gt`${{ price: amount }} per year`
      : gt`${{ price: amount }} per month`;
  };
  const hasCurrent = data.current !== null || data.plans.some((plan) => plan.state === "current");
  return (
    <section className="space-y-2 text-sm" aria-label={gt`Plans`}>
      {heading ? (
        <h4 className="font-medium text-foreground">
          <T>Plans</T>
        </h4>
      ) : null}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-2">
        {data.plans.map((plan, index) => (
          <li
            key={plan.id}
            aria-labelledby={`${id}-plan-${index}`}
            className={cn(
              "flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2 wrap-break-word",
              plan.state === "current" ? "border-primary/40" : "border-border",
            )}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-2">
              <p
                id={`${id}-plan-${index}`}
                className={cn(
                  "font-medium",
                  plan.state === "unavailable" ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {plan.name}
              </p>
              <p className="text-xs text-muted-foreground">{price(plan)}</p>
            </div>
            {plan.summary ? <p className="text-xs text-muted-foreground">{plan.summary}</p> : null}
            {plan.includes && plan.includes.length > 0 ? (
              <ul
                className={cn(
                  "list-disc space-y-0.5 ps-4 text-xs marker:text-muted-foreground",
                  plan.state === "unavailable" ? "text-muted-foreground" : "text-foreground",
                )}
              >
                {plan.includes.map((line, lineIndex) => (
                  // oxlint-disable-next-line react/no-array-index-key -- Console's lines may repeat and never reorder.
                  <li key={lineIndex}>{line}</li>
                ))}
              </ul>
            ) : null}
            <PlanAction
              plan={plan}
              disabled={!subscribing.canSubscribe || subscribing.subscribing !== null}
              opening={subscribing.subscribing === plan.id}
              onSubscribe={() => void subscribing.subscribe(plan.id)}
            />
          </li>
        ))}
      </ul>
      {subscribing.opened === null ? null : (
        <p role="status" className="text-muted-foreground">
          <T>Finish subscribing in your browser; your plan updates when you come back.</T>{" "}
          <ExternalLink href={subscribing.opened}>{gt`Open the checkout page`}</ExternalLink>
        </p>
      )}
      {subscribing.error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {subscribing.error} <ExternalLink href={data.manageUrl}>{gt`See plans`}</ExternalLink>
        </p>
      )}
      {hasCurrent ? (
        <p className="text-muted-foreground">
          <ExternalLink href={data.manageUrl}>{gt`Manage plan`}</ExternalLink>
        </p>
      ) : null}
    </section>
  );
}

function PlanAction({
  plan,
  disabled,
  opening,
  onSubscribe,
}: {
  readonly plan: LibraosGatewayPlan;
  readonly disabled: boolean;
  readonly opening: boolean;
  readonly onSubscribe: () => void;
}) {
  const gt = useGT();
  switch (plan.state) {
    case "available":
      return (
        <div className="mt-auto pt-1">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            aria-label={opening ? undefined : gt`Subscribe to ${{ plan: plan.name }}`}
            onClick={onSubscribe}
          >
            {opening ? gt`Opening checkout…` : gt`Subscribe`}
          </Button>
        </div>
      );
    case "current":
      return (
        <div className="mt-auto pt-1">
          <Badge variant="success">
            <T>Current plan</T>
          </Badge>
        </div>
      );
    case "coming_soon":
      return (
        <div className="mt-auto pt-1">
          <Badge variant="secondary">
            <T>Coming soon</T>
          </Badge>
        </div>
      );
    case "unavailable":
      return null;
  }
}

/** See plans that opens Console's plans beside it; nothing while Console has none to show. */
export function SeeLibraosPlansButton({
  environmentId,
  variant = "outline",
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly variant?: "default" | "outline";
}) {
  const gt = useGT();
  const plans = useLibraosPlans(environmentId);
  if (plans.data === null || plans.data.plans.length === 0) return null;
  return (
    <Popover>
      <PopoverTrigger render={<Button size="sm" variant={variant} />}>
        <T>See plans</T>
      </PopoverTrigger>
      <PopoverPopup align="end" width="lg" aria-label={gt`LibraOS plans`}>
        <LibraosPlansPanel environmentId={plans.environmentId} />
      </PopoverPopup>
    </Popover>
  );
}

/**
 * Console's plans under the Usage page's Gateway balance; nothing while it is not connected, or for
 * a team member's key.
 */
export function LibraosPlansUsageSection() {
  const gt = useGT();
  const plans = useLibraosPlans();
  const credits = useLibraosCredits();
  const amountsHidden = useAmountsHidden();
  if (
    amountsHidden ||
    !plans.connected ||
    credits.missingScope ||
    libraosMemberCredits(credits.data) !== null ||
    libraosCompanyGateway(credits.data, plans.data) !== null
  )
    return null;
  return (
    <section
      aria-label={gt`LibraOS Gateway plans`}
      className="rounded-lg border border-border px-4 py-3"
    >
      <LibraosPlansPanel environmentId={plans.environmentId} />
    </section>
  );
}
