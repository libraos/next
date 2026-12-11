import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, LibraosGatewaySignIn } from "@t3tools/contracts";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { openLibraosSignInPage, useLibraosGatewayCommands } from "~/lib/libraosGatewayState";
import { useManagedPolicy } from "~/state/managedPolicy";
import { Button } from "../../ui/button";
import { RelayPlanNotice } from "./RelayPlanNotice";

type Failure = Parameters<typeof squashAtomCommandFailure>[0];

const isNotAllowed = (failure: Failure) => {
  const error = squashAtomCommandFailure(failure);
  return (
    typeof error === "object" &&
    error !== null &&
    "reason" in error &&
    error.reason === "relay_not_allowed"
  );
};

/**
 * Turns on remote access through LibraOS: a device sign-in approved in the browser registers this
 * computer with the Console's relay. The server keeps the host token; this client never sees it.
 */
export function TurnOnRemoteAccess({
  environmentId,
  onTurnedOn,
}: {
  readonly environmentId: EnvironmentId;
  readonly onTurnedOn: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { canChange, signInStart, signInWait, signInCancel } =
    useLibraosGatewayCommands(environmentId);
  const [state, setState] = useState<{
    readonly busy: boolean;
    readonly waiting: LibraosGatewaySignIn | null;
    readonly error: string | null;
    readonly notAllowed: boolean;
  }>({ busy: false, waiting: null, error: null, notAllowed: false });
  // The server refuses it too; this only spares a sign-in that cannot succeed.
  const policyDenial = managedCapabilityDenial(useManagedPolicy(environmentId), "remoteClients", m);
  if (!canChange) return null;
  if (policyDenial !== undefined) return <span className="block">{policyDenial}</span>;
  const desktop = typeof window !== "undefined" && Boolean(window.desktopBridge);
  const failed = (result: Failure) =>
    setState({
      busy: false,
      waiting: null,
      notAllowed: isNotAllowed(result),
      error:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ||
        gt`Could not reach this environment.`,
    });

  const start = async () => {
    if (state.busy) return;
    setState({ busy: true, waiting: null, error: null, notAllowed: false });
    const started = await signInStart({ environmentId, input: { purpose: "relay" } });
    if (started._tag === "Failure") return failed(started);
    // A browser blocks a window opened after an await: the web build opens it from the button.
    if (desktop) openLibraosSignInPage(started.value.verificationUriComplete);
    setState({ busy: true, waiting: started.value, error: null, notAllowed: false });
    const result = await signInWait({ environmentId, input: {} });
    if (result._tag === "Failure") return failed(result);
    setState({ busy: false, waiting: null, error: null, notAllowed: false });
    onTurnedOn();
  };

  const waiting = state.waiting;
  return (
    <span className="block space-y-2">
      {waiting === null && state.notAllowed ? null : waiting === null ? (
        <Button type="button" size="xs" disabled={state.busy} onClick={() => void start()}>
          <T>Turn on remote access</T>
        </Button>
      ) : (
        <>
          <span role="status" className="block">
            <T>
              Approve in your browser to turn on remote access. Check that the page shows{" "}
              <span className="font-mono font-semibold">
                <Var>{waiting.userCode}</Var>
              </span>
              .
            </T>
          </span>
          <span className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="xs"
              onClick={() => openLibraosSignInPage(waiting.verificationUriComplete)}
            >
              {desktop ? <T>Open LibraOS again</T> : <T>Continue in browser</T>}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => void signInCancel({ environmentId, input: {} })}
            >
              <T>Cancel</T>
            </Button>
          </span>
        </>
      )}
      {state.notAllowed ? (
        <RelayPlanNotice />
      ) : state.error === null ? null : (
        <span role="alert" className="block wrap-anywhere text-destructive">
          {state.error}
        </span>
      )}
    </span>
  );
}
