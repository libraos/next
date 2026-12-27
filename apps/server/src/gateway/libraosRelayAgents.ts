import {
  isLibraosGatewayInstanceId,
  libraosGatewayOrigin,
} from "@t3tools/contracts/libraosGateway";
import type { ResolvedProviderInstanceEnvironment } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import type { AnyProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makeConnectedGatewayKey } from "./gatewayKeyModels.ts";
import { LIBRAOS_PI_TARGET } from "./gatewaySetup.ts";
import { pointPiGatewayAgentDir } from "./piGatewayAgent.ts";
import { mintRelayToken, throughRelay } from "./relayRoute.ts";

// Codex, opencode, Pi and Antigravity · LibraOS reach the Gateway through the loopback relay
// (libraos/cloud#917): each instance gets the relay's address and a token of its own in place of
// the connected key, from its start until it ends. Claude Code sends the key a launch reads
// (claudeGatewayKey.ts), so its launches take their token there.

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface RelayRoute {
  readonly origin: string;
  readonly token: string;
  /** The connected key: only what an instance sends of it moves to the relay. */
  readonly key: string;
}

/**
 * The instance's variables and settings with the key swapped for the token and the Gateway's
 * address for the relay's; unchanged when it does not send the connected key.
 */
function relayedInstance<Config>(
  input: { readonly environment: ResolvedProviderInstanceEnvironment; readonly config: Config },
  route: RelayRoute,
): { readonly environment: ResolvedProviderInstanceEnvironment; readonly config: Config } {
  const gateway = new RegExp(`${escapeRegExp(libraosGatewayOrigin())}(?=[/"']|$)`, "g");
  let sendsKey = false;
  const relayed = (value: string) => {
    if (value === route.key) {
      sendsKey = true;
      return route.token;
    }
    return value.replace(gateway, route.origin);
  };
  const environment = input.environment.map((variable) => ({
    ...variable,
    value: relayed(variable.value),
  }));
  const config =
    typeof input.config === "object" && input.config !== null && !Array.isArray(input.config)
      ? (Object.fromEntries(
          Object.entries(input.config).map(([name, value]) => [
            name,
            typeof value === "string" ? relayed(value) : value,
          ]),
        ) as Config)
      : input.config;
  return sendsKey ? { environment, config } : input;
}

const RELAYED_DRIVERS = new Set(["codex", "opencode", "pi", "antigravity"]);

/** The driver, its LibraOS instances started through the relay while it runs. */
export const withLibraosRelay = <R, UsageR>(
  driver: AnyProviderDriver<R, UsageR>,
): AnyProviderDriver<R, UsageR> =>
  !RELAYED_DRIVERS.has(driver.driverKind)
    ? driver
    : {
        ...driver,
        create: Effect.fn("LibraosRelayAgents.create")(function* (
          input: Parameters<typeof driver.create>[0],
        ): Effect.fn.Return<ProviderInstance, ProviderDriverError, R | Scope.Scope> {
          if (!isLibraosGatewayInstanceId(input.instanceId) || !input.enabled) {
            return yield* driver.create(input);
          }
          const key = yield* (yield* makeConnectedGatewayKey).pipe(
            Effect.map(Option.getOrUndefined),
          );
          const minted = key === undefined ? null : yield* mintRelayToken;
          const route = key === undefined || minted === null ? null : { ...minted, key };
          const relayed = route === null ? input : relayedInstance(input, route);
          // A Pi sending a key of its own keeps calling the Gateway with it.
          if (driver.driverKind === "pi") {
            const origin =
              route !== null && relayed !== input ? route.origin : libraosGatewayOrigin();
            yield* pointPiAgent(input.environment, `${origin}/v1`);
          }
          if (relayed === input) return yield* driver.create(input);
          return withGatewayEndpoint(yield* driver.create({ ...input, ...relayed }));
        }),
      };

const atGateway = <S extends { readonly auth: ServerProvider["auth"] }>(snapshot: S): S => {
  const endpoint = throughRelay(snapshot.auth.endpoint);
  return endpoint === snapshot.auth.endpoint
    ? snapshot
    : { ...snapshot, auth: { ...snapshot.auth, endpoint } };
};

/** Its snapshots name the Gateway where the agent names the relay, as clients and checks expect. */
const withGatewayEndpoint = (instance: ProviderInstance): ProviderInstance => {
  const { snapshot, snapshotForCwd } = instance;
  return {
    ...instance,
    snapshot: {
      ...snapshot,
      getSnapshot: snapshot.getSnapshot.pipe(Effect.map(atGateway)),
      refresh: snapshot.refresh.pipe(Effect.map(atGateway)),
      streamChanges: snapshot.streamChanges.pipe(Stream.map(atGateway)),
    },
    ...(snapshotForCwd === undefined
      ? {}
      : { snapshotForCwd: (cwd: string) => snapshotForCwd(cwd).pipe(Effect.map(atGateway)) }),
  };
};

// Pi reads its base URL from models.json, never the environment; the relay's port is new each run.
const pointPiAgent = Effect.fn("LibraosRelayAgents.pointPi")(function* (
  environment: ResolvedProviderInstanceEnvironment,
  base: string,
) {
  const dir = environment.find((variable) => variable.name === "PI_CODING_AGENT_DIR")?.value;
  const fs = yield* Effect.serviceOption(FileSystem.FileSystem);
  const path = yield* Effect.serviceOption(Path.Path);
  if (dir === undefined || Option.isNone(fs) || Option.isNone(path)) return;
  yield* pointPiGatewayAgentDir(dir, { ...LIBRAOS_PI_TARGET, base }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs.value),
    Effect.provideService(Path.Path, path.value),
    Effect.catch((cause) =>
      Effect.logWarning("LibraOS Gateway: could not point the Pi agent at its relay", { cause }),
    ),
  );
});
