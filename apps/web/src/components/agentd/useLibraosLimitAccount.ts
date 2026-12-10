import type { EnvironmentId } from "@t3tools/contracts";
import {
  type LibraosReading,
  type LimitAccount,
  libraosLimitAccount,
  libraosPlanAllowance,
  nextLibraosReading,
} from "@t3tools/shared/usageLimits";
import { libraosCopy } from "@t3tools/shared/usageLimitsCopy";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useAgentdCloudBalance } from "../../lib/agentdState";

/** The last good LibraOS reading; `settled` is false while the first read is still out. */
function useLibraosReading(target?: EnvironmentId | null, enabled = true) {
  const { environmentId, data, dataUpdatedAt, isPending } = useAgentdCloudBalance(target, enabled);
  const [kept, setKept] = useState<{
    readonly data: typeof data;
    readonly reading: LibraosReading | null;
  }>({ data: null, reading: null });
  let reading = kept.reading;
  if (data !== kept.data) {
    reading = nextLibraosReading(kept.reading, data, dataUpdatedAt);
    setKept({ data, reading });
  }
  return { environmentId, reading, settled: data !== null || !isPending };
}

/** The LibraOS account as a usage row, or null; a failed read keeps the last good one. */
export function useLibraosLimitAccount(
  environmentLabel: (environmentId: EnvironmentId) => string | null,
): LimitAccount | null {
  const messages = useMessages();
  const { environmentId, reading } = useLibraosReading();
  const label = environmentId === null ? null : environmentLabel(environmentId);
  if (environmentId === null || label === null) return null;
  return libraosLimitAccount(reading, { environmentId, label }, libraosCopy(messages));
}

/**
 * Whether the LibraOS account on an environment's agentd has a plan allowance, which Gateway use
 * draws on before credits. Null while the first read is out; read only while `enabled`.
 */
export function useLibraosPlanAllowance(
  target: EnvironmentId | null | undefined,
  enabled: boolean,
): boolean | null {
  const { reading, settled } = useLibraosReading(target, enabled);
  if (!settled) return null;
  return reading?.plan ? libraosPlanAllowance(reading.plan) !== null : false;
}
