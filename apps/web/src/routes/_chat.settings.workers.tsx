import { createFileRoute } from "@tanstack/react-router";

import { WorkersSettings } from "../components/agentd/WorkersSettings";

export const Route = createFileRoute("/_chat/settings/workers")({
  /** `taskMachine`: a refused start's link, which opens the settings of the machine it names. */
  validateSearch: (raw: Record<string, unknown>): { readonly taskMachine?: true } =>
    raw.taskMachine === true ? { taskMachine: true } : {},
  component: WorkersSettings,
});
