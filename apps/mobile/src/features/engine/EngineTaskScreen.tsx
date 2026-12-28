import type { StaticScreenProps } from "@react-navigation/native";
import type { AgentdHandoffId, AgentdTask } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isUntrustedProblem } from "@t3tools/shared/agentdThreadTask";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { agentdEnvironment } from "../../state/agentd";
import { useEnvironmentQuery } from "../../state/query";
import { SettingsScreen } from "../settings/components/SettingsScreen";

/** One LibraOS Engine task, as `agentd.task` reads it: an automation's last run opens here. */
export function EngineTaskRouteScreen({
  route,
}: StaticScreenProps<{ readonly environmentId: EnvironmentId; readonly id: AgentdHandoffId }>) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { environmentId, id } = route.params;
  const read = useEnvironmentQuery(agentdEnvironment.task({ environmentId, input: { id } }));
  return (
    <SettingsScreen
      title={gt`Task`}
      refresh={{ accessibilityLabel: gt`Refresh`, onPress: read.refresh }}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {read.data !== null ? (
          <TaskDetail task={read.data} />
        ) : read.failure !== null ? (
          <Text
            selectable
            accessibilityRole="alert"
            className="px-2 text-base text-danger-foreground"
          >
            {read.error ?? gt`Couldn’t read this task from LibraOS Engine.`}
          </Text>
        ) : (
          <View className="items-center py-8">
            <AppActivityIndicator />
          </View>
        )}
      </ScreenScrollView>
    </SettingsScreen>
  );
}

function TaskDetail({ task }: { readonly task: AgentdTask }) {
  const gt = useGT();
  const rows = [
    [gt`State`, task.workerState ? `${task.state} · ${task.workerState}` : task.state],
    [gt`Worker`, task.workerTool],
    [gt`Project`, task.project],
    [gt`Branch`, task.branch],
    [gt`Check`, task.check ?? gt`no check`],
    [gt`Budget`, task.budget],
  ] as const;
  return (
    <>
      <ListSection title={task.title}>
        <Text selectable className="p-4 text-base text-foreground">
          {task.goal}
        </Text>
      </ListSection>
      <ListSection title={task.id}>
        {rows.map(([label, value]) =>
          value ? <ListRowLayout key={label} label={label} description={value} /> : null,
        )}
        {task.verdict ? (
          <ListRowLayout label={gt`Result`} description={task.verdict.verdict} />
        ) : null}
        {task.state === "offered" &&
        isUntrustedProblem(task.startProblem, task.startProblemCode) ? (
          <ListRowLayout
            label={gt`Needs attention`}
            description={gt`Claude Code isn’t allowed to work in this project yet. Choose Trust and start on the task’s card in the web or desktop app.`}
          />
        ) : task.note ? (
          <ListRowLayout label={gt`Note`} description={task.note} />
        ) : null}
      </ListSection>
    </>
  );
}
