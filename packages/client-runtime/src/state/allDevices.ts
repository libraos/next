/** The signed-in account's computers, as every client lists them. */
import type { RelayEnvironmentDiscoveryState } from "../relay/discovery.ts";

/** Why a row cannot be opened now. Each client words it with what to do about it. */
export type DeviceUnavailableReason =
  | "offline"
  | "pending-approval"
  | "not-allowed"
  | "unauthorized"
  | "error";

/** A computer the signed-in account lists. */
export interface AccountDevice {
  readonly environmentId: string;
  readonly hostId?: string | undefined;
  readonly name: string;
  readonly online: boolean;
  readonly unavailableReason?: DeviceUnavailableReason | undefined;
}

/** The account's computers from its listing; one still being checked is not called offline yet. */
export function accountDevicesFromDiscovery(
  state: RelayEnvironmentDiscoveryState,
): ReadonlyArray<AccountDevice> {
  return [...state.environments.values()].map(({ environment, availability }) => ({
    environmentId: environment.environmentId,
    name: environment.label,
    online: availability === "online",
    ...(availability === "offline"
      ? { unavailableReason: "offline" as const }
      : availability === "error"
        ? { unavailableReason: "error" as const }
        : {}),
  }));
}
