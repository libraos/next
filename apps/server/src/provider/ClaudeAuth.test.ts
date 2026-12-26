import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ProviderAuthState } from "@t3tools/contracts/providerSetup";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { gitForWindowsBash, SpawnExecutableResolution } from "@t3tools/shared/shell";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { BundledGit } from "../agentd/BundledGit.ts";
import {
  claudeSignInUrl,
  claudeSignInUsesLoopbackCallback,
  extractClaudeSignInUrl,
  makeClaudeAuth,
} from "./ClaudeAuth.ts";

// The path a Git for Windows install gives, spelled for this POSIX host. Running it shows if it exists.
const locateGitBash = (git: string) => gitForWindowsBash(git, () => true)?.replaceAll("\\", "/");

const testLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const owner = "session-1";
const PRINTED_URL = "https://claude.ai/oauth/authorize?abc123";
const OPENED_URL =
  "https://claude.com/cai/oauth/authorize?code=true&redirect_uri=http%3A%2F%2Flocalhost%3A40123%2Fcallback&state=s";
const OPENED_CODE_URL =
  "https://claude.ai/oauth/authorize?code=true&redirect_uri=https%3A%2F%2Fconsole.anthropic.com%2Foauth%2Fcode%2Fcallback&state=s";

// Mirrors `claude auth` 2.1.337 over pipes: a link, a prompt, then the code on stdin.
// In "browser" mode it opens $BROWSER and waits for the localhost callback, a FIFO here.
const fakeClaude = (
  dir: string,
  options: {
    readonly openedUrl?: string;
    readonly skipBrowser?: boolean;
    readonly browserFlags?: string;
    readonly printedLine?: string;
  } = {},
) => `#!/bin/sh
dir='${dir}'
case "$1 $2" in
"auth login")
  echo "$3" > "$dir/method"
  echo $$ > "$dir/pid"
  echo "$CLAUDE_CODE_GIT_BASH_PATH" >> "$dir/git-bash"
  echo "Opening browser to sign in…"
  ${options.skipBrowser ? ":" : `if [ -n "$BROWSER" ] && [ "$BROWSER" != true ]; then "$BROWSER" ${options.browserFlags ?? ""} '${options.openedUrl ?? OPENED_URL}'; fi`}
  if [ -e "$dir/started" ]; then echo started > "$dir/started"; fi
  if [ -e "$dir/release" ]; then read -r go < "$dir/release"; fi
  echo "If the browser didn't open, visit:"
  printf '%s\\n' '${options.printedLine ?? PRINTED_URL}'
  printf 'Paste code here if prompted > '
  if [ -e "$dir/callback" ]; then
    read -r done < "$dir/callback"
  else
    IFS= read -r code || { echo "Input ended before a code was pasted."; exit 1; }
    printf '%s' "$code" > "$dir/received"
    [ "$code" = good-code ] || exit 1
  fi
  : > "$dir/signed-in"
  echo "Login successful."
  ;;
"auth status")
  echo "$CLAUDE_CODE_GIT_BASH_PATH" >> "$dir/git-bash"
  if [ -e "$dir/signed-in" ]; then echo '{"loggedIn":true,"authMethod":"claude.ai"}'; exit 0; fi
  echo '{"loggedIn":false,"authMethod":"none"}'; exit 1
  ;;
"auth logout") rm -f "$dir/signed-in" ;;
esac
`;

// Windows simulated on a POSIX host: bash named by CLAUDE_CODE_GIT_BASH_PATH, or found beside git.exe.
interface SimulatedWindows {
  readonly gitBashPath?: (dir: string) => string;
  /** The Windows PATH, `;`-separated. */
  readonly path?: (dir: string) => string;
  readonly localAppData?: (dir: string) => string;
  /** The git.exe a lookup over `pathValue` finds; none when it returns undefined. */
  readonly gitOnPath?: (dir: string, pathValue: string) => string | undefined;
  /** Stands in for the shipped Git unpacking. */
  readonly bundledGitSettles?: (dir: string) => Effect.Effect<void>;
}

const makeHarness = Effect.fn("ClaudeAuth.test.makeHarness")(function* (
  options: {
    readonly statusSaysSignedOut?: boolean;
    readonly openedUrl?: string;
    readonly skipBrowser?: boolean;
    readonly browserFlags?: string;
    readonly printedLine?: string;
    readonly windows?: SimulatedWindows;
    readonly callbackStalled?: Effect.Effect<void>;
    readonly linkOverdue?: (dir: string) => Effect.Effect<void>;
  } = {},
) {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-auth-" });
  const binaryPath = `${dir}/claude`;
  const script = fakeClaude(dir, options);
  yield* fs.writeFileString(
    binaryPath,
    options.statusSaysSignedOut ? script.replace(': > "$dir/signed-in"', ":") : script,
    { mode: 0o755 },
  );
  let changes = 0;
  const windows = options.windows;
  const controller = yield* makeClaudeAuth({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    credentialKey: `claude:home:${dir}`,
    binaryPath,
    environment: {
      PATH: windows?.path?.(dir) ?? "/usr/bin:/bin",
      HOME: dir,
      ...(windows?.localAppData ? { LOCALAPPDATA: windows.localAppData(dir) } : {}),
      ...(windows?.gitBashPath ? { CLAUDE_CODE_GIT_BASH_PATH: windows.gitBashPath(dir) } : {}),
    },
    onChanged: Effect.sync(() => {
      changes++;
    }),
    ...(options.linkOverdue ? { linkOverdue: options.linkOverdue(dir) } : {}),
    locateGitBash,
    ...(options.callbackStalled ? { callbackStalled: options.callbackStalled } : {}),
  }).pipe(Effect.provideService(HostProcess.HomeDirectory, dir), (effect) =>
    windows === undefined
      ? effect
      : effect.pipe(
          Effect.provideService(HostProcess.Platform, "win32"),
          Effect.provideService(SpawnExecutableResolution, async (command, _platform, env) =>
            command === "git" ? windows.gitOnPath?.(dir, env.PATH ?? "") : undefined,
          ),
          Effect.provideService(BundledGit, {
            settled: windows.bundledGitSettles?.(dir) ?? Effect.void,
          }),
        ),
  );
  const waitFor = (predicate: (state: ProviderAuthState) => boolean) =>
    controller
      .subscribe(owner)
      .pipe(Stream.filter(predicate), Stream.runHead, Effect.map(Option.getOrThrow));
  const finished = waitFor(
    (state) =>
      state.phase === "succeeded" || state.phase === "failed" || state.phase === "cancelled",
  );
  const waiting = waitFor((state) => state.phase === "waiting");
  return { fs, dir, controller, waitFor, waiting, finished, changes: () => changes };
});

// The fixtures are /bin/sh scripts.
describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("Claude Code sign-in", () => {
  it.live("passes the pasted code to the CLI and checks auth status", () =>
    Effect.gen(function* () {
      const { fs, dir, controller, waiting, finished, changes } = yield* makeHarness();
      yield* controller.start(owner, Effect.void, "console", undefined, "client");
      const prompt = yield* waiting;
      assert.deepInclude(prompt.interaction, {
        type: "browser",
        url: PRINTED_URL,
        acceptsCallback: true,
        callbackKind: "code",
      });
      yield* controller.complete(owner, { flowId: prompt.flowId!, callbackUrl: " good-code " });
      assert.strictEqual((yield* finished).phase, "succeeded");
      assert.strictEqual(yield* fs.readFileString(`${dir}/received`), "good-code");
      assert.strictEqual((yield* fs.readFileString(`${dir}/method`)).trim(), "--console");
      assert.strictEqual(changes(), 1);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("finishes through the localhost callback when the browser runs on this machine", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { fs, dir, controller, waiting, finished } = yield* makeHarness();
      yield* spawner.exitCode(ChildProcess.make("mkfifo", [`${dir}/callback`]));
      yield* controller.start(owner, Effect.void, undefined, undefined, "server");
      const prompt = yield* waiting;
      assert.deepInclude(prompt.interaction, { url: OPENED_URL, acceptsCallback: false });
      // The browser follows the link and claude.ai redirects to the CLI's own listener.
      yield* fs.writeFileString(`${dir}/callback`, "done\n");
      assert.strictEqual((yield* finished).phase, "succeeded");
      assert.strictEqual((yield* fs.readFileString(`${dir}/method`)).trim(), "--claudeai");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("warns about a stalled localhost callback, then takes a code once a link prints", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const stall = yield* Deferred.make<void>();
      const { fs, dir, controller, waiting, waitFor, finished } = yield* makeHarness({
        callbackStalled: Deferred.await(stall),
      });
      // The CLI prints its code link only once this FIFO is written.
      yield* spawner.exitCode(ChildProcess.make("mkfifo", [`${dir}/release`]));
      yield* controller.start(owner, Effect.void, undefined, undefined, "server");
      const opened = yield* waiting;
      assert.deepInclude(opened.interaction, { url: OPENED_URL, acceptsCallback: false });
      assert.notInclude(opened.message ?? "", "firewall");

      yield* Deferred.succeed(stall, undefined);
      const warned = yield* waitFor((state) => state.message?.includes("firewall") ?? false);
      assert.deepInclude(warned.interaction, { url: OPENED_URL, acceptsCallback: false });

      yield* fs.writeFileString(`${dir}/release`, "print\n");
      const fallback = yield* waitFor((state) => state.interaction?.id === `${opened.flowId}:code`);
      assert.deepInclude(fallback.interaction, { url: PRINTED_URL, acceptsCallback: true });
      assert.include(fallback.message, "paste the code");
      yield* controller.complete(owner, { flowId: opened.flowId!, callbackUrl: "good-code" });
      assert.strictEqual((yield* finished).phase, "succeeded");
      assert.strictEqual(yield* fs.readFileString(`${dir}/received`), "good-code");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live.each([
    {
      label: "opened URL uses a code callback (with $BROWSER flags)",
      options: { openedUrl: OPENED_CODE_URL, browserFlags: "--new-tab" },
      expectedUrl: OPENED_CODE_URL,
    },
    {
      label: "CLI skips $BROWSER and prints an ANSI-wrapped link",
      options: { skipBrowser: true, printedLine: `\u001b[36mVisit: ${PRINTED_URL}\u001b[0m` },
      expectedUrl: PRINTED_URL,
    },
  ])("accepts a pasted auth code in server mode when $label", ({ options, expectedUrl }) =>
    Effect.gen(function* () {
      const { fs, dir, controller, waiting, finished } = yield* makeHarness(options);
      yield* controller.start(owner, Effect.void, undefined, undefined, "server");
      const prompt = yield* waiting;
      assert.deepInclude(prompt.interaction, {
        type: "browser",
        url: expectedUrl,
        acceptsCallback: true,
        callbackKind: "code",
      });
      yield* controller.complete(owner, { flowId: prompt.flowId!, callbackUrl: "good-code" });
      assert.strictEqual((yield* finished).phase, "succeeded");
      assert.strictEqual(yield* fs.readFileString(`${dir}/received`), "good-code");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("fails without echoing a rejected code", () =>
    Effect.gen(function* () {
      const { controller, waiting, finished, changes } = yield* makeHarness();
      yield* controller.start(owner, Effect.void, "claudeai", undefined, "client");
      const prompt = yield* waiting;
      const malformed = yield* Effect.flip(
        controller.complete(owner, { flowId: prompt.flowId!, callbackUrl: "secret code-123" }),
      );
      assert.notInclude(malformed.detail, "secret");
      yield* controller.complete(owner, { flowId: prompt.flowId!, callbackUrl: "secret-code-123" });
      const done = yield* finished;
      assert.strictEqual(done.phase, "failed");
      assert.notInclude(JSON.stringify(done), "secret-code-123");
      // The CLI ran to the end, so the provider re-probes even though sign-in failed.
      assert.strictEqual(changes(), 1);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("fails when the CLI exits 0 but auth status is signed out", () =>
    Effect.gen(function* () {
      const { controller, waiting, finished } = yield* makeHarness({ statusSaysSignedOut: true });
      yield* controller.start(owner, Effect.void, "claudeai", undefined, "client");
      const prompt = yield* waiting;
      yield* controller.complete(owner, { flowId: prompt.flowId!, callbackUrl: "good-code" });
      const done = yield* finished;
      assert.strictEqual(done.phase, "failed");
      assert.include(done.message, "did not report a signed-in account");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  // Exit 0 stands for a working Git Bash (the host's bash); anything else is a bash that fails.
  const fakeBash = (exitCode: number) =>
    exitCode === 0 ? `#!/bin/sh\nexec /bin/bash "$@"\n` : `#!/bin/sh\nexit ${exitCode}\n`;
  const wrongBash = { gitBashPath: (dir: string) => `${dir}/bash.exe` };

  // Without bash the CLI falls back to PowerShell, so sign-in goes on with the person's own value.
  it.live.each([
    { label: "no Git", windows: {}, bash: undefined },
    { label: "a configured file that cannot run", windows: wrongBash, bash: "" },
    { label: "a configured bash that fails", windows: wrongBash, bash: fakeBash(1) },
    {
      label: "a configured program that is not bash",
      windows: wrongBash,
      bash: '#!/bin/sh\necho "$@"\n',
    },
  ])("on Windows with $label, sign-in starts and names Git only if it fails", (row) =>
    Effect.gen(function* () {
      const { fs, dir, controller, waiting, finished } = yield* makeHarness({
        windows: row.windows,
      });
      if (row.bash !== undefined) {
        yield* fs.writeFileString(`${dir}/bash.exe`, row.bash, { mode: row.bash ? 0o755 : 0o644 });
      }
      const signIn = Effect.fnUntraced(function* (code: string) {
        yield* controller.start(owner, Effect.void, "claudeai", undefined, "client");
        const prompt = yield* waiting;
        yield* controller.complete(owner, { flowId: prompt.flowId!, callbackUrl: code });
        return yield* finished;
      });
      const failed = yield* signIn("bad-code");
      assert.strictEqual(failed.phase, "failed");
      assert.include(
        failed.message,
        row.bash === undefined ? "No working Git Bash" : `is set to ${dir}/bash.exe`,
      );
      assert.include(failed.message, "may be the cause");
      const own = row.bash === undefined ? "" : `${dir}/bash.exe`;
      assert.strictEqual(yield* fs.readFileString(`${dir}/git-bash`), `${own}\n`);

      assert.strictEqual((yield* signIn("good-code")).phase, "succeeded");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("on Windows without Git, a CLI that hangs before its link is stopped with the hint", () =>
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const fs = yield* FileSystem.FileSystem;
      const harness = yield* makeHarness({
        windows: {},
        // Reads the FIFO the CLI writes once it runs.
        linkOverdue: (dir) => fs.readFileString(`${dir}/started`).pipe(Effect.orDie, Effect.asVoid),
      });
      // Nothing writes `release`, so the CLI hangs there.
      yield* spawner.exitCode(
        ChildProcess.make("mkfifo", [`${harness.dir}/started`, `${harness.dir}/release`]),
      );
      yield* harness.controller.start(owner, Effect.void, "claudeai", undefined, "client");
      const done = yield* harness.finished;
      assert.strictEqual(done.phase, "failed");
      assert.include(done.message, "did not show a sign-in link in time");
      assert.include(done.message, "No working Git Bash");
      const pid = Number((yield* fs.readFileString(`${harness.dir}/pid`)).trim());
      assert.throws(() => process.kill(pid, 0));
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("on Windows, waits for the Git the app ships and hands login its bash", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let unpacked = false;
      const harness = yield* makeHarness({
        windows: {
          // PortableGit keeps git.exe and bash.exe in one bin folder.
          gitOnPath: (dir) => (unpacked ? `${dir}/Git/bin/git.exe` : undefined),
          bundledGitSettles: (dir) =>
            Effect.gen(function* () {
              yield* fs.makeDirectory(`${dir}/Git/bin`, { recursive: true });
              yield* fs.writeFileString(`${dir}/Git/bin/bash.exe`, fakeBash(0), { mode: 0o755 });
              unpacked = true;
            }).pipe(Effect.orDie),
        },
      });
      yield* harness.controller.start(owner, Effect.void, "claudeai", undefined, "client");
      const prompt = yield* harness.waiting;
      assert.strictEqual(
        yield* fs.readFileString(`${harness.dir}/git-bash`),
        `${harness.dir}/Git/bin/bash.exe\n`,
      );
      yield* harness.controller.complete(owner, {
        flowId: prompt.flowId!,
        callbackUrl: "bad-code",
      });
      assert.notInclude((yield* harness.finished).message ?? "", "Git");
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  // A shim with no bash beside it, then a Git whose bash fails, then a working install that is
  // not on PATH, as when Git was installed after the app started.
  it.live("on Windows, looks past git on PATH that has no working Git Bash", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const harness = yield* makeHarness({
        windows: {
          path: (dir) => `${dir}/scoop/shims;${dir}/Broken/cmd`,
          localAppData: (dir) => dir,
          gitOnPath: (_dir, pathValue) => `${pathValue.split(";")[0]}/git.exe`,
          bundledGitSettles: (dir) =>
            Effect.gen(function* () {
              for (const root of ["Broken", "Programs/Git"]) {
                yield* fs.makeDirectory(`${dir}/${root}/bin`, { recursive: true });
              }
              yield* fs.writeFileString(`${dir}/Broken/bin/bash.exe`, fakeBash(1), { mode: 0o755 });
              yield* fs.writeFileString(`${dir}/Programs/Git/bin/bash.exe`, fakeBash(0), {
                mode: 0o755,
              });
            }).pipe(Effect.orDie),
        },
      });
      yield* harness.controller.start(owner, Effect.void, "claudeai", undefined, "client");
      const prompt = yield* Effect.raceFirst(harness.waiting, harness.finished);
      assert.strictEqual(prompt.phase, "waiting", prompt.message ?? undefined);
      yield* harness.controller.complete(owner, {
        flowId: prompt.flowId!,
        callbackUrl: "good-code",
      });
      assert.strictEqual((yield* harness.finished).phase, "succeeded");
      // Login and the status check get the bash that ran, not one the CLI would find on its own.
      const bash = `${harness.dir}/Programs/Git/bin/bash.exe`;
      assert.strictEqual(yield* fs.readFileString(`${harness.dir}/git-bash`), `${bash}\n${bash}\n`);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("cancel stops the CLI", () =>
    Effect.gen(function* () {
      const { fs, dir, controller, waiting, changes } = yield* makeHarness();
      yield* controller.start(owner, Effect.void, "claudeai", undefined, "client");
      const prompt = yield* waiting;
      const pid = Number((yield* fs.readFileString(`${dir}/pid`)).trim());
      assert.strictEqual((yield* controller.cancel(owner, prompt.flowId!)).phase, "cancelled");
      assert.throws(() => process.kill(pid, 0));
      // The stopped CLI may have saved an account, so the provider re-probes.
      assert.strictEqual(changes(), 1);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it.live("logout runs the CLI's own logout", () =>
    Effect.gen(function* () {
      const { fs, dir, controller, changes } = yield* makeHarness();
      yield* fs.writeFileString(`${dir}/signed-in`, "");
      const state = yield* controller.logout(Effect.void);
      assert.strictEqual(state.message, "Signed out of Claude Code.");
      assert.isFalse(yield* fs.exists(`${dir}/signed-in`));
      assert.strictEqual(changes(), 1);
    }).pipe(Effect.scoped, Effect.provide(testLayer)),
  );

  it("accepts only Anthropic sign-in links", () => {
    assert.strictEqual(claudeSignInUrl(PRINTED_URL), PRINTED_URL);
    assert.strictEqual(claudeSignInUrl(OPENED_URL), OPENED_URL);
    for (const url of [
      "http://claude.ai/oauth/authorize",
      "https://claude.ai.evil.test/oauth",
      "https://user:pass@claude.ai/oauth",
      "javascript:alert(1)",
    ]) {
      assert.isUndefined(claudeSignInUrl(url));
    }
  });

  it("detects whether a Claude sign-in URL uses a loopback callback or a code page", () => {
    const withRedirect = (uri: string) =>
      `https://claude.ai/oauth/authorize?redirect_uri=${encodeURIComponent(uri)}`;
    assert.isTrue(claudeSignInUsesLoopbackCallback(OPENED_URL));
    for (const uri of [
      "http://127.0.0.1:54321/cb",
      "http://[::1]:54321/cb",
      "http://localhost.:54321/cb",
    ]) {
      assert.isTrue(claudeSignInUsesLoopbackCallback(withRedirect(uri)));
    }
    for (const uri of [
      "https://console.anthropic.com/oauth/code/callback",
      "https://platform.claude.com/oauth/code/callback",
      "https://localhost:40123/callback",
      "http://localhost:0/callback",
      "http://user:pass@localhost:40123/callback",
      "http://localhost.evil.test:40123/callback",
    ]) {
      assert.isFalse(claudeSignInUsesLoopbackCallback(withRedirect(uri)));
    }
    assert.isFalse(claudeSignInUsesLoopbackCallback(PRINTED_URL));
    assert.strictEqual(
      extractClaudeSignInUrl(`\u001b[4mOpen (${PRINTED_URL}).\u001b[0m`),
      PRINTED_URL,
    );
  });
});
