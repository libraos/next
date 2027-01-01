import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  delegatedUnderShownParent,
  filterVisibleThreadListThreads,
  inboxThreads,
  resolveOlderSettledScopes,
  searchThreadList,
  sessionProjectKey,
  sessionSection,
  sessionTime,
  sortByNewestSession,
  type SessionSection,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import {
  groupProjectIdsByEnvironment,
  threadSearchMatchKey,
} from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  HistoryIcon,
  InboxIcon,
  MinusIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { sidebarTabForProject } from "../../sidebarTabStore";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../../state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { environmentPresentations } from "../../state/presentation";
import { useThreadSearch } from "../../state/queries";
import { threadTriagePermitted } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { formatShortTimestamp } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectTrigger, SelectPopup, SelectItem, SelectValue } from "../ui/select";
import { SidebarInset, SidebarTrigger, useSidebar } from "../ui/sidebar";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useCountFormat } from "./CodeSidebar";
import { useMachineName } from "./sidebarGrouping";

function Filter(props: {
  label: string;
  value: string;
  options: ReadonlyMap<string, string>;
  onChange: (value: string) => void;
}) {
  const items = [
    { value: "", label: props.label },
    ...Array.from(props.options, ([value, label]) => ({ value, label })),
  ];
  return (
    <Select
      items={items}
      value={props.value}
      onValueChange={(value) => props.onChange(value ?? "")}
    >
      <SelectTrigger size="compact" variant="ghost" aria-label={props.label}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

type PageSection = Exclude<SessionSection, "snoozed">;

function SectionIcon({ section }: { section: PageSection }) {
  switch (section) {
    case "attention":
      return <CircleHelpIcon className="size-4 text-warning" />;
    case "blocked":
      return <CircleAlertIcon className="size-4 text-error" />;
    case "working":
      return <CircleDashedIcon className="size-4 text-info" />;
    case "settled":
      return <CheckCircle2Icon className="size-4 text-success" />;
    case "active":
      return <MinusIcon className="size-4" />;
  }
}

/** The Inbox across Code projects, or one project's Settled page. */
export function CodeSessions({
  project,
  machine,
}: {
  project: string | undefined;
  /** Lists one machine's threads of the project; undefined lists all machines'. */
  machine?: string | undefined;
}) {
  const inbox = project === undefined;
  const gt = useGT();
  const messages = useMessages();
  const router = useRouter();
  const locale = useFormattingLocale();
  const formatCount = useCountFormat();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const { isMobile, setOpenMobile } = useSidebar();
  const [projectKey, setProjectKey] = useState(project ?? "");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(THREAD_LIST_SETTLED_PAGE_COUNT);
  const [collapsed, setCollapsed] = useState<ReadonlySet<PageSection>>(
    new Set(["working", "active"]),
  );
  const [resuming, setResuming] = useState<string | null>(null);
  const { unsettleThread, unsnoozeThread } = useThreadActions();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const providers = useAtomValue(sidebarProviderEntriesAtom);
  const excluded = new Set(useUiStateStore((s) => s.sidebarExcludedEnvironmentIds));
  const groups = useSidebarProjectGroups(excluded);
  // Each Code project's own title; its group may go by another name.
  const codeProjectTitles = new Map(
    useProjects().flatMap((candidate) =>
      sidebarTabForProject(
        candidate,
        configs.get(candidate.environmentId)?.scratchWorkspaceRoot,
      ) === "code"
        ? [
            [
              sessionProjectKey({
                environmentId: candidate.environmentId,
                projectId: candidate.id,
              }),
              candidate.title,
            ] as const,
          ]
        : [],
    ),
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const machineName = useMachineName();
  const machineNames = new Map(
    useEnvironmentIdentities().map(({ environmentId, label }) => [
      environmentId,
      machineName(label, environmentId === primaryEnvironmentId),
    ]),
  );
  // memberProjects holds one project per folder; an older duplicate's threads count in the sidebar.
  const codeMembers = groups.flatMap((group) =>
    group.memberProjectRefs
      .filter((ref) => codeProjectTitles.has(sessionProjectKey(ref)))
      .map((ref) => ({
        ...ref,
        projectKey: group.projectKey,
        name: group.displayName,
        environment: machineNames.get(ref.environmentId),
      })),
  );
  const projectOptions = new Map(codeMembers.map((member) => [member.projectKey, member.name]));
  const members = codeMembers.filter(
    (member) =>
      (!projectKey || member.projectKey === projectKey) &&
      (machine === undefined || member.environmentId === machine),
  );
  const byProject = new Map(members.map((member) => [sessionProjectKey(member), member]));
  const scopedProjectKeys = new Set(byProject.keys());
  const connected = useConnectedEnvironmentIds();
  const search = useThreadSearch(connected, query, {
    projectIdsByEnvironment: groupProjectIdsByEnvironment(members),
  });
  const shelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: [...configs.keys()],
      projectRefs: members,
    }),
    expanded: !inbox,
    visibleCount: limit,
  });
  const searching = query.trim().length > 0;
  const allThreads = useQuietThreadShells(searching);
  const threads = filterVisibleThreadListThreads(allThreads, {
    delegatedUnderParent: delegatedUnderShownParent(
      allThreads,
      useDelegatedUnderParent(),
      (parent) => scopedProjectKeys.has(sessionProjectKey(parent)),
    ),
    scopedProjectKeys,
  });
  // The badge's clock: a snooze ends here the moment it ends in the sidebar.
  const now = new Date(useSnoozeWakeClock(threads)).toISOString();
  const settled = inbox ? [] : threads.filter((t) => sessionSection(t, now) === "settled");
  const listed = settled.filter(shelf.isListed);
  const failed = useOlderSettledShelfGrowth(shelf, listed);
  const more = shelf.unloadedCount(threads) > 0 || listed.length < settled.length;
  const labels: Record<PageSection, string> = {
    attention: gt`Needs you`,
    blocked: gt`Blocked`,
    working: gt`Working`,
    active: gt`Active`,
    settled: gt({ context: "sidebar section" })`Settled`,
  };
  const agentName = (t: EnvironmentThreadShell) =>
    providers.get(t.environmentId)?.get(t.providerInstanceId)?.displayName ?? t.providerInstanceId;
  // The paging cutoff keeps an unsearched list free of gaps. Search covers every settled thread,
  // so rows the server returned from below the cutoff show too.
  // They are kept as they came: the server may have matched a name this page does not score.
  const serverHits = [
    ...search.matches,
    ...search.rows.flatMap(({ environmentId, read }) =>
      read.threads.map((thread) => ({ environmentId, threadId: thread.id })),
    ),
  ];
  const settledRows = searching
    ? searchThreadList(
        settled,
        query,
        new Map(serverHits.map((hit) => [threadSearchMatchKey(hit), {}])),
        undefined,
        {
          projectTitleOf: (t) => {
            const key = sessionProjectKey(t);
            return [...new Set([byProject.get(key)?.name, codeProjectTitles.get(key)])].join(" ");
          },
        },
      ).results
    : listed;
  const day = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const sections: Array<{
    key: PageSection;
    label: string;
    threads: EnvironmentThreadShell[];
  }> = inbox
    ? inboxThreads(threads, now).map(({ section, threads }) => ({
        key: section,
        label: labels[section],
        threads,
      }))
    : Array.from(
        Map.groupBy(sortByNewestSession(settledRows), (t) => day.format(new Date(sessionTime(t)))),
        ([label, threads]) => ({ key: "settled", label, threads }),
      );
  const isEmpty = sections.every((group) => group.threads.length === 0);
  const toggle = (key: PageSection) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    setCollapsed(next);
  };
  const open = (t: EnvironmentThreadShell) =>
    router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(t.environmentId, t.id)),
    });
  const resume = async (t: EnvironmentThreadShell) => {
    const ref = scopeThreadRef(t.environmentId, t.id);
    // Coming back to this address is a new visit, so the address alone cannot tell.
    let left = false;
    const unsubscribe = router.subscribe("onBeforeLoad", (event) => {
      left ||= event.hrefChanged;
    });
    setResuming(scopedThreadKey(ref));
    // Woken first: if either step fails, the thread is still listed here to try again.
    const woken = t.snoozedUntil == null ? null : await unsnoozeThread(ref);
    const result = woken?._tag === "Failure" ? woken : await unsettleThread(ref);
    unsubscribe();
    setResuming(null);
    if (left) return;
    if (result._tag === "Success") await open(t);
    else if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to un-settle thread`,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
            gt`An error occurred.`,
        }),
      );
    }
  };
  return (
    <SidebarInset className="h-dvh overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        {isMobile ? (
          <Button
            size="icon"
            variant="ghost"
            aria-label={gt`Back`}
            onClick={() => setOpenMobile(true)}
          >
            <ArrowLeftIcon className="size-4" />
          </Button>
        ) : (
          <SidebarTrigger />
        )}
        {inbox ? <InboxIcon className="size-4" /> : <HistoryIcon className="size-4" />}
        <h1 className="truncate text-sm font-medium" dir="auto">
          {inbox ? gt`Inbox` : projectOptions.get(project)}
        </h1>
        {project ? <span className="text-sm text-muted-foreground">/ {labels.settled}</span> : null}
        {machine ? (
          <span className="min-w-0 truncate text-sm text-muted-foreground">
            · <bdi>{machineNames.get(machine as EnvironmentId) ?? machine}</bdi>
          </span>
        ) : null}
      </WorkspacePageHeader>
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-4 sm:px-6">
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border py-3">
          {!inbox ? (
            <Input
              type="search"
              placeholder={gt`Search threads`}
              aria-label={gt`Search threads`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          ) : null}
          {inbox ? (
            <Filter
              label={gt`All projects`}
              options={projectOptions}
              value={projectKey}
              onChange={setProjectKey}
            />
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-10">
          {sections.map((group) =>
            group.threads.length > 0 ? (
              <section key={group.label} className="mt-5">
                <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  {group.key === "working" || group.key === "active" ? (
                    <button
                      type="button"
                      aria-expanded={!collapsed.has(group.key)}
                      onClick={() => toggle(group.key)}
                      className="-mx-2 flex h-8 flex-1 cursor-pointer items-center gap-2 rounded-lg px-2 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      {group.label}{" "}
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {formatCount(group.threads.length)}
                      </span>
                      <ChevronDownIcon
                        aria-hidden
                        className={cn(
                          "ml-auto size-4 text-muted-foreground",
                          collapsed.has(group.key) && "-rotate-90",
                        )}
                      />
                    </button>
                  ) : (
                    <>
                      {group.label}{" "}
                      <span className="text-xs tabular-nums text-muted-foreground">
                        {formatCount(group.threads.length)}
                      </span>
                    </>
                  )}
                </h2>
                <div className="flex flex-col gap-1">
                  {(collapsed.has(group.key) ? [] : group.threads).map((t) => {
                    const state = group.key;
                    const member = byProject.get(sessionProjectKey(t))!;
                    const key = scopedThreadKey(scopeThreadRef(t.environmentId, t.id));
                    const request = resolveThreadRequest(t);
                    const preview =
                      state === "attention"
                        ? request === "approval"
                          ? gt`Approval required`
                          : t.source.latestVisibleMessage?.text
                        : state === "blocked"
                          ? t.runtime?.lastError
                          : null;
                    return (
                      <div key={key} className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void open(t)}
                          className={
                            inbox && state === "attention"
                              ? "mb-1 flex min-w-0 flex-1 cursor-pointer items-start gap-3 rounded-xl border border-border p-4 text-left hover:bg-accent"
                              : "flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 py-3 text-left hover:bg-accent"
                          }
                        >
                          <span className="shrink-0">
                            <SectionIcon section={state} />
                            <span className="sr-only">{labels[state]}</span>
                          </span>
                          <span className="min-w-0 flex-1">
                            <span dir="auto" className="block truncate text-sm font-medium">
                              {t.title}
                            </span>
                            <span className="mt-1 block truncate text-xs text-muted-foreground">
                              <bdi>{agentName(t)}</bdi> · <bdi>{member.name}</bdi>
                              {member.environment && connected.length > 1 ? (
                                <>
                                  {" "}
                                  · <bdi>{member.environment}</bdi>
                                </>
                              ) : null}
                              {t.branch ? (
                                <>
                                  {" "}
                                  · <bdi dir="ltr">{t.branch}</bdi>
                                </>
                              ) : null}
                            </span>
                            {inbox && preview ? (
                              <span
                                dir="auto"
                                className="mt-2 line-clamp-2 text-sm text-muted-foreground"
                              >
                                {preview}
                              </span>
                            ) : null}
                          </span>
                          {inbox ? (
                            <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground" />
                          ) : (
                            <time
                              className="text-xs text-muted-foreground"
                              dateTime={sessionTime(t)}
                            >
                              {formatShortTimestamp(sessionTime(t), timestampFormat, locale)}
                            </time>
                          )}
                        </button>
                        {state === "settled" && threadTriagePermitted(t.environmentId) ? (
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={resuming !== null}
                            onClick={() => void resume(t)}
                          >
                            <T>Resume</T>
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null,
          )}
          {isEmpty ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {shelf.loading || search.isPending
                ? gt`Loading`
                : search.failed
                  ? gt`Search failed`
                  : gt`No threads found`}
            </p>
          ) : null}
          {!inbox && (more || failed) ? (
            <div className="mt-4 flex justify-center">
              <Button
                variant="outline"
                size="sm"
                disabled={shelf.loading}
                onClick={() => {
                  shelf.retry();
                  if (!failed)
                    setLimit(Math.max(limit, listed.length) + THREAD_LIST_SETTLED_PAGE_COUNT);
                }}
              >
                {failed ? gt`Retry` : shelf.loading ? gt`Loading` : gt`Load older threads`}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
