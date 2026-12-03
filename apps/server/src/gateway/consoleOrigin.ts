import {
  LIBRAOS_CLOUD_ORIGIN,
  LIBRAOS_DEV_CONSOLE_ORIGIN_ENV,
  parseLibraosConsoleOrigin,
} from "@t3tools/contracts";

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
