import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { AgentdApproval, AgentdTask, AgentdTaskRow } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Cause from "effect/Cause";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useMessages, Var } from "gt-react";
import { useEffect, useRef } from "react";

import { agentdEnvironment, useAgentdTasks } from "../../lib/agentdState";
import { useQuietThreadProjection } from "../../state/entities";
import { formatEnvironmentQueryError } from "../../state/query";
import { deriveThreadPendingBackgroundTasks } from "@t3tools/client-runtime/state/thread-execution";
import {
  isRefusedTaskWait,
  threadTaskWaits,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { useCommandOutputStreaming } from "../chat/CommandOutputPanel";
import { AgentdBackgroundTaskRow } from "./AgentdBackgroundTaskRow";
import { useBackgroundTaskReveal } from "./backgroundTaskReveal";
import {
  type AgentdTaskSection,
  agentdTaskSection,
  isFinishedAgentdTask,
} from "./backgroundTasks.logic";
import { SessionBackgroundTaskRow } from "./SessionBackgroundTaskRow";
import { statusFromTask } from "./threadTaskCard.logic";
import { useWorkspacesWithTasks, WorkspaceTasksSection } from "./WorkspaceTasksSection";

const EMPTY_ROWS: readonly AgentdTaskRow[] = [];
const EMPTY_APPROVALS: readonly AgentdApproval[] = [];

const HANDOFF_ID = /^hof-[0-9a-f]{6,32}$/;

/** One atom per environment and the tasks to show that Engine's list leaves out. */
const sectionsKey = (environmentId: EnvironmentId, unlisted: ReadonlyArray<string>) =>
  [environmentId, ...unlisted].join("\n");

const taskSections = Atom.family((key: string) => {
  const [environment = "", ...unlisted] = key.split("\n");
  const environmentId = environment as EnvironmentId;
  const taskAtom = (id: string) => agentdEnvironment.task({ environmentId, input: { id } });
  return Atom.readable(
    (get) => {
      const rows = AsyncResult.getOrElse(
        get(agentdEnvironment.tasks({ environmentId, input: {} })),
        () => EMPTY_ROWS,
      );
      const approvals = AsyncResult.getOrElse(
        get(agentdEnvironment.approvals({ environmentId, input: {} })),
        () => EMPTY_APPROVALS,
      );
      const sections: Record<AgentdTaskSection, AgentdTaskRow[]> = {
        running: [],
        queued: [],
        waiting: [],
        finished: [],
      };
      const place = (row: AgentdTaskRow, details: AgentdTask | null) => {
        const task = details?.state === row.state ? details : null;
        const status = {
          ...row,
          runsOn: task?.runsOn ?? row.runsOn,
          workerState: row.workerState ?? task?.workerState ?? null,
        };
        sections[agentdTaskSection(status, task, approvals)].push(row);
      };
      for (const row of rows) {
        if (isFinishedAgentdTask(row.state)) sections.finished.push(row);
        else
          place(
            row,
            AsyncResult.getOrElse(get(taskAtom(row.id)), () => null),
          );
      }
      let unread: Cause.Cause<unknown> | null = null;
      for (const id of unlisted) {
        if (rows.some((row) => row.id === id)) continue;
        const result = get(taskAtom(id));
        const task = AsyncResult.getOrElse(result, () => null);
        if (task !== null) place(statusFromTask(task), task);
        else if (AsyncResult.isFailure(result)) unread = result.cause;
      }
      return { ...sections, unread };
    },
    (refresh) => {
      for (const id of unlisted) refresh(taskAtom(id));
    },
  );
});

export function BackgroundTasksPane({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const { environmentId } = threadRef;
  const { data, error, failure, isPending } = useAgentdTasks(environmentId);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  // A wait on a handed-off task is no work of this session: the task's own row says it.
  const sessionTasks = deriveThreadPendingBackgroundTasks(projection).filter(
    (task) => !isRefusedTaskWait(task),
  );
  // Tasks listed under a workspace are background tasks too: no "none" line beneath them.
  const inWorkspaces = useWorkspacesWithTasks(environmentId).workspaces.length > 0;
  const streamsOutput = useCommandOutputStreaming(environmentId);
  const rows = data ?? EMPTY_ROWS;
  const waits = threadTaskWaits(projection?.thread);
  const { id: linkedId, link } = useBackgroundTaskReveal(threadRef, waits);
  // Newer tasks push a waiting one off Engine's list: it is read by its id.
  const unlisted =
    data === null
      ? []
      : [...new Set([...waits.map(({ id }) => id), ...(linkedId === null ? [] : [linkedId])])]
          .filter((id) => HANDOFF_ID.test(id) && !data.some((row) => row.id === id))
          .toSorted();
  const sections = taskSections(sectionsKey(environmentId, unlisted));
  const { running, queued, waiting, finished, unread } = useAtomValue(sections);
  const hasTasks = running.length + queued.length + waiting.length + finished.length > 0;
  const nothingListed = sessionTasks.length === 0 && !inWorkspaces && !hasTasks && unread === null;
  const resolve = useMessages();
  const unreadError = unread === null ? null : formatEnvironmentQueryError(unread, resolve);
  const refreshUnlisted = useAtomRefresh(sections);
  const waitsSnapshot = JSON.stringify(waits.map(({ id, at, reason }) => [id, at, reason]));
  const lastWaitsSnapshot = useRef(waitsSnapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- no list shows a change of these tasks, so Engine is read again when the thread's waits change
  useEffect(() => {
    if (lastWaitsSnapshot.current === waitsSnapshot) return;
    lastWaitsSnapshot.current = waitsSnapshot;
    refreshUnlisted();
  }, [refreshUnlisted, waitsSnapshot]);
  const linkFor = (row: AgentdTaskRow) => (row.id === linkedId ? link : null);

  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain p-3 text-sm">
      <div className="space-y-5">
        {unreadError !== null ? (
          <p className="wrap-anywhere text-destructive" role="alert">
            <T>
              Couldn&apos;t load task details: <Var>{unreadError}</Var>
            </T>
          </p>
        ) : null}
        {hasTasks || sessionTasks.length > 0 ? (
          <section className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">
              <T>
                Running <Var>{running.length}</Var>
              </T>
              {sessionTasks.length > 0 ? (
                <span className="ms-2">
                  <T>
                    + <Var>{sessionTasks.length}</Var> from this session
                  </T>
                </span>
              ) : null}
            </h2>
            {running.length === 0 && sessionTasks.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No running tasks.</T>
              </p>
            ) : (
              <ul className="space-y-1.5">
                {sessionTasks.map((task) => (
                  <SessionBackgroundTaskRow
                    key={task.taskId}
                    task={task}
                    threadRef={threadRef}
                    turnItems={projection?.turnItems ?? []}
                    streamsOutput={streamsOutput}
                    agentdRows={rows}
                  />
                ))}
                {running.map((row) => (
                  <AgentdBackgroundTaskRow
                    key={row.id}
                    row={row}
                    environmentId={environmentId}
                    section="running"
                    link={linkFor(row)}
                  />
                ))}
              </ul>
            )}
          </section>
        ) : null}
        {queued.length > 0 ? (
          <section className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">
              <T>
                Queued <Var>{queued.length}</Var>
              </T>
            </h2>
            <ul className="space-y-1.5">
              {queued.map((row) => (
                <AgentdBackgroundTaskRow
                  key={row.id}
                  row={row}
                  environmentId={environmentId}
                  section="queued"
                  link={linkFor(row)}
                />
              ))}
            </ul>
          </section>
        ) : null}
        {waiting.length > 0 ? (
          <section className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">
              <T>
                Waiting <Var>{waiting.length}</Var>
              </T>
            </h2>
            <ul className="space-y-1.5">
              {waiting.map((row) => (
                <AgentdBackgroundTaskRow
                  key={row.id}
                  row={row}
                  environmentId={environmentId}
                  section="waiting"
                  link={linkFor(row)}
                />
              ))}
            </ul>
          </section>
        ) : null}
        <WorkspaceTasksSection environmentId={environmentId} />
        {hasTasks ? (
          <section className="space-y-2">
            <h2 className="text-xs font-medium text-muted-foreground">
              <T>
                Finished <Var>{finished.length}</Var>
              </T>
            </h2>
            {finished.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                <T>No finished tasks.</T>
              </p>
            ) : (
              <ul className="space-y-1.5">
                {finished.map((row) => (
                  <AgentdBackgroundTaskRow
                    key={row.id}
                    row={row}
                    environmentId={environmentId}
                    section="finished"
                    link={linkFor(row)}
                  />
                ))}
              </ul>
            )}
          </section>
        ) : null}
        {failure?._tag === "AgentdNotFoundError" && failure.bundled ? (
          <p className="text-muted-foreground" role="status">
            <T>
              LibraOS Next carries its own LibraOS Engine, and it could not be run. Reinstall
              LibraOS Next to restore it.
            </T>
          </p>
        ) : failure?._tag === "AgentdNotFoundError" ? (
          <p className="text-muted-foreground" role="status">
            <T>
              LibraOS Engine was not found in this environment. Follow the{" "}
              <a
                className="text-foreground underline"
                href="https://github.com/libraos/engine#installation"
                target="_blank"
                rel="noreferrer"
              >
                LibraOS Engine installation guide
              </a>{" "}
              and make sure the binary is on the server&apos;s path.
            </T>
          </p>
        ) : failure?._tag === "AgentdCommandError" && failure.notSetUp ? (
          <p className="text-muted-foreground" role="status">
            <T>
              LibraOS Engine is installed but not set up. Run <code>libraos-engine init</code> on
              the server to set it up.
            </T>
          </p>
        ) : error ? (
          <p className="wrap-anywhere text-destructive" role="alert">
            <T>
              Couldn&apos;t load LibraOS Engine tasks: <Var>{error}</Var>
            </T>
          </p>
        ) : data === null ? (
          <div className="space-y-1 text-muted-foreground" role="status">
            {isPending ? (
              <p>
                <T>Loading background tasks…</T>
              </p>
            ) : (
              <>
                {nothingListed ? (
                  <p className="font-medium">
                    <T>No background tasks</T>
                  </p>
                ) : null}
                <p>
                  <T>LibraOS Engine tasks are unavailable in this environment.</T>
                </p>
              </>
            )}
          </div>
        ) : !hasTasks && !inWorkspaces && unread === null ? (
          <p className="text-muted-foreground" role="status">
            {nothingListed ? <T>No background tasks</T> : <T>No LibraOS Engine tasks.</T>}
          </p>
        ) : null}
      </div>
    </div>
  );
}
