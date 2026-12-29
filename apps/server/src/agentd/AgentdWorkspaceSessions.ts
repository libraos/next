import type {
  AgentdError,
  AgentdWorkspace,
  AgentdWorkspaceActionInput,
  AgentdWorkspaceActionResult,
  AgentdWorkspaceError,
  AgentdWorkspaceMachine,
  AgentdWorkspaceMachineInput,
  AgentdWorkspacePort,
  AgentdWorkspacePorts,
  AgentdWorkspacePortsInput,
  AgentdWorkspaces,
  AgentdWorkspaceSession,
  AgentdWorkspaceSessionInput,
} from "@t3tools/contracts/agentd";
import { PAIRING_CODE_ALPHABET, PAIRING_CODE_LENGTH } from "@t3tools/contracts/auth";
import * as HostProcess from "@t3tools/shared/HostProcess";
import type { RemoteT3RunnerOptions } from "@t3tools/ssh/tunnel";
import { resolveSpawnCommand } from "@t3tools/shared/shell";
// oxlint-disable effecttsgo/node-builtin-import -- reads this computer's own environment id file.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

// Release archives are named for the desktop app's version (agentd/scripts/build-cli-archive.sh).
import desktopPackageJson from "../../../desktop/package.json" with { type: "json" };
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { resolveConsoleOrigin } from "../gateway/consoleOrigin.ts";
import {
  ACCOUNT_SECRET_NAME,
  type DeviceCode,
  parseStoredAccount,
} from "../gateway/deviceSignIn.ts";
import * as LibraosGateway from "../gateway/LibraosGateway.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import {
  adoptCommand,
  adoptedOf,
  bindingProofOf,
  engineMissing,
  execFailureOf,
  forgetCommand,
  gatewayKeptOf,
  gatewayKeyCommand,
  identityCommand,
  identityOf,
  type InsideIdentity,
  launchCommand,
  launchedPortOf,
  modelGatewayCommand,
  modelGatewayAnswerOf,
  pairingCommand,
  pairingUrlOf,
  proofKeyCommand,
  renewCommand,
  renewedOf,
  stopCommand,
  installedCommand,
  installedOf,
  installedRelease,
  stillUpgrading,
  stopForUpdateCommand,
  stoppedOf,
  updateStateOf,
  workersKeyClearCommand,
  workersKeyCommand,
  workersKeyHeldCommand,
  workersKeyHeldOf,
  workersModelCommand,
  workspaceNotReady,
  workspaceServerRelease,
} from "./agentdWorkspaceMachine.ts";
import { credentialAnswerOf, engineAnswered } from "./agentdWorkspaceCredentials.ts";
import {
  readRelayRouteFromUrl,
  relayBaseUrl,
  setRelayRouteOnUrl,
} from "@t3tools/relay-session/route";
import { readHostPublicKey } from "./relay/relayStore.ts";
import * as WorkspacePeerLink from "./WorkspacePeerLink.ts";
import {
  accountComputers,
  awaitWorkspaceSignIn,
  createWorkspaceGatewayKey,
  exchangeWorkspaceSignIn,
  gatewayKeysLeftOf,
  heldGatewayKey,
  type OwnSignIn,
  ownSignInToken,
  readWorkspaceHost,
  recordToken,
  type Registration,
  registerWorkspaceHost,
  registrationDropped,
  relayRoutesOf,
  removeWorkspaceHost,
  retiredKey,
  revokeAttempt,
  type RevokeAttempt,
  revokeWorkspaceGatewayKey,
  signOutWorkspaceSignIn,
  startWorkspaceSignIn,
  type WorkspaceHostRecord,
  type WorkspaceSignIn,
  updateConfirmedRoutes,
  updateGatewayKeysLeft,
  withGatewayKeyHint,
  withOldGatewayKey,
  withoutGatewayKey,
  workspaceHostNames,
  workspaceOfKey,
  writeWorkspaceHost,
} from "./workspaceRelay.ts";
import { gatewayOriginOf, workspaceErrorOf, type Output } from "./agentdWorkspaces.ts";
import { sendBindingProof } from "../gateway/deviceProofKey.ts";
import { readGatewayKey } from "../gateway/gatewaySetup.ts";

// A cleanup `done` entry for a Gateway key left; workspace names, and so retired keys, hold no colon.
const GATEWAY_KEY_DONE = "gateway-key:";

/** Whether two records name one registration; a retry may have traded the retired one's tokens. */
const sameHost = (a: WorkspaceHostRecord | null, b: WorkspaceHostRecord) =>
  a !== null &&
  a.consoleUrl === b.consoleUrl &&
  a.environmentId === b.environmentId &&
  a.hostId === b.hostId &&
  (a.hostId !== "" || a.refreshToken === b.refreshToken);

const WORKSPACE_TERMINAL_ID = "ssh";
const workspaceTerminalThreadId = (name: string) => `agentd-workspace-${name}`;

const DASH_FAILED = "LibraOS Engine didn’t start the dash.";
// The inside Engine's one-time link, on the loopback address `workspace dash` tunnels to.
const SIGN_IN_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/login\?code=[0-9a-f]{32}$/;

const quotePosix = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// Home, then the screen and its scrollback: what the shell showed before the SSH session.
const CLEAR_POSIX = String.raw`printf '\033[H\033[2J\033[3J'`;
/** The clear the typed line prints when it runs, never in the shell's echo of it. */
const CLEARED = /\u001b\[[23]J/g;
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
 * Types the line and, once its clear has run (or after a while), drops the history before it, so
 * a page never sees the shell's prompt or Engine path. The manager keeps it when text (an SSH or
 * Engine error) follows the clear, deciding under its lock so undrained output counts.
 */
export const typeBehindClear = Effect.fn("AgentdWorkspaceSessions.typeBehindClear")(function* (
  terminals: Pick<TerminalManager.TerminalManager["Service"], "observeStream" | "write" | "clear">,
  session: TerminalSession,
  line: string,
) {
  const cleared = yield* Deferred.make<void>();
  // The end of the last chunk, for a clear sequence a chunk boundary cuts.
  let tail = "";
  const stop = yield* terminals.observeStream(session, (event) => {
    if (event.type !== "output") return Effect.void;
    const seen = tail + event.data;
    tail = seen.slice(-3);
    return seen.search(CLEARED) === -1
      ? Effect.void
      : Deferred.succeed(cleared, undefined).pipe(Effect.asVoid);
  });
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
  yield* terminals.clear(session, { unlessShownAfter: CLEARED });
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

/** Not again for this long after the version couldn't be installed inside. */
const UPDATE_RETRY_MS = 10 * 60_000;
const FORWARD_FAILED = "LibraOS Engine didn’t start forwarding the port.";
const WORKSPACE_PAIRING_CODE = new RegExp(`^[${PAIRING_CODE_ALPHABET}]{${PAIRING_CODE_LENGTH}}$`);
// Console's relay device grant, separate from the workspace's lrh_ host token.
const RELAY_DEVICE_TOKEN = /^lrd_[A-Za-z0-9_-]{43}$/;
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

type WorkersKey = NonNullable<Extract<AgentdWorkspaceMachine, { kind: "gateway" }>["workers"]>;

/** What reaching a workspace did about its LibraOS key, for its server and its Engine's workers. */
interface KeptKey {
  readonly gateway: Extract<AgentdWorkspaceMachine, { kind: "gateway" }>["gateway"] | "signed_out";
  readonly workers?: WorkersKey;
  /** On its own gateway: the server stopped to start again without a LibraOS key. */
  readonly restarted?: boolean;
  /** On its own gateway: the server took no word of it. */
  readonly unmarked?: boolean;
}

/** The workspace as `prepare` found it: the inside server, and what Engine's list says of it. */
type Prepared = InsideIdentity & {
  readonly consoleId: string | null;
  readonly ownGateway: NonNullable<AgentdWorkspace["ownGateway"]> | null;
};

/** Whose sign-in a connected workspace was made with; nothing from a build that kept no account. */
function connectedWith(
  { accountEmail, tenantId }: WorkspaceHostRecord,
  account: { readonly email: string; readonly tenantId: string; readonly workspace: string } | null,
): Pick<AgentdWorkspace, "connectedWith"> {
  if (accountEmail === undefined || tenantId === undefined) return {};
  const signedIn =
    account !== null &&
    account.tenantId === tenantId &&
    account.email.toLowerCase() === accountEmail;
  return {
    connectedWith: {
      email: accountEmail,
      accountId: tenantId,
      signedIn,
      workspace: signedIn ? account.workspace : null,
    },
  };
}

/** Engine still answers with a company key that is `leaving`, as it was too busy to drop it. */
const withoutLeavingKey = (workspace: AgentdWorkspace, leaving: string | null): AgentdWorkspace =>
  leaving !== null &&
  workspace.ownGateway !== undefined &&
  (workspace.ownGateway.origin ?? leaving) === leaving
    ? { ...workspace, unmanaged: "no_key" }
    : workspace;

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
    /**
     * The workspace as a machine: the server inside, made its own LibraOS relay host with a sign-in
     * of its own, so every device of the account reaches it with this computer closed.
     * Only the local desktop session can start and finish its sign-in.
     */
    readonly machine: (
      input: AgentdWorkspaceMachineInput,
      localSessionId: string | null,
    ) => Effect.Effect<AgentdWorkspaceMachine>;
    /** Engine's workspaces, each this computer connected as a machine naming that machine. */
    readonly list: () => Effect.Effect<AgentdWorkspaces, AgentdError>;
    /**
     * Engine's workspace actions. Remove first sets a connected workspace's relay host to be
     * revoked, which goes on without the workspace, after a restart too.
     */
    readonly act: (
      input: AgentdWorkspaceActionInput,
    ) => Effect.Effect<AgentdWorkspaceActionResult, AgentdError>;
  }
>()("t3/agentd/AgentdWorkspaceSessions") {}

const make = Effect.fn("AgentdWorkspaceSessions.make")(function* (given?: RemoteT3RunnerOptions) {
  const release =
    given ?? workspaceServerRelease(desktopPackageJson.version, yield* HostProcess.Environment);
  const bridge = yield* AgentdBridge;
  const libraosGateway = yield* LibraosGateway.LibraosGateway;
  const runner = yield* ProcessRunner.ProcessRunner;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  // One dash per workspace and one process per forwarded port; ending its fiber ends the process.
  const held = yield* FiberMap.make<string>();
  // The local address of each forward this server holds, by `forwardKey`.
  const forwards = new Map<string, string>();
  // A workspace's sign-in waiting for approval, by name, with the identity it registers.
  const signIns = new Map<
    string,
    {
      readonly code: DeviceCode;
      readonly expiresAt: number;
      readonly identity: Prepared;
      readonly accountEmail: string;
      readonly tenantId: string;
      readonly sessionId: string;
      /** It replaces a registration LibraOS dropped. */
      readonly dropped: boolean;
    }
  >();
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  // Optional so the sessions run in tests without it; the server always provides it.
  const peerLink = Option.getOrNull(
    yield* Effect.serviceOption(WorkspacePeerLink.WorkspacePeerLink),
  );
  const http = yield* HttpClient.HttpClient;
  const resolvedConsole = resolveConsoleOrigin(yield* HostProcess.Environment);
  const consoleUrl = "origin" in resolvedConsole ? resolvedConsole.origin : null;
  const serverConfig = yield* ServerConfig.ServerConfig;
  // Registering and revoking a workspace's host run one at a time per workspace, so a late finish
  // can't write a registration a Disconnect just removed, nor the other way round.
  // A removed workspace's record (`retiredKey`) takes its workspace's lock.
  const locks = new Map<string, Semaphore.Semaphore>();
  const lockOf = (key: string) => {
    const name = workspaceOfKey(key);
    let lock = locks.get(name);
    if (lock === undefined) locks.set(name, (lock = Semaphore.makeUnsafe(1)));
    return <A, E, R>(effect: Effect.Effect<A, E, R>) => lock.withPermit(effect);
  };
  // One background revocation per workspace, retried until LibraOS confirms it.
  const revokers = yield* FiberMap.make<string>();
  // By workspace: the name of a Gateway key LibraOS refused to revoke, which only the person can
  // now revoke on Console's API keys page. Said until the workspace connects again.
  const keysLeft = new Map<string, string>();
  // Until when a workspace whose update failed keeps its server, so not every Send waits for it.
  const failedUpdates = new Map<string, number>();
  const ownEnvironmentId = Effect.promise(() =>
    NodeFSP.readFile(serverConfig.environmentIdPath, "utf8").then(
      (text) => text.trim(),
      () => "",
    ),
  );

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

  /** `workspace exec NAME -- …` with a script on stdin; null when Engine can't be run at all. */
  const exec = Effect.fn("AgentdWorkspaceSessions.exec")(function* (
    command: { readonly args: ReadonlyArray<string>; readonly stdin: string },
    timeout: Duration.Input,
  ) {
    const binary = yield* bridge.binary.pipe(Effect.option);
    if (binary._tag === "None") return null;
    return yield* runner
      .run({
        command: binary.value,
        args: command.args,
        stdin: command.stdin,
        cwd: home,
        timeout,
        timeoutBehavior: "timedOutResult",
        maxOutputBytes: 1024 * 1024,
        outputMode: "truncate",
      })
      .pipe(
        Effect.map((output): Output | null => ({
          stdout: output.stdout,
          stderr: output.stderr,
          code: output.timedOut ? null : output.code,
        })),
        Effect.catchTags({ ProcessSpawnError: () => Effect.succeed(null) }),
        Effect.orElseSucceed((): Output => ({ stdout: "", stderr: "", code: null })),
      );
  });

  const machineError = (error: AgentdWorkspaceError) =>
    ({ kind: "error", error }) satisfies AgentdWorkspaceMachine;

  const noRelease = () =>
    machineError({
      code: "failed",
      message: `This LibraOS Next build (${release.archiveVersion ?? ""}) names no server release a workspace can install. Use a released LibraOS Next, then connect again.`,
    });

  const prepare = Effect.fn("AgentdWorkspaceSessions.prepare")(function* (
    name: string,
    version = release,
  ) {
    const listed = yield* bridge.workspaces().pipe(Effect.option);
    if (listed._tag === "None") return machineError(engineMissing());
    const notReady = workspaceNotReady(name, listed.value);
    if (notReady !== null) return machineError(notReady);
    const entry =
      listed.value.state === "listed"
        ? listed.value.workspaces.find((candidate) => candidate.name === name)
        : undefined;
    const consoleId = entry?.consoleId ?? null;
    const ownGateway = entry?.ownGateway ?? null;
    // The identity command installs the CLI without starting a server that could use copied credentials.
    const inspect = yield* Effect.try({
      try: () => identityCommand(name, version),
      catch: () => "no release" as const,
    }).pipe(Effect.option);
    if (inspect._tag === "None") return noRelease();
    const identified = yield* exec(inspect.value, "15 minutes");
    if (identified === null) return machineError(engineMissing());
    const identity = identityOf(identified);
    if (identity === null) return machineError(execFailureOf(name, "relay", identified));
    return { ...identity, consoleId, ownGateway } satisfies Prepared;
  });

  const launchInside = Effect.fn("AgentdWorkspaceSessions.launchInside")(function* (
    name: string,
    version = release,
  ) {
    const launched = yield* exec(launchCommand(name, version), "15 minutes");
    if (launched === null) return machineError(engineMissing());
    return launchedPortOf(launched) === null
      ? machineError(execFailureOf(name, "launch", launched))
      : null;
  });

  /** The route and one-time code of the workspace's own pairing link, checked to be the host's. */
  const pairing = Effect.fn("AgentdWorkspaceSessions.pairing")(function* (
    name: string,
    host: {
      readonly environmentId: string;
      readonly hostId: string;
      readonly hostKey: string;
      readonly consoleUrl: string;
    },
  ) {
    const paired = yield* exec(pairingCommand(name), "2 minutes");
    if (paired === null) return yield* Effect.fail(machineError(engineMissing()));
    const pairingUrl = pairingUrlOf(paired);
    // The output carries a one-time pairing code and a relay device token: never quoted.
    if (pairingUrl === null)
      return yield* Effect.fail(machineError(execFailureOf(name, "pairing", paired)));
    // The link must lead to the host this computer registered, through the Console's relay, and
    // nowhere else the workspace might name.
    const route = readRelayRouteFromUrl(pairingUrl);
    const url = new URL(pairingUrl);
    const credential = new URLSearchParams(url.hash.slice(1)).get("token")?.trim();
    if (
      route === null ||
      !credential ||
      !WORKSPACE_PAIRING_CODE.test(credential) ||
      !RELAY_DEVICE_TOKEN.test(route.deviceToken) ||
      route.hostId !== host.hostId ||
      route.hostKey !== host.hostKey ||
      new URL(route.relayUrl).href !== new URL(host.consoleUrl).href ||
      url.href !== `${new URL("pair", relayBaseUrl(route)).href}${url.hash}`
    )
      return yield* Effect.fail(
        machineError({
          code: "failed",
          message: `The LibraOS Next server in workspace ${name} gave a pairing link for another computer, so it wasn’t used. Disconnect, then connect again.`,
        }),
      );
    return { url, route, pairingCode: credential };
  });

  /** A pairing link through the workspace's relay; the environment it adds is the workspace. */
  const pair = Effect.fn("AgentdWorkspaceSessions.pair")(function* (
    name: string,
    host: Parameters<typeof pairing>[1] & Pick<WorkspaceHostRecord, "replacedHostIds">,
  ) {
    const result = yield* pairing(name, host).pipe(Effect.result);
    if (result._tag === "Failure") return result.failure;
    const paired = result.success;
    // Rebuild the link from the verified route and its two credentials. Onboarding also
    // accepts hosted pairing links, whose query can name a different backend.
    paired.url.hash = new URLSearchParams({ token: paired.pairingCode }).toString();
    return {
      kind: "connected",
      name,
      pairingUrl: setRelayRouteOnUrl(paired.url.href, paired.route),
      environmentId: host.environmentId,
      ...(host.replacedHostIds === undefined ? {} : { replacedHostIds: host.replacedHostIds }),
    } satisfies AgentdWorkspaceMachine;
  });

  const relayFailure = (error: { readonly message: string }) =>
    machineError({ code: "failed", message: error.message });

  /** The LibraOS account this computer is signed in to; null when it isn't, or can't be read. */
  const storedAccount = Effect.suspend(() => secrets.get(ACCOUNT_SECRET_NAME)).pipe(
    Effect.map((raw) =>
      Option.isNone(raw) ? null : parseStoredAccount(new TextDecoder().decode(raw.value)),
    ),
    Effect.orElseSucceed(() => null),
  );
  // Only the account this computer signed in to itself can connect or change a workspace.
  const signedInAccount = storedAccount.pipe(
    Effect.map((account) =>
      !account?.tenantId || account.email === ""
        ? null
        : { email: account.email, tenantId: account.tenantId, workspace: account.workspace },
    ),
  );
  /** Also a team switched to, whose own workspaces are its all the same (core#2188). */
  const accountInUse = storedAccount.pipe(
    Effect.map((account) => {
      const tenantId = account?.tenantId ?? account?.accountId;
      return account === null || tenantId === undefined
        ? null
        : { email: account.email, tenantId, workspace: account.workspace };
    }),
  );

  const notSignedIn = machineError({
    code: "sign_in_needed",
    message:
      "Sign in to LibraOS in this app before connecting a workspace. If you are already signed in, sign out and sign in again.",
  });

  const withRelay = <A, E>(
    effect: Effect.Effect<A, E, HttpClient.HttpClient | ServerSecretStore.ServerSecretStore>,
  ) =>
    effect.pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
    );

  /** Renews the inside server's identity while it is stopped. */
  const renewInside = Effect.fn("AgentdWorkspaceSessions.renewInside")(function* (name: string) {
    const stopped = yield* exec(stopCommand(name), "1 minute");
    if (stopped === null || !stoppedOf(stopped)) return null;
    const renewed = yield* exec(renewCommand(name), "1 minute");
    if (renewed === null || !renewedOf(renewed)) return null;
    const identified = yield* exec(identityCommand(name), "2 minutes");
    const identity = identified === null ? null : identityOf(identified);
    return identity?.relay ? null : identity;
  });

  /**
   * Whether LibraOS Engine inside has a model for its workers (a key file, or a Claude or Codex
   * sign-in), as its own `workspace check` reads it; `unknown` when Engine couldn't say.
   */
  const workersModel = Effect.fn("AgentdWorkspaceSessions.workersModel")(function* (name: string) {
    const checked = yield* exec(workersModelCommand(name), "2 minutes");
    const answer = checked === null ? null : credentialAnswerOf(checked);
    if (answer?.kind !== "state" || answer.state === "unknown") return "unknown" as const;
    return answer.state === "ready" ? ("ready" as const) : ("missing" as const);
  });

  /**
   * Engine inside drops the key file and settings this computer set for its workers, as the key
   * is revoked; true once it says so. A saved workspace can't be reached: its file keeps the key.
   */
  const clearWorkersKey = Effect.fn("AgentdWorkspaceSessions.clearWorkersKey")(function* (
    name: string,
  ) {
    const cleared = yield* exec(workersKeyClearCommand(name), "3 minutes");
    const answer = cleared === null ? null : credentialAnswerOf(cleared);
    if (answer?.kind === "state" && answer.state === "cleared") return true;
    yield* Effect.logInfo("LibraOS Next: LibraOS Engine didn't clear a workspace's workers key", {
      workspace: name,
      code: answer?.kind === "error" ? answer.error.code : "unanswered",
    });
    return false;
  });

  /** Whose key the workers inside hold; `unknown` too when a key given here kept no hint. */
  const heldWorkersKey = Effect.fn("AgentdWorkspaceSessions.heldWorkersKey")(function* (
    name: string,
    record: WorkspaceHostRecord,
  ) {
    const hints = record.gatewayKeyHints ?? {};
    const asked = yield* exec(workersKeyHeldCommand(name, Object.values(hints)), "1 minute");
    const held = asked === null ? "unknown" : workersKeyHeldOf(asked);
    const unhinted = [record.gatewayKeyId, ...(record.oldGatewayKeyIds ?? [])].some(
      (keyId) => keyId !== undefined && hints[keyId] === undefined,
    );
    return held === "other" && record.workersKey === true && unhinted ? "unknown" : held;
  });

  /**
   * As a workspace is disconnected or removed: the workers key goes only while it is one this
   * computer gave. The person can have set their own since, so the record's word isn't enough.
   */
  const clearGivenWorkersKey = Effect.fn("AgentdWorkspaceSessions.clearGivenWorkersKey")(function* (
    name: string,
    record: WorkspaceHostRecord,
  ) {
    if (record.workersKey !== true) return;
    const held = yield* heldWorkersKey(name, record);
    // `none`: an earlier clear may have left Engine's settings naming the file it took out.
    if (held === "given" || held === "none") yield* clearWorkersKey(name);
    else
      yield* Effect.logInfo("LibraOS Next: a workspace's workers key was left as it is", {
        workspace: name,
        held,
      });
  });

  /**
   * The inside server's device proof key, bound to the workspace's own sign-in (cloud#917): the
   * proof is made inside, Console's answer kept there. Unanswered, its agents go without a proof.
   */
  const bindInsideProofKey = Effect.fn("AgentdWorkspaceSessions.bindInsideProofKey")(function* (
    name: string,
    consoleUrl: string,
    accessToken: string,
  ) {
    const asked = yield* exec(proofKeyCommand(name, { consoleUrl }), "1 minute");
    const proof = asked === null ? null : bindingProofOf(asked);
    if (proof === null) return;
    const binding = yield* withRelay(sendBindingProof({ consoleUrl, accessToken, proof }));
    if (binding !== "unanswered") yield* exec(proofKeyCommand(name, { binding }), "1 minute");
    if (binding !== "bound") {
      yield* Effect.logInfo("LibraOS Next: a workspace's device proof key is not bound", {
        workspace: name,
        binding,
      });
    }
  });

  /**
   * One Gateway key of the workspace's own (core#2069) for its server and its Engine's workers
   * (core#2083); the person's own key or sign-in stays. Its id is in the record before the key
   * goes in on stdin, so it is revoked with the host. `signedOut`: the sign-in can make no key.
   * `record`: as kept under `key`, naming every key Console hasn't confirmed revoked.
   */
  const giveGatewayKey = Effect.fn("AgentdWorkspaceSessions.giveGatewayKey")(function* (
    key: string,
    record: WorkspaceHostRecord,
    accessToken: string,
    inside: InsideIdentity["gateway"],
    workers: "ready" | "missing" | "unknown",
  ) {
    const name = workspaceOfKey(key);
    const left =
      workers === "ready"
        ? ("ready" as const)
        : workers === "missing"
          ? ("failed" as const)
          : ("unknown" as const);
    // An older server inside can't take a key.
    if (inside === null) return { record, given: false, signedOut: false, workers: left };
    // The person can have set a key in the same file, also one Engine can't use: theirs stays.
    const held =
      workers === "missing" || (inside === "none" && record.workersKey === true)
        ? yield* heldWorkersKey(name, record)
        : null;
    // Workers already on this computer's key lose it when the key is replaced, so they follow it.
    const toWorkers = held === "given" || (held === "none" && workers === "missing");
    const toServer = inside === "none" || (inside === "handed" && toWorkers);
    const notGiven = (signedOut = false, kept = record) => ({
      record: kept,
      given: false,
      signedOut,
      workers: toWorkers ? ("failed" as const) : left,
    });
    if (!toServer && !toWorkers) return notGiven();
    const made = yield* withRelay(
      createWorkspaceGatewayKey({ consoleUrl: record.consoleUrl, accessToken, name }),
    );
    if (made.kind !== "made" || "problem" in readGatewayKey(made.key)) {
      yield* Effect.logInfo("LibraOS Next: LibraOS didn't make a Gateway key for a workspace", {
        workspace: name,
        status: made.kind === "made" ? "unreadable" : made.status,
      });
      return notGiven(made.kind === "failed" && made.status === 401);
    }
    const revoke = (keyId: string) =>
      withRelay(
        revokeWorkspaceGatewayKey({ consoleUrl: record.consoleUrl, accessToken, keyId }),
      ).pipe(Effect.orElseSucceed(() => "retry" as const));
    const write = (next: WorkspaceHostRecord) =>
      withRelay(writeWorkspaceHost(key, next)).pipe(Effect.ignore);
    // Taken back: the record as it was, still naming this key until Console confirms it revoked.
    const takeBack = Effect.fn("AgentdWorkspaceSessions.takeBackGatewayKey")(function* (
      workersMayHold: boolean,
    ) {
      const revoked = (yield* revoke(made.id)) === "revoked";
      const back = revoked ? record : withOldGatewayKey(record, made.id);
      const named =
        revoked && !workersMayHold ? back : withGatewayKeyHint(back, made.id, made.hint);
      const kept = workersMayHold ? { ...named, workersKey: true } : named;
      yield* write(kept);
      return kept;
    });
    // The key it replaces stays named until Console confirms it revoked, after the new one is in.
    const withKey = {
      ...withGatewayKeyHint(withOldGatewayKey(record, record.gatewayKeyId), made.id, made.hint),
      gatewayKeyId: made.id,
      ...(toWorkers ? { workersKey: true } : {}),
    };
    const saved = yield* withRelay(writeWorkspaceHost(key, withKey)).pipe(Effect.result);
    if (saved._tag === "Failure") return notGiven(false, yield* takeBack(false));
    if (toServer) {
      const handed = yield* exec(gatewayKeyCommand(name, { key: made.key }), "2 minutes");
      if (handed === null || gatewayKeptOf(handed) !== "stored")
        // Whatever the workspace printed stays here: it was handed the key.
        return notGiven(false, yield* takeBack(false));
    }
    let next: WorkspaceHostRecord = withKey;
    let workersGot: WorkersKey = left;
    if (toWorkers) {
      const set = yield* exec(workersKeyCommand(name, made.key), "3 minutes");
      const answer = set === null ? null : credentialAnswerOf(set);
      if (answer?.kind === "state" && answer.state === "set") workersGot = "set";
      else {
        workersGot = "failed";
        yield* Effect.logInfo(
          "LibraOS Next: LibraOS Engine didn't take a workspace's workers key",
          {
            workspace: name,
            code: answer?.kind === "error" ? answer.error.code : "unanswered",
          },
        );
        // Without Engine's answer its workers may hold the key all the same.
        const unsure = set !== null && !engineAnswered(set);
        if (!toServer) {
          // Engine takes out a key it may have kept; one it can't stays for Disconnect to clear.
          const holds = unsure && !(yield* clearWorkersKey(name));
          return notGiven(false, yield* takeBack(holds));
        }
        if (!unsure) {
          next = { ...withKey, workersKey: record.workersKey === true };
          yield* write(next);
        }
      }
    }
    if (toServer) yield* bindInsideProofKey(name, record.consoleUrl, accessToken);
    // The server adds the Gateway agents as it starts, so one already running starts again.
    if (toServer) yield* exec(stopCommand(name), "1 minute");
    // The keys it replaced are out of use now; one Console doesn't confirm goes with the host.
    const named = next;
    // One the workers may still run on stays too.
    const inUse = record.workersKey === true && held === "unknown";
    for (const keyId of inUse ? [] : (named.oldGatewayKeyIds ?? []))
      if ((yield* revoke(keyId)) === "revoked") next = withoutGatewayKey(next, keyId);
    if (next !== named) yield* write(next);
    return { record: next, given: toServer, signedOut: false, workers: workersGot };
  });

  /** Engine puts the gateway's own key in for the workers where none works; true once it did. */
  const askEngineForKey = Effect.fn("AgentdWorkspaceSessions.askEngineForKey")(function* (
    name: string,
  ) {
    // As in `act`: a key made now would be of the account signed in before this one.
    if ((yield* libraosGateway.companyKeyLeaving) !== null) return false;
    const answer = yield* bridge
      .workspaceAction({ name, action: "renewKey" })
      .pipe(Effect.orElseSucceed(() => null));
    if (answer?.kind === "key") return answer.renewed;
    yield* Effect.logInfo("LibraOS Next: LibraOS Engine put no gateway key in a workspace", {
      workspace: name,
      code: answer?.kind === "error" ? answer.error.code : "unanswered",
    });
    return false;
  });

  /**
   * On the person's own gateway (core#2138) the server takes its models by Engine's key inside: no
   * LibraOS key. One an earlier build gave goes (server restarted, workers cleared, key revoked
   * with `accessToken`, else with the host); the person's own key stays, and so does one they set
   * for the workers since, which Engine keeps where it kept ours. `record`: as kept under `key`.
   */
  const useOwnGateway = Effect.fn("AgentdWorkspaceSessions.useOwnGateway")(function* (
    key: string,
    record: WorkspaceHostRecord,
    inside: InsideIdentity["gateway"],
    origin: string | null,
    accessToken: string | null,
  ) {
    const name = workspaceOfKey(key);
    if (inside === null) return { record, kept: { gateway: "old_server" } satisfies KeptKey };
    const marked = yield* exec(
      modelGatewayCommand(name, {
        origin,
        ...(record.workersKey === true
          ? { givenKeyHints: Object.values(record.gatewayKeyHints ?? {}) }
          : {}),
      }),
      "2 minutes",
    );
    const held = marked === null ? null : modelGatewayAnswerOf(marked);
    if (held === null) {
      yield* Effect.logInfo("LibraOS Next: a workspace's server didn't take its own gateway", {
        workspace: name,
      });
      return { record, kept: { gateway: "workspace", unmarked: true } satisfies KeptKey };
    }
    let next = record;
    // `none`: an earlier clear may have left Engine's settings naming the file it took out.
    const cleared =
      record.workersKey === true &&
      (held === "given" || held === "none") &&
      (yield* clearWorkersKey(name));
    // Engine saw that key as it opened or woke the workspace, so it put none of the gateway's in.
    if (cleared) yield* askEngineForKey(name);
    if (cleared || (record.workersKey === true && held === "other")) {
      const { workersKey: _gone, ...rest } = next;
      next = rest;
    }
    if (record.gatewayKeyId !== undefined) {
      const { gatewayKeyId: _replaced, ...rest } = withOldGatewayKey(next, record.gatewayKeyId);
      next = rest;
    }
    const restarted = inside === "handed";
    if (restarted) yield* exec(stopCommand(name), "1 minute");
    // Out of use once the server dropped it; one Console doesn't confirm goes with the host.
    if (accessToken !== null)
      for (const keyId of next.oldGatewayKeyIds ?? []) {
        const revoked = yield* withRelay(
          revokeWorkspaceGatewayKey({ consoleUrl: record.consoleUrl, accessToken, keyId }),
        ).pipe(Effect.orElseSucceed(() => "retry" as const));
        if (revoked === "revoked") next = withoutGatewayKey(next, keyId);
      }
    if (next !== record) yield* withRelay(writeWorkspaceHost(key, next)).pipe(Effect.ignore);
    let workers = yield* workersModel(name);
    // Also after an earlier move cleared the key and Engine couldn't be asked.
    if (workers === "missing" && !cleared && (yield* askEngineForKey(name)))
      workers = yield* workersModel(name);
    return {
      record: next,
      kept: {
        gateway: "workspace",
        restarted,
        workers: workers === "ready" ? "ready" : "unknown",
      } satisfies KeptKey,
    };
  });

  /**
   * A registered workspace whose server, or whose Engine's workers, have no key gets one with its
   * kept sign-in, never a new one: `present` when the server has a key (handed earlier, or the
   * person's own), `given` when it got one and is stopped to add the agents, else why not.
   */
  const keepGatewayKey = Effect.fn("AgentdWorkspaceSessions.keepGatewayKey")(function* (
    name: string,
    kept: WorkspaceHostRecord,
    inside: InsideIdentity["gateway"],
    ownGateway: Prepared["ownGateway"],
  ) {
    if (ownGateway !== null) {
      // A sign-in is asked for only to revoke a key an earlier build gave the workspace.
      const token =
        kept.gatewayKeyId === undefined && kept.oldGatewayKeyIds === undefined
          ? null
          : yield* withRelay(recordToken(name, kept)).pipe(Effect.orElseSucceed(() => null));
      const record = token !== null && typeof token === "object" ? token.record : kept;
      const accessToken = token !== null && typeof token === "object" ? token.token : null;
      const own: KeptKey = (yield* useOwnGateway(
        name,
        record,
        inside,
        ownGateway.origin,
        accessToken,
      )).kept;
      return own;
    }
    const oldServer: KeptKey = { gateway: "old_server" };
    if (inside === null) return oldServer;
    const workers = yield* workersModel(name);
    const serverHas = inside === "handed" || inside === "own";
    if (serverHas && workers !== "missing")
      return {
        gateway: "present",
        workers: workers === "ready" ? "ready" : "unknown",
      } satisfies KeptKey;
    const notMade = serverHas ? "present" : "refused";
    const give = Effect.fn("AgentdWorkspaceSessions.giveWithKeptSignIn")(function* (
      record: WorkspaceHostRecord,
    ) {
      const token = yield* withRelay(recordToken(name, record)).pipe(
        Effect.orElseSucceed(() => "unreachable" as const),
      );
      if (token === "expired")
        return { record, kept: { gateway: "signed_out", workers: "failed" } satisfies KeptKey };
      if (token === "unreachable")
        return { record, kept: { gateway: notMade, workers: "failed" } satisfies KeptKey };
      const gave = yield* giveGatewayKey(name, token.record, token.token, inside, workers);
      const gateway = gave.given ? "given" : gave.signedOut ? "signed_out" : notMade;
      return { record: token.record, kept: { gateway, workers: gave.workers } satisfies KeptKey };
    });
    const first = yield* give(kept);
    // Console can refuse a kept bearer before our expiry estimate: its refresh token is tried once.
    if (first.kept.gateway !== "signed_out" || first.record !== kept || kept.refreshToken === "")
      return first.kept;
    const stale = { ...kept, accessExpiresAt: 0 };
    yield* withRelay(writeWorkspaceHost(name, stale)).pipe(Effect.ignore);
    return (yield* give(stale)).kept;
  });

  const gatewayNotTaken = (name: string) =>
    machineError({
      code: "failed",
      message: `The LibraOS Next server in workspace ${name} couldn’t take its gateway’s models. Connect it again from Machines.`,
    });

  /**
   * A server from before core#2138 still running can't read which gateway it is on, so one with no
   * chat running gives way to this version. Asked before `prepare`, whose CLI replaces the running
   * server's own and can't open its database. Null for a workspace not on its own gateway.
   */
  const replaceForOwnGateway = Effect.fn("AgentdWorkspaceSessions.replaceForOwnGateway")(function* (
    name: string,
  ) {
    const listed = yield* bridge.workspaces().pipe(Effect.orElseSucceed(() => null));
    if (listed?.state !== "listed") return null;
    const entry = listed.workspaces.find((candidate) => candidate.name === name);
    // `prepare` says why a workspace that isn't running can't be reached.
    if (entry?.state !== "running" || (entry.ownGateway ?? null) === null) return null;
    return yield* replaceOlder(name);
  });

  const wasUpdated = (replaced: AgentdWorkspaceMachine | null) =>
    replaced?.kind === "update" && replaced.server === "updated";
  /** An older server runs on, with its own CLI: a chat runs there, or its update failed lately. */
  const olderStays = (name: string, replaced: AgentdWorkspaceMachine | null) =>
    Effect.map(
      Clock.currentTimeMillis,
      (now) =>
        replaced?.kind === "update" &&
        (replaced.server === "busy" ||
          (replaced.server === "kept" && (failedUpdates.get(name) ?? 0) > now)),
    );

  // This computer's own identity: a copied workspace may report it as its own.
  const ownHostKey = Effect.promise(() =>
    readHostPublicKey(serverConfig.stateDir).catch(() => null),
  );

  /** Whether the inside server is the one this computer kept a registration of this account for. */
  const sameWorkspace = (
    kept: WorkspaceHostRecord | null,
    account: { readonly email: string; readonly tenantId: string },
    prepared: InsideIdentity,
  ): kept is WorkspaceHostRecord & { readonly hostKey: string } =>
    kept !== null &&
    kept.revoke === "none" &&
    kept.accountEmail === account.email.toLowerCase() &&
    kept.tenantId === account.tenantId &&
    kept.consoleUrl === consoleUrl &&
    kept.hostId !== "" &&
    prepared.environmentId === kept.environmentId &&
    prepared.hostKey === kept.hostKey;

  /** Whether the inside server still holds the registration this computer kept for it. */
  const sameRegistration = (
    kept: WorkspaceHostRecord | null,
    account: { readonly email: string; readonly tenantId: string },
    prepared: InsideIdentity,
  ): kept is WorkspaceHostRecord & { readonly hostKey: string } =>
    sameWorkspace(kept, account, prepared) &&
    prepared.relay &&
    prepared.hostId === kept.hostId &&
    prepared.relayUrl === consoleUrl;

  /**
   * A new registration was begun for this one and didn't come into use. The server inside can hold
   * that one's host, which was revoked, so what it holds says nothing of the kept one.
   */
  const replacementCutShort = (
    kept: WorkspaceHostRecord | null,
    account: { readonly email: string; readonly tenantId: string },
    prepared: InsideIdentity,
  ) => kept?.dropped === true && sameWorkspace(kept, account, prepared);

  /** Whether the kept registration is one LibraOS no longer has; false while it can't say. */
  const isDropped = (
    name: string,
    kept: WorkspaceHostRecord,
    account: { readonly email: string; readonly tenantId: string },
  ) =>
    kept.dropped === true
      ? Effect.succeed(true)
      : withRelay(registrationDropped(name, kept, account)).pipe(Effect.orElseSucceed(() => false));

  /**
   * After a wake, with the lock held: starts the server inside again when it still holds the
   * registration this computer kept, so its relay host comes back. Anything else starts nothing.
   * Answers only for a workspace registered again, and for a server that didn't take the
   * workspace's own gateway: it isn't started, as its chats would go by the route it had before.
   */
  const relaunchAfterWake = Effect.fn("AgentdWorkspaceSessions.relaunchAfterWake")(function* (
    name: string,
  ) {
    const kept = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.orElseSucceed(() => null));
    if (kept === null || kept.revoke !== "none") return null;
    const account = yield* signedInAccount;
    if (account === null) return null;
    if (!connectedBy(kept, account)) return null;
    // A wake tries a failed update again, as Connect does.
    failedUpdates.delete(name);
    const replaced = yield* replaceForOwnGateway(name);
    if (yield* olderStays(name, replaced)) return null;
    // The update started what it could; another launch could end a database upgrade midway.
    if (failedUpdates.get(name) === Infinity) return null;
    let version = release;
    let prepared = replaced?.kind === "error" ? replaced : yield* prepare(name);
    if ("kind" in prepared) {
      // This app's version can't be installed: the one there before runs again (core#2177).
      const asked = yield* exec(installedCommand(name), "1 minute");
      const installed = asked === null ? null : installedOf(asked);
      if (installed === null) return null;
      // It is installed, but couldn't say whether a chat runs on an older server there.
      if (replaced?.kind === "error" && installed.archiveVersion === release.archiveVersion)
        return null;
      version = installed;
      prepared = yield* prepare(name, version);
    }
    if ("kind" in prepared) return null;
    const same = sameRegistration(kept, account, prepared);
    if (!same && !replacementCutShort(kept, account, prepared)) return null;
    // Registered again as it wakes, where that takes no browser; else the next Connect asks.
    if (version === release && (yield* isDropped(name, kept, account))) {
      const minted = yield* mintedSignIn(name, kept.consoleUrl, account, prepared, null);
      if (minted !== null) {
        const again = yield* register(name, kept.consoleUrl, minted, prepared, "", true);
        // What it couldn't do, the next Connect tries again and says.
        return again.kind === "connected" ? again : null;
      }
    }
    if (!same) return null;
    const reached: KeptKey = yield* keepGatewayKey(
      name,
      kept,
      prepared.gateway,
      prepared.ownGateway,
    );
    if (reached.unmarked === true) return gatewayNotTaken(name);
    // The update started it already.
    if (!wasUpdated(replaced) || reached.restarted === true) yield* launchInside(name, version);
    return null;
  });

  /**
   * The app reached the workspace's server and it lacks the LibraOS Gateway: it gets its key with
   * the sign-in this computer kept, as on Wake, and starts again with the agents. Never a new
   * sign-in: one only Connect asks for answers `sign_in_needed`, saying why.
   */
  const gateway = Effect.fn("AgentdWorkspaceSessions.gateway")(function* (name: string) {
    const kept = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (kept._tag === "Failure") return relayFailure(kept.failure);
    const account = yield* signedInAccount;
    if (account === null) return notSignedIn;
    const signInNeeded = machineError({
      code: "sign_in_needed",
      message: `Workspace ${name} was connected without a LibraOS sign-in this computer still holds, so it can’t get its LibraOS key from here. Connect it again and approve its sign-in in your browser.`,
    });
    if (kept.success === null || !connectedBy(kept.success, account)) return signInNeeded;
    const replaced = yield* replaceForOwnGateway(name);
    if (replaced?.kind === "error") return replaced;
    // The older server stays, and so does its own CLI: it takes the gateway once it is replaced.
    if (yield* olderStays(name, replaced))
      return {
        kind: "gateway",
        name,
        gateway: "workspace",
        workers: (yield* workersModel(name)) === "ready" ? "ready" : "unknown",
        restarted: false,
      } satisfies AgentdWorkspaceMachine;
    const prepared = yield* prepare(name);
    if ("kind" in prepared) return prepared;
    if (!sameRegistration(kept.success, account, prepared)) return signInNeeded;
    const reached: KeptKey = yield* keepGatewayKey(
      name,
      kept.success,
      prepared.gateway,
      prepared.ownGateway,
    );
    const { gateway: outcome, workers, unmarked } = reached;
    if (unmarked === true) return gatewayNotTaken(name);
    if (outcome === "signed_out")
      return machineError({
        code: "sign_in_needed",
        message: `Workspace ${name}’s LibraOS sign-in on this computer ran out, so it can’t get its LibraOS key from here. Disconnect it on Machines, then connect it again and approve its sign-in in your browser.`,
      });
    if (outcome === "given" || reached.restarted === true) {
      const failure = yield* launchInside(name);
      if (failure !== null) return failure;
    }
    const restarted = wasUpdated(replaced) ? true : reached.restarted;
    return {
      kind: "gateway",
      name,
      gateway: outcome,
      ...(workers === undefined ? {} : { workers }),
      ...(restarted === undefined ? {} : { restarted }),
    } satisfies AgentdWorkspaceMachine;
  });

  const notConnected = (name: string) =>
    machineError({
      code: "not_found",
      message: `Workspace ${name} isn’t connected on this computer. Connect it, then try again.`,
    });

  /**
   * Links this computer's server to a workspace it connected, for a chat that moves there. Only
   * one of the account signed in here, and the answer names nothing it was linked with.
   */
  const link = Effect.fn("AgentdWorkspaceSessions.link")(function* (name: string) {
    const read = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (read._tag === "Failure") return relayFailure(read.failure);
    const account = yield* signedInAccount;
    if (account === null) return notSignedIn;
    const kept = read.success;
    if (
      peerLink === null ||
      kept?.revoke !== "none" ||
      kept.hostKey === undefined ||
      kept.accountEmail !== account.email.toLowerCase() ||
      kept.tenantId !== account.tenantId
    )
      return notConnected(name);
    const { environmentId, hostId, hostKey, consoleUrl } = kept;
    const linked = yield* peerLink
      .ensure(
        { name, environmentId, hostId, account: WorkspacePeerLink.accountIdOf(account) },
        pairing(name, { environmentId, hostId, hostKey, consoleUrl }),
      )
      .pipe(Effect.result);
    if (linked._tag === "Success")
      return { kind: "linked", name, environmentId } satisfies AgentdWorkspaceMachine;
    const failure = linked.failure;
    if ("kind" in failure) return failure;
    if (failure._tag === "PeerLinkError")
      return machineError({
        code: "failed",
        message: failure.message,
      });
    switch (failure.reason) {
      case "device-limit":
        return machineError({
          code: "too_many_devices",
          message: `Workspace ${name} already has as many devices as your LibraOS plan allows, so nothing was moved. Remove a device you no longer use, then try again.`,
        });
      case "not-allowed":
        return machineError({
          code: "remote_not_in_plan",
          message:
            "Remote access isn’t included in your LibraOS plan, so this chat can’t move to a workspace. Ask your admin to turn it on.",
        });
      case "storage":
        return machineError({
          code: "failed",
          message: "This computer couldn’t save what it needs to reach the workspace. Try again.",
        });
      case "refused":
      case "unreachable":
        return machineError({
          code: "unreachable",
          message: `Workspace ${name} didn’t answer this computer. Try again in a moment.`,
        });
    }
  });

  /**
   * With the lock held: starts this app's own version in a connected workspace whose server is
   * older (core#2177). Its registration, link and chats stay. With a chat running there, or the
   * version not installable, that server stays; one that didn't start gives way to it again.
   */
  const replaceOlder = Effect.fn("AgentdWorkspaceSessions.replaceOlder")(function* (name: string) {
    const answer = (server: "updated" | "current" | "busy" | "kept") =>
      ({ kind: "update", name, server }) satisfies AgentdWorkspaceMachine;
    const now = yield* Clock.currentTimeMillis;
    if ((failedUpdates.get(name) ?? 0) > now) return answer("kept");
    const command = yield* Effect.try({
      try: () => stopForUpdateCommand(name, release),
      catch: () => "no release" as const,
    }).pipe(Effect.option);
    if (command._tag === "None") return noRelease();
    const asked = yield* exec(command.value, "15 minutes");
    if (asked === null) return machineError(engineMissing());
    const state = updateStateOf(asked);
    if (state === null) {
      failedUpdates.set(name, now + UPDATE_RETRY_MS);
      return machineError(execFailureOf(name, "launch", asked));
    }
    if (state.update !== "ready") return answer(state.update === "unknown" ? "kept" : state.update);
    // The stop script waits two seconds, and a server can take longer to close.
    let stopped = stoppedOf(asked);
    for (let tries = 0; !stopped && tries < 5; tries++) {
      const again = yield* exec(stopCommand(name), "1 minute");
      stopped = again !== null && stoppedOf(again);
    }
    const launched = yield* exec(launchCommand(name, release), "15 minutes");
    if (launched === null) return machineError(engineMissing());
    if (launchedPortOf(launched) !== null) return answer("updated");
    failedUpdates.set(name, Infinity);
    if (!stillUpgrading(launched)) yield* launchInside(name, installedRelease(state.from));
    return machineError(execFailureOf(name, "launch", launched));
  }, Effect.uninterruptible);

  const connectedBy = (
    kept: WorkspaceHostRecord | null,
    account: { readonly email: string; readonly tenantId: string },
  ) =>
    kept?.revoke === "none" &&
    kept.accountEmail === account.email.toLowerCase() &&
    kept.tenantId === account.tenantId;

  /** Before a chat goes to a connected workspace: what became of an older server there. */
  const update = Effect.fn("AgentdWorkspaceSessions.update")(function* (name: string) {
    const read = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (read._tag === "Failure") return relayFailure(read.failure);
    const account = yield* signedInAccount;
    if (account === null) return notSignedIn;
    return connectedBy(read.success, account) ? yield* replaceOlder(name) : notConnected(name);
  });

  const connect = Effect.fn("AgentdWorkspaceSessions.connect")(function* (
    name: string,
    sessionId: string,
  ) {
    const read = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (read._tag === "Failure") return relayFailure(read.failure);
    const kept = read.success;
    if (kept !== null && kept.revoke === "pending")
      return machineError({
        code: "failed",
        message: `Workspace ${name} is still being disconnected. Wait until it is, then connect again.`,
      });
    keysLeft.delete(name);
    failedUpdates.delete(name);
    const account = yield* signedInAccount;
    if (account === null) return notSignedIn;
    // Before this version's CLI opens the database, which it can't migrate under an older server.
    const replaced = yield* replaceForOwnGateway(name);
    if (replaced?.kind === "error") return replaced;
    if (yield* olderStays(name, replaced)) {
      const { hostKey } = kept ?? {};
      // Connected already: its running server pairs with its own CLI, and is replaced later.
      if (connectedBy(kept, account) && kept?.consoleUrl === consoleUrl && hostKey !== undefined) {
        const paired = yield* pair(name, { ...kept, hostKey });
        if (paired.kind === "connected" || !(yield* isDropped(name, kept, account))) return paired;
      }
      return machineError({
        code: "failed",
        message: `A chat is running in workspace ${name} on an older LibraOS Next, so nothing was changed there. Connect again once it ends.`,
      });
    }
    if (replaced === null && connectedBy(kept, account)) yield* replaceOlder(name);
    const prepared = yield* prepare(name);
    if ("kind" in prepared) return prepared;
    // Reuse the registration only while this computer is signed in to the account that made it.
    const cutShort = replacementCutShort(kept, account, prepared);
    const same = sameRegistration(kept, account, prepared);
    if (same && !cutShort) {
      const reached: KeptKey = yield* keepGatewayKey(
        name,
        kept,
        prepared.gateway,
        prepared.ownGateway,
      );
      if (reached.unmarked === true) return gatewayNotTaken(name);
      const failure = yield* launchInside(name);
      if (failure !== null) return failure;
      const paired = yield* pair(name, kept);
      // One LibraOS dropped gives no pairing link again: the workspace is registered anew.
      if (paired.kind === "connected" || !(yield* isDropped(name, kept, account))) return paired;
    }
    if (consoleUrl === null)
      return machineError({
        code: "failed",
        message: "This LibraOS Next can’t reach LibraOS, so it can’t connect a workspace.",
      });
    const dropped = same || cutShort;
    const minted = yield* mintedSignIn(name, consoleUrl, account, prepared, dropped ? null : kept);
    if (minted !== null) {
      // A code still waiting for this workspace is stale now: its approval is signed out.
      signIns.delete(name);
      return yield* register(name, consoleUrl, minted, prepared, "", dropped);
    }
    const started = yield* withRelay(startWorkspaceSignIn(consoleUrl)).pipe(Effect.result);
    if (started._tag === "Failure") return relayFailure(started.failure);
    const { code, expiresAt } = started.success;
    signIns.set(name, {
      code,
      expiresAt,
      identity: prepared,
      accountEmail: account.email,
      tenantId: account.tenantId,
      sessionId,
      dropped,
    });
    return {
      kind: "signIn",
      name,
      userCode: code.userCode,
      verificationUriComplete: code.verificationUriComplete,
      expiresAt,
    } satisfies AgentdWorkspaceMachine;
  });

  /** The workspace's identity when no computer on the account (this one included) has it. */
  const uniqueIdentity = Effect.fn("AgentdWorkspaceSessions.uniqueIdentity")(function* (
    name: string,
    identity: InsideIdentity,
    listed: ReadonlySet<string>,
  ) {
    const here = yield* ownEnvironmentId;
    const ownKey = yield* ownHostKey;
    const taken = (candidate: InsideIdentity) =>
      listed.has(candidate.environmentId) ||
      candidate.environmentId === here ||
      candidate.hostKey === ownKey;
    if (!taken(identity)) return identity;
    const renewed = yield* renewInside(name);
    return renewed === null || taken(renewed) ? null : renewed;
  });

  const signedOutNow = (consoleUrl: string, accessToken: string) =>
    withRelay(signOutWorkspaceSignIn(consoleUrl, accessToken)).pipe(Effect.asVoid);

  /**
   * Whether the workspace is on the company gateway the account's models run on (core#2156). Only
   * then may its name go to LibraOS: anything unread or unnamed is a no.
   */
  const onCompanyGateway = Effect.fn("AgentdWorkspaceSessions.onCompanyGateway")(function* (
    name: string,
    ownGateway: Prepared["ownGateway"],
  ) {
    if (ownGateway === null) return false;
    const credits = yield* libraosGateway.credits.pipe(Effect.orElseSucceed(() => null));
    const company = gatewayOriginOf(credits?.gateway?.url ?? "");
    if (company === null) return false;
    if (ownGateway.origin !== null) return ownGateway.origin === company;
    // Engine leaves out the origin of a workspace on the gateway set now.
    const defaults = yield* bridge.workspaceDefaults().pipe(Effect.orElseSucceed(() => null));
    if (
      defaults?.state !== "read" ||
      defaults.provider !== "gateway" ||
      gatewayOriginOf(defaults.gateway ?? "") !== company
    )
      return false;
    // Installing the server can take minutes: another gateway set since is not this workspace's.
    const listed = yield* bridge.workspaces().pipe(Effect.orElseSucceed(() => null));
    return (
      listed?.state === "listed" &&
      listed.workspaces.some(
        (entry) =>
          entry.name === name && entry.state === "running" && entry.ownGateway?.origin === null,
      )
    );
  });

  /**
   * The workspace's own sign-in, minted from this computer's with no browser (libraos/cloud#896).
   * Null when the device code is to follow, as before: the workspace has no Console id and isn't on
   * the account's company gateway, this computer's sign-in isn't kept (made before this build), or
   * LibraOS can't or won't mint one.
   */
  const mintedSignIn = Effect.fn("AgentdWorkspaceSessions.mintedSignIn")(function* (
    name: string,
    consoleUrl: string,
    account: { readonly email: string; readonly tenantId: string },
    { consoleId, ownGateway }: Prepared,
    kept: WorkspaceHostRecord | null,
  ) {
    if (consoleId === null) {
      if (!(yield* onCompanyGateway(name, ownGateway))) return null;
      // LibraOS signs out the one it minted for this name before. That one's token, renewed while it
      // can be, still lets `register` confirm its host is gone.
      if (kept !== null) yield* withRelay(recordToken(name, kept)).pipe(Effect.ignore);
    }
    const target =
      consoleId === null
        ? { audience: `gateway:${name}`, workspaceId: `gw:${name}` }
        : { audience: consoleId, workspaceId: consoleId };
    let refused: string | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const own: OwnSignIn | null = yield* withRelay(ownSignInToken(consoleUrl, account, refused));
      if (own === null) return null;
      const exchanged = yield* withRelay(
        exchangeWorkspaceSignIn({ consoleUrl, subjectToken: own.token, ...target, name }),
      );
      if (exchanged.kind === "declined") {
        // Console can refuse a kept token before its recorded expiry: once more with a fresh one.
        if (exchanged.reason === "subject_refused" && !own.traded) {
          refused = own.token;
          continue;
        }
        yield* Effect.logInfo("LibraOS Next: a workspace's sign-in asks for a browser approval", {
          workspace: name,
          reason: exchanged.reason,
          status: exchanged.status,
        });
        return null;
      }
      const token = exchanged.signIn;
      const here = yield* signedInAccount;
      // As after an approval: this computer's account, still signed in, and a way to sign it out.
      if (
        here === null ||
        here.tenantId !== account.tenantId ||
        here.email.toLowerCase() !== account.email.toLowerCase() ||
        token.email.toLowerCase() !== here.email.toLowerCase() ||
        token.tenantId !== here.tenantId ||
        token.refreshToken === ""
      ) {
        yield* signedOutNow(consoleUrl, token.accessToken);
        return null;
      }
      return token;
    }
    return null;
  });

  /** After the approval: register the workspace, hand its host token in, and pair through it. */
  const finish = Effect.fn("AgentdWorkspaceSessions.finish")(function* (
    name: string,
    sessionId: string,
  ) {
    const waiting = signIns.get(name);
    if (waiting === undefined || waiting.sessionId !== sessionId || consoleUrl === null)
      return machineError({
        code: "failed",
        message: `No sign-in waits for workspace ${name}. Connect again.`,
      });
    const approved = yield* withRelay(
      awaitWorkspaceSignIn(consoleUrl, waiting.code, waiting.expiresAt),
    ).pipe(Effect.result);
    if (approved._tag === "Failure") {
      if (signIns.get(name) === waiting) signIns.delete(name);
      return relayFailure(approved.failure);
    }
    const token = approved.success;
    return yield* lockOf(name)(
      Effect.gen(function* () {
        // Disconnect (or a new Connect) came while the browser was open: this sign-in is stale.
        if (signIns.get(name) !== waiting) {
          yield* signedOutNow(consoleUrl, token.accessToken);
          return machineError({
            code: "failed",
            message: `Workspace ${name} was disconnected while its sign-in waited. Connect again.`,
          });
        }
        signIns.delete(name);
        const here = yield* signedInAccount;
        if (
          here === null ||
          here.tenantId !== waiting.tenantId ||
          here.email.toLowerCase() !== waiting.accountEmail.toLowerCase()
        ) {
          yield* signedOutNow(consoleUrl, token.accessToken);
          return notSignedIn;
        }
        if (
          token.email.toLowerCase() !== here.email.toLowerCase() ||
          token.tenantId !== here.tenantId
        ) {
          yield* signedOutNow(consoleUrl, token.accessToken);
          return machineError({
            code: "sign_in_needed",
            message: `The browser approved the workspace’s sign-in with a different LibraOS account. Select the same account as this computer (${here.email}) in the browser, then connect again.`,
          });
        }
        // Without a refresh token this computer couldn't revoke the host once the token expires.
        if (token.refreshToken === "") {
          yield* signedOutNow(consoleUrl, token.accessToken);
          return machineError({
            code: "failed",
            message:
              "LibraOS didn’t give the workspace’s sign-in a way to sign out later. Connect again.",
          });
        }
        return yield* register(
          name,
          consoleUrl,
          token,
          waiting.identity,
          waiting.code.deviceCode,
          waiting.dropped,
        );
      }),
    );
  });

  /**
   * `dropped`: LibraOS no longer has the registration kept here, so nothing is left to revoke. Its
   * record then stays until the new one is in use, which has a record under a key of its own till
   * then: what fails or is cut short revokes that one alone. The app drops the address of a host
   * revoked under the workspace's own name, and with the last one the unsent text of its chats.
   */
  const register = Effect.fn("AgentdWorkspaceSessions.register")(function* (
    name: string,
    consoleUrl: string,
    token: WorkspaceSignIn,
    prepared: Prepared,
    pollingCode: string,
    dropped: boolean,
  ) {
    const key = dropped ? retiredKey(name, NodeCrypto.randomUUID()) : name;
    return yield* registerAs(key, consoleUrl, token, prepared, pollingCode, dropped).pipe(
      Effect.onInterrupt(() => retryLater(key, null)),
    );
  });

  /** `key`: where the new registration's record is until it is in use. */
  const registerAs = Effect.fn("AgentdWorkspaceSessions.registerAs")(function* (
    key: string,
    consoleUrl: string,
    token: WorkspaceSignIn,
    prepared: Prepared,
    pollingCode: string,
    dropped: boolean,
  ) {
    const name = workspaceOfKey(key);
    const read = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (read._tag === "Failure") {
      yield* signedOutNow(consoleUrl, token.accessToken);
      return relayFailure(read.failure);
    }
    let before = read.success;
    /** The dropped registration, kept under the workspace's name until the new one is in use. */
    let replaced: WorkspaceHostRecord | null = null;
    if (before !== null && before.revoke !== "stuck" && !dropped) {
      const revoked = yield* startRevoke(name, before);
      if (revoked.kind !== "revoked") {
        yield* signedOutNow(consoleUrl, token.accessToken);
        return machineError({
          code: revoked.kind === "stuck" ? "revoke_stuck" : "failed",
          message: `LibraOS hasn’t confirmed removal of the previous connection for workspace ${name}. Finish Disconnect, then connect again.`,
        });
      }
      before = null;
    }
    // The Console replaces a computer registered with the same environment id: a workspace whose
    // home was copied from this computer (or another) gets its own id and keys first.
    const listed = yield* withRelay(accountComputers(consoleUrl, token.accessToken));
    if (listed === null || listed === "signed-out") {
      yield* signedOutNow(consoleUrl, token.accessToken);
      return machineError({
        code: "unreachable",
        message:
          "Couldn’t read your computers from LibraOS, so nothing was registered. Connect again.",
      });
    }
    if (before !== null) {
      // Only its own account's list can show that a stuck or dropped host is gone.
      const ownAccount =
        before.consoleUrl === consoleUrl &&
        before.accountEmail === token.email.toLowerCase() &&
        before.tenantId === token.tenantId;
      // An older build kept no account, so a listed host may be this account's.
      const maybeOwn = ownAccount || !before.accountEmail || !before.tenantId;
      if (maybeOwn && listed.has(before.environmentId)) {
        yield* signedOutNow(consoleUrl, token.accessToken);
        return machineError({
          code: "revoke_stuck",
          message: `Workspace ${name} is still on your LibraOS account from before. Remove “Workspace ${name}” on My computers, then connect again.`,
        });
      }
      // The next try knows a dropped one by this, whatever host the server inside holds by then.
      const marked = { ...before, dropped: true };
      // Its saved route goes, unless it was dropped: the workspace is about to serve a new host. A
      // host that may still be listed elsewhere keeps its record under a retired key, so Machines
      // names it.
      const settled = yield* withRelay(
        Effect.gen(function* () {
          if (dropped) return yield* writeWorkspaceHost(name, marked);
          yield* updateConfirmedRoutes({ add: relayRoutesOf(before) });
          if (ownAccount) {
            // The new registration's record replaces this one, and with it the keys it names.
            yield* updateGatewayKeysLeft({ add: gatewayKeysLeftOf(name, before) });
            return;
          }
          yield* writeWorkspaceHost(retiredKey(name, NodeCrypto.randomUUID()), before);
          yield* removeWorkspaceHost(name);
        }),
      ).pipe(Effect.uninterruptible, Effect.result);
      if (settled._tag === "Failure") {
        yield* signedOutNow(consoleUrl, token.accessToken);
        return relayFailure(settled.failure);
      }
      if (dropped) {
        // The host can have been removed on My computers alone: its sign-in ends too.
        const old = yield* withRelay(recordToken(name, marked)).pipe(
          Effect.orElseSucceed(() => "unreachable" as const),
        );
        if (typeof old === "object") yield* signedOutNow(before.consoleUrl, old.token);
        replaced = typeof old === "object" ? old.record : marked;
      }
    }
    let identity = yield* uniqueIdentity(name, prepared, listed);
    // The keys a dropped one names go on in the new record, whose sign-in can revoke them.
    const { replacedHostIds: _hosts, dropped: _dropped, ...goesOn } = replaced ?? {};
    // A restart before adoption finishes should revoke this registration.
    const record: WorkspaceHostRecord = {
      ...goesOn,
      consoleUrl,
      accountEmail: token.email.toLowerCase(),
      tenantId: token.tenantId,
      hostId: "",
      environmentId: identity?.environmentId ?? "",
      refreshToken: token.refreshToken,
      accessToken: token.accessToken,
      accessExpiresAt: token.accessExpiresAt,
      revoke: "pending",
    };
    const kept = yield* withRelay(writeWorkspaceHost(key, record)).pipe(Effect.result);
    if (kept._tag === "Failure") {
      yield* signedOutNow(consoleUrl, token.accessToken);
      return relayFailure(kept.failure);
    }
    // From here a failure leaves the record and revokes through it, with retries.
    let current = record;
    const giveUp = Effect.fnUntraced(function* (answer: AgentdWorkspaceMachine) {
      // The workers may hold the key just given: its hint tells it from one the person sets.
      if (replaced !== null && current.workersKey === true) {
        const { gatewayKeyHints } = current;
        const hints = gatewayKeyHints === undefined ? {} : { gatewayKeyHints };
        yield* withRelay(
          writeWorkspaceHost(name, { ...replaced, workersKey: true, ...hints }),
        ).pipe(Effect.ignore);
      }
      yield* startRevoke(key, current);
      return answer;
    });
    if (identity === null)
      return yield* giveUp(
        machineError({
          code: "failed",
          message: `The server in workspace ${name} has another computer’s identity, and couldn’t be given its own. Connect again.`,
        }),
      );
    let host: Registration = { kind: "unclear" };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      host = yield* withRelay(
        registerWorkspaceHost({
          consoleUrl,
          accessToken: token.accessToken,
          refreshToken: token.refreshToken,
          pollingCode,
          name,
          identity,
        }),
      );
      if (host.kind !== "in_use" || attempt === 1) break;
      // Another sign-in's computer has this id (libraos/cloud#858): a new one, once.
      const renewed = yield* renewInside(name);
      if (renewed !== null && replaced !== null) {
        // Another environment from here on. The one the app has saved stays there as it is: with
        // its record gone, nothing takes it for a workspace moved to a new host.
        yield* withRelay(removeWorkspaceHost(name)).pipe(Effect.ignore);
        replaced = null;
      }
      const again = yield* withRelay(accountComputers(consoleUrl, token.accessToken));
      if (renewed === null || again === null || again === "signed-out") break;
      const unique = yield* uniqueIdentity(name, renewed, again);
      if (unique === null) break;
      const updated = { ...current, environmentId: unique.environmentId };
      const saved = yield* withRelay(writeWorkspaceHost(key, updated)).pipe(Effect.result);
      if (saved._tag === "Failure") return yield* giveUp(relayFailure(saved.failure));
      identity = unique;
      current = updated;
    }
    switch (host.kind) {
      case "registered":
        break;
      case "in_use":
        return yield* giveUp(
          machineError({
            code: "failed",
            message:
              host.computer === null
                ? `Workspace ${name} names the same machine as another computer on your LibraOS account, so it wasn’t added. Check My computers, then connect again.`
                : `Workspace ${name} names the same machine as “${host.computer}” on your LibraOS account, so it wasn’t added. Check “${host.computer}” on My computers, then connect again.`,
          }),
        );
      case "too_many":
        return yield* giveUp(
          machineError({
            code: "too_many_computers",
            message: `Your LibraOS plan’s computers are all in use, so workspace ${name} wasn’t added. Remove one on My computers, then connect again.`,
          }),
        );
      case "not_allowed":
        return yield* giveUp(
          machineError({
            code: "failed",
            message:
              "Remote access isn’t included in your LibraOS plan, so workspace " +
              name +
              " wasn’t added. Choose a plan that includes it on Plans.",
          }),
        );
      case "signed_out":
        return yield* giveUp(
          machineError({
            code: "failed",
            message: `The workspace’s LibraOS sign-in ended before it was added. Connect again.`,
          }),
        );
      case "refused":
        return yield* giveUp(
          machineError({
            code: "failed",
            message: `LibraOS didn’t add workspace ${name}. Connect again.`,
          }),
        );
      case "unclear":
        return yield* giveUp(
          machineError({
            code: "unreachable",
            message: `LibraOS didn’t answer whether it added workspace ${name}; it is being removed again. Connect again in a minute.`,
          }),
        );
    }
    const registered = { ...current, hostId: host.hostId, hostKey: identity.hostKey };
    const saved = yield* withRelay(writeWorkspaceHost(key, registered)).pipe(Effect.result);
    if (saved._tag === "Failure") return yield* giveUp(relayFailure(saved.failure));
    current = registered;
    const adopted = yield* exec(
      adoptCommand(name, { consoleUrl, hostId: host.hostId, hostToken: host.hostToken }),
      "2 minutes",
    );
    if (adopted === null || !adoptedOf(adopted)) {
      // Nothing inside holds the host: revoke it rather than leave one nobody can use. Whatever the
      // workspace printed, none of it reaches an answer: it was handed the token.
      return yield* giveUp(
        adopted === null
          ? machineError(engineMissing())
          : machineError(execFailureOf(name, "relay", adopted)),
      );
    }
    if (prepared.ownGateway !== null) {
      const own = yield* useOwnGateway(
        key,
        current,
        identity.gateway,
        prepared.ownGateway.origin,
        token.accessToken,
      );
      current = own.record;
      const reached: KeptKey = own.kept;
      if (reached.unmarked === true) return yield* giveUp(gatewayNotTaken(name));
    } else {
      // LibraOS revoked the key a dropped registration's sign-in made with it: it is made anew.
      const inside = dropped && identity.gateway === "handed" ? "none" : identity.gateway;
      const workers = inside === null ? "unknown" : yield* workersModel(name);
      current = (yield* giveGatewayKey(key, current, token.accessToken, inside, workers)).record;
    }
    const launchFailure = yield* launchInside(name);
    if (launchFailure !== null) return yield* giveUp(launchFailure);
    const inUse: WorkspaceHostRecord = {
      ...current,
      revoke: "none",
      ...(replaced === null
        ? null
        : { replacedHostIds: [...(replaced.replacedHostIds ?? []), replaced.hostId] }),
    };
    // This server's own link, which folder copies go by, is to the host before this one. Without it
    // the next copy makes one to the new host; with it, each would find nobody there.
    if (replaced !== null && peerLink !== null) yield* peerLink.drop(inUse.environmentId);
    // In use under the workspace's name first: a restart in between drops the copy.
    const keptHost = yield* withRelay(
      writeWorkspaceHost(name, inUse).pipe(
        Effect.andThen(key === name ? Effect.void : removeWorkspaceHost(key).pipe(Effect.ignore)),
      ),
    ).pipe(Effect.uninterruptible, Effect.result);
    if (keptHost._tag === "Failure") return yield* giveUp(relayFailure(keptHost.failure));
    return yield* pair(name, { ...inUse, hostKey: identity.hostKey });
  });

  /** One try with the workspace's lock held: the record goes once LibraOS confirms. */
  const revokeHeld = Effect.fn("AgentdWorkspaceSessions.revokeHeld")(function* (
    name: string,
    record: WorkspaceHostRecord,
  ) {
    const marked = { ...record, revoke: "pending" as const };
    if (record.revoke !== "pending") {
      const saved = yield* withRelay(writeWorkspaceHost(name, marked)).pipe(Effect.result);
      if (saved._tag === "Failure") return { kind: "unreadable" } as const;
    }
    const attempt = yield* withRelay(revokeAttempt(name, marked)).pipe(
      Effect.orElseSucceed((): RevokeAttempt => ({ kind: "retry", afterSeconds: 0 })),
    );
    // Said on the workspace's row, so only for a disconnected workspace, not a removed one.
    if (workspaceOfKey(name) === name && attempt.kind !== "stuck") {
      const keyLeft = attempt.keysLeft?.[0]?.keyName;
      if (keyLeft !== undefined) keysLeft.set(name, keyLeft);
      else if (attempt.kind === "revoked") keysLeft.delete(name);
    }
    if (attempt.kind === "revoked" || attempt.kind === "stuck") {
      // The saved route goes once confirmed, also when no window is open to see it: kept first.
      const route = attempt.kind === "revoked" ? relayRoutesOf(record) : [];
      // So do the keys LibraOS refused: the record that names them goes with the host.
      const saved = yield* (
        attempt.kind === "revoked"
          ? withRelay(
              updateConfirmedRoutes({ add: route }).pipe(
                Effect.andThen(updateGatewayKeysLeft({ add: attempt.keysLeft ?? [] })),
                Effect.andThen(removeWorkspaceHost(name)),
              ),
            )
          : withRelay(writeWorkspaceHost(name, { ...attempt.record, revoke: "stuck" }))
      ).pipe(Effect.result);
      if (saved._tag === "Failure") return { kind: "retry", afterSeconds: 0 } as const;
    }
    return attempt;
  });

  /**
   * Retries a revocation until LibraOS confirms it, with a capped backoff; one per workspace.
   * `after`: seconds to wait first, when a try just failed.
   */
  const revokeLoop = Effect.fn("AgentdWorkspaceSessions.revokeLoop")(function* (
    name: string,
    after: number | null,
  ) {
    let delay = 2;
    let wait = after;
    while (true) {
      if (wait !== null) {
        yield* Effect.sleep(Duration.seconds(Math.max(wait, delay)));
        delay = Math.min(delay * 2, 300);
      }
      const step = yield* lockOf(name)(
        Effect.gen(function* () {
          const record = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.option);
          // Unreadable: try again later; never taken for "nothing to revoke".
          if (Option.isNone(record)) return { kind: "retry", afterSeconds: 0 } as const;
          if (record.value === null || record.value.revoke !== "pending")
            return { kind: "done" } as const;
          return yield* revokeHeld(name, record.value);
        }),
      );
      if (step.kind !== "retry") return;
      wait = step.afterSeconds;
    }
  });

  const retryLater = (name: string, after: number | null) =>
    FiberMap.run(revokers, name, revokeLoop(name, after), {
      onlyIfMissing: true,
      startImmediately: true,
    }).pipe(Effect.asVoid);

  /**
   * With the lock held: revoke what the record names, and keep retrying in the background. A
   * caller that goes away mid-try (its connection closed) still leaves the retries running.
   */
  const startRevoke = Effect.fn("AgentdWorkspaceSessions.startRevoke")(function* (
    name: string,
    record: WorkspaceHostRecord,
  ) {
    const attempt = yield* revokeHeld(name, record).pipe(
      Effect.onInterrupt(() => retryLater(name, null)),
    );
    if (attempt.kind === "retry") yield* retryLater(name, attempt.afterSeconds);
    return attempt;
  });

  /** The first try runs now, so a quick answer is shown at once; retries go on in the background. */
  const revokeNow = Effect.fn("AgentdWorkspaceSessions.revokeNow")(function* (name: string) {
    const read = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (read._tag === "Failure") return { kind: "unreadable" } as const;
    const record = read.success;
    if (record === null) return { kind: "none" } as const;
    if (record.revoke === "stuck") return { kind: "stuck", record } as const;
    const { kind } = yield* startRevoke(name, record);
    return { kind: kind === "retry" ? "retrying" : kind, record } as const;
  });

  /** Before the workspace's host goes, while it can still be asked to drop this server's key. */
  const dropLink = (name: string) =>
    withRelay(readWorkspaceHost(name)).pipe(
      Effect.flatMap((record) =>
        peerLink === null || !record?.environmentId
          ? Effect.void
          : peerLink.drop(record.environmentId),
      ),
      Effect.ignore,
    );

  const disconnect = Effect.fn("AgentdWorkspaceSessions.disconnect")(function* (name: string) {
    signIns.delete(name);
    yield* dropLink(name);
    const revoked = yield* revokeNow(name);
    if (revoked.kind === "unreadable")
      return machineError({
        code: "failed",
        message: `Couldn’t read workspace ${name}’s sign-in on this computer, so nothing was removed. Disconnect again.`,
      });
    const environmentId = revoked.kind === "none" ? null : revoked.record.environmentId;
    const relayHostId = revoked.kind === "none" ? "" : revoked.record.hostId;
    const relayRoute = relayHostId === "" ? {} : { relayHostId };
    const keyLeft = keysLeft.get(name);
    const keyRoute = keyLeft === undefined ? {} : { gatewayKeyLeft: keyLeft };
    if (revoked.kind !== "none") yield* clearGivenWorkersKey(name, revoked.record);
    // A saved workspace keeps its files: its host is revoked, so it never connects again with them.
    const forgotten = yield* exec(forgetCommand(name), "1 minute");
    const stopped = yield* exec(stopCommand(name), "1 minute");
    if (revoked.kind === "stuck") {
      // The try that got stuck may have revoked the key first: the record it left says.
      const left = yield* withRelay(readWorkspaceHost(name)).pipe(
        Effect.orElseSucceed(() => revoked.record),
      );
      const key = heldGatewayKey(name, left ?? revoked.record);
      return machineError({
        code: "revoke_stuck",
        message: `Workspace ${name}’s LibraOS sign-in ran out before LibraOS confirmed its removal. Remove “Workspace ${name}” on My computers in LibraOS${key === undefined ? "" : `, and revoke “${key}” on its API keys page`}.`,
      });
    }
    if (revoked.kind === "retrying" && environmentId !== null)
      return {
        kind: "disconnecting",
        name,
        environmentId,
        ...relayRoute,
        ...keyRoute,
      } satisfies AgentdWorkspaceMachine;
    if (forgotten === null || stopped === null) return machineError(engineMissing());
    const done = {
      kind: "disconnected",
      name,
      environmentId,
      ...relayRoute,
      ...keyRoute,
    } satisfies AgentdWorkspaceMachine;
    if (stoppedOf(stopped)) return done;
    const failure = execFailureOf(name, "stop", stopped);
    // A saved workspace's server stopped with it.
    return failure.code === "not_running" ? done : machineError(failure);
  });

  const removeFailed = (name: string): AgentdWorkspaceActionResult => ({
    kind: "error",
    error: {
      code: "failed",
      message: `Couldn’t keep workspace ${name}’s LibraOS sign-in on this computer to end its remote access, so nothing was removed. Remove it again.`,
    },
  });

  /**
   * Remove: the registration moves to a record of its own and is revoked from there, since LibraOS
   * needs nothing from the workspace for it. Offline, the revocation retries; the removal goes on.
   */
  const remove = Effect.fn("AgentdWorkspaceSessions.remove")(function* (
    input: AgentdWorkspaceActionInput,
  ) {
    const { name } = input;
    signIns.delete(name);
    const read = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.result);
    if (read._tag === "Failure") return removeFailed(name);
    const record = read.success;
    if (record === null) return yield* bridge.workspaceAction(input);
    yield* dropLink(name);

    const key = retiredKey(name, NodeCrypto.randomUUID());
    const retired = { ...record, revoke: record.revoke === "stuck" ? "stuck" : "pending" } as const;
    // Once the move starts it must finish, and a cancelled first attempt still needs its retry.
    // The active record is marked first, so a crash after any write leaves nothing that reads as
    // connected; startup drops an active record its retired copy names (`resumeRevocations`).
    const keysLeft = yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const marked = yield* withRelay(writeWorkspaceHost(name, retired)).pipe(Effect.result);
        if (marked._tag === "Failure") return "unreadable" as const;
        const moved = yield* withRelay(
          writeWorkspaceHost(key, retired).pipe(Effect.andThen(removeWorkspaceHost(name))),
        ).pipe(Effect.result);
        if (moved._tag === "Failure") {
          yield* withRelay(
            removeWorkspaceHost(key).pipe(Effect.andThen(writeWorkspaceHost(name, record))),
          ).pipe(Effect.ignore);
          return "unreadable" as const;
        }
        if (retired.revoke === "stuck") return gatewayKeysLeftOf(key, retired);
        // Also outside `restore`: an interruption pending as it starts never runs startRevoke's own.
        const attempt = yield* restore(startRevoke(key, retired)).pipe(
          Effect.onInterrupt(() => retryLater(key, null)),
        );
        if (attempt.kind === "stuck") return gatewayKeysLeftOf(key, attempt.record);
        return "keysLeft" in attempt ? (attempt.keysLeft ?? []) : [];
      }),
    );
    if (keysLeft === "unreadable") return removeFailed(name);
    yield* clearGivenWorkersKey(name, record);
    yield* exec(forgetCommand(name), "1 minute");
    yield* exec(stopCommand(name), "1 minute");
    // A stuck host's record stays under its retired key: Machines names it (`manualCleanup`).
    const removed = yield* bridge.workspaceAction(input);
    if (removed.kind !== "removed" || keysLeft.length === 0) return removed;
    // Engine's own confirmation says nothing of the keys this computer made.
    return {
      ...removed,
      gatewayKeysLeft: keysLeft.map(({ keyName, hint }) => ({
        keyName,
        ...(hint === undefined ? {} : { hint }),
      })),
    } satisfies AgentdWorkspaceActionResult;
  });

  /** The confirmed routes still to remove; `removed` are those the desktop app dropped. */
  const confirmedRoutes = Effect.fn("AgentdWorkspaceSessions.confirmedRoutes")(function* (
    removed: ReadonlyArray<{ readonly environmentId: string; readonly relayHostId: string }>,
  ) {
    const routes = yield* withRelay(updateConfirmedRoutes({ removed })).pipe(Effect.result);
    if (routes._tag === "Failure") return relayFailure(routes.failure);
    return {
      kind: "routes",
      routes: routes.success,
      pending: (yield* FiberMap.size(revokers)) > 0,
    } satisfies AgentdWorkspaceMachine;
  });

  /**
   * Removed workspaces whose host only My computers can end, and Gateway keys only the API keys page
   * can revoke. `done`: the person, or the account's list, says it is gone; a host's saved route
   * then goes as a confirmed one, and the keys its record names stay listed.
   */
  const manualCleanup = Effect.fn("AgentdWorkspaceSessions.manualCleanup")(function* (
    done: ReadonlyArray<string>,
  ) {
    const workspaces: Array<
      Extract<AgentdWorkspaceMachine, { kind: "cleanup" }>["workspaces"][number]
    > = [];
    const keys = yield* withRelay(workspaceHostNames()).pipe(Effect.result);
    if (keys._tag === "Failure") return relayFailure(keys.failure);
    for (const key of keys.success) {
      const name = workspaceOfKey(key);
      if (name === key) continue;
      const step = yield* lockOf(key)(
        Effect.gen(function* () {
          const record = yield* withRelay(readWorkspaceHost(key));
          if (record === null || record.revoke !== "stuck") return null;
          if (!done.includes(key)) return record;
          yield* withRelay(updateConfirmedRoutes({ add: relayRoutesOf(record) }));
          yield* withRelay(updateGatewayKeysLeft({ add: gatewayKeysLeftOf(key, record) }));
          yield* withRelay(removeWorkspaceHost(key));
          return null;
        }),
      ).pipe(Effect.result);
      if (step._tag === "Failure") return relayFailure(step.failure);
      const record = step.success;
      // A registration that never got an environment has nothing listed to remove.
      if (record === null || record.environmentId === "") continue;
      workspaces.push({
        key,
        name,
        environmentId: record.environmentId,
        ...(record.hostId ? { relayHostId: record.hostId } : {}),
        ...(record.accountEmail && record.tenantId
          ? {
              account: {
                id: `${record.tenantId}:${record.accountEmail}`,
                consoleUrl: record.consoleUrl,
              },
            }
          : {}),
      });
    }
    const left = yield* withRelay(
      updateGatewayKeysLeft({
        revoked: done.flatMap((key) =>
          key.startsWith(GATEWAY_KEY_DONE) ? [key.slice(GATEWAY_KEY_DONE.length)] : [],
        ),
      }),
    ).pipe(Effect.result);
    if (left._tag === "Failure") return relayFailure(left.failure);
    const gatewayKeys = left.success.map((key) => ({
      key: `${GATEWAY_KEY_DONE}${key.id}`,
      name: key.workspace,
      keyName: key.keyName,
      ...(key.hint === undefined ? {} : { hint: key.hint }),
      ...(key.accountEmail && key.tenantId
        ? { account: { id: `${key.tenantId}:${key.accountEmail}`, consoleUrl: key.consoleUrl } }
        : {}),
    }));
    return {
      kind: "cleanup",
      workspaces,
      ...(gatewayKeys.length === 0 ? {} : { gatewayKeys }),
    } satisfies AgentdWorkspaceMachine;
  });

  // Revocations a restart cut short go on from where they were. A record that can't be read yet
  // gets a loop too, which retries it and ends once it reads as nothing to revoke.
  const resumeRevocations = Effect.gen(function* () {
    const names = yield* withRelay(workspaceHostNames());
    // A Remove cut short between its writes leaves the active record beside its retired copy: the
    // retired one wins, so the workspace never reads as connected and one loop revokes the host.
    // Remove marks the active one first. One still in use is a new registration that had just taken
    // the place of a dropped one (`register`): it wins, and its copy goes.
    for (const name of names) {
      if (workspaceOfKey(name) !== name) continue;
      const active = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.option);
      if (Option.isNone(active) || active.value === null) continue;
      for (const key of names) {
        if (key === name || workspaceOfKey(key) !== name) continue;
        const retired = yield* withRelay(readWorkspaceHost(key)).pipe(Effect.option);
        if (Option.isSome(retired) && sameHost(retired.value, active.value)) {
          yield* withRelay(removeWorkspaceHost(active.value.revoke === "none" ? key : name));
          break;
        }
      }
    }
    for (const name of yield* withRelay(workspaceHostNames())) {
      const record = yield* withRelay(readWorkspaceHost(name)).pipe(Effect.option);
      if (Option.isNone(record) || record.value?.revoke === "pending")
        yield* retryLater(name, null);
    }
  });
  // A store that can't be read at start is read again with the revocations' backoff, in the
  // background, so the server starts all the same.
  const resumed = yield* Effect.exit(resumeRevocations);
  if (resumed._tag === "Failure")
    yield* Effect.gen(function* () {
      let delay = 2;
      while (true) {
        yield* Effect.sleep(Duration.seconds(delay));
        delay = Math.min(delay * 2, 300);
        const again = yield* Effect.exit(resumeRevocations);
        if (again._tag === "Success") return;
      }
    }).pipe(Effect.ignoreCause, Effect.forkScoped);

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
    // A client tells a saved workspace's machine from any other offline one by this, and one of
    // another account from its own.
    list: Effect.fn("AgentdWorkspaceSessions.list")(function* () {
      const listed = yield* bridge.workspaces();
      if (listed.state !== "listed") return listed;
      const account = yield* accountInUse;
      const leaving = yield* libraosGateway.companyKeyLeaving;
      const workspaces = yield* Effect.forEach(listed.workspaces, (entry) => {
        const workspace = withoutLeavingKey(entry, leaving);
        return workspace.localKey
          ? withRelay(readWorkspaceHost(workspace.name)).pipe(
              Effect.orElseSucceed(() => null),
              Effect.map((kept) =>
                kept === null || kept.revoke !== "none" || kept.environmentId === ""
                  ? workspace
                  : {
                      ...workspace,
                      environmentId: kept.environmentId,
                      ...connectedWith(kept, account),
                    },
              ),
            )
          : Effect.succeed(workspace);
      });
      return { ...listed, workspaces };
    }),
    act: Effect.fn("AgentdWorkspaceSessions.act")(function* (input) {
      if (input.action === "rm") return yield* lockOf(input.name)(remove(input));
      // Opened with that key, or given one made with it, it would be the account's before this one,
      // which would pay for it.
      const byKey = input.action === "open" || input.action === "renewKey";
      if (byKey && (yield* libraosGateway.companyKeyLeaving) !== null)
        return {
          kind: "error",
          error: {
            code: "account_changing",
            message: `LibraOS Engine still works for the account that was signed in before, so ${input.action === "open" ? "no workspace was opened" : "the workspace got no new key"}. Try again in a moment.`,
          },
        } satisfies AgentdWorkspaceActionResult;
      const result = yield* bridge.workspaceAction(input);
      // Nothing inside starts the server at boot: a woken workspace's relay host comes back here.
      if (input.action === "wake" && result.kind === "workspace") {
        const answer = yield* lockOf(input.name)(relaunchAfterWake(input.name));
        if (answer?.kind === "error") return { kind: "error", error: answer.error };
        if (answer !== null) return { ...result, registeredAgain: true };
      }
      return result;
    }),
    machine: Effect.fn("AgentdWorkspaceSessions.machine")(function* (input, sessionId) {
      if (input.action === "cleanup") return yield* manualCleanup(input.done ?? []);
      if (input.action === "routes")
        return sessionId !== null
          ? yield* confirmedRoutes(input.removed ?? [])
          : machineError({
              code: "failed",
              message: "Workspace connections are managed by the local LibraOS Next desktop app.",
            });
      const { name, action } = input;
      if (action === "connect" || action === "await") {
        if (sessionId === null)
          return machineError({
            code: "failed",
            message: `Connect workspace ${name} from the LibraOS Next app on the computer that runs LibraOS Engine.`,
          });
        return action === "connect"
          ? yield* lockOf(name)(connect(name, sessionId))
          : yield* finish(name, sessionId);
      }
      if (action === "disconnect") return yield* lockOf(name)(disconnect(name));
      if (action === "gateway") {
        if (sessionId === null)
          return machineError({
            code: "failed",
            message: `Give workspace ${name} its LibraOS key from the LibraOS Next app on the computer that runs LibraOS Engine.`,
          });
        return yield* lockOf(name)(gateway(name));
      }
      if (action === "link") {
        if (sessionId === null)
          return machineError({
            code: "failed",
            message: `Move a chat to workspace ${name} from the LibraOS Next app on the computer that runs LibraOS Engine.`,
          });
        return yield* lockOf(name)(link(name));
      }
      if (action === "update") {
        if (sessionId === null)
          return machineError({
            code: "failed",
            message: `Update workspace ${name} from the LibraOS Next app on the computer that runs LibraOS Engine.`,
          });
        return yield* lockOf(name)(update(name));
      }
      // Under the lock: a revocation in progress answers once its try is done.
      const kept = yield* lockOf(name)(withRelay(readWorkspaceHost(name))).pipe(Effect.result);
      if (kept._tag === "Failure") return relayFailure(kept.failure);
      const record = kept.success;
      const keyLeft =
        keysLeft.get(name) ??
        (record?.revoke === "stuck" ? heldGatewayKey(name, record) : undefined);
      return {
        kind: "status",
        name,
        environmentId: record === null || record.environmentId === "" ? null : record.environmentId,
        ...(record?.hostId ? { relayHostId: record.hostId } : {}),
        ...(record === null || record.revoke === "none"
          ? {}
          : { disconnecting: record.revoke === "stuck" ? "stuck" : "retrying" }),
        ...(keyLeft === undefined ? {} : { gatewayKeyLeft: keyLeft }),
      } satisfies AgentdWorkspaceMachine;
    }),
  });
});

export const layer = Layer.effect(AgentdWorkspaceSessions, make());

/** With the server release a workspace installs given, as a test gives its own. */
export const layerWithRelease = (release: RemoteT3RunnerOptions) =>
  Layer.effect(AgentdWorkspaceSessions, make(release));
