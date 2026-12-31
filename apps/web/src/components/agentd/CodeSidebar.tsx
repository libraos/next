import {
  filterVisibleThreadListThreads,
  sessionSummary,
} from "@t3tools/client-runtime/state/thread-list";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CheckCircle2Icon, HistoryIcon, InboxIcon, PlusIcon } from "lucide-react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";

type SummaryInput = Parameters<typeof sessionSummary>;

/** What the Code tab adds to the sidebar; null on the Chat tab. */
export function useCodeSidebar(input: {
  enabled: boolean;
  threads: SummaryInput[0];
  delegatedUnderParent: ReadonlySet<string>;
  olderSettled: SummaryInput[1];
  now: string;
}) {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const openSessions = useStableCallback((view: "inbox" | "history", project?: string) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/sessions",
      search: { view, ...(project === undefined ? {} : { project }) },
    });
  });
  const openSettled = useStableCallback((group: SidebarProjectSnapshot) =>
    openSessions("history", group.projectKey),
  );
  if (!input.enabled) return null;
  const summary = sessionSummary(
    filterVisibleThreadListThreads(input.threads, {
      delegatedUnderParent: input.delegatedUnderParent,
    }),
    input.olderSettled,
    input.now,
  );
  return {
    attention: summary.attention,
    settledCount: (group: SidebarProjectSnapshot) => summary.settledCount(group.memberProjectRefs),
    openSessions,
    openSettled,
  };
}

export function CodeSidebarActions(props: {
  attention: number;
  onOpen: (view: "history" | "inbox") => void;
  onAdd: () => void;
}) {
  const gt = useGT();
  const current = useRouterState({
    select: (state) =>
      state.location.pathname === "/sessions" ? (state.location.search.view ?? "inbox") : null,
  });
  return (
    <div className="mt-1 flex flex-col gap-0.5 px-2">
      {(["inbox", "history"] as const).map((view) => (
        <button
          key={view}
          type="button"
          aria-current={current === view ? "page" : undefined}
          className="flex h-8 cursor-pointer items-center gap-2 rounded-(--control-radius) px-2 text-sm font-medium hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-sidebar-row-selected"
          onClick={() => props.onOpen(view)}
        >
          {view === "inbox" ? <InboxIcon className="size-4" /> : <HistoryIcon className="size-4" />}
          {view === "inbox" ? gt`Inbox` : gt`Session history`}
          {view === "inbox" && props.attention > 0 ? (
            <span className="ml-auto rounded-md bg-warning/10 px-1.5 text-xs tabular-nums text-warning">
              {props.attention}
            </span>
          ) : null}
        </button>
      ))}
      <div className="mt-1 flex items-center justify-between gap-2 border-t border-sidebar-border pt-2 pl-2">
        <span className="text-xs font-medium text-sidebar-muted-foreground">
          <T>Projects</T>
        </span>
        <Button size="xs" onClick={props.onAdd}>
          <PlusIcon aria-hidden />
          <T>New project</T>
        </Button>
      </div>
    </div>
  );
}

export function ProjectHistoryButton({
  group,
  count,
  compact = false,
  onOpen,
}: {
  group: SidebarProjectSnapshot;
  count: number;
  compact?: boolean;
  onOpen: (group: SidebarProjectSnapshot) => void;
}) {
  const gt = useGT();
  const label = gt`Settled threads in ${{ project: group.displayName }}` + ` (${count})`;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          onClick={() => onOpen(group)}
          className={cn(
            "flex shrink-0 cursor-pointer items-center rounded-(--control-radius) text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            compact ? "h-6 gap-1 px-1" : "ml-6 h-7 w-[calc(100%-1.5rem)] gap-2 px-2",
          )}
        />
      }
    >
      <CheckCircle2Icon className="size-3.5" aria-hidden />
      {!compact ? (
        <span className="mr-auto">{gt({ context: "sidebar section" })`Settled`}</span>
      ) : null}
      <span className="tabular-nums">{count}</span>
    </SharedTooltipTrigger>
  );
}

/** Keeps a closed folder's own labels clear of the compact ProjectHistoryButton laid over its row. */
export function ProjectHistorySpace({ count }: { count: number }) {
  return (
    <span aria-hidden className="invisible flex shrink-0 gap-1 text-xs tabular-nums">
      <CheckCircle2Icon className="size-3.5" />
      {count}
    </span>
  );
}
