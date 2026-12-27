import {
  AVAILABLE_CONNECTION_STATE,
  BearerConnectionTarget,
  EnvironmentRegistry,
  EnvironmentSupervisor,
} from "@t3tools/client-runtime/connection";
import type { RpcSession } from "@t3tools/client-runtime/rpc";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { RelayHostStatus } from "@t3tools/contracts/relayHost";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "@effect/vitest";

import { makeRelayHostStatusQuery, RELAY_HOST_STATUS_REFRESH_MS } from "./relayHostStatusQuery";

const environmentId = EnvironmentId.make("relay-host-env");

const relay = (state: { online: boolean; notAllowed: boolean }): RelayHostStatus => ({
  relay: {
    relayUrl: "https://relay.example.test",
    hostId: "host-1",
    libraos: true,
    off: false,
    removed: false,
    ...state,
  },
  devices: [],
  pending: [],
  requireApproval: false,
});

// A host whose `relayHost.status` answers with whatever state the relay host is in now.
const makeHarness = Effect.fnUntraced(function* () {
  const host = { status: relay({ online: false, notAllowed: false }), reads: 0 };
  const session = {
    client: {
      [WS_METHODS.relayHostStatus]: () =>
        Effect.sync(() => {
          host.reads += 1;
          return host.status;
        }),
    },
  } as unknown as RpcSession;
  const supervisor = {
    target: new BearerConnectionTarget({ environmentId, label: "Test", connectionId: "test" }),
    session: yield* SubscriptionRef.make(Option.some(session)),
    state: yield* SubscriptionRef.make({
      ...AVAILABLE_CONNECTION_STATE,
      phase: "connected" as const,
    }),
  } as EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  const environmentRegistry = {
    run: (_environmentId, effect) =>
      Effect.provideService(effect, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
    followStream: (_environmentId, stream) =>
      Stream.provideService(stream, EnvironmentSupervisor.EnvironmentSupervisor, supervisor),
  } as EnvironmentRegistry.EnvironmentRegistry["Service"];
  const status = makeRelayHostStatusQuery(
    Atom.runtime(Layer.succeed(EnvironmentRegistry.EnvironmentRegistry, environmentRegistry)),
  );
  // The refresh timer is a plain `setTimeout`, outside any Effect clock.
  vi.useFakeTimers();
  const registry = AtomRegistry.make();
  const atom = status({ environmentId, input: {} });
  const unmount = registry.mount(atom);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      unmount();
      registry.dispose();
      vi.useRealTimers();
    }),
  );
  const shown = () => AsyncResult.getOrElse(registry.get(atom), () => null)?.relay ?? null;
  const wait = (ms: number) => Effect.promise(() => vi.advanceTimersByTimeAsync(ms));
  return { host, unmount, shown, wait };
});

describe("relay host status in Settings", () => {
  it.effect("follows the relay host as it connects, is refused and is turned off", () =>
    Effect.gen(function* () {
      const { host, shown, wait } = yield* makeHarness();
      yield* wait(0);
      expect(shown()).toMatchObject({ online: false, notAllowed: false });

      host.status = relay({ online: true, notAllowed: false });
      yield* wait(RELAY_HOST_STATUS_REFRESH_MS);
      expect(shown()).toMatchObject({ online: true, notAllowed: false });

      host.status = relay({ online: false, notAllowed: true });
      yield* wait(RELAY_HOST_STATUS_REFRESH_MS);
      expect(shown()).toMatchObject({ online: false, notAllowed: true });

      host.status = { relay: null, devices: [], pending: [], requireApproval: false };
      yield* wait(RELAY_HOST_STATUS_REFRESH_MS);
      expect(shown()).toBeNull();
    }),
  );

  it.effect("stops reading once the page no longer shows it", () =>
    Effect.gen(function* () {
      const { host, unmount, wait } = yield* makeHarness();
      yield* wait(0);
      const reads = host.reads;
      unmount();
      yield* wait(RELAY_HOST_STATUS_REFRESH_MS * 5);
      expect(host.reads).toBe(reads);
    }),
  );
});
