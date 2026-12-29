import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AgentdCommandError,
  type AgentdHandoffId,
  type AgentdTask,
  type AgentdTaskRow,
  type AgentdWorkerTool,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isUntrustedProblem } from "@t3tools/shared/agentdThreadTask";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import {
  agentdEnvironment,
  useAgentdCommands,
  useAgentdStatus,
  useAgentdTask,
} from "../../lib/agentdState";
import { formatEnvironmentQueryError } from "../../state/query";
import { Button } from "../ui/button";
import { useReasonText } from "./amounts";
import { workerName } from "./backgroundTasks.logic";
import { ClaudeTrustDialog } from "./ClaudeTrustDialog";
import { threadTaskFixes, threadTaskPhase, threadTaskStartProblem } from "./threadTaskCard.logic";

const isCommandError = Schema.is(AgentdCommandError);

/** Why Engine refused to start it, by Engine's code: its own words can name folders. */
export function RefusedStartReason({
  environmentId,
  code,
  worker,
}: {
  /** The task's machine, whose settings the link opens. */
  readonly environmentId: EnvironmentId;
  readonly code: string | undefined;
  readonly worker: string | null;
}) {
  const tool = workerName(worker);
  switch (code) {
    case "folder_not_trusted":
      return <T>Claude Code needs your permission to work in this project before it can start.</T>;
    case "codex_sandbox_read_only":
      return (
        <T>
          Codex may only read files here, and this task has to change some. Once Codex may write in
          this project, the task starts by itself.
        </T>
      );
    case "codex_not_approved":
      return (
        <T>
          Codex isn’t connected to LibraOS Engine on this machine. Once it is, the task starts by
          itself.
        </T>
      );
    case "provider_not_bound":
      return (
        <T>
          The model provider this task uses isn’t set up. Set it up in{" "}
          <Link
            to="/settings/workers"
            search={{ machine: environmentId, taskMachine: true }}
            hash="worker-providers"
            className="underline"
          >
            Settings → Workers
          </Link>
          , and the task starts by itself.
        </T>
      );
    case "not_signed_in":
      if (tool === null) break;
      return (
        <T>
          <Var>{tool}</Var> isn’t signed in on this machine. Sign in to it, and the task starts by
          itself.
        </T>
      );
    case "parent_not_started":
      return (
        <T>
          This task builds on another one that hasn’t finished. It starts by itself once that one is
          done.
        </T>
      );
    case "parent_closed":
      return (
        <T>
          The task this one builds on ended with nothing to build on, so this one won’t start.
          Cancel it, or ask for the work again as a task of its own.
        </T>
      );
  }
  return <T>The worker couldn’t start. Details has the reason.</T>;
}

/** For a start that failed as no agent was found. */
export function InstallAgentHint() {
  return (
    <span className="text-muted-foreground">
      <T>Install Claude Code or Codex on this machine and sign in, then Retry.</T>
    </span>
  );
}

const isWorker = (value: string | null): value is AgentdWorkerTool =>
  value === "claude" ||
  value === "codex" ||
  value === "opencode" ||
  value === "pi" ||
  value === "antigravity";

/**
 * Retry, or Trust and start: a refused untrusted folder asks before Claude Code may work there, then
 * starts this task; Engine starts the others that waited for it. Trust asks unless the checkout
 * itself is trusted, as a parent's trust may not reach the worker's worktree. Retry reports why it failed, so the card can offer Trust for it.
 */
export function RetryStartButton({
  environmentId,
  id,
  worker,
  trust = false,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly id: AgentdHandoffId;
  readonly worker: string | null;
  readonly trust?: boolean;
  readonly onError?: (error: string | null) => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const canStart = useAtomValue(agentdEnvironment.retryStart.permissionAtom(environmentId));
  const defaultWorker = useAgentdStatus(environmentId).data?.defaultWorker ?? null;
  const { retryStart } = useAgentdCommands();
  const task = useAgentdTask(id, environmentId).data;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reasonText = useReasonText();
  const [folder, setFolder] = useState<string | null>(null);
  if (!canStart) return null;
  const chosen: AgentdWorkerTool = isWorker(worker) ? worker : (defaultWorker ?? "claude");

  const fail = (message: string, shown = message) => {
    setError(shown);
    // Trust stays offered after a failure of its own.
    if (!trust) onError?.(message);
  };

  const start = async (trustedFolder?: string) => {
    setFolder(null);
    setPending(true);
    setError(null);
    const result = await retryStart({
      environmentId,
      input: {
        id,
        action: task?.parked !== undefined ? "parked" : "queued",
        worker: chosen,
        ...(trustedFolder ? { trustedFolder } : {}),
        ...(trust ? { confirmTrust: true as const } : {}),
      },
    });
    setPending(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      if (isCommandError(failure) && failure.untrustedFolder !== undefined) {
        setFolder(failure.untrustedFolder);
        return;
      }
      fail(formatEnvironmentQueryError(result.cause, resolve));
      return;
    }
    if (!result.value.started) {
      // Engine's own words can name folders: the task's Details have them.
      const plain = gt`LibraOS Engine could not start the task.`;
      fail(result.value.note ?? plain, plain);
      return;
    }
    onError?.(null);
  };

  return (
    <>
      <Button
        size="xs"
        variant={trust ? "default" : "outline"}
        disabled={pending}
        onClick={() => void start()}
      >
        {trust ? <T>Trust and start</T> : <T>Retry</T>}
      </Button>
      {error ? (
        <span role="alert" className="wrap-anywhere text-destructive">
          {reasonText(error)}
        </span>
      ) : null}
      <ClaudeTrustDialog
        folder={folder}
        onTrust={() => void start(folder ?? undefined)}
        onCancel={() => setFolder(null)}
      />
    </>
  );
}

/**
 * A task that failed to start, in Background tasks: the card's sentence and its start actions, from
 * the card's own rules. For a task `isFailedStart` names.
 */
export function RefusedStartNotice({
  row,
  task,
  environmentId,
}: {
  readonly row: AgentdTaskRow;
  readonly task: AgentdTask;
  readonly environmentId: EnvironmentId;
}) {
  const [retryError, setRetryError] = useState<string | null>(null);
  const canStart = useAtomValue(agentdEnvironment.retryStart.permissionAtom(environmentId));
  // Its placement's fixes and a stopped worker's are not start actions: the row has its own.
  const fixes = threadTaskFixes({
    phase: threadTaskPhase(row, task),
    reason: null,
    member: false,
    offer: { id: task.id },
    route: null,
    startProblem: task.startProblem ?? threadTaskStartProblem(task),
    startProblemCode: task.startProblemCode,
    retryError,
  });
  const trust = fixes.some((fix) => fix.kind === "trust-folder");
  return (
    <div className="space-y-1.5 text-xs">
      <p className="text-warning-foreground">
        <RefusedStartReason
          environmentId={environmentId}
          code={
            trust || isUntrustedProblem(task.startProblem, task.startProblemCode)
              ? "folder_not_trusted"
              : task.startProblemCode
          }
          worker={task.workerTool}
        />
      </p>
      {trust || fixes.some((fix) => fix.kind === "retry") ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {canStart && fixes.some((fix) => fix.kind === "install-agent") ? (
            <InstallAgentHint />
          ) : null}
          <RetryStartButton
            key={trust ? "trust" : "retry"}
            environmentId={environmentId}
            id={task.id as AgentdHandoffId}
            worker={task.workerTool}
            trust={trust}
            onError={setRetryError}
          />
        </div>
      ) : null}
    </div>
  );
}
