import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  filterVisibleThreadListThreads,
  resolveOlderSettledScopes,
  sessionMatches,
  sessionProjectKey,
  sessionSection,
  sessionSections,
  sessionTime,
  sessionWorkspace,
  type SessionSection,
  THREAD_LIST_SETTLED_PAGE_COUNT,
} from "@t3tools/client-runtime/state/thread-list";
import {
  groupProjectIdsByEnvironment,
  threadSearchMatchKey,
} from "@t3tools/client-runtime/state/thread-search";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowUpRightIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  CircleHelpIcon,
  ClockIcon,
  HistoryIcon,
  InboxIcon,
  MinusIcon,
} from "lucide-react";
import { useState } from "react";

import { isElectron } from "../../env";
import { cn } from "../../lib/utils";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useSidebarProjectGroups } from "../../hooks/useSidebarProjectGroups";
import { useThreadActions } from "../../hooks/useThreadActions";
import { sidebarTabForProject } from "../../sidebarTabStore";
import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { environmentPresentations } from "../../state/presentation";
import { useThreadSearch } from "../../state/queries";
import { threadTriagePermitted } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import { sidebarProviderEntriesAtom } from "../Sidebar";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectTrigger, SelectPopup, SelectItem, SelectValue } from "../ui/select";
import { SidebarInset, SidebarTrigger, useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";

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

function SectionIcon({ section }: { section: SessionSection }) {
  switch (section) {
    case "attention":
      return <CircleHelpIcon className="size-4 text-warning" />;
    case "blocked":
      return <CircleAlertIcon className="size-4 text-error" />;
    case "working":
      return <CircleDashedIcon className="size-4 text-info" />;
    case "settled":
      return <CheckCircle2Icon className="size-4 text-success" />;
    case "snoozed":
      return <ClockIcon className="size-4" />;
    case "active":
      return <MinusIcon className="size-4" />;
  }
}

export function CodeSessions({ inbox, project }: { inbox: boolean; project: string | undefined }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { isMobile, setOpenMobile } = useSidebar();
  const [projectKey, setProjectKey] = useState(project ?? "");
  const [agent, setAgent] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [section, setSection] = useState("");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(THREAD_LIST_SETTLED_PAGE_COUNT);
  const [oldest, setOldest] = useState(false);
  const [collapsed, setCollapsed] = useState<ReadonlySet<SessionSection>>(
    new Set(inbox ? ["working", "active"] : []),
  );
  const [resuming, setResuming] = useState<string | null>(null);
  const { unsettleThread } = useThreadActions();
  const configs = useAtomValue(environmentPresentations.serverConfigsAtom);
  const providers = useAtomValue(sidebarProviderEntriesAtom);
  const excluded = new Set(useUiStateStore((s) => s.sidebarExcludedEnvironmentIds));
  const groups = useSidebarProjectGroups(excluded);
  const codeGroups = groups.filter(
    (group) =>
      sidebarTabForProject(group, configs.get(group.environmentId)?.scratchWorkspaceRoot) ===
      "code",
  );
  const projectOptions = new Map(codeGroups.map((group) => [group.projectKey, group.displayName]));
  const scoped = codeGroups.filter((group) => !projectKey || group.projectKey === projectKey);
  const members = scoped.flatMap((group) =>
    group.memberProjects
      .filter(
        (member) =>
          !excluded.has(member.environmentId) &&
          sidebarTabForProject(member, configs.get(member.environmentId)?.scratchWorkspaceRoot) ===
            "code",
      )
      .map((member) => ({
        environmentId: member.environmentId,
        projectId: member.id,
        name: group.displayName,
        environment: member.environmentLabel,
      })),
  );
  const byProject = new Map(members.map((member) => [sessionProjectKey(member), member]));
  const scopedProjectKeys = new Set(byProject.keys());
  const connected = useConnectedEnvironmentIds();
  const search = useThreadSearch(connected, query, {
    projectIdsByEnvironment: groupProjectIdsByEnvironment(members),
  });
  const hits = new Set(search.matches.map(threadSearchMatchKey));
  const shelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({
      environmentIds: [...configs.keys()],
      projectRefs: members,
    }),
    expanded: !inbox,
    visibleCount: limit,
  });
  const threads = filterVisibleThreadListThreads(useQuietThreadShells(true), {
    delegatedUnderParent: useDelegatedUnderParent(),
    scopedProjectKeys,
  });
  const now = useNowMinute() + ":00Z";
  const listed = threads.filter((t) => sessionSection(t, now) === "settled" && shelf.isListed(t));
  const failed = useOlderSettledShelfGrowth(shelf, listed);
  const more =
    shelf.unloadedCount(threads) > 0 ||
    threads.some((t) => sessionSection(t, now) === "settled" && !shelf.isListed(t));
  const labels: Record<SessionSection, string> = {
    attention: gt`Needs you`,
    blocked: gt`Blocked`,
    working: gt`Working`,
    active: gt`Active`,
    snoozed: gt`Snoozed`,
    settled: gt({ context: "sidebar section" })`Settled`,
  };
  const agentName = (t: EnvironmentThreadShell) =>
    providers.get(t.environmentId)?.get(t.providerInstanceId)?.displayName ?? t.providerInstanceId;
  const agents = new Map(threads.map((t) => [t.providerInstanceId, agentName(t)]));
  const workspaces = new Map(
    threads
      .map(sessionWorkspace)
      .filter(Boolean)
      .map((value) => [value, value]),
  );
  const rows = threads
    .filter((t) => {
      const state = sessionSection(t, now);
      if (inbox) return state !== "settled" && state !== "snoozed";
      const serverMatch = hits.has(
        threadSearchMatchKey({ environmentId: t.environmentId, threadId: t.id }),
      );
      if (!serverMatch && state === "settled" && !shelf.isListed(t)) return false;
      return sessionMatches(t, {
        agent,
        workspace,
        section: project ? "settled" : section,
        query,
        now,
        serverMatch,
        projectName: byProject.get(sessionProjectKey(t))!.name,
      });
    })
    .sort((a, b) => (Date.parse(sessionTime(b)) - Date.parse(sessionTime(a))) * (oldest ? -1 : 1));
  const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
  const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
  const byDay = Map.groupBy(rows, (t) => day.format(new Date(sessionTime(t))));
  const sections = inbox
    ? sessionSections.map((key) => ({
        key,
        label: labels[key],
        threads: rows.filter((t) => sessionSection(t, now) === key),
      }))
    : Array.from(byDay, ([label, threads]) => ({ key: null, label, threads }));
  const toggle = (key: SessionSection) => {
    const next = new Set(collapsed);
    if (!next.delete(key)) next.add(key);
    setCollapsed(next);
  };
  const open = (t: EnvironmentThreadShell) =>
    navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(t.environmentId, t.id)),
    });
  const resume = async (t: EnvironmentThreadShell) => {
    const ref = scopeThreadRef(t.environmentId, t.id);
    setResuming(scopedThreadKey(ref));
    const result = await unsettleThread(ref);
    setResuming(null);
    if (result._tag === "Success") await open(t);
    else toastManager.add({ type: "error", title: gt`Failed to un-settle thread` });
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
          {inbox ? gt`Inbox` : project ? projectOptions.get(project) : gt`Session history`}
        </h1>
        {project ? <span className="text-sm text-muted-foreground">/ {labels.settled}</span> : null}
      </WorkspacePageHeader>
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-4 sm:px-6">
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border py-3">
          {!inbox ? (
            <div className="mb-1 w-full">
              <Input
                type="search"
                placeholder={gt`Search threads`}
                aria-label={gt`Search threads`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
          ) : null}
          {!project ? (
            <Filter
              label={gt`All projects`}
              options={projectOptions}
              value={projectKey}
              onChange={(value) => {
                setProjectKey(value);
                setAgent("");
                setWorkspace("");
                setLimit(THREAD_LIST_SETTLED_PAGE_COUNT);
              }}
            />
          ) : null}
          {!inbox ? (
            <>
              <Filter
                label={gt`Workspace`}
                options={workspaces}
                value={workspace}
                onChange={setWorkspace}
              />
              <Filter label={gt`All agents`} options={agents} value={agent} onChange={setAgent} />
              {!project ? (
                <Filter
                  label={gt`Status`}
                  options={new Map(Object.entries(labels))}
                  value={section}
                  onChange={setSection}
                />
              ) : null}
              <Button size="xs" variant="ghost" onClick={() => setOldest(!oldest)}>
                {oldest ? gt`Oldest first` : gt`Newest first`}
              </Button>
            </>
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
                        {group.threads.length}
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
                        {group.threads.length}
                      </span>
                    </>
                  )}
                </h2>
                <div className="flex flex-col gap-1">
                  {(group.key !== null && collapsed.has(group.key) ? [] : group.threads).map(
                    (t) => {
                      const state = sessionSection(t, now);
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
                                {time.format(new Date(sessionTime(t)))}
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
                    },
                  )}
                </div>
              </section>
            ) : null,
          )}
          {rows.length === 0 ? (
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
