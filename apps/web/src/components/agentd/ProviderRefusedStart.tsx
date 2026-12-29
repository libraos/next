import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AgentdProviderRefusal,
  type AgentdStartTaskResult,
  type AgentdWorkerTool,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdCommands, useAgentdWorkerProviders } from "~/lib/agentdState";
import { Button } from "../ui/button";
import { useReasonText } from "./amounts";
import { TASK_WORKERS } from "./startTask.logic";
import { WorkerProviderEditor } from "./WorkerProviderSettings";

/**
 * A Start Engine refused because the worker tool has no usable provider binding: why, a way to
 * bind it here or in Settings, and Start again for the same task, so nothing is typed twice.
 */
export function ProviderRefusedStart({
  environmentId,
  taskId,
  worker,
  refusal,
  onResult,
  onRetry,
  parked,
}: {
  readonly environmentId: EnvironmentId;
  /** The task Engine holds; null when it refused the offer, so Start again offers the draft anew. */
  readonly taskId: string | null;
  readonly worker: AgentdWorkerTool;
  readonly refusal: AgentdProviderRefusal;
  readonly onResult: (result: AgentdStartTaskResult) => void;
  readonly onRetry?: () => void;
  /** A parked task started anyway is started the same way again. */
  readonly parked?: true;
}) {
  const gt = useGT();
  const canStart = useAtomValue(agentdEnvironment.retryStart.permissionAtom(environmentId));
  const providers = useAgentdWorkerProviders(environmentId);
  const { retryStart } = useAgentdCommands();
  const [binding, setBinding] = useState(false);
  const [busy, setBusy] = useState(false);
  const reasonText = useReasonText();
  const [error, setError] = useState<string | null>(null);
  const name = TASK_WORKERS[refusal.tool];
  const provider = providers.data?.tools.find((entry) => entry.tool === refusal.tool);

  async function startAgain() {
    if (taskId === null) return onRetry?.();
    setBusy(true);
    setError(null);
    const result = await retryStart({
      environmentId,
      input: { id: taskId, worker, action: parked ? "parked" : "queued" },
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
        {refusal.problem === "unbound"
          ? gt`This task sends ${{ name }}’s model requests through a provider, and none is bound on this computer.`
          : gt`${{ name }}’s provider is bound, but its key can’t be used.`}{" "}
        <T>
          An owner binds it here or in{" "}
          <Link
            to="/settings/workers"
            search={{ machine: environmentId, taskMachine: true }}
            hash="worker-providers"
            className="underline"
          >
            Settings → Workers
          </Link>
          , then Start again runs this same task.
        </T>
      </p>
      {binding && provider !== undefined ? (
        <div className="rounded-md border border-border p-3">
          <WorkerProviderEditor
            environmentId={environmentId}
            provider={provider}
            onDone={(changed) => {
              setBinding(false);
              if (changed) providers.refresh();
            }}
          />
        </div>
      ) : null}
      {error !== null ? (
        <p className="wrap-anywhere whitespace-pre-wrap">{reasonText(error)}</p>
      ) : null}
      <div className="flex gap-2">
        {binding || provider === undefined ? null : (
          <Button type="button" variant="outline" size="sm" onClick={() => setBinding(true)}>
            {provider.requests.length > 0 ? <T>Review request</T> : <T>Bind provider</T>}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !canStart}
          onClick={() => void startAgain()}
        >
          <T>Start again</T>
        </Button>
      </div>
    </div>
  );
}

const isProviderRefusal = Schema.is(AgentdProviderRefusal);

/** The provider refusal a failed Start carries, from Engine's offer or dispatch. */
export function providerRefusalOf(error: unknown): AgentdProviderRefusal | null {
  const refusal =
    typeof error === "object" && error !== null && "providerRefusal" in error
      ? error.providerRefusal
      : null;
  return isProviderRefusal(refusal) ? refusal : null;
}
