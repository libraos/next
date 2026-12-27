import {
  isLibraosGatewaySource,
  type ProviderBillingRoute,
  providerBillingRoute,
} from "@t3tools/client-runtime/providerSubProviders";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react";

import { useLibraosSignInFacts } from "./useLibraosLimitAccount";

export type BillingProvider = Pick<ServerProvider, "instanceId" | "auth">;

export interface ModelBilling {
  readonly route: ProviderBillingRoute | null;
  /** Per-token charges come from LibraOS credits: the source is the LibraOS Gateway. */
  readonly throughLibraos: boolean;
}

/** Who pays for a turn on a model's source; the LibraOS sign-in is read only for a Gateway agent. */
export function useModelBilling(
  environmentId: EnvironmentId | null | undefined,
  provider: BillingProvider | null | undefined,
): ModelBilling {
  const libraos = useLibraosSignInFacts(
    environmentId ?? undefined,
    provider != null && isLibraosGatewayInstanceId(provider.instanceId),
  );
  return {
    route: provider == null ? null : providerBillingRoute(provider, libraos),
    throughLibraos: provider != null && isLibraosGatewaySource(provider),
  };
}

/** Where the selected model's turns are billed, in one line; nothing while that is unknown. */
export function ModelBillingLine(props: {
  billing: ModelBilling;
  provider: BillingProvider | null | undefined;
}) {
  const gt = useGT();
  const { route, throughLibraos } = props.billing;
  if (route === null || props.provider == null) return null;
  const login = props.provider.auth.label?.trim() || undefined;
  const plan = login?.replace(/\s*subscription$/i, "") || undefined;
  const text =
    route === "subscription"
      ? plan
        ? gt`Billed to ${{ plan }} subscription`
        : gt`Billed to your subscription`
      : route === "plan"
        ? gt`Uses your LibraOS plan allowance`
        : route === "gatewayKey"
          ? gt`Billed to the LibraOS account that owns this key`
          : throughLibraos
            ? gt`Billed per token from LibraOS credits`
            : login
              ? gt`Billed per token (${{ source: login }})`
              : gt`Billed per token (API key)`;
  return (
    <p data-model-billing-line={route} className="min-w-0 text-muted-foreground text-xs">
      {text}
    </p>
  );
}
