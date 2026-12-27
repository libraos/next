import type {
  AgentdWorkspaceError,
  AgentdWorkspacePort,
  AgentdWorkspacePortsInput,
} from "@t3tools/contracts/agentd";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { readLocalApi } from "../../localApi";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";

/**
 * What listens inside a workspace, and forwarding a port to this computer. The list is read when
 * the panel opens and on Refresh only: each read connects to the workspace, which counts as use.
 */
export function AgentdWorkspacePorts({
  environmentId,
  name,
  onError,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly onError: (error: AgentdWorkspaceError | null) => void;
}) {
  const gt = useGT();
  const run = useAtomCommand(agentdEnvironment.workspacePorts, { reportFailure: false });
  const [ports, setPorts] = useState<ReadonlyArray<AgentdWorkspacePort> | null>(null);
  const [busy, setBusy] = useState<number | "list" | null>("list");
  const [unanswered, setUnanswered] = useState(false);

  async function send(input: AgentdWorkspacePortsInput) {
    setBusy(input.action === "list" ? "list" : input.port);
    setUnanswered(false);
    onError(null);
    const result = await run({ environmentId, input });
    setBusy(null);
    if (result._tag !== "Success") return setUnanswered(true);
    const answer = result.value;
    if (answer.kind === "error") return onError(answer.error);
    if (answer.kind === "ports") return setPorts(answer.ports);
    const localAddress = answer.kind === "forward" ? answer.localAddress : null;
    setPorts((current) =>
      (current ?? []).map((entry) =>
        entry.port === answer.port ? { ...entry, localAddress } : entry,
      ),
    );
  }

  // Each read connects to the workspace, so a re-render must never repeat it: once per panel.
  const read = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening the panel is the person's request to read the workspace's ports, once.
  useEffect(() => {
    const key = `${environmentId}:${name}`;
    if (read.current === key) return;
    read.current = key;
    void run({ environmentId, input: { name, action: "list" } }).then((result) => {
      if (read.current !== key) return;
      setBusy(null);
      if (result._tag !== "Success") setUnanswered(true);
      else if (result.value.kind === "error") onError(result.value.error);
      else if (result.value.kind === "ports") setPorts(result.value.ports);
    });
  }, [run, environmentId, name, onError]);

  function open(localAddress: string) {
    const url = `http://${localAddress}`;
    if (window.desktopBridge)
      void readLocalApi()
        ?.shell.openExternal(url)
        .catch(() => undefined);
    else window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <section className="space-y-2" aria-label={gt`Ports in ${{ name }}`}>
      <div className="flex items-center gap-2">
        <p className="text-muted-foreground">
          {unanswered ? (
            <span role="alert" className="text-destructive">
              <T>LibraOS Engine didn’t finish the command.</T>
            </span>
          ) : ports === null ? (
            <T>Reading what is listening in the workspace…</T>
          ) : ports.length === 0 ? (
            <T>Nothing is listening in this workspace.</T>
          ) : (
            <T>Forward a port to open it on this computer.</T>
          )}
        </p>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy !== null}
          onClick={() => void send({ name, action: "list" })}
        >
          <T>Refresh</T>
        </Button>
      </div>
      {ports === null || ports.length === 0 ? null : (
        <ul className="space-y-1">
          {ports.map((entry) => (
            <li key={entry.port} className="flex flex-wrap items-center gap-2">
              <span className="font-mono tabular-nums">{entry.port}</span>
              {entry.process === null ? null : (
                <span className="text-muted-foreground">{entry.process}</span>
              )}
              {entry.localAddress === null ? (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={() => void send({ name, action: "forward", port: entry.port })}
                >
                  {busy === entry.port ? <T>Forwarding…</T> : <T>Forward</T>}
                </Button>
              ) : (
                <>
                  <span>
                    <T>
                      on <Var>{entry.localAddress}</Var>
                    </T>
                  </span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => open(entry.localAddress ?? "")}
                  >
                    <T>Open</T>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() => void send({ name, action: "stop", port: entry.port })}
                  >
                    <T>Stop forwarding</T>
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
