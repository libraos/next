// oxlint-disable effecttsgo/node-builtin-import -- a stand-in Engine, run by Node from a temporary home, answers `workspace dash`.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import {
  AgentdNotFoundError,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceActionResult,
  type AgentdWorkspaceDefaults,
  type AgentdWorkspaceMachine,
  type AgentdWorkspaceMachineInput,
} from "@t3tools/contracts/agentd";
import { type LibraosGatewayCredits, LibraosGatewayError } from "@t3tools/contracts/libraosGateway";
import type { TerminalAttachStreamEvent } from "@t3tools/contracts/terminal";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { generateKeyPair } from "@t3tools/relay-session/noise";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import {
  startTestRelay,
  TEST_ACCOUNT_EMAIL,
  TEST_ACCOUNT_TENANT_ID,
  TEST_CONSOLE_WORKSPACE_ID,
  TEST_DESKTOP_REFRESH_TOKEN,
  TEST_DESKTOP_SIGN_IN_TOKEN,
  TEST_HOST_ID,
  TEST_HOST_TOKEN,
  TEST_MINTED_REFRESH_TOKEN,
  TEST_MINTED_SIGN_IN_TOKEN,
  TEST_REFRESH_TOKEN,
  TEST_SIGN_IN_TOKEN,
  TEST_USER_CODE,
  TEST_WORKSPACE_GATEWAY_KEY,
} from "./relay/testRelay.ts";
import { DEVICE_SESSION_SECRET_NAME } from "../gateway/deviceSession.ts";
import { ACCOUNT_SECRET_NAME } from "../gateway/deviceSignIn.ts";
import * as LibraosGateway from "../gateway/LibraosGateway.ts";
import { PeerRelayError } from "./relay/peerRelay.ts";
import { WorkspacePeerLink } from "./WorkspacePeerLink.ts";
import {
  AgentdWorkspaceSessions,
  dashLineOf,
  forwardLineOf,
  layer,
  layerWithRelease,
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

  /** A shell that echoes what is typed, then prints `chunks` (the line's clear, when it runs). */
  function fakeTerminal(chunks: ReadonlyArray<string> = []) {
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
          for (const chunk of chunks) yield* output(chunk);
        }),
      clear: (_input, options) =>
        Effect.sync(() => {
          // The manager keeps the history when text follows the clear; the shell's echo has none.
          expect(
            "\u001b[H\u001b[2J\u001b[3J".match(options?.unlessShownAfter ?? /$^/),
          ).not.toBeNull();
          expect(`% ${LINE}`.match(options?.unlessShownAfter ?? /$^/)).toBeNull();
          calls.push("clear");
        }),
    };
    return { calls, terminals };
  }

  it.effect("drops the echoed line once its clear has run, before handing over", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal(["\u001b[H\u001b[2J\u001b[3J\u001b[?25h\r\n"]);
      yield* typeBehindClear(terminals, session, LINE);
      expect(calls).toEqual(["observe", "write", "stop", "clear"]);
    }),
  );

  it.effect("sees a clear that a chunk boundary cuts", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal(["\u001b[H\u001b[2", "J\u001b[3J"]);
      yield* typeBehindClear(terminals, session, LINE);
      expect(calls).toEqual(["observe", "write", "stop", "clear"]);
    }),
  );

  it.effect("still drops it when no clear is seen, after a while", () =>
    Effect.gen(function* () {
      const { calls, terminals } = fakeTerminal();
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
    const context = yield* Layer.build(
      layer.pipe(
        Layer.provide(ProcessRunner.layer),
        Layer.provide(ServerConfig.layerTest(home, NodePath.join(home, "t3"))),
      ),
    ).pipe(
      Effect.provideService(AgentdBridge, { binary: Effect.succeed(process.execPath) } as never),
      Effect.provideService(LibraosGateway.LibraosGateway, {} as never),
      Effect.provideService(ServerSecretStore.ServerSecretStore, {} as never),
      Effect.provideService(HostProcess.HomeDirectory, home),
      Effect.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)),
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

// Run as `node workspace exec NAME …` from the home folder: reads the script on its stdin and
// answers as the server's runner and `relay workspace` commands do inside. A file `scenario` makes
// it fail one way; every call is written to `calls`.
const FAKE_MACHINE_ENGINE = `
const fs = require("node:fs");
const [, , sub, name, ...rest] = process.argv;
const scenario = fs.existsSync("scenario") ? fs.readFileSync("scenario", "utf8").trim() : "";
const log = (entry) => fs.appendFileSync("calls", JSON.stringify(entry) + "\\n");
let stdin = "";
process.stdin.on("data", (chunk) => (stdin += chunk));
process.stdin.on("end", async () => {
  const launch = stdin.includes('STATE_KEY="$1"');
  const grant = fs.existsSync("adopted") ? JSON.parse(fs.readFileSync("adopted", "utf8")) : null;
  const gatewayKey = fs.existsSync("gateway-key") ? fs.readFileSync("gateway-key", "utf8") : null;
  log({ sub, name, rest, stdin, ...(launch ? { launchedHostId: grant?.hostId ?? null, launchedGatewayKey: gatewayKey } : {}) });
  if (scenario === "not_running") {
    process.stderr.write("workspace exec: workspace " + name + " is saved, not running, and workspace exec never wakes it: libraos-engine workspace wake " + name + " runs it\\n");
    process.exit(1);
  }
  // Engine's own model key for the workers inside: the key on stdin, kept in "workers-key".
  if (sub === "check") {
    const ready = fs.existsSync("workers-signed-in") || (fs.existsSync("workers-key") && !fs.existsSync("workers-key-unusable"));
    console.log(JSON.stringify({ check: { name, item: rest[0], state: ready ? "ready" : "not_signed_in" } }));
    process.exit(0);
  }
  if (sub === "set") {
    if (scenario === "workers_fail") { console.log(JSON.stringify({ error: { code: "set_failed", message: "Engine refused." } })); process.exit(1); }
    if (rest.includes("--clear")) fs.rmSync("workers-key", { force: true });
    else fs.writeFileSync("workers-key", stdin.trim());
    console.log(JSON.stringify({ set: { name, item: rest[0], state: rest.includes("--clear") ? "cleared" : "set" } }));
    process.exit(0);
  }
  // Whose key the workers hold: the script itself runs, over a home with Engine's key file.
  if (stdin.includes('{"workersKey"')) {
    fs.rmSync("inside-home", { recursive: true, force: true });
    fs.mkdirSync("inside-home/.config/libraos", { recursive: true });
    if (fs.existsSync("workers-key")) fs.copyFileSync("workers-key", "inside-home/.config/libraos/model-key");
    process.stdout.write(require("node:child_process").execFileSync("sh", ["-s"], { input: stdin, env: { ...process.env, HOME: fs.existsSync("no-home") ? undefined : process.cwd() + "/inside-home" } }));
    process.exit(0);
  }
  if (stdin.includes('"installed"')) {
    if (fs.existsSync("installed")) console.log(JSON.stringify({ installed: fs.readFileSync("installed", "utf8") }));
    process.exit(0);
  }
  if (scenario === "mismatch" && /T3_ARCHIVE_VERSION='(?!0\\.7\\.1')/.test(stdin)) {
    process.stderr.write("Checksum mismatch for libraos-next-0.7.2-linux-x64.tar.gz: it is not the archive this app was built with, so it was not unpacked.\\n");
    process.exit(1);
  }
  // The inside server's identity: env-ws and HOSTKEY, or what a test (a copied home) wrote.
  const identity = fs.existsSync("identity")
    ? JSON.parse(fs.readFileSync("identity", "utf8"))
    : { environmentId: "env-ws", hostKey: "HOSTKEY" };
  const version = /^T3_ARCHIVE_VERSION='(.+)'$/m.exec(stdin)?.[1];
  const inside = () => (fs.existsSync("inside") ? JSON.parse(fs.readFileSync("inside", "utf8")) : {});
  if (stdin.includes("relay workspace update-state")) {
    // As the CLI inside answers, and the stop script after it: "inside" is the server running there.
    const { version: from, busy } = inside();
    const update = !from ? { update: "unknown" } : from >= version ? { update: "current" } : busy ? { update: "busy" } : { update: "ready", from };
    console.log(JSON.stringify(update));
    if (update.update === "ready") { fs.writeFileSync("inside", JSON.stringify({ version: null })); console.log('{"stopped":true}'); }
  } else if (launch && /^new_version/.test(scenario) && version === "0.7.2") {
    process.stderr.write(scenario === "new_version_upgrades"
      ? "The remote LibraOS Next server is still upgrading its database. It was left running.\\n"
      : "Remote LibraOS Next server did not become ready on 127.0.0.1:3773.\\n");
    process.exit(1);
  } else if (launch) {
    fs.writeFileSync("runner", version);
    fs.writeFileSync("inside", JSON.stringify({ version }));
    console.log(JSON.stringify({ remotePort: 3773, serverKind: "managed" }));
  }
  else if (stdin.includes("relay workspace identity")) {
    // The setup before it replaces the running server's CLI, and the new one can't migrate under it.
    if (version) fs.writeFileSync("runner", version);
    if (inside().migrates && version > inside().version) { process.stderr.write("Another server owns the database.\\n"); process.exit(1); }
    // A server of this build says whose Gateway key it has; an older one says nothing.
    const gateway = fs.existsSync("own-gateway") ? "own" : gatewayKey !== null ? "handed" : "none";
    console.log(JSON.stringify({
      ...identity, environmentKey: "PEM", relay: grant !== null,
      hostId: grant?.hostId ?? null, relayUrl: grant?.consoleUrl ?? null,
      ...(fs.existsSync("gateway-aware") ? { gateway } : {}),
    }));
  } else if (stdin.includes("relay workspace renew")) {
    const n = (identity.renewed ?? 0) + 1;
    fs.writeFileSync("identity", JSON.stringify({ environmentId: "env-new-" + n, hostKey: "HOSTKEY-NEW-" + n, renewed: n }));
    fs.rmSync("adopted", { force: true });
    console.log('{"renewed":true}');
  } else if (stdin.includes("relay workspace adopt")) {
    const grant = JSON.parse(stdin.split("\\n").find((line) => line.startsWith("{")));
    if (scenario === "adopt_fails") { process.stderr.write("cannot keep " + grant.hostToken + "\\n"); process.exit(1); }
    fs.writeFileSync("adopted", JSON.stringify(grant));
    if (scenario === "adopt_unanswered") process.exit(1);
    console.log(JSON.stringify({ adopted: true, hostId: "h" }));
  } else if (stdin.includes("relay workspace gateway")) {
    const handed = JSON.parse(stdin.split("\\n").find((line) => line.startsWith("{")));
    if (scenario === "gateway_fails") { process.stderr.write("cannot keep " + handed.key + "\\n"); process.exit(1); }
    if (fs.existsSync("own-gateway")) console.log('{"gateway":"kept"}');
    else { fs.writeFileSync("gateway-key", handed.key); console.log('{"gateway":"stored"}'); }
  } else if (stdin.includes("relay workspace model-gateway")) {
    if (scenario === "marker_fails") { process.stderr.write("Could not keep the gateway here.\\n"); process.exit(1); }
    const told = stdin.split("\\n").find((line) => line.startsWith("{"));
    fs.writeFileSync("model-gateway", told);
    const held = fs.existsSync("workers-key") ? fs.readFileSync("workers-key", "utf8") : null;
    const given = (JSON.parse(told).givenKeyHints ?? []).some((hint) => held?.startsWith(hint));
    console.log(JSON.stringify({ modelGateway: "on", workersKey: held === null ? "none" : given ? "given" : "other" }));
  } else if (stdin.includes("relay workspace proof-key")) {
    // The server's device proof key: a proof made by it for Console's binding route, then the answer.
    const step = JSON.parse(stdin.split("\\n").find((line) => line.startsWith("{")));
    if (step.binding) { fs.writeFileSync("proof-binding", step.binding); console.log(JSON.stringify({ binding: step.binding })); }
    else {
      const crypto = require("node:crypto");
      if (!fs.existsSync("proof-key")) fs.writeFileSync("proof-key", JSON.stringify(crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ format: "jwk" })));
      const jwk = JSON.parse(fs.readFileSync("proof-key", "utf8"));
      const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const head = part({ typ: "dpop+jwt", alg: "ES256", jwk: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y } });
      const claims = part({ htm: "POST", htu: step.consoleUrl + "/v1/device/proof-key", jti: crypto.randomUUID(), iat: Math.floor(Date.now() / 1000) });
      const signature = crypto.sign("sha256", Buffer.from(head + "." + claims), { key: crypto.createPrivateKey({ key: jwk, format: "jwk" }), dsaEncoding: "ieee-p1363" });
      console.log(JSON.stringify({ binding: "new", proof: head + "." + claims + "." + signature.toString("base64url") }));
    }
  } else if (stdin.includes("relay workspace pair")) {
    const grant = JSON.parse(fs.readFileSync("adopted", "utf8"));
    const host = scenario === "other_host" ? "fedcba9876543210fedcba9876543210" : grant.hostId;
    const fragment = new URLSearchParams({ token: "ABCD2345EFGH", relay: grant.consoleUrl, host, hk: identity.hostKey, dt: "lrd_" + "A".repeat(43) });
    if (scenario === "invalid_device_grant") fragment.set("dt", "invalid-grant");
    if (scenario === "relay_path") fragment.set("relay", grant.consoleUrl + "/other");
    const query = scenario === "pair_query" ? "?label=Workspace" : "";
    if (scenario === "pair_fails") { process.stderr.write("pairing " + fragment + "\\n"); process.exit(1); }
    // As inside: the relay mints the link's device token for a host it knows; without one, no link.
    const minted = scenario === "relay_unreachable" ? null : await fetch(grant.consoleUrl + "/relay/v1/devices", {
      method: "POST", headers: { authorization: "Bearer " + grant.hostToken, "content-type": "application/json" }, body: "{}",
    }).catch(() => null);
    if (minted?.ok !== true) { console.log('{"pairingUrl":null}'); process.exit(0); }
    console.log(JSON.stringify({ pairingUrl: "https://" + host + ".relay.invalid/pair" + query + "#" + fragment }));
  }
  else if (stdin.includes("relay workspace forget")) { fs.rmSync("adopted", { force: true }); console.log('{"forgotten":true}'); }
  else if (stdin.includes('{"stopped":true}')) console.log('{"stopped":true}');
  process.exit(0);
});
`;

type MachineAction = Exclude<AgentdWorkspaceMachineInput, { action: "routes" }>["action"];

const PIN = "a".repeat(64);
const RELEASE = {
  archiveVersion: "0.7.2",
  releaseBaseUrl: "https://releases.example.test/next",
  archiveSha256: { "linux-x64": PIN },
};

const workspace = (state: AgentdWorkspace["state"]): AgentdWorkspace => ({
  name: "dev",
  state,
  repo: null,
  problem: null,
  spentToday: null,
  spentMonth: null,
  limitPerDay: null,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: true,
});

describe("AgentdWorkspaceSessions machine", () => {
  const machines = (options: {
    readonly scenario?: string;
    readonly state?: AgentdWorkspace["state"];
    readonly engine?: boolean;
    /** Signed in to LibraOS on this computer, as the account that approves (the default). */
    readonly signedIn?: string | null;
    readonly signedInTenant?: string;
    /** The inside server's identity, as when its home was copied from another computer. */
    readonly identity?: { readonly environmentId: string; readonly hostKey: string };
    /** This computer's own environment id and relay host key. */
    readonly here?: { readonly environmentId: string; readonly hostKey?: string };
    readonly copiedHostId?: string;
    /** The server inside says whose Gateway key it has, and Console makes keys for workspaces. */
    readonly gateway?: boolean;
    /** Engine's workers inside have a sign-in of the person's own (the default), or no model. */
    readonly workers?: "signed_in" | "missing";
    /** Engine names the workspace's Console id, as for a LibraOS Cloud workspace. */
    readonly consoleId?: string;
    /** This computer's own sign-in, kept as a sign-in on this build keeps it; absent: none kept. */
    readonly deviceSession?: { readonly accessExpiresAt?: number; readonly refreshToken?: string };
    /** Engine says the workspace was opened on the person's own gateway, at this origin if named. */
    readonly ownGateway?: string | null;
    /**
     * LibraOS says the account's models run on its company gateway, at this address if named;
     * "unreadable": it can't be asked.
     */
    readonly companyGateway?: string | null | undefined;
    /** Where Engine's `workspace defaults` says new workspaces open; absent: it doesn't say. */
    readonly opensOn?: { readonly provider: "cloud" | "gateway"; readonly gateway: string };
    /** The person set another gateway while the server was installed: Engine's list now names this. */
    readonly ownGatewayOnceInstalled?: string;
  }) =>
    Effect.gen(function* () {
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-machine-"));
      // The in-repo test relay stands in for the Console: device sign-in, host registration, sign-out.
      const consoleRelay = yield* Effect.acquireRelease(
        Effect.promise(() => startTestRelay()),
        (relay) => Effect.promise(() => relay.close()),
      );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true })),
      );
      NodeFS.writeFileSync(NodePath.join(home, "workspace"), FAKE_MACHINE_ENGINE);
      if (options.scenario !== undefined)
        NodeFS.writeFileSync(NodePath.join(home, "scenario"), options.scenario);
      if (options.identity !== undefined)
        NodeFS.writeFileSync(NodePath.join(home, "identity"), JSON.stringify(options.identity));
      if (options.gateway === true) {
        NodeFS.writeFileSync(NodePath.join(home, "gateway-aware"), "");
        consoleRelay.makeGatewayKeys();
      }
      if (options.workers !== "missing")
        NodeFS.writeFileSync(NodePath.join(home, "workers-signed-in"), "");
      if (options.copiedHostId !== undefined)
        NodeFS.writeFileSync(
          NodePath.join(home, "adopted"),
          JSON.stringify({
            consoleUrl: consoleRelay.url,
            hostId: options.copiedHostId,
          }),
        );
      // This computer's server state: its environment id and, when it is a relay host, its key.
      const stateDir = NodePath.join(home, "t3", "userdata");
      NodeFS.mkdirSync(NodePath.join(stateDir, "relay"), { recursive: true });
      NodeFS.writeFileSync(
        NodePath.join(stateDir, "environment-id"),
        `${options.here?.environmentId ?? "env-here"}\n`,
      );
      if (options.here?.hostKey !== undefined)
        NodeFS.writeFileSync(NodePath.join(stateDir, "relay", "host-key"), options.here.hostKey);
      const missing = new AgentdNotFoundError({ message: "LibraOS Engine was not found on PATH." });
      // Engine's `workspace rm`: what it was asked, and whether it removes the workspace.
      const actions: Array<AgentdWorkspaceActionInput> = [];
      let removes = true;
      let renew = (): AgentdWorkspaceActionResult => ({ kind: "key", renewed: false });
      let ownGateway = options.ownGateway;
      let keyLeaving: string | null = null;
      const libraosGateway = {
        companyKeyLeaving: Effect.sync(() => keyLeaving),
        credits:
          options.companyGateway === "unreadable"
            ? Effect.fail(new LibraosGatewayError({ message: "LibraOS could not read" }))
            : Effect.succeed(
                (options.companyGateway === undefined
                  ? { availableUsd: 0 }
                  : {
                      gateway: { url: options.companyGateway, message: "On your company gateway." },
                    }) as LibraosGatewayCredits,
              ),
      };
      const bridge = {
        workspaceDefaults: () =>
          Effect.sync(() => {
            ownGateway = options.ownGatewayOnceInstalled ?? ownGateway;
            return (
              options.opensOn === undefined
                ? { state: "unsupported" }
                : { state: "read", ...options.opensOn }
            ) as AgentdWorkspaceDefaults;
          }),
        workspaceAction: (input: AgentdWorkspaceActionInput) =>
          Effect.sync(() => {
            actions.push(input);
            if (input.action === "wake")
              return { kind: "workspace", workspace: workspace("running") };
            if (input.action === "renewKey") return renew();
            return removes
              ? { kind: "removed", name: input.name, gatewayConfirmed: true, remains: [] }
              : { kind: "error", error: { code: "failed", message: "Engine refused." } };
          }),
        binary: options.engine === false ? Effect.fail(missing) : Effect.succeed(process.execPath),
        workspaces: () =>
          options.engine === false
            ? Effect.fail(missing)
            : Effect.succeed({
                state: "listed",
                workspaces: [
                  {
                    ...workspace(options.state ?? "running"),
                    ...(options.consoleId === undefined ? {} : { consoleId: options.consoleId }),
                    ...(ownGateway === undefined ? {} : { ownGateway: { origin: ownGateway } }),
                  },
                ],
              }),
      };
      // This computer's link to the workspace: what it was made with, and each end of it.
      const linked: Array<unknown> = [];
      const dropped: Array<string> = [];
      let linkFailure: PeerRelayError | null = null;
      const peerLink = WorkspacePeerLink.of({
        ensure: (workspace, pairing) =>
          pairing.pipe(
            Effect.flatMap(({ route, pairingCode }) =>
              linkFailure === null
                ? Effect.sync(() => void linked.push({ workspace, route, pairingCode }))
                : Effect.fail(linkFailure),
            ),
          ),
        drop: (environmentId) => Effect.sync(() => void dropped.push(environmentId)),
      });
      const secrets = new Map<string, Uint8Array>();
      // While recording, the store as it is after each write: where a crash could leave it.
      let snapshots: Array<Map<string, Uint8Array>> | null = null;
      // While set, reading these names fails as a locked keyring does.
      const unreadable = new Set<string>();
      const signedIn = options.signedIn === undefined ? TEST_ACCOUNT_EMAIL : options.signedIn;
      if (signedIn !== null)
        secrets.set(
          ACCOUNT_SECRET_NAME,
          new TextEncoder().encode(
            JSON.stringify({
              keyId: "k",
              email: signedIn,
              workspace: "",
              tenantId: options.signedInTenant ?? TEST_ACCOUNT_TENANT_ID,
            }),
          ),
        );
      if (options.deviceSession !== undefined)
        secrets.set(
          DEVICE_SESSION_SECRET_NAME,
          new TextEncoder().encode(
            JSON.stringify({
              consoleUrl: consoleRelay.url,
              email: TEST_ACCOUNT_EMAIL,
              tenantId: TEST_ACCOUNT_TENANT_ID,
              accessToken: TEST_DESKTOP_SIGN_IN_TOKEN,
              refreshToken: options.deviceSession.refreshToken ?? TEST_DESKTOP_REFRESH_TOKEN,
              accessExpiresAt: options.deviceSession.accessExpiresAt ?? Number.MAX_SAFE_INTEGER,
            }),
          ),
        );
      const secretStore = ServerSecretStore.ServerSecretStore.of({
        get: (name) =>
          unreadable.has(name)
            ? Effect.fail(
                new ServerSecretStore.SecretStoreReadError({ resource: name, cause: "locked" }),
              )
            : Effect.sync(() => Option.fromUndefinedOr(secrets.get(name))),
        set: (name, value) =>
          Effect.sync(() => {
            secrets.set(name, value);
            snapshots?.push(new Map(secrets));
          }),
        remove: (name) =>
          Effect.sync(() => {
            secrets.delete(name);
            snapshots?.push(new Map(secrets));
          }),
        create: (name, value) => Effect.sync(() => void secrets.set(name, value)),
        getOrCreateRandom: () => Effect.die("unused"),
      });
      const build = Effect.gen(function* () {
        const context = yield* Layer.build(
          layerWithRelease(RELEASE).pipe(
            Layer.provide(ProcessRunner.layer),
            Layer.provide(ServerConfig.layerTest(home, NodePath.join(home, "t3"))),
          ),
        ).pipe(
          Effect.provideService(AgentdBridge, bridge as never),
          Effect.provideService(LibraosGateway.LibraosGateway, libraosGateway as never),
          Effect.provideService(HostProcess.HomeDirectory, home),
          Effect.provideService(HostProcess.Environment, {
            LIBRAOS_DEV_CONSOLE_ORIGIN: consoleRelay.url,
          }),
          Effect.provideService(ServerSecretStore.ServerSecretStore, secretStore),
          Effect.provideService(WorkspacePeerLink, peerLink),
          Effect.provide(Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)),
        );
        return Context.get(context, AgentdWorkspaceSessions);
      });
      // The first service's own scope, so a test can end it as a crash would.
      const firstScope = yield* Scope.make();
      yield* Effect.addFinalizer(() => Scope.close(firstScope, Exit.void));
      const service = yield* build.pipe(Scope.provide(firstScope));
      const calls = () => {
        const file = NodePath.join(home, "calls");
        return NodeFS.existsSync(file)
          ? NodeFS.readFileSync(file, "utf8")
              .trim()
              .split("\n")
              .map((line) => JSON.parse(line) as Record<string, unknown>)
          : [];
      };
      return {
        run: (action: MachineAction, local: boolean | string = true) =>
          service.machine({ name: "dev", action }, local === true ? "desktop" : local || null),
        remove: () => service.act({ name: "dev", action: "rm" }),
        wake: () => service.act({ name: "dev", action: "wake" }),
        open: () => service.act({ name: "cloud-2", action: "open" }),
        renewKey: () => service.act({ name: "dev", action: "renewKey" }),
        list: () => service.list(),
        routes: (
          removed?: ReadonlyArray<{ environmentId: string; relayHostId: string }>,
          local = true,
        ) =>
          service.machine(
            { action: "routes", ...(removed ? { removed } : {}) },
            local ? "desktop" : null,
          ),
        actions,
        linked,
        dropped,
        failLinks: (error: PeerRelayError) => void (linkFailure = error),
        /** What Engine's `workspace renew-key` does. */
        onRenewKey: (next: typeof renew) => void (renew = next),
        engineRefusesRemove: () => void (removes = false),
        /** Engine's list says the workspace is on the person's own gateway from now on. */
        onOwnGateway: (origin: string | null) => void (ownGateway = origin),
        /** Engine still holds the company key of an account signed out here. */
        companyKeyLeaves: (origin: string | null) => void (keyLeaving = origin),
        /** Ends the first service and its background retries, as the process ending does. */
        crash: () => Scope.close(firstScope, Exit.void),
        /** Records the store after each write until `stop` is called, which answers them. */
        recordWrites: () => {
          const taken: Array<Map<string, Uint8Array>> = [];
          snapshots = taken;
          return () => {
            snapshots = null;
            return taken;
          };
        },
        calls,
        consoleRelay,
        secrets,
        unreadable,
        home,
        /** A new service over the same home and secret store, as after an app restart. */
        restart: () =>
          build.pipe(
            Effect.map((restarted) => ({
              run: (action: MachineAction, local = true) =>
                restarted.machine({ name: "dev", action }, local ? "desktop" : null),
              routes: (removed?: ReadonlyArray<{ environmentId: string; relayHostId: string }>) =>
                restarted.machine({ action: "routes", ...(removed ? { removed } : {}) }, "desktop"),
              cleanup: (done?: ReadonlyArray<string>) =>
                restarted.machine({ action: "cleanup", ...(done ? { done } : {}) }, null),
              secrets,
            })),
          ),
      };
    });

  /** Connect, approve at once, and finish: what the desktop app does around the browser. */
  const connectApproved = (run: (action: MachineAction) => Effect.Effect<AgentdWorkspaceMachine>) =>
    Effect.gen(function* () {
      const started = yield* run("connect");
      expect(started).toMatchObject({ kind: "signIn", name: "dev", userCode: TEST_USER_CODE });
      // The test Console answers each poll at once; its interval is one second.
      const finishing = yield* run("await").pipe(Effect.forkChild);
      yield* TestClock.adjust("2 seconds");
      return yield* Fiber.join(finishing);
    });

  it.effect(
    "signs the workspace in, registers it with its own keys, hands in only its host token on stdin, and pairs through the relay",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({});
        const logged = vi.spyOn(console, "log");
        const connected = yield* connectApproved(run);
        logged.mockRestore();
        expect(connected).toMatchObject({
          kind: "connected",
          name: "dev",
          environmentId: "env-ws",
        });
        // The link leads to the registered host through the Console's relay.
        const link = connected.kind === "connected" ? new URL(connected.pairingUrl) : null;
        expect(link?.hostname).toBe(`${TEST_HOST_ID}.relay.invalid`);
        // The Console got the workspace's own keys, never this computer's.
        expect(consoleRelay.registrations.map((body) => JSON.parse(body))).toEqual([
          {
            device_name: "Workspace dev",
            host_key: "HOSTKEY",
            environment_id: "env-ws",
            environment_key: "PEM",
          },
        ]);
        const all = calls();
        expect(all.map((call) => call.sub)).toEqual(["exec", "exec", "exec", "exec"]);
        const [identity, adopt, launch, pairing] = all;
        const script = String(identity?.stdin);
        expect(script).toContain(PIN);
        expect(script).toContain("T3_ARCHIVE_VERSION='0.7.2'");
        expect(String(launch?.stdin)).toContain('AGENTD_BIN="$INSIDE_ENGINE"');
        expect(launch?.launchedHostId).toBe(TEST_HOST_ID);
        expect(String(identity?.stdin)).toContain("relay workspace identity");
        // The token's script runs in a plain sh: no login profile runs before it.
        expect(adopt?.rest).toEqual(["--", "sh", "-s"]);
        expect(String(pairing?.stdin)).toContain("relay workspace pair");
        // No forward: the workspace is reached through the relay alone.
        expect(all.some((call) => call.sub === "forward")).toBe(false);
        // The host token goes in on stdin only; no sign-in token or refresh token goes in at all.
        expect(String(adopt?.stdin)).toContain(TEST_HOST_TOKEN);
        for (const call of all) {
          expect(JSON.stringify(call.rest)).not.toContain(TEST_HOST_TOKEN);
          for (const token of [TEST_SIGN_IN_TOKEN, TEST_REFRESH_TOKEN])
            expect(JSON.stringify(call)).not.toContain(token);
        }
        // Not in an answer, not logged.
        expect(JSON.stringify(connected)).not.toContain(TEST_HOST_TOKEN);
        expect(JSON.stringify(logged.mock.calls)).not.toContain(TEST_HOST_TOKEN);
        // This computer keeps the workspace's refresh token, to revoke the host later.
        const kept = new TextDecoder().decode(secrets.get("libraos-workspace-host-dev"));
        expect(JSON.parse(kept)).toMatchObject({
          hostId: TEST_HOST_ID,
          refreshToken: TEST_REFRESH_TOKEN,
        });
        const status = yield* run("status", false);
        expect(status).toEqual({
          kind: "status",
          name: "dev",
          environmentId: "env-ws",
          relayHostId: TEST_HOST_ID,
        });
        expect(JSON.stringify(status)).not.toContain(TEST_REFRESH_TOKEN);
        // Connecting again pairs through the registered relay with no second sign-in.
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.registrations).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  /** Advances the clock to the next retry, then waits for its try: status takes the same lock. */
  const retryAt = (
    run: (action: "status", local: boolean) => Effect.Effect<AgentdWorkspaceMachine>,
    duration: Duration.Input,
  ) => TestClock.adjust(duration).pipe(Effect.andThen(run("status", false)));

  const record = (secrets: Map<string, Uint8Array>) => {
    const raw = secrets.get("libraos-workspace-host-dev");
    return raw === undefined
      ? null
      : (JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>);
  };

  const ROUTE = { environmentId: "env-ws", relayHostId: TEST_HOST_ID };

  const expireSavedAccessSoon = Effect.fnUntraced(function* (secrets: Map<string, Uint8Array>) {
    const now = yield* Clock.currentTimeMillis;
    secrets.set(
      "libraos-workspace-host-dev",
      new TextEncoder().encode(
        JSON.stringify({ ...record(secrets), accessExpiresAt: now + 1_000 }),
      ),
    );
  });

  /** What each `workspace exec` ran inside, by its script. */
  const step = (call: Record<string, unknown>) => {
    const stdin = String(call.stdin);
    if (call.sub === "check") return "workers?";
    if (call.sub === "set")
      return Array.isArray(call.rest) && call.rest.includes("--clear")
        ? "workers clear"
        : "workers";
    if (stdin.includes('{"workersKey"')) return "workers held?";
    return (
      /relay workspace (\w+)/.exec(stdin)?.[1] ??
      (stdin.includes('STATE_KEY="$1"')
        ? "launch"
        : stdin.includes('{"stopped":true}')
          ? "stop"
          : "other")
    );
  };

  const DESKTOP_KEY = "lk_this-computers-own-key-0123";

  it.effect(
    "gives the workspace's server a Gateway key of its own, made with its sign-in and named after it, on stdin only, and revokes it before signing the workspace out",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({ gateway: true });
        // This computer's own connected key never goes in.
        secrets.set("libraos-gateway-key", new TextEncoder().encode(DESKTOP_KEY));
        const logged = vi.spyOn(console, "log");
        const connected = yield* connectApproved(run);
        const status = yield* run("status", false);
        logged.mockRestore();
        expect(connected).toMatchObject({ kind: "connected", environmentId: "env-ws" });
        // The workspace's own sign-in (s1) made it, as it registered the host.
        expect(consoleRelay.gatewayKeys()).toEqual([
          {
            id: "gk1",
            key: TEST_WORKSPACE_GATEWAY_KEY,
            name: "LibraOS Next in workspace dev",
            deviceName: "Workspace dev",
            session: "s1",
            revoked: false,
          },
        ]);
        const all = calls();
        // Handed in before the server starts, which adds the Gateway agents as it does.
        expect(all.map(step)).toEqual([
          "identity",
          "adopt",
          "workers?",
          "gateway",
          "proof",
          "proof",
          "stop",
          "launch",
          "pair",
        ]);
        // The server's device proof key is bound to the workspace's own sign-in (cloud#917).
        expect(consoleRelay.proofKeys()).toEqual([
          { session: "s1", thumbprint: expect.any(String) },
        ]);
        expect(String(all[5]?.stdin)).toContain('{"binding":"bound"}');
        const handed = all[3];
        expect(handed?.rest).toEqual(["--", "sh", "-s"]);
        expect(String(handed?.stdin)).toContain(TEST_WORKSPACE_GATEWAY_KEY);
        expect(all[7]?.launchedGatewayKey).toBe(TEST_WORKSPACE_GATEWAY_KEY);
        for (const { rest, stdin } of all) {
          expect(JSON.stringify([rest, stdin])).not.toContain(DESKTOP_KEY);
          if (stdin !== handed?.stdin)
            expect(JSON.stringify([rest, stdin])).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
        }
        expect(JSON.stringify(handed?.rest)).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
        // Never in an answer a client gets, a log line, or this computer's record, which keeps its id.
        for (const shown of [connected, status, logged.mock.calls])
          expect(JSON.stringify(shown)).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk1", revoke: "none" });
        expect(JSON.stringify(record(secrets))).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
        // Connecting again leaves the key the server has.
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.gatewayKeys()).toHaveLength(1);
        // Disconnect revokes it while the sign-in can, then signs the workspace out.
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(consoleRelay.gatewayKeys()[0]?.revoked).toBe(true);
        const requests = consoleRelay.requests;
        expect(requests.indexOf("DELETE /v1/gateway-keys/gk1")).toBeGreaterThan(-1);
        expect(requests.indexOf("DELETE /v1/gateway-keys/gk1")).toBeLessThan(
          requests.indexOf("POST /v1/device/sign-out"),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says which key to revoke in Console when LibraOS refuses to revoke the workspace's, and still ends its remote access",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets, home } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        consoleRelay.refuseGatewayKeyDeletes(403);
        const keyLeft = "LibraOS Next in workspace dev";
        // Not a plain success: the answer names the key still working, by its name in Console.
        expect(yield* run("disconnect")).toEqual({
          kind: "disconnected",
          name: "dev",
          environmentId: "env-ws",
          relayHostId: TEST_HOST_ID,
          gatewayKeyLeft: keyLeft,
        });
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([false]);
        expect(NodeFS.existsSync(NodePath.join(home, "gateway-key"))).toBe(true);
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(record(secrets)).toBeNull();
        // The row says so whenever it reads the workspace, until it is connected again.
        expect(yield* run("status", false)).toEqual({
          kind: "status",
          name: "dev",
          environmentId: null,
          gatewayKeyLeft: keyLeft,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tries a refused key again while the sign-out is retried, and stops naming it once revoked",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        consoleRelay.refuseGatewayKeyDeletes(403);
        consoleRelay.failSignOuts(1);
        expect(yield* run("disconnect")).toMatchObject({
          kind: "disconnecting",
          gatewayKeyLeft: "LibraOS Next in workspace dev",
        });
        // Only Console's confirmation lets its id go.
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk1", revoke: "pending" });
        // The sign-out's 503 asked for 7 seconds.
        yield* retryAt(run, "7 seconds");
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(yield* run("status", false)).toEqual({
          kind: "status",
          name: "dev",
          environmentId: null,
        });
      }).pipe(Effect.scoped),
  );

  /** A key LibraOS refused, as Console's API keys page shows it: by name and first characters. */
  const KEY_LEFT = { keyName: "LibraOS Next in workspace dev", hint: "lk_test-w" };
  const keyLeftInCleanup = (id: string, consoleUrl: string) => ({
    key: `gateway-key:${id}`,
    name: "dev",
    ...KEY_LEFT,
    account: {
      id: `${TEST_ACCOUNT_TENANT_ID}:${TEST_ACCOUNT_EMAIL.toLowerCase()}`,
      consoleUrl,
    },
  });

  it.effect.each([
    { end: "disconnect", kind: "shared" },
    { end: "remove", kind: "shared" },
    { end: "disconnect", kind: "workers-only" },
    { end: "remove", kind: "workers-only" },
  ] as const)(
    "keeps naming a $kind key LibraOS refused on $end once the host is gone, across a restart, until the person says it is revoked",
    ({ end, kind }) =>
      Effect.gen(function* () {
        const { run, remove, home, consoleRelay, secrets, restart } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        // With the person's own key in the server, the workspace's key is its workers' alone.
        if (kind === "workers-only") NodeFS.writeFileSync(NodePath.join(home, "own-gateway"), "");
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(record(secrets)).toMatchObject({ workersKey: true, gatewayKeyId: "gk1" });
        consoleRelay.refuseGatewayKeyDeletes(403);
        const outcome = yield* end === "disconnect" ? run("disconnect") : remove();
        // The sign-in is out and its record gone with the host: nothing here can revoke the key.
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([false]);
        expect(record(secrets)).toBeNull();
        expect(retiredKeys(secrets)).toEqual([]);
        expect(outcome).toMatchObject(
          end === "remove"
            ? { kind: "removed", gatewayConfirmed: true, gatewayKeysLeft: [KEY_LEFT] }
            : { kind: "disconnected", gatewayKeyLeft: KEY_LEFT.keyName },
        );
        const restarted = yield* restart();
        expect(yield* restarted.cleanup()).toEqual({
          kind: "cleanup",
          workspaces: [],
          gatewayKeys: [keyLeftInCleanup("gk1", consoleRelay.url)],
        });
        expect(yield* restarted.cleanup(["gateway-key:gk1"])).toEqual({
          kind: "cleanup",
          workspaces: [],
        });
        expect(yield* restarted.cleanup()).toEqual({ kind: "cleanup", workspaces: [] });
      }).pipe(Effect.scoped),
  );

  it.effect.each(["disconnect", "remove"] as const)(
    "names a replaced key LibraOS refused on %s, and not the current one it revoked",
    (end) =>
      Effect.gen(function* () {
        const { run, remove, home, consoleRelay, secrets, restart } = yield* machines({
          gateway: true,
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        NodeFS.rmSync(NodePath.join(home, "workers-signed-in"));
        // Setting the workers up replaces the server's key, and Console can't revoke the old one yet.
        consoleRelay.refuseGatewayKeyDeletes(503);
        expect(yield* run("gateway")).toMatchObject({ workers: "set" });
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk2", oldGatewayKeyIds: ["gk1"] });
        consoleRelay.refuseGatewayKeyDelete("gk1", 403);
        const outcome = yield* end === "disconnect" ? run("disconnect") : remove();
        expect(consoleRelay.gatewayKeys().map(({ id, revoked }) => ({ id, revoked }))).toEqual([
          { id: "gk1", revoked: false },
          { id: "gk2", revoked: true },
        ]);
        expect(consoleRelay.hostRevoked()).toBe(true);
        if (end === "remove")
          expect(outcome).toMatchObject({ kind: "removed", gatewayKeysLeft: [KEY_LEFT] });
        const restarted = yield* restart();
        expect(yield* restarted.cleanup()).toMatchObject({
          gatewayKeys: [keyLeftInCleanup("gk1", consoleRelay.url)],
        });
      }).pipe(Effect.scoped),
  );

  const OWN_GATEWAY = "https://gateway.example.com";

  it.effect(
    "a workspace on the person's own gateway takes that gateway's models inside, and LibraOS makes it no key (core#2138)",
    () =>
      Effect.gen(function* () {
        const { run, wake, calls, consoleRelay, home, secrets } = yield* machines({
          gateway: true,
          ownGateway: OWN_GATEWAY,
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // The relay registration and sign-in are as for any workspace; no Console key is made.
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(consoleRelay.gatewayKeys()).toEqual([]);
        expect(consoleRelay.requests.some((request) => request.includes("gateway-keys"))).toBe(
          false,
        );
        expect(calls().map(step)).toEqual([
          "update",
          "identity",
          "adopt",
          "model",
          "workers?",
          "launch",
          "pair",
        ]);
        // The server is told the gateway it was opened on; no key goes in, Engine's stays inside.
        expect(
          JSON.parse(NodeFS.readFileSync(NodePath.join(home, "model-gateway"), "utf8")),
        ).toEqual({ origin: OWN_GATEWAY });
        expect(NodeFS.existsSync(NodePath.join(home, "gateway-key"))).toBe(false);
        expect(record(secrets)?.gatewayKeyId).toBeUndefined();
        // So do a wake and the app's ask, which start nothing again.
        let before = calls().length;
        yield* wake();
        expect(calls().slice(before).map(step)).toEqual([
          "update",
          "identity",
          "model",
          "workers?",
          "launch",
        ]);
        before = calls().length;
        expect(yield* run("gateway")).toEqual({
          kind: "gateway",
          name: "dev",
          gateway: "workspace",
          workers: "ready",
          restarted: false,
        });
        expect(calls().slice(before).map(step)).toEqual([
          "update",
          "identity",
          "model",
          "workers?",
        ]);
        expect(consoleRelay.gatewayKeys()).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves a workspace an earlier build gave a LibraOS key to its own gateway, and revokes that key (core#2138)",
    () =>
      Effect.gen(function* () {
        // Connected by 0.9.3, which took every workspace for a LibraOS Cloud one.
        const { run, calls, consoleRelay, home, secrets, onOwnGateway } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk1", workersKey: true });
        // This build reads Engine's word that the workspace is on the person's own gateway.
        onOwnGateway(null);
        const before = calls().length;
        expect((yield* run("connect")).kind).toBe("connected");
        // The server restarts to drop the handed key; Engine's workers drop the one set here.
        expect(calls().slice(before).map(step)).toEqual([
          "update",
          "identity",
          "model",
          "workers clear",
          "stop",
          "workers?",
          "launch",
          "pair",
        ]);
        expect(
          JSON.parse(NodeFS.readFileSync(NodePath.join(home, "model-gateway"), "utf8")),
        ).toEqual({ origin: null, givenKeyHints: ["lk_test-w"] });
        expect(NodeFS.existsSync(NodePath.join(home, "workers-key"))).toBe(false);
        expect(consoleRelay.gatewayKeys().map(({ id, revoked }) => ({ id, revoked }))).toEqual([
          { id: "gk1", revoked: true },
        ]);
        const kept = record(secrets);
        expect(kept?.gatewayKeyId).toBeUndefined();
        expect(kept?.oldGatewayKeyIds).toBeUndefined();
        expect(kept?.workersKey).toBeUndefined();
        expect(consoleRelay.gatewayKeys()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps a workers key the person set after an earlier build gave its own, through a disconnect too (core#2138)",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, home, secrets, onOwnGateway } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(record(secrets)?.workersKey).toBe(true);
        // Set in Machines, or by Engine's own command: the same file inside, and no word of it here.
        const workersKey = NodePath.join(home, "workers-key");
        NodeFS.writeFileSync(workersKey, "lk_person-own-key");
        onOwnGateway(null);
        const before = calls().length;
        expect((yield* run("connect")).kind).toBe("connected");
        expect(NodeFS.readFileSync(workersKey, "utf8")).toBe("lk_person-own-key");
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
        expect(record(secrets)?.workersKey).toBeUndefined();
        yield* run("disconnect");
        expect(NodeFS.readFileSync(workersKey, "utf8")).toBe("lk_person-own-key");
        expect(calls().slice(before).map(step)).not.toContain("workers clear");
      }).pipe(Effect.scoped),
  );

  it.effect.each([{ left: "the key" }, { left: "only the settings naming it" }])(
    "clears the workers key it gave at the next connect when Engine left $left at the move (core#2138)",
    ({ left }) =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, home, secrets, onOwnGateway } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        onOwnGateway(null);
        const scenario = NodePath.join(home, "scenario");
        const workersKey = NodePath.join(home, "workers-key");
        NodeFS.writeFileSync(scenario, "workers_fail");
        expect((yield* run("connect")).kind).toBe("connected");
        // The key is revoked all the same; the record still knows it from one the person sets.
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
        expect(record(secrets)?.workersKey).toBe(true);
        NodeFS.rmSync(scenario);
        if (left !== "the key") NodeFS.rmSync(workersKey);
        const before = calls().length;
        expect((yield* run("connect")).kind).toBe("connected");
        expect(calls().slice(before).map(step)).toContain("workers clear");
        expect(NodeFS.existsSync(workersKey)).toBe(false);
        expect(record(secrets)?.workersKey).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { end: "disconnect", holds: "the person's" },
    { end: "remove", holds: "the person's" },
    { end: "disconnect", holds: "its own" },
    { end: "remove", holds: "its own" },
  ] as const)(
    "$end after a move whose clear failed leaves the workers $holds key as it should (core#2143)",
    ({ end, holds }) =>
      Effect.gen(function* () {
        const { run, remove, calls, home, secrets, onOwnGateway } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        onOwnGateway(null);
        const scenario = NodePath.join(home, "scenario");
        const workersKey = NodePath.join(home, "workers-key");
        NodeFS.writeFileSync(scenario, "workers_fail");
        expect((yield* run("connect")).kind).toBe("connected");
        // The clear failed, so the record still says this computer set the workers' key.
        expect(record(secrets)?.workersKey).toBe(true);
        NodeFS.rmSync(scenario);
        // Set in Machines since: the same file inside, and no word of it here.
        if (holds === "the person's") NodeFS.writeFileSync(workersKey, "lk_person-own-key");
        const before = calls().length;
        expect((yield* end === "disconnect" ? run("disconnect") : remove()).kind).toBe(
          end === "disconnect" ? "disconnected" : "removed",
        );
        if (holds === "the person's") {
          expect(NodeFS.readFileSync(workersKey, "utf8")).toBe("lk_person-own-key");
          expect(calls().slice(before).map(step)).not.toContain("workers clear");
        } else expect(NodeFS.existsSync(workersKey)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "Engine puts the gateway's key in for the workers once the move cleared LibraOS's (core#2143)",
    () =>
      Effect.gen(function* () {
        const m = yield* machines({ gateway: true, workers: "missing" });
        expect((yield* connectApproved(m.run)).kind).toBe("connected");
        m.onOwnGateway(null);
        const workersKey = NodePath.join(m.home, "workers-key");
        m.onRenewKey(() => {
          // Engine puts none in beside another key.
          if (NodeFS.existsSync(workersKey)) return { kind: "key", renewed: false };
          NodeFS.writeFileSync(NodePath.join(m.home, "workers-signed-in"), "");
          return { kind: "key", renewed: true };
        });
        expect(yield* m.run("gateway")).toMatchObject({
          gateway: "workspace",
          restarted: true,
          workers: "ready",
        });
        expect(NodeFS.existsSync(workersKey)).toBe(false);
        expect(m.actions).toEqual([{ name: "dev", action: "renewKey" }]);
        // The workers have a route: nothing more is asked.
        expect(yield* m.run("gateway")).toMatchObject({ workers: "ready" });
        expect(m.actions).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("asks Engine again when it couldn't put the gateway's key in at the move", () =>
    Effect.gen(function* () {
      const m = yield* machines({ gateway: true, workers: "missing" });
      expect((yield* connectApproved(m.run)).kind).toBe("connected");
      m.onOwnGateway(null);
      m.onRenewKey(() => ({ kind: "error", error: { code: "failed", message: "No answer." } }));
      expect(yield* m.run("gateway")).toMatchObject({ workers: "unknown" });
      m.onRenewKey(() => {
        NodeFS.writeFileSync(NodePath.join(m.home, "workers-signed-in"), "");
        return { kind: "key", renewed: true };
      });
      expect(yield* m.run("gateway")).toMatchObject({ workers: "ready" });
    }).pipe(Effect.scoped),
  );

  it.effect.each(["first connect", "connect", "wake", "gateway"] as const)(
    "a %s says so when the server inside couldn't keep its gateway, and starts nothing on the old route (core#2143)",
    (how) =>
      Effect.gen(function* () {
        const m = yield* machines({
          gateway: true,
          ownGateway: OWN_GATEWAY,
          ...(how === "first connect" ? { scenario: "marker_fails" } : {}),
        });
        if (how !== "first connect") {
          expect((yield* connectApproved(m.run)).kind).toBe("connected");
          NodeFS.writeFileSync(NodePath.join(m.home, "scenario"), "marker_fails");
        }
        const before = m.calls().length;
        const answer = yield* how === "first connect"
          ? connectApproved(m.run)
          : how === "wake"
            ? m.wake()
            : m.run(how);
        expect(answer).toMatchObject({ kind: "error", error: { code: "failed" } });
        expect(m.calls().slice(before).map(step)).not.toContain("launch");
        // A first connection that can't be used leaves no computer on the account.
        expect(m.consoleRelay.hostRevoked()).toBe(how === "first connect");
      }).pipe(Effect.scoped),
  );

  it.effect.each(
    (["first connect", "connect", "wake", "gateway"] as const).flatMap((how) => [
      { how, busy: false },
      { how, busy: true },
    ]),
  )(
    "an older server running on $how gives way before this version's CLI is installed, chat running: $busy (core#2143)",
    ({ how, busy }) =>
      Effect.gen(function* () {
        const m = yield* machines({ gateway: true, ownGateway: OWN_GATEWAY });
        // The person's own key: the server isn't restarted to drop one of LibraOS's.
        NodeFS.writeFileSync(NodePath.join(m.home, "own-gateway"), "");
        if (how !== "first connect") expect((yield* connectApproved(m.run)).kind).toBe("connected");
        const older = { version: "0.7.1", busy, migrates: true };
        const file = NodePath.join(m.home, "inside");
        const runner = NodePath.join(m.home, "runner");
        NodeFS.writeFileSync(file, JSON.stringify(older));
        NodeFS.writeFileSync(runner, older.version);
        const before = m.calls().length;
        const answer = yield* how === "first connect"
          ? busy
            ? m.run("connect")
            : connectApproved(m.run)
          : how === "wake"
            ? m.wake()
            : m.run(how);
        const steps = m.calls().slice(before).map(step);
        expect(steps[0]).toBe("update");
        if (how === "gateway")
          expect(answer).toMatchObject({ gateway: "workspace", restarted: !busy });
        else if (how === "wake") expect(answer.kind).toBe("workspace");
        else if (how === "first connect" && busy) {
          expect(answer).toMatchObject({
            error: { message: expect.stringContaining("A chat is") },
          });
          expect(m.consoleRelay.registrations).toEqual([]);
        } else expect(answer.kind).toBe("connected");
        if (busy) {
          // The server, its chat and its own CLI are as they were.
          expect(JSON.parse(NodeFS.readFileSync(file, "utf8"))).toEqual(older);
          expect(NodeFS.readFileSync(runner, "utf8")).toBe("0.7.1");
          expect(steps).not.toContain("launch");
          expect(steps).not.toContain("stop");
        } else {
          expect(JSON.parse(NodeFS.readFileSync(file, "utf8"))).toEqual({ version: "0.7.2" });
          expect(steps.indexOf("launch")).toBeLessThan(steps.indexOf("identity"));
          expect(steps).toContain("model");
        }
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { scenario: "new_version_fails", launched: ["0.7.2", "0.7.1"] },
    // Its database may be half upgraded: another launch would end it.
    { scenario: "new_version_upgrades", launched: ["0.7.2"] },
  ])("a wake launches nothing more after a failed update ($scenario, core#2143)", (failure) =>
    Effect.gen(function* () {
      const m = yield* machines({ gateway: true, ownGateway: OWN_GATEWAY });
      expect((yield* connectApproved(m.run)).kind).toBe("connected");
      NodeFS.writeFileSync(NodePath.join(m.home, "inside"), JSON.stringify({ version: "0.7.1" }));
      NodeFS.writeFileSync(NodePath.join(m.home, "scenario"), failure.scenario);
      const before = m.calls().length;
      yield* m.wake();
      const versions = m
        .calls()
        .slice(before)
        .filter((call) => "launchedHostId" in call)
        .map((call) => /^T3_ARCHIVE_VERSION='(.+)'$/m.exec(String(call.stdin))?.[1]);
      expect(versions).toEqual(failure.launched);
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { holds: "the person's", usable: true },
    { holds: "the person's", usable: false },
    { holds: "its own", usable: true },
  ])(
    "a new key for a server that lost its own leaves the workers $holds key as it should, usable: $usable (core#2143)",
    ({ holds, usable }) =>
      Effect.gen(function* () {
        const { run, home, consoleRelay, secrets } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        const workersKey = NodePath.join(home, "workers-key");
        if (holds === "the person's") NodeFS.writeFileSync(workersKey, "lk_person-own-key");
        if (!usable) NodeFS.writeFileSync(NodePath.join(home, "workers-key-unusable"), "");
        NodeFS.rmSync(NodePath.join(home, "gateway-key"));
        // The record still says this computer set the workers' key.
        expect(record(secrets)?.workersKey).toBe(true);
        expect(yield* run("gateway")).toMatchObject({
          gateway: "given",
          workers: holds === "its own" ? "set" : usable ? "ready" : "failed",
        });
        expect(NodeFS.readFileSync(workersKey, "utf8")).toBe(
          holds === "its own" ? `${TEST_WORKSPACE_GATEWAY_KEY}-2` : "lk_person-own-key",
        );
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true, false]);
      }).pipe(Effect.scoped),
  );

  it.effect.each(["disconnect", "remove"] as const)(
    "%s clears no workers key when the workspace can't say where its home is (core#2143)",
    (end) =>
      Effect.gen(function* () {
        const { run, remove, home, calls } = yield* machines({ gateway: true, workers: "missing" });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        const workersKey = NodePath.join(home, "workers-key");
        NodeFS.writeFileSync(workersKey, "lk_person-own-key");
        NodeFS.writeFileSync(NodePath.join(home, "no-home"), "");
        yield* end === "disconnect" ? run("disconnect") : remove();
        expect(calls().map(step)).toContain("workers held?");
        expect(calls().map(step)).not.toContain("workers clear");
        expect(NodeFS.readFileSync(workersKey, "utf8")).toBe("lk_person-own-key");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a second Disconnect still clears the key it gave once LibraOS revoked it and the first clear failed (core#2143)",
    () =>
      Effect.gen(function* () {
        const { run, home, consoleRelay } = yield* machines({ gateway: true, workers: "missing" });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        const scenario = NodePath.join(home, "scenario");
        NodeFS.writeFileSync(scenario, "workers_fail");
        consoleRelay.failSignOuts(1);
        expect((yield* run("disconnect")).kind).toBe("disconnecting");
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
        NodeFS.rmSync(scenario);
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(NodeFS.existsSync(NodePath.join(home, "workers-key"))).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the person's own LibraOS key in a workspace on its own gateway (core#2138)",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, home } = yield* machines({
          gateway: true,
          ownGateway: OWN_GATEWAY,
        });
        NodeFS.writeFileSync(NodePath.join(home, "own-gateway"), "");
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(calls().map(step)).not.toContain("stop");
        expect(consoleRelay.gatewayKeys()).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves the person's own Gateway key in the workspace, and makes none", () =>
    Effect.gen(function* () {
      const { run, calls, consoleRelay, home } = yield* machines({ gateway: true });
      NodeFS.writeFileSync(NodePath.join(home, "own-gateway"), "");
      expect((yield* connectApproved(run)).kind).toBe("connected");
      expect(consoleRelay.gatewayKeys()).toEqual([]);
      expect(calls().map(step)).toEqual(["identity", "adopt", "workers?", "launch", "pair"]);
    }).pipe(Effect.scoped),
  );

  it.effect("connects all the same, handing nothing in, when LibraOS makes no key for it", () =>
    Effect.gen(function* () {
      const { run, calls, home, secrets } = yield* machines({});
      // A server of this build inside, and a Console that answers the key's request 401.
      NodeFS.writeFileSync(NodePath.join(home, "gateway-aware"), "");
      expect((yield* connectApproved(run)).kind).toBe("connected");
      expect(calls().map(step)).toEqual(["identity", "adopt", "workers?", "launch", "pair"]);
      expect(record(secrets)?.gatewayKeyId).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect("revokes a key the server couldn't keep at once, and connects all the same", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({
        gateway: true,
        scenario: "gateway_fails",
      });
      const connected = yield* connectApproved(run);
      expect(connected.kind).toBe("connected");
      expect(JSON.stringify(connected)).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
      expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
      expect(record(secrets)?.gatewayKeyId).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a connected workspace whose server lost its key a new one on Connect, with no sign-in, and revokes the old",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, home, secrets } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // The person disconnected LibraOS inside the workspace.
        NodeFS.rmSync(NodePath.join(home, "gateway-key"));
        const before = calls().length;
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(consoleRelay.gatewayKeys().map(({ id, revoked }) => ({ id, revoked }))).toEqual([
          { id: "gk1", revoked: true },
          { id: "gk2", revoked: false },
        ]);
        const after = calls().slice(before);
        expect(after.map(step)).toEqual([
          "update",
          "identity",
          "workers?",
          "gateway",
          "proof",
          "proof",
          "stop",
          "launch",
          "pair",
        ]);
        expect(after[7]?.launchedGatewayKey).toBe(`${TEST_WORKSPACE_GATEWAY_KEY}-2`);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk2" });
      }).pipe(Effect.scoped),
  );

  /** Connected while LibraOS made no keys for workspaces, as before core#2069; it makes them now. */
  const connectedWithoutKey = () =>
    Effect.gen(function* () {
      const machine = yield* machines({});
      NodeFS.writeFileSync(NodePath.join(machine.home, "gateway-aware"), "");
      expect((yield* connectApproved(machine.run)).kind).toBe("connected");
      expect(NodeFS.existsSync(NodePath.join(machine.home, "gateway-key"))).toBe(false);
      machine.consoleRelay.makeGatewayKeys();
      return machine;
    });

  it.effect(
    "a wake gives a workspace connected without a Gateway key its key with the kept sign-in, and none once it has one",
    () =>
      Effect.gen(function* () {
        const { wake, calls, consoleRelay, home, secrets } = yield* connectedWithoutKey();
        const before = calls().length;
        expect(yield* wake()).toMatchObject({ kind: "workspace" });
        const after = calls().slice(before);
        expect(after.map(step)).toEqual([
          "identity",
          "workers?",
          "gateway",
          "proof",
          "proof",
          "stop",
          "launch",
        ]);
        expect(after[6]?.launchedGatewayKey).toBe(TEST_WORKSPACE_GATEWAY_KEY);
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(consoleRelay.gatewayKeys()).toEqual([
          expect.objectContaining({ id: "gk1", session: "s1", revoked: false }),
        ]);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk1" });
        expect(NodeFS.readFileSync(NodePath.join(home, "gateway-key"), "utf8")).toBe(
          TEST_WORKSPACE_GATEWAY_KEY,
        );
        // Woken again with its key: none is made, and the server just starts.
        const again = calls().length;
        yield* wake();
        expect(calls().slice(again).map(step)).toEqual(["identity", "workers?", "launch"]);
        expect(consoleRelay.gatewayKeys()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a reached workspace without a Gateway key gets one on the app's ask and starts again; one with a key gets none",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* connectedWithoutKey();
        const logged = vi.spyOn(console, "log");
        const before = calls().length;
        const given = yield* run("gateway");
        logged.mockRestore();
        expect(given).toEqual({ kind: "gateway", name: "dev", gateway: "given", workers: "ready" });
        const after = calls().slice(before);
        // No sign-in, no new host, and no pairing: the app's connection to it comes back as it was.
        expect(after.map(step)).toEqual([
          "identity",
          "workers?",
          "gateway",
          "proof",
          "proof",
          "stop",
          "launch",
        ]);
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk1", revoke: "none" });
        for (const shown of [given, logged.mock.calls])
          expect(JSON.stringify(shown)).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
        // Asked again, as a second window would: the key is there, so nothing is made or restarted.
        const again = calls().length;
        expect(yield* run("gateway")).toEqual({
          kind: "gateway",
          name: "dev",
          gateway: "present",
          workers: "ready",
        });
        expect(calls().slice(again).map(step)).toEqual(["identity", "workers?"]);
        expect(consoleRelay.gatewayKeys()).toHaveLength(1);
        // Disconnect revokes it, as it does a key given at Connect.
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(consoleRelay.gatewayKeys()[0]?.revoked).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves a workspace with the person's own Gateway key as it is", () =>
    Effect.gen(function* () {
      const { run, calls, consoleRelay, home } = yield* connectedWithoutKey();
      NodeFS.writeFileSync(NodePath.join(home, "own-gateway"), "");
      const before = calls().length;
      expect(yield* run("gateway")).toEqual({
        kind: "gateway",
        name: "dev",
        gateway: "present",
        workers: "ready",
      });
      expect(calls().slice(before).map(step)).toEqual(["identity", "workers?"]);
      expect(consoleRelay.gatewayKeys()).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "runs Engine's workers inside on the same key, through Engine's own model-key set on stdin, and clears it on Disconnect",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets, home } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        const logged = vi.spyOn(console, "log");
        const connected = yield* connectApproved(run);
        logged.mockRestore();
        expect(connected.kind).toBe("connected");
        const all = calls();
        expect(all.map(step)).toEqual([
          "identity",
          "adopt",
          "workers?",
          "workers held?",
          "gateway",
          "workers",
          "proof",
          "proof",
          "stop",
          "launch",
          "pair",
        ]);
        // One key, made once: the server's and the workers'. Never an argument, answer or log line.
        expect(consoleRelay.gatewayKeys()).toHaveLength(1);
        expect(all[5]?.rest).toEqual(["model-key", "--json"]);
        expect(all[5]?.stdin).toBe(`${TEST_WORKSPACE_GATEWAY_KEY}\n`);
        expect(NodeFS.readFileSync(NodePath.join(home, "workers-key"), "utf8")).toBe(
          TEST_WORKSPACE_GATEWAY_KEY,
        );
        for (const shown of [connected, logged.mock.calls, all.map((call) => call.rest)])
          expect(JSON.stringify(shown)).not.toContain(TEST_WORKSPACE_GATEWAY_KEY);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk1", workersKey: true });
        // Connecting again leaves both as they are.
        const again = calls().length;
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(calls().slice(again).map(step)).toEqual([
          "update",
          "identity",
          "workers?",
          "launch",
          "pair",
        ]);
        // Disconnect revokes the key and has Engine take out what it set for the workers.
        const before = calls().length;
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(calls().slice(before).map(step)).toEqual([
          "workers held?",
          "workers clear",
          "forget",
          "stop",
        ]);
        expect(NodeFS.existsSync(NodePath.join(home, "workers-key"))).toBe(false);
        expect(consoleRelay.gatewayKeys()[0]?.revoked).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a workspace whose server has a handed key, and whose workers have none, one new key for both and revokes the old",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets, home } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // Connected before core#2083: its workers had no model of their own.
        NodeFS.rmSync(NodePath.join(home, "workers-signed-in"));
        const before = calls().length;
        expect(yield* run("gateway")).toEqual({
          kind: "gateway",
          name: "dev",
          gateway: "given",
          workers: "set",
        });
        const after = calls().slice(before);
        expect(after.map(step)).toEqual([
          "identity",
          "workers?",
          "workers held?",
          "gateway",
          "workers",
          "proof",
          "proof",
          "stop",
          "launch",
        ]);
        const second = `${TEST_WORKSPACE_GATEWAY_KEY}-2`;
        expect(after[8]?.launchedGatewayKey).toBe(second);
        expect(NodeFS.readFileSync(NodePath.join(home, "workers-key"), "utf8")).toBe(second);
        expect(consoleRelay.gatewayKeys().map(({ id, revoked }) => ({ id, revoked }))).toEqual([
          { id: "gk1", revoked: true },
          { id: "gk2", revoked: false },
        ]);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk2", workersKey: true });
      }).pipe(Effect.scoped),
  );

  it.effect.each(["disconnect", "remove"] as const)(
    "keeps a replaced key until LibraOS confirms it revoked, and revokes it on %s",
    (end) =>
      Effect.gen(function* () {
        const { run, remove, consoleRelay, secrets, home } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        NodeFS.rmSync(NodePath.join(home, "workers-signed-in"));
        // LibraOS doesn't answer as the old key is revoked: its id stays, kept across restarts.
        consoleRelay.refuseGatewayKeyDeletes(503);
        expect(yield* run("gateway")).toMatchObject({ gateway: "given", workers: "set" });
        expect(consoleRelay.requests).toContain("DELETE /v1/gateway-keys/gk1");
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk2", oldGatewayKeyIds: ["gk1"] });
        const ended = yield* end === "disconnect" ? run("disconnect") : remove();
        expect(ended.kind).toBe(end === "disconnect" ? "disconnected" : "removed");
        expect(consoleRelay.gatewayKeys().map(({ id, revoked }) => ({ id, revoked }))).toEqual([
          { id: "gk1", revoked: true },
          { id: "gk2", revoked: true },
        ]);
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(record(secrets)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect.each(["answers", "doesn't answer"] as const)(
    "takes back a workers key Engine may have kept without answering, keeping its id until LibraOS confirms it revoked, when the clear %s",
    (clear) =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets, home } = yield* machines({
          gateway: true,
          workers: "missing",
        });
        NodeFS.writeFileSync(NodePath.join(home, "own-gateway"), "");
        // Engine keeps the key, and its answer is lost; so is the first clear's, if asked.
        let engine = FAKE_MACHINE_ENGINE.replace(
          'else fs.writeFileSync("workers-key", stdin.trim());',
          'else { fs.writeFileSync("workers-key", stdin.trim()); process.exit(1); }',
        );
        if (clear === "doesn't answer")
          engine = engine.replace(
            'if (rest.includes("--clear")) fs.rmSync',
            'if (rest.includes("--clear") && !fs.existsSync("cleared-once")) { fs.writeFileSync("cleared-once", ""); process.exit(1); }\n    if (rest.includes("--clear")) fs.rmSync',
          );
        NodeFS.writeFileSync(NodePath.join(home, "workspace"), engine);
        consoleRelay.refuseGatewayKeyDeletes(503);
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(consoleRelay.requests).toContain("DELETE /v1/gateway-keys/gk1");
        const file = NodePath.join(home, "workers-key");
        expect(NodeFS.existsSync(file)).toBe(clear === "doesn't answer");
        const kept = record(secrets);
        expect(kept).toMatchObject({ oldGatewayKeyIds: ["gk1"], revoke: "none" });
        expect(kept?.gatewayKeyId).toBeUndefined();
        expect(kept?.workersKey).toBe(clear === "doesn't answer" ? true : undefined);
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
        expect(NodeFS.existsSync(file)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives only the workers a key beside the person's own, revoking one Engine refused, and clears it on Remove",
    () =>
      Effect.gen(function* () {
        const { run, remove, calls, consoleRelay, secrets, home } = yield* machines({
          gateway: true,
          workers: "missing",
          scenario: "workers_fail",
        });
        NodeFS.writeFileSync(NodePath.join(home, "own-gateway"), "");
        expect((yield* connectApproved(run)).kind).toBe("connected");
        expect(calls().map(step)).toEqual([
          "identity",
          "adopt",
          "workers?",
          "workers held?",
          "workers",
          "launch",
          "pair",
        ]);
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true]);
        expect(record(secrets)?.gatewayKeyId).toBeUndefined();
        // Engine takes it now; the server keeps the person's key and isn't started again.
        NodeFS.rmSync(NodePath.join(home, "scenario"));
        const before = calls().length;
        expect(yield* run("gateway")).toEqual({
          kind: "gateway",
          name: "dev",
          gateway: "present",
          workers: "set",
        });
        expect(calls().slice(before).map(step)).toEqual([
          "identity",
          "workers?",
          "workers held?",
          "workers",
        ]);
        expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk2", workersKey: true });
        const removing = calls().length;
        expect((yield* remove()).kind).toBe("removed");
        expect(calls().slice(removing).map(step)).toEqual([
          "workers held?",
          "workers clear",
          "forget",
          "stop",
        ]);
        expect(consoleRelay.gatewayKeys().map((key) => key.revoked)).toEqual([true, true]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says a sign-in is needed, and runs nothing inside, for a workspace this computer holds no registration of",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay } = yield* machines({ gateway: true });
        const answer = yield* run("gateway");
        expect(answer.kind === "error" && answer.error.code).toBe("sign_in_needed");
        expect(answer.kind === "error" && answer.error.message).toContain(
          "Connect it again and approve its sign-in",
        );
        expect(calls()).toEqual([]);
        expect(consoleRelay.gatewayKeys()).toEqual([]);
        // Only this computer's app asks for it.
        expect((yield* run("gateway", false)).kind).toBe("error");
      }).pipe(Effect.scoped),
  );

  it.effect.each(["running", "saved"])(
    "disconnecting revokes the host while the workspace is %s",
    (state) =>
      Effect.gen(function* () {
        const { run, list, calls, consoleRelay, secrets, home } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // The list names the machine it is connected as, so a thread there knows its workspace.
        expect(yield* list()).toEqual({
          state: "listed",
          workspaces: [
            {
              ...workspace("running"),
              environmentId: "env-ws",
              connectedWith: {
                email: TEST_ACCOUNT_EMAIL.toLowerCase(),
                accountId: TEST_ACCOUNT_TENANT_ID,
                signedIn: true,
                workspace: "",
              },
            },
          ],
        });
        if (state === "saved") NodeFS.writeFileSync(NodePath.join(home, "scenario"), "not_running");
        expect(yield* run("disconnect")).toEqual({
          kind: "disconnected",
          name: "dev",
          environmentId: "env-ws",
          relayHostId: TEST_HOST_ID,
        });
        expect(consoleRelay.signOuts()).toBe(1);
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(record(secrets)).toBeNull();
        const after = calls();
        expect(String(after.at(-2)?.stdin)).toContain("relay workspace forget");
        expect(String(after.at(-1)?.stdin)).toContain('{"stopped":true}');
        expect(yield* run("status")).toEqual({ kind: "status", name: "dev", environmentId: null });
        expect(yield* list()).toEqual({ state: "listed", workspaces: [workspace("running")] });
      }).pipe(Effect.scoped),
  );

  // Finding 2: a 204 is not proof, and Disconnect retries on its own until LibraOS confirms.
  it.effect(
    "shows Disconnecting until LibraOS confirms, retrying a 204 that ended nothing and a 503",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // As the Console does when its store fails: 204, the refresh token revoked, nothing ended.
        consoleRelay.ignoreSignOuts(true);
        consoleRelay.answerEnvironments({ environments: [{}] });
        const first = yield* run("disconnect");
        expect(first).toEqual({
          kind: "disconnecting",
          name: "dev",
          environmentId: "env-ws",
          relayHostId: TEST_HOST_ID,
        });
        expect(consoleRelay.hostRevoked()).toBe(false);
        // The kept access token is reused: the refresh token is revoked now.
        expect(record(secrets)).toMatchObject({
          revoke: "pending",
          accessToken: TEST_SIGN_IN_TOKEN,
        });
        expect(yield* run("status", false)).toMatchObject({ disconnecting: "retrying" });
        consoleRelay.answerEnvironments();
        consoleRelay.ignoreSignOuts(false);
        consoleRelay.failSignOuts(1);
        // The first retry gets a 503 with Retry-After; the next one succeeds.
        yield* retryAt(run, "2 seconds");
        expect(consoleRelay.hostRevoked()).toBe(false);
        yield* retryAt(run, "10 seconds");
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(consoleRelay.refreshTrades()).toBe(0);
        expect(record(secrets)).toBeNull();
        expect(yield* run("status", false)).toEqual({
          kind: "status",
          name: "dev",
          environmentId: null,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps retrying while LibraOS can't be reached, without a second click", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new TypeError("fetch failed"));
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      yield* retryAt(run, "2 seconds");
      expect(record(secrets)).toMatchObject({ revoke: "pending" });
      fetchSpy.mockRestore();
      yield* retryAt(run, "4 seconds");
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  // Review finding 1: the caller's connection closes during the first try at LibraOS.
  it.effect("goes on revoking after Disconnect's caller goes away mid-call, with no restart", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      const called = yield* Deferred.make<void>();
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => {
        Deferred.doneUnsafe(called, Effect.void);
        return new Promise<Response>(() => {});
      });
      const disconnecting = yield* run("disconnect").pipe(Effect.forkChild);
      yield* Deferred.await(called);
      yield* Fiber.interrupt(disconnecting);
      fetchSpy.mockRestore();

      yield* run("status", false);
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
      expect(yield* run("status", false)).toEqual({
        kind: "status",
        name: "dev",
        environmentId: null,
      });
    }).pipe(Effect.scoped),
  );

  it.effect("says to use My computers once the sign-in ran out with the host still listed", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      consoleRelay.ignoreSignOuts(true);
      yield* expireSavedAccessSoon(secrets);
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      // The kept access token expires; the refresh token was revoked with the sign-out.
      yield* retryAt(run, "2 seconds");
      expect(record(secrets)).toMatchObject({ revoke: "stuck" });
      expect(yield* run("status", false)).toMatchObject({ disconnecting: "stuck" });
      const again = yield* run("disconnect");
      expect(again.kind === "error" && again.error.code).toBe("revoke_stuck");
      expect(again.kind === "error" && again.error.message).toContain("My computers");
      // Nothing claims it is gone: the record stays until the person removes it there.
      expect(record(secrets)).not.toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names the workspace's key too once its sign-in ran out before the key was revoked",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        consoleRelay.refuseGatewayKeyDeletes(403);
        consoleRelay.ignoreSignOuts(true);
        yield* expireSavedAccessSoon(secrets);
        expect((yield* run("disconnect")).kind).toBe("disconnecting");
        yield* retryAt(run, "2 seconds");
        expect(record(secrets)).toMatchObject({ revoke: "stuck", gatewayKeyId: "gk1" });
        expect(yield* run("status", false)).toMatchObject({
          disconnecting: "stuck",
          gatewayKeyLeft: "LibraOS Next in workspace dev",
        });
        const again = yield* run("disconnect");
        expect(again.kind === "error" && again.error.code).toBe("revoke_stuck");
        expect(again.kind === "error" && again.error.message).toContain(
          "revoke “LibraOS Next in workspace dev” on its API keys page",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names a stuck host's key on Remove, and keeps naming it once the person removed the host",
    () =>
      Effect.gen(function* () {
        const { run, remove, consoleRelay, secrets, restart } = yield* machines({ gateway: true });
        expect((yield* connectApproved(run)).kind).toBe("connected");
        consoleRelay.refuseGatewayKeyDeletes(403);
        consoleRelay.ignoreSignOuts(true);
        yield* expireSavedAccessSoon(secrets);
        expect((yield* run("disconnect")).kind).toBe("disconnecting");
        yield* retryAt(run, "2 seconds");
        expect(record(secrets)).toMatchObject({ revoke: "stuck", gatewayKeyId: "gk1" });
        expect(yield* remove()).toMatchObject({ kind: "removed", gatewayKeysLeft: [KEY_LEFT] });
        const restarted = yield* restart();
        const listed = yield* restarted.cleanup();
        const hosts = listed.kind === "cleanup" ? listed.workspaces.map((each) => each.key) : [];
        expect(hosts).toHaveLength(1);
        expect(yield* restarted.cleanup(hosts)).toEqual({
          kind: "cleanup",
          workspaces: [],
          gatewayKeys: [keyLeftInCleanup("gk1", consoleRelay.url)],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("names a stuck host's key once Connect replaces its record", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets, restart } = yield* machines({ gateway: true });
      expect((yield* connectApproved(run)).kind).toBe("connected");
      consoleRelay.refuseGatewayKeyDeletes(403);
      consoleRelay.ignoreSignOuts(true);
      yield* expireSavedAccessSoon(secrets);
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      yield* retryAt(run, "2 seconds");
      expect(record(secrets)).toMatchObject({ revoke: "stuck", gatewayKeyId: "gk1" });
      consoleRelay.ignoreSignOuts(false);
      consoleRelay.removeOnMyComputers();
      expect((yield* connectApproved(run)).kind).toBe("connected");
      expect(record(secrets)).toMatchObject({ revoke: "none" });
      expect(record(secrets)).not.toHaveProperty("gatewayKeyId", "gk1");
      expect(yield* (yield* restart()).cleanup()).toMatchObject({
        gatewayKeys: [keyLeftInCleanup("gk1", consoleRelay.url)],
      });
    }).pipe(Effect.scoped),
  );

  // Finding 3: once the owner removed the host on My computers, Connect again leaves the state.
  it.effect("connects again after the stuck host was removed on My computers, same id", () =>
    Effect.gen(function* () {
      const { run, routes, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      consoleRelay.ignoreSignOuts(true);
      yield* expireSavedAccessSoon(secrets);
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      yield* retryAt(run, "2 seconds");
      expect(record(secrets)).toMatchObject({ revoke: "stuck" });
      consoleRelay.ignoreSignOuts(false);
      consoleRelay.removeOnMyComputers();
      const again = yield* connectApproved(run);
      expect(again).toMatchObject({ kind: "connected", environmentId: "env-ws" });
      expect(record(secrets)).toMatchObject({ revoke: "none", environmentId: "env-ws" });
      expect(consoleRelay.activeHosts()).toEqual([
        expect.objectContaining({ environmentId: "env-ws" }),
      ]);
      // The removed host's saved route goes, so pairing the new host isn't refused.
      expect(yield* routes()).toMatchObject({ routes: [ROUTE] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lists a workspace with the account that connected it, and whether that one is signed in now (core#2181)",
    () =>
      Effect.gen(function* () {
        const { run, list, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        const listed = Effect.map(list(), (read) =>
          read.state === "listed" ? read.workspaces[0]?.connectedWith : read.state,
        );
        const first = secrets.get(ACCOUNT_SECRET_NAME)!;
        const signIn = (change: Record<string, unknown>) =>
          secrets.set(
            ACCOUNT_SECRET_NAME,
            new TextEncoder().encode(
              JSON.stringify({ ...JSON.parse(new TextDecoder().decode(first)), ...change }),
            ),
          );
        const email = TEST_ACCOUNT_EMAIL.toLowerCase();
        const accountId = TEST_ACCOUNT_TENANT_ID;
        const theirs = { email, accountId, workspace: null };
        // Its name goes along only while it is the one signed in: nothing else here keeps it.
        signIn({ workspace: "Acme" });
        expect(yield* listed).toEqual({ email, accountId, signedIn: true, workspace: "Acme" });
        secrets.delete(ACCOUNT_SECRET_NAME);
        expect(yield* listed).toEqual({ ...theirs, signedIn: false });
        // Another person of the same account, then the same person on another team.
        signIn({ email: "second@example.test" });
        expect(yield* listed).toEqual({ ...theirs, signedIn: false });
        signIn({ tenantId: "tenant-other-team" });
        expect(yield* listed).toEqual({ ...theirs, signedIn: false });
        // Switched to from another team, which leaves this computer's sign-in there (core#2188).
        signIn({ tenantId: undefined, accountId, workspace: "Acme" });
        expect(yield* listed).toEqual({ email, accountId, signedIn: true, workspace: "Acme" });
        signIn({ tenantId: undefined, accountId: "tenant-other-team" });
        expect(yield* listed).toEqual({ ...theirs, signedIn: false });
        secrets.set(ACCOUNT_SECRET_NAME, first);
        expect(yield* listed).toEqual({ email, accountId, signedIn: true, workspace: "" });
        // Nothing of the first one's connection was removed by any of that.
        expect(record(secrets)).toMatchObject({ revoke: "none", environmentId: "env-ws" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "by a signed-out account's company key Engine still holds, no workspace is listed as reachable or opened (core#2181)",
    () =>
      Effect.gen(function* () {
        const { list, open, renewKey, actions, onOwnGateway, companyKeyLeaves } = yield* machines(
          {},
        );
        const listed = Effect.map(list(), (read) =>
          read.state === "listed" ? read.workspaces[0]?.unmanaged : read.state,
        );
        companyKeyLeaves("https://gateway.example.com");
        // On LibraOS Cloud, or a gateway of the person's own: that key isn't theirs.
        expect(yield* listed).toBeUndefined();
        onOwnGateway("https://personal.example.com");
        expect(yield* listed).toBeUndefined();
        onOwnGateway(null);
        expect(yield* listed).toBe("no_key");
        expect(yield* open()).toMatchObject({ error: { code: "account_changing" } });
        // Nor does a running one get a key by it (core#2209).
        expect(yield* renewKey()).toMatchObject({ error: { code: "account_changing" } });
        expect(actions).toEqual([]);
        companyKeyLeaves(null);
        expect(yield* listed).toBeUndefined();
        yield* open();
        yield* renewKey();
        expect(actions).toMatchObject([{ action: "open" }, { action: "renewKey" }]);
      }).pipe(Effect.scoped),
  );

  // A record no sign-in of this account can settle mustn't refuse Connect forever.
  it.effect.each([
    {
      label: "another account",
      change: { accountEmail: "before@example.test", tenantId: "tenant-before" },
      account: { id: "tenant-before:before@example.test" },
    },
    {
      label: "an older build, which kept no account",
      change: { accountEmail: undefined, tenantId: undefined },
      account: undefined,
    },
  ])("connects over a stuck host of $label, and keeps naming that host", ({ change, account }) =>
    Effect.gen(function* () {
      const { run, routes, consoleRelay, secrets, restart } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      secrets.set(
        "libraos-workspace-host-dev",
        new TextEncoder().encode(
          JSON.stringify({ ...record(secrets), ...change, revoke: "stuck" }),
        ),
      );
      // This account's list doesn't have it.
      consoleRelay.removeOnMyComputers();
      expect(yield* connectApproved(run)).toMatchObject({ kind: "connected" });
      expect(record(secrets)).toMatchObject({ revoke: "none" });
      expect(yield* routes()).toMatchObject({ routes: [ROUTE] });

      // The new connection and the old host's entry both outlast a restart.
      const restarted = yield* restart();
      expect(record(secrets)).toMatchObject({ revoke: "none" });
      const left = yield* restarted.cleanup();
      expect(left).toMatchObject({
        kind: "cleanup",
        workspaces: [{ name: "dev", environmentId: "env-ws", relayHostId: TEST_HOST_ID }],
      });
      expect(left.kind === "cleanup" && left.workspaces[0]?.account?.id).toBe(account?.id);
    }).pipe(Effect.scoped),
  );

  it.effect("still refuses Connect while this account lists an older build's stuck host", () =>
    Effect.gen(function* () {
      const { run, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      secrets.set(
        "libraos-workspace-host-dev",
        new TextEncoder().encode(
          JSON.stringify({
            ...record(secrets),
            accountEmail: undefined,
            tenantId: undefined,
            revoke: "stuck",
          }),
        ),
      );
      const again = yield* connectApproved(run);
      expect(again.kind === "error" && again.error.code).toBe("revoke_stuck");
      expect(retiredKeys(secrets)).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the refresh token when a trade answers no new one", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      consoleRelay.rotateRefreshTokens(false);
      expect((yield* connectApproved(run)).kind).toBe("connected");
      const { refreshToken } = record(secrets)!;
      secrets.set(
        "libraos-workspace-host-dev",
        new TextEncoder().encode(JSON.stringify({ ...record(secrets), accessExpiresAt: 0 })),
      );
      consoleRelay.failSignOuts(1);
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      expect(consoleRelay.refreshTrades()).toBe(1);
      expect(record(secrets)).toMatchObject({ refreshToken, revoke: "pending" });
    }).pipe(Effect.scoped),
  );

  it.effect("refreshes access when Console leaves the sign-in active after a 503", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      yield* expireSavedAccessSoon(secrets);
      consoleRelay.failSignOuts(1);
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      yield* retryAt(run, "7 seconds");
      expect(consoleRelay.refreshTrades()).toBe(1);
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("refreshes a bearer Console refuses before its recorded expiry", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      using _fetch = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response(null, { status: 401 }));

      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      yield* retryAt(run, "2 seconds");
      expect(consoleRelay.refreshTrades()).toBe(1);
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("goes on with a revocation a restart cut short", () =>
    Effect.gen(function* () {
      const first = yield* machines({});
      expect((yield* connectApproved(first.run)).kind).toBe("connected");
      first.consoleRelay.ignoreSignOuts(true);
      expect((yield* first.run("disconnect")).kind).toBe("disconnecting");
      first.consoleRelay.ignoreSignOuts(false);
      // A new service over the same secret store starts where the old one stopped.
      const restarted = yield* first.restart();
      yield* restarted.run("status", false);
      expect(first.consoleRelay.hostRevoked()).toBe(true);
      expect(record(restarted.secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  // Finding 5: a store that can't be read at start is read again, with the same backoff.
  it.effect("resumes a pending revocation once a store unreadable at start can be read", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets, unreadable, restart } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      // As after a crash mid-Disconnect: the record says pending, and no try runs any more.
      secrets.set(
        "libraos-workspace-host-dev",
        new TextEncoder().encode(JSON.stringify({ ...record(secrets), revoke: "pending" })),
      );
      unreadable.add("libraos-workspace-hosts");
      const restarted = yield* restart();
      expect(consoleRelay.hostRevoked()).toBe(false);
      unreadable.delete("libraos-workspace-hosts");
      yield* TestClock.adjust("2 seconds");
      yield* retryAt(restarted.run, "1 second");
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("retries a record unreadable at start instead of skipping it", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets, unreadable, restart } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      secrets.set(
        "libraos-workspace-host-dev",
        new TextEncoder().encode(JSON.stringify({ ...record(secrets), revoke: "pending" })),
      );
      unreadable.add("libraos-workspace-host-dev");
      const restarted = yield* restart();
      unreadable.delete("libraos-workspace-host-dev");
      yield* TestClock.adjust("2 seconds");
      yield* retryAt(restarted.run, "1 second");
      expect(consoleRelay.hostRevoked()).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("revokes an incomplete registration on startup", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets, restart } = yield* machines({});
      let beforeAdoption: Uint8Array | undefined;
      consoleRelay.onRegistration(() => {
        beforeAdoption = secrets.get("libraos-workspace-host-dev");
      });
      expect((yield* connectApproved(run)).kind).toBe("connected");
      if (beforeAdoption === undefined) return yield* Effect.die("Missing pre-registration record");
      // Restore exactly what a restart immediately after registration would read.
      secrets.set("libraos-workspace-host-dev", beforeAdoption);
      const restarted = yield* restart();
      expect(yield* restarted.run("status", false)).toMatchObject({ environmentId: null });
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  const retiredKeys = (secrets: Map<string, Uint8Array>) =>
    [...secrets.keys()].filter((key) => key.startsWith("libraos-workspace-host-dev."));

  it.effect("removing a connected workspace revokes its host, then removes it", () =>
    Effect.gen(function* () {
      const { run, remove, routes, actions, consoleRelay, secrets, calls } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      expect(yield* remove()).toMatchObject({ kind: "removed", name: "dev" });
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(actions).toEqual([{ name: "dev", action: "rm" }]);
      expect(String(calls().at(-2)?.stdin)).toContain("relay workspace forget");
      expect(record(secrets)).toBeNull();
      expect(retiredKeys(secrets)).toEqual([]);
      // The saved route goes once the desktop app reads it, then never again.
      expect(yield* routes()).toEqual({ kind: "routes", routes: [ROUTE], pending: false });
      expect(yield* routes([ROUTE], false)).toMatchObject({ kind: "error" });
      expect(yield* routes([ROUTE])).toEqual({ kind: "routes", routes: [], pending: false });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "removes a workspace while LibraOS can't be reached, and revokes its host after a restart",
    () =>
      Effect.gen(function* () {
        const first = yield* machines({});
        expect((yield* connectApproved(first.run)).kind).toBe("connected");
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new TypeError("fetch failed"));
        expect((yield* first.remove()).kind).toBe("removed");
        expect(first.actions).toHaveLength(1);
        expect(first.consoleRelay.hostRevoked()).toBe(false);
        expect(record(first.secrets)).toBeNull();
        expect(retiredKeys(first.secrets)).toHaveLength(1);
        expect(yield* first.routes()).toEqual({ kind: "routes", routes: [], pending: true });
        fetchSpy.mockRestore();
        // The app closed before LibraOS answered: a new service goes on and keeps the route.
        const restarted = yield* first.restart();
        // Status takes the workspace's lock, which the old record's try holds.
        yield* restarted.run("status", false);
        const confirmed = yield* restarted.routes();
        expect(first.consoleRelay.hostRevoked()).toBe(true);
        expect(retiredKeys(first.secrets)).toEqual([]);
        expect(confirmed).toEqual({ kind: "routes", routes: [ROUTE], pending: false });
      }).pipe(Effect.scoped),
  );

  it.effect("stops a removal whose sign-in can't be kept, with a plain reason", () =>
    Effect.gen(function* () {
      const { run, remove, actions, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      secrets.set("libraos-workspace-hosts", new TextEncoder().encode("{not json"));
      const answer = yield* remove();
      expect(answer.kind === "error" && answer.error.message).toContain("nothing was removed");
      expect(actions).toEqual([]);
      expect(record(secrets)).toMatchObject({ revoke: "none" });
    }).pipe(Effect.scoped),
  );

  it.effect("retains a stuck host after Remove and tells the person where to revoke it", () =>
    Effect.gen(function* () {
      const { run, remove, routes, consoleRelay, secrets, restart } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      consoleRelay.ignoreSignOuts(true);
      yield* expireSavedAccessSoon(secrets);
      expect((yield* run("disconnect")).kind).toBe("disconnecting");
      yield* retryAt(run, "2 seconds");
      expect(record(secrets)).toMatchObject({ revoke: "stuck" });

      expect(yield* remove()).toMatchObject({ kind: "removed" });
      expect(record(secrets)).toBeNull();
      expect(retiredKeys(secrets)).toEqual([expect.any(String)]);
      expect(consoleRelay.hostRevoked()).toBe(false);
      expect(yield* routes()).toMatchObject({ routes: [] });

      // Machines names it after a restart too, until the person says the host is gone.
      const restarted = yield* restart();
      const [key] = retiredKeys(secrets);
      const left = yield* restarted.cleanup();
      expect(left).toEqual({
        kind: "cleanup",
        workspaces: [
          {
            key: key!.slice("libraos-workspace-host-".length),
            name: "dev",
            environmentId: "env-ws",
            relayHostId: TEST_HOST_ID,
            account: {
              id: `${TEST_ACCOUNT_TENANT_ID}:${TEST_ACCOUNT_EMAIL.toLowerCase()}`,
              consoleUrl: consoleRelay.url,
            },
          },
        ],
      });
      const done = left.kind === "cleanup" ? left.workspaces.map((each) => each.key) : [];
      expect(yield* restarted.cleanup(done)).toEqual({ kind: "cleanup", workspaces: [] });
      expect(retiredKeys(secrets)).toEqual([]);
      // Its saved route goes as a confirmed one.
      expect(yield* restarted.routes()).toMatchObject({ routes: [ROUTE] });
      expect(yield* restarted.cleanup()).toEqual({ kind: "cleanup", workspaces: [] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "lists manual cleanup when an already removed workspace's retry runs out after restart",
    () =>
      Effect.gen(function* () {
        const first = yield* machines({});
        expect((yield* connectApproved(first.run)).kind).toBe("connected");
        first.consoleRelay.ignoreSignOuts(true);
        yield* expireSavedAccessSoon(first.secrets);
        expect((yield* first.remove()).kind).toBe("removed");
        expect(yield* first.routes()).toMatchObject({ pending: true });
        yield* first.crash();

        const restarted = yield* first.restart();
        expect(yield* restarted.cleanup()).toEqual({ kind: "cleanup", workspaces: [] });
        yield* retryAt(restarted.run, "2 seconds");
        expect(first.consoleRelay.hostRevoked()).toBe(false);
        expect(yield* restarted.cleanup()).toMatchObject({
          kind: "cleanup",
          workspaces: [{ name: "dev", environmentId: "env-ws", relayHostId: TEST_HOST_ID }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect.each([0, 1, 2, 3, 4])(
    "a restart after write %i of Remove never reads as connected, and still revokes the host",
    (crashAfter) =>
      Effect.gen(function* () {
        const { run, remove, consoleRelay, secrets, restart, recordWrites, crash } =
          yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        // Every write Remove makes before LibraOS answers: offline, so none of them is a revocation's.
        const fetchSpy = vi
          .spyOn(globalThis, "fetch")
          .mockRejectedValue(new TypeError("fetch failed"));
        const stop = recordWrites();
        expect((yield* remove()).kind).toBe("removed");
        const writes = stop();
        fetchSpy.mockRestore();
        // Mark the active record, write the retired one and its index entry, delete the active one
        // and its index entry: each is a point a crash can stop at.
        expect(writes).toHaveLength(5);
        yield* crash();
        secrets.clear();
        for (const [key, value] of writes[crashAfter]!) secrets.set(key, value);

        const restarted = yield* restart();
        const status = yield* restarted.run("status", false);
        expect(
          status.kind === "status" && status.environmentId !== null && !status.disconnecting,
        ).toBe(false);
        yield* TestClock.adjust("2 seconds");
        yield* retryAt(restarted.run, "1 second");
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(yield* restarted.run("status", false)).toEqual({
          kind: "status",
          name: "dev",
          environmentId: null,
        });
        expect(record(secrets)).toBeNull();
        expect(retiredKeys(secrets)).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("continues the retired host's revocation after Remove is interrupted", () =>
    Effect.gen(function* () {
      const { run, remove, actions, routes, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      const called = yield* Deferred.make<void>();
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementationOnce(() => {
        Deferred.doneUnsafe(called, Effect.void);
        return new Promise<Response>(() => {});
      });
      const removing = yield* remove().pipe(Effect.forkChild);
      yield* Deferred.await(called);
      yield* Fiber.interrupt(removing);
      fetchSpy.mockRestore();

      expect(actions).toEqual([]);
      yield* run("status");
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(retiredKeys(secrets)).toEqual([]);
      expect(yield* routes()).toMatchObject({ routes: [ROUTE] });
    }).pipe(Effect.scoped),
  );

  it.effect("leaves a workspace Engine didn't remove disconnected, and Connect works again", () =>
    Effect.gen(function* () {
      const { run, remove, engineRefusesRemove, consoleRelay } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      engineRefusesRemove();
      expect((yield* remove()).kind).toBe("error");
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(yield* run("status", false)).toEqual({
        kind: "status",
        name: "dev",
        environmentId: null,
      });
      expect((yield* connectApproved(run)).kind).toBe("connected");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "connects a new workspace of the removed one's name while the old revocation is pending",
    () =>
      Effect.gen(function* () {
        const { run, remove, routes, consoleRelay, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        consoleRelay.ignoreSignOuts(true);
        expect((yield* remove()).kind).toBe("removed");
        const [old] = retiredKeys(secrets);
        expect(old).toBeDefined();
        // A new workspace "dev": its own sign-in and host, with nothing of the old record.
        expect((yield* connectApproved(run)).kind).toBe("connected");
        const created = record(secrets);
        expect(created).toMatchObject({ revoke: "none" });
        expect(created?.hostId).not.toBe(TEST_HOST_ID);
        expect(retiredKeys(secrets)).toEqual([old]);
        // The old one is confirmed; the new one stays registered and its record is untouched.
        consoleRelay.ignoreSignOuts(false);
        // Past the backoff the retries reached, in steps under LibraOS's 20-second call timeout.
        for (let step = 0; step < 8; step += 1) yield* retryAt(run, "15 seconds");
        const after = yield* routes();
        expect(after).toEqual({ kind: "routes", routes: [ROUTE], pending: false });
        expect(retiredKeys(secrets)).toEqual([]);
        expect(record(secrets)).toEqual(created);
        expect(consoleRelay.activeHosts().map((host) => host.id)).toEqual([created?.hostId]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a disconnected workspace's confirmed route until the desktop app drops it", () =>
    Effect.gen(function* () {
      const first = yield* machines({});
      expect((yield* connectApproved(first.run)).kind).toBe("connected");
      first.consoleRelay.ignoreSignOuts(true);
      expect((yield* first.run("disconnect")).kind).toBe("disconnecting");
      first.consoleRelay.ignoreSignOuts(false);
      // Confirmed by a restarted server, with no window open to remove the route.
      const restarted = yield* first.restart();
      yield* restarted.run("status", false);
      expect(first.consoleRelay.hostRevoked()).toBe(true);
      const again = yield* first.restart();
      expect(yield* again.routes()).toEqual({ kind: "routes", routes: [ROUTE], pending: false });
      expect(yield* again.routes([ROUTE])).toMatchObject({ routes: [] });
    }).pipe(Effect.scoped),
  );

  it.effect("revokes the host at once when the workspace couldn't keep it", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({ scenario: "adopt_fails" });
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.message).toContain(
        "couldn’t turn on remote access",
      );
      // The workspace printed the token it was handed; the answer quotes none of it.
      expect(JSON.stringify(answer)).not.toContain(TEST_HOST_TOKEN);
      expect(JSON.stringify(answer)).not.toContain("cannot keep");
      expect(consoleRelay.hostRevoked()).toBe(true);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("never quotes a failed pairing, which carries a one-time code and a device token", () =>
    Effect.gen(function* () {
      const { run } = yield* machines({ scenario: "pair_fails" });
      const answer = yield* connectApproved(run);
      expect(answer.kind).toBe("error");
      expect(JSON.stringify(answer)).not.toContain("ABCD2345EFGH");
      expect(JSON.stringify(answer)).not.toContain("lrd_");
    }).pipe(Effect.scoped),
  );

  // Finding 1 and the acceptance criteria: a copied home never replaces another computer.
  it.effect(
    "gives a workspace copied from this computer a new id and keys, and this computer's host and devices stay",
    () =>
      Effect.gen(function* () {
        const here = generateKeyPair();
        const hostKey = Buffer.from(here.publicKey).toString("base64url");
        const { run, calls, consoleRelay } = yield* machines({
          identity: { environmentId: "env-here", hostKey },
          here: {
            environmentId: "env-here",
            hostKey: Buffer.from(here.secretKey).toString("base64url"),
          },
          copiedHostId: "copied-host",
        });
        // This computer's own host, registered by its own sign-in, with a phone paired.
        const phone = consoleRelay.addComputer({ environmentId: "env-here", hostKey });
        const connected = yield* connectApproved(run);
        expect(connected).toMatchObject({ kind: "connected", environmentId: "env-new-1" });
        expect(calls().some((call) => String(call.stdin).includes("relay workspace renew"))).toBe(
          true,
        );
        expect(
          calls()
            .filter((call) => "launchedHostId" in call)
            .map((call) => call.launchedHostId),
        ).toEqual([TEST_HOST_ID]);
        const registered = consoleRelay.registrations.map((body) => JSON.parse(body));
        expect(registered).toEqual([
          expect.objectContaining({ environment_id: "env-new-1", host_key: "HOSTKEY-NEW-1" }),
        ]);
        expect(consoleRelay.activeHosts()).toEqual([
          expect.objectContaining({ environmentId: "env-here", hostKey }),
          expect.objectContaining({ id: TEST_HOST_ID, environmentId: "env-new-1" }),
        ]);
        expect(consoleRelay.revoked).not.toContain(phone);
      }).pipe(Effect.scoped),
  );

  it.effect("gives a workspace with another computer's id on the account a new id too", () =>
    Effect.gen(function* () {
      const { run, consoleRelay } = yield* machines({});
      const phone = consoleRelay.addComputer({ environmentId: "env-ws", hostKey: "OTHER" });
      const connected = yield* connectApproved(run);
      expect(connected).toMatchObject({ kind: "connected", environmentId: "env-new-1" });
      expect(consoleRelay.activeHosts().map((host) => host.environmentId)).toEqual([
        "env-ws",
        "env-new-1",
      ]);
      expect(consoleRelay.revoked).not.toContain(phone);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "with LibraOS refusing an id in use that the list doesn't show, renews once, then stops",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets } = yield* machines({});
        consoleRelay.refuseEnvironmentInUse(true);
        // Another member's computers: not on this person's list, so only the 409 tells.
        consoleRelay.addComputer({ environmentId: "env-ws", hostKey: "OTHER", listed: false });
        expect(yield* connectApproved(run)).toMatchObject({
          kind: "connected",
          environmentId: "env-new-1",
        });
        expect(record(secrets)).toMatchObject({ environmentId: "env-new-1" });

        const twice = yield* machines({});
        twice.consoleRelay.refuseEnvironmentInUse(true);
        for (const environmentId of ["env-ws", "env-new-1"])
          twice.consoleRelay.addComputer({ environmentId, hostKey: "OTHER", listed: false });
        twice.consoleRelay.nameInUseComputer("Jo’s studio");
        const answer = yield* connectApproved(twice.run);
        // Finding 9: the computer Console named, to find on My computers.
        expect(answer.kind === "error" && answer.error.message).toContain(
          "the same machine as “Jo’s studio”",
        );
        expect(twice.consoleRelay.registrations).toEqual([]);
        expect(record(twice.secrets)).toBeNull();
      }).pipe(Effect.scoped),
  );

  // Review finding 5: the name is Console's text and goes into the answer the desktop gets.
  it.effect.each([
    TEST_REFRESH_TOKEN,
    `Jo’s ${TEST_REFRESH_TOKEN.slice(2)}`,
    [...TEST_SIGN_IN_TOKEN].join(" "),
    "test-device-code",
  ])("drops a 409 computer name holding a secret of the sign-in (%s)", (name) =>
    Effect.gen(function* () {
      const { run, consoleRelay } = yield* machines({});
      consoleRelay.refuseEnvironmentInUse(true);
      for (const environmentId of ["env-ws", "env-new-1"])
        consoleRelay.addComputer({ environmentId, hostKey: "OTHER", listed: false });
      consoleRelay.nameInUseComputer(name);
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.message).toContain(
        "the same machine as another computer on your LibraOS account",
      );
      for (const secret of [TEST_REFRESH_TOKEN, TEST_SIGN_IN_TOKEN, "test-device-code"])
        expect(JSON.stringify(answer)).not.toContain(secret.slice(0, 12));
    }).pipe(Effect.scoped),
  );

  it.effect("reconnecting the same workspace keeps its id and leaves one host", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, calls } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      // Its server restarted (a wake): the relay registration is still there inside.
      expect(yield* run("connect")).toMatchObject({ kind: "connected", environmentId: "env-ws" });
      expect(consoleRelay.registrations).toHaveLength(1);
      expect(consoleRelay.activeHosts()).toEqual([
        expect.objectContaining({ id: TEST_HOST_ID, environmentId: "env-ws" }),
      ]);
      expect(calls().some((call) => String(call.stdin).includes("relay workspace renew"))).toBe(
        false,
      );
    }).pipe(Effect.scoped),
  );

  const launches = (calls: () => ReadonlyArray<Record<string, unknown>>) =>
    calls()
      .filter((call) => "launchedHostId" in call)
      .map((call) => call.launchedHostId);

  // Finding 4: nothing inside starts the server at boot, so a wake through Next does.
  it.effect(
    "links this computer to a workspace it connected, naming no credential in its answer",
    () =>
      Effect.gen(function* () {
        const m = yield* machines({});
        expect(yield* m.run("link")).toMatchObject({ kind: "error", error: { code: "not_found" } });
        yield* connectApproved(m.run);
        const answer = yield* m.run("link");
        expect(answer).toEqual({ kind: "linked", name: "dev", environmentId: "env-ws" });
        expect(m.linked).toEqual([
          {
            workspace: {
              name: "dev",
              environmentId: "env-ws",
              hostId: TEST_HOST_ID,
              account: `${TEST_ACCOUNT_TENANT_ID}:${TEST_ACCOUNT_EMAIL}`,
            },
            route: expect.objectContaining({ hostId: TEST_HOST_ID, hostKey: "HOSTKEY" }),
            pairingCode: "ABCD2345EFGH",
          },
        ]);
        // Only for the desktop app here, as Connect is.
        expect(yield* m.run("link", false)).toMatchObject({ kind: "error" });

        m.failLinks(new PeerRelayError({ reason: "device-limit" }));
        const full = yield* m.run("link");
        expect(full).toMatchObject({ kind: "error", error: { code: "too_many_devices" } });
        expect(JSON.stringify([answer, full])).not.toMatch(/lrd_|ABCD2345EFGH/);

        m.secrets.set(
          ACCOUNT_SECRET_NAME,
          new TextEncoder().encode(
            JSON.stringify({
              keyId: "k",
              email: "other@example.test",
              workspace: "",
              tenantId: "t",
            }),
          ),
        );
        expect(yield* m.run("link")).toMatchObject({ kind: "error", error: { code: "not_found" } });
        expect(m.linked).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect.each(["disconnect", "remove"] as const)("%s ends this computer's link first", (how) =>
    Effect.gen(function* () {
      const m = yield* machines({});
      yield* connectApproved(m.run);
      yield* how === "remove" ? m.remove() : m.run("disconnect");
      expect(m.dropped).toEqual(["env-ws"]);
    }).pipe(Effect.scoped),
  );

  const inside = (home: string) =>
    JSON.parse(NodeFS.readFileSync(NodePath.join(home, "inside"), "utf8")) as { version: string };

  it.effect.each([
    { there: { version: "0.7.1" }, server: "updated", runs: "0.7.2" },
    { there: { version: "0.7.1", busy: true }, server: "busy", runs: "0.7.1" },
    { there: { version: "0.7.2" }, server: "current", runs: "0.7.2" },
    { there: { version: "0.7.3" }, server: "current", runs: "0.7.3" },
  ])(
    "two updates at once of a workspace on $there: $server once, its registration kept (core#2177)",
    ({ there, server, runs }) =>
      Effect.gen(function* () {
        const { run, calls, home, consoleRelay } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        NodeFS.writeFileSync(NodePath.join(home, "inside"), JSON.stringify(there));
        const before = calls().length;
        const answers = yield* Effect.all([run("update"), run("update")], {
          concurrency: "unbounded",
        });
        expect(
          answers.map((answer) => (answer.kind === "update" ? answer.server : answer)),
        ).toEqual([server, server === "updated" ? "current" : server]);
        expect(inside(home).version).toBe(runs);
        // Nothing starts beside a server that stays, and no sign-in, host or pairing is made.
        expect(launches(() => calls().slice(before))).toEqual(
          server === "updated" ? [TEST_HOST_ID] : [],
        );
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(consoleRelay.hostRevoked()).toBe(false);
        expect(yield* run("status", false)).toMatchObject({ environmentId: "env-ws" });
        expect(yield* run("update", false)).toMatchObject({ kind: "error" });
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    // The version can't be installed: the server inside was never touched.
    { scenario: "mismatch", launched: [], runs: "0.7.1" },
    { scenario: "new_version_fails", launched: ["0.7.2", "0.7.1"], runs: "0.7.1" },
    // Its database may be half upgraded: nothing else is started, which would end it.
    { scenario: "new_version_upgrades", launched: ["0.7.2"], runs: null },
  ])("a failed update ($scenario) goes on with the server that is there (core#2177)", (failure) =>
    Effect.gen(function* () {
      const { run, calls, home } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      NodeFS.writeFileSync(NodePath.join(home, "inside"), JSON.stringify({ version: "0.7.1" }));
      NodeFS.writeFileSync(NodePath.join(home, "scenario"), failure.scenario);
      const before = calls().length;
      expect(yield* run("update")).toMatchObject({ kind: "error" });
      expect(inside(home).version).toBe(failure.runs);
      const versions = calls()
        .slice(before)
        .filter((call) => "launchedHostId" in call)
        .map((call) => /^T3_ARCHIVE_VERSION='(.+)'$/m.exec(String(call.stdin))?.[1]);
      expect(versions).toEqual(failure.launched);
      // The next Send doesn't wait for the same failure again.
      const tried = calls().length;
      expect(yield* run("update")).toMatchObject({ kind: "update", server: "kept" });
      expect(calls()).toHaveLength(tried);
    }).pipe(Effect.scoped),
  );

  it.effect("a wake that can't install this version starts the one there before (core#2177)", () =>
    Effect.gen(function* () {
      const { run, wake, home } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      NodeFS.rmSync(NodePath.join(home, "inside"));
      NodeFS.writeFileSync(NodePath.join(home, "installed"), "0.7.1");
      NodeFS.writeFileSync(NodePath.join(home, "scenario"), "mismatch");
      expect(yield* wake()).toMatchObject({ kind: "workspace" });
      expect(inside(home).version).toBe("0.7.1");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a workspace that isn't connected here, or that another account connected, isn't updated (core#2177, core#2181)",
    () =>
      Effect.gen(function* () {
        const { run, calls, home, secrets } = yield* machines({});
        const refused = { kind: "error", error: { code: "not_found" } };
        expect(yield* run("update")).toMatchObject(refused);
        expect(calls()).toEqual([]);
        expect((yield* connectApproved(run)).kind).toBe("connected");
        NodeFS.writeFileSync(NodePath.join(home, "inside"), JSON.stringify({ version: "0.7.1" }));
        const before = calls().length;
        const first = JSON.parse(new TextDecoder().decode(secrets.get(ACCOUNT_SECRET_NAME)));
        // Another person of the same account, then the same person on another team.
        for (const change of [
          { email: "second@example.test" },
          { tenantId: "tenant-other-team" },
        ]) {
          secrets.set(
            ACCOUNT_SECRET_NAME,
            new TextEncoder().encode(JSON.stringify({ ...first, ...change })),
          );
          expect(yield* run("update")).toMatchObject(refused);
        }
        expect(calls()).toHaveLength(before);
        expect(inside(home).version).toBe("0.7.1");
      }).pipe(Effect.scoped),
  );

  it.effect("a wake starts the registered server again, with its relay host, and no sign-in", () =>
    Effect.gen(function* () {
      const { run, wake, calls, consoleRelay } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      const before = calls().length;
      expect(yield* wake()).toMatchObject({ kind: "workspace" });
      const after = calls().slice(before);
      // The identity is read and checked first, then the server starts with the kept host.
      expect(String(after[0]?.stdin)).toContain("relay workspace identity");
      expect(launches(() => after)).toEqual([TEST_HOST_ID]);
      expect(after.some((call) => String(call.stdin).includes("relay workspace pair"))).toBe(false);
      expect(consoleRelay.registrations).toHaveLength(1);
      expect(consoleRelay.hostRevoked()).toBe(false);
      expect(yield* run("status", false)).toMatchObject({ environmentId: "env-ws" });
    }).pipe(Effect.scoped),
  );

  it.effect("a wake starts nothing in a workspace that isn't connected, or lost its host", () =>
    Effect.gen(function* () {
      const { run, wake, calls, home } = yield* machines({});
      expect(yield* wake()).toMatchObject({ kind: "workspace" });
      // Not connected: nothing runs inside at all.
      expect(calls()).toEqual([]);
      expect((yield* connectApproved(run)).kind).toBe("connected");
      // The grant inside no longer matches this computer's record: the server isn't started.
      NodeFS.rmSync(NodePath.join(home, "adopted"));
      const before = calls().length;
      yield* wake();
      expect(launches(() => calls().slice(before))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a workspace that lost its registration inside signs in again and keeps its id, one host",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, home } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        NodeFS.rmSync(NodePath.join(home, "adopted"));
        expect(yield* connectApproved(run)).toMatchObject({
          kind: "connected",
          environmentId: "env-ws",
        });
        expect(consoleRelay.activeHosts()).toEqual([
          expect.objectContaining({ environmentId: "env-ws" }),
        ]);
      }).pipe(Effect.scoped),
  );

  const AGAIN = { token: "desktop-sign-in-again", refresh: "desktop-refresh-again" };
  /** An admin ends this computer's sign-in on Console; the same person signs in again here. */
  const signInAgain = (machine: Effect.Success<ReturnType<typeof machines>>) => {
    machine.consoleRelay.endSignIn(TEST_DESKTOP_SIGN_IN_TOKEN);
    machine.consoleRelay.signInAgain(AGAIN.token, AGAIN.refresh);
    machine.secrets.set(
      DEVICE_SESSION_SECRET_NAME,
      new TextEncoder().encode(
        JSON.stringify({
          consoleUrl: machine.consoleRelay.url,
          email: TEST_ACCOUNT_EMAIL,
          tenantId: TEST_ACCOUNT_TENANT_ID,
          accessToken: AGAIN.token,
          refreshToken: AGAIN.refresh,
          accessExpiresAt: Number.MAX_SAFE_INTEGER,
        }),
      ),
    );
  };
  /** A Cloud workspace on the company gateway, or one with models from LibraOS, connected. */
  const connectedCloud = Effect.fnUntraced(function* (
    on: "company gateway" | "LibraOS",
    options: Parameters<typeof machines>[0] = {},
  ) {
    const machine = yield* machines({
      deviceSession: {},
      gateway: true,
      ...(on === "LibraOS"
        ? { consoleId: TEST_CONSOLE_WORKSPACE_ID }
        : { ownGateway: OWN_GATEWAY, companyGateway: OWN_GATEWAY }),
      ...options,
    });
    machine.consoleRelay.exchangeForCompanyGateway();
    expect(yield* machine.run("connect")).toMatchObject({ kind: "connected" });
    return machine;
  });

  it.effect.each([
    { on: "company gateway", how: "connect", later: false },
    { on: "company gateway", how: "connect", later: true },
    { on: "company gateway", how: "wake", later: false },
    { on: "LibraOS", how: "connect", later: false },
    { on: "LibraOS", how: "wake", later: true },
  ] as const)(
    "a workspace whose registration ended with the person's sign-in is registered again on the first $how after they sign in again ($on, a day later: $later) (core#2268)",
    ({ on, how, later }) =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud(on);
        const { run, wake, calls, consoleRelay, secrets, home, routes } = machine;
        const link = consoleRelay.exchanges[0]?.audience;
        if (later) yield* expireSavedAccessSoon(secrets);
        signInAgain(machine);
        if (later) yield* TestClock.adjust("2 seconds");
        expect(consoleRelay.activeHosts()).toEqual([]);

        const before = calls().length;
        const answer = yield* how === "wake" ? wake() : run("connect");
        // No browser, no Disconnect: one new computer, with the workspace's own id and keys.
        expect(answer).toMatchObject({ kind: how === "wake" ? "workspace" : "connected" });
        expect(consoleRelay.requests).not.toContain("POST /v1/device/code");
        expect(
          consoleRelay.exchanges.map(({ audience, subject_token }) => [audience, subject_token]),
        )
          // The second is minted from the present sign-in.
          .toEqual([
            [link, TEST_DESKTOP_SIGN_IN_TOKEN],
            [link, AGAIN.token],
          ]);
        expect(consoleRelay.activeHosts()).toEqual([
          { id: expect.any(String), environmentId: "env-ws", hostKey: "HOSTKEY" },
        ]);
        const hostId = consoleRelay.activeHosts()[0]!.id;
        expect(hostId).not.toBe(TEST_HOST_ID);
        expect(record(secrets)).toMatchObject({
          hostId,
          environmentId: "env-ws",
          accessToken: `${TEST_MINTED_SIGN_IN_TOKEN}-2`,
          revoke: "none",
        });
        expect(yield* run("status", false)).toEqual({
          kind: "status",
          name: "dev",
          environmentId: "env-ws",
          relayHostId: hostId,
        });
        // Nothing inside is given up: no new identity, no forgotten registration.
        const ran = calls().slice(before).map(step);
        expect(ran).not.toContain("renew");
        expect(ran).not.toContain("forget");
        // No key is left to the person, and the app isn't told to drop the route it has: it pairs
        // with the new host first, as Connect's answer says.
        expect(yield* routes()).toMatchObject({ routes: [] });
        // This server's own link was to the host before, so the next folder copy makes a new one.
        expect(machine.dropped).toEqual(["env-ws"]);
        if (how === "wake") expect(answer).toMatchObject({ registeredAgain: true });
        else expect(answer).toMatchObject({ replacedHostIds: [TEST_HOST_ID] });
        const cleanup = yield* (yield* machine.restart()).cleanup();
        expect(cleanup).toEqual({ kind: "cleanup", workspaces: [] });
        if (on === "LibraOS") {
          // Console revoked the key with the sign-in that made it, so its server has a new one.
          expect(NodeFS.readFileSync(NodePath.join(home, "gateway-key"), "utf8")).toBe(
            `${TEST_WORKSPACE_GATEWAY_KEY}-2`,
          );
          expect(record(secrets)).toMatchObject({ gatewayKeyId: "gk2" });
          expect(record(secrets)).not.toHaveProperty("oldGatewayKeyIds");
        } else {
          // Its own gateway's key stays as it is.
          expect(consoleRelay.gatewayKeys()).toEqual([]);
          expect(ran).not.toContain("stop");
          expect(ran).not.toContain("workers clear");
        }
        // From here it is a good registration again: reused, as is one never dropped.
        expect(yield* run("connect")).toMatchObject({
          kind: "connected",
          replacedHostIds: [TEST_HOST_ID],
        });
        expect(yield* wake()).not.toHaveProperty("registeredAgain");
        expect(machine.dropped).toHaveLength(1);
        expect(consoleRelay.registrations).toHaveLength(2);
        expect(consoleRelay.exchanges).toHaveLength(2);
        expect(consoleRelay.activeHosts().map(({ id }) => id)).toEqual([hostId]);
        // Disconnected, both routes it was saved under go.
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(yield* routes()).toMatchObject({
          routes: [{ environmentId: "env-ws", relayHostId: hostId }, ROUTE],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a relay the workspace only can't reach, or a LibraOS that doesn't answer, registers nothing again (core#2268)",
    () =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud("company gateway");
        const { run, wake, consoleRelay, secrets, home } = machine;
        const scenario = NodePath.join(home, "scenario");
        const kept = record(secrets);
        const noCode = {
          kind: "error",
          error: { code: "failed", message: expect.stringContaining("give a pairing code") },
        };
        // The registration is good: the pairing step alone fails.
        NodeFS.writeFileSync(scenario, "relay_unreachable");
        expect(yield* run("connect")).toMatchObject(noCode);
        yield* wake();
        expect(consoleRelay.exchanges).toHaveLength(1);
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(consoleRelay.hostRevoked()).toBe(false);
        expect(record(secrets)).toEqual(kept);

        // Dropped, but LibraOS doesn't say so: a failed answer is no evidence.
        NodeFS.rmSync(scenario);
        signInAgain(machine);
        consoleRelay.answerEnvironments({ error: "unavailable" });
        expect(yield* run("connect")).toMatchObject(noCode);
        yield* wake();
        expect(consoleRelay.exchanges).toHaveLength(1);
        expect(record(secrets)).toEqual(kept);
        consoleRelay.answerEnvironments();
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.registrations).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect.each(["connect", "wake"] as const)(
    "a dropped registration LibraOS can't replace now on $0 stays as it was, and the next Connect replaces it (core#2268)",
    (how) =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud("LibraOS");
        const { run, wake, consoleRelay, secrets, routes } = machine;
        signInAgain(machine);
        const kept = record(secrets);
        // Registered at the Console, but the answer is lost.
        consoleRelay.answerRegistration({ unexpected: true });
        if (how === "wake") expect(yield* wake()).toMatchObject({ kind: "workspace" });
        else
          expect(yield* run("connect")).toMatchObject({
            kind: "error",
            error: { code: "unreachable" },
          });
        // The one that may have been made is revoked; the workspace isn't disconnected for it.
        expect(consoleRelay.activeHosts()).toEqual([]);
        expect(consoleRelay.signedOut(`${TEST_MINTED_SIGN_IN_TOKEN}-2`)).toBe(true);
        expect(record(secrets)).toEqual({ ...kept, dropped: true });
        expect(yield* routes()).toMatchObject({ routes: [] });
        consoleRelay.answerRegistration(null);
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.activeHosts()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  /** From the next registration on, the workspace does this. */
  const failOnceRegistered = (
    machine: Effect.Success<ReturnType<typeof machines>>,
    scenario: string,
  ) =>
    machine.consoleRelay.onRegistration(() =>
      NodeFS.writeFileSync(NodePath.join(machine.home, "scenario"), scenario),
    );
  /** The routes the app is told to drop. */
  const routesOf = (answer: AgentdWorkspaceMachine) =>
    answer.kind === "routes" ? answer.routes : null;

  it.effect.each([
    { on: "company gateway", how: "connect", fails: "adopt_unanswered" },
    { on: "company gateway", how: "wake", fails: "marker_fails" },
    { on: "company gateway", how: "wake", fails: "new_version_fails" },
    { on: "LibraOS", how: "connect", fails: "new_version_fails" },
  ] as const)(
    "a new registration that fails inside on $how ($fails, $on) never drops the saved address, and the next try replaces it (core#2268)",
    ({ on, how, fails }) =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud(on, { workers: "missing" });
        const { run, wake, consoleRelay, secrets, home, routes } = machine;
        signInAgain(machine);
        failOnceRegistered(machine, fails);
        yield* how === "wake" ? wake() : run("connect");
        const failed = consoleRelay.registrations.length;
        expect(failed).toBe(2);
        // Only the new registration is revoked: the app still has the workspace under the old one,
        // and dropping its last address would drop the unsent text of its chats too.
        expect(consoleRelay.activeHosts()).toEqual([]);
        expect(routesOf(yield* routes())).not.toContainEqual(ROUTE);
        expect(record(secrets)).toMatchObject({ hostId: TEST_HOST_ID, revoke: "none" });
        expect(yield* run("status", false)).toEqual({
          kind: "status",
          name: "dev",
          environmentId: "env-ws",
          relayHostId: TEST_HOST_ID,
        });

        consoleRelay.onRegistration(() => {});
        NodeFS.rmSync(NodePath.join(home, "scenario"), { force: true });
        const again = yield* how === "wake" ? wake() : run("connect");
        if (how === "wake") expect(again).toMatchObject({ registeredAgain: true });
        // The app adds the new address first, then drops the one it has.
        expect(yield* run("connect")).toMatchObject({
          kind: "connected",
          environmentId: "env-ws",
          replacedHostIds: [TEST_HOST_ID],
        });
        expect(consoleRelay.registrations).toHaveLength(failed + 1);
        expect(consoleRelay.activeHosts()).toHaveLength(1);
        expect(routesOf(yield* routes())).not.toContainEqual(ROUTE);
        if (on === "LibraOS") {
          // Also Engine's workers inside are off the key that went with the failed try.
          const key = NodeFS.readFileSync(NodePath.join(home, "gateway-key"), "utf8");
          expect(NodeFS.readFileSync(NodePath.join(home, "workers-key"), "utf8")).toBe(key);
          expect(consoleRelay.gatewayKeys().filter(({ revoked }) => !revoked)).toHaveLength(1);
        }
        // Disconnect is the person's own word: then the old address goes too.
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(routesOf(yield* routes())).toContainEqual(ROUTE);
      }).pipe(Effect.scoped),
  );

  it.effect.each([0, 1, 2, 3, 4, 5, 6])(
    "a restart after write %i of a new registration never drops the saved address, and the next Connect goes on (core#2268)",
    (crashAfter) =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud("company gateway");
        const { run, consoleRelay, secrets, home, restart, recordWrites, crash } = machine;
        signInAgain(machine);
        const adopted = NodePath.join(home, "adopted");
        const before = NodeFS.readFileSync(adopted, "utf8");
        const stop = recordWrites();
        expect((yield* run("connect")).kind).toBe("connected");
        const writes = stop();
        const [made] = consoleRelay.activeHosts();
        // Mark the kept record, write the new one and its index entry, name its host there, move it
        // to the workspace's name, delete the first copy and its index entry.
        expect(writes).toHaveLength(7);
        yield* crash();
        secrets.clear();
        for (const [key, value] of writes[crashAfter]!) secrets.set(key, value);
        // The workspace is handed the new host only once a record names it.
        const named = [...secrets.values()].some((value) =>
          new TextDecoder().decode(value).includes(made!.id),
        );
        if (!named) NodeFS.writeFileSync(adopted, before);

        const restarted = yield* restart();
        yield* restarted.run("status", false);
        yield* TestClock.adjust("2 seconds");
        yield* retryAt(restarted.run, "1 second");
        expect(routesOf(yield* restarted.routes())).not.toContainEqual(ROUTE);
        expect(yield* restarted.run("connect")).toMatchObject({
          kind: "connected",
          environmentId: "env-ws",
          replacedHostIds: [TEST_HOST_ID],
        });
        expect(routesOf(yield* restarted.routes())).not.toContainEqual(ROUTE);
        expect(consoleRelay.activeHosts()).toHaveLength(1);
        expect(retiredKeys(secrets)).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a dropped workspace whose id another account's computer took keeps its saved address when the new registration fails (core#2268)",
    () =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud("company gateway");
        const { run, consoleRelay, home, routes } = machine;
        signInAgain(machine);
        consoleRelay.addComputer({ environmentId: "env-ws", hostKey: "OTHER", listed: false });
        failOnceRegistered(machine, "adopt_unanswered");
        expect((yield* run("connect")).kind).toBe("error");
        expect(routesOf(yield* routes())).not.toContainEqual(ROUTE);
        consoleRelay.onRegistration(() => {});
        NodeFS.rmSync(NodePath.join(home, "scenario"));
        expect(yield* run("connect")).toMatchObject({
          kind: "connected",
          environmentId: "env-new-1",
        });
        expect(routesOf(yield* routes())).not.toContainEqual(ROUTE);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a workspace removed on My computers is registered again on Connect, with the browser's approval where none can be minted (core#2268)",
    () =>
      Effect.gen(function* () {
        const { run, wake, calls, consoleRelay, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        consoleRelay.removeOnMyComputers();
        // A wake opens no browser, so the workspace starts as it was.
        yield* wake();
        expect(launches(calls).at(-1)).toBe(TEST_HOST_ID);
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(yield* connectApproved(run)).toMatchObject({
          kind: "connected",
          environmentId: "env-ws",
        });
        // The sign-in it replaces, still good, is ended.
        expect(consoleRelay.signedOut(TEST_SIGN_IN_TOKEN)).toBe(true);
        expect(consoleRelay.activeHosts()).toHaveLength(1);
        expect(record(secrets)).toMatchObject({
          accessToken: `${TEST_SIGN_IN_TOKEN}-2`,
          revoke: "none",
        });
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    { who: "another person", change: { email: "second@example.test" } },
    { who: "another team", change: { tenantId: "tenant-other-team" } },
  ])("a wake as $who leaves a workspace's dropped registration alone (core#2268)", ({ change }) =>
    Effect.gen(function* () {
      const machine = yield* connectedCloud("company gateway");
      const { wake, calls, consoleRelay, secrets } = machine;
      const kept = record(secrets);
      signInAgain(machine);
      for (const name of [ACCOUNT_SECRET_NAME, DEVICE_SESSION_SECRET_NAME])
        secrets.set(
          name,
          new TextEncoder().encode(
            JSON.stringify({
              ...JSON.parse(new TextDecoder().decode(secrets.get(name))),
              ...change,
            }),
          ),
        );
      const before = calls().length;
      yield* wake();
      expect(calls()).toHaveLength(before);
      expect(consoleRelay.exchanges).toHaveLength(1);
      expect(record(secrets)).toEqual(kept);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a dropped workspace with a chat running on an older server says to connect once it ends, then is registered again (core#2268)",
    () =>
      Effect.gen(function* () {
        const machine = yield* connectedCloud("company gateway");
        const { run, consoleRelay, secrets, home } = machine;
        signInAgain(machine);
        const kept = record(secrets);
        const older = (busy: boolean) =>
          NodeFS.writeFileSync(
            NodePath.join(home, "inside"),
            JSON.stringify({ version: "0.7.1", busy }),
          );
        older(true);
        expect(yield* run("connect")).toMatchObject({
          kind: "error",
          error: { message: expect.stringContaining("A chat is running in workspace dev") },
        });
        expect(record(secrets)).toEqual(kept);
        older(false);
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.registrations).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  // Item 9: the plan's computers are used up.
  it.effect("says the plan's computers are in use, and leaves nothing behind", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      consoleRelay.addComputer({ environmentId: "env-laptop", hostKey: "LAPTOP" });
      consoleRelay.limitComputers(1);
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.code).toBe("too_many_computers");
      expect(answer.kind === "error" && answer.error.message).toContain("My computers");
      expect(consoleRelay.signOuts()).toBe(1);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  // Finding 3: the workspace joins the account this computer is signed in to.
  it.effect.each([
    { label: "a different email", email: "owner@example.test", tenantId: TEST_ACCOUNT_TENANT_ID },
    {
      label: "the same email in a different tenant",
      email: TEST_ACCOUNT_EMAIL,
      tenantId: "tenant-other",
    },
  ])("refuses browser approval from %s", ({ email, tenantId }) =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({
        signedIn: email,
        signedInTenant: tenantId,
      });
      const answer = yield* connectApproved(run);
      expect(answer.kind === "error" && answer.error.code).toBe("sign_in_needed");
      expect(answer.kind === "error" && answer.error.message).toContain(email);
      expect(consoleRelay.registrations).toEqual([]);
      expect(consoleRelay.signOuts()).toBe(1);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  const EXCHANGE = {
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    client_id: "agentd-desktop",
    subject_token: TEST_DESKTOP_SIGN_IN_TOKEN,
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    audience: TEST_CONSOLE_WORKSPACE_ID,
    device_name: "Workspace dev",
  };
  const EVERY_SIGN_IN_TOKEN = [
    TEST_DESKTOP_SIGN_IN_TOKEN,
    TEST_DESKTOP_REFRESH_TOKEN,
    TEST_MINTED_SIGN_IN_TOKEN,
    TEST_MINTED_REFRESH_TOKEN,
  ];
  const keptSignIn = (secrets: Map<string, Uint8Array>) => {
    const raw = secrets.get(DEVICE_SESSION_SECRET_NAME);
    return raw === undefined
      ? null
      : (JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>);
  };

  it.effect(
    "connects a Cloud workspace with a sign-in minted from this computer's: no code, no browser, and no token shown",
    () =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({
          consoleId: TEST_CONSOLE_WORKSPACE_ID,
          deviceSession: {},
          gateway: true,
        });
        consoleRelay.exchangeTokens(true);
        const logged = vi.spyOn(console, "log");
        const connected = yield* run("connect");
        const status = yield* run("status", false);
        logged.mockRestore();
        expect(connected).toMatchObject({
          kind: "connected",
          name: "dev",
          environmentId: "env-ws",
        });
        expect(consoleRelay.requests).not.toContain("POST /v1/device/code");
        expect(consoleRelay.exchanges).toEqual([EXCHANGE]);
        // Where an approved code's sign-in goes: the record, the host and the Gateway key.
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(record(secrets)).toMatchObject({
          hostId: TEST_HOST_ID,
          accessToken: TEST_MINTED_SIGN_IN_TOKEN,
          refreshToken: TEST_MINTED_REFRESH_TOKEN,
          accountEmail: TEST_ACCOUNT_EMAIL,
          tenantId: TEST_ACCOUNT_TENANT_ID,
          revoke: "none",
          gatewayKeyId: "gk1",
        });
        expect(consoleRelay.gatewayKeys()).toMatchObject([{ session: "m1", revoked: false }]);
        for (const token of EVERY_SIGN_IN_TOKEN) {
          for (const shown of [connected, status, logged.mock.calls])
            expect(JSON.stringify(shown)).not.toContain(token);
          for (const call of calls()) expect(JSON.stringify(call)).not.toContain(token);
        }
        // Disconnect signs out the workspace's sign-in alone, as before; this computer's stays.
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(consoleRelay.signedOut(TEST_MINTED_SIGN_IN_TOKEN)).toBe(true);
        expect(consoleRelay.signedOut(TEST_DESKTOP_SIGN_IN_TOKEN)).toBe(false);
        expect(consoleRelay.gatewayKeys()).toMatchObject([{ revoked: true }]);
        expect(record(secrets)).toBeNull();
        expect(keptSignIn(secrets)).toMatchObject({ accessToken: TEST_DESKTOP_SIGN_IN_TOKEN });
      }).pipe(Effect.scoped),
  );

  it.effect("trades this computer's expired sign-in first, and keeps its next refresh token", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({
        consoleId: TEST_CONSOLE_WORKSPACE_ID,
        deviceSession: { accessExpiresAt: 0 },
      });
      consoleRelay.exchangeTokens(true);
      expect(yield* run("connect")).toMatchObject({ kind: "connected" });
      expect(consoleRelay.refreshTrades()).toBe(1);
      // The one traded is spent: sent again, Console would sign this computer out.
      expect(keptSignIn(secrets)).toMatchObject({
        refreshToken: `${TEST_DESKTOP_REFRESH_TOKEN}-r1`,
      });
      expect(consoleRelay.exchanges).toHaveLength(1);
      expect(consoleRelay.requests).not.toContain("POST /v1/device/code");
    }).pipe(Effect.scoped),
  );

  const unsure = (error: string) => ({ status: 400, body: { error, error_description: "no" } });
  type DeviceSessionOption = { readonly accessExpiresAt?: number; readonly refreshToken?: string };
  /** Each with the workspace's Console id and this computer's sign-in kept, unless it says. */
  const fallback = (
    why: string,
    exchanges: number,
    options: {
      readonly answer?: { readonly status: number; readonly body: unknown };
      readonly consoleId?: string | null;
      readonly deviceSession?: DeviceSessionOption | null;
      readonly onCompanyGateway?: boolean;
    } = {},
  ) => ({
    why,
    exchanges,
    answer: options.answer ?? null,
    consoleId: options.consoleId === undefined ? TEST_CONSOLE_WORKSPACE_ID : options.consoleId,
    deviceSession: options.deviceSession === undefined ? {} : options.deviceSession,
    onCompanyGateway: options.onCompanyGateway === true,
  });
  it.effect.each([
    fallback("a Console without the exchange (404)", 1),
    fallback("a deployment that can't mint", 1, { answer: unsure("unsupported_grant_type") }),
    fallback("a workspace Console refuses", 1, { answer: unsure("invalid_target") }),
    fallback("the account's rate limit", 1, {
      answer: { status: 429, body: { error: "slow_down" } },
    }),
    fallback("a Console that can't check now", 1, {
      answer: { status: 503, body: { error: "temporarily_unavailable" } },
    }),
    fallback("a sign-in for another workspace", 1, {
      answer: {
        status: 200,
        body: {
          access_token: "minted-for-another",
          refresh_token: "minted-for-another-refresh",
          issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
          workspace_id: "cws_ffffffffffff",
          tenant_id: TEST_ACCOUNT_TENANT_ID,
          email: TEST_ACCOUNT_EMAIL,
        },
      },
    }),
    fallback("this computer's sign-in from before this build", 0, { deviceSession: null }),
    fallback("this computer's sign-in ended on Console", 0, {
      deviceSession: { accessExpiresAt: 0, refreshToken: "spent" },
    }),
    fallback("a workspace with no Console id", 0, { consoleId: null }),
    fallback("a company gateway's workspace an older Console doesn't take (core#2156)", 1, {
      answer: unsure("invalid_target"),
      consoleId: null,
      onCompanyGateway: true,
    }),
  ])("asks for the browser approval as before with $why, saying nothing of it", (fallback) =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({
        ...(fallback.consoleId === null ? {} : { consoleId: fallback.consoleId }),
        ...(fallback.deviceSession === null ? {} : { deviceSession: fallback.deviceSession }),
        ...(fallback.onCompanyGateway
          ? { ownGateway: OWN_GATEWAY, companyGateway: OWN_GATEWAY }
          : {}),
      });
      if (fallback.answer !== null) {
        consoleRelay.exchangeTokens(true);
        consoleRelay.answerExchanges(fallback.answer);
      }
      const logged = vi.spyOn(console, "log");
      const started = yield* run("connect");
      logged.mockRestore();
      expect(started).toEqual({
        kind: "signIn",
        name: "dev",
        userCode: TEST_USER_CODE,
        verificationUriComplete: expect.any(String),
        expiresAt: expect.any(Number),
      });
      expect(consoleRelay.exchanges).toHaveLength(fallback.exchanges);
      expect(record(secrets)).toBeNull();
      // A sign-in minted for another workspace is signed out again, never used.
      if (fallback.why === "a sign-in for another workspace")
        expect(consoleRelay.requests).toContain("POST /v1/device/sign-out");
      // A refresh token Console refused is dropped: nothing is minted from it again.
      if (fallback.deviceSession?.refreshToken === "spent") expect(keptSignIn(secrets)).toBeNull();
      for (const token of [...EVERY_SIGN_IN_TOKEN, "minted-for-another"])
        expect(JSON.stringify(logged.mock.calls)).not.toContain(token);
      // The approval then connects the workspace as before.
      const finishing = yield* run("await").pipe(Effect.forkChild);
      yield* TestClock.adjust("2 seconds");
      expect(yield* Fiber.join(finishing)).toMatchObject({ kind: "connected" });
      expect(record(secrets)).toMatchObject({ refreshToken: TEST_REFRESH_TOKEN });
    }).pipe(Effect.scoped),
  );

  // The address as LibraOS may write it: the same origin, another string.
  const COMPANY_GATEWAY = "https://Gateway.example.com:443/v1/";
  const GATEWAY_EXCHANGE = { ...EXCHANGE, audience: "gateway:dev" };

  it.effect.each([
    { said: "names its gateway", ownGateway: OWN_GATEWAY },
    {
      said: "says it is on the gateway set now",
      ownGateway: null,
      opensOn: { provider: "gateway", gateway: `${OWN_GATEWAY}/` } as const,
    },
  ])(
    "connects a workspace on the account's company gateway with no browser, and signs it out as any other, when Engine $said (core#2156)",
    ({ said: _said, ...engine }) =>
      Effect.gen(function* () {
        const { run, wake, consoleRelay, secrets } = yield* machines({
          ...engine,
          companyGateway: COMPANY_GATEWAY,
          deviceSession: {},
          gateway: true,
        });
        consoleRelay.exchangeForCompanyGateway();
        expect(yield* run("connect")).toMatchObject({ kind: "connected", name: "dev" });
        expect(consoleRelay.exchanges).toEqual([GATEWAY_EXCHANGE]);
        expect(consoleRelay.requests).not.toContain("POST /v1/device/code");
        expect(record(secrets)).toMatchObject({
          hostId: TEST_HOST_ID,
          accessToken: TEST_MINTED_SIGN_IN_TOKEN,
          refreshToken: TEST_MINTED_REFRESH_TOKEN,
          revoke: "none",
        });
        // Its models stay its gateway's, and a wake or the app's ask signs in no more.
        expect(consoleRelay.gatewayKeys()).toEqual([]);
        yield* wake();
        expect(yield* run("gateway")).toMatchObject({ kind: "gateway", gateway: "workspace" });
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.exchanges).toHaveLength(1);
        // Disconnect a day later trades its refresh token, and ends that sign-in alone.
        yield* expireSavedAccessSoon(secrets);
        yield* TestClock.adjust("2 seconds");
        expect((yield* run("disconnect")).kind).toBe("disconnected");
        expect(consoleRelay.refreshTrades()).toBe(1);
        expect(consoleRelay.signedOut(TEST_MINTED_SIGN_IN_TOKEN)).toBe(true);
        expect(consoleRelay.signedOut(TEST_DESKTOP_SIGN_IN_TOKEN)).toBe(false);
        expect(consoleRelay.activeHosts()).toEqual([]);
        expect(record(secrets)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "connects a company gateway's workspace opened again under its name, whose earlier sign-in LibraOS ends as it mints (core#2156)",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, home, secrets } = yield* machines({
          ownGateway: OWN_GATEWAY,
          companyGateway: COMPANY_GATEWAY,
          deviceSession: {},
        });
        consoleRelay.exchangeForCompanyGateway();
        expect((yield* run("connect")).kind).toBe("connected");
        NodeFS.rmSync(NodePath.join(home, "adopted"));
        yield* expireSavedAccessSoon(secrets);
        yield* TestClock.adjust("2 seconds");
        expect(yield* run("connect")).toMatchObject({ kind: "connected" });
        expect(consoleRelay.exchanges).toEqual([GATEWAY_EXCHANGE, GATEWAY_EXCHANGE]);
        expect(record(secrets)).toMatchObject({
          accessToken: `${TEST_MINTED_SIGN_IN_TOKEN}-2`,
          revoke: "none",
        });
        expect(consoleRelay.activeHosts()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  type Machines = Parameters<typeof machines>[0];
  const OTHER_GATEWAY = "https://other.example.com";
  /** On the account's company gateway, as Engine and LibraOS say, but for `options`. */
  const unnamed = (why: string, options: Machines) => ({ why, options });
  it.effect.each([
    unnamed("a workspace on another gateway", { ownGateway: OTHER_GATEWAY }),
    unnamed("another gateway set now", {
      ownGateway: null,
      opensOn: { provider: "gateway", gateway: OTHER_GATEWAY },
    }),
    unnamed("the company gateway set only while the server was installed", {
      ownGateway: null,
      opensOn: { provider: "gateway", gateway: OWN_GATEWAY },
      ownGatewayOnceInstalled: OTHER_GATEWAY,
    }),
    unnamed("LibraOS Cloud set now", {
      ownGateway: null,
      opensOn: { provider: "cloud", gateway: OWN_GATEWAY },
    }),
    unnamed("an Engine that doesn't say which gateway is set", { ownGateway: null }),
    unnamed("an account not on a company gateway", { companyGateway: undefined }),
    unnamed("a company gateway LibraOS names no address of", { companyGateway: null }),
    unnamed("an account LibraOS can't read now", { companyGateway: "unreadable" }),
  ])("never sends LibraOS the workspace's name with $why (core#2156)", ({ options }) =>
    Effect.gen(function* () {
      const { run, consoleRelay } = yield* machines({
        ownGateway: OWN_GATEWAY,
        companyGateway: COMPANY_GATEWAY,
        deviceSession: {},
        ...options,
      });
      consoleRelay.exchangeForCompanyGateway();
      expect(yield* run("connect")).toMatchObject({ kind: "signIn", userCode: TEST_USER_CODE });
      expect(consoleRelay.exchanges).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("asks to sign in to LibraOS first, before any browser opens", () =>
    Effect.gen(function* () {
      const { run, consoleRelay } = yield* machines({ signedIn: null });
      const answer = yield* run("connect");
      expect(answer.kind === "error" && answer.error.code).toBe("sign_in_needed");
      expect(consoleRelay.requests.filter((line) => line.includes("/v1/device"))).toEqual([]);
    }).pipe(Effect.scoped),
  );

  // Finding 4: the revocation record is kept before registering, and an unclear answer keeps it.
  it.effect(
    "keeps the record from before the registration, and revokes after an unclear answer",
    () =>
      Effect.gen(function* () {
        const { run, consoleRelay, secrets } = yield* machines({});
        // The way to revoke is kept before LibraOS is asked: a crash then loses nothing.
        let keptFirst: unknown = null;
        consoleRelay.onRegistration(() => (keptFirst = record(secrets)));
        // Registered at the Console, but the answer is lost.
        consoleRelay.answerRegistration({ unexpected: true });
        const answer = yield* connectApproved(run);
        expect(answer.kind === "error" && answer.error.code).toBe("unreachable");
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(keptFirst).toMatchObject({
          refreshToken: TEST_REFRESH_TOKEN,
          hostId: "",
          revoke: "pending",
        });
        // The record outlived the registration, and the host was revoked through it.
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(record(secrets)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("an unreadable secret store is no answer, not 'nothing to revoke'", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* connectApproved(run)).kind).toBe("connected");
      secrets.set("libraos-workspace-host-dev", new TextEncoder().encode("{not json"));
      const answer = yield* run("disconnect");
      expect(answer.kind).toBe("error");
      expect(consoleRelay.hostRevoked()).toBe(false);
      expect(secrets.has("libraos-workspace-host-dev")).toBe(true);
    }).pipe(Effect.scoped),
  );

  // Finding 7: a reply that isn't a host grant never reaches the workspace.
  it.effect("keeps the browser on the configured Console's device page", () =>
    Effect.gen(function* () {
      const { run, consoleRelay } = yield* machines({});
      consoleRelay.setVerificationPage("https://verification.example.test/device");
      expect((yield* run("connect")).kind).toBe("error");
      consoleRelay.setVerificationPage(`${consoleRelay.url}/elsewhere`);
      expect((yield* run("connect")).kind).toBe("error");
      expect(consoleRelay.requests).not.toContain("POST /v1/device/token");
    }).pipe(Effect.scoped),
  );

  // Finding 6: what is shown and opened never carries the private polling code.
  it.effect.each([
    { label: "a display code of another shape", fields: { user_code: "test-device-code" } },
    { label: "a display code of lower case", fields: { user_code: "bcdf-ghjk" } },
    { label: "the polling code in the link", query: "?user_code=BCDF-GHJK&d=test-device-code" },
    { label: "another query in the link", query: "?code=BCDF-GHJK" },
    { label: "a fragment in the link", query: "?user_code=BCDF-GHJK#test-device-code" },
    { label: "an escaped polling code", query: "?user_code=BCDF-GHJK&d=test%2Ddevice%2Dcode" },
  ])("refuses a sign-in answer with $label", ({ fields, query }) =>
    Effect.gen(function* () {
      const { run, consoleRelay } = yield* machines({});
      consoleRelay.answerDeviceCode(
        query === undefined
          ? (fields ?? {})
          : { verification_uri_complete: `${consoleRelay.url}/device${query}` },
      );
      const answer = yield* run("connect");
      expect(answer.kind).toBe("error");
      expect(JSON.stringify(answer)).not.toContain("test-device-code");
      expect(consoleRelay.requests).not.toContain("POST /v1/device/token");
    }).pipe(Effect.scoped),
  );

  it.effect.each([
    { label: "access token", token: TEST_SIGN_IN_TOKEN, hostToken: TEST_SIGN_IN_TOKEN },
    {
      label: "refresh token",
      token: TEST_HOST_TOKEN,
      refresh: TEST_HOST_TOKEN,
      hostToken: TEST_HOST_TOKEN,
    },
    {
      label: "refresh token as the host ID",
      token: TEST_REFRESH_TOKEN,
      hostId: TEST_REFRESH_TOKEN,
    },
    {
      label: "private polling code in the host token",
      token: "test-device-code",
      hostToken: "lrh_test-device-code-0123456789",
    },
  ])(
    "rejects a registration that repeats the sign-in's $label",
    ({ token, refresh, hostId, hostToken }) =>
      Effect.gen(function* () {
        const { run, calls, consoleRelay, secrets } = yield* machines({});
        if (refresh !== undefined) consoleRelay.setRefreshToken(refresh);
        consoleRelay.answerRegistration({
          host_id: hostId ?? TEST_HOST_ID,
          host_token: hostToken ?? TEST_HOST_TOKEN,
        });
        const answer = yield* connectApproved(run);
        expect(answer.kind).toBe("error");
        expect(JSON.stringify(answer)).not.toContain(token);
        expect(calls().some((call) => String(call.stdin).includes("relay workspace adopt"))).toBe(
          false,
        );
        expect(consoleRelay.hostRevoked()).toBe(true);
        expect(record(secrets)).toBeNull();
      }).pipe(Effect.scoped),
  );

  // Finding 6.
  it.effect.each(["other_host", "pair_query", "relay_path", "invalid_device_grant"])(
    "refuses a pairing link outside the registered relay route (%s)",
    (scenario) =>
      Effect.gen(function* () {
        const { run } = yield* machines({ scenario });
        const answer = yield* connectApproved(run);
        expect(answer.kind === "error" && answer.error.message).toContain(
          "pairing link for another computer",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("a sign-in approved after Disconnect registers nothing and is signed out", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      expect((yield* run("connect")).kind).toBe("signIn");
      const finishing = yield* run("await").pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect((yield* run("disconnect")).kind).toBe("disconnected");
      yield* TestClock.adjust("2 seconds");
      const answer = yield* Fiber.join(finishing);
      expect(answer.kind === "error" && answer.error.message).toContain("was disconnected");
      expect(consoleRelay.registrations).toEqual([]);
      expect(consoleRelay.signOuts()).toBe(1);
      expect(record(secrets)).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("signs a workspace in only from the desktop app on the Engine's computer", () =>
    Effect.gen(function* () {
      const { run, calls, consoleRelay } = yield* machines({});
      for (const action of ["connect", "await"] as const) {
        const answer = yield* run(action, false);
        expect(answer.kind === "error" && answer.error.message).toContain(
          "from the LibraOS Next app on the computer that runs LibraOS Engine",
        );
      }
      expect(calls()).toEqual([]);
      expect((yield* run("status", false)).kind).toBe("status");
      expect((yield* run("connect", "first-desktop")).kind).toBe("signIn");
      expect((yield* run("await", "second-desktop")).kind).toBe("error");
      expect(consoleRelay.requests).not.toContain("POST /v1/device/token");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not replace a workspace's revocation record while the old host is still active",
    () =>
      Effect.gen(function* () {
        const { run, home, consoleRelay, secrets } = yield* machines({});
        expect((yield* connectApproved(run)).kind).toBe("connected");
        NodeFS.rmSync(NodePath.join(home, "adopted"));
        consoleRelay.ignoreSignOuts(true);
        expect((yield* connectApproved(run)).kind).toBe("error");
        expect(consoleRelay.registrations).toHaveLength(1);
        expect(record(secrets)).toMatchObject({
          hostId: TEST_HOST_ID,
          accessToken: TEST_SIGN_IN_TOKEN,
          revoke: "pending",
        });
      }).pipe(Effect.scoped),
  );

  it.effect("declines registration when the restart index cannot be read", () =>
    Effect.gen(function* () {
      const { run, consoleRelay, secrets } = yield* machines({});
      secrets.set("libraos-workspace-hosts", new TextEncoder().encode("{not json"));
      expect((yield* connectApproved(run)).kind).toBe("error");
      expect(consoleRelay.registrations).toEqual([]);
      expect(consoleRelay.signOuts()).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("says to install Engine when it is missing", () =>
    Effect.gen(function* () {
      const { run } = yield* machines({ engine: false });
      const answer = yield* run("connect");
      expect(answer.kind === "error" && answer.error.code).toBe("engine_missing");
      expect(answer.kind === "error" && answer.error.message).toContain("Install LibraOS Engine");
    }).pipe(Effect.scoped),
  );

  it.effect("says to wake a workspace that isn't running, before running anything in it", () =>
    Effect.gen(function* () {
      const saved = yield* machines({ state: "saved" });
      const answer = yield* saved.run("connect");
      expect(answer).toEqual({
        kind: "error",
        error: {
          code: "not_running",
          message: "Workspace dev is saved, not running. Wake it, then connect again.",
        },
      });
      expect(saved.calls()).toEqual([]);
      // Saved between the list and the command: Engine's own refusal says the same.
      const raced = yield* machines({ scenario: "not_running" });
      const refused = yield* raced.run("connect");
      expect(refused.kind === "error" && refused.error.code).toBe("not_running");
    }).pipe(Effect.scoped),
  );

  it.effect("refuses an archive that isn't the pinned one, and signs nothing in", () =>
    Effect.gen(function* () {
      const { run, calls, consoleRelay } = yield* machines({ scenario: "mismatch" });
      const answer = yield* run("connect");
      expect(answer.kind === "error" && answer.error.code).toBe("archive_mismatch");
      expect(answer.kind === "error" && answer.error.message).toContain("Update LibraOS Next");
      expect(calls().map((call) => call.sub)).toEqual(["exec"]);
      expect(consoleRelay.requests).toEqual([]);
    }).pipe(Effect.scoped),
  );
});
