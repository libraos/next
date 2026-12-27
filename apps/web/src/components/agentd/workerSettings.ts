import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import { useClientSettings, useEnvironmentSettings } from "~/hooks/useSettings";
import { useEnvironmentProviders } from "~/state/environments";

import { parseDefaultBudget } from "./agentdVisibility.logic";
import { workerOfDriver } from "./startTask.logic";

/** Settings → Workers as Hand to a worker reads them; a per-task choice still overrides. */
export function useWorkerDefaults() {
  const runTasksOn = useClientSettings((settings) => settings.agentdRunTasksOn);
  const budget = useClientSettings((settings) => settings.agentdDefaultBudget);
  return { runTasksOn, budget: parseDefaultBudget(budget) };
}

/** The worker for the agent Settings starts new sessions with, when Engine runs that tool. */
export function useSettingsWorker(environmentId: EnvironmentId, projectId: ProjectId | null) {
  const instanceId = useEnvironmentSettings(
    environmentId,
    (settings) =>
      resolveProjectSettings(settings, projectId).settings.defaultModelSelection?.instanceId ??
      null,
  );
  const providers = useEnvironmentProviders().get(environmentId);
  if (instanceId === null) return null;
  // A default instance's id is its driver, so the worker is known before providers load.
  const driver = providers?.find((provider) => provider.instanceId === instanceId)?.driver;
  return workerOfDriver(driver ?? instanceId);
}
