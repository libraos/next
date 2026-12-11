import { useAtomValue } from "@effect/atom-react";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef } from "react";

import { useRelayHostCommands, useRelayHostStatus } from "~/lib/relayHostState";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useManagedPolicy } from "~/state/managedPolicy";
import { Button } from "../../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { QRCodeSvg } from "../../ui/qr-code";
import { TurnOnRemoteAccess } from "./LibraosRemoteAccess";
import { PhonePairingCode } from "./PhonePairingCode";
import { RelayPlanNotice } from "./RelayPlanNotice";
import {
  phoneThreadLink,
  type RemoteControlMode,
  type RemoteControlStep,
  remoteControlStep,
} from "./remoteControl.logic";

const dialogState = Atom.make<{
  readonly threadRef: ScopedThreadRef;
  readonly mode: RemoteControlMode;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("agentd:remote-control-dialog"));

/** What `/remote-control [off|status]` opens for the thread it was typed in. */
export function openRemoteControl(threadRef: ScopedThreadRef, mode: RemoteControlMode) {
  appAtomRegistry.set(dialogState, { threadRef, mode });
}

export function RemoteControlDialogHost() {
  const opened = useAtomValue(dialogState);
  if (opened === null) return null;
  return (
    <RemoteControlDialog
      key={`${scopedThreadKey(opened.threadRef)}:${opened.mode}`}
      threadRef={opened.threadRef}
      mode={opened.mode}
      onClose={() => appAtomRegistry.set(dialogState, null)}
    />
  );
}

/**
 * Remote access for the computer this thread runs on: the same relay state and switch as
 * Settings → Phone, with the code a phone scans and a link to this thread.
 */
function RemoteControlDialog({
  threadRef,
  mode,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly mode: RemoteControlMode;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId, threadId } = threadRef;
  const query = useRelayHostStatus(environmentId);
  const { canChange, setOff } = useRelayHostCommands(environmentId);
  const policyDenial = managedCapabilityDenial(useManagedPolicy(environmentId), "remoteClients", m);
  const status = query.data;
  const step: RemoteControlStep | null =
    status == null ? null : remoteControlStep(status.relay, mode);
  const done = useRef(new Set<RemoteControlStep>());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the command switches the server's relay once its state is read, and again after a sign-in leaves it off
  useEffect(() => {
    if (!canChange || (step !== "turn-on" && step !== "turn-off") || done.current.has(step)) {
      return;
    }
    done.current.add(step);
    void setOff({ environmentId, input: { off: step === "turn-off" } });
  }, [canChange, environmentId, setOff, step]);

  const relay = status?.relay ?? null;
  const relayOn = relay !== null && !relay.off;
  const threadLink = phoneThreadLink(environmentId, threadId);
  const headline =
    relay === null
      ? gt`Remote access is off`
      : relay.online
        ? gt`Connected`
        : relay.off
          ? gt`Off`
          : relay.notAllowed || policyDenial !== undefined
            ? gt`Not allowed`
            : relay.removed
              ? gt`Removed`
              : gt`Not connected`;

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            <T>Remote control</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Reach this computer and this thread from your phone or the web. This is the same
              setting as Settings → Phone.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-4 text-sm">
            {query.error !== null && status == null ? (
              <p role="alert" className="text-destructive">
                {gt`The relay settings could not be read: ${{ error: query.error }}`}
              </p>
            ) : !query.isPending && status === null ? (
              <p className="text-muted-foreground">
                <T>This connection cannot view this computer&apos;s relay or its devices.</T>
              </p>
            ) : status == null ? (
              <p className="text-muted-foreground" aria-busy="true">
                <T>Reading the relay settings…</T>
              </p>
            ) : (
              <>
                <p role="status" data-testid="remote-control-status">
                  <span className="font-medium">{headline}</span>
                  {relay?.libraos ? <> · {gt`through LibraOS`}</> : null}
                </p>
                {policyDenial !== undefined ? (
                  <p>{policyDenial}</p>
                ) : relay?.notAllowed && relay.libraos && !relay.off ? (
                  <RelayPlanNotice />
                ) : null}
                {step === "sign-in" ? (
                  <div className="space-y-2">
                    <p>
                      <T>Sign in to LibraOS to turn on remote access for this computer.</T>
                    </p>
                    <TurnOnRemoteAccess environmentId={environmentId} onTurnedOn={query.refresh} />
                  </div>
                ) : null}
                {mode !== "status" && !canChange ? (
                  <p className="text-muted-foreground">
                    <T>This connection cannot change remote access on this computer.</T>
                  </p>
                ) : null}
                {mode === "off" || !relayOn ? null : (
                  <>
                    <PhonePairingCode
                      key={`${environmentId}:${relayOn}`}
                      environmentId={environmentId}
                    />
                    <div className="flex items-center gap-4">
                      <div className="shrink-0 rounded-lg bg-white p-2">
                        <QRCodeSvg
                          value={threadLink}
                          size={96}
                          level="M"
                          marginSize={1}
                          title={gt`Code to open this thread on your phone`}
                        />
                      </div>
                      <p className="space-y-1">
                        <span className="block">
                          <T>On a phone that already reaches this computer, open this thread:</T>
                        </span>
                        <a className="block break-all text-primary underline" href={threadLink}>
                          {threadLink}
                        </a>
                      </p>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {relay?.libraos && canChange && mode === "status" ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void setOff({ environmentId, input: { off: relayOn } })}
            >
              {relayOn ? <T>Turn off</T> : <T>Turn on</T>}
            </Button>
          ) : null}
          <Button type="button" onClick={onClose}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
