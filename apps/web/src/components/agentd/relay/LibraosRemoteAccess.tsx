import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosGatewaySignIn } from "@t3tools/contracts/libraosGateway";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { openLibraosSignInPage, useLibraosGatewayCommands } from "~/lib/libraosGatewayState";
import { useManagedPolicy } from "~/state/managedPolicy";
import { Button } from "../../ui/button";
import { RelayComputersNotice, RelayPlanNotice } from "./RelayPlanNotice";

type Failure = Parameters<typeof squashAtomCommandFailure>[0];

type Refusal = "relay_not_allowed" | "too_many_computers" | "environment_in_use";

/** The Console's reason for refusing this computer, when the server named one. */
const refusalOf = (failure: Failure): Refusal | null => {
  const error = squashAtomCommandFailure(failure);
  if (typeof error !== "object" || error === null || !("reason" in error)) return null;
  const reason = error.reason;
  return reason === "relay_not_allowed" ||
    reason === "too_many_computers" ||
    reason === "environment_in_use"
    ? reason
    : null;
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
    readonly refusal: Refusal | null;
  }>({ busy: false, waiting: null, error: null, refusal: null });
  // The server refuses it too; this only spares a sign-in that cannot succeed.
  const policyDenial = managedCapabilityDenial(useManagedPolicy(environmentId), "remoteClients", m);
  if (!canChange) return null;
  if (policyDenial !== undefined) return <span className="block">{policyDenial}</span>;
  const desktop = typeof window !== "undefined" && Boolean(window.desktopBridge);
  const failed = (result: Failure) =>
    setState({
      busy: false,
      waiting: null,
      refusal: refusalOf(result),
      error:
        thrownErrorMessage(squashAtomCommandFailure(result), m) ||
        gt`Could not reach this environment.`,
    });

  const start = async () => {
    if (state.busy) return;
    setState({ busy: true, waiting: null, error: null, refusal: null });
    const started = await signInStart({ environmentId, input: { purpose: "relay" } });
    if (started._tag === "Failure") return failed(started);
    // A browser blocks a window opened after an await: the web build opens it from the button.
    if (desktop) openLibraosSignInPage(started.value.verificationUriComplete);
    setState({ busy: true, waiting: started.value, error: null, refusal: null });
    const result = await signInWait({ environmentId, input: {} });
    if (result._tag === "Failure") return failed(result);
    setState({ busy: false, waiting: null, error: null, refusal: null });
    onTurnedOn();
  };

  const waiting = state.waiting;
  return (
    <span className="block space-y-2">
      {waiting === null && state.refusal === "relay_not_allowed" ? null : waiting === null ? (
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
      {state.refusal === "relay_not_allowed" ? (
        <RelayPlanNotice />
      ) : state.refusal !== null ? (
        <RelayComputersNotice reason={state.refusal} />
      ) : state.error === null ? null : (
        <span role="alert" className="block wrap-anywhere text-destructive">
          {state.error}
        </span>
      )}
    </span>
  );
}
