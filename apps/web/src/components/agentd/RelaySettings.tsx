import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { RelayHostDevice, RelayHostPendingDevice } from "@t3tools/contracts/relayHost";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useRelayHostCommands, useRelayHostStatus } from "~/lib/relayHostState";
import { useClientSettings } from "../../hooks/useSettings";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { useManagedPolicy } from "~/state/managedPolicy";
import { formatAccessTimestamp } from "../settings/ConnectionsSettings.logic";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { TurnOnRemoteAccess } from "./relay/LibraosRemoteAccess";
import { PhonePairingCode } from "./relay/PhonePairingCode";
import { RelayPlanNotice } from "./relay/RelayPlanNotice";
import { SeeLibraosPlansButton } from "./LibraosPlans";
import { LibraosAccountNeeded, useLibraosSignedOut } from "./LibraosSignIn";

/**
 * Settings → Phone: the code a phone scans, remote access, and the phones that reach this
 * computer. What `libraos relay status|devices|revoke` show and do.
 */
export function RelaySettings() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const query = useRelayHostStatus(environmentId);
  const { canRevoke, canChange, revokeDevice, approve, setOff, setRequireApproval } =
    useRelayHostCommands(environmentId);
  const status = query.data;
  const m = useMessages();
  // The server does not run the relay host under this policy, so it is not retrying either.
  const policyDenial = managedCapabilityDenial(useManagedPolicy(environmentId), "remoteClients", m);
  const signedOut = useLibraosSignedOut(environmentId);

  if (environmentId === null) return null;
  if (!query.isPending && status === null && query.error === null) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="relay" title={gt`Phone`}>
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
            <T>This connection cannot view this computer&apos;s relay or its devices.</T>
          </p>
        </SettingsSection>
      </SettingsPageContainer>
    );
  }

  const relayOn = status?.relay != null && !status.relay.off;
  return (
    <SettingsPageContainer>
      <SettingsSection id="phone" title={gt`Connect a phone`}>
        <div className="px-3 py-4 sm:px-4">
          <PhonePairingCode
            key={`${environmentId}:${relayOn}`}
            environmentId={environmentId}
            relayOn={relayOn}
          />
        </div>
      </SettingsSection>

      {status === null || status.pending.length === 0 ? null : (
        <SettingsSection id="relay-pending" title={gt`Waiting for your approval`}>
          {status.pending.map((device) => (
            <PendingDeviceRow
              key={device.deviceId}
              device={device}
              canAnswer={canRevoke}
              onApprove={() => approve({ environmentId, input: { deviceId: device.deviceId } })}
              onDecline={() =>
                revokeDevice({ environmentId, input: { deviceId: device.deviceId } })
              }
            />
          ))}
        </SettingsSection>
      )}

      <SettingsSection id="relay" title={gt`Remote access`}>
        {query.error !== null && status === null ? (
          <p role="alert" className="px-3 py-3 text-sm text-destructive sm:px-4">
            {gt`The relay settings could not be read: ${{ error: query.error }}`}
          </p>
        ) : status === null ? (
          <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4" aria-busy="true">
            <T>Reading the relay settings…</T>
          </p>
        ) : status.relay === null && signedOut && policyDenial === undefined ? (
          <div className="space-y-2 px-3 py-3 sm:px-4">
            <LibraosAccountNeeded
              environmentId={environmentId}
              reason={
                <T>
                  Remote access lets your phones and the web reach this computer from anywhere,
                  end-to-end encrypted, through your LibraOS account.
                </T>
              }
            />
            <p className="text-xs text-muted-foreground">
              <T>
                Or connect your own relay with{" "}
                <code>libraos relay connect &lt;relay-url&gt; --token &lt;token&gt;</code>.
              </T>
            </p>
          </div>
        ) : status.relay === null ? (
          <SettingsRow
            id="relay-off"
            title={gt`Remote access is off`}
            description={
              <span className="block space-y-2">
                <span className="block">
                  <T>
                    Sign in to LibraOS to reach this computer from your phones and the web anywhere,
                    end-to-end encrypted. Or connect your own relay with{" "}
                    <code>libraos relay connect &lt;relay-url&gt; --token &lt;token&gt;</code>.
                  </T>
                </span>
                <TurnOnRemoteAccess environmentId={environmentId} onTurnedOn={query.refresh} />
              </span>
            }
          />
        ) : (
          <>
            <SettingsRow
              id="relay-route"
              title={status.relay.libraos ? gt`Remote access through LibraOS` : gt`Relay`}
              description={
                <span className="block">
                  {status.relay.libraos ? (
                    <span className="block break-all">{status.relay.relayUrl}</span>
                  ) : null}
                  {status.relay.hostId === null
                    ? gt`The relay has not told this computer its host id yet.`
                    : gt`Host id ${{ hostId: status.relay.hostId }}`}
                </span>
              }
              control={
                status.relay.libraos ? (
                  <Switch
                    checked={!status.relay.off}
                    disabled={!canChange}
                    aria-label={gt`Remote access through LibraOS`}
                    onCheckedChange={(checked) =>
                      void setOff({ environmentId, input: { off: !checked } })
                    }
                  />
                ) : (
                  <span className="break-all text-sm">{status.relay.relayUrl}</span>
                )
              }
            />
            <SettingsRow
              id="relay-connection"
              title={gt`Connection`}
              description={
                status.relay.online ? (
                  gt`The server is connected to the relay; your devices can reach it.`
                ) : status.relay.off ? (
                  gt`Remote access is off on this computer. Phones reach it only on this network, and it stays off when you sign in again.`
                ) : policyDenial !== undefined ? (
                  policyDenial
                ) : status.relay.notAllowed && status.relay.libraos ? (
                  <RelayPlanNotice />
                ) : status.relay.removed && status.relay.libraos ? (
                  <span className="block space-y-2">
                    <span className="block">
                      <T>
                        LibraOS no longer has this computer: it was removed from your account, or
                        the account signed out or was deleted. Turn remote access on again to sign
                        it back in.
                      </T>
                    </span>
                    <TurnOnRemoteAccess environmentId={environmentId} onTurnedOn={query.refresh} />
                  </span>
                ) : status.relay.removed ? (
                  gt`The relay no longer accepts this computer's token. Connect it again with libraos relay connect.`
                ) : status.relay.notAllowed ? (
                  gt`Remote access isn't turned on for you, so the relay refused this computer. Ask your admin to turn it on in one of your plans; the server tries again on its own.`
                ) : (
                  gt`The server is not connected to the relay right now. It retries on its own while it runs.`
                )
              }
              control={
                <span className="flex items-center gap-2">
                  <span
                    className={
                      status.relay.online
                        ? "text-sm text-success-foreground"
                        : status.relay.off
                          ? "text-sm text-muted-foreground"
                          : status.relay.notAllowed ||
                              status.relay.removed ||
                              policyDenial !== undefined
                            ? "text-sm text-destructive"
                            : "text-sm text-muted-foreground"
                    }
                  >
                    {status.relay.online
                      ? gt`Connected`
                      : status.relay.off
                        ? gt`Off`
                        : status.relay.notAllowed || policyDenial !== undefined
                          ? gt`Not allowed`
                          : status.relay.removed
                            ? gt`Removed`
                            : gt`Not connected`}
                  </span>
                  {/* The LibraOS relay's refusal carries its own Plans link in the description. */}
                  {!status.relay.online &&
                  !status.relay.off &&
                  status.relay.notAllowed &&
                  !status.relay.libraos &&
                  policyDenial === undefined ? (
                    <SeeLibraosPlansButton environmentId={environmentId} />
                  ) : null}
                </span>
              }
            />
            {status.relay.libraos ? (
              <SettingsRow
                id="relay-require-approval"
                title={gt`Ask before a new phone connects`}
                description={gt`A phone that signs in to your LibraOS account waits until you approve it on this computer. Phones you already let in are not asked again.`}
                control={
                  <Switch
                    checked={status.requireApproval}
                    disabled={!canChange}
                    aria-label={gt`Ask before a new phone connects`}
                    onCheckedChange={(checked) =>
                      void setRequireApproval({
                        environmentId,
                        input: { requireApproval: Boolean(checked) },
                      })
                    }
                  />
                }
              />
            ) : null}
          </>
        )}
      </SettingsSection>

      {status === null ? null : (
        <SettingsSection id="relay-devices" title={gt`Devices`}>
          {status.devices.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
              <T>
                No devices reach this computer through remote access yet. A phone that scans the
                code above while remote access is on appears here.
              </T>
            </p>
          ) : (
            status.devices.map((device) => (
              <RelayDeviceRow
                key={device.deviceId}
                device={device}
                canRevoke={canRevoke}
                onRevoke={() =>
                  revokeDevice({ environmentId, input: { deviceId: device.deviceId } })
                }
              />
            ))
          )}
        </SettingsSection>
      )}
    </SettingsPageContainer>
  );
}

function PendingDeviceRow({
  device,
  canAnswer,
  onApprove,
  onDecline,
}: {
  readonly device: RelayHostPendingDevice;
  readonly canAnswer: boolean;
  readonly onApprove: () => Promise<unknown>;
  readonly onDecline: () => Promise<unknown>;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const timestampFormat = useClientSettings().timestampFormat;
  const name = device.label.length > 0 ? device.label : gt`Unnamed device`;
  const answer = async (run: () => Promise<unknown>) => {
    setBusy(true);
    await run();
    setBusy(false);
  };
  return (
    <SettingsRow
      id={`relay-pending-${device.deviceId}`}
      title={name}
      description={gt`Signed in to your LibraOS account · asked ${{ time: formatAccessTimestamp(device.requestedAt, timestampFormat) }}`}
      control={
        canAnswer ? (
          <span className="flex items-center gap-2">
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              aria-label={gt`Decline ${{ name }}`}
              onClick={() => void answer(onDecline)}
            >
              <T>Decline</T>
            </Button>
            <Button
              size="xs"
              disabled={busy}
              aria-label={gt`Approve ${{ name }}`}
              onClick={() => void answer(onApprove)}
            >
              <T>Approve</T>
            </Button>
          </span>
        ) : undefined
      }
    />
  );
}

function RelayDeviceRow({
  device,
  canRevoke,
  onRevoke,
}: {
  readonly device: RelayHostDevice;
  readonly canRevoke: boolean;
  readonly onRevoke: () => ReturnType<ReturnType<typeof useRelayHostCommands>["revokeDevice"]>;
}) {
  const gt = useGT();
  const [revoking, setRevoking] = useState(false);
  const [notice, setNotice] = useState<{ readonly failed: boolean; readonly text: string } | null>(
    null,
  );
  const timestampFormat = useClientSettings().timestampFormat;
  const name = device.label.length > 0 ? device.label : gt`Unnamed device`;
  const seen =
    device.lastConnectedAt === null
      ? gt`Not connected since it was paired`
      : gt`Last connected ${{ time: formatAccessTimestamp(device.lastConnectedAt, timestampFormat) }}`;

  async function revoke() {
    const confirmed = await requestConfirmDialog(
      device.kind === "account"
        ? gt`Revoke ${{ name }}?\nThis computer deletes its key and closes its connection. While it stays signed in to your LibraOS account it can ask again; turn on "Ask before a new phone connects" to decide then.`
        : gt`Revoke ${{ name }}?\nThis computer deletes its relay key and closes its connection. It can reach this computer through the relay again only after pairing anew.`,
      { variant: "destructive" },
    );
    if (confirmed !== true) return;
    setRevoking(true);
    setNotice(null);
    const result = await onRevoke();
    setRevoking(false);
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      setNotice({
        failed: true,
        text: error instanceof Error ? error.message : gt`The device was not revoked.`,
      });
      return;
    }
    if (result.value.relayFailure !== null) {
      setNotice({
        failed: true,
        text: gt`Its key is deleted here, so it cannot get in, but the relay did not drop it: ${{ error: result.value.relayFailure }}`,
      });
    }
  }

  return (
    <SettingsRow
      id={`relay-device-${device.deviceId}`}
      title={name}
      description={
        <span className="break-words">
          {device.kind === "account"
            ? gt`Signed in to your LibraOS account · added ${{ time: formatAccessTimestamp(device.addedAt, timestampFormat) }}`
            : gt`Paired ${{ time: formatAccessTimestamp(device.addedAt, timestampFormat) }}`}{" "}
          · {seen}
          {notice === null ? null : (
            <span
              role={notice.failed ? "alert" : "status"}
              className={notice.failed ? "block text-destructive" : "block"}
            >
              {notice.text}
            </span>
          )}
        </span>
      }
      control={
        canRevoke ? (
          <Button
            size="xs"
            variant="destructive-outline"
            disabled={revoking}
            aria-label={gt`Revoke ${{ name }}`}
            onClick={() => void revoke()}
          >
            {revoking ? gt`Revoking…` : gt`Revoke`}
          </Button>
        ) : undefined
      }
    />
  );
}
