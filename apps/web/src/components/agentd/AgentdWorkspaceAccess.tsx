import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ThreadId,
  type AgentdWorkspaceError,
  type AgentdWorkspaceSession,
  type AgentdWorkspaceSessionInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { agentdEnvironment } from "../../lib/agentdState";
import { readLocalApi } from "../../localApi";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { TerminalViewport } from "../ThreadTerminalDrawer";
import { Button } from "../ui/button";
import { AgentdWorkspaceCredentials } from "./AgentdWorkspaceCredentials";
import { dashOpensIn } from "./workspaces.logic";

type Terminal = Extract<AgentdWorkspaceSession, { kind: "terminal" }>;
/**
 * Where the running dash is shown: opened in a browser, or its link given to open by hand on this
 * computer or on the one running the server.
 */
type DashShown =
  | { readonly kind: "browser" }
  | {
      readonly kind: "link";
      readonly here: boolean;
      readonly signInUrl: string;
      readonly reason: string | null;
    };

/** A running workspace's Terminal (`workspace ssh`) and Open dash (`workspace dash`). */
export function AgentdWorkspaceAccess({
  environmentId,
  name,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** The card's other actions, kept in the same row. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceSession.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceSession, { reportFailure: false });
  const credentialsAllowed = useAtomValue(
    agentdEnvironment.workspaceCredential.permissionAtom(environmentId),
  );
  const [credentials, setCredentials] = useState(false);
  const primary = usePrimaryEnvironmentId();
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [ended, setEnded] = useState(false);
  const [dash, setDash] = useState<"opening" | "open" | null>(null);
  const [shown, setShown] = useState<DashShown | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<AgentdWorkspaceError | null>(null);
  const live = useRef({ terminal: false, dash: false });

  async function session(kind: AgentdWorkspaceSessionInput["kind"], open: boolean) {
    const result = await run({ environmentId, input: { name, kind, open } });
    return result._tag === "Success"
      ? result.value
      : ({
          kind: "error",
          error: { code: "failed", message: gt("LibraOS Engine didn’t finish the command.") },
        } satisfies AgentdWorkspaceSession);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the page ends the server's SSH terminal and dash process for this workspace.
  useEffect(
    () => () => {
      for (const kind of ["terminal", "dash"] as const)
        if (live.current[kind]) void run({ environmentId, input: { name, kind, open: false } });
    },
    [run, environmentId, name],
  );

  if (!allowed) return <div className="flex flex-wrap gap-2">{children}</div>;

  async function toggleTerminal() {
    setError(null);
    if (terminal !== null) {
      setTerminal(null);
      live.current.terminal = false;
      await session("terminal", false);
      return;
    }
    setStarting(true);
    const result = await session("terminal", true);
    setStarting(false);
    if (result.kind === "terminal") {
      live.current.terminal = true;
      setEnded(false);
      setTerminal(result);
    } else if (result.kind === "error") setError(result.error);
  }

  async function toggleDash() {
    setError(null);
    if (dash === "open") {
      setDash(null);
      setShown(null);
      live.current.dash = false;
      await session("dash", false);
      return;
    }
    const opensIn = dashOpensIn({
      desktop: window.desktopBridge?.getClientPlatform() ?? null,
      primary: environmentId === primary,
      pageHost: window.location.hostname,
    });
    // A browser blocks a tab opened after an await, so the web opens it during the click.
    const tab = opensIn === "tab" ? window.open("about:blank", "_blank") : null;
    setDash("opening");
    const result = await session("dash", true);
    if (result.kind !== "dash") {
      tab?.close();
      setDash(null);
      if (result.kind === "error") setError(result.error);
      return;
    }
    live.current.dash = true;
    setDash("open");
    // The link signs in once, so it is opened once and never reloaded.
    if (tab !== null) {
      tab.opener = null;
      tab.location.replace(result.signInUrl);
      setShown({ kind: "browser" });
      return;
    }
    const link = { kind: "link", signInUrl: result.signInUrl, reason: null } as const;
    if (opensIn !== "system") {
      setShown({ ...link, here: opensIn !== "elsewhere" });
      return;
    }
    try {
      await readLocalApi()?.shell.openExternal(result.signInUrl);
      setShown({ kind: "browser" });
    } catch (cause) {
      setShown({ ...link, here: true, reason: cause instanceof Error ? cause.message : null });
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={starting}
          onClick={() => void toggleTerminal()}
        >
          {terminal !== null ? (
            <T>Close terminal</T>
          ) : starting ? (
            <T>Starting terminal…</T>
          ) : (
            <T>Terminal</T>
          )}
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={dash === "opening"}
          onClick={() => void toggleDash()}
        >
          {dash === "open" ? (
            <T>Close dash</T>
          ) : dash === "opening" ? (
            <T>Opening dash…</T>
          ) : (
            <T>Open dash</T>
          )}
        </Button>
        {credentialsAllowed ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-expanded={credentials}
            onClick={() => setCredentials((open) => !open)}
          >
            {credentials ? <T>Hide credentials</T> : <T>Credentials</T>}
          </Button>
        ) : null}
        {children}
      </div>
      {credentials ? (
        <AgentdWorkspaceCredentials environmentId={environmentId} name={name} />
      ) : null}
      {dash === "open" && shown?.kind === "browser" ? (
        <p className="text-muted-foreground">
          <T>The dash opened in your browser. It runs until you close it here.</T>
        </p>
      ) : dash === "open" && shown?.kind === "link" ? (
        <DashLink here={shown.here} signInUrl={shown.signInUrl} reason={shown.reason} />
      ) : null}
      {error === null ? null : <WorkspaceError error={error} />}
      {terminal === null ? null : (
        <WorkspaceTerminal
          environmentId={environmentId}
          name={name}
          terminal={terminal}
          onEnded={() => setEnded(true)}
        />
      )}
      {terminal !== null && ended ? (
        <p className="text-muted-foreground">
          <T>The SSH session ended.</T>
        </p>
      ) : null}
    </div>
  );
}

/** The dash's one-time link, to open by hand on the computer whose loopback the dash is on. */
function DashLink({
  here,
  signInUrl,
  reason,
}: {
  /** The dash runs on this computer, not only on the one running the server. */
  readonly here: boolean;
  readonly signInUrl: string;
  readonly reason: string | null;
}) {
  return (
    <div role="status" className="space-y-1 text-muted-foreground">
      <p>
        {here ? (
          <T>
            The dash runs on this computer, at <Var>{new URL(signInUrl).origin}</Var>. Open its
            sign-in link in your browser. It works once, within 2 minutes:
          </T>
        ) : (
          <T>
            The dash runs on the computer that runs this LibraOS Next server, at{" "}
            <Var>{new URL(signInUrl).origin}</Var>, so it didn’t open here. Its sign-in link works
            once, within 2 minutes, in a browser on that computer:
          </T>
        )}
      </p>
      <code className="block wrap-anywhere rounded-md bg-muted px-2 py-1 text-foreground">
        {signInUrl}
      </code>
      {reason === null ? null : <p className="wrap-anywhere">{reason}</p>}
      <p>
        <T>It runs until you close it here.</T>
      </p>
    </div>
  );
}

function WorkspaceTerminal({
  environmentId,
  name,
  terminal,
  onEnded,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly terminal: Terminal;
  readonly onEnded: () => void;
}) {
  const gt = useGT();
  const keybindings = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.keybindings;
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  if (keybindings === undefined) return null;
  const threadId = ThreadId.make(terminal.threadId);
  return (
    <div className="h-72 overflow-hidden rounded-md border border-border">
      <TerminalViewport
        threadRef={scopeThreadRef(environmentId, threadId)}
        threadId={threadId}
        terminalId={terminal.terminalId}
        terminalLabel={gt("Workspace {name}", { name })}
        cwd={terminal.cwd}
        advancedTypography={advancedTypography}
        onSessionExited={onEnded}
        autoFocus
        visible
        keybindings={keybindings}
      />
    </div>
  );
}

export function WorkspaceError({ error }: { readonly error: AgentdWorkspaceError }) {
  return (
    <p role="alert" className="whitespace-pre-wrap break-words text-destructive">
      {error.code === "agent_terminal" ? (
        <T>Workspaces can only be managed from a person’s session, not an agent’s.</T>
      ) : (
        error.message
      )}
    </p>
  );
}
