import type {
  AgentdError,
  AgentdWorkspaceError,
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
import { serveDashProxy } from "./dashProxy.ts";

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
    return { kind: "dash", signInUrl };
  return { kind: "error", error: { code: "failed", message: DASH_FAILED } };
}

const failed = (message: string): AgentdWorkspaceSession => ({
  kind: "error",
  error: { code: "failed", message } satisfies AgentdWorkspaceError,
});

export class AgentdWorkspaceSessions extends Context.Service<
  AgentdWorkspaceSessions,
  {
    /** The terminal needs the server's terminals, which the RPC layer provides. */
    readonly session: (
      input: AgentdWorkspaceSessionInput,
    ) => Effect.Effect<AgentdWorkspaceSession, AgentdError, TerminalManager.TerminalManager>;
  }
>()("t3/agentd/AgentdWorkspaceSessions") {}

const make = Effect.fn("AgentdWorkspaceSessions.make")(function* () {
  const bridge = yield* AgentdBridge;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  // One dash per workspace; ending its fiber closes the scope, which ends the process.
  const dashes = yield* FiberMap.make<string>();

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

  const dash = Effect.fn("AgentdWorkspaceSessions.dash")(function* (name: string) {
    const binary = yield* bridge.binary;
    const spawn = yield* resolveSpawnCommand(binary, ["workspace", "dash", name, "--json"]).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, pathService),
      Effect.provideService(HostProcess.Platform, platform),
    );
    const first = yield* Deferred.make<AgentdWorkspaceSession>();
    // The dash serves until its stdin closes, so the process is held open until Close dash.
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
          Stream.runForEach(
            Effect.fnUntraced(function* (line) {
              const answer = dashLineOf(line);
              if (answer === null || (yield* Deferred.isDone(first))) return;
              // The browser is given the link of a proxy that keeps this computer's cookies out.
              const shown =
                answer.kind === "dash"
                  ? yield* serveDashProxy(answer.signInUrl, name).pipe(
                      Effect.map((signInUrl) => ({ kind: "dash", signInUrl }) as const),
                      Effect.orElseSucceed(() => failed(DASH_FAILED)),
                    )
                  : answer;
              yield* Deferred.succeed(first, shown);
            }),
          ),
          Effect.ignore,
        );
        yield* child.exitCode.pipe(Effect.ignore);
      }),
    ).pipe(Effect.ensuring(Deferred.succeed(first, failed(DASH_FAILED))), Effect.ignoreCause);
    yield* FiberMap.run(dashes, name, serve);
    const answer = yield* Deferred.await(first).pipe(
      Effect.timeoutOrElse({
        duration: Duration.minutes(3),
        orElse: () => Effect.succeed(failed(DASH_FAILED)),
      }),
    );
    if (answer.kind !== "dash") yield* FiberMap.remove(dashes, name);
    return answer;
  });

  return AgentdWorkspaceSessions.of({
    session: Effect.fn("AgentdWorkspaceSessions.session")(function* ({ name, kind, open }) {
      if (kind === "terminal") return yield* terminal(name, open);
      yield* FiberMap.remove(dashes, name);
      if (!open) return { kind: "closed" } satisfies AgentdWorkspaceSession;
      return yield* dash(name);
    }),
  });
});

export const layer = Layer.effect(AgentdWorkspaceSessions, make());
