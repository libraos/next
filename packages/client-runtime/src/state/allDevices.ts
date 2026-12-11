/**
 * The one list of computers a person can open, shared by every client: the ones this device
 * paired (scanned, typed, or opened once from the account) and the ones the signed-in account
 * lists, one row per computer.
 */
import type { RelayEnvironmentDiscoveryState } from "../relay/discovery.ts";

/** Why a row cannot be opened now. Each client words it with what to do about it. */
export type DeviceUnavailableReason =
  | "offline"
  | "pending-approval"
  | "not-allowed"
  | "unauthorized"
  | "error";

export type DeviceRoute = "lan" | "relay";

export interface DeviceWorkspace {
  readonly id: string;
  readonly name: string;
}

/** A computer saved on this device, with the route its connection uses now. */
export interface ScannedDevice {
  readonly environmentId: string;
  /** The relay host id, when this device has a relay route to it. */
  readonly hostId?: string | undefined;
  readonly name: string;
  readonly online: boolean;
  readonly route: DeviceRoute | null;
  readonly unavailableReason?: DeviceUnavailableReason | undefined;
}

/** A computer the signed-in account lists. */
export interface AccountDevice {
  readonly environmentId: string;
  readonly hostId?: string | undefined;
  readonly name: string;
  readonly online: boolean;
  readonly unavailableReason?: DeviceUnavailableReason | undefined;
}

export interface DeviceRow {
  readonly environmentId: string;
  readonly hostId: string | null;
  readonly name: string;
  readonly online: boolean;
  /** The route in use; null while nothing is connected. */
  readonly route: DeviceRoute | null;
  readonly unavailableReason?: DeviceUnavailableReason;
  readonly workspaces: ReadonlyArray<DeviceWorkspace>;
  /** Saved on this device. */
  readonly scanned: boolean;
  /** Listed by the signed-in account. */
  readonly account: boolean;
}

/**
 * Rows for `scanned ∪ account`, matched by environment id or relay host id. A saved entry names
 * the row, since its server reported that name last, and keeps its route, so a computer reached
 * on the LAN stays a LAN row when the account also lists it. Online ones come first, then by name.
 */
export function deriveAllDevices(
  scanned: ReadonlyArray<ScannedDevice>,
  account: ReadonlyArray<AccountDevice>,
  workspacesByEnvironment: ReadonlyMap<string, ReadonlyArray<DeviceWorkspace>>,
): ReadonlyArray<DeviceRow> {
  const rows: Array<DeviceRow> = scanned.map((device) => ({
    environmentId: device.environmentId,
    hostId: device.hostId ?? null,
    name: device.name,
    online: device.online,
    route: device.online ? device.route : null,
    ...(device.online || device.unavailableReason === undefined
      ? {}
      : { unavailableReason: device.unavailableReason }),
    workspaces: [],
    scanned: true,
    account: false,
  }));
  for (const device of account) {
    const index = rows.findIndex(
      (row) =>
        row.environmentId === device.environmentId ||
        (device.hostId !== undefined && row.hostId === device.hostId),
    );
    const row = rows[index];
    if (row === undefined) {
      rows.push({
        environmentId: device.environmentId,
        hostId: device.hostId ?? null,
        name: device.name,
        online: device.online,
        route: null,
        ...(device.online
          ? {}
          : { unavailableReason: device.unavailableReason ?? ("offline" as const) }),
        workspaces: [],
        scanned: false,
        account: true,
      });
      continue;
    }
    const online = row.online || device.online;
    const reason = online ? undefined : (row.unavailableReason ?? device.unavailableReason);
    const { unavailableReason: _previous, ...rest } = row;
    rows[index] = {
      ...rest,
      hostId: row.hostId ?? device.hostId ?? null,
      online,
      ...(reason === undefined ? {} : { unavailableReason: reason }),
      account: true,
    };
  }
  return rows
    .map((row) => ({ ...row, workspaces: workspacesByEnvironment.get(row.environmentId) ?? [] }))
    .sort(
      (a, b) =>
        Number(b.online) - Number(a.online) ||
        a.name.localeCompare(b.name) ||
        a.environmentId.localeCompare(b.environmentId),
    );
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
