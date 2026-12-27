import type { AgentdHeldGatewayKey, AgentdWorkspaceError } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdWorkspaceDefaults } from "../../lib/agentdState";
import { useLibraosCredits } from "../../lib/libraosGatewayState";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { workspacePlace } from "./cloudRun.logic";
import { gatewayHost, holdsGatewayKey } from "./workspaceSource.logic";

/** What stands in the company gateway's way on this computer (core#2211), as last read. */
function useOwnChoice(environmentId: EnvironmentId) {
  const { data, refresh } = useAgentdWorkspaceDefaults(environmentId);
  const defaults = data?.state === "read" ? data : null;
  return {
    holdsKey: defaults === null || holdsGatewayKey(defaults),
    /** Where workspaces open as it is; null when nowhere, or not known. */
    place: defaults === null ? null : (workspacePlace(defaults)?.kind ?? null),
    refresh,
  };
}

/** Why a message for Cloud waits. */
export function OwnChoiceTitle({ environmentId }: { readonly environmentId: EnvironmentId }) {
  return useOwnChoice(environmentId).holdsKey ? (
    <T>Not sent yet: your own gateway key is set on this computer</T>
  ) : (
    <T>Not sent yet: your company gateway was removed from this computer</T>
  );
}

/**
 * The company gateway in place of the person's own choice. With no key of theirs there is nothing
 * to lose, and nothing to ask. Else the server names the key it would replace, and their yes goes
 * back with that name: a key saved since the question is kept, and asked about anew.
 */
export function UseCompanyGatewayButton({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const { refresh } = useOwnChoice(environmentId);
  const credits = useLibraosCredits(environmentId);
  const run = useAtomCommand(agentdEnvironment.workspaceGatewayKey, { reportFailure: false });
  const [asking, setAsking] = useState(false);
  /** The key the question names. */
  const [held, setHeld] = useState<AgentdHeldGatewayKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<AgentdWorkspaceError | "unanswered" | "changed" | null>(
    null,
  );

  async function take(replace: AgentdHeldGatewayKey | null) {
    setBusy(true);
    setRefused(null);
    const result = await run({
      environmentId,
      input: { action: "company", ...(replace === null ? {} : { replace }) },
    });
    setBusy(false);
    if (result._tag !== "Success") setRefused("unanswered");
    else if (result.value.kind === "error") setRefused(result.value.error);
    else if (result.value.kind === "held") {
      setHeld(result.value.key);
      setAsking(true);
      if (replace !== null) setRefused("changed");
    } else setAsking(false);
    // Also after a refusal: what stands in the way can be another thing by now.
    refresh();
    credits.refresh();
  }

  const failure =
    refused === null ? null : (
      <p role="alert" className="order-last text-destructive text-xs">
        {refused === "unanswered" ? (
          <T>LibraOS Engine didn’t answer. Try again.</T>
        ) : refused === "changed" ? (
          <T>
            The gateway key on this computer changed after you were asked, so nothing was replaced.
            Confirm again if the one it holds now can go.
          </T>
        ) : refused.code === "failed" ? (
          gt`LibraOS Engine couldn’t take your company gateway: ${{ reason: refused.message }}`
        ) : refused.code === "no_credential" ? (
          gt`This computer’s LibraOS sign-in is for another team. Sign out and in again with this one, then try again.`
        ) : (
          gt`Your company gateway couldn’t be set up now, and nothing was changed. Try again in a moment.`
        )}
      </p>
    );
  return (
    <>
      <Button
        size="xs"
        variant="outline"
        disabled={busy}
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => void take(null)}
      >
        <T>Use your company gateway</T>
      </Button>
      {asking ? null : failure}
      <AlertDialog open={asking} onOpenChange={(open) => (busy ? undefined : setAsking(open))}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Replace your own gateway key?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {held === null ? null : (
                <>
                  <T>
                    Your gateway at <Var>{gatewayHost(held.origin)}</Var>, billed by whoever runs
                    it.
                  </T>{" "}
                </>
              )}
              <T>
                Your key is removed from LibraOS Engine on this computer, and new workspaces open on
                your company gateway. Keep a copy of the key if you still need it.
              </T>
            </AlertDialogDescription>
            {failure}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />} disabled={busy}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button disabled={busy || held === null} onClick={() => void take(held)}>
              <T>Replace key</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** What a message waiting for that can do: take the company gateway, or go on without it. */
export function OwnChoiceButtons({
  environmentId,
  onOwnCloud,
  runHere,
}: {
  readonly environmentId: EnvironmentId;
  /** Goes to Cloud where workspaces open as it is. */
  readonly onOwnCloud: () => void;
  /** Shown where none can open as it is. */
  readonly runHere: React.ReactNode;
}) {
  const { place } = useOwnChoice(environmentId);
  return (
    <>
      <UseCompanyGatewayButton environmentId={environmentId} />
      {place === null ? (
        runHere
      ) : (
        <Button
          size="xs"
          variant="ghost"
          onPointerDown={(event) => event.preventDefault()}
          onClick={onOwnCloud}
        >
          {place === "gateway" ? <T>Use your own gateway</T> : <T>Use LibraOS Cloud</T>}
        </Button>
      )}
    </>
  );
}
