import { LIBRAOS_CLOUD_ORIGIN, parseLibraosConsoleOrigin } from "@t3tools/contracts/libraosGateway";

/**
 * The LibraOS Console this app signs in to. Only a development build reads another origin
 * (EXPO_PUBLIC_LIBRAOS_DEV_CONSOLE_ORIGIN); a store build always uses LibraOS's own.
 */
export function resolveMobileConsoleOrigin(dev: boolean, value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  if (!dev || trimmed === "") return LIBRAOS_CLOUD_ORIGIN;
  const parsed = parseLibraosConsoleOrigin(trimmed);
  return parsed.ok ? parsed.origin : LIBRAOS_CLOUD_ORIGIN;
}

// Unit tests load this module without React Native's globals.
export const libraosConsoleOrigin = resolveMobileConsoleOrigin(
  typeof __DEV__ === "boolean" && __DEV__,
  process.env.EXPO_PUBLIC_LIBRAOS_DEV_CONSOLE_ORIGIN,
);
