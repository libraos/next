import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ModelSelection } from "@t3tools/contracts";
import { CircleAlertIcon } from "lucide-react";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef } from "react";

import type { DraftId } from "../../composerDraftStore";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { type CloudRunProgress, finishRunOn, startRunOn, useRunOnStore } from "./cloudRun";

const NONE = undefined;

/**
 * Sending a draft whose Run on is Cloud, or a machine without the project, first gets that ready,
 * with a progress line in the composer; the draft then goes out as usual. `ready` says the
 * composer can send now; `send` sends the draft as it stands; `changed` says it was edited or
 * moved meanwhile and waits for another Send.
 */
export function useRunOnSend(input: {
  readonly draftId: DraftId | null;
  readonly project: EnvironmentProject | null;
  readonly ready: boolean;
  readonly send: () => void;
  readonly changed: () => void;
}): {
  /** Takes the Send when a target must get ready first; `selection` is the model it sends with. */
  readonly intercept: (selection: ModelSelection | null) => boolean;
  readonly bannerItem: ComposerBannerStackItem | null;
} {
  const { draftId, project, ready, send, changed } = input;
  const gt = useGT();
  const engine = usePrimaryEnvironmentId();
  const pending = useRunOnStore((state) => (draftId === null ? NONE : state.targets[draftId]));
  const progress = useRunOnStore((state) => (draftId === null ? NONE : state.progress[draftId]));
  const resend = useRunOnStore((state) => state.resend);
  const sending = draftId !== null && resend === draftId;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the held draft once it points at the machine that now has the project and the composer can send
  useEffect(() => {
    if (draftId === null || !sending || !ready) return;
    if (finishRunOn(draftId)) send();
    else changed();
  }, [changed, draftId, ready, send, sending]);

  // The model of the Send that started the steps; Retry runs them again with it.
  const selectionRef = useRef<ModelSelection | null>(null);
  const start = () => {
    if (draftId !== null && project !== null)
      void startRunOn({ draftId, engine, source: project, selection: selectionRef.current });
  };
  const intercept = (selection: ModelSelection | null) => {
    if (draftId === null || project === null) return false;
    if (progress !== undefined && progress.error === undefined) return true;
    if (pending === undefined) return false;
    selectionRef.current = selection;
    start();
    return true;
  };

  if (draftId === null || progress === undefined) return { intercept, bannerItem: null };
  const failed = progress.error !== undefined;
  return {
    intercept,
    bannerItem: {
      id: "run-on-progress",
      variant: failed ? "error" : "info",
      icon: failed ? (
        <CircleAlertIcon className="size-4" aria-hidden="true" />
      ) : (
        <Spinner size="xs" aria-hidden="true" />
      ),
      title: <span aria-live="polite">{stepTitle(progress, pending?.kind === "cloud", gt)}</span>,
      ...(failed
        ? { description: progress.error }
        : progress.userCode
          ? {
              description: (
                <T>
                  Approve the workspace’s sign-in in your browser. Check that it shows{" "}
                  <span className="font-mono">
                    <Var>{progress.userCode}</Var>
                  </span>
                  .
                </T>
              ),
            }
          : {}),
      ...(failed
        ? {
            actions: (
              <Button
                size="xs"
                variant="outline"
                onPointerDown={(event) => event.preventDefault()}
                onClick={start}
              >
                <T>Retry</T>
              </Button>
            ),
          }
        : {}),
    },
  };
}

function stepTitle(
  progress: CloudRunProgress,
  cloud: boolean,
  gt: ReturnType<typeof useGT>,
): string {
  if (progress.error !== undefined)
    return cloud
      ? gt`Couldn’t start the thread in your cloud workspace`
      : gt`Couldn’t add the project to that machine`;
  switch (progress.step) {
    case "workspace":
      return gt`Starting your cloud workspace…`;
    case "open":
      return gt`Opening a cloud workspace for you…`;
    case "wake":
      return gt`Waking your cloud workspace…`;
    case "connect":
      return gt`Connecting your cloud workspace…`;
    case "approve":
      return gt`Waiting for you to approve the workspace’s sign-in…`;
    case "project":
      return gt`Getting the project ready there…`;
    case "send":
      return gt`Sending…`;
  }
}
