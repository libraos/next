import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import { followRouteTab, type SidebarTab } from "../../sidebarTabStore";

/**
 * Gives each sidebar tab its own search text and scroll position on top of the sidebar's
 * single query state, and selects Code when the sessions page opens.
 */
export function useSidebarTabMemory(input: {
  tab: SidebarTab;
  query: string;
  setQuery: (query: string) => void;
  contentRef: RefObject<HTMLElement | null>;
  onSessionsPage: boolean;
}) {
  const { tab, contentRef, onSessionsPage } = input;
  const [previous, setPrevious] = useState({ tab, query: "" });
  if (previous.tab !== tab) {
    // Two tabs, so the one being left is the only query to keep.
    setPrevious({ tab, query: input.query });
    input.setQuery(previous.query);
  }

  const positions = useRef({ chat: 0, code: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the scroll offset lives in the DOM; restore the incoming tab's before paint
  useLayoutEffect(() => {
    const viewport = contentRef.current?.closest("[data-slot=scroll-area-viewport]");
    if (!viewport) return;
    const offsets = positions.current;
    viewport.scrollTop = offsets[tab];
    // Read on scroll: by cleanup the shorter incoming list has already clamped the offset.
    const save = () => {
      offsets[tab] = viewport.scrollTop;
    };
    viewport.addEventListener("scroll", save, { passive: true });
    return () => viewport.removeEventListener("scroll", save);
  }, [contentRef, tab]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sessions page also opens from links and history, which know nothing of the tab store
  useLayoutEffect(() => {
    if (onSessionsPage) followRouteTab("code:sessions", "code");
  }, [onSessionsPage]);
}
