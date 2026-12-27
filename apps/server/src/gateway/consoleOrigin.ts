import {
  LIBRAOS_CLOUD_ORIGIN,
  LIBRAOS_DEV_CONSOLE_ORIGIN_ENV,
  LIBRAOS_DEV_GATEWAY_ORIGIN_ENV,
  LIBRAOS_GATEWAY_ORIGIN,
  parseLibraosConsoleOrigin,
  setLibraosDevGatewayOrigin,
} from "@t3tools/contracts/libraosGateway";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";

// The packed server (npm, desktop and every release) has this defined, so it always talks to
// LIBRAOS_CLOUD_ORIGIN; only a run from source (`vp run dev`) may point at another Console.
declare const __LIBRAOS_PACKED_BUILD__: boolean | undefined;
export const isPackedBuild = typeof __LIBRAOS_PACKED_BUILD__ !== "undefined";

export type ConsoleOrigin =
  | { readonly origin: string; readonly override: boolean }
  | { readonly refused: string };

/** The Console every device sign-in, key, billing and relay request of this server goes to. */
export function resolveConsoleOrigin(
  env: Readonly<Record<string, string | undefined>>,
  packed: boolean = isPackedBuild,
): ConsoleOrigin {
  const value = env[LIBRAOS_DEV_CONSOLE_ORIGIN_ENV]?.trim() ?? "";
  if (packed || value === "") return { origin: LIBRAOS_CLOUD_ORIGIN, override: false };
  const parsed = parseLibraosConsoleOrigin(value);
  if (!parsed.ok) return { refused: `${LIBRAOS_DEV_CONSOLE_ORIGIN_ENV}: ${parsed.message}` };
  return { origin: parsed.origin, override: parsed.origin !== LIBRAOS_CLOUD_ORIGIN };
}

/**
 * The Gateway this server asks for models and points its Gateway agents at. A development Console
 * makes keys LibraOS's own Gateway does not know, so moving the Console alone is refused: the
 * Gateway must be named too, even when that is LibraOS's own on purpose.
 */
export function resolveGatewayOrigin(
  env: Readonly<Record<string, string | undefined>>,
  packed: boolean = isPackedBuild,
): ConsoleOrigin {
  if (packed) return { origin: LIBRAOS_GATEWAY_ORIGIN, override: false };
  const value = env[LIBRAOS_DEV_GATEWAY_ORIGIN_ENV]?.trim() ?? "";
  if (value === "") {
    const console = resolveConsoleOrigin(env, packed);
    if ("origin" in console && console.override) {
      return {
        refused: `${LIBRAOS_DEV_CONSOLE_ORIGIN_ENV} is set but ${LIBRAOS_DEV_GATEWAY_ORIGIN_ENV} is not, so this development Console's keys would go to ${LIBRAOS_GATEWAY_ORIGIN}. Set ${LIBRAOS_DEV_GATEWAY_ORIGIN_ENV} to its Gateway (or to ${LIBRAOS_GATEWAY_ORIGIN} to send them there on purpose).`,
      };
    }
    return { origin: LIBRAOS_GATEWAY_ORIGIN, override: false };
  }
  const parsed = parseLibraosConsoleOrigin(value, "Gateway");
  if (!parsed.ok) return { refused: `${LIBRAOS_DEV_GATEWAY_ORIGIN_ENV}: ${parsed.message}` };
  return { origin: parsed.origin, override: parsed.origin !== LIBRAOS_GATEWAY_ORIGIN };
}

/**
 * Reads both development overrides once at start: stops the server with the reason for a wrong
 * value, and moves the Gateway for everything that sends to it or recognizes it.
 */
export const applyDevLibraosOrigins = Effect.gen(function* () {
  const env = yield* HostProcess.Environment;
  const console = resolveConsoleOrigin(env);
  if ("refused" in console) return yield* Effect.die(new Error(console.refused));
  const gateway = resolveGatewayOrigin(env);
  if ("refused" in gateway) return yield* Effect.die(new Error(gateway.refused));
  setLibraosDevGatewayOrigin(gateway.origin);
  return { console, gateway };
});

/** Console's Credits page on `origin`. */
export const consoleCreditsUrl = (origin: string) => `${origin}/credits`;

/**
 * A page link Console answered: https, or on the Console itself (a development Console on this
 * machine answers its own http:// links).
 */
export function consolePageUrl(value: unknown, origin: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.origin === origin ? trimmed : null;
  } catch {
    return null;
  }
}
