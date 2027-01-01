import { sessionProjectKey, sessionSummary } from "@t3tools/client-runtime/state/thread-list";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CheckCircle2Icon, ChevronDownIcon, InboxIcon, PlusIcon } from "lucide-react";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useStableCallback } from "../../hooks/useStableCallback";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import {
  hasRightToLeftLetter,
  POP_DIRECTIONAL_ISOLATE,
  textDirectionIsolate,
} from "../../textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { onPaletteProjectAdded, showAddedProject } from "./addedProject";

type SummaryInput = Parameters<typeof sessionSummary>;
const NO_THREADS: SummaryInput[0] = [];

/** What the Code tab adds to the sidebar; null on the Chat tab. */
export function useCodeSidebar(input: {
  enabled: boolean;
  threads: SummaryInput[0];
  /** The Code tab's known projects; the Inbox page lists threads of the same ones. */
  projectKeys: ReadonlySet<string>;
  delegatedUnderParent: ReadonlySet<string>;
  olderSettled: SummaryInput[1];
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
      search: {
        view: "history",
        project: group.projectKey,
        ...(group.machineId === undefined ? {} : { machine: group.machineId }),
      },
    });
  });
  const { enabled, threads, projectKeys, delegatedUnderParent, olderSettled } = input;
  // Moves only when a snooze ends, so a render that changed no thread counts nothing again.
  const clock = useSnoozeWakeClock(enabled ? threads : NO_THREADS);
  if (!enabled) return null;
  const summary = sessionSummary(threads, olderSettled, new Date(clock).toISOString(), {
    projectKeys,
    delegatedUnderParent,
  });
  return {
    attention: summary.attention,
    settledCount: (group: SidebarProjectSnapshot) =>
      summary.settledCount(
        group.memberProjectRefs.filter((ref) => projectKeys.has(sessionProjectKey(ref))),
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

/** The one machine a project's Settled page is about; undefined lists all of them. */
export function settledPageMachine(search: { readonly machine?: unknown }): string | undefined {
  return typeof search.machine === "string" && search.machine !== "" ? search.machine : undefined;
}

/** The project whose Settled page is open, "" on the Inbox, null on any other page. */
export function useOpenSessionsPage(): string | null {
  return useRouterState({
    select: (state) =>
      state.location.pathname === "/sessions"
        ? (settledPageProject(state.location.search) ?? "")
        : null,
  });
}

export function useOpenSettledMachine(): string | undefined {
  return useRouterState({
    select: (state) =>
      state.location.pathname === "/sessions"
        ? settledPageMachine(state.location.search)
        : undefined,
  });
}

export function CodeSidebarActions(props: {
  attention: number;
  onOpen: () => void;
  onAdd: () => void;
  /** Runs only when New project added one, so cancelling leaves the list as it was. */
  onAdded: () => void;
  /** The projects to list in a Settled menu while no folders show their own entries. */
  settledGroups: readonly SidebarProjectSnapshot[] | null;
  settledCount: (group: SidebarProjectSnapshot) => number;
  onOpenSettled: (group: SidebarProjectSnapshot) => void;
  /** Names a project's machines; null while one machine is listed. */
  machineNames: ((group: SidebarProjectSnapshot) => string) | null;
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
      {props.settledGroups !== null && props.settledGroups.length > 0 ? (
        <Menu>
          <MenuTrigger
            aria-current={openPage ? "page" : undefined}
            render={
              <button
                type="button"
                className="flex h-8 cursor-pointer items-center gap-2 rounded-(--control-radius) px-2 text-sm font-medium hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-[current=page]:bg-sidebar-row-selected"
              />
            }
          >
            <CheckCircle2Icon className="size-4" aria-hidden />
            {gt({ context: "sidebar section" })`Settled`}
            <ChevronDownIcon className="ml-auto size-4" aria-hidden />
          </MenuTrigger>
          <MenuPopup align="start">
            {props.settledGroups.map((group) => (
              <ProjectHistoryItem
                key={group.projectKey}
                group={group}
                machine={props.machineNames?.(group) ?? null}
                count={props.settledCount(group)}
                current={openPage === group.projectKey}
                onOpen={props.onOpenSettled}
              />
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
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

/** Any right-to-left word in a name would otherwise pull the count after it into the name. */
function isolateName(name: string) {
  return hasRightToLeftLetter(name)
    ? `${textDirectionIsolate(name)}${name}${POP_DIRECTIONAL_ISOLATE}`
    : name;
}

function useProjectHistoryLabel(
  group: SidebarProjectSnapshot,
  machineLabel: string | null,
  count: string,
) {
  const gt = useGT();
  const project = isolateName(group.displayName);
  const machine = machineLabel === null ? null : isolateName(machineLabel);
  return machine === null
    ? gt`Settled threads in ${{ project }} (${{ count }})`
    : gt`Settled threads in ${{ project }} on ${{ machine }} (${{ count }})`;
}

function ProjectHistoryItem(props: {
  group: SidebarProjectSnapshot;
  machine: string | null;
  count: number;
  current: boolean;
  onOpen: (group: SidebarProjectSnapshot) => void;
}) {
  const { group } = props;
  const count = useCountFormat()(props.count);
  const label = useProjectHistoryLabel(group, props.machine, count);
  return (
    <MenuItem
      aria-label={label}
      aria-current={props.current ? "page" : undefined}
      onClick={() => props.onOpen(group)}
    >
      <span className="min-w-0 truncate">
        <bdi>{group.displayName}</bdi>
        {props.machine !== null ? (
          <>
            {" "}
            · <bdi>{props.machine}</bdi>
          </>
        ) : null}
      </span>
      <MenuItemDetail>{count}</MenuItemDetail>
    </MenuItem>
  );
}

export function ProjectHistoryButton({
  group,
  machine,
  count,
  compact = false,
  onOpen,
}: {
  group: SidebarProjectSnapshot;
  /** Named in the label; null while one machine is listed. */
  machine: string | null;
  count: number;
  compact?: boolean;
  onOpen: (group: SidebarProjectSnapshot) => void;
}) {
  const gt = useGT();
  const shownCount = useCountFormat()(count);
  const label = useProjectHistoryLabel(group, machine, shownCount);
  const openMachine = useOpenSettledMachine();
  const current =
    useOpenSessionsPage() === group.projectKey &&
    (group.machineId === undefined || openMachine === undefined || openMachine === group.machineId);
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
