import {
  libraosMemberCredits,
  libraosOwnerCredits,
  type EnvironmentId,
  type LibraosCreditsRefusal,
} from "@t3tools/contracts";
import { T, useGT, useLocale } from "gt-react";
import { CircleAlertIcon, XIcon } from "lucide-react";

import { useLibraosCredits } from "../../lib/libraosGatewayState";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { libraosTeamOwner } from "./libraosAccount.logic";
import { BuyLibraosCreditsButton } from "./LibraosCredits";
import { SeeLibraosPlansButton } from "./LibraosPlans";
import { formatCreditsUsd } from "./libraosCredits.logic";

/**
 * Takes the generic error banner's place when a Gateway turn is refused for credit: Buy credits,
 * See plans when Console sells any, and Retry when the failed run can be resumed (agents without
 * native resume cannot). A team member, and anyone refused at a member's own limit, is told to ask
 * the team's owner instead: only the owner buys or raises a limit.
 */
export function LibraosCreditsThreadError({
  environmentId,
  refusal,
  provider,
  onRetry,
  retrying,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly refusal: LibraosCreditsRefusal;
  readonly provider: string | null;
  readonly onRetry: (() => void) | null;
  readonly retrying: boolean;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const credits = useLibraosCredits(environmentId);
  const member = libraosMemberCredits(credits.data);
  const owner = libraosOwnerCredits(credits.data);
  const forMember = member !== null || refusal === "member-limit";
  const teamOwner = libraosTeamOwner(member?.admin);
  return (
    <div className="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3">
      <Alert variant="warning" surface="glass" controlAlignment="first-line">
        <CircleAlertIcon />
        <AlertDescription>
          {provider ? <p className="font-medium">{provider}</p> : null}
          {forMember ? (
            <>
              <p className="font-medium">
                {refusal === "member-limit" ? (
                  <T>Your limit on your team’s plan is reached.</T>
                ) : refusal === "out-of-credits" ? (
                  <T>Your team’s LibraOS credits have run out.</T>
                ) : (
                  <T>Your team’s plan limit is reached.</T>
                )}
              </p>
              <p>
                {refusal === "member-limit"
                  ? teamOwner === null
                    ? gt("Your team’s owner can raise it.")
                    : gt("Your team’s owner, {owner}, can raise it.", { owner: teamOwner })
                  : refusal === "out-of-credits"
                    ? teamOwner === null
                      ? gt("Ask your team’s owner to add credits.")
                      : gt("Ask your team’s owner, {owner}, to add credits.", { owner: teamOwner })
                    : teamOwner === null
                      ? gt("Ask your team’s owner if you need to keep going sooner.")
                      : gt("Ask your team’s owner, {owner}, if you need to keep going sooner.", {
                          owner: teamOwner,
                        })}
              </p>
            </>
          ) : (
            <>
              <p className="font-medium">
                {refusal === "out-of-credits" ? (
                  <T>Your LibraOS credits have run out.</T>
                ) : (
                  <T>Your Token Plan is used up.</T>
                )}
              </p>
              <p>
                {refusal === "plan-limit"
                  ? gt("Buy credits to keep working until the plan renews.")
                  : onRetry === null
                    ? gt("Buy credits, then send a message to continue.")
                    : gt("Buy credits, then retry to continue where the agent stopped.")}
              </p>
              {owner === null ? null : (
                <p className="text-muted-foreground">
                  {gt("{available} available", {
                    available: formatCreditsUsd(owner.availableUsd, locale),
                  })}
                </p>
              )}
            </>
          )}
        </AlertDescription>
        <AlertAction>
          {forMember ? null : (
            <>
              <BuyLibraosCreditsButton environmentId={environmentId} />
              <SeeLibraosPlansButton environmentId={environmentId} />
            </>
          )}
          {onRetry === null ? null : (
            <Button variant="outline" size="sm" disabled={retrying} onClick={onRetry}>
              <T>Retry</T>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt("Dismiss error")}
            onClick={onDismiss}
          >
            <XIcon />
          </Button>
        </AlertAction>
      </Alert>
    </div>
  );
}
