import { askProjectsTrust } from "@t3tools/client-runtime/state/agentd";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { m } from "../i18n/messages";
import { agentdEnvironment } from "./agentd";
import { appAtomRegistry } from "./atom-registry";
import { waitForProject } from "./entities";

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
    confirm: ({ title, message }) =>
      new Promise((resolve) => {
        void Dialog.confirm({
          title,
          message,
          confirmText: m(msg("Trust")),
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        });
      }),
    notSaved: ({ title, message }) => Dialog.alert(title, message),
    m,
  });
}
