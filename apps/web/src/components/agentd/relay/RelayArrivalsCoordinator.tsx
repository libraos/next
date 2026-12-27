import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef } from "react";

import { useRelayHostCommands, useRelayHostWatch } from "~/lib/relayHostState";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { toastManager } from "../../ui/toast";
import { relayArrivals } from "./relayArrivals";

/**
 * Tells the person at this computer when a phone signed in to their LibraOS account connects for
 * the first time, with Revoke, and when one waits for approval, with Approve.
 */
export function RelayArrivalsCoordinator() {
  const environmentId = usePrimaryEnvironmentId();
  const status = useRelayHostWatch(environmentId);
  return environmentId === null || status === null ? null : (
    <RelayArrivals environmentId={environmentId} status={status} />
  );
}

function RelayArrivals({
  environmentId,
  status,
}: {
  readonly environmentId: EnvironmentId;
  readonly status: RelayHostStatus;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const { canRevoke, revokeDevice, approve } = useRelayHostCommands(environmentId);
  const seen = useRef<ReadonlySet<string> | null>(null);

  const announce = useEffectEvent((latest: RelayHostStatus) => {
    const arrivals = relayArrivals(seen.current, latest);
    seen.current = arrivals.seen;
    const openPhone = () => void navigate({ to: "/settings/relay" });
    for (const device of arrivals.connected) {
      const name = device.label === "" ? gt`A phone` : device.label;
      const id = toastManager.add({
        type: "info",
        title: gt`${{ name }} connected to this computer`,
        description: gt`It is signed in to your LibraOS account.`,
        actionProps: canRevoke
          ? {
              children: gt`Revoke`,
              onClick: () => {
                toastManager.close(id);
                void revokeDevice({ environmentId, input: { deviceId: device.deviceId } });
              },
            }
          : { children: gt`Open Phone settings`, onClick: openPhone },
      });
    }
    for (const device of arrivals.waiting) {
      const name = device.label === "" ? gt`A phone` : device.label;
      const id = toastManager.add({
        type: "info",
        timeout: 0,
        title: gt`${{ name }} wants to connect to this computer`,
        description: gt`It is signed in to your LibraOS account and waits for your approval.`,
        actionProps: canRevoke
          ? {
              children: gt`Approve`,
              onClick: () => {
                toastManager.close(id);
                void approve({ environmentId, input: { deviceId: device.deviceId } });
              },
            }
          : { children: gt`Open Phone settings`, onClick: openPhone },
      });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a phone arrives at the server on its own; the notice follows what the server reports
  useEffect(() => {
    announce(status);
  }, [status]);

  return null;
}
