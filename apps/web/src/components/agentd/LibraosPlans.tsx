import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  libraosCompanyGateway,
  libraosMemberCredits,
  type LibraosGatewayPlan,
} from "@t3tools/contracts/libraosGateway";
import { T, useGT, useLocale } from "gt-react";
import { useId, useState } from "react";

import {
  useLibraosCredits,
  useLibraosPlans,
  useSubscribeLibraosPlan,
} from "../../lib/libraosGatewayState";
import { observeResize } from "../../lib/observeResize";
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
  inPopup = false,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
  /** Off where the card around it already says Plans. */
  readonly heading?: boolean | undefined;
  /** Bounds the height, scrolling the cards between the heading and the lines under them. */
  readonly inPopup?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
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
    if (plan.perSeat === true)
      return plan.interval === "year"
        ? gt`${{ price: amount }} per seat per year`
        : gt`${{ price: amount }} per seat per month`;
    return plan.interval === "year"
      ? gt`${{ price: amount }} per year`
      : gt`${{ price: amount }} per month`;
  };
  const hasCurrent = data.current !== null || data.plans.some((plan) => plan.state === "current");
  return (
    <section
      className={cn(
        "text-sm",
        inPopup
          ? // The popup adds its own padding (2rem) and border (2px) around this.
            "flex max-h-[calc(min(70dvh,var(--available-height,100dvh))-2rem-2px)] flex-col gap-2"
          : "space-y-2",
      )}
      aria-label={gt`Plans`}
    >
      {heading ? (
        <h4 className="font-medium text-foreground">
          <T>Plans</T>
        </h4>
      ) : null}
      <div className={cn("space-y-2", inPopup && "min-h-16 overflow-y-auto overscroll-contain")}>
        <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(14rem,100%),1fr))] gap-2">
          {data.plans.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              price={price(plan)}
              disabled={!subscribing.canSubscribe || subscribing.subscribing !== null}
              opening={subscribing.subscribing === plan.id}
              onSubscribe={() => void subscribing.subscribe(plan.id)}
            />
          ))}
        </ul>
        {data.note ? <p className="text-xs text-muted-foreground">{data.note}</p> : null}
      </div>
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

/** The most lines a card shows before the rest wait behind its Show more. */
const PLAN_LINES_SHOWN = 4;

function PlanCard({
  plan,
  price,
  disabled,
  opening,
  onSubscribe,
}: {
  readonly plan: LibraosGatewayPlan;
  readonly price: string;
  readonly disabled: boolean;
  readonly opening: boolean;
  readonly onSubscribe: () => void;
}) {
  const gt = useGT();
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [summaryCut, setSummaryCut] = useState(false);
  // Measured only while clamped: expanded, the summary no longer overflows.
  const measureSummary = (element: HTMLParagraphElement | null) => {
    if (element === null || expanded) return;
    return observeResize(element, () =>
      setSummaryCut(element.scrollHeight > element.clientHeight + 1),
    );
  };
  const lines = plan.includes ?? [];
  const hidden = Math.max(0, lines.length - PLAN_LINES_SHOWN);
  const shown = expanded ? lines : lines.slice(0, PLAN_LINES_SHOWN);
  const textColor = plan.state === "unavailable" ? "text-muted-foreground" : "text-foreground";
  return (
    <li
      aria-labelledby={`${id}-name`}
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-lg border px-3 py-2 wrap-break-word",
        plan.state === "current" ? "border-primary/40" : "border-border",
      )}
    >
      <div
        className={cn(
          "flex items-baseline justify-between gap-x-2",
          // The longer price takes its own row where the name leaves it too little room.
          plan.perSeat === true && "flex-wrap",
        )}
      >
        <p id={`${id}-name`} className={cn("min-w-0 font-medium", textColor)}>
          {plan.name}
        </p>
        <p
          className={cn(
            "text-xs text-muted-foreground",
            plan.perSeat === true ? "min-w-0" : "shrink-0",
          )}
        >
          {price}
        </p>
      </div>
      {plan.summary ? (
        <p
          ref={measureSummary}
          className={cn("text-xs text-muted-foreground", !expanded && "line-clamp-2")}
        >
          {plan.summary}
        </p>
      ) : null}
      {plan.includesLead ? <p className={cn("text-xs", textColor)}>{plan.includesLead}</p> : null}
      {shown.length > 0 ? (
        <ul
          className={cn(
            "list-disc space-y-0.5 ps-4 text-xs marker:text-muted-foreground",
            textColor,
          )}
        >
          {shown.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- Console's lines may repeat and never reorder.
            <li key={index}>{line}</li>
          ))}
        </ul>
      ) : null}
      {hidden > 0 || summaryCut ? (
        <div className="-ms-0.5">
          <Button
            size="xs"
            variant="ghost-muted"
            aria-expanded={expanded}
            aria-describedby={`${id}-name`}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded
              ? gt`Show less`
              : hidden > 0
                ? gt`Show ${{ count: hidden }} more`
                : gt`Show more`}
          </Button>
        </div>
      ) : null}
      <PlanAction plan={plan} disabled={disabled} opening={opening} onSubscribe={onSubscribe} />
    </li>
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

/** Console's plans in a popup, for a `Popover` to open. */
export function LibraosPlansPopup({
  environmentId,
  label,
  heading,
}: {
  readonly environmentId?: EnvironmentId | null | undefined;
  readonly label: string;
  readonly heading?: boolean | undefined;
}) {
  return (
    <PopoverPopup align="end" width="lg" aria-label={label}>
      <LibraosPlansPanel environmentId={environmentId} heading={heading} inPopup />
    </PopoverPopup>
  );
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
      <LibraosPlansPopup environmentId={plans.environmentId} label={gt`LibraOS plans`} />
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
