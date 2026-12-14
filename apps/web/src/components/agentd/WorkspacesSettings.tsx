import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import { usePrimaryEnvironmentId } from "../../state/environments";
import { SettingsPageContainer, SettingsSection } from "../settings/settingsLayout";
import { WorkspaceSourceSettings } from "./AgentdWorkspaceSource";
import { useAgentdState } from "./WorkerReadiness";

/**
 * Settings → Workspaces: where cloud workspaces run. The workspaces themselves are listed under
 * Machines; signed out, the section asks for the sign-in first.
 */
export function WorkspacesSettings() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const { state, status } = useAgentdState(environmentId);
  return (
    <SettingsPageContainer>
      {status?.setUp === true && environmentId !== null ? (
        <WorkspaceSourceSettings environmentId={environmentId} />
      ) : state === "unknown" ? (
        <SettingsSection id="workspaces-source" title={gt`Workspaces`}>
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4" role="status">
            <T>Checking LibraOS Engine on this computer…</T>
          </p>
        </SettingsSection>
      ) : (
        <SettingsSection id="workspaces-source" title={gt`Workspaces`}>
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            <T>
              A cloud workspace is opened by LibraOS Engine on this computer. Set it up under{" "}
              <Link className="underline" to="/settings/workers">
                Workers
              </Link>{" "}
              first.
            </T>
          </p>
        </SettingsSection>
      )}
      <p className="text-sm text-muted-foreground">
        <T>
          Open, save and remove workspaces under{" "}
          <Link className="underline" to="/machines">
            Machines
          </Link>
          .
        </T>
      </p>
    </SettingsPageContainer>
  );
}
