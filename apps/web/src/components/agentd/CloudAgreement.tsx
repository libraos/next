import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdEula } from "../../lib/agentdState";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { AgreementView } from "./AgreementView";

/** The agreement Cloud's steps wait for; only the click here accepts it. */
export function CloudAgreement({
  engine,
  onAccept,
  onClose,
}: {
  readonly engine: EnvironmentId;
  /** False when the acceptance of this text wasn't recorded. */
  readonly onAccept: (sha256: string) => Promise<boolean>;
  readonly onClose: () => void;
}) {
  const agreement = useAgentdEula(engine);
  const allowed = useAtomValue(agentdEnvironment.acceptEula.permissionAtom(engine));
  const [accepting, setAccepting] = useState<"no" | "running" | "failed">("no");
  const running = accepting === "running";
  // An empty text is no agreement anyone read, though it comes with a digest.
  const sha256 = agreement.data?.text.trim() ? agreement.data.sha256 : undefined;
  const unread = agreement.error !== null || (agreement.data !== null && sha256 === undefined);

  const accept = async (shown: string) => {
    setAccepting("running");
    if (await onAccept(shown)) return;
    // An Engine updated meanwhile refuses the older text: its new one is what to read then.
    agreement.refresh();
    setAccepting("failed");
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !running) onClose();
      }}
    >
      <DialogPopup showCloseButton={!running} className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Accept the LibraOS Engine agreement to use Cloud</T>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-2">
            <AgreementView
              text={agreement.data?.text}
              problem={unread ? <T>Couldn’t read the agreement from LibraOS Engine.</T> : null}
            />
            {accepting === "failed" ? (
              <p role="alert" className="text-destructive text-sm">
                <T>
                  Your acceptance couldn’t be saved on this computer. Check the agreement above,
                  then try again.
                </T>
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={running} onClick={onClose}>
            <T>Not now</T>
          </Button>
          {unread ? (
            <Button type="button" onClick={agreement.refresh}>
              <T>Try again</T>
            </Button>
          ) : (
            <Button
              type="button"
              disabled={running || !allowed || sha256 === undefined}
              onClick={() => {
                if (sha256 !== undefined) void accept(sha256);
              }}
            >
              <T>Accept and continue</T>
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
