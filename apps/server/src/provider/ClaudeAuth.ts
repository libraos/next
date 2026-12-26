import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ProviderAuthMethod, ProviderSetupError } from "@t3tools/contracts/providerSetup";
import type { ProviderAuthController } from "@t3tools/provider-core/server/auth";
import { collectUint8StreamText } from "@t3tools/provider-core/server/collectStreamText";
import * as ProviderAuthFlow from "@t3tools/provider-core/server/providerAuthFlow";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  gitForWindowsBash,
  resolveSpawnCommand,
  setWindowsPath,
  SpawnExecutableResolution,
} from "@t3tools/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { BundledGit } from "../agentd/BundledGit.ts";

/**
 * Sign-in runs the unmodified `claude auth login` and only passes the one-time code from claude.ai
 * to its stdin. LibraOS Next never reads, stores, or sends Claude's credentials: success is the CLI's
 * exit code plus `claude auth status`.
 */
const CLAUDE_AUTH_METHODS: ReadonlyArray<ProviderAuthMethod> = [
  {
    id: "claudeai",
    name: "Claude subscription",
    description: "Use a Claude Pro, Max, Team, or Enterprise plan.",
    type: "agent",
  },
  {
    id: "console",
    name: "Anthropic Console",
    description: "Use API usage billing from an Anthropic Console account.",
    type: "agent",
  },
  {
    id: "sso",
    name: "Single sign-on",
    description: "Use your organization's SSO.",
    type: "agent",
  },
];

const STATUS_TIMEOUT = "30 seconds";
const OPENED_URL_FALLBACK_GRACE = "1 second";
const BASH_CHECK_TIMEOUT = "5 seconds";
const BASH_SEARCH_TIMEOUT = "10 seconds";
const INSTALL_GIT = "install Git for Windows from https://git-scm.com/downloads/win";
const NO_GIT_BASH = `No working Git Bash was found, which may be the cause: older versions of Claude Code need it on Windows. If this keeps happening, ${INSTALL_GIT} with the default options, then start sign-in again.`;
const LINK_TIMEOUT = "60 seconds";
const CALLBACK_STALL_TIMEOUT = "90 seconds";
const CALLBACK_STALLED =
  "The browser has not finished signing in. A firewall, proxy or antivirus may be blocking it.";
const PASTE_CODE = "Open the link again, sign in, then paste the code that claude.ai shows.";
const MAX_URL_LENGTH = 16_384;
const MAX_CODE_LENGTH = 4_096;
const SIGN_IN_HOSTS = /(?:^|\.)(?:claude\.ai|claude\.com|anthropic\.com)$/u;
// Strips CSI and OSC terminal escape sequences before scanning printed CLI output for sign-in links.
const ANSI_ESCAPE = /\u001b(?:\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\[[0-9;?]*[ -/]*[@-~])/gu;
const HTTPS_TOKEN = /https:\/\/\S+/gu;
const TRAILING_URL_PUNCTUATION = /[.,;:!?)>\]"']+$/u;

const AuthStatus = Schema.fromJsonString(Schema.Struct({ loggedIn: Schema.Boolean }));
const decodeAuthStatus = Schema.decodeUnknownOption(AuthStatus);

/** A sign-in page link the CLI printed or opened; anything else is ignored. */
export function claudeSignInUrl(value: string): string | undefined {
  const text = value.trim();
  if (text.length > MAX_URL_LENGTH || /\s/u.test(text)) return undefined;
  const url = URL.parse(text);
  return url?.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    SIGN_IN_HOSTS.test(url.hostname)
    ? text
    : undefined;
}

/** Extracts the first valid Claude sign-in URL from CLI output (stripping ANSI escapes). */
export function extractClaudeSignInUrl(text: string): string | undefined {
  for (const match of text.replace(ANSI_ESCAPE, "").matchAll(HTTPS_TOKEN)) {
    const valid = claudeSignInUrl(match[0].replace(TRAILING_URL_PUNCTUATION, ""));
    if (valid !== undefined) return valid;
  }
  return undefined;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** True when the sign-in URL redirects back to a local listener instead of showing a code to paste. */
export function claudeSignInUsesLoopbackCallback(value: string): boolean {
  const redirect = URL.parse(value)?.searchParams.get("redirect_uri");
  const parsed = redirect ? URL.parse(redirect) : null;
  return (
    parsed !== null &&
    parsed.protocol === "http:" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.port !== "0" &&
    LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase().replace(/\.$/u, ""))
  );
}

function quoteShellArgument(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

export const makeClaudeAuth = Effect.fn("ClaudeAuth.make")(function* (options: {
  readonly instanceId: ProviderInstanceId;
  /** Instances that share one Claude config directory share one sign-in. */
  readonly credentialKey: string;
  readonly binaryPath: string;
  /** The instance's Claude environment, including CLAUDE_CONFIG_DIR when it has its own home. */
  readonly environment: NodeJS.ProcessEnv;
  /** Re-probes the provider after its sign-in changed. */
  readonly onChanged: Effect.Effect<void>;
  /** Ends when a same-machine sign-in has waited long enough for the localhost callback. */
  readonly callbackStalled?: Effect.Effect<void>;
  /** Ends when the CLI has had long enough to show a sign-in link. */
  readonly linkOverdue?: Effect.Effect<void>;
  /** The bash of the Git for Windows install a git.exe belongs to. */
  readonly locateGitBash?: (gitExecutable: string) => string | undefined;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;
  const resolveExecutable = yield* SpawnExecutableResolution;
  const bundledGit = yield* BundledGit;
  const locateGitBash = options.locateGitBash ?? gitForWindowsBash;
  const failure = (operation: string, detail: string, cause?: unknown) =>
    new ProviderSetupError({
      instanceId: options.instanceId,
      operation,
      detail,
      ...(cause === undefined ? {} : { cause }),
    });

  const spawnClaude = Effect.fnUntraced(function* (
    args: ReadonlyArray<string>,
    env: NodeJS.ProcessEnv,
    cwd: string,
  ) {
    const command = yield* resolveSpawnCommand(options.binaryPath, args, { env });
    return yield* spawner.spawn(
      ChildProcess.make(command.command, command.args, {
        env,
        extendEnv: false,
        shell: command.shell,
        cwd,
        // Closing the scope (cancel, timeout, shutdown) stops the CLI's whole process group.
        forceKillAfter: "3 seconds",
      }),
    );
  });

  /** Runs a short `claude auth` command to the end and returns its exit code and stdout. */
  const runAuthCommand = Effect.fnUntraced(function* (
    args: ReadonlyArray<string>,
    environment = options.environment,
  ) {
    return yield* Effect.gen(function* () {
      const child = yield* spawnClaude(args, environment, home);
      const [stdout, , exitCode] = yield* Effect.all(
        [
          collectUint8StreamText({ stream: child.stdout, maxBytes: 64 * 1024 }),
          Stream.runDrain(child.stderr),
          child.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      return { exitCode: Number(exitCode), stdout: stdout.text };
    }).pipe(Effect.scoped, Effect.timeoutOption(STATUS_TIMEOUT), Effect.map(Option.getOrUndefined));
  });

  const isSignedIn = (environment: NodeJS.ProcessEnv) =>
    runAuthCommand(["auth", "status", "--json"], environment).pipe(
      Effect.map(
        (result) =>
          result !== undefined &&
          result.exitCode === 0 &&
          Option.exists(decodeAuthStatus(result.stdout), (status) => status.loggedIn),
      ),
      Effect.orElseSucceed(() => false),
    );

  // Claude Code on Windows uses Git for Windows' bash when it finds one and PowerShell otherwise.
  // Finds a bash that runs, so a git shim or broken install does not get picked instead.
  const configuredBash = options.environment.CLAUDE_CODE_GIT_BASH_PATH?.trim();
  const findGitBash = Effect.gen(function* () {
    // A name check passes git.exe renamed, an empty file or a broken install, and an exit code
    // passes any wrapper that ignores its arguments; only bash prints its own BASH_VERSION.
    const runs = Effect.fn("ClaudeAuth.checkGitBash")(
      function* (bash: string) {
        const child = yield* spawner.spawn(
          ChildProcess.make(bash, ["-c", "echo bash $BASH_VERSION"], {
            env: options.environment,
            extendEnv: false,
            stdin: "ignore",
            stderr: "ignore",
            forceKillAfter: "1 second",
          }),
        );
        const [stdout, exitCode] = yield* Effect.all(
          [collectUint8StreamText({ stream: child.stdout, maxBytes: 4096 }), child.exitCode],
          { concurrency: "unbounded" },
        );
        return Number(exitCode) === 0 && /^bash \d+\.\d+/u.test(stdout.text);
      },
      Effect.scoped,
      Effect.timeoutOption(BASH_CHECK_TIMEOUT),
      Effect.map((ran) => Option.getOrElse(ran, () => false)),
      Effect.orElseSucceed(() => false),
    );
    if (configuredBash) return (yield* runs(configuredBash)) ? configuredBash : undefined;
    // The Git the Windows app ships is already on PATH while it unpacks.
    yield* bundledGit.settled;
    const environmentValue = (name: string) =>
      Object.entries(options.environment).find(([key]) => key.toUpperCase() === name)?.[1];
    // Every git on PATH, in order: a shim (Scoop, a wrapper) can come before a real install. Then
    // Git's default folders: one installed while this app runs is not on its PATH yet.
    const folders = [
      ...(environmentValue("PATH") ?? "").split(";"),
      ...[
        ["PROGRAMFILES", "Git\\cmd"],
        ["LOCALAPPDATA", "Programs\\Git\\cmd"],
      ].flatMap(([name, folder]) => {
        const root = environmentValue(name!);
        return root ? [`${root}\\${folder}`] : [];
      }),
    ];
    const tried = new Set<string>();
    for (const folder of folders) {
      if (folder.trim() === "") continue;
      const env = { ...options.environment };
      setWindowsPath(env, folder);
      const git = yield* Effect.promise(async () => resolveExecutable("git", "win32", env));
      const bash = git === undefined ? undefined : locateGitBash(git);
      if (bash === undefined || tried.has(bash.toLowerCase())) continue;
      tried.add(bash.toLowerCase());
      if (yield* runs(bash)) return bash;
    }
    return undefined;
  }).pipe(Effect.timeoutOption(BASH_SEARCH_TIMEOUT), Effect.map(Option.getOrUndefined));

  const authenticate = Effect.fn("ClaudeAuth.authenticate")(function* (
    methodId: string,
    context: ProviderAuthFlow.ProviderAuthFlowContext,
  ) {
    const gitBash = platform === "win32" ? yield* findGitBash : undefined;
    // Sign-in goes on without bash, so a missing one is only a possible cause when it fails.
    const gitHint =
      platform !== "win32" || gitBash !== undefined
        ? ""
        : configuredBash
          ? ` CLAUDE_CODE_GIT_BASH_PATH is set to ${configuredBash}, which did not run as bash. That may be the cause: correct or remove it, or ${INSTALL_GIT}, then start sign-in again.`
          : ` ${NO_GIT_BASH}`;
    const loginFailure = (detail: string, cause?: unknown) =>
      failure("start", `${detail}${gitHint}`, cause);
    // "server": the client's browser runs on this machine, so the CLI's localhost callback works.
    // Anything else gets claude.ai's code page, and the client pastes the code back.
    const sameMachine = context.callbackMode === "server";
    // A helper stands in for the browser and records the link the CLI wanted to open, so no
    // browser ever opens on this machine. Windows has no portable helper, so it always gets the
    // pasted-code flow; a CLI that ignores BROWSER=true there opens the browser as it did before.
    const capturesBrowser = platform !== "win32";
    const directory = yield* fileSystem
      .makeTempDirectoryScoped({ prefix: "t3-claude-login-" })
      .pipe(
        Effect.mapError((cause) =>
          failure("start", "Could not prepare Claude Code sign-in.", cause),
        ),
      );
    const capturedPath = path.join(directory, "url");
    // Left to itself the CLI can pick the git shim or broken install the check passed over.
    const claudeEnvironment: NodeJS.ProcessEnv = {
      ...options.environment,
      ...(gitBash === undefined ? {} : { CLAUDE_CODE_GIT_BASH_PATH: gitBash }),
    };
    const env = { ...claudeEnvironment };
    const openedUrl = yield* Deferred.make<string>();
    const readCaptured = fileSystem.readFileString(capturedPath).pipe(
      Effect.map((text) =>
        text
          .split(/\r?\n/u)
          .map(claudeSignInUrl)
          .find((u) => u !== undefined),
      ),
      Effect.orElseSucceed(() => undefined),
      Effect.flatMap((url) =>
        url === undefined ? Effect.void : Deferred.succeed(openedUrl, url).pipe(Effect.asVoid),
      ),
    );
    // Cleared when the folder watch fails, so the flow uses the link the CLI prints.
    let capturing = capturesBrowser;
    if (capturesBrowser) {
      const helper = path.join(directory, "browser");
      const partial = path.join(directory, "url.partial");
      yield* fileSystem
        .writeFileString(
          helper,
          `#!/bin/sh\nprintf '%s\\n' "$@" > ${quoteShellArgument(partial)} && mv ${quoteShellArgument(partial)} ${quoteShellArgument(capturedPath)}\n`,
          { mode: 0o700 },
        )
        .pipe(
          Effect.mapError((cause) =>
            failure("start", "Could not prepare Claude Code sign-in.", cause),
          ),
        );
      env.BROWSER = helper;
      const watching = yield* Deferred.make<void>();
      const markWatching = () => Deferred.doneUnsafe(watching, Exit.void);
      yield* fileSystem.watch(directory, { onReady: markWatching }).pipe(
        Stream.runForEach(() => readCaptured),
        Effect.catch(() =>
          Effect.sync(() => {
            capturing = false;
          }),
        ),
        Effect.ensuring(Effect.sync(markWatching)),
        Effect.forkScoped,
      );
      yield* Deferred.await(watching);
    } else {
      // The CLI reads BROWSER=true as "no browser" and only prints its link.
      env.BROWSER = "true";
    }

    // Set once the CLI runs: it can save an account even when the flow is cancelled.
    let changePending = false;
    const reportChange = Effect.suspend(() => {
      if (!changePending) return Effect.void;
      changePending = false;
      return options.onChanged;
    });
    // Added before the spawn, so closing the scope stops the CLI first.
    yield* Effect.addFinalizer(() => reportChange);
    const child = yield* spawnClaude(["auth", "login", `--${methodId}`], env, directory).pipe(
      Effect.mapError((cause) => failure("start", "Could not start Claude Code sign-in.", cause)),
    );
    changePending = true;
    const exited = yield* child.exitCode.pipe(
      Effect.map(Number),
      Effect.mapError((cause) => loginFailure("Claude Code sign-in stopped unexpectedly.", cause)),
      Effect.forkScoped,
    );
    const stdin = yield* Queue.unbounded<string>();
    yield* Stream.fromQueue(stdin).pipe(
      Stream.encodeText,
      Stream.run(child.stdin),
      Effect.ignore,
      Effect.forkScoped,
    );
    const printedUrl = yield* Deferred.make<string>();
    yield* child.stdout.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => {
        const url = extractClaudeSignInUrl(line);
        return url === undefined
          ? Effect.void
          : Deferred.succeed(printedUrl, url).pipe(Effect.asVoid);
      }),
      Effect.ignore,
      Effect.forkScoped,
    );
    yield* Stream.runDrain(child.stderr).pipe(Effect.ignore, Effect.forkScoped);

    const stoppedEarly = Fiber.join(exited).pipe(
      Effect.andThen(
        Effect.fail(loginFailure("Claude Code stopped before it showed a sign-in link.")),
      ),
    );
    // Failing closes the scope, which stops a CLI that hangs.
    const linkOverdue = (options.linkOverdue ?? Effect.sleep(LINK_TIMEOUT)).pipe(
      Effect.andThen(Effect.fail(loginFailure("Claude Code did not show a sign-in link in time."))),
    );
    const useOpenedUrl = sameMachine && capturing;
    // If Claude skips $BROWSER in server mode (e.g. headless/SSH), fall back to the printed link.
    const [url, fromOpenedBrowser] = yield* Effect.raceFirst(
      useOpenedUrl
        ? Effect.raceFirst(
            Deferred.await(openedUrl).pipe(
              Effect.map((u): readonly [string, boolean] => [u, true]),
            ),
            Deferred.await(printedUrl).pipe(
              Effect.flatMap((u) =>
                Effect.sleep(OPENED_URL_FALLBACK_GRACE).pipe(
                  Effect.andThen(readCaptured),
                  Effect.andThen(Deferred.poll(openedUrl)),
                  Effect.flatMap((opt) =>
                    Option.isSome(opt)
                      ? opt.value.pipe(
                          Effect.map((opened): readonly [string, boolean] => [opened, true]),
                        )
                      : Effect.succeed<readonly [string, boolean]>([u, false]),
                  ),
                ),
              ),
            ),
          )
        : Deferred.await(printedUrl).pipe(
            Effect.map((u): readonly [string, boolean] => [u, false]),
          ),
      Effect.raceFirst(stoppedEarly, linkOverdue),
    );
    const acceptsCodeCallback = !fromOpenedBrowser || !claudeSignInUsesLoopbackCallback(url);
    let submitted = false;
    // Untraced, and never logged: the argument is the one-time code.
    const submitCode = Effect.fnUntraced(function* (pasted: string) {
      const code = pasted.trim();
      if (submitted) {
        return yield* failure("complete", "A code was already sent. Start sign-in again to retry.");
      }
      if (code.length === 0 || code.length > MAX_CODE_LENGTH || /\s/u.test(code)) {
        return yield* failure("complete", "Paste the code that claude.ai shows, then try again.");
      }
      submitted = true;
      yield* Queue.offer(stdin, `${code}\n`);
      yield* context.verifying;
    });
    const showLink = (link: {
      readonly id: string;
      readonly url: string;
      readonly acceptsCode: boolean;
      readonly message?: string;
    }) =>
      context.setInteraction(
        {
          type: "browser",
          id: link.id,
          url: link.url,
          requiresConsent: false,
          // A localhost redirect completes automatically; claude.ai's code page shows a code to paste back.
          acceptsCallback: link.acceptsCode,
          callbackKind: "code",
        },
        undefined,
        link.acceptsCode ? submitCode : undefined,
        link.message,
      );
    yield* showLink({ id: context.flowId, url, acceptsCode: acceptsCodeCallback });
    // A firewall, proxy or antivirus can stop the browser reaching the CLI's localhost listener.
    // The CLI still takes a code from its printed link, so offer that page and a code field.
    const stalled = acceptsCodeCallback
      ? undefined
      : yield* Effect.gen(function* () {
          yield* options.callbackStalled ?? Effect.sleep(CALLBACK_STALL_TIMEOUT);
          // The warning does not wait for the printed link, which may never come.
          yield* showLink({
            id: context.flowId,
            url,
            acceptsCode: false,
            message: CALLBACK_STALLED,
          });
          yield* showLink({
            id: `${context.flowId}:code`,
            url: yield* Deferred.await(printedUrl),
            acceptsCode: true,
            message: `${CALLBACK_STALLED} ${PASTE_CODE}`,
          });
        }).pipe(Effect.forkScoped);

    const exitCode = yield* Fiber.join(exited);
    if (stalled) yield* Fiber.interrupt(stalled);
    yield* context.verifying;
    // The CLI may have changed the sign-in even when a check below fails.
    yield* reportChange;
    if (exitCode !== 0) {
      return yield* loginFailure("Claude Code could not finish sign-in. Start sign-in again.");
    }
    if (!(yield* isSignedIn(claudeEnvironment))) {
      return yield* loginFailure(
        "Claude Code did not report a signed-in account. Start sign-in again.",
      );
    }
  });

  const logout = Effect.gen(function* () {
    const result = yield* runAuthCommand(["auth", "logout"]).pipe(
      Effect.mapError((cause) => failure("logout", "Could not sign out of Claude Code.", cause)),
    );
    yield* options.onChanged;
    if (result?.exitCode !== 0) {
      return yield* failure("logout", "Could not sign out of Claude Code.");
    }
    return "Signed out of Claude Code.";
  });

  const controller: ProviderAuthController = yield* ProviderAuthFlow.make({
    instanceId: options.instanceId,
    credentialBinding: { owner: "provider", key: options.credentialKey },
    methods: Effect.succeed(CLAUDE_AUTH_METHODS),
    defaultMethodId: "claudeai",
    authenticate,
    logout,
  });
  return controller;
});
