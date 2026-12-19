import type { AgentdWorkspaceMachine, EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { relayHostLabelOfUrl } from "@t3tools/relay-session/route";
import { T, useGT, Var } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { agentdEnvironment } from "../../lib/agentdState";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { consoleAccountStateAtom } from "./account/consoleAccount";
import { readWorkspaceAccountComputers } from "./account/consoleAccountCommands";
import { libraosConsoleOrigin, libraosConsoleUrl } from "./libraosConsole";
import { ExternalLink } from "./LibraosCredits";

type Leftovers = Extract<AgentdWorkspaceMachine, { kind: "cleanup" }>["workspaces"];

const READ_EVERY_MS = 60_000;

/** An account id is `tenant:email`. */
const emailOf = (accountId: string) => accountId.slice(accountId.lastIndexOf(":") + 1);

/**
 * A workspace's earlier host that only My computers can end, named until the person says it is done
 * or this device's account list no longer has it. The workspace may be removed, or connected again. The server keeps it across restarts.
 */
export function AgentdWorkspaceCleanupNotice({
  environmentId,
  workspaces,
}: {
  readonly environmentId: EnvironmentId;
  /** Engine's current workspace names, read again after a Remove. */
  readonly workspaces: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceMachine.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceMachine, { reportFailure: false });
  const readComputers = useAtomCommand(readWorkspaceAccountComputers, { reportFailure: false });
  const account = useAtomValue(consoleAccountStateAtom);
  const [leftovers, setLeftovers] = useState<Leftovers>([]);
  const running = useRef<AbortController | null>(null);
  const names = workspaces.join("\n");
  const signedInAs = account._tag === "SignedIn" ? account.accountId : null;

  function onThisAccount(leftover: Leftovers[number]) {
    return (
      leftover.account?.id === signedInAs && leftover.account.consoleUrl === libraosConsoleOrigin
    );
  }

  async function check(done: ReadonlyArray<string>, signal: AbortSignal) {
    const send = (keys: ReadonlyArray<string>) =>
      run(
        {
          environmentId,
          input: { action: "cleanup", ...(keys.length > 0 ? { done: keys } : {}) },
        },
        { signal },
      );
    const result = await send(done);
    if (signal.aborted || result._tag !== "Success" || result.value.kind !== "cleanup") return;
    setLeftovers(result.value.workspaces);

    const matching = result.value.workspaces.filter(onThisAccount);
    if (signedInAs === null || matching.length === 0) return;
    const computers = await readComputers(
      { id: signedInAs, consoleUrl: libraosConsoleOrigin },
      { signal },
    );
    if (signal.aborted || computers._tag !== "Success" || computers.value === null) return;
    const listed = new Map<string, string | null>(
      computers.value.map(({ environmentId, endpoint }) => [
        environmentId,
        relayHostLabelOfUrl(endpoint.httpBaseUrl),
      ]),
    );
    const gone = matching.filter(({ environmentId, relayHostId }) => {
      const host = listed.get(environmentId);
      return (
        host === undefined || (host !== null && relayHostId !== undefined && host !== relayHostId)
      );
    });
    if (gone.length === 0) return;
    const confirmed = await send(gone.map((each) => each.key));
    if (!signal.aborted && confirmed._tag === "Success" && confirmed.value.kind === "cleanup")
      setLeftovers(confirmed.value.workspaces);
  }

  function sync(done: ReadonlyArray<string> = []) {
    running.current?.abort();
    const request = new AbortController();
    running.current = request;
    return check(done, request.signal).finally(() => {
      if (running.current === request) running.current = null;
    });
  }

  const refresh = useEffectEvent(() => {
    if (running.current === null) void sync();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a retired host can need manual recovery after its workspace row is already gone.
  useEffect(() => {
    if (!allowed) return;
    refresh();
    const timer = window.setInterval(() => refresh(), READ_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      running.current?.abort();
      running.current = null;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- an account, environment or workspace-list change invalidates the in-flight check.
  }, [allowed, environmentId, names, signedInAs]);

  if (!allowed || leftovers.length === 0) return null;
  return (
    <ul className="mt-3 space-y-1 text-sm">
      {leftovers.map((leftover) => (
        <li
          key={leftover.key}
          role="alert"
          className="flex flex-wrap items-center gap-x-2 gap-y-1 text-destructive"
        >
          <span className="min-w-0 wrap-anywhere">
            <T>
              An earlier connection of workspace <Var>{leftover.name}</Var> may still have remote
              access.
            </T>{" "}
            {onThisAccount(leftover) ? (
              <T>
                Remove “Workspace <Var>{leftover.name}</Var>” on My computers.
              </T>
            ) : leftover.account ? (
              <T>
                Sign in to LibraOS as <Var>{emailOf(leftover.account.id)}</Var>, then remove
                “Workspace <Var>{leftover.name}</Var>” on My computers.
              </T>
            ) : (
              <T>
                Sign in to LibraOS with the account it used, then remove “Workspace{" "}
                <Var>{leftover.name}</Var>” on My computers.
              </T>
            )}
          </span>
          <ExternalLink
            href={libraosConsoleUrl("/computers")}
          >{gt`Open My computers`}</ExternalLink>
          {onThisAccount(leftover) ? (
            <Button type="button" size="xs" variant="outline" onClick={() => void sync()}>
              <T>Check again</T>
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void sync([leftover.key])}
          >
            <T>It’s removed</T>
          </Button>
        </li>
      ))}
    </ul>
  );
}
