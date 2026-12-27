import { useAtomValue } from "@effect/atom-react";
import { scheduleActionInput } from "@t3tools/client-runtime/agentd/automations";
import type {
  AgentdSchedule,
  AgentdScheduleAction,
  AgentdScheduleActionResult,
} from "@t3tools/contracts/agentdSchedules";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react-native";
import { useState } from "react";

import { agentdEnvironment } from "../../state/agentd";
import { useAtomCommand } from "../../state/use-atom-command";

/** Enable, Disable, Run now and Delete from the phone: a person's tap, sent through the server. */
export function useScheduleAction(environmentId: EnvironmentId, refresh: () => void) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.scheduleAction.permissionAtom(environmentId));
  const send = useAtomCommand(agentdEnvironment.scheduleAction, { reportFailure: false });
  const [pending, setPending] = useState<{
    readonly key: string;
    readonly action: AgentdScheduleAction;
  } | null>(null);
  const [error, setError] = useState<{ readonly key: string; readonly text: string } | null>(null);

  const run = async (
    action: AgentdScheduleAction,
    schedule: Pick<AgentdSchedule, "name" | "repo" | "source" | "digest" | "definition">,
  ): Promise<AgentdScheduleActionResult | null> => {
    const key = scheduleKey(schedule);
    const input = scheduleActionInput(action, schedule);
    if (pending !== null) return null;
    if (input === null) {
      setError({
        key,
        text: gt`LibraOS Engine didn’t say which version of this automation it keeps.`,
      });
      return null;
    }
    setPending({ key, action });
    setError(null);
    const result = await send({ environmentId, input });
    setPending(null);
    refresh();
    if (!AsyncResult.isSuccess(result)) {
      setError({ key, text: gt`LibraOS Engine didn’t finish the command.` });
      return null;
    }
    if (result.value.kind === "stale")
      setError({
        key,
        text: gt`This automation changed since you read it, so nothing was done. Here it is as it is now.`,
      });
    else if (result.value.kind === "error") setError({ key, text: result.value.message });
    return result.value;
  };
  return { allowed, pending, error, run };
}

export function scheduleKey(schedule: Pick<AgentdSchedule, "name" | "repo" | "source">) {
  return `${schedule.source}:${schedule.repo ?? ""}:${schedule.name}`;
}
