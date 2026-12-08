import type { AgentdStartTaskResult } from "@t3tools/contracts";
import { msg } from "gt-react";

import { m, type MessageResolver } from "../../i18n/messages";
import { routeReasonText } from "./cloudRouting.logic";

/** The started toast's line for where Engine placed an automatic task; none for others. */
export function startedPlacement(
  task: Pick<AgentdStartTaskResult, "placement" | "routeReason" | "workspace">,
  resolve: MessageResolver = m,
): { readonly description?: string } {
  if (task.workspace !== undefined)
    return {
      description: resolve(msg("Runs in workspace {name}."), { name: task.workspace }),
    };
  if (task.placement === "cloud") return { description: resolve(msg("Runs on a Cloud Worker.")) };
  if (task.placement !== "local") return {};
  const reason = routeReasonText(task.routeReason, {}, resolve);
  return {
    description:
      reason === null
        ? resolve(msg("Runs on this machine."))
        : resolve(msg("Runs on this machine: {reason}."), { reason }),
  };
}
