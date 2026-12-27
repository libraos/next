import type { AgentdFolderSync } from "@t3tools/contracts/agentdFolderSync";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { T, useGT } from "gt-react";
import { FolderClockIcon } from "lucide-react";
import { useEffect } from "react";
import { create } from "zustand";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  type ComposerThreadTarget,
  composerDraftHasUserContent,
  composerTargetKey,
  useComposerDraftStore,
} from "../../composerDraftStore";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { watchComposerSendEdits } from "../chat/preparingComposerImages";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { isInDoubt, maySendTo } from "./cloudAccounts";
import { cloudMachinesAtom } from "./cloudMachines";
import {
  dictatedSend,
  type ModelSelections,
  type QueuedSendEnd,
  type SendsTo,
  watchQueuedSend,
} from "./cloudWake";
import { FolderNoticeAction, useFolderBehindText } from "./FolderSyncLines";
import {
  bringFolderUpToDate,
  folderProblem,
  foldersKnown,
  foldersSettled,
  readFolderOfCopy,
  useFolderOfCopy,
} from "./folderSync";

/** A Send in a folder's copy: held while the person's own changes go there first. */
type HeldSend =
  /** `slow`: long enough to say so. */
  | { readonly state: "checking"; readonly slow: boolean }
  | { readonly state: "ready" }
  /** They couldn't all go, so the person decides. `error`: the server didn't say more. */
  | { readonly state: "asks"; readonly folder: AgentdFolderSync; readonly error: string | null };

const useFolderSendStore = create<{ readonly held: Readonly<Record<string, HeldSend>> }>(() => ({
  held: {},
}));
const watching = new Map<string, () => QueuedSendEnd>();
/** How each held Send was made (in the background, to the queue), to go out the same way. */
const heldArgs = new Map<string, unknown>();

/** The composers on screen: only one of these can send what it holds. */
const shown = new Map<string, number>();

function setHeld(key: string, send: HeldSend | null) {
  useFolderSendStore.setState(({ held }) => {
    const { [key]: _previous, ...rest } = held;
    return { held: send === null ? rest : { ...rest, [key]: send } };
  });
}

function dropHeldSend(key: string) {
  watching.get(key)?.();
  watching.delete(key);
  setHeld(key, null);
}

// Most take less: a line that comes and goes with every message would only distract.
const SLOW_MS = 700;

async function bringUpToDate(copy: ScopedProjectRef): Promise<HeldSend> {
  const engine = appAtomRegistry.get(primaryEnvironmentIdAtom);
  await foldersSettled();
  const folder = readFolderOfCopy(copy);
  if (engine === null || folder === null) return { state: "ready" };
  try {
    const answer = await bringFolderUpToDate(engine, folder.folderId);
    return answer.ready
      ? { state: "ready" }
      : { state: "asks", folder: answer.folder, error: null };
  } catch (cause) {
    return { state: "asks", folder, error: folderProblem(cause) };
  }
}

function holdSend(
  target: ComposerThreadTarget,
  selections: ModelSelections,
  sendsTo: SendsTo,
  copy: ScopedProjectRef,
  /** Sends it as it was made, once the person is in another chat; null when that isn't possible. */
  sendAway: (() => void) | null,
): boolean {
  if (!composerDraftHasUserContent(useComposerDraftStore.getState().getComposerDraft(target)))
    return false;
  const key = composerTargetKey(target);
  dropHeldSend(key);
  const finishEdits = watchComposerSendEdits(target);
  const finishWatching = watchQueuedSend(target, selections, sendsTo, () => dropHeldSend(key));
  const finish = () => {
    finishEdits();
    return finishWatching();
  };
  watching.set(key, finish);
  setHeld(key, { state: "checking", slow: false });
  const slow = window.setTimeout(() => setHeld(key, { state: "checking", slow: true }), SLOW_MS);
  const stop = useFolderSendStore.subscribe(({ held }) => {
    if (watching.get(key) === finish && held[key]?.state === "checking") return;
    window.clearTimeout(slow);
    stop();
  });
  void bringUpToDate(copy).then(async (send) => {
    // It can take minutes, and another account can be signed in by then (core#2181).
    const may = await maySendTo(copy.environmentId);
    if (watching.get(key) !== finish) return;
    if (!may) return dropHeldSend(key);
    if (send.state !== "ready" || shown.has(key) || sendAway === null) return setHeld(key, send);
    const unedited = finishEdits() === "ready";
    dropHeldSend(key);
    if (unedited) sendAway();
  });
  return true;
}

/**
 * Before each message in a chat of a folder's copy, the folder's own changes go there, so the
 * agent never works on an old version. When they can't, the message stays in the box and the
 * person decides. `working`: an agent is at work in this chat, and the turn's end does it.
 */
export function useFolderOnSend<Args>(input: {
  /** This computer's server, which keeps the folder. */
  readonly engine: EnvironmentId | null;
  readonly project: ScopedProjectRef | null;
  readonly draftTarget: ComposerThreadTarget;
  readonly selections: ModelSelections;
  readonly sendsTo: SendsTo;
  readonly working: boolean;
  readonly ready: boolean;
  readonly send: (args: Args | undefined) => void;
  /** What sends the message as it is now, also after the person left this chat. */
  readonly captureSend: (args: Args | undefined) => (() => void) | null;
  readonly changed: (end: Exclude<QueuedSendEnd, "ready">) => void;
}): {
  readonly intercept: (args?: Args) => boolean;
  readonly bannerItem: ComposerBannerStackItem | null;
} {
  const { project, draftTarget, selections, sendsTo, working, ready, send, changed } = input;
  const { captureSend } = input;
  const gt = useGT();
  const behindText = useFolderBehindText();
  const key = composerTargetKey(draftTarget);
  const held = useFolderSendStore((state) => state.held[key]);
  const folder = useFolderOfCopy(project);
  const go = held?.state === "ready";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sends the held draft once the folder is up to date in its copy and the composer can send
  useEffect(() => {
    if (!go || !ready) return;
    const end = watching.get(key)?.() ?? "edited";
    watching.delete(key);
    setHeld(key, null);
    // Only this hook writes it, for the same composer.
    if (end === "ready") send(heldArgs.get(key) as Args | undefined);
    else changed(end);
  }, [changed, go, key, ready, send]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the held Sends, which outlive this view, whether their composer is on screen
  useEffect(() => {
    shown.set(key, (shown.get(key) ?? 0) + 1);
    return () => {
      const left = (shown.get(key) ?? 1) - 1;
      if (left === 0) shown.delete(key);
      else shown.set(key, left);
    };
  }, [key]);

  const intercept = (args?: Args) => {
    if (held?.state === "checking" || go) return true;
    if (project === null || working) return false;
    const copy =
      readFolderOfCopy(project) !== null ||
      (!foldersKnown() && appAtomRegistry.get(cloudMachinesAtom).has(project.environmentId));
    if (!copy) return false;
    heldArgs.set(key, args);
    return holdSend(draftTarget, selections, sendsTo, project, captureSend(args));
  };
  const sendNow = () => {
    const args = heldArgs.get(key) as Args | undefined;
    dropHeldSend(key);
    if (project === null || !isInDoubt(project.environmentId)) return send(args);
    // Another account signed in while this waited for the person (core#2181).
    const sendAway = captureSend(args);
    if (sendAway !== null) dictatedSend(draftTarget, project.environmentId, sendAway)();
  };
  const sendAnyway = (
    <Button
      size="xs"
      variant="outline"
      disabled={!ready}
      onPointerDown={(event) => event.preventDefault()}
      onClick={sendNow}
    >
      <T>Send anyway</T>
    </Button>
  );
  if (held === undefined || go || (held.state === "checking" && !held.slow))
    return { intercept, bannerItem: null };
  if (held.state === "checking")
    return {
      intercept,
      bannerItem: {
        id: "folder-on-send",
        variant: "info",
        icon: <Spinner size="xs" aria-hidden="true" />,
        title: <span aria-live="polite">{gt`Taking your latest files to Cloud…`}</span>,
        actions: sendAnyway,
      },
    };
  // The state goes on while the message waits: a file closed meanwhile is no reason any more.
  const now = folder ?? held.folder;
  return {
    intercept,
    bannerItem: {
      id: "folder-on-send",
      variant: "warning",
      icon: <FolderClockIcon className="size-4" aria-hidden="true" />,
      title: (
        <span aria-live="polite">
          {gt`Not sent yet: Cloud may have older files than ${{ name: now.name }}`}
        </span>
      ),
      description: held.error ?? behindText(held.folder),
      actions: (
        <>
          {sendAnyway}
          <FolderNoticeAction engine={input.engine} folder={now} onlyFixes />
          <Button
            size="xs"
            variant="outline"
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const args = heldArgs.get(key) as Args | undefined;
              if (project !== null)
                holdSend(draftTarget, selections, sendsTo, project, captureSend(args));
            }}
          >
            <T>Try again</T>
          </Button>
        </>
      ),
      dismissLabel: gt`Dismiss`,
      onDismiss: () => dropHeldSend(key),
    },
  };
}
