import {
  libraosOwnerCredits,
  type EnvironmentId,
  type LibraosGatewayOwnerCredits,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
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
import { cn } from "../../lib/utils";
import { useSearchableSetting } from "../settings/settingsSearch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Label } from "../ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { BuyLibraosCreditsButton, ExternalLink } from "./LibraosCredits";
import { formatCreditsUsd } from "./libraosCredits.logic";
import {
  libraosBalance,
  libraosConnection,
  libraosPlan,
  libraosSignedInAs,
  type LibraosSignedInAs,
} from "./libraosAccount.logic";
import { LibraosPlansPanel } from "./LibraosPlans";
import { useLibraosMemberLines } from "./useLibraosMemberLines";
import { useLibraosSwitchAccount } from "./useLibraosSwitchAccount";

/**
 * Settings → Providers' LibraOS card: whose key it is, balance and plan, Buy credits and Plans, an
 * owner's "Use credits after the plan limit" switch, and Switch account. A team member sees who pays
 * and their own limit; signed out, Sign in. Nothing it has not read is stated: a read still out or
 * failed says so.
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
  const plans = useLibraosPlans(environmentId);
  const signIn = useLibraosSignIn(environmentId);
  const member = useLibraosMemberLines(credits.data);
  const switchAccount = useLibraosSwitchAccount(environmentId);
  const [confirmingSwitch, setConfirmingSwitch] = useState(false);
  if (environmentId === null) return null;
  const creditsSetting = searchableSetting("libraos-credits");
  const plansSetting = searchableSetting("libraos-plans");
  const connection = libraosConnection(gateway);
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
  const switchButton = !switchAccount.supported ? null : (
    <Button
      size="sm"
      variant="ghost"
      disabled={!switchAccount.canChange || switchAccount.busy}
      onClick={() => setConfirmingSwitch(true)}
    >
      <T>Switch account</T>
    </Button>
  );
  switch (connection.kind) {
    case "checking":
      line = gt("Checking connection…");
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
      line = gt("Use models through LibraOS Gateway, pay as you go.");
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
      line = gt("LibraOS Gateway rejected this key");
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
          {gt("Reconnect", { $context: "verb, connects the LibraOS Gateway again" })}
        </Button>
      );
      break;
    case "connected": {
      signedIn = libraosSignedInAs(gateway.data?.account ?? null, credits.data);
      const revoking = switchAccount.revoking;
      if (revoking !== null) {
        line = (
          <>
            <T>To revoke the key in LibraOS, sign in in your browser and click Approve.</T>{" "}
            <T>
              Check that the page shows{" "}
              <span className="font-mono font-semibold text-foreground">
                <Var>{revoking.userCode}</Var>
              </span>
              .
            </T>
          </>
        );
        actions = (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              onClick={() => openLibraosSignInPage(revoking.verificationUriComplete)}
            >
              {window.desktopBridge ? <T>Open LibraOS again</T> : <T>Continue in browser</T>}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!switchAccount.canChange}
              onClick={() => void switchAccount.cancel()}
            >
              <T>Cancel</T>
            </Button>
          </div>
        );
        break;
      }
      if (member !== null) {
        warn = member.reached;
        line = [
          member.paidBy,
          member.plan,
          member.limit,
          member.reached ? gt("Your team’s owner can raise your limit.") : null,
        ]
          .filter((part) => part !== null)
          .join(" · ");
        actions = switchButton;
        break;
      }
      const parts = [
        balance.kind === "usedUp"
          ? gt("Credits used up. Buy credits to use LibraOS Gateway.")
          : balance.kind === "low" || balance.kind === "ok"
            ? gt("{available} available", {
                available: formatCreditsUsd(balance.credits.availableUsd, locale),
              })
            : balance.kind === "reading"
              ? gt("Reading balance…")
              : balance.kind === "failed"
                ? gt("Balance unavailable")
                : null,
        plan.kind === "named"
          ? gt("Plan: {plan}", { plan: plan.name })
          : plan.kind === "active"
            ? gt("Current plan")
            : plan.kind === "none"
              ? gt("No plan")
              : plan.kind === "reading"
                ? gt("Reading plan…")
                : gt("Plan unavailable"),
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
          <Popover>
            <PopoverTrigger id={plansSetting.id} render={<Button size="sm" variant="outline" />}>
              <T>Plans</T>
            </PopoverTrigger>
            <PopoverPopup align="end" width="lg" aria-label={plansSetting.title}>
              <LibraosPlansPanel environmentId={environmentId} heading={false} />
            </PopoverPopup>
          </Popover>
          {switchButton}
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
        {switchAccount.error === null ? null : (
          <p role="alert" className="text-xs text-destructive-foreground">
            {switchAccount.error}
          </p>
        )}
      </div>
      {actions}
      {overageOwner === null ? null : (
        <PlanOverageSwitch environmentId={environmentId} credits={overageOwner} />
      )}
      <AlertDialog open={confirmingSwitch} onOpenChange={setConfirmingSwitch}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Switch LibraOS account?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {signedIn?.kind === "apiKey" ? (
                <T>
                  The API key is removed from this computer, then you sign in in your browser.
                  Approval uses the account signed in to LibraOS Console in that browser, so check
                  the email there before you approve.
                </T>
              ) : (
                <T>
                  First approve in your browser to revoke this computer’s key, then sign in with the
                  account you want and approve again. Each approval uses the account signed in to
                  LibraOS Console in that browser, so check the email there before you approve.
                </T>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <AlertDialogAction
              onClick={() => {
                setConfirmingSwitch(false);
                void switchAccount.start();
              }}
            >
              <T>Switch account</T>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </section>
  );
}

const emailClass = "font-medium text-foreground";

/** The connected key's account; the email stands out, so it can be checked at a glance. */
function SignedInAs({ signedIn }: { readonly signedIn: LibraosSignedInAs }) {
  const gt = useGT();
  switch (signedIn.kind) {
    case "apiKey":
      return gt("Connected with an API key");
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
                <ExternalLink href={consolePage}>{gt("Open LibraOS Console")}</ExternalLink>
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
