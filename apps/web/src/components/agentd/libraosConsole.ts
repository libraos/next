import { setLibraosDevGatewayOrigin } from "@t3tools/contracts/libraosGateway";

import { resolveWebConsoleOrigin, resolveWebGatewayOrigin } from "./libraosConsole.logic";

// Inline so a production build drops the variable with its branch.
const resolved = resolveWebConsoleOrigin(
  import.meta.env.DEV,
  import.meta.env.DEV ? import.meta.env.VITE_LIBRAOS_DEV_CONSOLE_ORIGIN : undefined,
);
if (resolved.refused !== undefined) console.error(resolved.refused);

const gateway = resolveWebGatewayOrigin(
  import.meta.env.DEV,
  import.meta.env.DEV ? import.meta.env.VITE_LIBRAOS_DEV_GATEWAY_ORIGIN : undefined,
);
if (gateway.refused !== undefined) console.error(gateway.refused);
if (import.meta.env.DEV) setLibraosDevGatewayOrigin(gateway.origin);

export const libraosConsoleOrigin = resolved.origin;

/** A page of the Console, such as `/credits`. */
export const libraosConsoleUrl = (path: `/${string}`) => `${resolved.origin}${path}`;
