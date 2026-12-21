import type { LibraosSignInFacts } from "@t3tools/client-runtime/providerSubProviders";
import { type EnvironmentId, libraosCompanyGateway } from "@t3tools/contracts";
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
import { useLibraosCredits, useLibraosGateway } from "../../lib/libraosGatewayState";
import { consoleLibraosReading } from "./libraosConsoleReading.logic";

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
  const engine = useLibraosReading();
  // The account is Console's: its own answer for the connected key needs no Engine. Engine's
  // reading adds worker minutes where it has them, and stands in for a Console without the use.
  const credits = useLibraosCredits();
  // A team on its company gateway has no LibraOS allowance: the balance row says where it is.
  if (libraosCompanyGateway(credits.data) !== null) return null;
  const reading = consoleLibraosReading(credits.data, credits.dataUpdatedAt, engine.reading);
  const environmentId = credits.environmentId ?? engine.environmentId;
  const label = environmentId === null ? null : environmentLabel(environmentId);
  if (environmentId === null || label === null) return null;
  return libraosLimitAccount(reading, { environmentId, label }, libraosCopy(messages));
}

/**
 * What ties the LibraOS Gateway's own agents to the sign-in on an environment's agentd: whether its
 * account has a plan allowance, which Gateway use draws on before credits, and whether the Gateway
 * key was made by that sign-in rather than pasted, so the account is the key's. Each is null until
 * read; read only while `enabled`.
 */
export function useLibraosSignInFacts(
  target: EnvironmentId | null | undefined,
  enabled: boolean,
): LibraosSignInFacts {
  const { reading, settled } = useLibraosReading(target, enabled);
  const gateway = useLibraosGateway(target, enabled).data;
  // Neither plan nor credits pay a team on its company gateway: no route to name.
  const onCompanyGateway = libraosCompanyGateway(useLibraosCredits(target, enabled).data) !== null;
  return {
    plan:
      settled && !onCompanyGateway
        ? reading?.plan
          ? libraosPlanAllowance(reading.plan) !== null
          : false
        : null,
    keyFromSignIn: gateway?.connected ? gateway.account !== null : null,
  };
}
