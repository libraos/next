import { automationProductProfile } from "@t3tools/shared/agentdProductProfile";
import * as Context from "effect/Context";

const delegationTools: ReadonlySet<string> = new Set([
  "delegate_task",
  "task_status",
  "task_cancel",
]);
const scheduleTools: ReadonlySet<string> = new Set([
  "schedule_task",
  "list_scheduled_tasks",
  "delete_scheduled_task",
  "run_scheduled_task_now",
]);

export function unavailableToolMessage(
  name: string,
  profile: typeof automationProductProfile,
): string | undefined {
  if (!profile.agentDelegation && delegationTools.has(name)) {
    return "Task delegation is not offered in LibraOS Next. Use LibraOS Engine workers instead.";
  }
  if (!profile.scheduledTasks && scheduleTools.has(name)) {
    return "Scheduled tasks are not offered in LibraOS Next. Use LibraOS Engine schedules instead.";
  }
  return undefined;
}

export class AutomationCapabilities extends Context.Reference<typeof automationProductProfile>(
  "agentd/AutomationMcpProfile/AutomationCapabilities",
  {
    defaultValue: () => ({ scheduledTasks: true, agentDelegation: true }),
  },
) {}
