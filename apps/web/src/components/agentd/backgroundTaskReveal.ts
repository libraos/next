import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { shellPendingBackgroundTasks } from "@t3tools/client-runtime/state/thread-execution";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import { useLocation, useNavigate, useRouter, type ParsedLocation } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { create } from "zustand";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { randomUUID } from "../../lib/utils";
import {
  rightPanelHostRef,
  selectActiveRightPanel,
  useRightPanelStore,
} from "../../rightPanelStore";
import { useQuietThreadShell } from "../../state/entities";
import {
  revealThreadPopout,
  threadPopoutWindow,
  useThreadPopoutStore,
} from "../../threadPopoutStore";
import { buildThreadRouteParams, isThreadRoutePathname } from "../../threadRoutes";
import { openBackgroundTasks } from "../chat/useRightPanelActions";
import type { BackgroundTaskCardLink } from "./BackgroundTaskCard";
import {
  agentdTaskAnchor,
  agentdTaskIdFromHash,
  refusedWaits,
  type RefusedWait,
} from "./backgroundTasks.logic";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The location's reveal is a request in the store: once that is gone, its hash opens nothing. */
    agentdTaskRevealOnce?: true;
  }
}

/** A task to show in a thread's Background tasks, or the refusal its summary announced. */
type RevealTarget = { readonly id: string } | { readonly wait: RefusedWait | undefined };

interface TaskReveal {
  readonly target: RevealTarget;
  /** New per request, so asking for the same task again opens its row again. */
  readonly key: string;
  /** The window whose panel shows it. */
  readonly view: Window;
  readonly stopWatching: () => void;
}

/**
 * Requests to show a task, by thread. Each is used once: it goes when its row is shown, when the
 * person closes the panel or leaves the thread, and when the refusal it waits for is over.
 */
export const useTaskRevealStore = create<{
  readonly byThread: Readonly<Record<string, TaskReveal>>;
}>(() => ({ byThread: {} }));

function dropTaskReveal(threadKey: string, key: string) {
  const { [threadKey]: reveal, ...byThread } = useTaskRevealStore.getState().byThread;
  if (reveal?.key !== key) return;
  reveal.stopWatching();
  useTaskRevealStore.setState({ byThread });
}

const locationKey = (location: Pick<ParsedLocation, "state" | "href">) =>
  location.state.agentdTaskReveal ?? location.state.__TSR_key ?? location.href;

/** Opens Background tasks at one task, or at an announced refusal once its id is here. */
export function useOpenBackgroundTask() {
  const navigate = useNavigate();
  const { history } = useRouter();
  const view = useOwnerWindow();
  return (threadRef: ScopedThreadRef, target: RevealTarget) => {
    openBackgroundTasks(threadRef);
    // A side chat in a pop-out has no window of its own: it opens in the main one.
    const ownWindow = threadPopoutWindow(threadRef);
    const popout = view === window ? undefined : ownWindow;
    const threadKey = scopedThreadKey(threadRef);
    const key = randomUUID();
    const drop = () => dropTaskReveal(threadKey, key);
    // Watched only while the request waits, by the stores themselves: its panel may not be mounted.
    const stops = [
      useRightPanelStore.subscribe(({ byThreadKey }) => {
        const shown = selectActiveRightPanel(byThreadKey, rightPanelHostRef(threadRef));
        if (shown !== "background-tasks") drop();
      }),
      useThreadPopoutStore.subscribe(() => {
        if (threadPopoutWindow(threadRef) !== ownWindow) drop();
      }),
      history.subscribe(({ location }) => {
        // The main window's location is a pop-out's business only when it links to the same thread.
        const replaced =
          popout === undefined
            ? location.state.agentdTaskReveal !== key
            : isThreadRoutePathname(location.pathname, threadRef) &&
              agentdTaskIdFromHash(location.hash) !== null;
        if (replaced) drop();
      }),
    ];
    useTaskRevealStore.getState().byThread[threadKey]?.stopWatching();
    const reveal: TaskReveal = {
      target,
      key,
      view: popout ?? window,
      stopWatching: () => {
        for (const stop of stops) stop();
      },
    };
    useTaskRevealStore.setState((state) => ({
      byThread: { ...state.byThread, [threadKey]: reveal },
    }));
    if (popout !== undefined) {
      if (popout !== view) revealThreadPopout(threadRef);
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      hash: "id" in target ? agentdTaskAnchor(target.id) : "",
      state: { agentdTaskReveal: key, agentdTaskRevealOnce: true },
      replace: true,
    });
  };
}

/** The task of an announced refusal, null while its id is awaited, or undefined once it is over. */
function announcedTaskId(
  wait: RefusedWait | undefined,
  refusedTasks: ReadonlyArray<OrchestrationV2RefusedTask> | undefined,
  /** The summary's refusals; null while it can't tell, as during a run. */
  announced: ReadonlyArray<RefusedWait> | null,
): string | null | undefined {
  if (wait === undefined) return undefined;
  const sameReason = (refusedTasks ?? []).filter((task) => task.untrusted === wait.untrusted);
  const task = sameReason.find(({ at }) => at === wait.at);
  if (task !== undefined) return task.id;
  // The detail and the summary arrive in either order, so a detail without it can be behind. One
  // with a later refusal isn't.
  const over =
    sameReason.some(({ at }) => at > wait.at) ||
    announced?.some(({ untrusted }) => untrusted === wait.untrusted) === false;
  return over ? undefined : null;
}

/** The task this thread's Background tasks leads to, and what its card does with it. */
export function useBackgroundTaskReveal(
  threadRef: ScopedThreadRef,
  refusedTasks: ReadonlyArray<OrchestrationV2RefusedTask> | undefined,
): { readonly id: string | null; readonly link: BackgroundTaskCardLink } {
  const view = useOwnerWindow();
  const poppedOut = view !== window;
  const threadKey = scopedThreadKey(threadRef);
  // A pop-out reads the main window's location, which can lead to another thread's panel.
  const linkedId = useLocation({
    select: (location) =>
      location.state.agentdTaskRevealOnce ||
      (poppedOut && !isThreadRoutePathname(location.pathname, threadRef))
        ? null
        : agentdTaskIdFromHash(location.hash),
  });
  const linkKey = useLocation({ select: locationKey });
  const pending = useTaskRevealStore((state) => state.byThread[threadKey]);
  // The main window's request shows with the location made for it.
  const request =
    pending?.view === view && (poppedOut || pending.key === linkKey) ? pending : undefined;
  const awaited = request !== undefined && "wait" in request.target ? request.target : null;
  const roster = shellPendingBackgroundTasks(
    useQuietThreadShell(awaited === null ? null : threadRef),
  );
  const awaitedId =
    awaited === null
      ? null
      : announcedTaskId(awaited.wait, refusedTasks, roster && refusedWaits(roster));
  const requestedId =
    request !== undefined && "id" in request.target ? request.target.id : (awaitedId ?? null);
  const unmetKey = awaitedId === undefined ? request?.key : undefined;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the request from its store, outside React, once the refusal it waits for is over
  useEffect(() => {
    if (unmetKey !== undefined) dropTaskReveal(threadKey, unmetKey);
  }, [threadKey, unmetKey]);

  const [revealed, setRevealed] = useState<{
    readonly key: string;
    readonly id: string | null;
    readonly linkKey: string;
  } | null>(null);
  // The shown card keeps its highlight, also when it remounts in another section, until a later
  // request or link.
  const shown =
    revealed !== null &&
    (request === undefined || request.key === revealed.key) &&
    (revealed.linkKey === linkKey || (poppedOut && linkedId === null))
      ? revealed
      : null;
  if (shown !== null) return { id: shown.id, link: { revealKey: null, onRevealed: () => {} } };
  const key = request?.key ?? linkKey;
  const id = request === undefined ? linkedId : requestedId;
  return {
    id,
    link: {
      revealKey: key,
      onRevealed: () => {
        setRevealed({ key, id, linkKey });
        dropTaskReveal(threadKey, key);
      },
    },
  };
}
