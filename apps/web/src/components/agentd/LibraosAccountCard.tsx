import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  libraosCompanyGateway,
  libraosOwnerCredits,
  type LibraosGatewayOwnerCredits,
} from "@t3tools/contracts/libraosGateway";
import { Link, useLocation } from "@tanstack/react-router";
import { T, useGT, useLocale, Var } from "gt-react";
import { useId, useState, type ReactNode } from "react";

import {
  openLibraosSignInPage,
  useLibraosCredits,
  useLibraosGateway,
  useLibraosPlans,
  useLibraosSignIn,
  useSetLibraosPlanOverage,
} from "../../lib/libraosGatewayState";
import { useLibraosTeamAccounts } from "../../lib/libraosTeamsState";
import { cn } from "../../lib/utils";
import { useSearchableSetting } from "../settings/settingsSearch";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { useAmountsHidden } from "./amounts";
import { LibraosCompanyGatewayLine } from "./LibraosCompanyGatewayLine";
import { BuyLibraosCreditsButton, ExternalLink } from "./LibraosCredits";
import { formatCreditsUsd } from "./libraosCredits.logic";
import {
  libraosBalance,
  libraosConnection,
  libraosPlan,
  libraosSignedInAs,
  type LibraosSignedInAs,
} from "./libraosAccount.logic";
import { LibraosPlanResets } from "./LibraosPlanResets";
import { LibraosPlansPanel } from "./LibraosPlans";
import { useLibraosMemberLines } from "./useLibraosMemberLines";
import { useMissingUsageScopeLine } from "./useMissingUsageScopeLine";

/**
 * Settings → Providers' LibraOS card: whose key it is, balance and plan, Buy credits and Plans, an
 * owner's overage switch and the plan's usage limit resets. A member sees the plan, their limit and
 * the resets; a Viewer only the plan, as they use no models; signed out, Sign in. A read still out
 * or failed says so.
 */
export function LibraosAccountCard({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  const gt = useGT();
  const locale = useLocale();
  const headingId = useId();
  const searchableSetting = useSearchableSetting();
  const gateway = useLibraosGateway(environmentId);
  const credits = useLibraosCredits(environmentId);
  const amountsHidden = useAmountsHidden();
  const plans = useLibraosPlans(environmentId);
  const signIn = useLibraosSignIn(environmentId);
  const member = useLibraosMemberLines(credits.data);
  const team = useLibraosTeamAccounts(environmentId).current;
  const viewer = team?.role === "viewer";
  const missingScope = useMissingUsageScopeLine();
  const plansLinked = useLocation({ select: (location) => location.hash === "libraos-plans" });
  if (environmentId === null) return null;
  const creditsSetting = searchableSetting("libraos-credits");
  const plansSetting = searchableSetting("libraos-plans");
  const connection = libraosConnection(signIn.statusBehind ? { ...gateway, data: null } : gateway);
  const companyGateway = libraosCompanyGateway(credits.data, plans.data);
  const plan = libraosPlan(credits.data, plans);
  const balance = libraosBalance(credits, plan.kind === "named" || plan.kind === "active");
  const retryReads = () => {
    if (balance.kind === "failed") credits.refresh();
    if (plan.kind === "failed") plans.refresh();
  };

  let signedIn: LibraosSignedInAs | null = null;
  let line: ReactNode;
  let warn = false;
  let actions: ReactNode;
  let overageOwner: LibraosGatewayOwnerCredits | null = null;
  switch (connection.kind) {
    case "checking":
      line = gt`Checking connection…`;
      actions = null;
      break;
    case "failed":
      line = connection.error;
      warn = true;
      actions = (
        <Button size="sm" variant="outline" onClick={gateway.refresh}>
          <T>Retry</T>
        </Button>
      );
      break;
    case "signedOut":
      line = gt`One account for cloud workers that keep going while this computer is off, all your computers and your phone, and models with no agent to install.`;
      actions = (
        <Button
          size="sm"
          variant="outline"
          disabled={!signIn.canChange}
          onClick={() => void signIn.start()}
        >
          <T>Sign in</T>
        </Button>
      );
      break;
    case "rejected":
      // The refusal is the Gateway route's: the account stays signed in for workers and devices.
      signedIn = libraosSignedInAs(gateway.data?.account ?? null, credits.data, team);
      line = gt`LibraOS Gateway models are unavailable: the Gateway rejected this key. Cloud workers and your devices do not use it.`;
      warn = true;
      actions = (
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              to="/settings/providers"
              search={(search) => ({ ...search, setupEndpoint: "gateway" as const })}
            />
          }
        >
          {gt({ context: "verb, connects the LibraOS Gateway again" })`Reconnect`}
        </Button>
      );
      break;
    case "connected": {
      signedIn = libraosSignedInAs(gateway.data?.account ?? null, credits.data, team);
      if (viewer) {
        // As the account menu says: no limit, resets or credits of theirs to show.
        line = [member?.plan ?? null, gt`This account doesn't use LibraOS models`]
          .filter((part) => part !== null)
          .join(" · ");
        actions = null;
        break;
      }
      if (companyGateway !== null) {
        // Its models run on the company gateway: no balance, limits, resets or offers to show.
        line = <LibraosCompanyGatewayLine gateway={companyGateway} />;
        actions = null;
        break;
      }
      if (member !== null) {
        warn = member.reached;
        line = [
          member.plan,
          member.limit,
          member.reached ? gt`Your team’s owner can raise your limit.` : null,
        ]
          .filter((part) => part !== null)
          .join(" · ");
        actions = null;
        break;
      }
      if (credits.missingScope) {
        line = missingScope;
        warn = true;
        actions = null;
        break;
      }
      const parts = [
        balance.kind === "usedUp"
          ? gt`Credits used up. Buy credits to use LibraOS Gateway.`
          : (balance.kind === "low" || balance.kind === "ok") && !amountsHidden
            ? gt`${{ available: formatCreditsUsd(balance.credits.availableUsd, locale) }} available`
            : balance.kind === "reading"
              ? gt`Reading balance…`
              : balance.kind === "failed"
                ? gt`Balance unavailable`
                : null,
        plan.kind === "named"
          ? gt`Plan: ${{ plan: plan.name }}`
          : plan.kind === "active"
            ? gt`Current plan`
            : plan.kind === "none"
              ? gt`No plan`
              : plan.kind === "reading"
                ? gt`Reading plan…`
                : gt`Plan unavailable`,
      ].filter((part) => part !== null);
      const owner = libraosOwnerCredits(credits.data);
      overageOwner = owner?.plan ? owner : null;
      const failed = balance.kind === "failed" || plan.kind === "failed";
      warn = balance.kind === "usedUp" || balance.kind === "low";
      line = (
        <>
          {parts.join(" · ")}
          {failed ? (
            <>
              {" · "}
              <button
                type="button"
                className="underline underline-offset-4 hover:text-foreground"
                onClick={retryReads}
              >
                <T>Retry</T>
              </button>
            </>
          ) : null}
        </>
      );
      actions = (
        <div className="flex flex-wrap items-center gap-2">
          <BuyLibraosCreditsButton
            environmentId={environmentId}
            variant={balance.kind === "usedUp" ? "default" : "outline"}
          />
          <Popover key={plansLinked ? "linked" : "plain"} defaultOpen={plansLinked}>
            <PopoverTrigger id={plansSetting.id} render={<Button size="sm" variant="outline" />}>
              <T>Plans</T>
            </PopoverTrigger>
            <PopoverPopup align="end" width="lg" aria-label={plansSetting.title}>
              <LibraosPlansPanel environmentId={environmentId} heading={false} />
            </PopoverPopup>
          </Popover>
        </div>
      );
      break;
    }
  }

  return (
    <section
      id={creditsSetting.id}
      aria-labelledby={headingId}
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3"
    >
      <div className="min-w-0 space-y-0.5">
        <h2 id={headingId} className="text-sm font-medium text-foreground">
          LibraOS
        </h2>
        {signedIn === null ? null : (
          <p className="text-xs text-muted-foreground">
            <SignedInAs signedIn={signedIn} />
          </p>
        )}
        <p
          role="status"
          className={cn("text-xs", warn ? "text-warning-foreground" : "text-muted-foreground")}
        >
          {line}
        </p>
      </div>
      {actions}
      {connection.kind === "connected" && !viewer && gateway.data?.signInAgain ? (
        <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <p className="min-w-0 text-xs text-warning-foreground">
            <T>Sign in to LibraOS again to keep your plan's rate in LibraOS agents.</T>
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={!signIn.canChange}
            onClick={() => void signIn.start()}
          >
            <T>Sign in again</T>
          </Button>
        </div>
      ) : null}
      {overageOwner === null ? null : (
        <PlanOverageSwitch environmentId={environmentId} credits={overageOwner} />
      )}
      {connection.kind === "connected" &&
      !credits.missingScope &&
      !viewer &&
      companyGateway === null ? (
        <LibraosPlanResets
          environmentId={environmentId}
          hasPlan={credits.data !== null && credits.data.plan !== null}
        />
      ) : null}
    </section>
  );
}

const emailClass = "font-medium text-foreground";

/** The connected key's account; the email stands out, so it can be checked at a glance. */
function SignedInAs({ signedIn }: { readonly signedIn: LibraosSignedInAs }) {
  const gt = useGT();
  switch (signedIn.kind) {
    case "apiKey":
      return gt`Connected with an API key`;
    case "member":
      return signedIn.owner === null ? (
        <T>
          Signed in as{" "}
          <span className={emailClass}>
            <Var>{signedIn.email}</Var>
          </span>{" "}
          · team member
        </T>
      ) : (
        <T>
          Signed in as{" "}
          <span className={emailClass}>
            <Var>{signedIn.email}</Var>
          </span>{" "}
          · member of <Var>{signedIn.owner}</Var>’s team
        </T>
      );
    case "viewer":
      return (
        <T>
          Signed in as{" "}
          <span className={emailClass}>
            <Var>{signedIn.email}</Var>
          </span>{" "}
          · Viewer of <Var>{signedIn.team}</Var>
        </T>
      );
    case "owner":
      return signedIn.workspace === null ? (
        <T>
          Signed in as{" "}
          <span className={emailClass}>
            <Var>{signedIn.email}</Var>
          </span>
        </T>
      ) : (
        <T>
          Signed in as{" "}
          <span className={emailClass}>
            <Var>{signedIn.email}</Var>
          </span>{" "}
          · <Var>{signedIn.workspace}</Var>
        </T>
      );
  }
}

/**
 * The account's "Use credits after the plan limit", as Console last read it; a change shows as
 * made until the balance is read again with it.
 */
function PlanOverageSwitch({
  environmentId,
  credits,
}: {
  readonly environmentId: EnvironmentId;
  readonly credits: LibraosGatewayOwnerCredits;
}) {
  const gt = useGT();
  const id = useId();
  const overage = useSetLibraosPlanOverage(environmentId);
  const [asked, setAsked] = useState<boolean | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const saved = credits.plan?.overage === true;
  if (asked !== null && asked === saved) setAsked(null);
  const consolePage = credits.route?.overageUrl ?? null;
  const change = async (on: boolean) => {
    setAsked(on);
    const outcome = await overage.set(on);
    if (outcome === "saved") return;
    setAsked(null);
    if (outcome === "unsupported") {
      setUnsupported(true);
      if (consolePage !== null) openLibraosSignInPage(consolePage);
    }
  };
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0 space-y-0.5">
        <Label htmlFor={id}>
          <T>Use credits after the plan limit</T>
        </Label>
        <p className="text-xs text-muted-foreground">
          <T>When your plan’s limit is reached, keep going on your LibraOS credits.</T>
        </p>
        {overage.error === null ? null : (
          <p role="alert" className="text-xs text-destructive-foreground">
            {overage.error}
          </p>
        )}
        {unsupported ? (
          <p className="text-xs text-muted-foreground">
            <T>Change it in LibraOS Console.</T>
            {consolePage === null ? null : (
              <>
                {" "}
                <ExternalLink href={consolePage}>{gt`Open LibraOS Console`}</ExternalLink>
              </>
            )}
          </p>
        ) : null}
      </div>
      <Switch
        id={id}
        checked={asked ?? saved}
        disabled={!overage.canChange || overage.saving}
        onCheckedChange={(checked) => void change(checked)}
      />
    </div>
  );
}
