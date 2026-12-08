import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useEffectEvent, useState } from "react";

import {
  openLibraosSignInPage,
  useLibraosGateway,
  useLibraosGatewayCommands,
  useLibraosSignIn,
} from "../../lib/libraosGatewayState";
import { toastManager } from "../ui/toast";

// The revoke waits this window runs, so a card mounted again does not wait twice.
const revokeWaits = new Set<EnvironmentId>();

/**
 * Switch account: the connect screen's Disconnect (a revoke for a signed-in key, its own approval)
 * marked as switching, so the new sign-in gives the Gateway agents back their settings. `revoking`
 * is that approval while it waits, whichever client started it. `supported` is false on a host
 * whose disconnect still deletes Pi's directory, sessions included.
 */
export function useLibraosSwitchAccount(target: EnvironmentId | null) {
  const gt = useGT();
  const m = useMessages();
  const gateway = useLibraosGateway(target);
  const environmentId = gateway.environmentId;
  const signIn = useLibraosSignIn(environmentId);
  const { canChange, disconnect, signInStart, signInWait, signInCancel } =
    useLibraosGatewayCommands(environmentId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = gateway.data;
  const revoking = status?.signIn?.purpose === "revoke" ? status.signIn : null;
  const supported = status?.switchAccount === true;

  const failure = (result: Parameters<typeof squashAtomCommandFailure>[0]) =>
    thrownErrorMessage(squashAtomCommandFailure(result), m) ||
    gt("Could not reach this environment.");

  const waitForRevoke = async (environment: EnvironmentId) => {
    revokeWaits.add(environment);
    const result = await signInWait({ environmentId: environment, input: {} });
    revokeWaits.delete(environment);
    return result;
  };

  const start = async () => {
    if (environmentId === null || !canChange || busy || !supported) return;
    setError(null);
    if (!status?.account) {
      setBusy(true);
      const removed = await disconnect({ environmentId, input: { switching: true } });
      setBusy(false);
      if (removed._tag === "Failure") {
        setError(failure(removed));
        return;
      }
      await signIn.start();
      return;
    }
    // As the sign-in does: a browser blocks a tab opened after an await, the desktop opens its own.
    const desktop = typeof window !== "undefined" && Boolean(window.desktopBridge);
    const tab = desktop ? null : window.open("", "_blank");
    if (tab !== null) tab.opener = null;
    setBusy(true);
    const started = await signInStart({
      environmentId,
      input: { purpose: "revoke", switching: true },
    });
    setBusy(false);
    if (started._tag === "Failure") {
      tab?.close();
      setError(failure(started));
      return;
    }
    const page = started.value.verificationUriComplete;
    if (tab !== null) tab.location.href = page;
    else if (desktop) openLibraosSignInPage(page);
    const revoked = await waitForRevoke(environmentId);
    if (revoked._tag === "Failure") {
      setError(failure(revoked));
      return;
    }
    // Whether LibraOS revoked the key or it was only removed here: the new sign-in clears it.
    if (revoked.value.notice) toastManager.add({ type: "info", title: revoked.value.notice });
    await signIn.start();
  };

  const cancel = async () => {
    if (environmentId === null) return;
    const result = await signInCancel({ environmentId, input: {} });
    if (result._tag === "Failure") setError(failure(result));
  };

  const pendingCode = revoking?.userCode ?? null;
  const follow = useEffectEvent((environment: EnvironmentId) => {
    if (!revokeWaits.has(environment)) void waitForRevoke(environment);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows a revoke the server is already running (after a reload or from the connect screen), so the card sees it end
  useEffect(() => {
    if (pendingCode !== null && environmentId !== null) follow(environmentId);
  }, [pendingCode, environmentId]);

  return { supported, canChange, busy, error, revoking, start, cancel };
}
