// oxlint-disable effecttsgo/node-builtin-import -- the checkout script runs in a real shell and Git
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { AgentdWorkspaceActionResult, AgentdWorkspaceToSet } from "@t3tools/contracts/agentd";

import { credentialAnswerOf, makeWorkspaceCredentials } from "./agentdWorkspaceCredentials.ts";

const out = (stdout: unknown, code = 0, stderr = "") => ({
  stdout: typeof stdout === "string" ? stdout : JSON.stringify(stdout),
  stderr,
  code,
});

describe("credentialAnswerOf", () => {
  it("reads check's state, with the reason only when not ready", () => {
    expect(
      credentialAnswerOf(out({ check: { name: "dev", item: "git-identity", state: "ready" } })),
    ).toEqual({ kind: "state", state: "ready", reason: null, here: null });
    expect(
      credentialAnswerOf(
        out({
          check: { name: "dev", item: "model-key", state: "not_signed_in", reason: "no key" },
        }),
      ),
    ).toEqual({ kind: "state", state: "not_signed_in", reason: "no key", here: null });
  });

  it("reads where a ready item comes from, and nothing Engine doesn't name", () => {
    expect(
      credentialAnswerOf(
        out({ check: { item: "model-key", state: "ready", source: "workspace_key" } }),
      ),
    ).toEqual({ kind: "state", state: "ready", reason: null, source: "workspace_key", here: null });
    expect(
      credentialAnswerOf(
        out({ check: { item: "git-identity", state: "ready", source: "console" } }),
      ),
    ).toMatchObject({ source: "console" });
    expect(
      credentialAnswerOf(
        out({ check: { item: "git-identity", state: "ready", source: "elsewhere" } }),
      ),
    ).not.toHaveProperty("source");
  });

  it("reads a word it doesn't know as unknown", () => {
    expect(
      credentialAnswerOf(out({ check: { item: "github-token", state: "maybe" } })),
    ).toMatchObject({ kind: "state", state: "unknown" });
  });

  it("reads set's and clear's answers", () => {
    expect(
      credentialAnswerOf(out({ set: { name: "dev", item: "model-key", state: "set" } })),
    ).toMatchObject({ kind: "state", state: "set" });
    expect(
      credentialAnswerOf(out({ set: { name: "dev", item: "model-key", state: "cleared" } })),
    ).toMatchObject({ kind: "state", state: "cleared" });
  });

  it("passes on Engine's refusal with its code", () => {
    expect(
      credentialAnswerOf(
        out({ error: { code: "invalid_value", message: "A git email has one @." } }, 1),
      ),
    ).toEqual({
      kind: "error",
      error: { code: "invalid_value", message: "A git email has one @." },
    });
  });

  it("says to update an Engine that has no workspace set", () => {
    const answer = credentialAnswerOf(out("", 2, 'unknown command "set" for "workspace"'));
    expect(answer.kind === "error" && answer.error.message).toContain("Update LibraOS Engine");
  });
});

type Call = { command: string; args: ReadonlyArray<string>; stdin: string | undefined };

function fakeRunner(answers: Record<string, ReturnType<typeof out>>) {
  const calls: Array<Call> = [];
  const credentials = makeWorkspaceCredentials({
    binary: Effect.succeed("/opt/engine"),
    runProcess: (input) => {
      calls.push({ command: input.command, args: input.args, stdin: input.stdin });
      const key = [input.command, ...input.args].join(" ");
      const answer = Object.entries(answers).find(([prefix]) => key.startsWith(prefix))?.[1];
      return Effect.succeed({
        ...(answer ?? out("", 1)),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
      } as never);
    },
  });
  return { calls, credentials };
}

describe("makeWorkspaceCredentials", () => {
  it.effect("sends the value on stdin only, never in an argument", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        "/opt/engine workspace set": out({ set: { item: "git-identity", state: "set" } }),
      });
      const answer = yield* credentials.credential({
        name: "dev",
        item: "git-identity",
        action: "set",
        value: "Ana Example\nana@example.com",
      });
      expect(answer).toMatchObject({ kind: "state", state: "set" });
      expect(calls).toEqual([
        {
          command: "/opt/engine",
          args: ["workspace", "set", "dev", "git-identity", "--json"],
          stdin: "Ana Example\nana@example.com\n",
        },
      ]);
    }),
  );

  it.effect("clears without stdin", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        "/opt/engine workspace set": out({ set: { item: "model-key", state: "cleared" } }),
      });
      yield* credentials.credential({ name: "dev", item: "model-key", action: "clear" });
      expect(calls).toEqual([
        {
          command: "/opt/engine",
          args: ["workspace", "set", "dev", "model-key", "--clear", "--json"],
          stdin: undefined,
        },
      ]);
    }),
  );

  it.effect("a git identity check offers this computer's git name and email", () =>
    Effect.gen(function* () {
      const { credentials } = fakeRunner({
        "/opt/engine workspace check": out({ check: { item: "git-identity", state: "not_set" } }),
        "git config --global --get user.name": out("Ana Example\n"),
        "git config --global --get user.email": out("ana@example.com\n"),
      });
      const answer = yield* credentials.credential({
        name: "dev",
        item: "git-identity",
        action: "check",
      });
      expect(answer).toMatchObject({
        state: "not_set",
        here: { gitName: "Ana Example", gitEmail: "ana@example.com", githubAccount: null },
      });
    }),
  );

  it.effect("copies this computer's GitHub token straight into set's stdin", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        "gh auth token --hostname github.com": out("gho_exampletoken\n"),
        "/opt/engine workspace set": out({ set: { item: "github-token", state: "set" } }),
      });
      const answer = yield* credentials.credential({
        name: "dev",
        item: "github-token",
        action: "copy",
      });
      expect(answer).toMatchObject({ kind: "state", state: "set" });
      expect(calls.at(-1)).toEqual({
        command: "/opt/engine",
        args: ["workspace", "set", "dev", "github-token", "--json"],
        stdin: "gho_exampletoken\n",
      });
    }),
  );

  it.effect("says so when this computer has no GitHub sign-in to copy", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({});
      const answer = yield* credentials.credential({
        name: "dev",
        item: "github-token",
        action: "copy",
      });
      expect(answer.kind).toBe("error");
      expect(calls.map((call) => call.command)).toEqual(["gh"]);
    }),
  );

  it.effect("refuses a set with no value before running Engine", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({});
      const answer = yield* credentials.credential({
        name: "dev",
        item: "model-key",
        action: "set",
        value: "  ",
      });
      expect(answer).toMatchObject({ kind: "error", error: { code: "invalid_value" } });
      expect(calls).toEqual([]);
    }),
  );
});

const OPENED = {
  name: "dev",
  state: "running",
  repo: null,
  problem: null,
  spentToday: null,
  spentMonth: null,
  limitPerDay: 20,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: true,
} as const;

const TO_SET = {
  git: {
    item: "git_identity",
    reason: "git has no name or email inside",
    oneOf: true,
    commands: [{ where: "here", command: "libraos-engine workspace set dev git-identity" }],
  },
  github: {
    item: "github",
    reason: "gh inside has no GitHub token git uses",
    oneOf: true,
    commands: [{ where: "inside", command: "gh auth login" }],
  },
  model: {
    item: "model_sign_in",
    reason: "no model sign-in inside",
    oneOf: true,
    commands: [{ where: "inside", command: "claude" }],
  },
} satisfies Record<string, AgentdWorkspaceToSet>;

const opened = (toSet?: ReadonlyArray<AgentdWorkspaceToSet>) =>
  ({
    kind: "workspace",
    workspace: OPENED,
    ...(toSet === undefined ? {} : { toSet }),
  }) satisfies AgentdWorkspaceActionResult;

const HERE_ANSWERS = {
  "git config --global --get user.name": out("Ana Example\n"),
  "git config --global --get user.email": out("ana@example.com\n"),
  "gh auth token --hostname github.com": out("gho_exampletoken\n"),
};

const sets = (calls: ReadonlyArray<Call>) =>
  calls.filter((call) => call.args[1] === "set").map((call) => call.args[3]);

describe("fillAfterOpen", () => {
  it.effect("sets this computer's git identity when Engine still lists it, and drops it", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set dev git-identity": out({ set: { state: "set" } }),
      });
      const result = yield* credentials.fillAfterOpen(opened([TO_SET.git, TO_SET.model]), false);
      expect(result).toEqual({
        ...opened([TO_SET.model]),
        filled: [{ item: "git-identity", error: null }],
      });
      expect(calls.find((call) => call.args[1] === "set")).toEqual({
        command: "/opt/engine",
        args: ["workspace", "set", "dev", "git-identity", "--json"],
        stdin: "Ana Example\nana@example.com\n",
      });
    }),
  );

  it.effect(
    "leaves the git identity alone when Engine doesn't list it, as when Console gave it",
    () =>
      Effect.gen(function* () {
        const { calls, credentials } = fakeRunner(HERE_ANSWERS);
        const result = yield* credentials.fillAfterOpen(opened([TO_SET.model]), false);
        expect(result).toEqual(opened([TO_SET.model]));
        expect(calls).toEqual([]);
      }),
  );

  it.effect("never copies GitHub without the person's tick", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set": out({ set: { state: "set" } }),
      });
      const result = yield* credentials.fillAfterOpen(opened([TO_SET.git, TO_SET.github]), false);
      expect(sets(calls)).toEqual(["git-identity"]);
      expect(calls.some((call) => call.command === "gh")).toBe(false);
      expect(result.kind === "workspace" && result.toSet).toEqual([TO_SET.github]);
    }),
  );

  it.effect("copies GitHub with the tick when Engine still lists it, the token on stdin only", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set": out({ set: { state: "set" } }),
      });
      const result = yield* credentials.fillAfterOpen(opened([TO_SET.git, TO_SET.github]), true);
      expect(result).toEqual({
        ...opened([]),
        filled: [
          { item: "git-identity", error: null },
          { item: "github-token", error: null },
        ],
      });
      expect(calls.find((call) => call.args[3] === "github-token")).toEqual({
        command: "/opt/engine",
        args: ["workspace", "set", "dev", "github-token", "--json"],
        stdin: "gho_exampletoken\n",
      });
    }),
  );

  it.effect("doesn't copy GitHub when Engine doesn't list it, even with the tick", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner(HERE_ANSWERS);
      yield* credentials.fillAfterOpen(opened([]), true);
      expect(calls).toEqual([]);
    }),
  );

  it.effect("keeps the open when a set fails, saying why without the token", () =>
    Effect.gen(function* () {
      const { credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set dev git-identity": out(
          { error: { code: "unreachable", message: "The workspace didn't answer." } },
          1,
        ),
        "/opt/engine workspace set dev github-token": out(
          { error: { code: "set_failed", message: "gh refused gho_exampletoken" } },
          1,
        ),
      });
      const result = yield* credentials.fillAfterOpen(opened([TO_SET.git, TO_SET.github]), true);
      expect(result).toEqual({
        ...opened([TO_SET.git, TO_SET.github]),
        filled: [
          {
            item: "git-identity",
            error: { code: "unreachable", message: "The workspace didn't answer." },
          },
          { item: "github-token", error: { code: "set_failed", message: "gh refused [redacted]" } },
        ],
      });
    }),
  );

  it.effect("sets nothing when this computer has no git name or email", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({});
      const result = yield* credentials.fillAfterOpen(opened([TO_SET.git]), false);
      expect(result).toEqual(opened([TO_SET.git]));
      expect(sets(calls)).toEqual([]);
    }),
  );

  it.effect(
    "asks Engine first when its open names nothing to set, setting only what's not set",
    () =>
      Effect.gen(function* () {
        const { calls, credentials } = fakeRunner({
          ...HERE_ANSWERS,
          "/opt/engine workspace check dev git-identity": out({ check: { state: "not_set" } }),
          "/opt/engine workspace check dev github-token": out({
            check: { state: "ready", source: "console" },
          }),
          "/opt/engine workspace set": out({ set: { state: "set" } }),
        });
        const result = yield* credentials.fillAfterOpen(opened(), true);
        expect(sets(calls)).toEqual(["git-identity"]);
        expect(result).toEqual({ ...opened(), filled: [{ item: "git-identity", error: null }] });
      }),
  );

  it.effect("passes any other answer on untouched", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner(HERE_ANSWERS);
      const refused = { kind: "error", error: { code: "failed", message: "no" } } as const;
      expect(yield* credentials.fillAfterOpen(refused, true)).toEqual(refused);
      expect(calls).toEqual([]);
    }),
  );
});

const withRepo = (toSet: ReadonlyArray<AgentdWorkspaceToSet>) =>
  ({
    ...opened(toSet),
    workspace: { ...OPENED, repo: "example/app" },
  }) satisfies AgentdWorkspaceActionResult;

const { PATH } = process.env;

describe("checking the repository out", () => {
  it.effect("follows a GitHub sign-in brought in after the open skipped the clone", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set": out({ set: { state: "set" } }),
        "/opt/engine workspace exec": out("Cloning into 'src/app'...\n"),
      });
      const result = yield* credentials.fillAfterOpen(withRepo([TO_SET.github]), true);
      expect(result).toMatchObject({ checkout: { error: null } });
      expect(calls.at(-1)).toEqual({
        command: "/opt/engine",
        args: [
          "workspace",
          "exec",
          "dev",
          "--",
          "sh",
          "-c",
          expect.stringContaining("else gh repo clone example/app src/app; fi"),
        ],
        stdin: undefined,
      });
    }),
  );

  it.effect("keeps the open when it fails, with the end of what the workspace said", () =>
    Effect.gen(function* () {
      const { credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set": out({ set: { state: "set" } }),
        "/opt/engine workspace exec": out("", 1, "Cloning into 'src/app'...\nNot Found\n"),
      });
      const result = yield* credentials.fillAfterOpen(withRepo([TO_SET.github]), true);
      expect(result).toMatchObject({
        kind: "workspace",
        checkout: { error: { code: "failed", message: "Cloning into 'src/app'...\nNot Found" } },
      });
    }),
  );

  it.effect("runs nothing without a repository, or when GitHub could not be brought in", () =>
    Effect.gen(function* () {
      const brought = fakeRunner({
        ...HERE_ANSWERS,
        "/opt/engine workspace set": out({ set: { state: "set" } }),
      });
      const none = yield* brought.credentials.fillAfterOpen(opened([TO_SET.github]), true);
      const refused = fakeRunner(HERE_ANSWERS);
      const failed = yield* refused.credentials.fillAfterOpen(withRepo([TO_SET.github]), true);
      expect(none).not.toHaveProperty("checkout");
      expect(failed).not.toHaveProperty("checkout");
      expect([...brought.calls, ...refused.calls].some((call) => call.args[1] === "exec")).toBe(
        false,
      );
    }),
  );

  it.effect("runs on its own, as a retry or after GitHub was set later", () =>
    Effect.gen(function* () {
      const done = fakeRunner({ "/opt/engine workspace exec": out("") });
      expect(yield* done.credentials.checkout("dev", "example/app")).toEqual({
        kind: "checked_out",
        name: "dev",
        repo: "example/app",
      });
      const failed = fakeRunner({ "/opt/engine workspace exec": out("", 1) });
      expect(yield* failed.credentials.checkout("dev", "example/app")).toMatchObject({
        kind: "error",
        error: { code: "failed" },
      });
    }),
  );

  it.effect("gets a public repository without a GitHub sign-in, and says when it needs one", () =>
    Effect.gen(function* () {
      const signedOut = out("", 4, "To get started with GitHub CLI, please run:  gh auth login");
      const plain = (said: string, code: number) =>
        makeWorkspaceCredentials({
          binary: Effect.succeed("/opt/engine"),
          runProcess: ({ args }) =>
            Effect.succeed(
              (args
                .at(-1)!
                .includes(
                  "GIT_TERMINAL_PROMPT=0 git clone https://github.com/example/app.git src/app",
                )
                ? out("", code, said)
                : signedOut) as never,
            ),
        }).checkout("dev", "example/app");
      expect(yield* plain("Cloning into 'src/app'...", 0)).toMatchObject({ kind: "checked_out" });
      const refusal = yield* plain(
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
        128,
      );
      expect(refusal).toMatchObject({ kind: "error", error: { code: "github_sign_in_needed" } });
      expect(JSON.stringify(refusal)).not.toContain("gh auth");
      expect(yield* plain("fatal: Could not resolve host: github.com", 128)).toMatchObject({
        error: { code: "failed", message: "fatal: Could not resolve host: github.com" },
      });
    }),
  );

  it.effect("names a repository the signed-in account can't read, unless Console gave access", () =>
    Effect.gen(function* () {
      const checkout = (source: string, said: string) =>
        fakeRunner({
          "/opt/engine workspace exec": out("", 1, said),
          "/opt/engine workspace check": out({ check: { state: "ready", source } }),
        }).credentials.checkout("dev", "example/app");
      const unknown =
        "GraphQL: Could not resolve to a Repository with the name 'example/app'. (repository)";
      const refusal = yield* checkout("person", unknown);
      expect(refusal).toMatchObject({ kind: "error", error: { code: "github_no_access" } });
      expect(JSON.stringify(refusal)).toContain("example/app");
      expect(yield* checkout("person", "remote: Repository not found.")).toMatchObject({
        error: { code: "github_no_access" },
      });
      expect(yield* checkout("console", unknown)).toMatchObject({
        error: { code: "failed", message: unknown },
      });
      expect(yield* checkout("person", "fatal: early EOF")).toMatchObject({
        error: { code: "failed" },
      });
    }),
  );

  it.effect("runs one at a time in a workspace", () =>
    Effect.gen(function* () {
      const cloned = yield* Deferred.make<void>();
      let running = 0;
      const { checkout } = makeWorkspaceCredentials({
        binary: Effect.succeed("/opt/engine"),
        runProcess: () =>
          Effect.gen(function* () {
            running += 1;
            expect(running).toBe(1);
            yield* Deferred.await(cloned);
            running -= 1;
            return out("") as never;
          }),
      });
      const both = yield* Effect.all(
        [checkout("dev", "example/app"), checkout("dev", "example/app")],
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.succeed(cloned, undefined);
      expect((yield* Fiber.join(both)).map(({ kind }) => kind)).toEqual([
        "checked_out",
        "checked_out",
      ]);
    }),
  );

  /** The real script and Git, in a home folder of its own. */
  const workspaceHome = Effect.gen(function* () {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "workspace-checkout-"));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
    );
    const bin = NodePath.join(home, "bin");
    NodeFS.mkdirSync(bin);
    const install = (name: string, script: string) =>
      NodeFS.writeFileSync(NodePath.join(bin, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    install("libraos-engine", "");
    const env = { PATH: `${bin}:${PATH}`, HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
    const sh = (script: string) =>
      NodeChildProcess.spawnSync("sh", ["-c", script], { cwd: home, env, encoding: "utf8" });
    const { checkout } = makeWorkspaceCredentials({
      binary: Effect.succeed("/opt/engine"),
      runProcess: ({ args }) =>
        Effect.sync(() => {
          const ran = sh(args.at(-1)!);
          return out(ran.stdout, ran.status ?? 1, ran.stderr) as never;
        }),
    });
    return { sh, install, checkout: checkout("dev", "alice/app") };
  });
  const CHECKED_OUT = { kind: "checked_out", name: "dev", repo: "alice/app" };
  const NOT_THAT_ONE = {
    kind: "error",
    error: {
      code: "failed",
      message:
        "The folder ~/src/app in workspace dev isn’t a checkout of alice/app, so nothing was changed there. Rename or move that folder in the workspace, then try again.",
    },
  };

  it.effect.each([
    ["https://github.com/alice/app.git", true],
    ["https://github.com/Alice/App", true],
    ["https://x-access-token:gho_example@github.com/alice/app.git", true],
    ["git@github.com:alice/app.git", true],
    ["ssh://git@ssh.github.com:443/alice/app.git", true],
    ["https://github.com/bob/app.git", false],
    ["https://github.com/malice/app.git", false],
    ["https://github.com/alice/app-old.git", false],
    ["https://gitlab.com/alice/app.git", false],
    ["https://evil.github.com/alice/app.git", false],
    ["https://gitlab.com/github.com/alice/app.git", false],
    ["https://attacker.com/github.com/alice/app.git", false],
    ["https://github.com/bob/github.com/alice/app.git", false],
    ["https://bob.example/x@github.com/alice/app.git", false],
    ["https://bob.example?@github.com/alice/app.git", false],
    ["bob.example:x@github.com:alice/app.git", false],
    ["file:///tmp/github.com/alice/app", false],
  ] as const)("takes a folder with the remote %s: %s", ([remote, same]) =>
    Effect.gen(function* () {
      const { sh, checkout } = yield* workspaceHome;
      sh(`git init -q src/app && git -C src/app remote add origin '${remote}'`);
      expect(yield* checkout).toEqual(same ? CHECKED_OUT : NOT_THAT_ONE);
    }),
  );

  const ALICES = "https://github.com/alice/app.git";
  it.effect.each([
    [
      "a plain folder in a parent repository",
      `git init -q . && git remote add origin ${ALICES} && mkdir -p src/app`,
    ],
    [
      "a broken repository in a parent repository",
      `git init -q . && git remote add origin ${ALICES} && mkdir -p src/app/.git`,
    ],
    [
      "a plain folder, with an origin in the global config",
      `git config --global remote.origin.url ${ALICES} && mkdir -p src/app`,
    ],
    [
      "a repository without a remote, with an origin in the global config",
      `git config --global remote.origin.url ${ALICES} && git init -q src/app`,
    ],
    [
      "a remote Git rewrites to another owner's",
      `git init -q src/app && git -C src/app remote add origin ${ALICES} && git config --global url.https://github.com/bob/.insteadOf https://github.com/alice/`,
    ],
  ] as const)("refuses %s", ([, prepare]) =>
    Effect.gen(function* () {
      const { sh, checkout } = yield* workspaceHome;
      expect(sh(prepare).status).toBe(0);
      expect(yield* checkout).toEqual(NOT_THAT_ONE);
    }),
  );

  it.effect("takes a remote Git rewrites to that repository", () =>
    Effect.gen(function* () {
      const { sh, checkout } = yield* workspaceHome;
      sh(
        "git init -q src/app && git -C src/app remote add origin gh:alice/app && git config --global url.https://github.com/.insteadOf gh:",
      );
      expect(yield* checkout).toEqual(CHECKED_OUT);
    }),
  );

  it.effect("refuses another repository that appears before the clone without a sign-in", () =>
    Effect.gen(function* () {
      const { install, checkout } = yield* workspaceHome;
      install(
        "gh",
        "git init -q src/app; git -C src/app remote add origin https://github.com/bob/app.git; echo 'please run:  gh auth login' >&2; exit 4",
      );
      expect(yield* checkout).toEqual(NOT_THAT_ONE);
    }),
  );

  it.effect("refuses anything but OWNER/REPO, which reaches a shell inside", () =>
    Effect.gen(function* () {
      const { calls, credentials } = fakeRunner({});
      const answer = yield* credentials.checkout("dev", "example/app;id");
      expect(answer).toMatchObject({ kind: "error", error: { code: "invalid_value" } });
      expect(calls).toEqual([]);
    }),
  );
});

describe("here", () => {
  it.effect("reads this computer's git identity and GitHub account together", () =>
    Effect.gen(function* () {
      const { credentials } = fakeRunner({
        ...HERE_ANSWERS,
        "gh api user --jq .login": out("ana-example\n"),
      });
      expect(yield* credentials.here()).toEqual({
        gitName: "Ana Example",
        gitEmail: "ana@example.com",
        githubAccount: "ana-example",
      });
    }),
  );

  it.effect("has no GitHub account when gh isn't signed in or answers something else", () =>
    Effect.gen(function* () {
      const { credentials } = fakeRunner({ "gh api user --jq .login": out("not a login\n") });
      expect(yield* credentials.here()).toEqual({
        gitName: "",
        gitEmail: "",
        githubAccount: null,
      });
    }),
  );
});
