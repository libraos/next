import {
  automationPlace,
  automationPlaceInWords,
  cronInWords,
  cronSkippedMonthsNote,
  dueTimeInWords,
} from "@t3tools/client-runtime/agentd/automations";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  agentdScheduleDraftMatches,
  type AgentdScheduleDraft,
} from "@t3tools/shared/agentdScheduleDraft";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { agentdEnvironment } from "../../state/agentd";
import { appAtomRegistry } from "../../state/atom-registry";
import { useEnvironmentQuery } from "../../state/query";
import { getComposerDraftSnapshot, setComposerDraftText } from "../../state/use-composer-drafts";
import { useScheduleAction } from "./useScheduleAction";

/** Engine's list read again now, or null when it can't be read in time. */
const readSchedulesAgain = (atom: ReturnType<typeof agentdEnvironment.schedules>) => {
  appAtomRegistry.refresh(atom);
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, atom, { suspendOnWaiting: true }).pipe(
      Effect.timeout("10 seconds"),
      Effect.orElseSucceed(() => null),
    ),
  );
};

/**
 * The automation a thread's agent drafted with Engine's `schedule_draft`, on the phone. Engine keeps
 * it disabled until the person enables it here (an agent cannot); Discard deletes it.
 */
export function ScheduleDraftCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draft: AgentdScheduleDraft;
}) {
  const { draft, environmentId } = props;
  const gt = useGT();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const schedules = agentdEnvironment.schedules({ environmentId, input: {} });
  const list = useEnvironmentQuery(schedules);
  const action = useScheduleAction(environmentId, list.refresh);
  const [discarded, setDiscarded] = useState(false);
  const listed = list.data?.state === "listed" ? list.data : null;
  const current =
    listed?.schedules.find((row) => row.source === "engine" && row.name === draft.name) ?? null;
  const target = {
    name: draft.name,
    repo: null,
    source: "engine" as const,
    digest: draft.digest ?? null,
    definition: current?.definition ?? null,
  };
  const superseded =
    draft.digest !== undefined && current?.digest != null && current.digest !== draft.digest;
  // Engine's list can't be shown whole, or it says something else than this card under its digest.
  const unlisted = current !== null && current.definition === null;
  const differs =
    !superseded &&
    draft.incomplete === undefined &&
    draft.digest !== undefined &&
    current !== null &&
    !unlisted &&
    !agentdScheduleDraftMatches(draft, current);
  const cloud = draft.where === "cloud";
  const place = automationPlaceInWords(
    automationPlace(draft.where, (superseded ? null : current)?.clock ?? draft.clock),
    resolve,
  );
  const busy = action.pending !== null;
  const canEnable =
    action.allowed &&
    listed?.canDraft === true &&
    !cloud &&
    draft.incomplete === undefined &&
    draft.digest !== undefined &&
    current !== null &&
    !current.enabled &&
    !unlisted &&
    !differs &&
    !superseded;

  let status: string | null = null;
  if (discarded) status = gt`Discarded. It won’t run.`;
  else if (list.data?.state === "unsupported")
    status = gt`This computer’s LibraOS Next can’t enable automations yet. Update it.`;
  else if (list.data?.state === "failed")
    status = gt`Couldn’t read LibraOS Engine, so this draft can’t be turned on or discarded here: ${{ reason: list.data.message }}`;
  else if (list.data === null && list.error !== null)
    status = gt`Couldn’t read LibraOS Engine, so this draft can’t be turned on or discarded here: ${{ reason: list.error }}`;
  else if (list.data?.state === "engine-too-old" || (listed !== null && !listed.canDraft))
    status = gt`Setting up an automation in chat needs a newer LibraOS Engine. Update LibraOS Engine, then ask again.`;
  else if (listed !== null && current === null)
    status = gt`This draft is no longer in LibraOS Engine.`;
  else if (superseded)
    status = gt`This draft changed since. Enable the newer one in this chat or under Automations.`;
  else if (differs)
    status = gt`This card doesn’t match the automation LibraOS Engine keeps, so it can’t be turned on or discarded here. Read it in Automations.`;
  else if (current?.enabled) status = gt`On. It runs on schedule.`;
  else if (cloud)
    status = gt`Cloud automations aren’t available yet. Ask the agent to make this one run on this computer.`;
  else if (draft.incomplete !== undefined || unlisted)
    status = gt`Part of this automation can’t be shown here, so it can’t be enabled here.`;
  else if (draft.digest === undefined)
    status = gt`LibraOS Engine didn’t say which version of this draft it keeps, so it can’t be enabled from this card.`;
  else if (!action.allowed)
    status = gt`Only someone who can run tasks here can turn automations on or off.`;

  const discard = () =>
    Dialog.confirm({
      title: gt`Discard ${{ name: draft.name }}?`,
      message: gt`LibraOS Engine deletes this draft. To have it again, ask the agent.`,
      confirmText: gt({ context: "button: delete an automation draft" })`Discard`,
      destructive: true,
      onConfirm: async () => {
        // Turned on elsewhere while this question was open, it is no draft any more: enabling keeps
        // its digest, so Engine would remove it. The cached list can't show that; Engine's can.
        const now = await readSchedulesAgain(schedules);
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
      },
    });

  const skippedMonths = draft.cron ? cronSkippedMonthsNote(draft.cron, resolve) : null;
  const what = [
    draft.project,
    draft.worker,
    draft.check ? gt`check: ${{ check: draft.check }}` : gt`no check`,
  ]
    .filter((part) => part)
    .join(" · ");
  const spend = [
    draft.budget ? gt`Each run: up to ${{ budget: draft.budget }}` : null,
    draft.maxSpend ? gt`Spending cap: ${{ cap: draft.maxSpend }}` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <View
      testID={`schedule-draft-${draft.name}`}
      accessibilityLabel={gt`Drafted automation`}
      className="mb-3 gap-1.5 rounded-xl border border-border p-3"
    >
      <Text className="text-sm text-foreground-muted">
        {gt`Automation draft`} · <Text className="font-mono">{draft.name}</Text>
      </Text>
      {draft.goal ? (
        <Text selectable className="font-t3-medium text-base text-foreground">
          {draft.goal}
        </Text>
      ) : null}
      <Text selectable className="text-sm text-foreground-muted">
        {what}
      </Text>
      {draft.cron ? (
        <Text className="text-sm text-foreground">
          {cronInWords(draft.cron, resolve, locale)}
          {draft.timezone ? ` · ${draft.timezone}` : ""}
        </Text>
      ) : null}
      {skippedMonths ? (
        <Text className="text-sm text-foreground-muted">{skippedMonths}</Text>
      ) : null}
      {draft.next && draft.next.length > 0 ? (
        <Text className="text-sm text-foreground-muted">
          {gt`Next: ${{ time: draft.next.map((at) => dueTimeInWords(at, locale, resolve)).join(" · ") }}`}
        </Text>
      ) : null}
      <Text className="text-sm text-foreground">{`${place.label}: ${place.detail}`}</Text>
      {(draft.more ?? []).map((field) => (
        <Text key={field.key} selectable className="font-mono text-sm text-foreground-muted">
          {`${field.key}: ${field.value}`}
        </Text>
      ))}
      {spend ? <Text className="text-sm text-foreground">{spend}</Text> : null}
      {status === null ? null : (
        <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
          {status}
        </Text>
      )}
      {action.error === null ? null : (
        <Text selectable accessibilityRole="alert" className="text-sm text-danger-foreground">
          {action.error.text}
        </Text>
      )}
      {discarded ? null : (
        <View className="flex-row flex-wrap gap-2 pt-1">
          {canEnable ? (
            <Button
              label={gt({ context: "verb: turn an automation on" })`Enable`}
              tone="primary"
              size="compact"
              loading={action.pending?.action === "enable"}
              disabled={busy}
              onPress={() => void action.run("enable", target)}
            />
          ) : null}
          {list.data?.state === "failed" || (list.data === null && list.error !== null) ? (
            <Button label={gt`Try again`} size="compact" onPress={list.refresh} />
          ) : null}
          <Button
            label={gt`Edit in chat`}
            size="compact"
            disabled={busy}
            onPress={() => {
              const key = scopedThreadKey(environmentId, props.threadId);
              const ask = gt`Change the automation ${{ name: draft.name }}: `;
              const typed = getComposerDraftSnapshot(key).text;
              // The request as a line of its own is an earlier press; a line that only has it is not.
              const asked = typed.split("\n").some((line) => line.trimEnd() === ask.trimEnd());
              if (asked) return;
              setComposerDraftText(key, typed ? `${typed}\n${ask}` : ask);
            }}
          />
          {action.allowed &&
          listed?.canDraft === true &&
          draft.digest !== undefined &&
          current !== null &&
          !current.enabled &&
          !superseded &&
          !differs ? (
            <Button
              label={gt({ context: "button: delete an automation draft" })`Discard`}
              tone="text"
              size="compact"
              loading={action.pending?.action === "remove"}
              disabled={busy}
              onPress={discard}
            />
          ) : null}
        </View>
      )}
    </View>
  );
}
