import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  LibraosPlanReset,
  LibraosPlanResetKind,
  LibraosPlanResetPast,
  LibraosPlanResetRefusal,
} from "@t3tools/contracts/libraosGateway";
import { part, plural, T, useGT, useLocale } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";

import { useApplyLibraosPlanReset, useLibraosPlanResets } from "../../lib/libraosGatewayState";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";

type Outcome = {
  readonly kind: LibraosPlanResetKind;
  readonly result: "used" | LibraosPlanResetRefusal;
};

/**
 * The LibraOS card's usage limit resets: the grants an admin gave the plan's account with their
 * expiry, Use reset for the plan's owner, and History. Nothing from a Console without resets (404),
 * or for an account with neither a plan nor a grant; a failed read says so only on a plan.
 */
export function LibraosPlanResets({
  environmentId,
  hasPlan,
}: {
  readonly environmentId: EnvironmentId;
  readonly hasPlan: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const headingId = useId();
  const resets = useLibraosPlanResets(environmentId);
  const reset = useApplyLibraosPlanReset(environmentId);
  const [confirming, setConfirming] = useState<LibraosPlanReset | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const data = resets.data;
  if (resets.missingScope) return null;
  if (data === null && (resets.error === null || !hasPlan)) return null;
  if (data !== null && !hasPlan && data.available.length === 0 && data.history.length === 0)
    return null;

  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const date = (at: string) => day.format(new Date(at));
  const kindLabel = (kind: LibraosPlanResetKind) =>
    kind === "full" ? gt`Full reset` : kind === "five_hour" ? gt`5-hour reset` : gt`Weekly reset`;

  const apply = async (grant: LibraosPlanReset) => {
    setOutcome(null);
    const result = await reset.apply(grant.id);
    setConfirming(null);
    if (result !== null && result !== "failed") setOutcome({ kind: grant.kind, result });
  };

  return (
    <section
      aria-labelledby={headingId}
      className="w-full space-y-2 border-t border-border pt-3 text-xs"
    >
      <div className="space-y-0.5">
        <h3 id={headingId} className="text-sm font-medium text-foreground">
          <T>Usage limit resets</T>
        </h3>
        <p className="text-muted-foreground">
          <T>Use a reset to restore your 5-hour limit, weekly limit, or both</T>
        </p>
      </div>
      {data === null ? (
        <p className="text-warning-foreground">
          {gt`Couldn’t read your usage limit resets.`}{" "}
          <button
            type="button"
            className="underline underline-offset-4 hover:text-foreground"
            onClick={resets.refresh}
          >
            <T>Retry</T>
          </button>
        </p>
      ) : (
        <>
          {!data.canUse && data.available.length > 0 ? (
            <p className="text-muted-foreground">
              {gt`${plural(
                { count: data.available.length },
                {
                  one: part`Your team has ${{ count: data.available.length }} reset.`,
                  other: part`Your team has ${{ count: data.available.length }} resets.`,
                },
              )} Ask the team’s owner to use one.`}
            </p>
          ) : null}
          {data.available.length === 0 ? (
            <p className="text-muted-foreground">
              <T>No resets right now. When you get one, it shows up here with its expiry date.</T>
            </p>
          ) : (
            <ul className="space-y-2">
              {data.available.map((grant) => (
                <li key={grant.id} className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{kindLabel(grant.kind)}</p>
                    <p className="text-muted-foreground">
                      <time dateTime={grant.expiresAt}>
                        {gt`Expires ${{ date: date(grant.expiresAt) }}`}
                      </time>
                    </p>
                  </div>
                  {data.canUse ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!reset.canApply || reset.applying !== null}
                      onClick={() => setConfirming(grant)}
                    >
                      <T>Use reset</T>
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          {outcome === null ? null : outcome.result === "used" ? (
            <p role="status" className="text-foreground">
              {outcome.kind === "full"
                ? gt`Reset used. Your 5-hour and weekly limits are restored.`
                : outcome.kind === "five_hour"
                  ? gt`Reset used. Your 5-hour limit is restored.`
                  : gt`Reset used. Your weekly limit is restored.`}
            </p>
          ) : (
            <p role="alert" className="text-destructive-foreground">
              <RefusalText refusal={outcome.result} />
            </p>
          )}
          {reset.error === null ? null : (
            <p role="alert" className="text-destructive-foreground">
              {reset.error}
            </p>
          )}
          {data.history.length === 0 ? null : (
            <Collapsible>
              <CollapsibleTrigger className="group inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
                <ChevronRightIcon
                  aria-hidden
                  className="size-3.5 group-data-panel-open:rotate-90"
                />
                <T>History</T>
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <ul className="mt-1 space-y-1 text-muted-foreground">
                  {data.history.map((past) => (
                    <li key={past.id}>
                      {kindLabel(past.kind)} · <PastText past={past} date={date(past.at)} />
                    </li>
                  ))}
                </ul>
              </CollapsiblePanel>
            </Collapsible>
          )}
        </>
      )}
      <AlertDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && reset.applying === null) setConfirming(null);
        }}
      >
        {confirming === null ? null : (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {confirming.kind === "full"
                  ? gt`Use a full reset?`
                  : confirming.kind === "five_hour"
                    ? gt`Use a 5-hour reset?`
                    : gt`Use a weekly reset?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {confirming.kind === "full"
                  ? gt`Your 5-hour and weekly limits start over now. Your monthly allowance doesn’t change, and the reset can’t be used again.`
                  : confirming.kind === "five_hour"
                    ? gt`Your 5-hour limit starts over now. Your monthly allowance doesn’t change, and the reset can’t be used again.`
                    : gt`Your weekly limit starts over now. Your monthly allowance doesn’t change, and the reset can’t be used again.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button variant="outline" />}
                disabled={reset.applying !== null}
              >
                <T>Cancel</T>
              </AlertDialogClose>
              <Button
                disabled={!reset.canApply || reset.applying !== null}
                onClick={() => void apply(confirming)}
              >
                {reset.applying === null ? gt`Use reset` : gt`Using reset…`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        )}
      </AlertDialog>
    </section>
  );
}

function PastText({ past, date }: { readonly past: LibraosPlanResetPast; readonly date: string }) {
  const gt = useGT();
  switch (past.state) {
    case "used":
      return gt`Used ${{ date }}`;
    case "expired":
      return gt`Expired ${{ date }}`;
    case "revoked":
      return gt`Revoked ${{ date }}`;
  }
}

/** Console's refusal of a reset, in the person's language. */
function RefusalText({ refusal }: { readonly refusal: LibraosPlanResetRefusal }) {
  const gt = useGT();
  switch (refusal) {
    case "used":
      return gt`This reset was already used.`;
    case "expired":
      return gt`This reset has expired.`;
    case "revoked":
      return gt`This reset was revoked.`;
    case "unknown":
      return gt`This reset is no longer available.`;
    case "nothing_to_reset":
      return gt`There’s nothing to restore yet: the limits this reset covers haven’t been used since they last started.`;
    case "month_used_up":
      return gt`Your monthly allowance is used up; a reset restores only the 5-hour and weekly limits.`;
    case "owner_only":
      return gt`Only your team’s owner can use a reset. Ask them to use one.`;
    case "no_plan":
      return gt`Resets restore a plan’s limits, and this account has no active plan.`;
  }
}
