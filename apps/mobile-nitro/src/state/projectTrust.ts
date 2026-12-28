import { askProjectsTrust } from "@t3tools/client-runtime/state/agentd";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import { confirm, showAlert } from "../ui/uikit.ts";
import { agentdEnvironment } from "./agentd.ts";
import { appAtomRegistry } from "./registry.ts";
import { waitForProject } from "./projects.ts";

/** Asks once whether Claude Code may work in a project just added, when it needs asking. */
export async function askAddedProjectTrust(ref: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}): Promise<void> {
  const project = await waitForProject(ref, 15_000);
  if (project === null) return;
  await askProjectsTrust({
    projectIds: [ref.projectId],
    folderTrust: async (input) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        agentdEnvironment.folderTrust,
        { environmentId: ref.environmentId, input },
        { reportFailure: false },
      );
      return result._tag === "Success" ? result.value : null;
    },
    confirm: ({ title, message }) => confirm({ title, message, confirmText: m(msg("Trust")) }),
    notSaved: ({ title, message }) => void showAlert(title, message),
    m,
  });
}
