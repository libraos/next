import type { AgentdBlockingTask, AgentdProviderRefusal } from "@t3tools/contracts/agentd";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { useState } from "react";

import { useLibraosGatewayConnected } from "~/lib/libraosGatewayState";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { useReasonText } from "./amounts";
import { ClaudeTrustDialog } from "./ClaudeTrustDialog";
import { BlockedTaskStart } from "./BlockedTaskStart";
import { ProviderRefusedStart, providerRefusalOf } from "./ProviderRefusedStart";
import { CloudGitHubRefusal } from "./CloudGitHubAccess";
import {
  StartTaskGitHubAccess,
  useStartTaskCloud,
  useStartTaskGitHubRefusal,
} from "./StartTaskCloud";
import { OfferedCloudTask, openStartTaskDialog, replaceQuestion } from "./StartTaskDialog";
import { type TaskFields, unavailableCheckOf } from "./startTask.logic";
import { startedPlacement } from "./taskStarted";
import {
  TaskAcceptRepair,
  TaskPlanSummary,
  type TaskStartOutcome,
  type TaskStartRoute,
  useTaskDefaults,
  useTaskDirectory,
  UnavailableCheckNotice,
  useTaskPlan,
} from "./taskPlan";

/** A task the session's agent drafted, shown in the conversation to start with one look. */
export function TaskDraftCard({
  threadRef,
  fields,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly fields: TaskFields;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const reasonText = useReasonText();
  const { cwd, thread } = useTaskDirectory(threadRef);
  const defaults = useTaskDefaults(cwd, threadRef.environmentId, fields.size);
  const gatewayConnected = useLibraosGatewayConnected(threadRef.environmentId);
  const cloud = useStartTaskCloud(cwd, threadRef.environmentId, {
    estimate: defaults?.estimate ?? null,
    gatewayConnected,
    modelInstanceId: thread?.modelSelection.instanceId,
    // The card runs on the checkout's origin; Edit opens the dialog with the repository list.
    listRepositories: false,
  });
  // Criteria shortened to fit, their full text in the goal or `trimmed` of them cut: shown for review.
  const [repaired, setRepaired] = useState<{
    readonly fields: TaskFields;
    readonly trimmed: number | null;
  } | null>(null);
  const plan = useTaskPlan({
    threadRef,
    cwd,
    fields: repaired?.fields ?? fields,
    checkEdited: true,
    defaults,
    cloud,
  });
  const githubRefusal = useStartTaskGitHubRefusal(cloud);
  const [result, setResult] = useState<string | null>(null);
  const [startedId, setStartedId] = useState<string | null>(null);
  // A cloud task agentd saved but didn't confirm: followed until the synced list shows it started.
  const [offered, setOffered] = useState<string | null>(null);
  const [replaceSubmission, setReplaceSubmission] = useState<string | null>(null);
  // The folder Claude Code needs trusted, and the route the refused Start asked for.
  const [untrusted, setUntrusted] = useState<{
    readonly folder: string;
    readonly route: TaskStartRoute;
  } | null>(null);
  const [blocking, setBlocking] = useState<AgentdBlockingTask | null>(null);
  const [providerRefusal, setProviderRefusal] = useState<AgentdProviderRefusal | null>(null);

  // The flag beside the check says a refusal of that check; any other error stays visible.
  const checkFlagged =
    plan.unavailableCheck !== null &&
    startedId === null &&
    unavailableCheckOf(result)?.command === plan.unavailableCheck.command;

  function settle(outcome: TaskStartOutcome) {
    setBlocking(outcome.kind === "offered" ? (outcome.task.blocking ?? null) : null);
    setProviderRefusal(
      outcome.kind === "offered"
        ? (outcome.task.providerRefusal ?? null)
        : outcome.kind === "failed"
          ? providerRefusalOf(outcome.error)
          : null,
    );
    switch (outcome.kind) {
      case "started":
        setResult(null);
        setStartedId(outcome.task.id);
        useRightPanelStore.getState().open(rightPanelHostRef(threadRef), "background-tasks");
        toastManager.add({
          type: "success",
          title: gt`Started task ${{ taskId: outcome.task.id }}.`,
          ...startedPlacement(outcome.task, resolve),
        });
        return;
      case "offered":
        setStartedId(outcome.task.id);
        // An earlier submission's task agentd found is not this draft's to follow; one Engine
        // placed in Cloud Workers is, as an explicit cloud offer.
        if ((cloud.enabled || outcome.task.placement === "cloud") && outcome.task.earlier !== true)
          setOffered(outcome.task.id);
        if (outcome.task.cloudGitHubRefusal !== undefined) {
          githubRefusal.report(outcome.task.cloudGitHubRefusal, true);
        } else {
          setResult(
            outcome.task.note ??
              gt`Task ${{ taskId: outcome.task.id }} was offered but did not start.`,
          );
        }
        return;
      case "refused":
        setResult(outcome.reason);
        return;
      case "github-refused":
        githubRefusal.report(outcome.reason);
        return;
      case "untrusted":
        setUntrusted({ folder: outcome.folder, route: outcome.route });
        return;
      case "failed":
        setReplaceSubmission(outcome.replaceSubmission);
        setResult(
          outcome.replaceSubmission !== null
            ? replaceQuestion(gt)
            : outcome.error instanceof Error
              ? outcome.error.message
              : gt`LibraOS Engine could not start the task.`,
        );
    }
  }

  async function start(
    replacing: string | null = null,
    trustClaudeFolder = false,
    route: TaskStartRoute = {},
  ) {
    setResult(null);
    githubRefusal.clear();
    setReplaceSubmission(null);
    setUntrusted(null);
    const outcome = await plan.start(replacing, trustClaudeFolder, route);
    if (outcome !== null) settle(outcome);
  }

  return (
    <section
      aria-label={gt`Drafted task`}
      className="my-1 min-w-0 space-y-2 rounded-lg border border-border p-3"
    >
      <p className="wrap-anywhere whitespace-pre-wrap text-sm font-medium">{plan.filled.goal}</p>
      <TaskPlanSummary
        plan={plan}
        onStart={startedId === null ? (route) => void start(null, false, route) : undefined}
      />
      {startedId === null ? (
        <TaskAcceptRepair
          plan={plan}
          cloud={cloud.enabled || cloud.waiting}
          disabled={plan.starting}
          onRepair={(repairedFields, trimmed) => setRepaired({ fields: repairedFields, trimmed })}
        />
      ) : null}
      {repaired !== null && startedId === null ? (
        <p role="status" className="text-muted-foreground text-xs">
          {repaired.trimmed === null
            ? gt`The acceptance criteria were shortened to fit, each with its full text in the goal. Review them with Edit, or Start.`
            : gt`${plural({ count: repaired.trimmed }, { "=1": "One acceptance criterion was cut short to fit, ending in …, and its cut text is dropped.", other: part`${{ count: repaired.trimmed }} acceptance criteria were cut short to fit, each ending in …, and their cut text is dropped.` })} Review them with Edit, or Start.`}
        </p>
      ) : null}
      {githubRefusal.reason === null && startedId === null ? (
        <StartTaskGitHubAccess cloud={cloud} />
      ) : null}
      {plan.unavailableCheck !== null && startedId === null ? (
        <UnavailableCheckNotice
          check={plan.unavailableCheck}
          starting={plan.starting}
          canStartWithoutCheck={plan.readyWithoutCheck}
          onEdit={() => openStartTaskDialog(threadRef, plan.editable)}
          onStartWithoutCheck={() => void start(null, false, { noCheck: true })}
        />
      ) : null}
      <ClaudeTrustDialog
        folder={untrusted?.folder ?? null}
        onTrust={() => void start(null, true, untrusted?.route)}
        onCancel={() => setUntrusted(null)}
      />
      {providerRefusal !== null && plan.worker !== null ? (
        <div role="status" className="text-xs">
          <ProviderRefusedStart
            environmentId={threadRef.environmentId}
            taskId={startedId}
            worker={plan.worker}
            refusal={providerRefusal}
            onResult={(task) => settle({ kind: task.started ? "started" : "offered", task })}
            onRetry={() => void start()}
          />
        </div>
      ) : startedId !== null && blocking !== null && plan.worker !== null ? (
        <div role="status" className="text-xs">
          <BlockedTaskStart
            key={blocking.id}
            environmentId={threadRef.environmentId}
            taskId={startedId}
            worker={plan.worker}
            blocking={blocking}
            onResult={(task) => settle({ kind: task.started ? "started" : "offered", task })}
          />
        </div>
      ) : githubRefusal.reason !== null ? (
        <OfferedCloudTask environmentId={threadRef.environmentId} taskId={offered}>
          <CloudGitHubRefusal
            environmentId={threadRef.environmentId}
            reason={githubRefusal.reason}
            repository={githubRefusal.repository}
            onConnected={cloud.refreshGitHub}
          />
        </OfferedCloudTask>
      ) : result !== null && !checkFlagged ? (
        <OfferedCloudTask environmentId={threadRef.environmentId} taskId={offered}>
          <p role="status" className="wrap-anywhere whitespace-pre-wrap text-xs">
            {reasonText(result)}
          </p>
        </OfferedCloudTask>
      ) : null}
      {startedId === null && cloud.enabled && replaceSubmission !== null ? (
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!plan.ready || plan.starting || githubRefusal.blocksStart}
            onClick={() => void start(replaceSubmission)}
          >
            {plan.starting ? <T>Starting…</T> : <T>Replace</T>}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={plan.starting}
            onClick={() => {
              setResult(null);
              setReplaceSubmission(null);
            }}
          >
            <T>Don’t replace</T>
          </Button>
        </div>
      ) : startedId === null ? (
        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            disabled={!plan.ready || plan.starting || githubRefusal.blocksStart}
            onClick={() => void start()}
          >
            {plan.starting ? <T>Starting…</T> : <T>Start</T>}
          </Button>
          {cloud.waiting && cloud.unreachable ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={plan.starting}
              onClick={cloud.refresh}
            >
              <T>Retry</T>
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={plan.starting}
            onClick={() => openStartTaskDialog(threadRef, plan.editable)}
          >
            <T>Edit</T>
          </Button>
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          {gt`Task ${{ taskId: startedId }} is in Background tasks.`}
        </p>
      )}
    </section>
  );
}
