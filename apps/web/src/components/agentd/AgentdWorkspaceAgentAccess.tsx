import type { AgentdWorkspaceError } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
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
import { Switch } from "../ui/switch";
import { DetailRow, WorkspaceError } from "./AgentdWorkspaceAccess";

type Refusal = { readonly on: boolean; readonly error: AgentdWorkspaceError };
/** Engine's own text to confirm by its digest, or Next's words for an Engine without one. */
type Question =
  | {
      readonly kind: "disclosure";
      readonly text: string;
      readonly sha256: string;
      readonly changed: boolean;
    }
  | { readonly kind: "terminal" };

/** Allow AI sessions: whether the person's own AI sessions may drive this workspace. */
export function WorkspaceAgentAccessRow({
  environmentId,
  name,
  agentAccess,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly agentAccess: boolean;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const allowed = useAtomValue(
    agentdEnvironment.workspaceAgentAccess.permissionAtom(environmentId),
  );
  const run = useAtomCommand(agentdEnvironment.workspaceAgentAccess, { reportFailure: false });
  const disclose = useAtomCommand(agentdEnvironment.workspaceAgentAccessDisclosure, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  // Kept while the dialog closes, so it doesn't change its words on the way out.
  const [question, setQuestion] = useState<Question>({ kind: "terminal" });
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  // Engine's answer stands until the list reads the switch again, then the list is the truth.
  const [answer, setAnswer] = useState<boolean | null>(null);
  const [listed, setListed] = useState(agentAccess);
  if (listed !== agentAccess) {
    setListed(agentAccess);
    setAnswer(null);
  }
  const on = answer ?? agentAccess;

  const unfinished = {
    kind: "error",
    error: { code: "failed", message: gt`LibraOS Engine didn’t finish the command.` },
  } as const;

  // Engine's text is read fresh for each question: its digest is what turning on confirms.
  async function ask(changed: boolean) {
    setBusy(true);
    setRefusal(null);
    const result = await disclose({ environmentId, input: { name } });
    setBusy(false);
    const value = result._tag === "Success" ? result.value : unfinished;
    if (value.kind === "error") {
      setRefusal({ on: true, error: value.error });
      return;
    }
    setQuestion(value.kind === "disclosure" ? { ...value, changed } : { kind: "terminal" });
    setAsking(true);
  }

  async function set(next: boolean, confirm?: string) {
    setAsking(false);
    setBusy(true);
    setRefusal(null);
    const input = confirm === undefined ? { name, on: next } : { name, on: next, confirm };
    const result = await run({ environmentId, input });
    setBusy(false);
    const value = result._tag === "Success" ? result.value : unfinished;
    if (value.kind === "set") setAnswer(value.agentAccess);
    else if (value.error.code === "disclosure_mismatch") void ask(true);
    else setRefusal({ on: next, error: value.error });
    onChanged();
  }

  return (
    <>
      <DetailRow
        title={<T>Allow AI sessions</T>}
        note={
          on ? (
            <T>Your own AI sessions on this computer may use this workspace.</T>
          ) : (
            <T>Off: AI sessions can’t use this workspace.</T>
          )
        }
      >
        <Switch
          aria-label={gt`Allow AI sessions`}
          checked={on}
          disabled={!allowed || busy}
          onCheckedChange={(checked) => void (checked ? ask(false) : set(false))}
        />
      </DetailRow>
      {refusal === null ? null : refusal.on && refusal.error.code === "agent_not_allowed" ? (
        <p role="alert" className="text-destructive">
          <T>
            LibraOS Engine turns this on only at your own terminal: run{" "}
            <code>
              libraos-engine workspace set <Var>{name}</Var> agent-access on
            </code>{" "}
            there.
          </T>
        </p>
      ) : (
        <WorkspaceError error={refusal.error} />
      )}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Allow AI sessions in <Var>{name}</Var>?
              </T>
            </AlertDialogTitle>
            {question.kind === "disclosure" ? (
              <AlertDialogDescription render={<div />} className="flex flex-col gap-2">
                {question.changed ? (
                  <p className="text-foreground">
                    <T>
                      LibraOS Engine’s text changed since you read it. Read it again as it is now.
                    </T>
                  </p>
                ) : null}
                <p>
                  <T>LibraOS Engine asks you to read this before you allow it:</T>
                </p>
                {/* Engine's words as written, untranslated: its digest is what Allow confirms. */}
                <div
                  lang="en"
                  className="wrap-anywhere whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-left text-foreground"
                >
                  {question.text}
                </div>
              </AlertDialogDescription>
            ) : (
              <AlertDialogDescription>
                <T>
                  Your own AI sessions on this computer can then check on it, start and follow
                  tasks, run commands inside it that can read the keys you put there, forward its
                  ports, and save or wake it; removing it, its spending limit and its credentials
                  stay yours.
                </T>
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              onClick={() =>
                void set(true, question.kind === "disclosure" ? question.sha256 : undefined)
              }
            >
              <T context="verb: let AI sessions use a cloud workspace">Allow</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
