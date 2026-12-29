import { shellPendingBackgroundTasks } from "@t3tools/client-runtime/state/thread-execution";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import type { LegendListRef } from "@legendapp/list/react";
import type { RefObject } from "react";

import { readThreadShell } from "../../state/entities";
import {
  TIMELINE_MINIMAP_TARGET_OFFSET,
  type MessagesTimelineRow,
} from "../chat/MessagesTimeline.logic";
import { newestRefusedTask, refusedWaits } from "./backgroundTasks.logic";
import { useOpenBackgroundTask } from "./backgroundTaskReveal";

/** Focusable only while it is led to, so a click on a card's text never rings it. */
function focusCard(card: HTMLElement | null | undefined) {
  if (!card) return;
  card.tabIndex = -1;
  card.addEventListener("blur", () => card.removeAttribute("tabindex"), { once: true });
  card.focus({ preventScroll: true });
}

/**
 * Details of a wait on tasks refused at start, for one reason or (undefined) any: scrolls to the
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
  return (untrusted?: boolean) => {
    if (threadRef === null) return;
    const waiting = (refusedTasks ?? []).filter(
      (task) => untrusted === undefined || task.untrusted === untrusted,
    );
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
    const newest = newestRefusedTask(waiting);
    if (newest !== undefined) return openBackgroundTask(threadRef, { id: newest.id });
    // The summary can announce a refusal before the thread's detail names its task.
    const announced = refusedWaits(shellPendingBackgroundTasks(readThreadShell(threadRef)) ?? []);
    openBackgroundTask(threadRef, { wait: newestRefusedTask(announced, untrusted) });
  };
}
