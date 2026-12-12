import type {
  AgentdError,
  AgentdWorkspaceError,
  AgentdWorkspacePort,
  AgentdWorkspacePorts,
  AgentdWorkspacePortsInput,
  AgentdWorkspaceSession,
  AgentdWorkspaceSessionInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as TerminalManager from "../terminal/Manager.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import { workspaceErrorOf } from "./agentdWorkspaces.ts";

const WORKSPACE_TERMINAL_ID = "ssh";
const workspaceTerminalThreadId = (name: string) => `agentd-workspace-${name}`;

const DASH_FAILED = "LibraOS Engine didn’t start the dash.";
// The inside Engine's one-time link, on the loopback address `workspace dash` tunnels to.
const SIGN_IN_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/login\?code=[0-9a-f]{32}$/;

const quotePosix = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// Home, then the screen and its scrollback: what the shell showed before the SSH session.
const CLEAR_POSIX = String.raw`printf '\033[H\033[2J\033[3J'`;
/** The clear the typed line prints when it runs, never in the shell's echo of it. */
const CLEARED = /\u001b\[[23]J/;
const CLEAR_TIMEOUT = Duration.seconds(5);

/**
 * The line typed into the terminal's shell: it clears the screen, hiding the shell's prompt and
 * its echo of the line, then runs `workspace ssh`; posix shells `exec` it, so leaving SSH ends it.
 */
export function sshCommandLine(binary: string, name: string, shell: string): string {
  const shellName = (shell.split(/[\\/]/).at(-1) ?? "").toLowerCase();
  if (shellName.startsWith("pwsh") || shellName.startsWith("powershell"))
    return `Clear-Host; & '${binary.replaceAll("'", "''")}' workspace ssh ${name}`;
  if (shellName.startsWith("cmd")) return `cls & "${binary}" workspace ssh ${name}`;
  if (shellName.startsWith("fish"))
    return `${CLEAR_POSIX}; exec '${binary.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}' workspace ssh ${name}`;
  return `${CLEAR_POSIX}; exec ${quotePosix(binary)} workspace ssh ${name}`;
}

type TerminalSession = { readonly threadId: string; readonly terminalId: string };

/**
 * Types the line and returns once its clear has run (or after a while, if no clear is seen), with
 * the terminal's history before it dropped: a page attaching then never sees the prompt, user,
 * host or Engine path the shell echoed.
 */
export const typeBehindClear = Effect.fn("AgentdWorkspaceSessions.typeBehindClear")(function* (
  terminals: Pick<TerminalManager.TerminalManager["Service"], "observeStream" | "write" | "clear">,
  session: TerminalSession,
  line: string,
) {
  const cleared = yield* Deferred.make<void>();
  const stop = yield* terminals.observeStream(session, (event) =>
    event.type === "output" && CLEARED.test(event.data)
      ? Deferred.succeed(cleared, undefined).pipe(Effect.asVoid)
      : Effect.void,
  );
  yield* terminals
    .write({ ...session, data: `${line}\r` })
    .pipe(
      Effect.andThen(
        Deferred.await(cleared).pipe(
          Effect.timeoutOrElse({ duration: CLEAR_TIMEOUT, orElse: () => Effect.void }),
        ),
      ),
      Effect.ensuring(Effect.sync(stop)),
    );
  yield* terminals.clear(session);
});

/** `workspace dash --json`'s first line: the sign-in link, Engine's refusal, or nothing usable. */
export function dashLineOf(line: string): AgentdWorkspaceSession | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { dash, error } = parsed as { dash?: unknown; error?: unknown };
  const refusal = workspaceErrorOf(error, DASH_FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  const signInUrl =
    typeof dash === "object" && dash !== null
      ? (dash as { sign_in_url?: unknown }).sign_in_url
      : undefined;
  if (typeof signInUrl === "string" && SIGN_IN_URL.test(signInUrl))
    return { kind: "dash", address: new URL(signInUrl).host, signInUrl };
  return { kind: "error", error: { code: "failed", message: DASH_FAILED } };
}

const dashKey = (name: string) => `dash:${name}`;
const forwardKey = (name: string, port: number) => `forward:${name}:${port}`;

const FORWARD_FAILED = "LibraOS Engine didn’t start forwarding the port.";
const FORWARD_NOT_STARTED: AgentdWorkspacePorts = {
  kind: "error",
  error: { code: "failed", message: FORWARD_FAILED },
};
// Engine binds forwards to this computer's loopback; any other address is not shown as a link.
const LOCAL_ADDRESS = /^127\.0\.0\.1:\d{1,5}$/;

/** A line of `workspace forward --json`: where it listens, Engine's refusal, or a line to skip. */
export function forwardLineOf(line: string, port: number): AgentdWorkspacePorts | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const { forward, error } = parsed as { forward?: unknown; error?: unknown };
  const refusal = workspaceErrorOf(error, FORWARD_FAILED);
  if (refusal !== null) return { kind: "error", error: refusal };
  if (typeof forward !== "object" || forward === null) return null;
  const localAddress = (forward as { local_address?: unknown }).local_address;
  return typeof localAddress === "string" && LOCAL_ADDRESS.test(localAddress)
    ? { kind: "forward", port, localAddress }
    : FORWARD_NOT_STARTED;
}

/** The listed ports with this server's forwards marked; a forward not listed is still shown. */
export function withForwards(
  name: string,
  ports: ReadonlyArray<AgentdWorkspacePort>,
  forwards: ReadonlyMap<string, string>,
): ReadonlyArray<AgentdWorkspacePort> {
  const prefix = forwardKey(name, 0).slice(0, -1);
  const listed = new Set(ports.map((entry) => entry.port));
  const extra = [...forwards]
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, localAddress]) => ({ port: Number(key.slice(prefix.length)), localAddress }))
    .filter((entry) => !listed.has(entry.port))
    .map((entry) => ({ ...entry, process: null }));
  return [
    ...ports.map((entry) => ({
      ...entry,
      localAddress: forwards.get(forwardKey(name, entry.port)) ?? null,
    })),
    ...extra,
  ].toSorted((a, b) => a.port - b.port);
}

const failed = (message: string): AgentdWorkspaceSession => ({
  kind: "error",
  error: { code: "failed", message } satisfies AgentdWorkspaceError,
});

export class AgentdWorkspaceSessions extends Context.Service<
  AgentdWorkspaceSessions,
  {
    /**
     * The terminal needs the server's terminals, which the RPC layer provides. `local`: the client
     * is the desktop app on this computer, the only one given the dash's one-time sign-in link.
     */
    readonly session: (
      input: AgentdWorkspaceSessionInput,
      local: boolean,
    ) => Effect.Effect<AgentdWorkspaceSession, AgentdError, TerminalManager.TerminalManager>;
    /** What listens inside, and forwarding one of those ports to this computer's loopback. */
    readonly ports: (
      input: AgentdWorkspacePortsInput,
    ) => Effect.Effect<AgentdWorkspacePorts, AgentdError>;
  }
>()("t3/agentd/AgentdWorkspaceSessions") {}

const make = Effect.fn("AgentdWorkspaceSessions.make")(function* () {
  const bridge = yield* AgentdBridge;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  // One dash per workspace and one process per forwarded port; ending its fiber ends the process.
  const held = yield* FiberMap.make<string>();
  // The local address of each forward this server holds, by `forwardKey`.
  const forwards = new Map<string, string>();

  const terminal = Effect.fn("AgentdWorkspaceSessions.terminal")(function* (
    name: string,
    open: boolean,
  ) {
    const terminals = yield* TerminalManager.TerminalManager;
    const session = {
      threadId: workspaceTerminalThreadId(name),
      terminalId: WORKSPACE_TERMINAL_ID,
    };
    yield* terminals.close({ ...session, deleteHistory: true }).pipe(Effect.ignore);
    if (!open) return { kind: "closed" } satisfies AgentdWorkspaceSession;
    const binary = yield* bridge.binary;
    return yield* Effect.gen(function* () {
      yield* terminals.open({ ...session, cwd: home });
      const shell = yield* terminals.getShell(session);
      yield* typeBehindClear(terminals, session, sshCommandLine(binary, name, shell));
      return { kind: "terminal", ...session, cwd: home } satisfies AgentdWorkspaceSession;
    }).pipe(Effect.orElseSucceed(() => failed("The terminal couldn’t be started.")));
  });

  /**
   * Runs an Engine command that serves until its stdin closes, and answers with its first line
   * `read` understands. Removing `key` from `held` ends the process.
   */
  const hold = Effect.fn("AgentdWorkspaceSessions.hold")(function* <A>(
    key: string,
    args: ReadonlyArray<string>,
    read: (line: string) => A | null,
    fallback: A,
    ended: Effect.Effect<void>,
  ) {
    const binary = yield* bridge.binary;
    const spawn = yield* resolveSpawnCommand(binary, args).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(HostProcess.Platform, platform),
    );
    const first = yield* Deferred.make<A>();
    const serve = Effect.scoped(
      Effect.gen(function* () {
        const child = yield* spawner.spawn(
          ChildProcess.make(spawn.command, spawn.args, {
            cwd: home,
            shell: spawn.shell,
            windowsHide: true,
            forceKillAfter: Duration.seconds(5),
          }),
        );
        yield* child.stdout.pipe(
          Stream.decodeText(),
          Stream.splitLines,
          Stream.runForEach((line) => {
            const answer = read(line);
            return answer === null ? Effect.void : Deferred.succeed(first, answer);
          }),
          Effect.ignore,
        );
        yield* child.exitCode.pipe(Effect.ignore);
      }),
    ).pipe(
      Effect.ensuring(Deferred.succeed(first, fallback)),
      Effect.ensuring(ended),
      Effect.ignoreCause,
    );
    yield* FiberMap.run(held, key, serve);
    return yield* Deferred.await(first).pipe(
      Effect.timeoutOrElse({
        duration: Duration.minutes(3),
        orElse: () => Effect.succeed(fallback),
      }),
    );
  });

  const dash = Effect.fn("AgentdWorkspaceSessions.dash")(function* (name: string) {
    const answer = yield* hold(
      dashKey(name),
      ["workspace", "dash", name, "--json"],
      dashLineOf,
      failed(DASH_FAILED),
      Effect.void,
    );
    if (answer.kind !== "dash") yield* FiberMap.remove(held, dashKey(name));
    return answer;
  });

  const forward = Effect.fn("AgentdWorkspaceSessions.forward")(function* (
    name: string,
    port: number,
  ) {
    const key = forwardKey(name, port);
    const running = forwards.get(key);
    if (running !== undefined)
      return { kind: "forward", port, localAddress: running } satisfies AgentdWorkspacePorts;
    const answer = yield* hold(
      key,
      ["workspace", "forward", name, String(port), "--json"],
      (line) => {
        const read = forwardLineOf(line, port);
        if (read?.kind === "forward") forwards.set(key, read.localAddress);
        return read;
      },
      FORWARD_NOT_STARTED,
      Effect.sync(() => forwards.delete(key)),
    );
    if (answer.kind !== "forward") yield* FiberMap.remove(held, key);
    return answer;
  });

  return AgentdWorkspaceSessions.of({
    session: Effect.fn("AgentdWorkspaceSessions.session")(function* ({ name, kind, open }, local) {
      if (kind === "terminal") return yield* terminal(name, open);
      yield* FiberMap.remove(held, dashKey(name));
      if (!open) return { kind: "closed" } satisfies AgentdWorkspaceSession;
      const answer = yield* dash(name);
      if (answer.kind !== "dash" || local) return answer;
      // Another computer's browser can't reach this loopback address; the link stays here.
      const { signInUrl: _link, ...withoutLink } = answer;
      return withoutLink;
    }),
    ports: Effect.fn("AgentdWorkspaceSessions.ports")(function* (input) {
      if (input.action === "forward") return yield* forward(input.name, input.port);
      if (input.action === "stop") {
        yield* FiberMap.remove(held, forwardKey(input.name, input.port));
        return { kind: "stopped", port: input.port } satisfies AgentdWorkspacePorts;
      }
      const listed = yield* bridge.workspaceListening(input.name);
      return listed.kind === "ports"
        ? { kind: "ports", ports: withForwards(input.name, listed.ports, forwards) }
        : listed;
    }),
  });
});

export const layer = Layer.effect(AgentdWorkspaceSessions, make());
