import { createFileRoute } from "@tanstack/react-router";

import { AutomationsSettings } from "../components/agentd/AutomationsSettings";

export const Route = createFileRoute("/_chat/settings/automations")({
  component: AutomationsSettings,
});
