import type { EnvironmentRegistry } from "@t3tools/client-runtime/connection";
import { createEnvironmentRpcQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import type * as Atom from "effect/reactivity/Atom";

export const RELAY_HOST_STATUS_REFRESH_MS = 3_000;

/**
 * Reread while shown: the relay host connects, is refused and stops on its own after the page
 * turns it on or off, and records that only on disk.
 */
export const makeRelayHostStatusQuery = <R, ER>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry.EnvironmentRegistry | R, ER>,
) =>
  createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:relay-host:status",
    tag: WS_METHODS.relayHostStatus,
    staleTimeMs: RELAY_HOST_STATUS_REFRESH_MS,
    refreshIntervalMs: RELAY_HOST_STATUS_REFRESH_MS,
    idleTtlMs: 0,
  });
