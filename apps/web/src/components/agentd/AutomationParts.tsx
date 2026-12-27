import {
  automationPlace,
  automationPlaceInWords,
  cronInWords,
  cronSkippedMonthsNote,
  dueTimeInWords,
  scheduleActionInput,
} from "@t3tools/client-runtime/agentd/automations";
import type {
  AgentdSchedule,
  AgentdScheduleField,
  AgentdScheduleAction,
  AgentdScheduleActionResult,
} from "@t3tools/contracts/agentdSchedules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useLocale, useMessages, Var } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";

import { agentdEnvironment } from "~/lib/agentdState";
import { observeResize } from "~/lib/observeResize";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAmountsHidden } from "./amounts";
import { budgetWithoutDollars } from "./startTask.logic";

/** When an automation runs: the cron in words at its own zone, and its next times here. */
export function AutomationWhen({
  cron,
  timezone,
  next,
}: {
  readonly cron: string | null | undefined;
  readonly timezone: string | null | undefined;
  readonly next: ReadonlyArray<string>;
}) {
  const resolve = useMessages();
  const locale = useLocale();
  const skippedMonths = cron ? cronSkippedMonthsNote(cron, resolve) : null;
  return (
    <div className="space-y-0.5">
      {cron ? (
        <p>
          {cronInWords(cron, resolve, locale)}
          {timezone ? <span className="text-muted-foreground"> · {timezone}</span> : null}
        </p>
      ) : null}
      {skippedMonths ? <p className="text-muted-foreground">{skippedMonths}</p> : null}
      {next.length > 0 ? (
        <p className="text-muted-foreground">
          <T>Next:</T> {next.map((at) => dueTimeInWords(at, locale, resolve)).join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

/** Where it runs, worded by Engine's `clock` for a cloud automation. */
export function AutomationWhere({
  where,
  clock,
}: {
  readonly where: "local" | "cloud" | undefined;
  readonly clock: "local" | "cloud" | undefined;
}) {
  const resolve = useMessages();
  const words = automationPlaceInWords(automationPlace(where, clock), resolve);
  return (
    <p>
      <span className="font-medium">{words.label}</span>
      <span className="text-muted-foreground">: {words.detail}</span>
    </p>
  );
}

function withoutDollars(field: AgentdScheduleField): ReadonlyArray<AgentdScheduleField> {
  if (field.key === "max_spend" || field.key === "spend_window") return [];
  if (field.key !== "budget") return [field];
  const value = budgetWithoutDollars(field.value);
  return value === null ? [] : [{ key: field.key, value }];
}

/**
 * The rest of what Enable approves, each under Engine's own name: a precheck is a shell command.
 * `whole` beside Enable: only what a team member approves names its dollars to them.
 */
export function AutomationDefinition({
  fields,
  whole,
}: {
  readonly fields: ReadonlyArray<AgentdScheduleField> | null | undefined;
  readonly whole: boolean;
}) {
  const amountsHidden = useAmountsHidden() && !whole;
  const shown = amountsHidden ? fields?.flatMap(withoutDollars) : fields;
  if (!shown || shown.length === 0) return null;
  return (
    <dl className="space-y-0.5" data-automation-definition="">
      {shown.map((field) => (
        <div key={field.key} className="flex min-w-0 gap-1.5">
          <dt className="shrink-0 font-mono text-muted-foreground">{field.key}:</dt>
          <dd className="min-w-0 wrap-anywhere whitespace-pre-wrap font-mono">{field.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A goal folded to its first lines when it takes more, by the lines it renders to; `whole` beside
 * Enable, which approves all of it.
 */
export function AutomationGoal({
  goal,
  whole = false,
}: {
  readonly goal: string;
  readonly whole?: boolean;
}) {
  const [opened, setOpen] = useState(false);
  const open = whole || opened;
  const [folds, setFolds] = useState(false);
  // Measured only while clamped: open, the paragraph no longer overflows.
  const measure = (element: HTMLParagraphElement | null) => {
    if (element === null || open) return;
    return observeResize(element, () => setFolds(element.scrollHeight > element.clientHeight + 1));
  };
  return (
    <div>
      <p
        ref={measure}
        className={`wrap-anywhere whitespace-pre-wrap ${open ? "" : "line-clamp-3"}`}
        data-automation-goal=""
      >
        {goal}
      </p>
      {folds && !whole ? (
        <button
          type="button"
          className="text-xs text-muted-foreground underline"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <T>Show less</T> : <T>Show the whole goal</T>}
        </button>
      ) : null}
    </div>
  );
}

/** Where Enable isn't offered, the person's terminal does it, where Engine shows what it runs. */
export function AutomationEnableCommand({ command }: { readonly command: string }) {
  return (
    <p className="text-xs text-muted-foreground" data-automation-enable-command="">
      <T>Turn it on in a terminal:</T>{" "}
      <code className="wrap-anywhere select-all font-mono text-foreground">
        <Var>{command}</Var>
      </code>
    </p>
  );
}

/** Enable is offered only for a definition shown in full. */
export function AutomationNotShown() {
  return (
    <p className="text-xs text-muted-foreground" data-automation-not-shown="">
      <T>
        Part of this automation can’t be shown here, so it can’t be enabled here. Update LibraOS
        Next and LibraOS Engine.
      </T>
    </p>
  );
}

export function NewerEngineNeeded() {
  return (
    <p role="status" className="text-xs text-muted-foreground" data-automations-newer-engine="">
      <T>
        Setting up an automation in chat needs a newer LibraOS Engine. Update LibraOS Engine, then
        ask again.
      </T>
    </p>
  );
}

/** Enable, Disable, Run now and Delete: a person's click, sent to Engine by the server. */
export function useScheduleAction(environmentId: EnvironmentId, refresh: () => void) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.scheduleAction.permissionAtom(environmentId));
  const send = useAtomCommand(agentdEnvironment.scheduleAction, { reportFailure: false });
  const [pending, setPending] = useState<AgentdScheduleAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (
    action: AgentdScheduleAction,
    schedule: Pick<AgentdSchedule, "name" | "repo" | "source" | "digest" | "definition">,
  ): Promise<AgentdScheduleActionResult | null> => {
    const input = scheduleActionInput(action, schedule);
    if (input === null) {
      setError(gt`LibraOS Engine didn’t say which version of this automation it keeps.`);
      return null;
    }
    setPending(action);
    setError(null);
    const result = await send({ environmentId, input });
    setPending(null);
    refresh();
    if (result._tag !== "Success") {
      const cause = AsyncResult.isFailure(result) ? squashAtomCommandFailure(result) : null;
      setError(cause instanceof Error ? cause.message : gt`LibraOS Engine didn’t finish that.`);
      return null;
    }
    // Nothing changed; the refresh above shows the automation as Engine keeps it now.
    if (result.value.kind === "stale")
      setError(
        gt`This automation changed since you read it, so nothing was done. Here it is as it is now.`,
      );
    if (result.value.kind === "error") setError(result.value.message);
    return result.value;
  };
  return { allowed, pending, error, run };
}
