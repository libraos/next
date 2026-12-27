import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { openLibraosSignInPage } from "~/lib/libraosGatewayState";
import { useEnvironments } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { SettingsRow, SettingsSection } from "../../settings/settingsLayout";
import { Button } from "../../ui/button";
import { LibraosAccountNeeded } from "../LibraosSignIn";
import { consoleAccountStateAtom } from "./consoleAccount";
import {
  type AccountComputer,
  accountComputersAtom,
  cancelConsoleSignIn,
  refreshAccountComputers,
  signOutOfConsole,
  startConsoleSignIn,
} from "./consoleAccountCommands";

const NO_COMPUTERS: ReadonlyArray<AccountComputer> = [];

/**
 * The person's LibraOS account on this device. Signed in, every computer they turned remote
 * access on for is added to the environments below once it is online; the ones that cannot be
 * opened yet are listed here with what to do about it.
 */
export function AccountComputers() {
  const gt = useGT();
  const m = useMessages();
  const account = useAtomValue(consoleAccountStateAtom);
  const listed = AsyncResult.getOrElse(useAtomValue(accountComputersAtom), () => NO_COMPUTERS);
  const saved = new Set<string>(useEnvironments().environments.map((each) => each.environmentId));
  const signIn = useAtomCommand(startConsoleSignIn, { reportFailure: false });
  const cancel = useAtomCommand(cancelConsoleSignIn, { reportFailure: false });
  const signOut = useAtomCommand(signOutOfConsole, { reportFailure: false });
  const refresh = useAtomCommand(refreshAccountComputers, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const desktop = typeof window !== "undefined" && Boolean(window.desktopBridge);

  const start = async () => {
    setBusy(true);
    setError(null);
    const started = await signIn(undefined);
    setBusy(false);
    if (started._tag === "Failure") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(started), m) || gt`Could not reach LibraOS.`,
      );
      return;
    }
    // A browser blocks a window opened after an await: the web build opens it from the button.
    if (desktop) openLibraosSignInPage(started.value.verificationUriComplete);
  };

  if (account._tag === "SignedOut") {
    const ended =
      account.ended === "expired"
        ? gt`The sign-in code ran out. Start again.`
        : account.ended === "denied"
          ? gt`The sign-in was not approved.`
          : account.ended === "revoked"
            ? gt`This device was signed out of your LibraOS account. Sign in again.`
            : account.ended === "failed"
              ? gt`LibraOS could not finish the sign-in. Try again.`
              : null;
    return (
      <SettingsSection id="libraos-account" title={gt`Your computers`}>
        <div className="space-y-2 px-3 py-3 sm:px-4">
          <LibraosAccountNeeded
            environmentId={null}
            reason={gt`Sign in to LibraOS and every computer where you turned on remote access is listed below, ready to open.`}
            action={
              <Button type="button" size="xs" disabled={busy} onClick={() => void start()}>
                <T>Sign in to LibraOS</T>
              </Button>
            }
          />
          {(error ?? ended) === null ? null : (
            <p role="alert" className="wrap-anywhere text-destructive text-xs">
              {error ?? ended}
            </p>
          )}
        </div>
      </SettingsSection>
    );
  }

  if (account._tag === "SigningIn") {
    const code = account.code;
    return (
      <SettingsSection id="libraos-account" title={gt`Your computers`}>
        <SettingsRow
          title={gt`Approve the sign-in in your browser`}
          description={
            <span role="status">
              <T>
                Check that the page shows{" "}
                <span className="font-mono font-semibold">
                  <Var>{code.userCode}</Var>
                </span>
                .
              </T>
            </span>
          }
          control={
            <span className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                size="xs"
                onClick={() => openLibraosSignInPage(code.verificationUriComplete)}
              >
                {desktop ? <T>Open LibraOS again</T> : <T>Continue in browser</T>}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => void cancel(undefined)}
              >
                <T>Cancel</T>
              </Button>
            </span>
          }
        />
      </SettingsSection>
    );
  }

  const notHere = listed.filter((computer) => !saved.has(computer.environmentId));
  return (
    <SettingsSection id="libraos-account" title={gt`Your computers`}>
      <SettingsRow
        title={account.email}
        description={gt`Computers where you turned on remote access are added to the environments below when they are online.`}
        control={
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void signOut(undefined).then(() => setBusy(false));
            }}
          >
            <T>Sign out</T>
          </Button>
        }
      />
      {notHere.map((computer) => (
        <SettingsRow
          key={computer.environmentId}
          title={computer.name}
          description={
            computer.unavailableReason === "pending-approval"
              ? gt`Waiting for approval. On that computer, open Settings, then Phone, and approve this device.`
              : computer.unavailableReason === "offline"
                ? gt`Offline. Open LibraOS Next on that computer.`
                : computer.unavailableReason === undefined
                  ? gt`Connecting…`
                  : gt`LibraOS could not check this computer.`
          }
          control={
            computer.unavailableReason === undefined ? undefined : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void refresh(undefined)}
              >
                <T>Check again</T>
              </Button>
            )
          }
        />
      ))}
    </SettingsSection>
  );
}
