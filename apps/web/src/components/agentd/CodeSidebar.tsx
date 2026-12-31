import {
  filterVisibleThreadListThreads,
  sessionProjectKey,
  sessionSummary,
} from "@t3tools/client-runtime/state/thread-list";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CheckCircle2Icon, InboxIcon, PlusIcon } from "lucide-react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { POP_DIRECTIONAL_ISOLATE, textDirection, textDirectionIsolate } from "../../textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { onPaletteProjectAdded, showAddedProject } from "./addedProject";

type SummaryInput = Parameters<typeof sessionSummary>;

/** What the Code tab adds to the sidebar; null on the Chat tab. */
export function useCodeSidebar(input: {
  enabled: boolean;
  threads: SummaryInput[0];
  /** The Code tab's known projects; the Inbox page lists threads of the same ones. */
  projectKeys: ReadonlySet<string>;
  delegatedUnderParent: ReadonlySet<string>;
  olderSettled: SummaryInput[1];
  now: string;
}) {
  const router = useRouter();
  const { isMobile, setOpenMobile } = useSidebar();
  const openInbox = useStableCallback(() => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({ to: "/sessions", search: { view: "inbox" } });
  });
  const openSettled = useStableCallback((group: SidebarProjectSnapshot) => {
    if (isMobile) setOpenMobile(false);
    void router.navigate({
      to: "/sessions",
      search: { view: "history", project: group.projectKey },
    });
  });
  if (!input.enabled) return null;
  const summary = sessionSummary(
    filterVisibleThreadListThreads(input.threads, {
      delegatedUnderParent: input.delegatedUnderParent,
      scopedProjectKeys: input.projectKeys,
    }),
    input.olderSettled,
    input.now,
  );
  return {
    attention: summary.attention,
    settledCount: (group: SidebarProjectSnapshot) =>
      summary.settledCount(
        group.memberProjectRefs.filter((ref) => input.projectKeys.has(sessionProjectKey(ref))),
      ),
    openInbox,
    openSettled,
  };
}

/** Counts in the app's language. */
export function useCountFormat() {
  return new Intl.NumberFormat(useFormattingLocale()).format;
}

/** The project whose Settled page a /sessions address opens; every other address is the Inbox. */
export function settledPageProject(search: {
  readonly view?: unknown;
  readonly project?: unknown;
}): string | undefined {
  return search.view === "history" && typeof search.project === "string" && search.project !== ""
    ? search.project
    : undefined;
}

/** The project whose Settled page is open, "" on the Inbox, null on any other page. */
function useOpenSessionsPage(): string | null {
  return useRouterState({
    select: (state) =>
      state.location.pathname === "/sessions"
        ? (settledPageProject(state.location.search) ?? "")
        : null,
  });
}

export function CodeSidebarActions(props: {
  attention: number;
  onOpen: () => void;
  onAdd: () => void;
  /** Runs only when New project added one, so cancelling leaves the list as it was. */
  onAdded: () => void;
}) {
  const gt = useGT();
  const formatCount = useCountFormat();
  const openPage = useOpenSessionsPage();
  return (
    <div className="mt-1 flex flex-col gap-0.5 px-2">
      <button
        type="button"
        aria-current={openPage === "" ? "page" : undefined}
        className="flex h-8 cursor-pointer items-center gap-2 rounded-(--control-radius) px-2 text-sm font-medium hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-sidebar-row-selected"
        onClick={props.onOpen}
      >
        <InboxIcon className="size-4" />
        {gt`Inbox`}{" "}
        {props.attention > 0 ? (
          <span className="ml-auto rounded-md bg-warning/10 px-1.5 text-xs tabular-nums text-warning">
            {formatCount(props.attention)}
          </span>
        ) : null}
      </button>
      <div className="mt-1 flex items-center justify-between gap-2 border-t border-sidebar-border pt-2 pl-2">
        <span className="text-xs font-medium text-sidebar-muted-foreground">
          <T>Projects</T>
        </span>
        <Button
          size="xs"
          onClick={() => {
            props.onAdd();
            onPaletteProjectAdded((ref) => {
              props.onAdded();
              useUiStateStore.setState((state) => ({
                sidebarExcludedEnvironmentIds: state.sidebarExcludedEnvironmentIds.filter(
                  (id) => id !== ref.environmentId,
                ),
              }));
              showAddedProject(ref);
            });
          }}
        >
          <PlusIcon aria-hidden />
          <T>New project</T>
        </Button>
      </div>
    </div>
  );
}

/** A right-to-left name would otherwise pull the count after it to its other side. */
function isolateName(name: string) {
  return textDirection(name) === "rtl"
    ? `${textDirectionIsolate(name)}${name}${POP_DIRECTIONAL_ISOLATE}`
    : name;
}

function useProjectHistoryLabel(group: SidebarProjectSnapshot, count: string) {
  const gt = useGT();
  const project = isolateName(group.displayName);
  if (group.environmentPresence === "local-only") {
    return gt`Settled threads in ${{ project }} (${{ count }})`;
  }
  const remote = group.remoteEnvironmentLabels.join(", ") || gt`Remote machine`;
  const machine = isolateName(
    group.environmentPresence === "mixed" ? `${gt`This computer`}, ${remote}` : remote,
  );
  return gt`Settled threads in ${{ project }} on ${{ machine }} (${{ count }})`;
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
  const shownCount = useCountFormat()(count);
  const label = useProjectHistoryLabel(group, shownCount);
  const current = useOpenSessionsPage() === group.projectKey;
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <button
          type="button"
          aria-label={label}
          aria-current={current ? "page" : undefined}
          onClick={() => onOpen(group)}
          className={cn(
            "flex shrink-0 cursor-pointer items-center rounded-(--control-radius) text-xs text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-sidebar-row-selected aria-[current=page]:text-sidebar-foreground",
            compact ? "h-6 gap-1 px-1" : "ml-6 h-7 w-[calc(100%-1.5rem)] gap-2 px-2",
          )}
        />
      }
    >
      <CheckCircle2Icon className="size-3.5" aria-hidden />
      {!compact ? (
        <span className="mr-auto">{gt({ context: "sidebar section" })`Settled`}</span>
      ) : null}
      <span className="tabular-nums">{shownCount}</span>
    </SharedTooltipTrigger>
  );
}

/** Keeps a closed folder's own labels clear of the compact ProjectHistoryButton laid over its row. */
export function ProjectHistorySpace({ count }: { count: number }) {
  const formatCount = useCountFormat();
  return (
    <span aria-hidden className="invisible flex shrink-0 gap-1 text-xs tabular-nums">
      <CheckCircle2Icon className="size-3.5" />
      {formatCount(count)}
    </span>
  );
}
