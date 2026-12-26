import { T, useLocale, Var } from "gt-react";
import { useId, useState } from "react";

import { useAgentdWorkspaceDefaults } from "../../lib/agentdState";
import { usePrimaryEnvironmentId } from "../../state/environments";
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
import { Label } from "../ui/label";
import { useAmountsHidden } from "./amounts";
import { DEFAULT_CLOUD_LIMITS, workspacePlace } from "./cloudRun.logic";
import { confirmCloud, useRunOnStore } from "./cloudRun";

const AMOUNT = /^\d+(\.\d{1,2})?$/;
const amountOf = (text: string) => {
  const usd = AMOUNT.test(text) ? Number(text) : null;
  return usd !== null && usd > 0 && usd <= 100_000 ? usd : null;
};

/** The first Cloud choice of an account: what it costs and what it may spend, confirmed once. */
export function CloudRunConfirmHost() {
  const confirming = useRunOnStore((state) => state.confirming);
  return confirming === null ? null : (
    <CloudRunConfirm key={`${confirming.draftId}\n${confirming.account}`} />
  );
}

function CloudRunConfirm() {
  const locale = useLocale();
  const id = useId();
  const amountsHidden = useAmountsHidden();
  const read = useAgentdWorkspaceDefaults(usePrimaryEnvironmentId()).data;
  const defaults = read?.state === "read" ? read : null;
  const currency = defaults?.currency ?? "USD";
  const money = (value: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency }).format(value);
  const [perDay, setPerDay] = useState(String(DEFAULT_CLOUD_LIMITS.perDay));
  const [perMonth, setPerMonth] = useState(String(DEFAULT_CLOUD_LIMITS.perMonth));
  const day = amountOf(perDay);
  const month = amountOf(perMonth);
  const price = defaults?.pricePerHour ?? null;
  const ownGateway = defaults !== null && workspacePlace(defaults)?.kind === "gateway";

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) confirmCloud(null);
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <T>Run threads in the cloud</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Threads you start on Cloud run in your own cloud workspace, which your phone and other
              computers can open too.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            <ul className="list-disc space-y-1 ps-5">
              {amountsHidden ? null : (
                <li>
                  {price === null ? (
                    <T>LibraOS hasn’t said what the workspace costs while it runs yet.</T>
                  ) : (
                    <T>
                      The workspace costs <Var>{money(price)}</Var> an hour while it runs.
                    </T>
                  )}
                </li>
              )}
              <li>
                <T>Models are billed separately.</T>
              </li>
              <li>
                <T>When it sits idle, the workspace is saved. A saved workspace costs nothing.</T>
              </li>
            </ul>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor={`${id}-day`}>
                  <T>
                    Limit a day (<Var>{currency}</Var>)
                  </T>
                </Label>
                <Input
                  id={`${id}-day`}
                  size="sm"
                  inputMode="decimal"
                  value={perDay}
                  onChange={(event) => setPerDay(event.target.value.trim())}
                  aria-invalid={day === null}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${id}-month`}>
                  <T>
                    Limit a month (<Var>{currency}</Var>)
                  </T>
                </Label>
                <Input
                  id={`${id}-month`}
                  size="sm"
                  inputMode="decimal"
                  value={perMonth}
                  onChange={(event) => setPerMonth(event.target.value.trim())}
                  aria-invalid={month === null}
                />
              </div>
            </div>
            <p className="text-muted-foreground">
              {ownGateway ? (
                <>
                  <T>
                    On your own gateway, model use counts towards the limit as well as machine time.
                  </T>{" "}
                </>
              ) : null}
              <T>At a limit the workspace is saved and its disk is kept.</T>
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => confirmCloud(null)}>
            <T>Cancel</T>
          </Button>
          <Button
            disabled={day === null || month === null}
            onClick={() => {
              if (day !== null && month !== null) confirmCloud({ perDay: day, perMonth: month });
            }}
          >
            <T>Use Cloud</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
