import { useAtomValue } from "@effect/atom-react";
import {
  type ConnectionCatalogEntry,
  connectionRoutes,
  isRelayAddressRoute,
  routeHttpBaseUrl,
} from "@t3tools/client-runtime/connection";
import { relayHostLabelOfUrl } from "@t3tools/relay-session/route";
import type { ReactNode } from "react";

import { refusedRelayHostsAtom } from "./browserRelayTransport";
import { RelayDeviceLimitNotice, RelayPlanNotice } from "./RelayPlanNotice";

/** The relay host label of an environment this browser reaches through a relay, else null. */
const relayHostLabelOfEntry = (entry: ConnectionCatalogEntry): string | null => {
  const route = connectionRoutes(entry).find(isRelayAddressRoute);
  const httpBaseUrl = route === undefined ? null : routeHttpBaseUrl(route);
  return httpBaseUrl === null ? null : relayHostLabelOfUrl(httpBaseUrl);
};

/**
 * An environment's unavailable headline: the plan message when the relay refused this browser
 * because the account's plan has no remote access (close 4405), as mobile's RelayRouteStatus
 * does, so it does not read as a lost connection; likewise when that computer has as many devices
 * as the plan allows (close 4406). `children` otherwise.
 */
export function RelayRefusalHeadline({
  entry,
  children,
}: {
  readonly entry: ConnectionCatalogEntry;
  readonly children: ReactNode;
}) {
  const refused = useAtomValue(refusedRelayHostsAtom);
  const label = relayHostLabelOfEntry(entry);
  const refusal = label === null ? undefined : refused.get(label);
  if (refusal === "not-allowed") return <RelayPlanNotice />;
  if (refusal === "device-limit") return <RelayDeviceLimitNotice />;
  return children;
}
