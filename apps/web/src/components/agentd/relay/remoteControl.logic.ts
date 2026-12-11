import type { EnvironmentId, RelayHostStatus, ThreadId } from "@t3tools/contracts";

/** What `/remote-control`, `/remote-control off` and `/remote-control status` ask for. */
export type RemoteControlMode = "on" | "off" | "status";

export const REMOTE_CONTROL_COMMANDS = {
  on: "remote-control",
  off: "remote-control off",
  status: "remote-control status",
} as const satisfies Record<RemoteControlMode, string>;

export type RemoteControlCommand = (typeof REMOTE_CONTROL_COMMANDS)[RemoteControlMode];

export function remoteControlModeOf(command: string): RemoteControlMode | null {
  for (const [mode, name] of Object.entries(REMOTE_CONTROL_COMMANDS)) {
    if (name === command) return mode as RemoteControlMode;
  }
  return null;
}

/** The composer's `/remote-control` commands, shown by their command like every other built-in one. */
export function remoteControlSlashItems(descriptions: Record<RemoteControlMode, string>) {
  return (["on", "off", "status"] as const).map((mode) => {
    const command = REMOTE_CONTROL_COMMANDS[mode];
    return {
      id: `slash:${command}`,
      type: "slash-command",
      command,
      label: `/${command}`,
      description: descriptions[mode],
    } as const;
  });
}

/**
 * What the dialog does for the asked mode, from the same relay state Settings → Phone shows:
 * sign in first where this computer has no LibraOS relay (or LibraOS dropped it), switch the
 * relay on or off where it is the other way, and otherwise only show where it stands.
 */
export type RemoteControlStep = "sign-in" | "turn-on" | "turn-off" | "show";

export function remoteControlStep(
  relay: RelayHostStatus["relay"],
  mode: RemoteControlMode,
): RemoteControlStep {
  if (mode === "status") return "show";
  if (mode === "off") return relay !== null && relay.libraos && !relay.off ? "turn-off" : "show";
  if (relay === null || (relay.libraos && relay.removed)) return "sign-in";
  if (relay.libraos && relay.off) return "turn-on";
  return "show";
}

/** The phone app's link to one thread; it opens there once the phone reaches this computer. */
export function phoneThreadLink(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `t3code://threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(threadId)}`;
}
