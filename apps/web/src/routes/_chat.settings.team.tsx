import { createFileRoute } from "@tanstack/react-router";

import { TeamSettings } from "../components/agentd/TeamSettings";

export const Route = createFileRoute("/_chat/settings/team")({
  component: TeamSettings,
});
