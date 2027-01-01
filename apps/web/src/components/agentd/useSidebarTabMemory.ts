import { useRouter } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import { followRouteTab, lastSessionsPage, type SidebarTab } from "../../sidebarTabStore";
import { useSidebar } from "../ui/sidebar";
import { useOpenSessionsPage, useOpenSettledMachine } from "./CodeSidebar";

/**
 * Gives each sidebar tab its own search text and scroll position on top of the sidebar's
 * single query state, and selects Code when the sessions page opens. Returns a function that goes
 * back to the sessions page Code was left on, or returns false when there is none to go back to.
 */
export function useSidebarTabMemory(input: {
  tab: SidebarTab;
  query: string;
  setQuery: (query: string) => void;
  contentRef: RefObject<HTMLElement | null>;
  onSessionsPage: boolean;
  projectGroups: ReadonlyArray<{ readonly projectKey: string }>;
}) {
  const { tab, contentRef } = input;
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  // The address changes before the page does; until then the open thread still decides the tab.
  const addressPage = useOpenSessionsPage();
  const openPage = input.onSessionsPage ? addressPage : null;
  const openMachine = useOpenSettledMachine();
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
    if (openPage === null) return;
    followRouteTab(`code:sessions:${openPage}:${openMachine ?? ""}`, "code", {
      project: openPage || undefined,
      machine: openMachine,
    });
  }, [openMachine, openPage]);

  return (): boolean => {
    // Read from the router: a click can come while the next page is still loading.
    if (router.state.location.pathname === "/sessions") return true;
    const page = lastSessionsPage();
    if (page === null) return false;
    const { project, machine } = page;
    // The project may be gone, or grouped under another key, since the page was open.
    if (
      project !== undefined &&
      !input.projectGroups.some(({ projectKey }) => projectKey === project)
    ) {
      return false;
    }
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/sessions",
      search:
        project === undefined
          ? { view: "inbox" }
          : { view: "history", project, ...(machine ? { machine } : {}) },
    });
    return true;
  };
}
