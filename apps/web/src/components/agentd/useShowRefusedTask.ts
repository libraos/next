import { shellPendingBackgroundTasks } from "@t3tools/client-runtime/state/thread-execution";
import type { ThreadStructure } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import type { RefusedTaskWaitKind } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import type { LegendListRef } from "@legendapp/list/react";
import type { RefObject } from "react";

import { readThreadShell, useThreadStructureValue } from "../../state/entities";
import {
  TIMELINE_MINIMAP_TARGET_OFFSET,
  type MessagesTimelineRow,
} from "../chat/MessagesTimeline.logic";
import { newestWait, refusedWaits, waitingTasks } from "./backgroundTasks.logic";
import { useOpenBackgroundTask } from "./backgroundTaskReveal";

const selectTaskWaits = (structure: ThreadStructure | null) => structure?.thread.agentdTaskWaits;

/** Focusable only while it is led to, so a click on a card's text never rings it. */
function focusCard(card: HTMLElement | null | undefined) {
  if (!card) return;
  card.tabIndex = -1;
  card.addEventListener("blur", () => card.removeAttribute("tabindex"), { once: true });
  card.focus({ preventScroll: true });
}

/**
 * Details of a wait on handed-off tasks, for one kind of wait or (undefined) any: scrolls to the
 * last loaded card of one and focuses it, or opens the newest in Background tasks when the loaded
 * timeline has no card for any of them.
 */
export function useShowRefusedTask(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly refusedTasks: ReadonlyArray<OrchestrationV2RefusedTask> | undefined;
  readonly listRef: RefObject<LegendListRef | null>;
  /** Stops the timeline following its end, which would scroll it back. */
  readonly releaseFollow: () => void;
}) {
  const openBackgroundTask = useOpenBackgroundTask();
  const { threadRef, refusedTasks, listRef, releaseFollow } = input;
  const taskWaits = useThreadStructureValue(threadRef, selectTaskWaits);
  return (kind?: RefusedTaskWaitKind) => {
    if (threadRef === null) return;
    const waiting = waitingTasks([...(refusedTasks ?? []), ...(taskWaits ?? [])], kind);
    const list = listRef.current;
    const rows = (list?.getState().data ?? []) as ReadonlyArray<MessagesTimelineRow>;
    const index = rows.findLastIndex(
      (row) => row.kind === "agentd-task" && waiting.some((task) => task.id === row.offer.id),
    );
    const row = rows[index];
    if (list && row?.kind === "agentd-task") {
      const { id } = row.offer;
      releaseFollow();
      void list
        .scrollToIndex({
          index,
          animated: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          viewOffset: TIMELINE_MINIMAP_TARGET_OFFSET,
        })
        .then(() =>
          focusCard(
            list
              .getScrollableNode()
              ?.querySelector<HTMLElement>(`[data-agentd-task="${CSS.escape(id)}"]`),
          ),
        );
      return;
    }
    const newest = newestWait(waiting);
    if (newest !== undefined) return openBackgroundTask(threadRef, { id: newest.id });
    // The summary can announce a wait before the thread's detail names its task.
    const announced = refusedWaits(shellPendingBackgroundTasks(readThreadShell(threadRef)) ?? []);
    openBackgroundTask(threadRef, {
      wait: newestWait(announced.filter((wait) => kind === undefined || wait.kind === kind)),
    });
  };
}
