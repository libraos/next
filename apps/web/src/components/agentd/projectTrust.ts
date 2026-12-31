import { askProjectsTrust } from "@t3tools/client-runtime/state/agentd";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { requestConfirmDialog } from "../../confirmDialog";
import { m } from "../../i18n/messages";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { waitForProject } from "../../state/entities";
import { toastManager } from "../ui/toast";
import { notifyProjectAdded } from "./addedProject";

/** Asks once whether Claude Code may work in projects just added, when it needs asking. */
export function askAddedProjectsTrust(
  environmentId: EnvironmentId,
  projectIds: ReadonlyArray<ProjectId>,
): Promise<void> {
  return askProjectsTrust({
    projectIds,
    folderTrust: async (input) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        agentdEnvironment.folderTrust,
        { environmentId, input },
        { reportFailure: false },
      );
      return result._tag === "Success" ? result.value : null;
    },
    confirm: async ({ title, message }) =>
      (await requestConfirmDialog(`${title}\n${message}`)) === true,
    notSaved: ({ title, message }) =>
      toastManager.add({ type: "error", title, description: message }),
    m,
  });
}

/** The same for one project, once it has reached this client; never fails what waits for it. */
export async function askAddedProjectTrust(ref: ScopedProjectRef): Promise<void> {
  // Every way of adding a project asks here once it succeeded.
  notifyProjectAdded(ref);
  const project = await waitForProject(ref).catch(() => null);
  if (project === null) return;
  await askAddedProjectsTrust(ref.environmentId, [ref.projectId]).catch(() => undefined);
}
