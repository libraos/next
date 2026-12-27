import type {
  RelayHostDevice,
  RelayHostPendingDevice,
  RelayHostStatus,
} from "@t3tools/contracts/relayHost";

const accountKey = (deviceId: string) => `account:${deviceId}`;
const pendingKey = (deviceId: string) => `pending:${deviceId}`;

/**
 * What to tell the person at this computer since the last look: account phones that got in, and
 * phones waiting for approval. A phone that waits is told of even on the first look, since it
 * waits until someone answers; phones already let in before the first look are not news.
 */
export const relayArrivals = (
  seen: ReadonlySet<string> | null,
  status: Pick<RelayHostStatus, "devices" | "pending">,
): {
  readonly seen: ReadonlySet<string>;
  readonly connected: ReadonlyArray<RelayHostDevice>;
  readonly waiting: ReadonlyArray<RelayHostPendingDevice>;
} => {
  const accounts = status.devices.filter((device) => device.kind === "account");
  return {
    seen: new Set([
      ...accounts.map((device) => accountKey(device.deviceId)),
      ...status.pending.map((device) => pendingKey(device.deviceId)),
    ]),
    connected:
      seen === null ? [] : accounts.filter((device) => !seen.has(accountKey(device.deviceId))),
    waiting: status.pending.filter((device) => !(seen?.has(pendingKey(device.deviceId)) ?? false)),
  };
};
