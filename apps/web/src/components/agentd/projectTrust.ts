import { askProjectsTrust } from "@t3tools/client-runtime/state/agentd";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

import { requestConfirmDialog } from "../../confirmDialog";
import { m } from "../../i18n/messages";
import { agentdEnvironment } from "../../lib/agentdEnvironment";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { waitForProject } from "../../state/entities";

/** Asks once whether Claude Code may work in folders just added as projects, when it needs asking. */
export function askAddedProjectsTrust(
  environmentId: EnvironmentId,
  cwds: ReadonlyArray<string>,
): Promise<void> {
  return askProjectsTrust({
    cwds,
    folderTrust: async (input) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        agentdEnvironment.folderTrust,
        { environmentId, input },
        { reportFailure: false },
      );
      return result._tag === "Success" ? result.value.untrustedFolder : null;
    },
    confirm: async ({ title, message }) =>
      (await requestConfirmDialog(`${title}\n${message}`)) === true,
    m,
  });
}

/** The same for a project known by its id alone, once its folder has reached this client. */
export async function askAddedProjectTrust(ref: ScopedProjectRef): Promise<void> {
  const project = await waitForProject(ref).catch(() => null);
  if (project !== null) await askAddedProjectsTrust(ref.environmentId, [project.workspaceRoot]);
}
