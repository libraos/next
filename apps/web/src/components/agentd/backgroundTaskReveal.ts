import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import { useLocation, useNavigate, useRouter, type ParsedLocation } from "@tanstack/react-router";
import { create } from "zustand";

import { useOwnerWindow } from "../../lib/ownerWindow";
import { randomUUID } from "../../lib/utils";
import { revealThreadPopout, threadPopoutWindow } from "../../threadPopoutStore";
import { buildThreadRouteParams, isThreadRoutePathname } from "../../threadRoutes";
import { openBackgroundTasks } from "../chat/useRightPanelActions";
import { agentdTaskAnchor, agentdTaskIdFromHash, newestRefusedTask } from "./backgroundTasks.logic";

/** A task to show in a thread's Background tasks, or its newest refused one once that is known. */
type RevealTarget = { readonly id: string } | { readonly untrusted: boolean | undefined };

interface TaskReveal {
  readonly target: RevealTarget;
  /** New per request, so asking for the same task again opens its row again. */
  readonly key: string;
  /** The window whose panel shows it, by name: each pop-out has its own. */
  readonly view: string;
  /** The main window's location key it belongs to; a later link to the thread replaces it. */
  readonly location: string;
}

/**
 * Reveals by thread, for what a location can't name: a pop-out leaves the main window's URL alone,
 * and a refused task's id can arrive after its wait.
 */
const useTaskRevealStore = create<{ readonly byThread: Readonly<Record<string, TaskReveal>> }>(
  () => ({ byThread: {} }),
);

const locationKey = (location: Pick<ParsedLocation, "state" | "href">) =>
  location.state.agentdTaskReveal ?? location.state.__TSR_key ?? location.href;

/** Opens Background tasks at one task, or at the newest refused one when its id isn't here yet. */
export function useOpenBackgroundTask() {
  const navigate = useNavigate();
  const router = useRouter();
  const view = useOwnerWindow();
  return (threadRef: ScopedThreadRef, target: RevealTarget) => {
    openBackgroundTasks(threadRef);
    // A side chat in a pop-out has no window of its own: it opens in the main one.
    const popout = view === window ? undefined : threadPopoutWindow(threadRef);
    const key = randomUUID();
    if (popout !== undefined || !("id" in target)) {
      const reveal: TaskReveal = {
        target,
        key,
        view: (popout ?? window).name,
        location: popout === undefined ? key : locationKey(router.state.location),
      };
      useTaskRevealStore.setState((state) => ({
        byThread: { ...state.byThread, [scopedThreadKey(threadRef)]: reveal },
      }));
    }
    if (popout !== undefined) {
      if (popout !== view) revealThreadPopout(threadRef);
      return;
    }
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      hash: "id" in target ? agentdTaskAnchor(target.id) : "",
      state: { agentdTaskReveal: key },
      replace: true,
    });
  };
}

/** The task this thread's Background tasks leads to, and the key of the request that asked. */
export function useBackgroundTaskReveal(
  threadRef: ScopedThreadRef,
  refusedTasks: ReadonlyArray<OrchestrationV2RefusedTask> | undefined,
): { readonly id: string | null; readonly key: string } {
  const view = useOwnerWindow();
  const poppedOut = view !== window;
  // A pop-out reads the main window's location, which can lead to another thread's panel.
  const linkedId = useLocation({
    select: (location) =>
      poppedOut && !isThreadRoutePathname(location.pathname, threadRef)
        ? null
        : agentdTaskIdFromHash(location.hash),
  });
  const linkKey = useLocation({ select: locationKey });
  const reveal = useTaskRevealStore((state) => state.byThread[scopedThreadKey(threadRef)]);
  if (
    reveal !== undefined &&
    reveal.view === view.name &&
    (reveal.location === linkKey || (poppedOut && linkedId === null))
  ) {
    const { target, key } = reveal;
    const id =
      "id" in target ? target.id : (newestRefusedTask(refusedTasks, target.untrusted)?.id ?? null);
    return { id, key };
  }
  return { id: linkedId, key: linkKey };
}
