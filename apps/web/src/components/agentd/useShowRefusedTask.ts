import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2RefusedTask } from "@t3tools/contracts/orchestrationV2";
import type { LegendListRef } from "@legendapp/list/react";
import { useNavigate } from "@tanstack/react-router";
import type { RefObject } from "react";

import { buildThreadRouteParams } from "../../threadRoutes";
import {
  TIMELINE_MINIMAP_TARGET_OFFSET,
  type MessagesTimelineRow,
} from "../chat/MessagesTimeline.logic";
import { openBackgroundTasks } from "../chat/useRightPanelActions";
import { agentdTaskLink } from "./backgroundTasks.logic";

/** Focusable only while it is led to, so a click on a card's text never rings it. */
function focusCard(card: HTMLElement | null | undefined) {
  if (!card) return;
  card.tabIndex = -1;
  card.addEventListener("blur", () => card.removeAttribute("tabindex"), { once: true });
  card.focus({ preventScroll: true });
}

/**
 * Details of a wait on tasks refused at start: scrolls to the newest one's card and focuses it, or
 * opens that task in Background tasks when the loaded timeline has no card for any of them.
 */
export function useShowRefusedTask(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly refusedTasks: ReadonlyArray<OrchestrationV2RefusedTask> | undefined;
  readonly listRef: RefObject<LegendListRef | null>;
  /** Stops the timeline following its end, which would scroll it back. */
  readonly releaseFollow: () => void;
}) {
  const navigate = useNavigate();
  const { threadRef, refusedTasks, listRef, releaseFollow } = input;
  return (untrusted: boolean) => {
    if (threadRef === null) return;
    const waiting = (refusedTasks ?? []).filter((task) => task.untrusted === untrusted);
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
    openBackgroundTasks(threadRef);
    const newest = waiting.toSorted((left, right) => right.at.localeCompare(left.at))[0];
    if (newest === undefined) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
      ...agentdTaskLink(newest.id),
      replace: true,
    });
  };
}
