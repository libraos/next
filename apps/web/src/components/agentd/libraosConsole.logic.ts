import {
  LIBRAOS_CLOUD_ORIGIN,
  LIBRAOS_DEV_CONSOLE_ORIGIN_ENV,
  LIBRAOS_DEV_GATEWAY_ORIGIN_ENV,
  LIBRAOS_GATEWAY_ORIGIN,
  parseLibraosConsoleOrigin,
} from "@t3tools/contracts/libraosGateway";

/**
 * The Console the app's links open. Only the Vite dev server passes a development origin
 * (VITE_LIBRAOS_DEV_CONSOLE_ORIGIN); a built app always opens LibraOS's own.
 */
export function resolveWebConsoleOrigin(
  dev: boolean,
  value: string | undefined,
): { readonly origin: string; readonly refused?: string } {
  const trimmed = value?.trim() ?? "";
  if (!dev || trimmed === "") return { origin: LIBRAOS_CLOUD_ORIGIN };
  const parsed = parseLibraosConsoleOrigin(trimmed);
  return parsed.ok
    ? { origin: parsed.origin }
    : {
        origin: LIBRAOS_CLOUD_ORIGIN,
        refused: `VITE_${LIBRAOS_DEV_CONSOLE_ORIGIN_ENV}: ${parsed.message} Links open ${LIBRAOS_CLOUD_ORIGIN}.`,
      };
}

/**
 * The Gateway the app recognizes in agents' endpoints, as the server's LIBRAOS_DEV_GATEWAY_ORIGIN
 * moves it: VITE_LIBRAOS_DEV_GATEWAY_ORIGIN under the Vite dev server only.
 */
export function resolveWebGatewayOrigin(
  dev: boolean,
  value: string | undefined,
): { readonly origin: string; readonly refused?: string } {
  const trimmed = value?.trim() ?? "";
  if (!dev || trimmed === "") return { origin: LIBRAOS_GATEWAY_ORIGIN };
  const parsed = parseLibraosConsoleOrigin(trimmed, "Gateway");
  return parsed.ok
    ? { origin: parsed.origin }
    : {
        origin: LIBRAOS_GATEWAY_ORIGIN,
        refused: `VITE_${LIBRAOS_DEV_GATEWAY_ORIGIN_ENV}: ${parsed.message} The app recognizes ${LIBRAOS_GATEWAY_ORIGIN}.`,
      };
}
