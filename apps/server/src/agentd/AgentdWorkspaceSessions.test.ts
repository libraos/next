// @effect-diagnostics nodeBuiltinImport:off - a stand-in Engine, run by Node from a temporary home, answers `workspace dash`.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { TerminalAttachStreamEvent } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as TerminalManager from "../terminal/Manager.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import {
  AgentdWorkspaceSessions,
  dashLineOf,
  forwardLineOf,
  layer,
  sshCommandLine,
  typeBehindClear,
  withForwards,
} from "./AgentdWorkspaceSessions.ts";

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
    expect(dashLineOf(line)).toEqual({ kind: "dash", address: "127.0.0.1:41234", signInUrl: LINK });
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

// Run as `node workspace dash NAME --json` from the home folder: one JSON line with the sign-in
// link, then it serves until its stdin closes, as Engine's dash does.
const FAKE_ENGINE = `
console.log(JSON.stringify({ dash: { name: process.argv[3], sign_in_url: ${JSON.stringify(LINK)} } }));
process.stdin.on("end", () => process.exit(0));
process.stdin.resume();
`;

describe("AgentdWorkspaceSessions dash", () => {
  const sessions = Effect.gen(function* () {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-dash-"));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
    );
    NodeFS.writeFileSync(NodePath.join(home, "workspace"), FAKE_ENGINE);
    const context = yield* Layer.build(layer).pipe(
      Effect.provideService(AgentdBridge, { binary: Effect.succeed(process.execPath) } as never),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provide(NodeServices.layer),
    );
    const service = Context.get(context, AgentdWorkspaceSessions);
    return (open: boolean, local: boolean) =>
      service
        .session({ name: "dev", kind: "dash", open }, local)
        .pipe(Effect.provideService(TerminalManager.TerminalManager, {} as never));
  });

  it.effect("gives this computer's desktop app the one-time link and its address", () =>
    Effect.gen(function* () {
      const session = yield* sessions;
      expect(yield* session(true, true)).toEqual({
        kind: "dash",
        address: "127.0.0.1:41234",
        signInUrl: LINK,
      });
      expect((yield* session(false, true)).kind).toBe("closed");
    }).pipe(Effect.scoped),
  );

  it.effect("gives any other client only the address, never the one-time link", () =>
    Effect.gen(function* () {
      const session = yield* sessions;
      const opened = yield* session(true, false);
      expect(opened).toEqual({ kind: "dash", address: "127.0.0.1:41234" });
      expect(JSON.stringify(opened)).not.toContain("code=");
      expect((yield* session(false, false)).kind).toBe("closed");
    }).pipe(Effect.scoped),
  );
});

describe("forwardLineOf", () => {
  it("reads where the forward listens on this computer", () => {
    const line = JSON.stringify({
      forward: {
        local_address: "127.0.0.1:3001",
        local_port: 3001,
        remote_port: 3000,
        requested_local_port: 3000,
        moved: true,
      },
    });
    expect(forwardLineOf(line, 3000)).toEqual({
      kind: "forward",
      port: 3000,
      localAddress: "127.0.0.1:3001",
    });
  });

  it("passes on Engine's refusal when nothing listens on the port", () => {
    const line = JSON.stringify({
      error: { code: "remote_not_listening", message: "Nothing listens on 3000 in dev." },
    });
    expect(forwardLineOf(line, 3000)).toEqual({
      kind: "error",
      error: { code: "remote_not_listening", message: "Nothing listens on 3000 in dev." },
    });
  });

  it("skips lines it doesn't know, and refuses an address that isn't this computer's", () => {
    expect(forwardLineOf(JSON.stringify({ ended: "stdin" }), 3000)).toBeNull();
    expect(forwardLineOf(JSON.stringify({ event: "refused" }), 3000)).toBeNull();
    expect(forwardLineOf("not json", 3000)).toBeNull();
    const elsewhere = JSON.stringify({ forward: { local_address: "0.0.0.0:3000" } });
    expect(forwardLineOf(elsewhere, 3000)?.kind).toBe("error");
  });
});

describe("withForwards", () => {
  it("marks this workspace's forwards and keeps one whose port is no longer listed", () => {
    const forwards = new Map([
      ["forward:dev:3000", "127.0.0.1:3000"],
      ["forward:dev:9229", "127.0.0.1:9229"],
      ["forward:dev2:8080", "127.0.0.1:8080"],
    ]);
    const listed = [
      { port: 8080, process: "node", localAddress: null },
      { port: 3000, process: "vite", localAddress: null },
    ];
    expect(withForwards("dev", listed, forwards)).toEqual([
      { port: 3000, process: "vite", localAddress: "127.0.0.1:3000" },
      { port: 8080, process: "node", localAddress: null },
      { port: 9229, process: null, localAddress: "127.0.0.1:9229" },
    ]);
  });
});
