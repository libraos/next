// oxlint-disable effecttsgo/node-builtin-import -- named pipes hold the fake gh, which node:fs opens.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import type {
  AgentdWorkspaceCredential,
  AgentdWorkspaceCredentialInput,
} from "@t3tools/contracts/agentd";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { makeLocalFileTracer, type TraceRecord } from "@t3tools/shared/observability";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as TestClock from "effect/testing/TestClock";
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeUtil from "node:util";

import * as ProcessRunner from "../processRunner.ts";
import { makeWorkspaceCredentials } from "./agentdWorkspaceCredentials.ts";
import { makeWorkspaceGitHub } from "./agentdWorkspaceGitHub.ts";

const CODE = "ABCD-1234";
const TOKEN = "gho_fakeTokenOfTheWorkspace";

// As LibraOS Engine's exec over SSH: the command inside outlives it, and only loses its stdin.
const ENGINE = `#!${process.execPath}
const { spawn } = require("node:child_process");
const { appendFileSync, existsSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const at = (name) => __dirname + "/" + name;
if (args[1] === "exec") {
  const env = { ...process.env, HOME: __dirname, PATH: __dirname + ":" + process.env.PATH, GH_TOKEN: "set-by-a-profile" };
  const inside = spawn(args[4], args.slice(5), { detached: true, stdio: ["pipe", "pipe", "inherit"], env });
  process.stdin.pipe(inside.stdin);
  inside.stdin.on("error", () => {});
  inside.stdout.on("data", (data) =>
    process.stdout.write(data, () => {
      if (!existsSync(at("gone"))) return;
      process.stderr.write(readFileSync(at("gone"), "utf8"), () => process.exit(255));
    }));
  inside.on("close", (code) => process.exit(code ?? 1));
} else if (args[1] === "check") {
  console.log(JSON.stringify({ check: { item: args[3], state: existsSync(at("identity")) ? "ready" : "not_set" } }));
} else {
  appendFileSync(at("identity"), readFileSync(0, "utf8"));
  console.log(JSON.stringify({ set: { item: args[3], state: "set" } }));
}
`;

// \`approve\` is GitHub's page: what is written there is how the person answered.
const GH = `#!/bin/sh
echo "$*" >> "$HOME/gh.log"
case "$1 $2" in
"auth login")
  [ -z "$GH_TOKEN" ] || { echo "The value of the GH_TOKEN environment variable is being used" >&2; exit 1; }
  exec 9<>"$HOME/running"
  echo "! First copy your one-time code: ${CODE}" >&2
  echo "Open this URL to continue in your web browser: https://github.com/login/device" >&2
  read -r answer < "$HOME/approve"
  case "$answer" in
  yes) echo "${TOKEN}" > "$HOME/token" ;;
  *) echo "failed to authenticate via web browser: $answer ${CODE} ${TOKEN}" >&2; exit 1 ;;
  esac ;;
"auth setup-git") [ -s "$HOME/token" ] ;;
"api user") echo 'libraos-github {"id":583231,"login":"ana-example","name":"Ana <Example>"}' ;;
esac
`;

/** A workspace whose \`gh\` is the fake above, reached through the fake Engine. */
const workspace = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "workspace-github-" });
  const file = (name: string) => path.join(home, name);
  yield* fs.writeFileString(file("engine.cjs"), ENGINE, { mode: 0o755 });
  yield* fs.writeFileString(file("gh"), GH, { mode: 0o755 });
  NodeChildProcess.execFileSync("mkfifo", [file("approve"), file("running")]);
  // A failed test leaves no `gh` waiting for its answer; with none waiting the open is refused.
  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      const { O_NONBLOCK, O_WRONLY } = NodeFSP.constants;
      const page = await NodeFSP.open(file("approve"), O_WRONLY | O_NONBLOCK).catch(() => null);
      await page?.writeFile("over\n");
      await page?.close();
    }),
  );
  const { run: runProcess } = yield* ProcessRunner.ProcessRunner;
  const binary = Effect.succeed(file("engine.cjs"));
  const { credential } = makeWorkspaceCredentials({ binary, runProcess });
  const run = yield* makeWorkspaceGitHub({ binary, runProcess, credential });
  const ask = (action: AgentdWorkspaceCredentialInput["action"], attempt?: string) =>
    run({
      name: "dev",
      item: "github-token",
      action,
      ...(attempt === undefined ? {} : { attempt }),
    });
  const read = (name: string) =>
    fs.readFileString(file(name)).pipe(Effect.orElseSucceed(() => null));
  return {
    file,
    read,
    ask,
    /** Resolves once the \`gh\` inside has ended, however it did. */
    ghEnded: NodeFSP.readFile(file("running")),
    answer: (word: string) => Effect.promise(() => NodeFSP.writeFile(file("approve"), `${word}\n`)),
    start: ask("signIn").pipe(Effect.map(attemptOf)),
  };
});

function attemptOf(answer: AgentdWorkspaceCredential): string {
  expect(answer).toMatchObject({ kind: "gitHubCode", userCode: CODE });
  return answer.kind === "gitHubCode" ? answer.attempt : "";
}

const SIGNED_IN = { kind: "gitHubSignedIn", login: "ana-example" };

it.layer(
  ProcessRunner.layer.pipe(
    Layer.provideMerge(NodeServices.layer),
    Layer.merge(SecureRandom.layerWebCrypto),
  ),
)("signing a workspace in to GitHub", (it) => {
  it.effect("shows the code, then the account, with git and its identity set inside", () =>
    Effect.gen(function* () {
      const dev = yield* workspace();
      const attempt = yield* dev.start;
      yield* dev.answer("yes");
      expect(yield* dev.ask("signInWait", attempt)).toEqual(SIGNED_IN);
      expect((yield* dev.read("gh.log"))?.split("\n").slice(0, 2)).toEqual([
        "auth login --hostname github.com --git-protocol https --web --skip-ssh-key",
        "auth setup-git --hostname github.com",
      ]);
      expect(yield* dev.read("identity")).toBe(
        "Ana Example\n583231+ana-example@users.noreply.github.com\n",
      );
    }),
  );

  it.effect("leaves a git identity that is set as it is", () =>
    Effect.gen(function* () {
      const dev = yield* workspace();
      yield* Effect.promise(() => NodeFSP.writeFile(dev.file("identity"), "theirs"));
      const attempt = yield* dev.start;
      yield* dev.answer("yes");
      expect(yield* dev.ask("signInWait", attempt)).toEqual(SIGNED_IN);
      expect(yield* dev.read("identity")).toBe("theirs");
    }),
  );

  it.effect.each([
    ["The authorization request was denied. (access_denied)", "github_declined"],
    ["This 'device_code' has expired. (expired_token)", "github_code_expired"],
    ["context deadline exceeded", "github_code_expired"],
    ["error connecting to api.github.com", "failed"],
  ] as const)("ends when GitHub says %s, and can start again", ([said, code]) =>
    Effect.gen(function* () {
      const dev = yield* workspace();
      const attempt = yield* dev.start;
      yield* dev.answer(said);
      const end = yield* dev.ask("signInWait", attempt);
      expect(end).toMatchObject({ kind: "error", error: { code } });
      expect(JSON.stringify(end)).not.toMatch(/ABCD|gho_/);
      const again = yield* dev.start;
      yield* dev.answer("yes");
      expect(yield* dev.ask("signInWait", again)).toEqual(SIGNED_IN);
    }),
  );

  it.effect("Cancel ends the gh inside too, so the code signs nothing in later", () =>
    Effect.gen(function* () {
      const dev = yield* workspace();
      const attempt = yield* dev.start;
      const waiting = yield* dev.ask("signInWait", attempt).pipe(Effect.forkChild);
      const cancelled = { kind: "error", error: { code: "github_cancelled" } };
      expect(yield* dev.ask("signInCancel", attempt)).toMatchObject(cancelled);
      expect(yield* Fiber.join(waiting)).toMatchObject(cancelled);
      yield* Effect.promise(() => dev.ghEnded);
      expect(yield* dev.read("token")).toBeNull();
    }),
  );

  it.effect.each([
    ['workspace "dev" is unknown on this Engine root', "not_found"],
    ["workspace dev is saved, not running", "not_running"],
    ["the command in the workspace ended with no exit status: EOF", "unreachable"],
  ] as const)("says so when the workspace goes away: %s", ([said, code]) =>
    Effect.gen(function* () {
      const dev = yield* workspace();
      yield* Effect.promise(() => NodeFSP.writeFile(dev.file("gone"), `workspace exec: ${said}\n`));
      const end = yield* dev.ask("signInWait", yield* dev.start);
      expect(end).toMatchObject({ kind: "error", error: { code } });
      yield* Effect.promise(() => dev.ghEnded);
    }),
  );

  it.effect("two starts at once show one code, and both hear how it ended", () =>
    Effect.gen(function* () {
      const dev = yield* workspace();
      const [one, two] = yield* Effect.all([dev.start, dev.start], { concurrency: "unbounded" });
      expect(two).toBe(one);
      yield* dev.answer("yes");
      const ends = yield* Effect.all([dev.ask("signInWait", one), dev.ask("signInWait", two)], {
        concurrency: "unbounded",
      });
      expect(ends).toEqual([SIGNED_IN, SIGNED_IN]);
      expect((yield* dev.read("gh.log"))?.match(/auth login/g)).toHaveLength(1);
      // Over now: neither a late Cancel nor a stale page's wait undoes or repeats it.
      expect(yield* dev.ask("signInCancel", one)).toEqual(SIGNED_IN);
    }),
  );

  it.effect("puts neither the code nor the token in a log or the server's traces", () =>
    Effect.gen(function* () {
      const logged: unknown[] = [];
      const logger = Logger.make(({ message, cause }) => void logged.push(message, cause));
      const traced: TraceRecord[] = [];
      const tracer = yield* makeLocalFileTracer({
        filePath: "unused",
        maxBytes: 1024,
        maxFiles: 1,
        batchWindowMs: 1000,
        sink: {
          filePath: "unused",
          push: (record) => traced.push(record),
          flush: Effect.void,
          flushSync: () => {},
          close: () => Effect.void,
        },
      });
      yield* Effect.gen(function* () {
        const dev = yield* workspace();
        for (const word of ["yes", "access_denied"]) {
          const attempt = yield* dev.start;
          yield* dev.answer(word);
          yield* dev.ask("signInWait", attempt);
        }
      }).pipe(
        Effect.provide(Logger.layer([logger, Logger.tracerLogger])),
        Effect.provideService(References.MinimumLogLevel, "All"),
        Effect.withTracer(tracer),
      );
      expect(traced.map((span) => span.name)).toContain("AgentdWorkspaceGitHub.run");
      const seen = NodeUtil.inspect([logged, traced], { depth: null, maxArrayLength: null });
      expect(seen).not.toContain(CODE);
      expect(seen).not.toContain(TOKEN);
    }),
  );

  it.effect("gives up on a workspace that shows no code", () =>
    Effect.gen(function* () {
      const run = yield* makeWorkspaceGitHub({
        binary: Effect.succeed("engine"),
        runProcess: () => Effect.never,
        credential: () => Effect.never,
      });
      const start = yield* run({ name: "dev", item: "github-token", action: "signIn" }).pipe(
        Effect.forkChild,
      );
      yield* TestClock.adjust("90 seconds");
      expect(yield* Fiber.join(start)).toMatchObject({ kind: "error", error: { code: "failed" } });
    }),
  );
});
