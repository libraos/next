import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";

export interface MachineInput {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly phase: EnvironmentConnectionPhase;
  readonly kind: EnvironmentMachineKind;
}

export interface MachineRow extends MachineInput {
  /** The computer this app's own server runs on. */
  readonly here: boolean;
  readonly tone: "ok" | "busy" | "off" | "failed";
}

const TONE: Record<EnvironmentConnectionPhase, MachineRow["tone"]> = {
  connected: "ok",
  connecting: "busy",
  reconnecting: "busy",
  available: "off",
  offline: "off",
  error: "failed",
  unsupported: "failed",
};

/** This computer first, then the others by name. */
export function machineRows(
  environments: ReadonlyArray<MachineInput>,
  primary: EnvironmentId | null,
): ReadonlyArray<MachineRow> {
  return environments
    .map((environment) => ({
      ...environment,
      here: environment.environmentId === primary,
      tone: TONE[environment.phase],
    }))
    .toSorted((a, b) => Number(b.here) - Number(a.here) || a.label.localeCompare(b.label));
}
