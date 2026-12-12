import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AgentdConnector, AgentdConnectorSignIn, EnvironmentId } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useAgentdCustomizeCommands } from "../../lib/agentdState";
import { useMcpSignInDialog } from "../chat/McpSignInDialog";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

const failureMessage = (result: Parameters<typeof squashAtomCommandFailure>[0]) => {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : null;
};

/** connected / needs sign-in / error, as the row shows it. */
export function ConnectorSignInBadge({ signIn }: { readonly signIn: AgentdConnectorSignIn }) {
  const gt = useGT();
  const badge =
    signIn === "signedIn" || signIn === "noSignIn"
      ? { label: gt`Connected`, variant: "success" as const }
      : signIn === "needsSignIn"
        ? { label: gt`Needs sign-in`, variant: "warning" as const }
        : { label: gt`Error`, variant: "error" as const };
  return <Badge variant={badge.variant}>{badge.label}</Badge>;
}

/** Connect (upstream's paste-back MCP sign-in) or Sign out for one of LibraOS Next's servers. */
export function AppConnectorSignIn({
  connector,
  environmentId,
  onChanged,
}: {
  readonly connector: AgentdConnector;
  readonly environmentId: EnvironmentId;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const commands = useAgentdCustomizeCommands();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const input = { name: connector.name };
  const { begin, dialog } = useMcpSignInDialog({
    server: connector.name,
    start: async () => {
      const result = await commands.connectorConnectStart({ environmentId, input });
      return result._tag === "Failure"
        ? { ok: false, message: failureMessage(result) ?? gt`The sign-in didn't start.` }
        : { ok: true, value: result.value.authorizationUrl };
    },
    complete: async (callbackUrl) => {
      const result = await commands.connectorConnectComplete({
        environmentId,
        input: { ...input, callbackUrl },
      });
      if (result._tag === "Failure") {
        return { ok: false, message: failureMessage(result) ?? gt`The sign-in didn't finish.` };
      }
      onChanged();
      return { ok: true, value: result.value };
    },
  });
  if (connector.signIn === "signedIn") {
    return (
      <>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setFailure(null);
            const result = await commands.connectorDisconnect({ environmentId, input });
            setBusy(false);
            if (result._tag === "Failure") {
              setFailure(failureMessage(result) ?? gt`The connector was not signed out.`);
            }
            onChanged();
          }}
        >
          <T>Sign out</T>
        </Button>
        {failure !== null ? (
          <p className="basis-full text-xs text-destructive-foreground">{failure}</p>
        ) : null}
      </>
    );
  }
  if (connector.signIn !== "needsSignIn") return null;
  return (
    <>
      <Button
        type="button"
        size="xs"
        disabled={connector.connectReason !== undefined}
        title={connector.connectReason}
        onClick={() => void begin()}
      >
        <T>Connect</T>
      </Button>
      {dialog}
    </>
  );
}
