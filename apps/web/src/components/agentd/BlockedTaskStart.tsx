import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  AgentdBlockingTask,
  AgentdStartTaskResult,
  AgentdWorkerTool,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";
import { useReasonText } from "./amounts";

import { agentdEnvironment, useAgentdCommands } from "~/lib/agentdState";
import { Button } from "../ui/button";

/**
 * A Start agentd refused because another open task holds the folder: which task, and the person's
 * choice to release it (only when no worker of it runs) or to start anyway.
 */
export function BlockedTaskStart({
  environmentId,
  taskId,
  worker,
  blocking,
  queued,
  onResult,
}: {
  readonly environmentId: EnvironmentId;
  readonly taskId: string;
  readonly worker: AgentdWorkerTool;
  readonly blocking: AgentdBlockingTask;
  readonly queued?: true;
  /** Started, or refused again (perhaps by another task). */
  readonly onResult: (result: AgentdStartTaskResult) => void;
}) {
  const gt = useGT();
  const canStart = useAtomValue(agentdEnvironment.retryStart.permissionAtom(environmentId));
  const { retryStart } = useAgentdCommands();
  const [busy, setBusy] = useState(false);
  const reasonText = useReasonText();
  const [error, setError] = useState<string | null>(null);

  async function retry(action: "release" | "force") {
    setBusy(true);
    setError(null);
    const result = await retryStart({
      environmentId,
      input: { id: taskId, worker, action, blocking: blocking.id, ...(queued ? { queued } : {}) },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error ? failure.message : gt`LibraOS Engine could not start the task.`,
      );
      return;
    }
    onResult(result.value);
  }

  return (
    <div className="space-y-2">
      <p>
        {blocking.goal
          ? gt`Another task, “${{ goal: blocking.goal }}” (${{ taskId: blocking.id }}), already holds this folder.`
          : gt`Another task, ${{ taskId: blocking.id }}, already holds this folder.`}{" "}
        {blocking.running
          ? gt`Its worker is still running, so it can’t be released here. Start anyway runs both tasks in this folder.`
          : gt`It has no worker running. Release it to cancel it, or start anyway to run both.`}
      </p>
      {error !== null ? (
        <p className="wrap-anywhere whitespace-pre-wrap">{reasonText(error)}</p>
      ) : null}
      <div className="flex gap-2">
        {blocking.running ? null : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy || !canStart}
            onClick={() => void retry("release")}
          >
            <T>Release it</T>
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !canStart}
          onClick={() => void retry("force")}
        >
          <T>Start anyway</T>
        </Button>
      </div>
    </div>
  );
}
