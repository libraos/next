import type { AuthPairingCredentialResult } from "@t3tools/contracts/auth";
import {
  hostedRelayPairingUrl,
  type RelayRoute,
  setRelayRouteOnUrl,
} from "@t3tools/relay-session/route";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { mintRelayDeviceToken } from "./relayApi.ts";
import {
  loadOrCreateHostKey,
  readActiveRelayConfig,
  recordPairingCode,
  toBase64Url,
} from "./relayStore.ts";

export interface RelayPairingInput {
  readonly stateDir: string;
  /** The link's one-time token; it doubles as the relay pairing code. */
  readonly credential: string;
  readonly expiresAt: number;
  readonly label: string;
  readonly now: number;
  /** The pairing link the credential belongs to, when it is one. */
  readonly pairingLinkId?: string;
}

/** No route when this host has no relay; `note` says why one it has could not be added. */
export interface RelayPairingRoute {
  readonly route?: RelayRoute;
  /** The route is the LibraOS Console's relay, so a link may open the hosted web app. */
  readonly libraos?: boolean;
  readonly note?: string;
}

/**
 * When this host is connected to a relay, mints a device token and lets the link's token pair one
 * device through the relay. Never fails: a link without the relay still works directly.
 */
const mintRelayPairingRoute = async (input: RelayPairingInput): Promise<RelayPairingRoute> => {
  try {
    const config = await readActiveRelayConfig(input.stateDir);
    if (config === null) return {};
    if (config.hostId === null) {
      return {
        note: "The relay has not told this computer its host id yet, so this link works only directly.",
      };
    }
    const minted = await mintRelayDeviceToken(config, input.label);
    const hostKey = await loadOrCreateHostKey(input.stateDir);
    await recordPairingCode(
      input.stateDir,
      input.credential,
      {
        deviceId: minted.deviceId,
        label: input.label,
        ...(input.pairingLinkId === undefined ? {} : { pairingLinkId: input.pairingLinkId }),
      },
      { now: input.now, expiresAt: input.expiresAt },
    );
    return {
      route: {
        relayUrl: config.relayUrl,
        hostId: config.hostId,
        hostKey: toBase64Url(hostKey.publicKey),
        deviceToken: minted.deviceToken,
      },
      ...(config.source === "libraos" ? { libraos: true } : {}),
    };
  } catch (cause) {
    return {
      note: `This link works only directly: ${cause instanceof Error ? cause.message : String(cause)}`,
    };
  }
};

export interface RelayPairing {
  readonly pairingUrl: string;
  readonly viaRelay: boolean;
  /** The link opens the hosted web app, which reaches this computer through the Console's relay. */
  readonly hosted: boolean;
  readonly note?: string;
}

declare const __T3CODE_BUILD_HOSTED_APP_URL__: string | undefined;

/**
 * The hosted web app this build's Settings links pairing to: the web build's VITE_HOSTED_APP_URL,
 * fixed when a release is built, and read from the environment in a source run as the web dev
 * server does. None when the build has no hosted app.
 */
export const buildHostedAppUrl = Effect.gen(function* () {
  const value =
    typeof __T3CODE_BUILD_HOSTED_APP_URL__ === "undefined"
      ? Option.getOrUndefined(
          yield* Config.option(Config.String("VITE_HOSTED_APP_URL")).pipe(
            Effect.orElseSucceed(() => Option.none<string>()),
          ),
        )
      : __T3CODE_BUILD_HOSTED_APP_URL__;
  const trimmed = value?.trim() ?? "";
  if (trimmed === "" || !URL.canParse(trimmed)) return undefined;
  return trimmed;
});

/**
 * The pairing link with the relay route in its fragment, which never reaches a server log. For the
 * LibraOS Console's relay and a build with a hosted app, or any relay with the operator's hosted
 * app, the hosted app's link, as Settings makes.
 */
export const addRelayToPairingUrl = async (
  input: RelayPairingInput & {
    readonly pairingUrl: string;
    /** The operator's hosted app (T3CODE_HOSTED_APP_URL): used with any relay. */
    readonly hostedAppUrl?: string | undefined;
    /** The build's hosted app: used with the LibraOS Console's relay only. */
    readonly libraosHostedAppUrl?: string | undefined;
  },
): Promise<RelayPairing> => {
  const { route, libraos, note } = await mintRelayPairingRoute(input);
  const hostedAppUrl =
    input.hostedAppUrl ?? (libraos === true ? input.libraosHostedAppUrl : undefined);
  return {
    pairingUrl:
      route === undefined
        ? input.pairingUrl
        : hostedAppUrl === undefined
          ? setRelayRouteOnUrl(input.pairingUrl, route)
          : hostedRelayPairingUrl({
              hostedAppUrl,
              host: new URL(input.pairingUrl).origin,
              credential: input.credential,
              route,
            }),
    viaRelay: route !== undefined,
    hosted: route !== undefined && hostedAppUrl !== undefined,
    ...(note === undefined ? {} : { note }),
  };
};

/** Adds this server's relay route to a credential that pairs a device; agent approval codes get none. */
export const withRelayRoute = (stateDir: string) =>
  Effect.fn("relay.withRelayRoute")(function* (issued: AuthPairingCredentialResult) {
    if (issued.access !== undefined || issued.purpose !== undefined) return issued;
    const now = yield* Clock.currentTimeMillis;
    const { route, libraos, note } = yield* Effect.promise(() =>
      mintRelayPairingRoute({
        stateDir,
        credential: issued.credential,
        expiresAt: DateTime.toEpochMillis(issued.expiresAt),
        label: issued.label ?? "Pairing link",
        now,
        pairingLinkId: issued.id,
      }),
    );
    if (note !== undefined) yield* Effect.logWarning(note);
    return route === undefined
      ? issued
      : { ...issued, relay: libraos === true ? { ...route, libraos } : route };
  });
