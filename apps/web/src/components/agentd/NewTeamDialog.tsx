import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT, useLocale } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { useLibraosPlans } from "../../lib/libraosGatewayState";
import {
  useLibraosTeamAccounts,
  useNewLibraosTeam,
  useSwitchLibraosTeam,
} from "../../lib/libraosTeamsState";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { useAmountsHidden } from "./amounts";
import { formatCreditsUsd } from "./libraosCredits.logic";

// While the checkout is open in the browser, the list is read again this often and on focus.
const PAID_CHECK_MS = 5_000;

/**
 * New team: a name and its price, then Stripe's checkout in the browser. Once paid the Team shows
 * in the person's list; the dialog then switches to it and hands over to Invite.
 */
export function NewTeamDialog({
  environmentId,
  open,
  seatsIncluded,
  onOpenChange,
  onReady,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly open: boolean;
  /** The Team plan's included seats, when another of the person's Teams tells. */
  readonly seatsIncluded: number | null;
  readonly onOpenChange: (open: boolean) => void;
  /** The new Team is paid for and switched to. */
  readonly onReady: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const plans = useLibraosPlans(environmentId);
  const teams = useLibraosTeamAccounts(environmentId);
  const newTeam = useNewLibraosTeam(environmentId);
  const { switchTo } = useSwitchLibraosTeam(environmentId);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<{ accountId: string; name: string } | null>(null);
  const amountsHidden = useAmountsHidden();
  const price = amountsHidden
    ? null
    : (plans.data?.plans.find((plan) => plan.id === "team")?.priceUsd ?? null);
  const priceLine =
    price === null
      ? gt`Team plan, billed monthly; you don't use a seat.`
      : seatsIncluded === null
        ? gt`Team: ${{ price: formatCreditsUsd(price, locale) }}/month; you don't use a seat.`
        : gt`Team: ${{ price: formatCreditsUsd(price, locale) }}/month, ${{ seats: seatsIncluded }} seats included; you don't use a seat.`;
  const paid =
    waiting === null
      ? null
      : (teams.accounts?.find((account) => account.accountId === waiting.accountId) ?? null);

  const close = () => {
    setName("");
    setError(null);
    setWaiting(null);
    onOpenChange(false);
  };

  // The Team switched to once paid: a list read again during the switch must not switch twice.
  const finished = useRef<string | null>(null);
  const finish = async (account: { accountId: string; name: string }) => {
    if (finished.current === account.accountId) return;
    finished.current = account.accountId;
    const switched = await switchTo(account);
    setWaiting(null);
    if (switched) onReady();
    else setError(gt`${{ team: account.name }} is ready. Switch to it from your account menu.`);
  };
  // Each check switches to the Team once Console lists it, else reads the list again.
  const check = useEffectEvent(() => {
    if (paid !== null) void finish(paid);
    else teams.refresh();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the checkout is paid in the browser; Console lists the Team once Stripe says so, so the list is read again until it does
  useEffect(() => {
    if (waiting === null) return;
    const timer = window.setInterval(check, PAID_CHECK_MS);
    window.addEventListener("focus", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [waiting]);

  const start = async () => {
    const trimmed = name.trim();
    if (trimmed === "" || busy) return;
    setBusy(true);
    setError(null);
    const answer = await newTeam.open(trimmed);
    setBusy(false);
    if ("error" in answer) setError(answer.error);
    else setWaiting(answer);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{gt`New team`}</DialogTitle>
          <DialogDescription>
            {gt`A team has its own seats, members, keys and bill. You manage it and pay for it.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            {waiting === null ? (
              <>
                <label className="block space-y-1.5 text-sm">
                  <span className="font-medium text-foreground">{gt`Team name`}</span>
                  <Input
                    aria-label={gt`Team name`}
                    autoFocus
                    maxLength={120}
                    value={name}
                    onChange={(event) => setName(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void start();
                    }}
                  />
                </label>
                <p className="text-sm text-foreground" data-testid="new-team-price">
                  {priceLine}
                </p>
              </>
            ) : (
              <p className="text-sm text-foreground" role="status">
                {gt`Finish paying for ${{ team: waiting.name }} in your browser. When it's paid, LibraOS Next switches to it and opens Invite.`}
              </p>
            )}
            {error === null ? null : (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            {waiting === null ? gt`Cancel` : gt`Close`}
          </Button>
          {waiting === null ? (
            <Button
              disabled={name.trim() === "" || busy || !newTeam.canOpen}
              onClick={() => void start()}
            >
              {gt`Continue to checkout`}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
