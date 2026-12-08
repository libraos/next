import {
  libraosMemberCredits,
  libraosOwnerCredits,
  type EnvironmentId,
  type LibraosCreditsRefusal,
  type LibraosGatewayOwnerCredits,
} from "@t3tools/contracts";
import { T, useGT, useLocale, useMessages } from "gt-react";
import { CircleAlertIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useNowAfter } from "../../hooks/useDeadline";
import { usePrimarySettings } from "../../hooks/useSettings";
import {
  openLibraosSignInPage,
  useLibraosCredits,
  useLibraosPlans,
  useSetLibraosPlanOverage,
} from "../../lib/libraosGatewayState";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Alert, AlertAction, AlertDescription } from "../ui/alert";
import { Button } from "../ui/button";
import { libraosTeamOwner } from "./libraosAccount.logic";
import { BuyLibraosCreditsButton, ExternalLink } from "./LibraosCredits";
import { SeeLibraosPlansButton } from "./LibraosPlans";
import { formatCreditsUsd, libraosPlanLimitUntil } from "./libraosCredits.logic";

/**
 * Replaces the generic error banner for a Gateway credit refusal: Buy credits, See plans, Retry when
 * the run can be resumed, and for an owner at the plan's limit, turning on credits after it. A team
 * member, or anyone at a member's own limit, is told to ask the owner, who alone buys or raises it.
 */
export function LibraosCreditsThreadError({
  environmentId,
  refusal,
  message,
  provider,
  onRetry,
  retrying,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly refusal: LibraosCreditsRefusal;
  /** The refused turn's text, which may say until when the plan's limit holds. */
  readonly message: string | null;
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
  const retry =
    onRetry === null ? null : (
      <Button variant="outline" size="sm" disabled={retrying} onClick={onRetry}>
        <T>Retry</T>
      </Button>
    );
  const dismiss = (
    <Button variant="ghost" size="icon-xs" aria-label={gt("Dismiss error")} onClick={onDismiss}>
      <XIcon />
    </Button>
  );
  if (!forMember && refusal === "plan-limit") {
    return (
      <OwnerPlanLimit
        environmentId={environmentId}
        owner={owner}
        message={message}
        provider={provider}
        onRetry={onRetry}
        retry={retry}
        dismiss={dismiss}
      />
    );
  }
  return (
    <CreditsAlert
      description={
        <>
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
                      : gt("Ask your team’s owner, {owner}, to add credits.", {
                          owner: teamOwner,
                        })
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
                <T>Your LibraOS credits have run out.</T>
              </p>
              <p>
                {onRetry === null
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
        </>
      }
      actions={
        <>
          {forMember ? null : (
            <>
              <BuyLibraosCreditsButton environmentId={environmentId} />
              <SeeLibraosPlansButton environmentId={environmentId} />
            </>
          )}
          {retry}
          {dismiss}
        </>
      }
    />
  );
}

/** `Alert` sorts its slots by its direct children only, so text and buttons go straight in here. */
function CreditsAlert({
  description,
  actions,
}: {
  readonly description: ReactNode;
  readonly actions: ReactNode;
}) {
  return (
    <div className="pointer-events-auto mx-auto w-fit max-w-[min(48rem,calc(100%-2rem))] pt-3">
      <Alert variant="warning" surface="glass" controlAlignment="first-line">
        <CircleAlertIcon />
        <AlertDescription>{description}</AlertDescription>
        <AlertAction>{actions}</AlertAction>
      </Alert>
    </div>
  );
}

type PlanLimitStep = "idle" | "confirming" | "on" | "unsupported";

/**
 * The owner at the plan's limit. With credits after the limit off, the way on is turning them on
 * (and buying, at a zero balance); with them on, the refusal means the credits ran out too.
 */
function OwnerPlanLimit({
  environmentId,
  owner,
  message,
  provider,
  onRetry,
  retry,
  dismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly owner: LibraosGatewayOwnerCredits | null;
  readonly message: string | null;
  readonly provider: string | null;
  readonly onRetry: (() => void) | null;
  readonly retry: ReactNode;
  readonly dismiss: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const plans = useLibraosPlans(environmentId);
  const overage = useSetLibraosPlanOverage(environmentId);
  const [step, setStep] = useState<PlanLimitStep>("idle");
  const until = libraosPlanLimitUntil(message);
  const nowMs = useNowAfter(until === null ? null : Date.parse(until));
  const time =
    until === null ? null : formatUpcomingTimestamp(until, timestampFormat, nowMs, undefined, m);
  const plan = owner?.plan?.name ?? null;
  const available = owner === null ? null : formatCreditsUsd(owner.availableUsd, locale);
  const funded = owner !== null && owner.availableUsd > 0;
  // Credits after the limit are off: the owner turns them on here.
  const turnable = owner?.plan?.overage === false ? owner : null;
  // Where Console keeps the setting, for a Console that cannot change it from the app.
  const consolePage = owner?.route?.overageUrl ?? plans.data?.manageUrl ?? null;

  const turnOn = async () => {
    const outcome = await overage.set(true);
    if (outcome === "saved") {
      setStep("on");
      if (funded) onRetry?.();
    } else if (outcome === "unsupported") {
      setStep("unsupported");
      if (consolePage !== null) openLibraosSignInPage(consolePage);
    } else if (outcome === "failed") {
      setStep("idle");
    }
  };

  const headline =
    plan === null
      ? time === null
        ? gt("Your plan’s limit is reached.")
        : gt("Your plan’s limit is reached until {time}.", { time })
      : time === null
        ? gt("Your {plan} limit is reached.", { plan })
        : gt("Your {plan} limit is reached until {time}.", { plan, time });
  const buyThen =
    onRetry === null
      ? gt("Buy credits, then send a message to continue.")
      : gt("Buy credits, then retry to continue where the agent stopped.");
  const turnOnButton = (variant: "default" | "outline") => (
    <Button
      size="sm"
      variant={variant}
      disabled={!overage.canChange}
      onClick={() => setStep("confirming")}
    >
      <T>Use credits to keep going</T>
    </Button>
  );
  const availableLine =
    available === null ? null : (
      <p className="text-muted-foreground">{gt("{available} available", { available })}</p>
    );
  const error =
    overage.error === null ? null : (
      // The banner is an alert already, so the error is announced as it appears.
      <p className="text-destructive-foreground">{overage.error}</p>
    );

  let body: ReactNode;
  let actions: ReactNode;
  if (step === "confirming" && turnable !== null) {
    body = (
      <p>
        {gt(
          "Charge use past your plan’s limit to your credits ({available} available). You can turn this off in Settings.",
          { available: formatCreditsUsd(turnable.availableUsd, locale) },
        )}
      </p>
    );
    actions = (
      <>
        <Button
          size="sm"
          disabled={!overage.canChange || overage.saving}
          onClick={() => void turnOn()}
        >
          {overage.saving
            ? gt("Turning on…")
            : gt("Turn on", { $context: "verb, turns on using credits after the plan limit" })}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={overage.saving}
          onClick={() => setStep("idle")}
        >
          <T>Cancel</T>
        </Button>
      </>
    );
  } else if (step === "on") {
    body = (
      <>
        <p>
          <T>Credits after the plan limit are on.</T>
        </p>
        {funded ? (
          onRetry === null ? (
            <p>
              <T>Send a message to continue.</T>
            </p>
          ) : null
        ) : (
          <p>{buyThen}</p>
        )}
      </>
    );
    actions = (
      <>
        {funded ? null : <BuyLibraosCreditsButton environmentId={environmentId} />}
        {retry}
      </>
    );
  } else if (step === "unsupported") {
    body = (
      <p>
        {onRetry === null
          ? gt(
              "Turn on “Use credits after the plan limit” in LibraOS Console, then send a message to continue.",
            )
          : gt(
              "Turn on “Use credits after the plan limit” in LibraOS Console, then retry to continue where the agent stopped.",
            )}
        {consolePage === null ? null : (
          <>
            {" "}
            <ExternalLink href={consolePage}>{gt("Open LibraOS Console")}</ExternalLink>
          </>
        )}
      </p>
    );
    actions = (
      <>
        {funded ? null : <BuyLibraosCreditsButton environmentId={environmentId} />}
        {retry}
      </>
    );
  } else if (turnable !== null) {
    body = (
      <>
        <p>
          {funded
            ? gt("Turn on “Use credits after the plan limit” to keep going on your credits.")
            : gt("Turn on “Use credits after the plan limit” and buy credits to keep going.")}
        </p>
        {availableLine}
        {error}
      </>
    );
    actions = funded ? (
      <>
        {turnOnButton("default")}
        <SeeLibraosPlansButton environmentId={environmentId} />
      </>
    ) : (
      <>
        <BuyLibraosCreditsButton environmentId={environmentId} />
        {turnOnButton("outline")}
        <SeeLibraosPlansButton environmentId={environmentId} />
      </>
    );
  } else {
    // Credits after the limit are on (or not read yet): the credits ran out as well.
    body = (
      <>
        <p>{buyThen}</p>
        {availableLine}
      </>
    );
    actions = (
      <>
        <BuyLibraosCreditsButton environmentId={environmentId} />
        <SeeLibraosPlansButton environmentId={environmentId} />
        {retry}
      </>
    );
  }

  return (
    <CreditsAlert
      description={
        <>
          {provider ? <p className="font-medium">{provider}</p> : null}
          <p className="font-medium">{headline}</p>
          {body}
        </>
      }
      actions={
        <>
          {actions}
          {dismiss}
        </>
      }
    />
  );
}
