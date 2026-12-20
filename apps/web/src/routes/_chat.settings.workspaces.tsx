import { createFileRoute } from "@tanstack/react-router";

import { WorkspacesSettings } from "../components/agentd/WorkspacesSettings";

export const Route = createFileRoute("/_chat/settings/workspaces")({
  component: WorkspacesSettings,
});
