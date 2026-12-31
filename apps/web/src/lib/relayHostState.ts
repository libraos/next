import { useAtomValue } from "@effect/atom-react";
import {
  createAtomCommandScheduler,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { AuthAccessReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useMessages } from "gt-react";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentQuery } from "../state/query";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { makeRelayHostStatusQuery } from "./relayHostStatusQuery";

const RELAY_HOST_WATCH_MS = 15_000;

// This computer's relay host: the relay it uses and the devices paired through it. The server
// keeps the keys; `libraos relay status|devices|revoke` read and change the same state.

const scheduler = createAtomCommandScheduler();

const status = makeRelayHostStatusQuery(connectionAtomRuntime);

// The same read at a slow pace for the whole app: a phone that got in or waits for approval is
// told of wherever the person is, and that changes rarely.
const watch = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:relay-host:watch",
  tag: WS_METHODS.relayHostStatus,
  staleTimeMs: RELAY_HOST_WATCH_MS,
  refreshIntervalMs: RELAY_HOST_WATCH_MS,
});

const revokeDevice = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:relay-host:revoke-device",
  tag: WS_METHODS.relayHostRevokeDevice,
  scheduler,
  onSettled: (target, registry) => refreshStatus(target, registry),
});

const refreshStatus = (
  target: { readonly environmentId: EnvironmentId },
  registry: AtomRegistry.AtomRegistry,
) =>
  Effect.sync(() => {
    registry.refresh(status({ environmentId: target.environmentId, input: {} }));
    registry.refresh(watch({ environmentId: target.environmentId, input: {} }));
  });

const setOff = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:relay-host:set-off",
  tag: WS_METHODS.relayHostSetOff,
  scheduler,
  onSettled: refreshStatus,
});

const setRequireApproval = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:relay-host:set-require-approval",
  tag: WS_METHODS.relayHostSetRequireApproval,
  scheduler,
  onSettled: refreshStatus,
});

const approve = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:relay-host:approve",
  tag: WS_METHODS.relayHostApprove,
  scheduler,
  onSettled: refreshStatus,
});

/** Null until the environment's session can read access grants. */
export function useRelayHostStatus(environmentId: EnvironmentId | null) {
  const canRead = useEnvironmentScope(environmentId, AuthAccessReadScope);
  return useEnvironmentQuery(
    environmentId === null || !canRead ? null : status({ environmentId, input: {} }),
    useMessages(),
  );
}

export function useRelayHostCommands(environmentId: EnvironmentId | null) {
  return {
    canRevoke: useAtomValue(revokeDevice.permissionAtom(environmentId)),
    canChange: useAtomValue(setOff.permissionAtom(environmentId)),
    // The page says what failed itself, on the device's row.
    revokeDevice: useAtomCommand(revokeDevice, { reportFailure: false }),
    approve: useAtomCommand(approve),
    setOff: useAtomCommand(setOff),
    setRequireApproval: useAtomCommand(setRequireApproval),
  };
}

/** The relay's devices for the app-wide notice of a new phone; null where it cannot be read. */
export function useRelayHostWatch(environmentId: EnvironmentId | null) {
  const canRead = useEnvironmentScope(environmentId, AuthAccessReadScope);
  return useEnvironmentQuery(
    environmentId === null || !canRead ? null : watch({ environmentId, input: {} }),
    useMessages(),
  ).data;
}
