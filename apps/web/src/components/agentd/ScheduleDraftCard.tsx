import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  agentdScheduleDraftMatches,
  type AgentdScheduleDraft,
} from "@t3tools/shared/agentdScheduleDraft";
import { T, useGT, Var } from "gt-react";
import { Link } from "@tanstack/react-router";
import { use, useState } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { readAgentdSchedulesNow, useAgentdSchedules } from "~/lib/agentdState";
import { TimelineRowCtx, type TimelineRow } from "../chat/timelineRowContext";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { useAmountsHidden, useReasonText } from "./amounts";
import {
  AutomationDefinition,
  AutomationWhen,
  AutomationWhere,
  AutomationNotShown,
  NewerEngineNeeded,
  useScheduleAction,
} from "./AutomationParts";
import { budgetWithoutDollars } from "./startTask.logic";

export function ScheduleDraftTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "agentd-schedule" }>;
}) {
  const ctx = use(TimelineRowCtx);
  if (ctx.threadRef === null) return null;
  return (
    <div className="min-w-0 px-1">
      <ScheduleDraftCard
        threadRef={ctx.threadRef}
        draft={row.draft}
        canOperate={ctx.canOperateThread}
      />
    </div>
  );
}

/**
 * The automation a thread's agent drafted with Engine's `schedule_draft`. Engine keeps it,
 * disabled, until the person enables it here (an agent cannot); Discard removes it.
 */
export function ScheduleDraftCard({
  threadRef,
  draft,
  canOperate,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly draft: AgentdScheduleDraft;
  readonly canOperate: boolean;
}) {
  const gt = useGT();
  const environmentId = threadRef.environmentId;
  const list = useAgentdSchedules(environmentId);
  const action = useScheduleAction(environmentId, list.refresh);
  const [discarded, setDiscarded] = useState(false);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const data = list.data;
  const listed = data?.state === "listed" ? data : null;
  const current =
    listed?.schedules.find(
      (schedule) => schedule.name === draft.name && schedule.source === "engine",
    ) ?? null;
  // Engine refuses cloud automations for now: one is shown, never offered.
  const cloud = draft.where === "cloud";
  const target = {
    name: draft.name,
    repo: null,
    source: "engine" as const,
    digest: draft.digest ?? null,
    definition: current?.definition ?? null,
  };
  // An edit in chat makes a new draft of the same name; this card's is no longer Engine's.
  const superseded =
    draft.digest !== undefined &&
    current !== null &&
    current.digest !== null &&
    current.digest !== draft.digest;
  // Engine's list can't be shown whole, or it says something else than this card under its digest.
  const unlisted = current !== null && current.definition === null;
  const differs =
    !superseded &&
    !draft.incomplete &&
    draft.digest !== undefined &&
    current !== null &&
    !unlisted &&
    !agentdScheduleDraftMatches(draft, current);
  // A replaced card shows its own draft only: the newer definition is not what it read.
  const shown = superseded ? null : current;
  const clock = shown?.clock ?? draft.clock;
  // Without its digest the card can't tell this draft from a same-name one made since.
  const unpinned = draft.digest === undefined;
  const busy = action.pending !== null;
  const canAct = canOperate && action.allowed;
  // Once it is on there is nothing left to approve, and a team member reads it without its dollars.
  const on = current?.enabled === true;
  const reasonText = useReasonText();
  const amountsHidden = useAmountsHidden() && on;
  const budget = amountsHidden ? budgetWithoutDollars(draft.budget) : draft.budget;
  const maxSpend = amountsHidden ? undefined : draft.maxSpend;

  const discard = async () => {
    setConfirmingDiscard(false);
    // Turned on elsewhere since this list was read, it is no draft any more: enabling keeps its
    // digest, so Engine would remove it. Only Engine's list read now shows that.
    const now = await readAgentdSchedulesNow(environmentId);
    const off =
      now?.state === "listed" &&
      now.schedules.some(
        (row) => row.source === "engine" && row.name === draft.name && !row.enabled,
      );
    if (!off) {
      list.refresh();
      return;
    }
    const result = await action.run("remove", target);
    if (result?.kind === "done") setDiscarded(true);
  };

  let footer;
  if (discarded) {
    footer = (
      <p role="status" className="text-muted-foreground">
        <T>Discarded. It won’t run.</T>
      </p>
    );
  } else if ((data === null && list.error !== null) || data?.state === "failed") {
    footer = (
      <div className="space-y-2">
        <p role="alert" className="wrap-anywhere text-destructive-foreground">
          {data?.state === "failed" ? (
            <T>
              Couldn’t read LibraOS Engine, so this draft can’t be turned on or discarded here:{" "}
              <Var>{data.message}</Var>
            </T>
          ) : (
            list.error
          )}
        </p>
        <Button type="button" size="xs" variant="outline" onClick={list.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  } else if (data?.state === "unsupported") {
    footer = (
      <p role="status" className="text-muted-foreground">
        <T>This LibraOS Next server can’t enable automations yet. Update it.</T>
      </p>
    );
  } else if (data?.state === "engine-too-old" || (listed !== null && !listed.canDraft)) {
    footer = <NewerEngineNeeded />;
  } else if (listed !== null && current === null) {
    footer = (
      <p role="status" className="text-muted-foreground">
        <T>This draft is no longer in LibraOS Engine.</T>
      </p>
    );
  } else if (superseded && current?.enabled) {
    footer = (
      <p role="status" className="text-muted-foreground">
        <T>
          This draft changed since, and the newer one is on. Find it in{" "}
          <Link to="/settings/automations" className="underline">
            Settings → Automations
          </Link>
          .
        </T>
      </p>
    );
  } else if (superseded) {
    footer = (
      <p role="status" className="text-muted-foreground">
        <T>
          This draft changed since. Enable the newer one in this chat or in{" "}
          <Link to="/settings/automations" className="underline">
            Settings → Automations
          </Link>
          .
        </T>
      </p>
    );
  } else if (differs) {
    footer = (
      <div className="space-y-2">
        <p role="alert" className="text-destructive-foreground">
          <T>
            This card doesn’t match the automation LibraOS Engine keeps, so it can’t be turned on or
            discarded here. Read it in Automations.
          </T>
        </p>
        <Link to="/settings/automations" className="underline">
          {gt`Open Automations`}
        </Link>
      </div>
    );
  } else if (current?.enabled && unpinned) {
    footer = (
      <p role="status">
        <T>
          On. It runs on schedule; find it in{" "}
          <Link to="/settings/automations" className="underline">
            Settings → Automations
          </Link>
          .
        </T>
      </p>
    );
  } else if (current?.enabled) {
    footer = (
      <div className="space-y-2">
        <p role="status">
          <T>
            On. It runs on schedule; find it in{" "}
            <Link to="/settings/automations" className="underline">
              Settings → Automations
            </Link>
            .
          </T>
        </p>
        {canAct ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void action.run("disable", target)}
          >
            <T>Disable</T>
          </Button>
        ) : null}
      </div>
    );
  } else {
    footer = (
      <div className="space-y-2">
        {cloud ? (
          <p className="text-muted-foreground">
            <T>
              Cloud automations aren’t available yet. Ask the agent to make this one run on this
              computer.
            </T>
          </p>
        ) : null}
        {draft.incomplete === "unshown" || (unlisted && !draft.incomplete) ? (
          <AutomationNotShown />
        ) : null}
        {draft.incomplete === "too-long" ? (
          <p className="text-muted-foreground">
            <T>
              Part of this draft is too long to show here, so it can’t be enabled from this card.
              Ask the agent for a shorter one.
            </T>
          </p>
        ) : null}
        {!draft.incomplete && draft.digest === undefined ? (
          <p className="text-muted-foreground">
            <T>
              LibraOS Engine didn’t say which version of this draft it keeps, so it can’t be enabled
              from this card. Update LibraOS Engine.
            </T>
          </p>
        ) : null}
        {unpinned ? (
          <Link to="/settings/automations" className="underline">
            {gt`Open Automations`}
          </Link>
        ) : null}
        {canAct ? (
          <div className="flex flex-wrap gap-2">
            {cloud || draft.incomplete || unlisted || draft.digest === undefined ? null : (
              <Button
                type="button"
                size="xs"
                disabled={busy || current === null}
                onClick={() => void action.run("enable", target)}
              >
                {action.pending === "enable" ? <T>Enabling…</T> : <T>Enable</T>}
              </Button>
            )}
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => {
                const store = useComposerDraftStore.getState();
                const ask = gt`Change the automation ${{ name: draft.name }}: `;
                const typed = store.getComposerDraft(threadRef)?.prompt ?? "";
                // The request as a line of its own is an earlier press; a line that only has it is not.
                const asked = typed.split("\n").some((line) => line.trimEnd() === ask.trimEnd());
                if (asked) return;
                store.setPrompt(threadRef, typed ? `${typed}\n${ask}` : ask);
              }}
            >
              <T>Edit in chat</T>
            </Button>
            {unpinned ? null : (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={busy || current === null}
                onClick={() => setConfirmingDiscard(true)}
              >
                {action.pending === "remove" ? (
                  <T>Discarding…</T>
                ) : (
                  <T context="button: delete an automation draft">Discard</T>
                )}
              </Button>
            )}
            <AlertDialog open={confirmingDiscard} onOpenChange={setConfirmingDiscard}>
              <AlertDialogPopup>
                <AlertDialogHeader>
                  <AlertDialogTitle>{gt`Discard ${{ name: draft.name }}?`}</AlertDialogTitle>
                  <AlertDialogDescription>
                    <T>LibraOS Engine deletes this draft. To have it again, ask the agent.</T>
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogClose render={<Button variant="outline" />}>
                    <T>Cancel</T>
                  </AlertDialogClose>
                  <Button variant="destructive" onClick={() => void discard()}>
                    <T context="button: delete an automation draft">Discard</T>
                  </Button>
                </AlertDialogFooter>
              </AlertDialogPopup>
            </AlertDialog>
          </div>
        ) : (
          <p className="text-muted-foreground">
            <T>Only someone who can run this thread can enable it.</T>
          </p>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label={gt`Drafted automation`}
      data-agentd-schedule-draft={draft.name}
      className="my-1 min-w-0 space-y-2 rounded-lg border border-border p-3 text-xs"
    >
      <div className="space-y-0.5">
        <p className="text-muted-foreground">
          <T>Automation draft</T> · <span className="font-mono">{draft.name}</span>
        </p>
        {draft.goal ? (
          <p className="wrap-anywhere whitespace-pre-wrap text-sm font-medium">{draft.goal}</p>
        ) : null}
        <p className="wrap-anywhere text-muted-foreground" data-schedule-draft-what="">
          {[
            draft.project,
            draft.worker,
            draft.check ? gt`check: ${{ check: draft.check }}` : gt`no check`,
          ]
            .filter((part) => part)
            .join(" · ")}
        </p>
      </div>
      <AutomationWhen
        cron={draft.cron ?? shown?.cron}
        timezone={draft.timezone ?? shown?.timezone}
        next={draft.next ?? (shown?.nextDue ? [shown.nextDue] : [])}
      />
      <AutomationWhere where={draft.where} clock={clock} />
      <AutomationDefinition fields={draft.more} whole={!on} />
      {budget || maxSpend ? (
        <p>
          {budget ? gt`Each run: up to ${{ budget }}` : null}
          {budget && maxSpend ? " · " : null}
          {maxSpend ? gt`Spending cap: ${{ cap: maxSpend }}` : null}
        </p>
      ) : null}
      {footer}
      {action.error !== null ? (
        <p role="alert" className="wrap-anywhere text-destructive-foreground">
          {reasonText(action.error)}
        </p>
      ) : null}
    </section>
  );
}
