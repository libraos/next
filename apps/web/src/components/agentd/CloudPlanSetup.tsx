import type { AgentdCloudPlanSetupInput } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, Var } from "gt-react";
import { useId, useState } from "react";

import { useAgentdCommands } from "~/lib/agentdState";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

/** Sets a plan up through agentd on the environment's machine; agentd's refusal is shown as said. */
function usePlanSetup(environmentId: EnvironmentId, onDone: () => void) {
  const gt = useGT();
  const { cloudPlanSetup } = useAgentdCommands();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (input: AgentdCloudPlanSetupInput) => {
    setBusy(true);
    setError(null);
    const result = await cloudPlanSetup({ environmentId, input });
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      setError(failure instanceof Error ? failure.message : gt`LibraOS Engine didn’t answer.`);
      return;
    }
    onDone();
  };
  return { busy, error, run };
}

/** The token from `claude setup-token`, sent once to be saved privately; never kept in the page. */
export function ClaudeTokenPaste({
  environmentId,
  disabled,
  onSaved,
}: {
  readonly environmentId: EnvironmentId;
  readonly disabled: boolean;
  readonly onSaved: () => void;
}) {
  const id = useId();
  const [token, setToken] = useState("");
  const setup = usePlanSetup(environmentId, onSaved);
  const save = () => {
    const pasted = token;
    setToken("");
    void setup.run({ plan: "claude", token: pasted });
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        <T>Paste the token it prints</T>
      </Label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input
            nativeInput
            id={id}
            type="password"
            value={token}
            disabled={disabled || setup.busy}
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            aria-describedby={`${id}-help`}
            onChange={(event) => setToken(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (token.trim() !== "") save();
            }}
          />
        </div>
        <Button
          variant="outline"
          disabled={disabled || setup.busy || token.trim() === ""}
          onClick={save}
        >
          {setup.busy ? <T>Saving…</T> : <T>Save</T>}
        </Button>
      </div>
      <p id={`${id}-help`} className="text-muted-foreground">
        <T>
          LibraOS Next saves it in a file only you can read on that machine and sets LibraOS Engine
          to use it.
        </T>
      </p>
      {setup.error === null ? null : (
        <p role="alert" className="text-destructive">
          {setup.error}
        </p>
      )}
    </div>
  );
}

/** Codex's own auth.json, found on the environment's machine; agentd checks it is a ChatGPT one. */
export function CodexSignInUse({
  environmentId,
  file,
  disabled,
  onUsed,
}: {
  readonly environmentId: EnvironmentId;
  readonly file: string;
  readonly disabled: boolean;
  readonly onUsed: () => void;
}) {
  const setup = usePlanSetup(environmentId, onUsed);
  return (
    <div className="space-y-1.5">
      <p>
        <T>
          Codex has a sign-in saved on that machine, in <Var>{file}</Var>. LibraOS Engine checks
          that it’s a ChatGPT sign-in.
        </T>
      </p>
      <Button
        variant="outline"
        size="xs"
        disabled={disabled || setup.busy}
        onClick={() => void setup.run({ plan: "codex" })}
      >
        <T>Use this sign-in</T>
      </Button>
      {setup.error === null ? null : (
        <p role="alert" className="text-destructive">
          {setup.error}
        </p>
      )}
    </div>
  );
}
