import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isLibraosGatewayInstanceId } from "@t3tools/contracts/libraosGateway";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { T, useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";
import { cloudModelName } from "./cloudSwitch.logic";

/** The provider's and model's names as a machine that has the instance shows them; else their ids. */
function chosenProviderNames(
  instanceId: ProviderInstanceId,
  model: string | null,
  providersByEnvironment: Iterable<ReadonlyArray<ServerProvider>>,
): { readonly provider: string; readonly model: string | null } {
  for (const providers of providersByEnvironment) {
    const provider = providers.find((each) => each.instanceId === instanceId);
    if (provider === undefined) continue;
    return {
      provider: resolveProviderInstanceDisplayName(provider),
      model: provider.models.find((each) => each.slug === model)?.name ?? model,
    };
  }
  return { provider: instanceId, model };
}

/**
 * A new thread's chosen model whose provider the machine doesn't have: what is missing, how to
 * get it, and Retry, which asks the machine for its providers again (a Cloud workspace adds the
 * LibraOS Gateway agents as its server starts). The composer sends nothing else meanwhile.
 */
export function useMissingProviderBanner(input: {
  readonly environmentId: EnvironmentId | null;
  readonly machine: string | null;
  readonly instanceId: ProviderInstanceId | undefined;
  readonly model: string | null;
  /** The machine is a workspace on the person's own gateway, and the instance a LibraOS one. */
  readonly ownGateway: boolean;
  /** Names the chosen models that the company gateway doesn't have (core#2179). */
  readonly missing: string | null;
  /** Names the chosen model whose agent the machine still loads (core#2182). */
  readonly loading: string | null;
  readonly providersByEnvironment: ReadonlyMap<string, ReadonlyArray<ServerProvider>>;
}): ComposerBannerStackItem | null {
  const gt = useGT();
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [retrying, setRetrying] = useState(false);
  const { environmentId, instanceId } = input;
  if (input.missing !== null)
    return {
      id: "missing-provider",
      variant: "warning",
      icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
      title: gt`Your company gateway doesn’t have ${{ models: input.missing }}`,
      description: gt`Choose another model.`,
    };
  if (environmentId === null) return null;
  const machine = input.machine ?? gt`this machine`;
  const retry = () => {
    setRetrying(true);
    void refreshProviders({ environmentId, input: { refreshModels: true } }).finally(() =>
      setRetrying(false),
    );
  };
  const actions = (
    <Button
      size="xs"
      variant="outline"
      disabled={retrying}
      onPointerDown={(event) => event.preventDefault()}
      onClick={retry}
    >
      <T>Retry</T>
    </Button>
  );
  if (input.loading !== null)
    return {
      id: "missing-provider",
      variant: "warning",
      icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
      title: gt`${{ model: cloudModelName(input.loading) }} isn’t ready on ${{ machine }} yet`,
      description: gt`This thread keeps the model you chose. Retry in a moment, or choose another model.`,
      actions,
    };
  if (instanceId === undefined) return null;
  const names = chosenProviderNames(instanceId, input.model, input.providersByEnvironment.values());
  // LibraOS models never come there, so there is nothing to retry (core#2138).
  if (input.ownGateway)
    return {
      id: "missing-provider",
      variant: "warning",
      icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
      title: gt`LibraOS models don’t run on ${{ machine }}`,
      description: gt`${{ machine }} uses your own gateway, so LibraOS models don’t run there. Choose one of that gateway’s models.`,
    };
  const model = names.model ?? gt`the chosen model`;
  const gateway = isLibraosGatewayInstanceId(instanceId);
  return {
    id: "missing-provider",
    variant: "warning",
    icon: <CircleAlertIcon className="size-4" aria-hidden="true" />,
    title: gateway
      ? gt`LibraOS models aren’t on ${{ machine }} yet`
      : gt`${{ provider: names.provider }} isn’t on ${{ machine }}`,
    description: gateway
      ? gt`This thread keeps ${{ model }} and won’t switch to another provider. A cloud workspace gets LibraOS models as it connects, so retry in a moment. On another machine, connect LibraOS in its Settings, or choose another model.`
      : gt`This thread keeps ${{ model }} and won’t switch to another provider. Add ${{ provider: names.provider }} in that machine’s Settings and retry, or choose another model.`,
    actions,
  };
}
