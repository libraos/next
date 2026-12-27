import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import {
  type AgentdBlockingTask,
  type AgentdProviderRefusal,
  AgentdCommandError,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { AgentdRunTasksOn } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages, plural, part } from "gt-react";
import { type ReactNode, useId, useState } from "react";

import { agentdEnvironment, useAgentdCommands, useAgentdTasks } from "~/lib/agentdState";
import { useLibraosGatewayConnected } from "~/lib/libraosGatewayState";
import { newMessageId } from "~/lib/utils";
import { rightPanelHostRef, useRightPanelStore } from "~/rightPanelStore";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useThreadProjection } from "~/state/entities";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { useReasonText } from "./amounts";
import { ClaudeTrustDialog } from "./ClaudeTrustDialog";
import { WorkerCapabilityNote } from "./WorkerCapabilityNote";
import { GitIdentitySetup } from "./GitIdentitySetup";
import { BlockedTaskStart } from "./BlockedTaskStart";
import { ProviderRefusedStart, providerRefusalOf } from "./ProviderRefusedStart";
import { CloudWorkersSetup } from "./CloudWorkersSetup";
import { CloudGitHubRefusal } from "./CloudGitHubAccess";
import { InstallGitHubAppButton, isLibraosJobApi } from "./GitHubAppInstall";
import {
  sameRepository,
  StartTaskCloud,
  StartTaskGitHubAccess,
  useStartTaskCloud,
  useStartTaskGitHubRefusal,
} from "./StartTaskCloud";
import { PendingCloudKeyFiles } from "./PendingCloudKeyFiles";
import { StartTaskOthers } from "./StartTaskOthers";
import {
  cloudOfferStarted,
  conversationTaskDraft,
  EMPTY_TASK_FIELDS,
  refusalLine,
  TASK_ACCEPT_LIMIT,
  TASK_BUDGET_LIMIT,
  TASK_DRAFT_PROMPT,
  TASK_ISSUE_LIMIT,
  TASK_TEXT_LIMIT,
  TASK_WORKERS,
  type TaskFields,
  unavailableCheckOf,
} from "./startTask.logic";
import {
  TaskPlanSummary,
  type TaskStartOutcome,
  useTaskDefaults,
  useTaskDirectory,
  TaskAcceptRepair,
  type TaskStartRoute,
  UnavailableCheckNotice,
  useTaskPlan,
} from "./taskPlan";
import { startedPlacement } from "./taskStarted";

const isCommandError = Schema.is(AgentdCommandError);

/** How Hand to a worker was opened: where to run, and whether the fields carry their own check. */
export interface StartTaskDialogOptions {
  readonly runOn?: AgentdRunTasksOn;
  /** Only a goal is given, so the suggested check still fills the empty check. */
  readonly suggestCheck?: boolean;
}

const dialogState = Atom.make<{
  readonly threadRef: ScopedThreadRef;
  readonly fields: TaskFields | null;
  readonly options: StartTaskDialogOptions;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("agentd:start-task-dialog"));

/** Opens Start task for the session, with fields from a task card's draft when given. */
/** The question for agentd's replaceSubmission refusal, in the user's language. */
export function replaceQuestion(gt: ReturnType<typeof useGT>): string {
  return gt`LibraOS Engine hasn’t confirmed your last cloud submission for this project, and it may still start. Replace it with this one? If it started, this one isn’t sent.`;
}

export function openStartTaskDialog(
  threadRef: ScopedThreadRef,
  fields: TaskFields | null = null,
  options: StartTaskDialogOptions = {},
) {
  appAtomRegistry.set(dialogState, { threadRef, fields, options });
}

/**
 * The refusal shown for a cloud task agentd saved but didn't confirm, until the synced task list
 * shows it started. Its subscription runs the server's cloud sync fallback, tasks pane closed or
 * not. taskId is null for no task to follow, such as an earlier submission's.
 */
export function OfferedCloudTask(props: {
  environmentId: EnvironmentId;
  taskId: string | null;
  children: ReactNode;
}) {
  return props.taskId === null ? (
    props.children
  ) : (
    <SyncedCloudTask {...props} taskId={props.taskId} />
  );
}

function SyncedCloudTask({
  environmentId,
  taskId,
  children,
}: {
  environmentId: EnvironmentId;
  taskId: string;
  children: ReactNode;
}) {
  const gt = useGT();
  const { data } = useAgentdTasks(environmentId);
  const started = cloudOfferStarted(data, taskId);
  if (!started) return children;
  return (
    <p role="status" className="text-muted-foreground text-sm">
      {gt`Task ${{ taskId }} started in Cloud Workers. Check Background tasks for its progress.`}
    </p>
  );
}

export function useCanStartTask(environmentId: EnvironmentId | null) {
  return useAtomValue(agentdEnvironment.startTask.permissionAtom(environmentId));
}

export function StartTaskDialogHost() {
  const opened = useAtomValue(dialogState);
  return (
    <>
      <PendingCloudKeyFiles />
      {opened === null ? null : (
        <StartTaskDialog
          key={scopedThreadKey(opened.threadRef)}
          threadRef={opened.threadRef}
          initialFields={opened.fields}
          options={opened.options}
          onClose={() => appAtomRegistry.set(dialogState, null)}
        />
      )}
    </>
  );
}

/** This machine's running workers against agentd's `dispatch.max_workers`, both read now. */
function LocalWorkerUsage({
  environmentId,
  max,
}: {
  readonly environmentId: EnvironmentId;
  readonly max: number;
}) {
  const gt = useGT();
  const { data } = useAgentdTasks(environmentId);
  if (!data) return null;
  const running = data.filter((row) => row.runsOn === "local" && row.workerRunning).length;
  return (
    <p className="text-muted-foreground text-xs">
      {gt`Local workers: ${{ running }} of ${{ max }} running`}
    </p>
  );
}

function TaskField({
  label,
  id,
  reason,
  children,
}: {
  readonly label: string;
  readonly id: string;
  readonly reason?: string | null;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {reason && (
        <p id={`${id}-reason`} className="text-muted-foreground text-xs">
          {reason}
        </p>
      )}
    </div>
  );
}

function StartTaskDialog({
  threadRef,
  initialFields,
  options,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly initialFields: TaskFields | null;
  readonly options: StartTaskDialogOptions;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const reasonText = useReasonText();
  const id = useId();
  const { environmentId, threadId } = threadRef;
  const { thread, cwd } = useTaskDirectory(threadRef);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [editedFields, setEditedFields] = useState<TaskFields | null>(initialFields);
  // Criteria trimmed in place to fit, noted until the person edits them.
  const [trimmed, setTrimmed] = useState<{
    readonly accept: string;
    readonly count: number;
  } | null>(null);
  const [checkEdited, setCheckEdited] = useState(
    initialFields !== null && options.suggestCheck !== true,
  );
  // A hand-filled task starts with its inputs open; a drafted one starts as its summary.
  const [editing, setEditing] = useState(initialFields === null);
  const [draft, setDraft] = useState<{ messageId: MessageId; previous: TaskFields } | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [offeredId, setOfferedId] = useState<string | null>(null);
  // An earlier submission's task agentd found: not followed as this draft's start.
  const [offeredEarlier, setOfferedEarlier] = useState(false);
  // Engine placed an automatic task in Cloud Workers but didn't confirm it: followed, never
  // retried here, as an explicit cloud offer is.
  const [offeredRouted, setOfferedRouted] = useState(false);
  // Started here for money the preview didn't foresee: open for the allowance prompt.
  const [startedId, setStartedId] = useState<string | null>(null);
  // The open task agentd named when it refused the dispatch: Release it or Start anyway.
  const [blocking, setBlocking] = useState<AgentdBlockingTask | null>(null);
  // The worker tool has no usable provider binding: bind it, then Start again.
  const [providerRefusal, setProviderRefusal] = useState<AgentdProviderRefusal | null>(null);
  // An earlier cloud offer whose outcome is unknown: Start checks agentd before offering again.
  const [outcomeUnknown, setOutcomeUnknown] = useState(false);
  // The earlier submission agentd asked to replace, and the repository it was for.
  const [replace, setReplace] = useState<{
    readonly id: string;
    readonly repository: string | null;
  } | null>(null);
  const [privateFile, setPrivateFile] = useState<string | null>(null);
  const [fixingFile, setFixingFile] = useState(false);
  // The folder Claude Code needs trusted, and the route the refused Start asked for.
  const [untrusted, setUntrusted] = useState<{
    readonly folder: string;
    readonly route: TaskStartRoute;
  } | null>(null);
  const { cloudKeyFileFix, retryStart } = useAgentdCommands();
  const canRetry = useAtomValue(agentdEnvironment.retryStart.permissionAtom(environmentId));
  const [retrying, setRetrying] = useState(false);
  const projection = useThreadProjection(draft === null ? null : threadRef)?.projection;
  const reply = draft === null ? null : conversationTaskDraft(projection, draft.messageId);
  const drafting = reply?.kind === "waiting";
  const fields =
    editedFields ?? (reply?.kind === "ready" ? reply.fields : draft?.previous) ?? EMPTY_TASK_FIELDS;
  const defaults = useTaskDefaults(cwd, environmentId, fields.size);
  const gatewayConnected = useLibraosGatewayConnected(environmentId);
  const cloud = useStartTaskCloud(cwd, environmentId, {
    estimate: defaults?.estimate ?? null,
    gatewayConnected,
    runOn: options.runOn,
    modelInstanceId: thread?.modelSelection.instanceId,
    // A repository chosen or typed in the inputs keeps them open, its GitHub step with it.
    onRepositoryInput: () => setEditing(true),
  });
  const githubRefusal = useStartTaskGitHubRefusal(cloud);
  // A Replace answers for the repository it was asked about: sent to another, it would start a
  // second job beside the one that may still run.
  const replaceSubmission =
    replace !== null && sameRepository(replace.repository, cloud.repository) ? replace.id : null;
  const offeredCloud = offeredId !== null && (cloud.enabled || offeredRouted);
  const plan = useTaskPlan({
    threadRef,
    cwd,
    fields,
    checkEdited: checkEdited || reply?.kind === "ready",
    defaults,
    cloud,
  });
  // The flag beside the check says a refusal of that check; any other error, or one of a check
  // not shown, or a flag that isn't rendered, stays visible.
  const checkFlagged =
    plan.unavailableCheck !== null &&
    offeredId === null &&
    unavailableCheckOf(startError)?.command === plan.unavailableCheck.command;
  const shownError =
    (replace !== null && replaceSubmission === null) || checkFlagged ? null : startError;
  const { canStart, filled, validation, worker, starting } = plan;
  const goalReason =
    validation.goal === "required"
      ? gt`Enter a goal.`
      : validation.goal === "invalid"
        ? gt`Enter a goal that does not begin with a dash or contain a NUL character.`
        : null;
  const checkReason =
    validation.check === "required" && !cloud.enabled
      ? gt`Enter a check command.`
      : validation.check === "invalid"
        ? gt`Enter a check command that does not begin with a dash or contain a NUL character.`
        : null;
  const budgetReason =
    validation.budget === "invalid"
      ? gt`Enter a positive budget such as 30m, $2, or 30m,$2.`
      : validation.budget === "no-prices"
        ? plan.noPricesReason
        : null;
  // Not a problem, so it does not open the inputs: why the default names no dollars.
  const budgetHint =
    budgetReason ??
    (plan.dollarBudgets === false
      ? gt`No dollar limit: LibraOS Engine on this machine has no model prices.`
      : null);
  const acceptReason =
    validation.accept === "invalid"
      ? gt`Use at most ${{ limit: TASK_ACCEPT_LIMIT }} acceptance criteria, one per line, with no leading dashes or NUL characters.`
      : null;
  const issueReason = validation.issue ? gt`Use the format OWNER/REPO#123.` : null;
  const keysMissing = cloud.enabled && cloud.modelAccess !== "libraos" && cloud.input === null;
  const showInputs =
    editing ||
    goalReason !== null ||
    checkReason !== null ||
    plan.unavailableCheck !== null ||
    budgetReason !== null ||
    acceptReason !== null ||
    issueReason !== null ||
    keysMissing ||
    // Only the inputs choose a repository, or show the GitHub step its list needs first.
    (cloud.enabled &&
      (cloud.repository === null ||
        cloud.repositoryProblem === "entering" ||
        cloud.listReason !== null)) ||
    (cloud.waiting && cloud.unreachable) ||
    (cloud.enabled && !cloud.budgetValid);
  const taken = offeredId !== null || startedId !== null;
  const disabled = starting || drafting || taken || !plan.ready || githubRefusal.blocksStart;
  // A local task agentd saved but didn't dispatch: Retry dispatches it, never offering it again.
  const retryable =
    offeredId !== null && blocking === null && !offeredCloud && worker !== null && canRetry;
  const missing = disabled && !starting && !drafting && !taken ? plan.missing : null;
  const githubId =
    cloud.githubProblem !== null || cloud.listReason !== null || githubRefusal.reason !== null
      ? `${id}-github`
      : undefined;
  // agentd's own refusal is raw CLI text: one plain line, the rest folded below it.
  const refusal = offeredId !== null && startError !== null ? refusalLine(startError) : null;
  const draftDisabled =
    thread === null ||
    threadRuntimeIsActive(thread.runtime) ||
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    !canStart;

  function showFailure(error: unknown, fallback: string) {
    return error instanceof Error ? error.message : fallback;
  }

  async function requestDraft() {
    if (draftDisabled || drafting || starting || taken || thread === null) return;
    const messageId = newMessageId();
    setDraftError(null);
    setEditedFields(null);
    setDraft({ messageId, previous: fields });
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: { messageId, role: "user", text: TASK_DRAFT_PROMPT, attachments: [] },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: "default",
        dispatchMode: "start",
        createdAt: new Date().toISOString(),
      },
    });
    if (result._tag === "Failure") {
      setDraft(null);
      setEditedFields(fields);
      setDraftError(
        showFailure(
          squashAtomCommandFailure(result),
          gt`Could not ask the session’s agent for a draft.`,
        ),
      );
    }
  }

  function settle(outcome: TaskStartOutcome) {
    setProviderRefusal(
      outcome.kind === "offered"
        ? (outcome.task.providerRefusal ?? null)
        : outcome.kind === "failed"
          ? providerRefusalOf(outcome.error)
          : null,
    );
    switch (outcome.kind) {
      case "refused":
        setStartError(outcome.reason);
        return;
      case "github-refused":
        githubRefusal.report(outcome.reason);
        return;
      case "untrusted":
        setUntrusted({ folder: outcome.folder, route: outcome.route });
        return;
      case "failed":
        setOutcomeUnknown(outcome.outcomeUnknown);
        setReplace(
          outcome.replaceSubmission === null
            ? null
            : { id: outcome.replaceSubmission, repository: cloud.repository },
        );
        setPrivateFile(outcome.privateFile ?? null);
        setStartError(
          outcome.replaceSubmission !== null
            ? replaceQuestion(gt)
            : showFailure(outcome.error, gt`LibraOS Engine could not start the task.`),
        );
        return;
      case "offered":
        setOutcomeUnknown(false);
        setReplace(null);
        setOfferedId(outcome.task.id);
        setOfferedEarlier(outcome.task.earlier === true);
        setOfferedRouted(outcome.task.placement === "cloud");
        setBlocking(outcome.task.blocking ?? null);
        if (outcome.task.cloudGitHubRefusal !== undefined) {
          githubRefusal.report(outcome.task.cloudGitHubRefusal, true);
        } else {
          setStartError(outcome.task.note ?? gt`LibraOS Engine did not dispatch the task.`);
        }
        return;
      case "started":
        useRightPanelStore.getState().open(rightPanelHostRef(threadRef), "background-tasks");
        toastManager.add({
          type: "success",
          title: gt`Started task ${{ taskId: outcome.task.id }}.`,
          ...startedPlacement(outcome.task, resolve),
        });
        if (outcome.allowance === true) setStartedId(outcome.task.id);
        else onClose();
    }
  }

  // The prompt was seen in this window, started or not: once per window.
  function close() {
    if (plan.allowancePrompt !== null) plan.dismissAllowancePrompt();
    onClose();
  }

  function submit(
    replacing: string | null = null,
    trustClaudeFolder = false,
    route: TaskStartRoute = {},
  ) {
    if (route.noCheck === true ? !plan.readyWithoutCheck || drafting || taken : disabled) return;
    setStartError(null);
    setReplace(null);
    githubRefusal.clear();
    setPrivateFile(null);
    setUntrusted(null);
    void plan.start(replacing, trustClaudeFolder, route).then((outcome) => {
      if (outcome !== null) settle(outcome);
    });
  }

  async function retry(trustedFolder?: string) {
    if (!retryable || retrying) return;
    setRetrying(true);
    setUntrusted(null);
    const result = await retryStart({
      environmentId,
      input: {
        id: offeredId,
        worker,
        action: "queued",
        ...(trustedFolder ? { trustedFolder } : {}),
      },
    });
    setRetrying(false);
    if (result._tag === "Success") {
      settle({ kind: result.value.started ? "started" : "offered", task: result.value });
      return;
    }
    const failure = squashAtomCommandFailure(result);
    if (isCommandError(failure) && failure.untrustedFolder !== undefined) {
      setUntrusted({ folder: failure.untrustedFolder, route: {} });
      return;
    }
    setStartError(showFailure(failure, gt`LibraOS Engine could not start the task.`));
  }

  function fieldProps(field: keyof TaskFields, reason: string | null) {
    const fieldId = `${id}-${field}`;
    return {
      id: fieldId,
      "aria-describedby": reason ? `${fieldId}-reason` : undefined,
      disabled: starting || drafting || taken,
    };
  }
  function updateField<Field extends keyof TaskFields>(field: Field, value: TaskFields[Field]) {
    if (field === "check") setCheckEdited(true);
    // A suggested check stays a suggestion, so it can follow the repository the task runs on.
    setEditedFields({
      ...plan.editable,
      check: checkEdited ? filled.check : fields.check,
      [field]: value,
    });
  }
  const goalProps = fieldProps("goal", goalReason);
  const acceptProps = fieldProps("accept", acceptReason);
  const checkProps = fieldProps("check", checkReason);
  const workerProps = fieldProps("worker", null);
  const budgetProps = fieldProps("budget", budgetHint);
  const issueProps = fieldProps("issue", issueReason);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !plan.startingRef.current) close();
      }}
    >
      <DialogPopup showCloseButton={!starting && !retrying}>
        <DialogHeader>
          <DialogTitle>
            <T>Hand to a worker</T>
          </DialogTitle>
          <DialogDescription>
            <T>Review the task and its budget before starting a worker on your account.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Button
            type="button"
            variant="outline"
            disabled={draftDisabled || drafting || starting || taken}
            onClick={() => void requestDraft()}
          >
            {drafting ? (
              <T>Waiting for the session’s agent…</T>
            ) : (
              <T>Draft from this conversation</T>
            )}
          </Button>
          {draftError !== null || reply?.kind === "failed" ? (
            <p role="status" className="text-muted-foreground text-sm">
              {draftError ??
                gt`The session’s agent did not return a usable draft. You can still fill in the form.`}
            </p>
          ) : null}
          {filled.goal.trim() !== "" ? (
            <p className="wrap-anywhere whitespace-pre-wrap text-sm">{filled.goal.trim()}</p>
          ) : null}
          <TaskAcceptRepair
            plan={plan}
            cloud={cloud.enabled || cloud.waiting}
            disabled={starting || drafting || taken}
            onRepair={(repaired, count) => {
              // A suggested check stays a suggestion, as an edit leaves it.
              setEditedFields({ ...repaired, check: checkEdited ? filled.check : fields.check });
              setTrimmed(count === null ? null : { accept: repaired.accept, count });
              setEditing(true);
            }}
          />
          {trimmed !== null && trimmed.accept === filled.accept ? (
            <p role="status" className="text-muted-foreground text-xs">
              {gt`${plural({ count: trimmed.count }, { "=1": "One acceptance criterion was cut short to fit, ending in …, and its cut text is dropped.", other: part`${{ count: trimmed.count }} acceptance criteria were cut short to fit, each ending in …, and their cut text is dropped.` })} Review them before Start.`}
            </p>
          ) : null}
          {startedId !== null ? (
            <p role="status" className="font-medium text-sm">
              {gt`Started task ${{ taskId: startedId }} on this machine.`}
            </p>
          ) : null}
          {/* With the inputs open, the cloud section beside them has the install button. */}
          <TaskPlanSummary
            plan={{ ...plan, needsGitHubApp: plan.needsGitHubApp && !showInputs }}
            onStart={startedId === null ? (route) => submit(null, false, route) : undefined}
          />
          {!cloud.enabled && !cloud.waiting ? <WorkerCapabilityNote worker={worker} /> : null}
          {!showInputs && githubRefusal.reason === null ? (
            <StartTaskGitHubAccess cloud={cloud} id={githubId} />
          ) : null}
          {plan.gitIdentityMissing && plan.gitIdentity.data !== null ? (
            <GitIdentitySetup
              environmentId={environmentId}
              identity={plan.gitIdentity.data}
              onSaved={plan.gitIdentity.refresh}
            />
          ) : null}
          {plan.maxWorkers !== null &&
          !cloud.enabled &&
          !cloud.waiting &&
          cloud.workspace === null ? (
            <LocalWorkerUsage environmentId={environmentId} max={plan.maxWorkers} />
          ) : null}
          {showInputs && !editing ? null : (
            <Button
              type="button"
              variant="link"
              size="sm"
              aria-expanded={showInputs}
              onClick={() => setEditing(!editing)}
            >
              {showInputs ? <T>Hide details</T> : <T>Edit</T>}
            </Button>
          )}
          {showInputs ? (
            <>
              <TaskField label={gt`Goal`} id={goalProps.id} reason={goalReason}>
                <Textarea
                  {...goalProps}
                  rows={2}
                  maxLength={TASK_TEXT_LIMIT}
                  value={filled.goal}
                  onChange={(event) => updateField("goal", event.target.value)}
                />
              </TaskField>
              <TaskField
                label={gt`Acceptance criteria (one per line)`}
                id={acceptProps.id}
                reason={acceptReason}
              >
                <Textarea
                  {...acceptProps}
                  rows={2}
                  maxLength={TASK_TEXT_LIMIT}
                  value={filled.accept}
                  onChange={(event) => updateField("accept", event.target.value)}
                />
              </TaskField>
              <TaskField
                label={cloud.enabled ? gt`Check command (optional)` : gt`Check command`}
                id={checkProps.id}
                reason={
                  checkReason ??
                  (cloud.enabled && !validation.input.check
                    ? gt`Without a check command, you’ll need to accept the result yourself.`
                    : null)
                }
              >
                <Input
                  {...checkProps}
                  maxLength={TASK_TEXT_LIMIT}
                  value={filled.check}
                  onChange={(event) => updateField("check", event.target.value)}
                />
                {plan.unavailableCheck !== null && offeredId === null ? (
                  <UnavailableCheckNotice
                    check={plan.unavailableCheck}
                    starting={starting}
                    canStartWithoutCheck={plan.readyWithoutCheck && !drafting}
                    onEdit={() => document.getElementById(checkProps.id)?.focus()}
                    onStartWithoutCheck={() => submit(null, false, { noCheck: true })}
                  />
                ) : null}
              </TaskField>
              <StartTaskCloud
                cloud={cloud}
                goal={filled.goal}
                disabled={starting || drafting || taken || !canStart}
                githubId={githubId}
                showGitHubAccess={githubRefusal.reason === null}
              />
              {!cloud.enabled && !cloud.waiting ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <TaskField
                    label={gt`Worker`}
                    id={workerProps.id}
                    reason={
                      plan.workerFromSettings
                        ? gt`From your settings. You can pick another for this task.`
                        : null
                    }
                  >
                    <Select
                      value={worker}
                      items={TASK_WORKERS}
                      disabled={workerProps.disabled}
                      onValueChange={(value) => updateField("worker", value)}
                    >
                      <SelectTrigger id={workerProps.id}>
                        <SelectValue placeholder={gt`Choose a worker`} />
                      </SelectTrigger>
                      <SelectPopup>
                        {Object.entries(TASK_WORKERS).map(([value, label]) => (
                          <SelectItem key={value} value={value}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </TaskField>
                  <TaskField
                    label={cloud.auto ? gt`Budget (optional)` : gt`Budget`}
                    id={budgetProps.id}
                    reason={
                      budgetHint ??
                      (!cloud.auto
                        ? null
                        : cloud.routing.route?.funding === "credits"
                          ? gt`A task in the cloud needs no budget: your account’s suggested budget sets its limit. The minutes still apply on this machine.`
                          : gt`A task in the cloud needs no budget: your plan sets its limit. The minutes still apply on this machine.`)
                    }
                  >
                    <Input
                      {...budgetProps}
                      maxLength={TASK_BUDGET_LIMIT}
                      placeholder={cloud.auto ? plan.autoBudget : "30m,$2"}
                      value={cloud.auto ? fields.budget : filled.budget}
                      onChange={(event) => updateField("budget", event.target.value)}
                    />
                  </TaskField>
                </div>
              ) : null}
              <TaskField label={gt`Working directory`} id={`${id}-cwd`}>
                <Input id={`${id}-cwd`} readOnly value={cwd ?? ""} />
              </TaskField>
              {!cloud.enabled ? (
                <TaskField label={gt`Issue (optional)`} id={issueProps.id} reason={issueReason}>
                  <Input
                    {...issueProps}
                    maxLength={TASK_ISSUE_LIMIT}
                    placeholder="owner/repo#123"
                    value={filled.issue}
                    onChange={(event) => updateField("issue", event.target.value)}
                  />
                </TaskField>
              ) : null}
            </>
          ) : null}
          {!canStart && (
            <p className="text-muted-foreground text-sm">
              <T>This connection cannot start LibraOS Engine tasks.</T>
            </p>
          )}
          {(shownError !== null || githubRefusal.reason !== null) && (
            <OfferedCloudTask
              environmentId={environmentId}
              taskId={offeredCloud && !offeredEarlier ? offeredId : null}
            >
              <div
                role="alert"
                className="space-y-1 rounded-lg border border-destructive/30 p-3 text-sm"
              >
                {/* An earlier submission's task: its note says this draft wasn't sent. */}
                {offeredId !== null && !(offeredCloud && offeredEarlier) && (
                  <p>
                    {offeredCloud
                      ? gt`LibraOS Engine saved task ${{ taskId: offeredId }}, but it didn’t start in Cloud Workers. Check Background tasks for updates before trying again.`
                      : gt`Task ${{ taskId: offeredId }} was offered but did not start.`}
                  </p>
                )}
                {githubRefusal.reason !== null ? (
                  <CloudGitHubRefusal
                    id={githubId}
                    environmentId={environmentId}
                    reason={githubRefusal.reason}
                    repository={githubRefusal.repository}
                    onConnected={cloud.refreshGitHub}
                  />
                ) : providerRefusal !== null && worker !== null ? (
                  <ProviderRefusedStart
                    environmentId={environmentId}
                    taskId={offeredId}
                    worker={worker}
                    refusal={providerRefusal}
                    onResult={(task) =>
                      settle({ kind: task.started ? "started" : "offered", task })
                    }
                    onRetry={() => submit()}
                  />
                ) : offeredId !== null && blocking !== null && worker !== null ? (
                  <BlockedTaskStart
                    key={blocking.id}
                    environmentId={environmentId}
                    taskId={offeredId}
                    worker={worker}
                    blocking={blocking}
                    onResult={(task) =>
                      settle({ kind: task.started ? "started" : "offered", task })
                    }
                  />
                ) : refusal !== null && refusal !== startError?.trim() ? (
                  <>
                    <p className="wrap-anywhere">{refusal}</p>
                    <details className="text-muted-foreground text-xs">
                      <summary className="cursor-pointer">
                        <T>Full message from LibraOS Engine</T>
                      </summary>
                      <pre className="wrap-anywhere mt-1 whitespace-pre-wrap font-mono">
                        {startError}
                      </pre>
                    </details>
                  </>
                ) : (
                  <p className="wrap-anywhere whitespace-pre-wrap">
                    {shownError && reasonText(shownError)}
                  </p>
                )}
                {cloud.enabled && replaceSubmission !== null ? (
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={disabled}
                      onClick={() => submit(replaceSubmission)}
                    >
                      <T>Replace</T>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled}
                      onClick={() => {
                        setStartError(null);
                        setReplace(null);
                      }}
                    >
                      <T>Don’t replace</T>
                    </Button>
                  </div>
                ) : null}
                {cloud.enabled && cloud.canFixKeyFile && privateFile !== null ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || fixingFile}
                    onClick={async () => {
                      setFixingFile(true);
                      const result = await cloudKeyFileFix({
                        environmentId,
                        input: { path: privateFile },
                      });
                      setFixingFile(false);
                      if (result._tag === "Failure") {
                        setStartError(
                          showFailure(
                            squashAtomCommandFailure(result),
                            gt`Couldn’t change the file’s permissions.`,
                          ),
                        );
                        return;
                      }
                      setPrivateFile(null);
                      setStartError(null);
                      cloud.refreshKeyFiles();
                    }}
                  >
                    <T>Fix permissions</T>
                  </Button>
                ) : null}
                {cloud.enabled &&
                isLibraosJobApi(cloud.setup?.setupUrl) &&
                /install the Cloud Workers GitHub App/.test(startError ?? "") ? (
                  <InstallGitHubAppButton />
                ) : null}
                {cloud.enabled &&
                cloud.setup?.problem !== "setup" &&
                /cloud configuration and account key file/.test(startError ?? "") ? (
                  <CloudWorkersSetup
                    environmentId={environmentId}
                    canConfigure={cloud.setup?.canConfigure}
                    setupNeedsUpgrade={cloud.setup?.setupNeedsUpgrade}
                    setupUrl={cloud.setup?.setupUrl}
                    onConfigured={cloud.refresh}
                  />
                ) : null}
              </div>
            </OfferedCloudTask>
          )}
        </DialogPanel>
        <StartTaskOthers
          environmentId={environmentId}
          input={
            cwd !== null && canStart && !drafting && issueReason === null && offeredId === null
              ? { cwd, issue: validation.input.issue }
              : null
          }
        />
        <DialogFooter>
          {missing !== null ? (
            <p
              id={`${id}-missing`}
              className="text-muted-foreground text-xs sm:mr-auto sm:self-center"
            >
              {missing}
            </p>
          ) : null}
          <Button type="button" variant="outline" disabled={starting || retrying} onClick={close}>
            {taken ? <T>Close</T> : <T>Cancel</T>}
          </Button>
          {retryable && (
            <Button type="button" disabled={retrying} onClick={() => void retry()}>
              {retrying ? <T>Starting…</T> : <T>Retry</T>}
            </Button>
          )}
          {!taken && (
            <Button
              type="button"
              disabled={disabled}
              aria-describedby={
                [missing !== null ? `${id}-missing` : undefined, githubId]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
              onClick={() => submit()}
            >
              {cloud.enabled && outcomeUnknown ? (
                starting ? (
                  <T>Checking the earlier submission…</T>
                ) : (
                  <T>Check and retry</T>
                )
              ) : starting ? (
                <T>Starting…</T>
              ) : (
                <T>Start</T>
              )}
            </Button>
          )}
        </DialogFooter>
        <ClaudeTrustDialog
          folder={untrusted?.folder ?? null}
          onTrust={() =>
            offeredId === null
              ? submit(null, true, untrusted?.route)
              : void retry(untrusted?.folder)
          }
          onCancel={() => setUntrusted(null)}
        />
      </DialogPopup>
    </Dialog>
  );
}
