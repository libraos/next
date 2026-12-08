import { describe, expect, it } from "@effect/vitest";
import type { TerminalAttachStreamEvent } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import type * as TerminalManager from "../terminal/Manager.ts";
import { dashLineOf, sshCommandLine, typeBehindClear } from "./AgentdWorkspaceSessions.ts";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

const CLEAR = String.raw`printf '\033[H\033[2J\033[3J'`;

describe("sshCommandLine", () => {
  it("clears, then replaces a posix shell with the SSH session, quoting the Engine's path", () => {
    expect(sshCommandLine("/opt/my engine/libraos-engine", "dev", "/bin/zsh")).toBe(
      `${CLEAR}; exec '/opt/my engine/libraos-engine' workspace ssh dev`,
    );
    expect(sshCommandLine("/tmp/it's/libraos-engine", "dev", "/bin/bash")).toBe(
      `${CLEAR}; exec '/tmp/it'\\''s/libraos-engine' workspace ssh dev`,
    );
  });

  it("uses each Windows shell's own clear and way to run a quoted path", () => {
    const engine = "C:\\Program Files\\LibraOS\\libraos-engine.exe";
    expect(sshCommandLine(engine, "dev", "C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe(
      `Clear-Host; & '${engine}' workspace ssh dev`,
    );
    expect(sshCommandLine(engine, "dev", "C:\\Windows\\System32\\cmd.exe")).toBe(
      `cls & "${engine}" workspace ssh dev`,
    );
  });

  it("escapes for fish, whose single quotes take backslash escapes", () => {
    expect(sshCommandLine("/a\\b/it's", "dev", "/usr/bin/fish")).toBe(
      `${CLEAR}; exec '/a\\\\b/it\\'s' workspace ssh dev`,
    );
  });
});

describe("typeBehindClear", () => {
  const session = { threadId: "agentd-workspace-dev", terminalId: "ssh" };
  const LINE = "exec '/home/person/bin/libraos-engine' workspace ssh dev";

  /** A shell that echoes what is typed and, when `clears`, then runs the line's clear. */
  function fakeTerminal(clears: boolean) {
    const calls: string[] = [];
    let listener: ((event: TerminalAttachStreamEvent) => Effect.Effect<void>) | null = null;
    const output = (data: string) =>
      listener?.({ type: "output", threadId: session.threadId, terminalId: "ssh", data }) ??
      Effect.void;
    const terminals: Pick<
      TerminalManager.TerminalManager["Service"],
      "observeStream" | "write" | "clear"
    > = {
      observeStream: (_input, next) =>
        Effect.sync(() => {
          listener = next;
          calls.push("observe");
          return () => {
            listener = null;
            calls.push("stop");
          };
        }),
      write: ({ data }) =>
        Effect.gen(function* () {
          calls.push("write");
          yield* output(`person@computer ~ % ${data}`);
          if (clears) yield* output("\u001b[H\u001b[2J\u001b[3J");
        }),
      clear: () => Effect.sync(() => void calls.push("clear")),
    };
    return { calls, terminals };
  }

  it.effect("drops the echoed line once its clear has run, before handing over", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal(true);
      yield* typeBehindClear(terminals, session, LINE);
      expect(calls).toEqual(["observe", "write", "stop", "clear"]);
    }),
  );

  it.effect("still drops it when no clear is seen, after a while", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal(false);
      const fiber = yield* typeBehindClear(terminals, session, LINE).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(calls).toEqual(["observe", "write"]);
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(fiber);
      expect(calls).toEqual(["observe", "write", "stop", "clear"]);
    }),
  );
});

describe("dashLineOf", () => {
  it("reads the one-time sign-in link", () => {
    const line = JSON.stringify({
      dash: { name: "dev", url: "http://127.0.0.1:41234", sign_in_url: LINK, pid: 7 },
    });
    expect(dashLineOf(line)).toEqual({ kind: "dash", signInUrl: LINK });
  });

  it("passes on Engine's refusal", () => {
    const line = JSON.stringify({
      error: { code: "agent_terminal", message: "Run this from your own terminal." },
    });
    expect(dashLineOf(line)).toEqual({
      kind: "error",
      error: { code: "agent_terminal", message: "Run this from your own terminal." },
    });
  });

  it("refuses a link that isn't the loopback sign-in link", () => {
    for (const sign_in_url of [
      "http://evil.example.com/login?code=0123456789abcdef0123456789abcdef",
      "http://127.0.0.1:41234/login?code=short",
      `${LINK}&next=http://example.com`,
    ])
      expect(dashLineOf(JSON.stringify({ dash: { sign_in_url } }))?.kind).toBe("error");
  });

  it("skips what isn't JSON", () => {
    expect(dashLineOf("starting tunnel…")).toBeNull();
  });
});
