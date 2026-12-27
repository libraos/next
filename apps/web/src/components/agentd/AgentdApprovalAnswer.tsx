import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, useMessages, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment, useAgentdCommands } from "../../lib/agentdState";
import { formatEnvironmentQueryError } from "../../state/query";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

const APPROVAL_ID = /^apr-[0-9a-f]{6,32}$/;

function TerminalCommands({ id }: { readonly id: string }) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(id)) return null;
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
      <p className="basis-full text-muted-foreground">
        <T>Answer in a terminal on this environment using one of the commands below.</T>
      </p>
      <code className="break-all">libraos-engine approval answer {id} --approve</code>
      <code className="break-all">libraos-engine approval answer {id} --reject</code>
    </div>
  );
}

/**
 * Approve or Reject one pending approval through agentd, which decides who may answer it. A
 * client that may not operate this environment keeps the terminal commands.
 */
export function AgentdApprovalAnswer(props: {
  readonly id: string;
  readonly environmentId: EnvironmentId;
}) {
  const { environmentId, id } = props;
  const gt = useGT();
  const resolve = useMessages();
  const canAnswer = useAtomValue(agentdEnvironment.answerApproval.permissionAtom(environmentId));
  const { answerApproval } = useAgentdCommands();
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!canAnswer || !APPROVAL_ID.test(id)) return <TerminalCommands id={id} />;

  const answer = async (approve: boolean) => {
    setPending(approve ? "approve" : "reject");
    setError(null);
    const trimmed = note.trim();
    const result = await answerApproval({
      environmentId,
      input: { id, approve, ...(trimmed === "" ? {} : { note: trimmed }) },
    });
    setPending(null);
    if (result._tag === "Failure") setError(formatEnvironmentQueryError(result.cause, resolve));
  };

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <div className="min-w-40 flex-1">
        <Input
          size="sm"
          value={note}
          maxLength={2000}
          disabled={pending !== null}
          placeholder={gt`Note (optional)`}
          aria-label={gt`Note for this answer`}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <Button size="xs" disabled={pending !== null} onClick={() => void answer(true)}>
        {pending === "approve" ? <T>Approving…</T> : <T>Approve</T>}
      </Button>
      <Button
        size="xs"
        variant="outline"
        disabled={pending !== null}
        onClick={() => void answer(false)}
      >
        {pending === "reject" ? <T>Rejecting…</T> : <T>Reject</T>}
      </Button>
      {error ? (
        <p className="basis-full wrap-anywhere whitespace-pre-wrap text-destructive" role="alert">
          <T>
            LibraOS Engine did not take the answer: <Var>{error}</Var>
          </T>
        </p>
      ) : null}
    </div>
  );
}
