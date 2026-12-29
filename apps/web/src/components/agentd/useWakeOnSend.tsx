import { msg, T, useGT } from "gt-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CircleAlertIcon, CloudIcon } from "lucide-react";
import { useEffect } from "react";

import { m } from "~/i18n/messages";
import { type ComposerThreadTarget, composerTargetKey } from "../../composerDraftStore";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { useReasonText } from "./amounts";
import { isInDoubt, type MachineInDoubt, useKeptApart } from "./cloudAccounts";
import { useRunOnTarget } from "./cloudRun";
import {
  type CloudMachine,
  clearWakeError,
  dropQueuedSend,
  finishQueuedSend,
  isSavedMachine,
  type ModelSelections,
  type QueuedSendEnd,
  queueSend,
  reconnect,
  replacesUnavailableBanner,
  retryCloudMachine,
  type SendsTo,
  useCloudWakeStore,
  wakeCloudMachine,
} from "./cloudWake";
import { useCompanyCloud } from "./companyCloud";
import {
  CompanySignInButtons,
  CompanySignInDescription,
  CompanySignInTitle,
} from "./CompanySignIn";
import { libraosWorkspace } from "./libraosAccount.logic";
import { ApproveWorkspaceSignIn } from "./useRunOnSend";

/**
 * A thread whose machine is a saved Cloud workspace: its own banner, with Wake, in place of the
 * reconnecting one, and a Send that wakes the workspace and goes out once it is back. `ready`
 * says the composer can send now; `changed`, why a queued Send did not go out. On a machine of
 * another account (core#2181) nothing is sent, and its banner says which one to sign in to.
 */
export function useWakeOnSend(input: {
  /** The thread's machine, offline or not. */
  readonly environmentId: EnvironmentId | null;
  readonly machine: CloudMachine | null;
  readonly draftTarget: ComposerThreadTarget;
  readonly selections: ModelSelections;
  readonly sendsTo: SendsTo;
  readonly ready: boolean;
  readonly send: () => void;
  readonly changed: (end: Exclude<QueuedSendEnd, "ready">) => void;
}): {
  /** Send wakes the machine, so the composer keeps Send on while it is offline. */
  readonly sendWakes: boolean;
  readonly intercept: () => boolean;
  readonly bannerItem: ComposerBannerStackItem | null;
} {
  const { environmentId, machine, draftTarget, selections, sendsTo, ready, send, changed } = input;
  const gt = useGT();
  const reasonText = useReasonText();
  const key = composerTargetKey(draftTarget);
  const queued = useCloudWakeStore((state) => state.queued[key]);
  const wake = useCloudWakeStore((state) =>
    machine === null ? undefined : state.wakes[machine.environmentId],
  );
  const back = queued?.back === true;
  const keptApart = useKeptApart(environmentId);
  const signsIn = useCompanyCloud(keptApart?.theirs === true).state === "signIn";
  // A new chat for Cloud, or another machine, only stands on that one until it is sent.
  const goesElsewhere =
    useRunOnTarget(typeof draftTarget === "string" ? draftTarget : null).sendsTo !== undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the queued draft once its machine answers again and the composer can send
  useEffect(() => {
    if (!back || !ready) return;
    const end = finishQueuedSend(key);
    if (end === "ready") send();
    else changed(end);
  }, [back, changed, key, ready, send]);

  const saved = isSavedMachine(machine);
  const intercept = () => {
    if (queued !== undefined) return true;
    if (environmentId === null || !(saved || isInDoubt(environmentId))) return false;
    return queueSend(draftTarget, selections, sendsTo, environmentId, saved ? machine : null);
  };
  if (keptApart !== null)
    return {
      sendWakes: goesElsewhere,
      intercept,
      bannerItem: goesElsewhere
        ? null
        : {
            id: `environment-other-account:${environmentId}`,
            variant: signsIn ? "info" : "warning",
            group: "environment",
            icon: <CloudIcon className="size-4" aria-hidden="true" />,
            title: (
              <span aria-live="polite">
                {signsIn ? <CompanySignInTitle waits="move" /> : keptApartTitle(keptApart, gt)}
              </span>
            ),
            description: signsIn ? (
              <CompanySignInDescription waits="move" />
            ) : (
              keptApartReason(keptApart, gt)
            ),
            ...(signsIn ? { actions: <CompanySignInButtons /> } : {}),
          },
    };
  if (!replacesUnavailableBanner(machine, wake))
    return { sendWakes: false, intercept, bannerItem: null };
  const id = `environment-saved:${machine.environmentId}`;
  const waking = (wake !== undefined && wake.error === null) || machine.state === "waking";
  if (waking)
    return {
      sendWakes: saved,
      intercept,
      bannerItem: {
        id,
        variant: "info",
        group: "environment",
        icon: <Spinner size="xs" aria-hidden="true" />,
        title: <span aria-live="polite">{wake?.connects ? gt`Reconnecting…` : gt`Waking…`}</span>,
        description:
          wake?.userCode !== undefined ? (
            <ApproveWorkspaceSignIn userCode={wake.userCode} />
          ) : queued !== undefined ? (
            gt`Your message is queued and sends once your workspace is back.`
          ) : (
            gt`Your files are kept.`
          ),
        ...(queued !== undefined
          ? {
              actions: (
                <Button
                  size="xs"
                  variant="ghost"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => dropQueuedSend(key)}
                >
                  <T>Cancel</T>
                </Button>
              ),
            }
          : {}),
      },
    };
  const wakeButton = (
    <Button
      size="xs"
      variant="outline"
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => void wakeCloudMachine(machine)}
    >
      <T>Wake</T>
    </Button>
  );
  if (wake?.error != null && wake.connects)
    return {
      sendWakes: saved,
      intercept,
      bannerItem: {
        id,
        variant: "error",
        group: "environment",
        icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
        title: gt`Could not reconnect environment`,
        description: reasonText(wake.error),
        actions: (
          <Button
            size="xs"
            variant="outline"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              void reconnect(machine.environmentId);
              void retryCloudMachine(machine);
            }}
          >
            <T>Reconnect</T>
          </Button>
        ),
        dismissLabel: gt`Dismiss`,
        onDismiss: () => clearWakeError(machine.environmentId),
      },
    };
  if (wake?.error != null)
    return {
      sendWakes: saved,
      intercept,
      bannerItem: {
        id,
        variant: "error",
        group: "environment",
        icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
        title: gt`Couldn’t wake your cloud workspace`,
        description: `${reasonText(wake.error)} ${gt`Nothing was sent. Choose Wake, then press Send again once your workspace is back.`}`,
        actions: wakeButton,
        dismissLabel: gt`Dismiss`,
        onDismiss: () => clearWakeError(machine.environmentId),
      },
    };
  return {
    sendWakes: saved,
    intercept,
    bannerItem: {
      id,
      variant: "info",
      group: "environment",
      icon: <CloudIcon className="size-4" aria-hidden="true" />,
      title:
        machine.state === "saved_at_limit" ? gt`Saved at its spending limit` : gt`Saved while idle`,
      description: gt`Your files are kept. Send a message or Wake to continue.`,
      actions: wakeButton,
    },
  };
}

const COULD_NOT_CHECK = msg(
  "LibraOS Engine couldn’t check which cloud workspaces are yours, so none was opened or used. Try again in a moment.",
);

const keptApartTitle = ({ account, theirs }: MachineInDoubt, gt: ReturnType<typeof useGT>) =>
  theirs
    ? gt`Your cloud workspace isn’t ready yet`
    : account === null
      ? gt`This chat’s cloud workspace can’t be used from here now`
      : gt`This chat is in another account’s cloud workspace`;

// One line above the message box: whom to sign in as comes first, as the rest can be cut off.
function keptApartReason(
  { known, account, theirs }: MachineInDoubt,
  gt: ReturnType<typeof useGT>,
): string {
  if (theirs) return gt`It connects again once LibraOS Engine is set up for your account.`;
  if (account === null && !known) return m(COULD_NOT_CHECK);
  if (account === null)
    return gt`It was removed, or it belongs to someone else. Your cloud workspaces are in Settings → Workspaces.`;
  const { email } = account;
  const name = libraosWorkspace(account);
  if (email === "") return gt`Sign in to LibraOS with that account to go on with it.`;
  return name === null
    ? gt`Sign in as ${{ email }} to go on.`
    : gt`Sign in as ${{ email }} (${{ account: name }}) to go on.`;
}
