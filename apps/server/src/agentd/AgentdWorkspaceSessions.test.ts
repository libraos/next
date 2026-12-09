import { describe, expect, it } from "vite-plus/test";

import {
  dashLineOf,
  forwardLineOf,
  sshCommandLine,
  withForwards,
} from "./AgentdWorkspaceSessions.ts";

const LINK = "http://127.0.0.1:41234/login?code=0123456789abcdef0123456789abcdef";

describe("sshCommandLine", () => {
  it("replaces a posix shell with the SSH session, quoting the Engine's path", () => {
    expect(sshCommandLine("/opt/my engine/libraos-engine", "dev", "/bin/zsh")).toBe(
      "exec '/opt/my engine/libraos-engine' workspace ssh dev",
    );
    expect(sshCommandLine("/tmp/it's/libraos-engine", "dev", "/bin/bash")).toBe(
      "exec '/tmp/it'\\''s/libraos-engine' workspace ssh dev",
    );
  });

  it("uses each Windows shell's own way to run a quoted path", () => {
    const engine = "C:\\Program Files\\LibraOS\\libraos-engine.exe";
    expect(sshCommandLine(engine, "dev", "C:\\Program Files\\PowerShell\\7\\pwsh.exe")).toBe(
      `& '${engine}' workspace ssh dev`,
    );
    expect(sshCommandLine(engine, "dev", "C:\\Windows\\System32\\cmd.exe")).toBe(
      `"${engine}" workspace ssh dev`,
    );
  });

  it("escapes for fish, whose single quotes take backslash escapes", () => {
    expect(sshCommandLine("/a\\b/it's", "dev", "/usr/bin/fish")).toBe(
      "exec '/a\\\\b/it\\'s' workspace ssh dev",
    );
  });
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
