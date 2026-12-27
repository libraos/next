import type { AgentdCloudEstimate } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosCloudRoute } from "@t3tools/contracts/libraosGateway";
import { T, useGT } from "gt-react";
import { Link } from "@tanstack/react-router";
import { XIcon } from "lucide-react";

import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { CloudCostLines } from "./CloudTaskCost";
import { BuyLibraosCreditsButton, ExternalLink } from "./LibraosCredits";
import { SeeLibraosPlansButton } from "./LibraosPlans";
import type { TaskStartRoute } from "./taskPlan";

/**
 * Where an automatic task goes, from the plan's preview: the placement line, and for changes
 * not on GitHub the choice to push first or run here. Nothing is ever committed for the person.
 */
export function TaskPlacement({
  placementText,
  pushOffer,
  pushCost = null,
  setupNeeded,
  disabled,
  onStart,
}: {
  readonly placementText: string | null;
  /** Cloud Workers aren't set up here: the steps that are why it runs on this machine. */
  readonly setupNeeded: boolean;
  readonly pushOffer: "push" | "commit" | null;
  /** Push and run in cloud's cap and estimate; null while it would stay on this machine. */
  readonly pushCost?: {
    readonly cap: number | null;
    readonly estimate: AgentdCloudEstimate | null;
  } | null;
  readonly disabled: boolean;
  /** Starts the task now with the route chosen; absent where the caller has no Start of its own. */
  readonly onStart?: ((route: TaskStartRoute) => void) | undefined;
}) {
  if (placementText === null) return null;
  return (
    <div className="space-y-1.5">
      <p className="wrap-anywhere text-sm font-medium">{placementText}</p>
      {setupNeeded ? (
        <Button size="xs" variant="outline" render={<Link to="/settings/workers" />}>
          <T>Set up Cloud Workers</T>
        </Button>
      ) : null}
      {pushOffer === "commit" ? (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs">
            <T>
              This checkout has changes that aren’t committed. Commit your changes to run in the
              cloud.
            </T>
          </p>
          {onStart ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={disabled}
              onClick={() => onStart({ local: true })}
            >
              <T>Run on this machine</T>
            </Button>
          ) : null}
        </div>
      ) : pushOffer === "push" ? (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs">
            <T>This branch has commits that aren’t on GitHub yet.</T>
          </p>
          {onStart && pushCost !== null ? (
            <CloudCostLines cap={pushCost.cap} estimate={pushCost.estimate} />
          ) : null}
          {onStart ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="xs"
                disabled={disabled}
                onClick={() => onStart({ push: true })}
              >
                <T>Push and run in cloud</T>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={disabled}
                onClick={() => onStart({ local: true })}
              >
                <T>Run on this machine</T>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The plan's allowance or the credits ran out: once per 5-hour or monthly window. Upgrade, or buy
 * credits; with overage off the same step offers to turn on credits after the plan limit.
 */
export function CloudAllowancePrompt({
  environmentId,
  prompt,
  route,
  overage,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly prompt: { readonly reason: string; readonly until: string | null };
  readonly route: LibraosCloudRoute | null;
  /** Whether the plan uses credits after its limit; null without a plan. */
  readonly overage: boolean | null;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const credit = prompt.reason === "no_credit" || prompt.reason === "insufficient_credit";
  return (
    <Alert variant="warning">
      <AlertDescription>
        <p className="font-medium">
          {credit ? (
            <T>There aren’t enough LibraOS credits for Cloud Workers.</T>
          ) : (
            <T>Your plan’s Cloud Workers allowance is used up.</T>
          )}
        </p>
        <p>
          {credit
            ? gt`Tasks run on this machine. Buy credits or upgrade to run them in the cloud.`
            : prompt.until !== null
              ? gt`Tasks run on this machine until it resets ${{ until: prompt.until }}. Upgrade, or buy credits to keep using Cloud Workers.`
              : gt`Tasks run on this machine until it resets. Upgrade, or buy credits to keep using Cloud Workers.`}
        </p>
        {!credit && overage === false && route?.overageUrl ? (
          <p>
            <ExternalLink href={route.overageUrl}>
              {gt`Turn on Use credits after the plan limit`}
            </ExternalLink>
          </p>
        ) : null}
      </AlertDescription>
      <AlertAction>
        <SeeLibraosPlansButton environmentId={environmentId} />
        <BuyLibraosCreditsButton environmentId={environmentId} variant="outline" />
        <Button variant="ghost" size="icon-xs" aria-label={gt`Dismiss`} onClick={onDismiss}>
          <XIcon />
        </Button>
      </AlertAction>
    </Alert>
  );
}
