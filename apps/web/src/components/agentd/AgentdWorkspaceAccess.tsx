import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  AgentdWorkspaceCredentialItem,
  AgentdWorkspaceError,
  AgentdWorkspaceSession,
  AgentdWorkspaceSessionInput,
} from "@t3tools/contracts/agentd";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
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
import { AgentdWorkspaceCredentials, type CredentialChange } from "./AgentdWorkspaceCredentials";
import { AgentdWorkspaceMachine } from "./AgentdWorkspaceMachine";
import { AgentdWorkspacePorts } from "./AgentdWorkspacePorts";
import { useReasonText } from "./amounts";
import { ACCOUNT_CHANGING } from "./cloudRun.logic";
import { libraosConsoleUrl } from "./libraosConsole";
import { ExternalLink } from "./LibraosCredits";
import { dashShown } from "@t3tools/client-runtime/agentd/workspaces";

type Terminal = Extract<AgentdWorkspaceSession, { kind: "terminal" }>;
type DashShown = ReturnType<typeof dashShown>;
type SessionKind = AgentdWorkspaceSessionInput["kind"];

// The server holds one terminal and one dash per workspace, and a newer open replaces an older
// one: so only the latest open from this page, by any card, may close it.
const latestOpen = new Map<string, object>();
const openKey = (environmentId: EnvironmentId, name: string, kind: SessionKind) =>
  JSON.stringify([environmentId, name, kind]);

/** True, forgetting it, when `opened` is still the latest open: its session is then to close. */
function takeLatest(
  environmentId: EnvironmentId,
  name: string,
  kind: SessionKind,
  opened: object | null,
) {
  const key = openKey(environmentId, name, kind);
  if (opened === null || latestOpen.get(key) !== opened) return false;
  latestOpen.delete(key);
  return true;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** A forwarded port listens on the loopback address of the computer running Engine. */
function portsOpenHere() {
  return Boolean(window.desktopBridge) || LOOPBACK.has(window.location.hostname);
}

/** A running workspace's Terminal (`workspace ssh`) and Open dash (`workspace dash`). */
export function AgentdWorkspaceAccess({
  environmentId,
  name,
  onCredentialUpdated,
  children,
  open = false,
  atGitHub = false,
  details,
  removing,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly onCredentialUpdated?: (
    item: AgentdWorkspaceCredentialItem,
    action: CredentialChange,
  ) => void;
  /** The card's other actions, kept in the same row. */
  readonly children?: ReactNode;
  /** The workspace's name was pressed: show what is set up once, then `details`. */
  readonly open?: boolean;
  /** Brought here for its GitHub sign-in: Credentials show at it. */
  readonly atGitHub?: boolean;
  /** The card's own detail rows, after this component's. */
  readonly details?: ReactNode;
  readonly removing?: boolean;
}) {
  const gt = useGT();
  const allowed = useAtomValue(agentdEnvironment.workspaceSession.permissionAtom(environmentId));
  const run = useAtomCommand(agentdEnvironment.workspaceSession, { reportFailure: false });
  const credentialsAllowed = useAtomValue(
    agentdEnvironment.workspaceCredential.permissionAtom(environmentId),
  );
  const [credentialsShown, setCredentials] = useState<boolean | null>(null);
  const credentials = credentialsShown ?? atGitHub;
  const [ports, setPorts] = useState(false);
  const primary = usePrimaryEnvironmentId();
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [ended, setEnded] = useState(false);
  const [dash, setDash] = useState<"opening" | "open" | null>(null);
  const [shown, setShown] = useState<DashShown | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<AgentdWorkspaceError | null>(null);
  // Each kind's open this card holds; `generation` moves when the card leaves its workspace, so an
  // answer that comes later ends what it started, unseen.
  const live = useRef<{ terminal: object | null; dash: object | null; generation: number }>({
    terminal: null,
    dash: null,
    generation: 0,
  });

  async function session(kind: SessionKind, open: boolean) {
    const result = await run({ environmentId, input: { name, kind, open } });
    return result._tag === "Success"
      ? result.value
      : ({
          kind: "error",
          error: { code: "failed", message: gt`LibraOS Engine didn’t finish the command.` },
        } satisfies AgentdWorkspaceSession);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the page ends the server's SSH terminal and dash process for this workspace.
  useEffect(() => {
    const held = live.current;
    return () => {
      held.generation += 1;
      for (const kind of ["terminal", "dash"] as const) {
        if (takeLatest(environmentId, name, kind, held[kind]))
          void run({ environmentId, input: { name, kind, open: false } });
        held[kind] = null;
      }
    };
  }, [run, environmentId, name]);

  function end(kind: SessionKind, opened: object | null) {
    if (takeLatest(environmentId, name, kind, opened))
      void run({ environmentId, input: { name, kind, open: false } });
  }

  /** Opens `kind`; null when the card left its workspace before the answer, which ends it. */
  async function start(kind: SessionKind) {
    const generation = live.current.generation;
    const opened = {};
    latestOpen.set(openKey(environmentId, name, kind), opened);
    const result = await session(kind, true);
    if (live.current.generation === generation) return { result, opened };
    if (result.kind === kind) end(kind, opened);
    return null;
  }

  if (!allowed)
    return (
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">{children}</div>
        {open && details ? <WorkspaceDetails name={name}>{details}</WorkspaceDetails> : null}
      </div>
    );
  const portsHere = environmentId === primary && portsOpenHere();
  // Only this computer's desktop app is given the dash's link; dashShown decides on the answer.
  const dashInBrowser = Boolean(window.desktopBridge) && environmentId === primary;
  // The server gives the inside server's pairing code to this computer's desktop app alone.
  const machineHere = dashInBrowser;

  async function toggleTerminal() {
    setError(null);
    if (terminal !== null) {
      setTerminal(null);
      end("terminal", live.current.terminal);
      live.current.terminal = null;
      return;
    }
    setStarting(true);
    const started = await start("terminal");
    setStarting(false);
    if (started === null) return;
    const { result, opened } = started;
    if (result.kind === "terminal") {
      live.current.terminal = opened;
      setEnded(false);
      setTerminal(result);
    } else if (result.kind === "error") setError(result.error);
  }

  async function toggleDash() {
    setError(null);
    if (dash === "open") {
      setDash(null);
      setShown(null);
      end("dash", live.current.dash);
      live.current.dash = null;
      return;
    }
    setDash("opening");
    const started = await start("dash");
    if (started === null) {
      setDash(null);
      return;
    }
    const { result, opened } = started;
    if (result.kind !== "dash") {
      setDash(null);
      if (result.kind === "error") setError(result.error);
      return;
    }
    live.current.dash = opened;
    setDash("open");
    const next = dashShown(result, {
      desktop: Boolean(window.desktopBridge),
      primary: environmentId === primary,
    });
    setShown(next);
    // The link signs in once, so it is opened once and never reloaded.
    if (next.kind === "browser")
      void readLocalApi()
        ?.shell.openExternal(next.signInUrl)
        .catch(() => undefined);
  }

  const closeDash = (
    <Button type="button" size="xs" variant="outline" onClick={() => void toggleDash()}>
      <T>Close dash</T>
    </Button>
  );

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
        {portsHere ? (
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
        {machineHere ? (
          <AgentdWorkspaceMachine
            environmentId={environmentId}
            name={name}
            onError={setError}
            removing={removing ?? false}
          />
        ) : null}
        {children}
      </div>
      {open ? (
        <WorkspaceDetails name={name}>
          <DetailRow
            title={<T>Dash</T>}
            note={
              dashInBrowser ? (
                <T>The workspace’s own task board, opened in your browser.</T>
              ) : (
                <T>
                  The workspace’s own task board, on the computer that runs this LibraOS Next
                  server.
                </T>
              )
            }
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
                onClick={() => setCredentials(!credentials)}
              >
                {credentials ? <T>Hide</T> : <T>Show</T>}
              </Button>
            </DetailRow>
          ) : null}
          {credentials && credentialsAllowed ? (
            <AgentdWorkspaceCredentials
              environmentId={environmentId}
              name={name}
              onUpdated={onCredentialUpdated}
              atGitHub={atGitHub}
            />
          ) : null}
          {details}
        </WorkspaceDetails>
      ) : null}
      {ports ? (
        <AgentdWorkspacePorts environmentId={environmentId} name={name} onError={setError} />
      ) : null}
      {dash === "open" && shown?.kind === "browser" ? (
        <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
          <T>The dash opened in your browser. It runs until you close it here.</T>
          {open ? null : closeDash}
        </p>
      ) : dash === "open" && shown?.kind === "elsewhere" ? (
        <DashElsewhere address={shown.address}>{open ? null : closeDash}</DashElsewhere>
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

/** The dash listens on the loopback address of the computer running the server, not the viewer's. */
function DashElsewhere({
  address,
  children,
}: {
  readonly address: string | null;
  /** Close dash, while the details are shut. */
  readonly children?: ReactNode;
}) {
  return (
    <div role="status" className="space-y-1 text-muted-foreground">
      <p className="flex flex-wrap items-center gap-2">
        <T>
          The dash runs on the computer that runs this LibraOS Next server, so it didn’t open here.
          It runs until you close it here.
        </T>
        {children}
      </p>
      {address === null ? null : (
        <p>
          <T>Its address on that computer:</T>{" "}
          <code className="wrap-anywhere rounded-md bg-muted px-1 text-foreground">{address}</code>
        </p>
      )}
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
        terminalLabel={gt`Workspace ${{ name }}`}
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
      aria-label={gt`Details of ${{ name }}`}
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

/** Disconnect for a saved workspace that is still a relay host, on this computer's desktop app. */
export function AgentdSavedWorkspaceMachine({
  environmentId,
  name,
  removing,
}: {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  readonly removing?: boolean;
}) {
  const primary = usePrimaryEnvironmentId();
  const [error, setError] = useState<AgentdWorkspaceError | null>(null);
  if (!window.desktopBridge || environmentId !== primary) return null;
  return (
    <div className="space-y-2">
      <AgentdWorkspaceMachine
        environmentId={environmentId}
        name={name}
        onError={setError}
        disconnectOnly
        removing={removing ?? false}
      />
      {error === null ? null : <WorkspaceError error={error} />}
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
  const reasonText = useReasonText();
  const m = useMessages();
  switch (error.code) {
    case "account_changing":
      return m(ACCOUNT_CHANGING);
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
    case "too_many_computers":
    case "revoke_stuck":
      return <WithComputersLink message={error.message} />;
    case "gateway_key_left":
      return <WithApiKeysLink message={error.message} />;
    default:
      return reasonText(error.message);
  }
}

/** LibraOS Console's page for revoking a key, after the reason it is needed. */
function WithApiKeysLink({ message }: { readonly message: string }) {
  const gt = useGT();
  return (
    <>
      {message}{" "}
      <ExternalLink href={libraosConsoleUrl("/api-keys")}>{gt`Open API keys`}</ExternalLink>
    </>
  );
}

/** LibraOS's own page for removing a computer, after the reason it is needed. */
function WithComputersLink({ message }: { readonly message: string }) {
  const gt = useGT();
  return (
    <>
      {message}{" "}
      <ExternalLink href={libraosConsoleUrl("/computers")}>{gt`Open My computers`}</ExternalLink>
    </>
  );
}
