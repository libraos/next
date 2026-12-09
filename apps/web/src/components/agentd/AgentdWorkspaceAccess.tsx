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
import { T, useGT } from "gt-react";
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
import { AgentdWorkspacePorts } from "./AgentdWorkspacePorts";

type Terminal = Extract<AgentdWorkspaceSession, { kind: "terminal" }>;

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** The dash listens on the loopback address of the computer running Engine. */
// A forwarded port listens there too, so Ports follows the same rule.
function dashOpensHere() {
  return Boolean(window.desktopBridge) || LOOPBACK.has(window.location.hostname);
}

/** A running workspace's Terminal (`workspace ssh`) and Open dash (`workspace dash`). */
export function AgentdWorkspaceAccess({
  environmentId,
  name,
  children,
  open = false,
  details,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** The card's other actions, kept in the same row. */
  readonly children?: ReactNode;
  /** The workspace's name was pressed: show what is set up once, then `details`. */
  readonly open?: boolean;
  /** The card's own detail rows, after this component's. */
  readonly details?: ReactNode;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceSession.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceSession, { reportFailure: false });
  const credentialsAllowed = useAtomValue(
    agentdEnvironment.workspaceCredential.permissionAtom(environmentId),
  );
  const [credentials, setCredentials] = useState(false);
  const [ports, setPorts] = useState(false);
  const primary = usePrimaryEnvironmentId();
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [ended, setEnded] = useState(false);
  const [dash, setDash] = useState<"opening" | "open" | null>(null);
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

  if (!allowed)
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">{children}</div>
        {open && details ? <WorkspaceDetails name={name}>{details}</WorkspaceDetails> : null}
      </div>
    );
  const dashHere = environmentId === primary && dashOpensHere();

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
      live.current.dash = false;
      await session("dash", false);
      return;
    }
    // A browser blocks a tab opened after an await, so the web opens it during the click.
    const tab = window.desktopBridge ? null : window.open("about:blank", "_blank");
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
    if (tab === null) {
      void readLocalApi()
        ?.shell.openExternal(result.signInUrl)
        .catch(() => undefined);
    } else {
      tab.opener = null;
      tab.location.replace(result.signInUrl);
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
        {dashHere ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            aria-expanded={ports}
            onClick={() => {
              setError(null);
              setPorts((open) => !open);
            }}
          >
            {ports ? <T>Hide ports</T> : <T>Ports</T>}
          </Button>
        ) : null}
        {children}
      </div>
      {open ? (
        <WorkspaceDetails name={name}>
          {dashHere ? (
            <DetailRow
              title={<T>Dash</T>}
              note={<T>The workspace’s own task board, opened in your browser.</T>}
            >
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
            </DetailRow>
          ) : null}
          {credentialsAllowed ? (
            <DetailRow
              title={<T>Credentials</T>}
              note={<T>The git identity, model key and GitHub token tasks use inside.</T>}
            >
              <Button
                type="button"
                size="xs"
                variant="outline"
                aria-expanded={credentials}
                onClick={() => setCredentials((shown) => !shown)}
              >
                {credentials ? <T>Hide</T> : <T>Show</T>}
              </Button>
            </DetailRow>
          ) : null}
          {credentials ? (
            <AgentdWorkspaceCredentials environmentId={environmentId} name={name} />
          ) : null}
          {details}
        </WorkspaceDetails>
      ) : null}
      {ports ? (
        <AgentdWorkspacePorts environmentId={environmentId} name={name} onError={setError} />
      ) : null}
      {dash === "open" ? (
        <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <T>The dash opened in your browser. It runs until you close it here.</T>
          {open ? null : (
            <Button type="button" size="xs" variant="outline" onClick={() => void toggleDash()}>
              <T>Close dash</T>
            </Button>
          )}
        </p>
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

/** What a workspace is set up with once, and what ends it: behind its name, off the daily row. */
export function WorkspaceDetails({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <section
      aria-label={gt("Details of {name}", { name })}
      className="space-y-2 border-t border-border pt-2"
    >
      {children}
    </section>
  );
}

export function DetailRow({
  title,
  note,
  children,
}: {
  readonly title: ReactNode;
  readonly note: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p>
        <span>{title}</span>
        <span className="block text-muted-foreground">{note}</span>
      </p>
      {children}
    </div>
  );
}

export function WorkspaceError({ error }: { readonly error: AgentdWorkspaceError }) {
  return (
    <p role="alert" className="whitespace-pre-wrap break-words text-destructive">
      <RefusalText error={error} />
    </p>
  );
}

export function WorkspacesOffText() {
  return <T>The connected Computing Gateway has workspaces turned off.</T>;
}

/** Engine's refusals of an agent session, in plain words; any other is Engine's own message. */
function RefusalText({ error }: { readonly error: AgentdWorkspaceError }): ReactNode {
  switch (error.code) {
    case "workspaces_unavailable":
      return <WorkspacesOffText />;
    case "agent_terminal":
      return <T>Workspaces can only be managed from a person’s session, not an agent’s.</T>;
    case "agent_access_off":
      return (
        <T>
          This workspace doesn’t allow AI sessions. Turn on Allow AI sessions in its details first.
        </T>
      );
    case "agent_not_allowed":
      return <T>Only you can do this, not an AI session.</T>;
    case "agent_open_off":
      return <T>AI sessions can’t open workspaces on this computer.</T>;
    case "agent_limit_over":
      return (
        <T>
          An AI session can open a workspace only with a monthly spending limit within the one
          LibraOS Engine allows AI sessions, and only as many as it allows.
        </T>
      );
    case "agent_rate_limited":
      return (
        <T>
          AI sessions have saved or woken this workspace too often in the last hour. Try again
          later.
        </T>
      );
    case "not_workspace_person":
      return <T>Only the person who opened this workspace can change that.</T>;
    default:
      return error.message;
  }
}
