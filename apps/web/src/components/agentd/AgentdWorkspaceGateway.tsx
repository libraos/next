import type { AgentdWorkspaceDefaults, EnvironmentId } from "@t3tools/contracts";
import { T, Var } from "gt-react";
import { useState } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";

/**
 * The gateway key workspaces open with: a field when Engine has none, and the gateway with a way
 * to remove the key when it has one. The key goes to Engine once and is not kept on this page.
 */
export function AgentdWorkspaceGateway({
  environmentId,
  defaults,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly defaults: Extract<AgentdWorkspaceDefaults, { state: "read" }>;
  readonly onChanged: () => void;
}) {
  const run = useAtomCommand(agentdEnvironment.workspaceGatewayKey, { reportFailure: false });
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function send(input: Parameters<typeof run>[0]["input"]) {
    setBusy(true);
    setProblem(null);
    const result = await run({ environmentId, input });
    setBusy(false);
    if (result._tag !== "Success") return setProblem("");
    if (result.value.kind === "error") return setProblem(result.value.error.message);
    setKey("");
    onChanged();
  }

  const failure =
    problem === null ? null : (
      <p role="alert" className="basis-full text-destructive">
        {problem === "" ? <T>LibraOS Engine didn’t answer. Try again.</T> : problem}
      </p>
    );

  if (defaults.credential === "account") return null;
  if (defaults.credential === "key_file")
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {defaults.gateway === null ? (
            <T>Workspaces open with a gateway key.</T>
          ) : (
            <T>
              Workspaces open with a key for <Var>{defaults.gateway}</Var>.
            </T>
          )}
        </span>
        <Button
          size="xs"
          variant="outline"
          disabled={busy}
          onClick={() => void send({ action: "clear" })}
        >
          <T>Remove key</T>
        </Button>
        {failure}
      </div>
    );
  return (
    <form
      className="flex flex-wrap items-end gap-2 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void send({ action: "set", url, key });
      }}
    >
      <p className="basis-full text-muted-foreground">
        <T>
          A workspace is opened through a gateway. Enter the gateway’s address and a key from it;
          the key goes to LibraOS Engine and isn’t kept here.
        </T>
      </p>
      <div className="space-y-1">
        <Label htmlFor="agentd-workspace-gateway-url">
          <T>Gateway address</T>
        </Label>
        <Input
          id="agentd-workspace-gateway-url"
          size="sm"
          type="url"
          placeholder="https://"
          className="w-64"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="agentd-workspace-gateway-key">
          <T>Gateway key</T>
        </Label>
        <Input
          id="agentd-workspace-gateway-key"
          size="sm"
          type="password"
          autoComplete="off"
          className="w-64"
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </div>
      <Button
        type="submit"
        size="sm"
        variant="outline"
        disabled={busy || url.trim() === "" || key.trim() === ""}
      >
        <T>Save key</T>
      </Button>
      {failure}
    </form>
  );
}
