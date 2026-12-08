import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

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
