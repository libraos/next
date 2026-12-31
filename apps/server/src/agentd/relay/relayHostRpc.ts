import { RelayHostError, type RelayHostStatus } from "@t3tools/contracts/relayHost";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { approveRelayDevice, readRelayOverview, revokeRelayDevice } from "./relayDevices.ts";
import { removeRelayConfig, writeRelayPreferences } from "./relayStore.ts";

const tryRelay = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new RelayHostError({ message: cause instanceof Error ? cause.message : String(cause) }),
  });

/** Settings → Relay and Phone: the same reads, revoke and disconnect as `libraos relay`. */
export const makeRelayHostRpc = (
  stateDir: string,
  options?: {
    /** Stops or resumes what the server publishes for the account's phones, with remote access. */
    readonly setActivityPublishing?: (on: boolean) => Effect.Effect<void>;
  },
) => {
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
              removed: overview.relay.removed,
              libraos: overview.relay.libraos,
              off: overview.relay.off,
            },
      devices: overview.devices,
      pending: overview.pending,
      requireApproval: overview.requireApproval,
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
  // As `libraos relay disconnect`: paired devices are kept, so turning it on again lets them back in.
  const disconnect = Effect.fn("RelayHost.disconnect")(function* () {
    yield* tryRelay(() => removeRelayConfig(stateDir));
    return yield* status();
  });
  // The registration stays, so turning it on again needs no sign-in; signing in leaves it off.
  const setOff = Effect.fn("RelayHost.setOff")(function* (off: boolean) {
    yield* tryRelay(() => writeRelayPreferences(stateDir, { off }));
    yield* options?.setActivityPublishing?.(!off) ?? Effect.void;
    return yield* status();
  });
  const setRequireApproval = Effect.fn("RelayHost.setRequireApproval")(function* (
    requireApproval: boolean,
  ) {
    yield* tryRelay(() => writeRelayPreferences(stateDir, { requireApproval }));
    return yield* status();
  });
  const approve = Effect.fn("RelayHost.approve")(function* (deviceId: string) {
    const at = DateTime.formatIso(yield* DateTime.now);
    if (!(yield* tryRelay(() => approveRelayDevice(stateDir, deviceId, at)))) {
      return yield* new RelayHostError({ message: "That device no longer waits for approval." });
    }
    return yield* status();
  });
  return { status, revokeDevice, disconnect, setOff, setRequireApproval, approve };
};
