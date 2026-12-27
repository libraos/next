import { useAtomValue } from "@effect/atom-react";
import type { LibraosSignInFacts } from "@t3tools/client-runtime/providerSubProviders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { libraosCompanyGateway } from "@t3tools/contracts/libraosGateway";
import type { ServerSettings } from "@t3tools/contracts/settings";
import {
  type LibraosReading,
  type LimitAccount,
  libraosLimitAccount,
  libraosPlanAllowance,
  nextLibraosReading,
} from "@t3tools/shared/usageLimits";
import { libraosCopy } from "@t3tools/shared/usageLimitsCopy";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react";
import { useState } from "react";

import { useAgentdCloudBalance } from "../../lib/agentdState";
import {
  useGatewayEnvironment,
  useLibraosCredits,
  useLibraosGateway,
} from "../../lib/libraosGatewayState";
import { serverEnvironment } from "../../state/server";
import { consoleLibraosReading, isCompanyPlan } from "./libraosConsoleReading.logic";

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

const noSettingsAtom = Atom.make<ServerSettings | null>(null);
const workspaceGatewayUrl = (settings: ServerSettings | null) =>
  settings?.customGateways?.find((gateway) => gateway.id === "workspace")?.url ?? null;

/** This computer's account pays for the environment's own gateway with its plan. */
function useCompanyPlan(target: EnvironmentId | null | undefined): boolean {
  const environmentId = useGatewayEnvironment(target);
  const url = useAtomValue(
    environmentId === null ? noSettingsAtom : serverEnvironment.settingsValueAtom(environmentId),
    workspaceGatewayUrl,
  );
  const credits = useLibraosCredits(undefined, url !== null);
  return url !== null && isCompanyPlan(credits.data, url);
}

/**
 * What ties the LibraOS Gateway's own agents to the sign-in on an environment's agentd: whether its
 * account has a plan allowance, which Gateway use draws on before credits, and whether the Gateway
 * key was made by that sign-in rather than pasted, so the account is the key's. Each is null until
 * read; read only while `enabled`. And whether the environment's own gateway is paid by the plan.
 */
export function useLibraosSignInFacts(
  target: EnvironmentId | null | undefined,
  enabled: boolean,
): LibraosSignInFacts {
  const { reading, settled } = useLibraosReading(target, enabled);
  const gateway = useLibraosGateway(target, enabled).data;
  // LibraOS refuses its own agents to a team on its company gateway, also where that gateway's use
  // counts on the plan: no route to name.
  const onCompanyGateway = useLibraosCredits(target, enabled).data?.gateway !== undefined;
  const companyPlan = useCompanyPlan(target);
  return {
    plan:
      settled && !onCompanyGateway
        ? reading?.plan
          ? libraosPlanAllowance(reading.plan) !== null
          : false
        : null,
    keyFromSignIn: gateway?.connected ? gateway.account !== null : null,
    companyPlan,
  };
}
