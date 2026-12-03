import { RelayHostError, type RelayHostStatus } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { readRelayOverview, revokeRelayDevice } from "./relayDevices.ts";
import { removeRelayConfig } from "./relayStore.ts";

const tryRelay = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new RelayHostError({ message: cause instanceof Error ? cause.message : String(cause) }),
  });

/** Settings → Relay: the same reads, revoke and disconnect as `lnext relay`. */
export const makeRelayHostRpc = (stateDir: string) => {
  const status = Effect.fn("RelayHost.status")(function* () {
    const overview = yield* tryRelay(() => readRelayOverview(stateDir));
    return {
      relay:
        overview.relay === null
          ? null
          : {
              relayUrl: overview.relay.relayUrl,
              hostId: overview.relay.hostId,
              online: overview.relay.online,
              notAllowed: overview.relay.notAllowed,
              libraos: overview.relay.libraos,
            },
      devices: overview.devices,
    } satisfies RelayHostStatus;
  });
  const revokeDevice = Effect.fn("RelayHost.revokeDevice")(function* (deviceId: string) {
    const result = yield* tryRelay(() => revokeRelayDevice(stateDir, deviceId));
    return {
      keyRemoved: result.keyRemoved,
      relayFailure: result.atRelay.kind === "failed" ? result.atRelay.message : null,
      status: yield* status(),
    };
  });
  // As `lnext relay disconnect`: paired devices are kept, so turning it on again lets them back in.
  const disconnect = Effect.fn("RelayHost.disconnect")(function* () {
    yield* tryRelay(() => removeRelayConfig(stateDir));
    return yield* status();
  });
  return { status, revokeDevice, disconnect };
};
