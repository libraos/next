import type { AgentdWorkspaceDefaults } from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { useCustomGateways } from "../../lib/customGatewayState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { gatewayHost, holdsGatewayKey } from "./workspaceSource.logic";

const ANOTHER = "another";

/**
 * A gateway of the person's own for workspaces: one saved in Providers, or an address and key
 * typed here; and, once Engine holds its key, the way to remove it. A typed key goes to Engine
 * once and is not kept on this page.
 */
export function AgentdWorkspaceGateway({
  environmentId,
  defaults,
  onChanged,
  onCancel,
}: {
  readonly environmentId: EnvironmentId;
  readonly defaults: Extract<AgentdWorkspaceDefaults, { state: "read" }>;
  readonly onChanged: () => void;
  /** Shown beside Save where the form was opened by choice. */
  readonly onCancel?: (() => void) | undefined;
}) {
  const gt = useGT();
  const run = useAtomCommand(agentdEnvironment.workspaceGatewayKey, { reportFailure: false });
  const saved = (useCustomGateways(environmentId).data?.gateways ?? []).filter(
    (gateway) => gateway.hasKey,
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // A saved gateway first: its address and key are already here.
  const choice = picked ?? saved[0]?.id ?? ANOTHER;
  const typing = choice === ANOTHER || !saved.some((gateway) => gateway.id === choice);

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
      <p role="alert" className="text-destructive">
        {problem === "" ? <T>LibraOS Engine didn’t answer. Try again.</T> : problem}
      </p>
    );

  if (holdsGatewayKey(defaults))
    return (
      <div className="space-y-2 text-xs">
        <p className="text-muted-foreground">
          <T>
            Remove its key and new workspaces open on LibraOS Cloud when you’re signed in. The ones
            already open stay on this gateway.
          </T>
        </p>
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
  const items = {
    ...Object.fromEntries(
      saved.map((gateway) => [gateway.id, `${gateway.name} (${gatewayHost(gateway.url)})`]),
    ),
    [ANOTHER]: gt`Another gateway`,
  };
  return (
    <form
      className="space-y-3 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy) return;
        void send(typing ? { action: "set", url, key } : { action: "use", gatewayId: choice });
      }}
    >
      <p className="text-muted-foreground">
        <T>
          A gateway of your own opens and bills the workspaces instead of LibraOS Cloud. LibraOS
          Engine also uses it for its own chat and usage meter.
        </T>
      </p>
      <div className="flex flex-wrap items-end gap-2">
        {saved.length === 0 ? null : (
          <div className="flex flex-col gap-1">
            <Label htmlFor="agentd-workspace-gateway-saved">
              <T>Gateway</T>
            </Label>
            <Select
              value={choice}
              items={items}
              onValueChange={(next) => typeof next === "string" && setPicked(next)}
            >
              <SelectTrigger id="agentd-workspace-gateway-saved" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {Object.entries(items).map(([id, label]) => (
                  <SelectItem key={id} value={id}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        )}
        {typing ? (
          <>
            <div className="flex flex-col gap-1">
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
            <div className="flex flex-col gap-1">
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
          </>
        ) : null}
        <Button
          type="submit"
          size="sm"
          variant="outline"
          disabled={busy || (typing && (url.trim() === "" || key.trim() === ""))}
        >
          {typing ? <T>Save key</T> : <T>Use this gateway</T>}
        </Button>
        {onCancel === undefined ? null : (
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            <T>Cancel</T>
          </Button>
        )}
      </div>
      {typing ? (
        <p className="text-muted-foreground">
          <T>The key goes to LibraOS Engine and isn’t kept here.</T>
        </p>
      ) : null}
      {failure}
    </form>
  );
}
