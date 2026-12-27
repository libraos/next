import { useNavigation } from "@react-navigation/native";
import {
  automationEnableCommand,
  automationPlace,
  automationPlaceInWords,
  automationStateInWords,
  cronInWords,
  cronSkippedMonthsNote,
  dueTimeInWords,
} from "@t3tools/client-runtime/agentd/automations";
import { AgentdHandoffId } from "@t3tools/contracts/agentd";
import type { AgentdSchedule } from "@t3tools/contracts/agentdSchedules";
import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { canEnableAgentdSchedule } from "@t3tools/shared/agentdScheduleDraft";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View, type TextLayoutEvent } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { agentdEnvironment } from "../../state/agentd";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScopeDenied } from "../../state/session";
import { scheduleKey, useScheduleAction } from "./useScheduleAction";

const isHandoffId = Schema.is(AgentdHandoffId);

// A goal taking more lines than this is folded, with a way to read the rest.
const GOAL_LINES = 3;

/** Automations on the LibraOS Engine screen: Engine's schedules, acted on from the phone. */
export function EngineAutomations({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigation = useNavigation();
  const readDenied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const list = useEnvironmentQuery(
    readDenied ? null : agentdEnvironment.schedules({ environmentId, input: {} }),
  );
  const action = useScheduleAction(environmentId, list.refresh);
  const data = list.data;

  let message: string | null = null;
  if (readDenied) message = gt`This connection can’t read LibraOS Engine.`;
  else if (data?.state === "unsupported")
    message = gt`This computer’s LibraOS Next can’t list automations yet. Update it.`;
  else if (data?.state === "engine-too-old")
    message = gt`Automations need a newer LibraOS Engine. Update LibraOS Engine.`;
  else if (data?.state === "failed") message = data.message;
  else if (data === null && list.failure !== null)
    message = gt`Couldn’t read automations from LibraOS Engine.`;
  else if (data?.state === "listed" && data.schedules.length === 0)
    message = gt`No automations yet. Ask an agent in chat to set one up.`;

  return (
    <ListSection
      title={gt`Automations`}
      footer={
        action.allowed
          ? undefined
          : gt`Only someone who can run tasks here can turn automations on or off.`
      }
    >
      {message !== null ? (
        <Text
          selectable
          accessibilityLiveRegion="polite"
          testID="engine-automations-message"
          className="p-4 text-base text-foreground-muted"
        >
          {message}
        </Text>
      ) : data?.state !== "listed" ? (
        <View className="items-center py-4">
          <AppActivityIndicator />
        </View>
      ) : (
        data.schedules.map((schedule) => {
          const key = scheduleKey(schedule);
          return (
            <AutomationRow
              key={key}
              schedule={schedule}
              canAct={action.allowed}
              pending={action.pending?.key === key ? action.pending.action : null}
              disabled={action.pending !== null}
              error={action.error?.key === key ? action.error.text : null}
              onAct={(which) => action.run(which, schedule)}
              onOpenTask={(id) => navigation.navigate("SettingsEngineTask", { environmentId, id })}
            />
          );
        })
      )}
    </ListSection>
  );
}

function AutomationRow(props: {
  readonly schedule: AgentdSchedule;
  readonly canAct: boolean;
  readonly pending: "enable" | "disable" | "run" | "remove" | null;
  readonly disabled: boolean;
  readonly error: string | null;
  readonly onAct: (action: "enable" | "disable" | "run" | "remove") => Promise<unknown>;
  readonly onOpenTask: (id: AgentdHandoffId) => void;
}) {
  const { schedule } = props;
  const lastRun = schedule.lastRun;
  const gt = useGT();
  const resolve = useMessages();
  const locale = useFormattingLocale();
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalLines, setGoalLines] = useState(0);
  const [started, setStarted] = useState(false);
  const canEnable = canEnableAgentdSchedule(schedule);
  // Enable approves the whole goal, so beside it the goal is never folded.
  const goalWhole = goalOpen || (props.canAct && canEnable);
  const place = automationPlaceInWords(automationPlace(schedule.where, schedule.clock), resolve);
  const lines = [
    schedule.cron ? cronInWords(schedule.cron, resolve, locale) : null,
    schedule.timezone,
    schedule.cron ? cronSkippedMonthsNote(schedule.cron, resolve) : null,
    `${place.label}: ${place.detail}`,
    schedule.enabled && schedule.nextDue
      ? gt`Next: ${{ time: dueTimeInWords(schedule.nextDue, locale, resolve) }}`
      : null,
    lastRun === null
      ? null
      : gt`Last run: ${{ state: lastRun.state ?? "" }} · ${{ time: lastRun.at === null ? "" : dueTimeInWords(lastRun.at, locale, resolve) }}`,
    schedule.source === "file"
      ? gt`From .agentd/tasks.toml: change or remove it in that file.`
      : null,
  ].filter((line) => line !== null && line !== "");

  const remove = () =>
    Dialog.confirm({
      title: gt`Delete ${{ name: schedule.name }}?`,
      message: gt`LibraOS Engine deletes this automation. To have it again, ask an agent in chat.`,
      confirmText: gt({ context: "verb: delete an automation" })`Delete`,
      destructive: true,
      onConfirm: () => void props.onAct("remove"),
    });

  return (
    <View testID={`engine-automation-${schedule.name}`}>
      <ListRowLayout
        label={schedule.name}
        description={automationStateInWords(schedule.state, resolve)}
      />
      <View className="gap-1 px-4 pb-3">
        {schedule.goal ? (
          <>
            {/* Laid out unclamped and unseen, to count the lines the goal takes. */}
            <Text
              aria-hidden
              pointerEvents="none"
              className="absolute inset-x-4 text-base opacity-0"
              onTextLayout={(event: TextLayoutEvent) =>
                setGoalLines(event.nativeEvent.lines.length)
              }
            >
              {schedule.goal}
            </Text>
            <Text
              selectable
              testID={`engine-automation-goal-${schedule.name}`}
              numberOfLines={goalWhole ? undefined : GOAL_LINES}
              className="text-base text-foreground"
            >
              {schedule.goal}
            </Text>
            {goalLines > GOAL_LINES && !(props.canAct && canEnable) ? (
              <Text
                accessibilityRole="button"
                className="text-sm text-primary-text"
                onPress={() => setGoalOpen((open) => !open)}
              >
                {goalOpen ? gt`Show less` : gt`Show the whole goal`}
              </Text>
            ) : null}
          </>
        ) : null}
        {lines.map((line) => (
          <Text key={line} selectable className="text-sm text-foreground-muted">
            {line}
          </Text>
        ))}
        {(schedule.definition ?? []).map((field) => (
          <Text key={field.key} selectable className="font-mono text-sm text-foreground-muted">
            {`${field.key}: ${field.value}`}
          </Text>
        ))}
        {schedule.problem === null ? null : (
          <Text selectable className="text-sm text-danger-foreground">
            {schedule.problem}
          </Text>
        )}
        {schedule.enabled || (props.canAct && canEnable) ? null : (
          <View testID={`engine-automation-enable-${schedule.name}`}>
            <Text selectable className="text-sm text-foreground-muted">
              {gt`Turn it on in a terminal on your computer:`}
            </Text>
            <Text selectable className="font-mono text-sm text-foreground">
              {automationEnableCommand(schedule)}
            </Text>
          </View>
        )}
        {started ? (
          <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
            {gt`Started. Its run shows here shortly.`}
          </Text>
        ) : null}
        {props.error === null ? null : (
          <Text selectable accessibilityRole="alert" className="text-sm text-danger-foreground">
            {props.error}
          </Text>
        )}
      </View>
      {lastRun?.handoff && isHandoffId(lastRun.handoff) ? (
        <ListActionRow
          icon="arrow.up.right"
          label={gt`Open its task`}
          testID={`engine-automation-task-${schedule.name}`}
          onPress={() => props.onOpenTask(lastRun.handoff as AgentdHandoffId)}
        />
      ) : null}
      {props.canAct && schedule.enabled ? (
        <>
          <ListActionRow
            icon="play.fill"
            label={gt({ context: "verb: start an automation's run now" })`Run now`}
            loading={props.pending === "run"}
            disabled={props.disabled}
            onPress={() => {
              setStarted(false);
              void props.onAct("run").then((result) => {
                if ((result as { kind?: string } | null)?.kind === "done") setStarted(true);
              });
            }}
          />
          <ListActionRow
            icon="pause.fill"
            label={gt({ context: "verb: turn an automation off" })`Disable`}
            loading={props.pending === "disable"}
            disabled={props.disabled}
            onPress={() => void props.onAct("disable")}
          />
        </>
      ) : null}
      {props.canAct && canEnable ? (
        <ListActionRow
          icon="play.fill"
          label={gt({ context: "verb: turn an automation on" })`Enable`}
          loading={props.pending === "enable"}
          disabled={props.disabled}
          onPress={() => void props.onAct("enable")}
        />
      ) : null}
      {props.canAct && schedule.source === "engine" ? (
        <ListActionRow
          icon="trash"
          tone="danger"
          label={gt({ context: "verb: delete an automation" })`Delete`}
          loading={props.pending === "remove"}
          disabled={props.disabled}
          onPress={remove}
        />
      ) : null}
    </View>
  );
}
