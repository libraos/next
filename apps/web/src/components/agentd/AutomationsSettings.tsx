import {
  automationEnableCommand,
  automationStateInWords,
} from "@t3tools/client-runtime/agentd/automations";
import { canEnableAgentdSchedule } from "@t3tools/shared/agentdScheduleDraft";
import type { AgentdSchedule } from "@t3tools/contracts/agentdSchedules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdSchedules } from "~/lib/agentdState";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { Button } from "../ui/button";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { AgentdLoading, AgentdReadError, AgentdTimestamp } from "./AgentdPageReads";
import { useReasonText } from "./amounts";
import {
  AutomationDefinition,
  AutomationEnableCommand,
  AutomationGoal,
  AutomationWhen,
  AutomationWhere,
  NewerEngineNeeded,
  useScheduleAction,
} from "./AutomationParts";
import { agentdTaskAnchor } from "./backgroundTasks.logic";
import { useAgentdState } from "./WorkerReadiness";

/** Settings → Automations: Engine's schedules, read from `schedule list` each time. */
export function AutomationsSettings() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const { state } = useAgentdState(environmentId);
  const engineHere = state !== "not-set-up" && state !== "not-installed";
  const list = useAgentdSchedules(engineHere ? environmentId : null);
  const data = list.data;

  let body;
  if (environmentId === null) body = <AgentdLoading />;
  else if (!engineHere) {
    body = (
      <p className="text-muted-foreground">
        <T>
          LibraOS Engine isn’t set up here. Set it up in{" "}
          <Link to="/settings/workers" className="underline">
            Settings → Workers
          </Link>
          .
        </T>
      </p>
    );
  } else if (data === null) {
    body = list.error === null ? <AgentdLoading /> : <AgentdReadError error={list.error} />;
  } else if (data.state === "unsupported") {
    body = (
      <p className="text-muted-foreground">
        <T>This LibraOS Next server can’t list automations yet. Update it.</T>
      </p>
    );
  } else if (data.state === "engine-too-old") {
    body = (
      <p className="text-muted-foreground" data-automations-newer-engine="">
        <T>Automations need a newer LibraOS Engine. Update LibraOS Engine.</T>
      </p>
    );
  } else if (data.state === "failed") {
    body = <AgentdReadError error={data.message} />;
  } else {
    body = (
      <div className="space-y-3">
        {data.canDraft ? null : <NewerEngineNeeded />}
        <ChangeNotAllowed environmentId={environmentId} />
        {data.schedules.length === 0 ? (
          <p className="text-muted-foreground">
            <T>
              No automations yet. Ask an agent in chat to set one up, such as “every weekday at 9,
              review the open pull requests”.
            </T>
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {data.schedules.map((schedule) => (
              <AutomationRow
                key={`${environmentId}:${schedule.source}:${schedule.repo ?? ""}:${schedule.name}`}
                environmentId={environmentId}
                schedule={schedule}
                refresh={list.refresh}
              />
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="automations"
        title={gt`Automations`}
        description={
          <T>
            Tasks LibraOS Engine starts on a schedule. An agent drafts one in chat; only you turn it
            on.
          </T>
        }
      >
        <div className="px-3 py-3 text-sm sm:px-4">{body}</div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function ChangeNotAllowed({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const allowed = useAtomValue(agentdEnvironment.scheduleAction.permissionAtom(environmentId));
  if (allowed) return null;
  return (
    <p className="text-xs text-muted-foreground">
      <T>Only someone who can run tasks here can turn automations on or off.</T>
    </p>
  );
}

function AutomationRow({
  environmentId,
  schedule,
  refresh,
}: {
  readonly environmentId: EnvironmentId;
  readonly schedule: AgentdSchedule;
  readonly refresh: () => void;
}) {
  const resolve = useMessages();
  const reasonText = useReasonText();
  const action = useScheduleAction(environmentId, refresh);
  // Bound to the definition the person read: a refresh that changes it asks again.
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const busy = action.pending !== null;
  const fromFile = schedule.source === "file";
  const lastRun = schedule.lastRun;
  const definition = definitionKey(schedule);
  const confirming = confirmingDelete === definition;
  // Enable approves the whole definition, so beside it all of it shows.
  const approves = action.allowed && canEnableAgentdSchedule(schedule);

  const runNow = async () => {
    setStarted(false);
    const result = await action.run("run", schedule);
    if (result?.kind === "done") setStarted(true);
  };

  return (
    <li
      className="space-y-1.5 py-3 first:pt-0 last:pb-0"
      data-agentd-schedule={schedule.name}
      aria-label={schedule.name}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="font-mono font-medium">{schedule.name}</p>
        <p className="text-xs text-muted-foreground">
          {automationStateInWords(schedule.state, resolve)}
        </p>
      </div>
      {schedule.goal ? <AutomationGoal goal={schedule.goal} whole={approves} /> : null}
      <div className="space-y-0.5 text-xs">
        <AutomationWhen
          cron={schedule.cron}
          timezone={schedule.timezone}
          next={schedule.enabled && schedule.nextDue ? [schedule.nextDue] : []}
        />
        <AutomationWhere where={schedule.where} clock={schedule.clock} />
        <AutomationDefinition fields={schedule.definition} whole={approves} />
        {lastRun ? (
          <p className="text-muted-foreground">
            <T>Last run:</T> {lastRun.state} · <AgentdTimestamp value={lastRun.at} />
            {lastRun.handoff ? (
              <>
                {" · "}
                <Link to="/agentd" hash={agentdTaskAnchor(lastRun.handoff)} className="underline">
                  <T>Open its task</T>
                </Link>
              </>
            ) : null}
          </p>
        ) : null}
        {fromFile ? (
          <p className="text-muted-foreground">
            {schedule.repo ? (
              <T>
                From <span className="font-mono">.agentd/tasks.toml</span> in{" "}
                <span className="font-mono">
                  <Var>{schedule.repo}</Var>
                </span>
                : change or remove it in that file.
              </T>
            ) : (
              <T>
                From <span className="font-mono">.agentd/tasks.toml</span>: change or remove it in
                that file.
              </T>
            )}
          </p>
        ) : null}
        {schedule.problem ? (
          <p className="wrap-anywhere text-destructive-foreground">
            {reasonText(schedule.problem)}
          </p>
        ) : null}
        {!schedule.enabled && !approves ? (
          <AutomationEnableCommand command={automationEnableCommand(schedule)} />
        ) : null}
      </div>
      {action.allowed ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {schedule.enabled ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void action.run("disable", schedule)}
            >
              {action.pending === "disable" ? <T>Disabling…</T> : <T>Disable</T>}
            </Button>
          ) : approves ? (
            <Button
              type="button"
              size="xs"
              disabled={busy}
              onClick={() => void action.run("enable", schedule)}
            >
              {action.pending === "enable" ? <T>Enabling…</T> : <T>Enable</T>}
            </Button>
          ) : (
            <span className="text-xs text-muted-foreground" data-automation-not-shown="">
              <T>Part of this automation can’t be shown here, so turn it on in a terminal.</T>
            </span>
          )}
          {/* Engine refuses `schedule run` until the schedule is enabled. */}
          {schedule.enabled ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => void runNow()}
            >
              {action.pending === "run" ? <T>Starting…</T> : <T>Run now</T>}
            </Button>
          ) : null}
          {fromFile ? null : confirming ? (
            <>
              <span className="text-xs">
                <T>Delete this automation?</T>
              </span>
              <Button
                type="button"
                size="xs"
                variant="destructive"
                disabled={busy}
                onClick={() => void action.run("remove", schedule)}
              >
                {action.pending === "remove" ? <T>Deleting…</T> : <T>Delete</T>}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy}
                onClick={() => setConfirmingDelete(null)}
              >
                <T>Cancel</T>
              </Button>
            </>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmingDelete(definition)}
            >
              <T>Delete</T>
            </Button>
          )}
          {started ? (
            <span role="status" className="text-xs text-muted-foreground">
              <T>Started. Its run shows here shortly.</T>
            </span>
          ) : null}
        </div>
      ) : null}
      {action.error ? (
        <p role="alert" className="wrap-anywhere text-xs text-destructive-foreground">
          {reasonText(action.error)}
        </p>
      ) : null}
    </li>
  );
}

function definitionKey(schedule: AgentdSchedule): string {
  return JSON.stringify([
    schedule.digest,
    schedule.definition,
    schedule.cron,
    schedule.timezone,
    schedule.goal,
    schedule.where,
  ]);
}
