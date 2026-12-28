import * as NodeOS from "node:os";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AgentdCloudSetup,
  type AgentdCloudTaskInput,
  AgentdStartTaskInput,
  AgentdRetryStartInput,
  AgentdWorkerTool,
} from "@t3tools/contracts/agentd";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestClock from "effect/testing/TestClock";

import * as BackgroundPolicy from "../background/BackgroundPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as AgentdBridge from "./AgentdBridge.ts";
import { projectFolderTrust } from "./projectFolderTrust.ts";
import {
  RESERVE_ATTEMPT,
  attemptRecord,
  releaseRecord,
  reserveRecord,
  submissionFingerprint,
} from "./agentdCloudSubmissions.ts";

const encodeCloudSetup = Schema.encodeEffect(AgentdCloudSetup);
const decodeStartTask = Schema.decodeEffect(AgentdStartTaskInput);
const startTaskOption = Schema.decodeUnknownOption(AgentdStartTaskInput);
const retryStartOption = Schema.decodeUnknownOption(AgentdRetryStartInput);

// Recorded from agentd v0.1.13 (`handoff list --json`, `handoff show ID --json`, `doctor --json`),
// trimmed; unknown keys stay to show they are ignored.
const LIST_JSON = `[
 {
  "a2a_state": "working",
  "check": "vp run check:changed",
  "claimer": "codex-615065aa16",
  "claimer_user": "alice",
  "from": "claude-67a65e011e",
  "goal": "Implement libraos/agentd-desktop-next#16: Offer Claude Code, Codex and opencode",
  "id": "hof-b449178313",
  "issue": "libraos/agentd-desktop-next#16",
  "origin": { "dir": "/home/alice/src/agentd-desktop", "tool": "claude" },
  "project": "libraos/agentd-desktop-next",
  "report": { "next_due": "2026-11-18T09:08:31+00:00" },
  "state": "claimed",
  "to_user": null,
  "updated": "2026-11-18T08:54:30+00:00",
  "version": 2,
  "worker_running": true,
  "worker_state": null
 },
 {
  "a2a_state": "completed",
  "claimer": "claude-8c11cb50d2",
  "goal": "Implement acme/api#897 (read it first: gh issue view 897 -R acme/api): in the weekly report, spli",
  "id": "hof-a6e5f4e329",
  "issue": "acme/api#897",
  "project": "acme/api",
  "state": "done",
  "title": "Weekly report: split retries by cause",
  "updated": "2026-11-18T06:47:57+00:00",
  "version": 3,
  "worker_state": null
 }
]`;

const SHOW_JSON = `{
 "a2a_state": "completed",
 "accept": ["A done with a passed check", "B created on the same PR after it merged: A is redone"],
 "body": { "goal": "Implement acme/api#897", "keep": "reverted stays a false accept" },
 "budget": "120m,$12",
 "budget_state": null,
 "check_cmd": "npm test -- report",
 "cloud_state": null,
 "cost": {
  "inference": { "usd": 2.87 },
  "total": { "estimate": true, "inference_usd": 2.87, "lines": 1, "partial": false, "usd": 2.87 }
 },
 "created": "2026-11-18T06:24:58+00:00",
 "dispatched": "2026-11-18T06:25:04+00:00",
 "id": "hof-a6e5f4e329",
 "lease_branch": null,
 "lease_device": null,
 "project": "acme/api",
 "state": "done",
 "title": null,
 "updated": "2026-11-18T06:47:57+00:00",
 "verdict": {
  "check": "passed: npm test -- report",
  "delivery": "unmerged: 18 commit(s) on agentd/hof-a6e5f4e329 not in main",
  "next": "verified: merge it as it is.",
  "verdict": "verified"
 },
 "worker_branch": "agentd/hof-a6e5f4e329",
 "worker_log": "/data/agentd/.state/dispatch/hof-a6e5f4e329-20261118T062504.log",
 "worker_note": null,
 "worker_state": "",
 "worker_tool": "claude"
}`;

const DOCTOR_JSON = `{
 "checks": [
  { "id": "binary", "status": "pass", "detail": "agentd v0.1.13 0d0b360a58c0" },
  { "id": "opencode", "status": "optional", "detail": "not found; agentd works without it", "fix": "install opencode" },
  { "id": "model-prices", "status": "warn", "detail": "unpriced models" },
  { "id": "server", "status": "fail", "detail": "https://team.example:8443/agentd: device dev-123 (cli, person Les): device revoked", "fix": "join with a new ticket" }
 ],
 "ok": false,
 "set_up": true
}`;

const SUBMISSION = /^[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12}$/;
const MARKER =
  /^desktop-cloud-[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-8[a-f0-9]{3}-[a-f0-9]{12} [a-f0-9]{64}$/;

const output = (stdout: string, code = 0): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr: "",
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const backgroundPolicy = BackgroundPolicy.BackgroundPolicy.of({
  reportClientActivity: () => Effect.void,
  removeRpcClient: () => Effect.void,
  snapshot: Effect.die("unused"),
  shouldRunScopeWork: () => Effect.succeed(true),
  shouldRunOpportunisticWork: Effect.succeed(true),
  shouldRunHostWork: Effect.succeed(true),
});

const makeBridge = (env: NodeJS.ProcessEnv, run: ProcessRunner.ProcessRunner["Service"]["run"]) =>
  AgentdBridge.make().pipe(
    Effect.provideService(ProcessRunner.ProcessRunner, { run }),
    Effect.provideService(BackgroundPolicy.BackgroundPolicy, backgroundPolicy),
    Effect.provideService(HostProcess.Environment, env),
    Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
  );

const HOSTED_JOB_API = "https://cloud-api.libraos.com";
const CLOUD_SETUP_HELP = "usage: agentd cloud balance | setup [--url URL] [--key-file FILE|-]";

const githubEngine = (input: ProcessRunner.ProcessRunInput, hosted = HOSTED_JOB_API) => {
  switch (input.args.join(" ")) {
    case "version":
      return output("agentd v0.1.20");
    case "handoff offer --help":
      return output("usage: agentd handoff offer [--cloud]");
    case "help cloud":
      return output(`${CLOUD_SETUP_HELP}\n  github connect | status | access`);
    case "cloud setup --dry-run --json":
      return output(JSON.stringify({ url: hosted }));
    case "remote get-url -- origin":
      return output("git@github.com:Acme/App.git");
    default:
      return null;
  }
};

// agentd's cloud submission records as `pin list/add --session` and `find` keep them, and the
// handoffs its offers created, for tests that cross several Starts.
function cloudLedger() {
  const pins: Array<{ session: string; text: string }> = [];
  const handoffs = new Map<string, Record<string, unknown>>();
  const record = (args: ReadonlyArray<string>, id: string, cloudState: string) => {
    const marker = args[args.indexOf("--state") + 1];
    handoffs.set(id, { id, state: "claimed", cloud_state: cloudState, body: { state: marker } });
  };
  const answer = (args: ReadonlyArray<string>): ProcessRunner.ProcessRunOutput | null => {
    const session = args[args.indexOf("--session") + 1] ?? "";
    switch (args[0] === "find" ? "find" : args.slice(0, 2).join(" ")) {
      case "pin list":
        return output(JSON.stringify(pins.filter((pin) => pin.session === session)));
      case "pin add":
        pins.push({ session, text: args[2]! });
        return output("{}");
      case "find": {
        const marker = args[1]!.slice(1, -1);
        const hits = [...handoffs.values()].filter((show) =>
          (show.body as { state: string }).state.includes(marker),
        );
        return output(JSON.stringify(hits.map((show) => ({ kind: "handoff", ref: show.id }))));
      }
      case "handoff show": {
        const show = handoffs.get(args[2]!);
        return show === undefined ? output("no such handoff", 1) : output(JSON.stringify(show));
      }
      default:
        return null;
    }
  };
  return { pins, handoffs, record, answer };
}

describe("AgentdBridge", () => {
  it.live("offers and dispatches Pi through a stub Engine process, and reads its result", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const script = path.join(home, "engine.mjs");
      const log = path.join(home, "calls.jsonl");
      yield* fs.writeFileString(
        script,
        `
        import { appendFileSync } from "node:fs";
        const args = process.argv.slice(2);
        appendFileSync(process.env.ENGINE_CALLS, JSON.stringify(args) + "\\n");
        if (args[0] === "new" && args[args.indexOf("--worker") + 1] === "pi") {
          console.log(JSON.stringify({ handoff: "hof-123abc" }));
        } else if (args.join(" ") === "handoff dispatch hof-123abc --tool pi") {
          console.log("started");
        } else if (args.join(" ") === "handoff show hof-123abc --json") {
          console.log(JSON.stringify({
            id: "hof-123abc", state: "done", worker_tool: "pi", worker_branch: "worker/pi",
            check_cmd: "pnpm test", results: [{ check_result: "passed" }],
          }));
        } else if (args.join(" ") === "handoff list --limit 20 --json") {
          console.log(JSON.stringify([{ id: "hof-123abc", state: "done", claimer: "pi-123abc" }]));
        } else {
          throw new Error("unexpected Engine call " + args.join(" "));
        }
      `,
      );
      const runner = yield* ProcessRunner.make();
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) =>
        runner.run({
          ...input,
          args: [script, ...input.args],
          env: { HOME: home, USERPROFILE: home, ENGINE_CALLS: log },
        }),
      );
      const input = yield* decodeStartTask({
        goal: "Fix export",
        accept: ["Preserves rows"],
        check: "pnpm test",
        worker: "pi",
        budget: "30m",
        cwd: "/work/app",
        issue: null,
      });
      expect(yield* bridge.startTask(input)).toEqual({
        id: "hof-123abc",
        started: true,
        note: null,
      });
      expect(yield* bridge.task({ id: "hof-123abc" })).toMatchObject({
        workerTool: "pi",
        branch: "worker/pi",
        check: "pnpm test",
        state: "done",
      });
      expect(yield* Stream.runHead(bridge.subscribeTasks)).toMatchObject({
        value: [{ workerTool: "pi", workerName: "pi-123abc" }],
      });
      const calls = (yield* fs.readFileString(log))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      expect(calls).toEqual([
        [
          "new",
          "Fix export",
          "--accept",
          "Preserves rows",
          "--verify",
          "pnpm test",
          "--worker",
          "pi",
          "--budget",
          "30m",
          "--cwd",
          "/work/app",
          "--no-start",
        ],
        ["handoff", "dispatch", "hof-123abc", "--tool", "pi"],
        ["handoff", "show", "hof-123abc", "--json"],
        ["handoff", "list", "--limit", "20", "--json"],
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("accepts the agreement alone, by the digest of the text that was shown", () =>
    Effect.gen(function* () {
      const text = "# LibraOS Engine End User Agreement\n\nVersion 3.5 of November 13, 2026.\n";
      const sha256 = "93bcec9456fe3612cc32cc4825d59e398924cbbf59c6947bc97137c83aaa12f2";
      const calls: string[] = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, ({ args }) => {
        const command = args.join(" ");
        calls.push(command);
        if (command === "eula") return Effect.succeed(output(text));
        return Effect.succeed(
          command === `eula --accept ${sha256}`
            ? output("eula        accepted")
            : output(`eula  refused: run libraos-core eula --accept ${sha256}`, 1),
        );
      });
      expect(yield* bridge.eula).toEqual({ version: "3.5", text, sha256 });
      expect(calls).toEqual(["eula"]);
      yield* bridge.acceptEula({ sha256 });
      // Never init, which sets up services and agents too and can fail after the acceptance.
      expect(calls).toEqual(["eula", `eula --accept ${sha256}`]);
      // Another text's digest, as after an update: refused, in words for a person.
      const refused = yield* Effect.flip(bridge.acceptEula({ sha256: "0".repeat(64) }));
      expect(refused.message).toBe("LibraOS Engine didn’t record that you accept.");
    }),
  );

  it.effect("starts a task in a workspace with workspace new, never in this checkout", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        calls.push(input.args);
        return Effect.succeed({
          stdout: [
            JSON.stringify({ stage: "ready", at: "2026-12-08T13:00:00Z" }),
            JSON.stringify({ id: "hof-777aaa", state: "claimed" }),
          ].join("\n"),
          stderr: "",
          code: 0,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
        } as never);
      });
      const input = yield* decodeStartTask({
        goal: "Fix export",
        accept: ["Preserves rows"],
        check: null,
        worker: "claude",
        budget: "30m",
        cwd: "/work/app",
        issue: null,
        workspace: "dev",
        repository: "example/app",
        idem: "next-0b8f6e52",
      });
      expect(yield* bridge.startTask(input)).toEqual({
        id: "hof-777aaa",
        started: true,
        note: null,
        workspace: "dev",
      });
      expect(calls).toEqual([
        [
          "workspace",
          "new",
          "dev",
          "--repo",
          "example/app",
          "Fix export",
          "--accept",
          "Preserves rows",
          "--no-check",
          "--worker",
          "claude",
          "--budget",
          "30m",
          "--idem",
          "next-0b8f6e52",
          "--json",
        ],
      ]);
    }),
  );

  it.effect("hands a task to an Antigravity worker with --worker antigravity", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        calls.push(input.args);
        return Effect.succeed({
          stdout: input.args[0] === "new" ? JSON.stringify({ handoff: "hof-a9a9a9" }) : "started",
          stderr: "",
          code: 0,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
        } as never);
      });
      const input = yield* decodeStartTask({
        goal: "Summarise the release notes",
        accept: [],
        check: null,
        worker: "antigravity",
        budget: "20m",
        cwd: "/work/app",
        issue: null,
      });
      expect(yield* bridge.startTask(input)).toEqual({
        id: "hof-a9a9a9",
        started: true,
        note: null,
      });
      expect(calls).toEqual([
        [
          "new",
          "Summarise the release notes",
          "--no-check",
          "--worker",
          "antigravity",
          "--budget",
          "20m",
          "--cwd",
          "/work/app",
          "--no-start",
        ],
        ["handoff", "dispatch", "hof-a9a9a9", "--tool", "antigravity"],
      ]);
    }),
  );

  it.effect("rejects unsupported Pi options before offering, dispatching or releasing a task", () =>
    Effect.gen(function* () {
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, () =>
        Effect.die("Engine must not run for unsupported options"),
      );
      const input = {
        goal: "Fix export",
        accept: [],
        check: "pnpm test",
        worker: "pi" as const,
        budget: "30m",
        cwd: "/work/app",
        issue: null,
      };
      const retry = {
        id: "hof-123abc",
        worker: "pi" as const,
        action: "release" as const,
        blocking: "hof-456def",
      };
      const unsupported = [
        { sandbox: "workspace-write" },
        { network: "restricted" },
        { rules: { block: ["Bash(git push *)"] } },
        { commandRules: ["Bash(git push *)"] },
        { permissionMode: "ask" },
        { resume: "previous-session" },
        { sandbox: false },
        { resume: "" },
        { rules: {} },
        { commandRules: null },
        { sandbox: "workspace-write", rules: { ask: ["Bash"] }, resume: "previous-session" },
      ];
      for (const extra of unsupported) {
        expect(startTaskOption({ ...input, ...extra })._tag).toBe("None");
        expect(retryStartOption({ ...retry, ...extra })._tag).toBe("None");
        // Bypass the typed client to exercise direct callers with unsupported options.
        const rawStart = { ...input, ...extra } as unknown as AgentdStartTaskInput;
        const rawRetry = { ...retry, ...extra } as unknown as AgentdRetryStartInput;
        expect(yield* Effect.flip(bridge.startTask(rawStart))).toMatchObject({
          _tag: "AgentdCommandError",
        });
        expect(yield* Effect.flip(bridge.retryStart(rawRetry))).toMatchObject({
          _tag: "AgentdCommandError",
        });
      }
    }),
  );

  it.effect("reads and configures every worker gateway through Engine", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, ({ args }) => {
        calls.push(args);
        if (args.join(" ") === "config --help")
          return Effect.succeed(output("dispatch.claude_base_url"));
        if (args[1] === "get") return Effect.succeed(output("worker-model"));
        return Effect.succeed(output("saved"));
      });
      expect(yield* bridge.workerGateway).toEqual({
        supported: true,
        models: {
          claude: "worker-model",
          codex: "worker-model",
          opencode: "worker-model",
          pi: "worker-model",
          antigravity: "worker-model",
        },
      });
      for (const worker of AgentdWorkerTool.literals) {
        calls.length = 0;
        yield* bridge.setWorkerGateway(worker, {
          url: "https://gateway.example/v1",
          keyFile: "/secrets/gateway",
          model: "worker-model",
        });
        expect(calls).toEqual([
          [
            "config",
            "set",
            `dispatch.${worker}_base_url`,
            "https://gateway.example/v1",
            "--key-file",
            "/secrets/gateway",
          ],
          ["config", "set", `dispatch.${worker}_model`, "worker-model"],
        ]);
        calls.length = 0;
        yield* bridge.setWorkerGateway(worker, null);
        expect(calls).toEqual([
          ["config", "set", `dispatch.${worker}_base_url`, ""],
          ["config", "set", `dispatch.${worker}_model`, ""],
        ]);
      }
    }),
  );

  it.effect("runs the local self-check only once it is on and DO_NOT_TRACK is unset", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const fs = yield* FileSystem.FileSystem;
      const logs = yield* fs.makeTempDirectoryScoped();
      yield* fs.writeFileString(`${logs}/server-child.log`, "ERROR spawn claude ENOENT\n");
      const selfcheck = JSON.stringify({
        local: true,
        release: "v0.1.30",
        since: "2026-11-26T00:00:00Z",
        until: "2026-12-03T00:00:00Z",
        problems: [
          {
            fingerprint: "sc-0123456789ab",
            kind: "log",
            title: "logs: spawn <cmd> ENOENT",
            count: 2,
            first: "2026-12-01T00:00:00Z",
            latest: "2026-12-02T00:00:00Z",
            versions: ["0.6.0"],
            samples: ["spawn <cmd> ENOENT at /home/alice/x"],
          },
        ],
      });
      const runner: ProcessRunner.ProcessRunner["Service"]["run"] = (input) => {
        calls.push(input.args);
        if (input.args[0] === "selfcheck") return Effect.succeed(output(selfcheck));
        if (input.args[0] === "feedback") return Effect.succeed(output("sent\n"));
        return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
      };

      const tracked = yield* makeBridge(
        { AGENTD_BIN: process.execPath, DO_NOT_TRACK: "1" },
        runner,
      );
      expect(yield* tracked.localSelfcheck(logs, true)).toBeNull();
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, runner);
      expect(yield* bridge.localSelfcheck(logs, false)).toBeNull();
      expect(calls).toEqual([]);

      const view = yield* bridge.localSelfcheck(logs, true);
      expect(calls).toEqual([
        ["selfcheck", "--local", "--json", "--since", "7d", "--log", `${logs}/server-child.log`],
      ]);
      expect(view?.summary.problems.map((p) => p.fingerprint)).toEqual(["sc-0123456789ab"]);
      expect(view?.report).toContain('"fingerprint": "sc-0123456789ab"');
      expect(view?.report).not.toContain("alice");

      calls.length = 0;
      const refused = yield* Effect.flip(bridge.sendSelfcheckReport("my token is ghp_x"));
      expect(refused.message).toContain("not a self-check report");
      expect(calls).toEqual([]);
      yield* bridge.sendSelfcheckReport(view!.report);
      expect(calls).toEqual([["feedback", "--category", "bug", view!.report]]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("serves agentd's status, task list and task through the contract schemas", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const fs = yield* FileSystem.FileSystem;
      const recordPath = `${yield* fs.makeTempDirectoryScoped()}/agentd-install.json`;
      yield* fs.writeFileString(
        recordPath,
        '{"action":"installed","path":"~/.local/bin/agentd","directory":"~/.local/bin",' +
          '"onPath":false,"pathLine":"export PATH=\\"~/.local/bin:$PATH\\"","skills":[]}\n',
      );
      const env = { AGENTD_BIN: process.execPath, AGENTD_DESKTOP_INSTALL_RECORD: recordPath };
      // opencode reads agentd's Skills from Claude Code's folder too; one of the two is there.
      const home = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${home}/.claude/skills/agentd`, { recursive: true });
      yield* fs.writeFileString(`${home}/.claude/skills/agentd/SKILL.md`, "# agentd\n");
      const bridge = yield* makeBridge(env, (input) => {
        calls.push(input.args);
        const key = input.args.join(" ");
        if (key === "version") return Effect.succeed(output("agentd v0.1.13 0d0b360a58c0\n"));
        // doctor exits 1 when a check fails and still prints its report.
        if (key === "doctor --json") return Effect.succeed(output(DOCTOR_JSON, 1));
        if (key === "config get dispatch.default_tool")
          return Effect.succeed(output("opencode\r\n"));
        // agentd prints an empty table while no model has a price.
        if (key === "config get budget.prices") return Effect.succeed(output("{}\n"));
        if (key === "config get dispatch.max_workers") return Effect.succeed(output("2\n"));
        if (key === "handoff list --limit 20 --json") return Effect.succeed(output(LIST_JSON));
        if (key === "handoff show hof-a6e5f4e329 --json") return Effect.succeed(output(SHOW_JSON));
        return Effect.die(`unexpected agentd ${key}`);
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));

      expect(yield* bridge.status).toEqual({
        version: "agentd v0.1.13 0d0b360a58c0",
        ok: false,
        setUp: true,
        defaultWorker: "opencode",
        dollarBudgets: false,
        maxWorkers: 2,
        missingSkills: ["agentd-setup"],
        cpuCount: NodeOS.availableParallelism(),
        memoryBytes: NodeOS.totalmem(),
        teamServer: "https://team.example:8443/agentd",
        firstSetup: false,
        checks: [
          { id: "binary", status: "pass", detail: "agentd v0.1.13 0d0b360a58c0", fix: null },
          {
            id: "opencode",
            status: "optional",
            detail: "not found; agentd works without it",
            fix: "install opencode",
          },
          { id: "model-prices", status: "warn", detail: "unpriced models", fix: null },
          {
            id: "server",
            status: "fail",
            detail:
              "https://team.example:8443/agentd: device dev-123 (cli, person Les): device revoked",
            fix: "join with a new ticket",
          },
        ],
        binary: process.execPath,
        install: {
          action: "installed",
          path: "~/.local/bin/agentd",
          directory: "~/.local/bin",
          onPath: false,
          pathLine: 'export PATH="~/.local/bin:$PATH"',
          skills: [],
        },
      });

      const first = yield* Stream.runHead(bridge.subscribeTasks);
      expect(first._tag === "Some" ? first.value : null).toEqual([
        {
          id: "hof-b449178313",
          title: "Implement libraos/agentd-desktop-next#16: Offer Claude Code, Codex and opencode",
          state: "claimed",
          workerState: null,
          workerRunning: true,
          a2aState: "working",
          workerTool: "codex",
          workerName: "alice",
          runsOn: "local",
          project: "libraos/agentd-desktop-next",
          issue: "libraos/agentd-desktop-next#16",
          started: null,
          branch: null,
          updated: "2026-11-18T08:54:30+00:00",
        },
        {
          id: "hof-a6e5f4e329",
          title: "Weekly report: split retries by cause",
          state: "done",
          workerState: null,
          workerRunning: false,
          a2aState: "completed",
          workerTool: "claude",
          workerName: "claude-8c11cb50d2",
          runsOn: "local",
          project: "acme/api",
          issue: "acme/api#897",
          started: null,
          branch: null,
          updated: "2026-11-18T06:47:57+00:00",
        },
      ]);

      expect(yield* bridge.task({ id: "hof-a6e5f4e329" })).toEqual({
        id: "hof-a6e5f4e329",
        title: "Implement acme/api#897",
        goal: "Implement acme/api#897",
        state: "done",
        workerState: null,
        workerTool: "claude",
        runsOn: "local",
        accept: [
          "A done with a passed check",
          "B created on the same PR after it merged: A is redone",
        ],
        check: "npm test -- report",
        verdict: {
          verdict: "verified",
          check: "passed: npm test -- report",
          delivery: "unmerged: 18 commit(s) on agentd/hof-a6e5f4e329 not in main",
          next: "verified: merge it as it is.",
        },
        costUsd: 2.87,
        costEstimate: true,
        budget: "120m,$12",
        budgetState: null,
        branch: "agentd/hof-a6e5f4e329",
        note: null,
        project: "acme/api",
        hasLog: true,
        started: "2026-11-18T06:25:04+00:00",
        created: "2026-11-18T06:24:58+00:00",
        updated: "2026-11-18T06:47:57+00:00",
      });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("says what a blocked Claude worker waits for and how to attach to it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const log = `${yield* fs.makeTempDirectoryScoped()}/hof-a6e5f4e329.log`;
      yield* fs.writeFileString(log, "backgrounded · 4f1e2d3c4b · claude attach 4f1e2d3c4b\n");
      const blocked = JSON.stringify({
        ...JSON.parse(SHOW_JSON),
        state: "claimed",
        worker_state: "blocked",
        worker_wait: "permission prompt: Bash(npm install)",
        worker_log: log,
      });
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) =>
        input.args.join(" ") === "handoff show hof-a6e5f4e329 --json"
          ? Effect.succeed(output(blocked))
          : Effect.die(`unexpected agentd ${input.args.join(" ")}`),
      );
      const task = yield* bridge.task({ id: "hof-a6e5f4e329" });
      expect(task.waitingFor).toBe("permission prompt: Bash(npm install)");
      expect(task.attachCommand).toBe("claude attach 4f1e2d3c4b");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("lowers the permission mode with the fixed guarded value and reads it back", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      let mode = "yolo";
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        calls.push(key);
        switch (key) {
          case "config set dispatch.permission_mode guarded":
            mode = "guarded";
            return Effect.succeed(output('{"changed":true}\n'));
          case "config get dispatch.permission_mode --json":
            return Effect.succeed(output(`"${mode}"\n`));
          case "config get dispatch.permission_mode_roles --json":
            return Effect.succeed(output("{}\n"));
          case "config get dispatch.permission_mode_repos --json":
            return Effect.succeed(output('{"/src/app":"yolo"}\n'));
          default:
            return Effect.die(`unexpected agentd ${key}`);
        }
      });
      expect(yield* bridge.permissionMode).toEqual({ mode: "yolo", scopedYolo: true });
      expect(yield* bridge.lowerPermissionMode).toEqual({ mode: "guarded", scopedYolo: true });
      expect(calls.filter((call) => call.startsWith("config set"))).toEqual([
        "config set dispatch.permission_mode guarded",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("sets the local worker limit with the number given", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        calls.push(key);
        if (key === "config set dispatch.max_workers 3") return Effect.succeed(output(""));
        return Effect.die(`unexpected agentd ${key}`);
      });
      yield* bridge.setMaxWorkers(3);
      expect(calls).toEqual(["config set dispatch.max_workers 3"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reports agentd's refusal to lower the mode and an agentd without the setting", () =>
    Effect.gen(function* () {
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        if (key === "config set dispatch.permission_mode guarded")
          return Effect.succeed({
            ...output("", 1),
            stderr:
              "agentd config set dispatch.permission_mode refused: CLAUDECODE is set, so this shell is an agent's\n",
          });
        if (key.startsWith("config get "))
          return Effect.succeed({ ...output("", 1), stderr: "setting is not exposed\n" });
        return Effect.die(`unexpected agentd ${key}`);
      });
      const error = yield* Effect.flip(bridge.lowerPermissionMode);
      expect(error.message).toContain("CLAUDECODE is set");
      expect(yield* bridge.permissionMode).toEqual({ mode: null, scopedYolo: false });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  // doctor's Go-quoted detail for a registration whose command moved, per platform's path form.
  it.effect.each([
    String.raw`server agentd runs "C:\\Program Files\\AgentD\\resources\\bin\\agentd.exe", which is not there`,
    'server agentd runs "/opt/AgentD/resources/bin/agentd", which is not there',
    'server agentd runs "/Applications/AgentD.app/Contents/Resources/bin/agentd", which is not there',
  ])("connects an agent once whose registration runs a command that is gone: %s", (stale) =>
    Effect.gen(function* () {
      const doctor = (claude: string, codex: string, opencode: string, pi: string) =>
        output(
          JSON.stringify({
            set_up: true,
            checks: [
              { id: "claude-mcp", status: claude === "pass" ? "pass" : "fail", detail: claude },
              { id: "codex-mcp", status: codex === "pass" ? "pass" : "fail", detail: codex },
              { id: "opencode-mcp", status: "fail", detail: opencode },
              { id: "pi-mcp", status: pi === "pass" ? "pass" : "fail", detail: pi },
            ],
          }),
          1,
        );
      const neverRegistered = "agentd is not registered in ~/.config/opencode/opencode.json";
      let claudeFixed = false;
      let piFixed = false;
      let doctorReads = 0;
      const calls: string[] = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        calls.push(key);
        switch (key) {
          case "version":
            return Effect.succeed(output("agentd v0.1.20\n"));
          case "doctor --json":
            doctorReads += 1;
            return Effect.succeed(
              doctor(
                claudeFixed ? "pass" : stale,
                stale,
                neverRegistered,
                piFixed ? "pass" : stale,
              ),
            );
          case "connect claude":
            claudeFixed = true;
            return Effect.succeed(output("registered MCP server agentd"));
          case "connect codex":
            return Effect.succeed(output("agentd: ~/.codex/config.toml is not writable", 1));
          case "connect pi":
            piFixed = true;
            return Effect.succeed(output("registered MCP server agentd"));
          case "config get dispatch.default_tool":
            return Effect.succeed(output("claude\n"));
          case "config get budget.prices":
            return Effect.succeed(output("{}\n"));
          // An agentd older than the setting: the form leaves out its worker count.
          case "config get dispatch.max_workers":
            return Effect.succeed(output("error: setting is not exposed: dispatch.max_workers", 1));
          default:
            return Effect.die(`unexpected agentd ${key}`);
        }
      });

      const first = yield* bridge.status;
      expect(first.maxWorkers).toBeNull();
      expect(calls.filter((call) => call.startsWith("connect"))).toEqual([
        "connect claude",
        "connect codex",
        "connect pi",
      ]);
      expect(doctorReads).toBe(2);
      expect(first.checks.map((check) => [check.id, check.status])).toEqual([
        ["claude-mcp", "pass"],
        ["codex-mcp", "fail"],
        ["opencode-mcp", "fail"],
        ["pi-mcp", "pass"],
      ]);

      // codex's failed repair is not tried again in this server run.
      const second = yield* bridge.status;
      expect(calls.filter((call) => call.startsWith("connect"))).toHaveLength(3);
      expect(doctorReads).toBe(3);
      expect(second.checks.find((check) => check.id === "codex-mcp")?.detail).toBe(stale);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("leaves a registration alone whose command is there or that was never made", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        calls.push(key);
        if (key === "version") return Effect.succeed(output("agentd v0.1.20\n"));
        if (key === "doctor --json")
          return Effect.succeed(
            output(
              JSON.stringify({
                set_up: true,
                checks: [
                  {
                    id: "claude-mcp",
                    status: "pass",
                    detail: "server agentd runs /usr/local/bin/agentd",
                  },
                  {
                    id: "codex-mcp",
                    status: "fail",
                    detail: "agentd is not registered in ~/.codex/config.toml",
                  },
                  {
                    id: "claude-hooks",
                    status: "fail",
                    detail: "hooks in ~/.claude/settings.json run /gone/agentd, which is not there",
                  },
                ],
              }),
              1,
            ),
          );
        if (key === "config get dispatch.default_tool") return Effect.succeed(output("claude\n"));
        if (key === "config get budget.prices") return Effect.succeed(output("{}\n"));
        if (key === "config get dispatch.max_workers") return Effect.succeed(output("4\n"));
        return Effect.die(`unexpected agentd ${key}`);
      });
      yield* bridge.status;
      expect(
        calls.filter((call) => call.startsWith("connect") || call === "doctor --json"),
      ).toEqual(["doctor --json"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("lists people without node cards when agentd has no team server", () =>
    Effect.gen(function* () {
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        switch (input.args.join(" ")) {
          case "user list --json":
            return Effect.succeed(output(`[{"name":"Les","role":"owner"}]`));
          case "server nodes --json":
            return Effect.succeed(
              output(
                "agentd: agentd server is part of the team server, which the public agentd does not include (LibraOS Team or Enterprise: https://libraos.com/pricing/)",
                2,
              ),
            );
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const read = yield* bridge.people({ includeNodes: true });
      expect(read.people.map((person) => person.name)).toEqual(["Les"]);
      expect(read.nodes).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("preserves requesters and node cards and names leased and cloud work", () =>
    Effect.gen(function* () {
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        switch (input.args.join(" ")) {
          case "user list --json":
            return Effect.succeed(output(`[{"name":"Les","role":"owner"}]`));
          case "server nodes --json":
            return Effect.succeed(
              output(
                `[{"name":"build-box","host":"runner-2","state":"busy","why":"Building locally","person":"Les","offline":false,"seen":"2026-11-18T09:14:00Z"}]`,
              ),
            );
          case "approval list --state pending --json":
            return Effect.succeed(
              output(`[{"id":"ap-01","text":"Raise the budget?","session":"codex-abc"}]`),
            );
          case "inbox list --mine --json":
            return Effect.succeed(
              output(
                `[{"id":"in-01","kind":"blocked","title":"Which release?","from":"les","claimer":"claude-abc"}]`,
              ),
            );
          case "handoff list --limit 20 --json":
            return Effect.succeed(
              output(`[
              {"id":"hof-abc123","state":"claimed","goal":"Run tests","claimer":"wrk-build-box"},
              {"id":"hof-abc456","state":"claimed","goal":"Check docs","claimer":"cloud","cloud_state":"running","cloud_usd":0.75}
            ]`),
            );
          case "handoff show hof-abc456 --json":
            return Effect.succeed(
              output(`{
              "id":"hof-abc456", "state":"done", "cloud_state":"failed",
              "created":"2026-11-20T09:00:00Z",
              "worker_branch":"agentd/hof-abc456",
              "body":{"goal":"Check docs","model_access":"byok","anthropic_key_file":"/private/model-key"},
              "cloud":{"state":"failed","worker_usd":0.75,"inference_usd":0,"total_usd":0.75,
                "result":"the GitHub App is not installed on owner/fork: the repository's owner installs it once for that repository"}
            }`),
            );
          case "handoff show hof-abc790 --json":
            return Effect.succeed(
              output(`{
              "id":"hof-abc790", "state":"claimed", "cloud_state":"running",
              "body":{"goal":"On my gateway","model_access":"byok","model_endpoint":"https://openrouter.ai/api/v1","model_key_file":"/private/gw-key"},
              "cloud":{"state":"running","model_source":"byok","model_endpoint":"https://openrouter.ai","model_format":"openai"}
            }`),
            );
          case "handoff show hof-abc789 --json":
            return Effect.succeed(
              output(`{
              "id":"hof-abc789", "state":"claimed", "cloud_state":"running",
              "created":"2026-11-20T09:00:00Z",
              "history":[{"state":"claimed","note":"held for the cloud Job API","created":"2026-11-20T09:00:01Z"}],
              "body":{"goal":"On my plan","model_access":"subscription","codex_auth_file":"/private/auth.json"}
            }`),
            );
          case "handoff done hof-abc456 --cancel --reason Stopped from LibraOS Next --session agentd-new":
            return Effect.succeed(output("{}"));
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      expect((yield* bridge.people({ includeNodes: true })).nodes).toEqual([
        {
          name: "build-box",
          host: "runner-2",
          person: "Les",
          state: "busy",
          why: "Building locally",
          seen: "2026-11-18T09:14:00Z",
          offline: false,
        },
      ]);
      expect(yield* bridge.approvals).toMatchObject([{ id: "ap-01", requester: "codex-abc" }]);
      expect(yield* bridge.inbox).toMatchObject([{ id: "in-01", requester: "claude-abc" }]);
      const first = yield* Stream.runHead(bridge.subscribeTasks);
      expect(first._tag === "Some" ? first.value : null).toMatchObject([
        { id: "hof-abc123", runsOn: "team", workerName: "build-box" },
        { id: "hof-abc456", runsOn: "cloud", cloudState: "running", cloudUsd: 0.75 },
      ]);
      const task = yield* bridge.task({ id: "hof-abc456" });
      expect(task).toMatchObject({
        runsOn: "cloud",
        started: "2026-11-20T09:00:00Z",
        branch: "agentd/hof-abc456",
        cloud: {
          state: "failed",
          modelAccess: "byok",
          plan: null,
          workerUsd: 0.75,
          inferenceUsd: 0,
          totalUsd: 0.75,
          problem: "repository",
        },
        note: "The repository owner must install the Cloud Workers GitHub App on this repository.",
      });
      expect(JSON.stringify(task)).not.toContain("/private/model-key");
      expect(task.cloud).not.toHaveProperty("endpoint");
      const gateway = yield* bridge.task({ id: "hof-abc790" });
      expect(gateway.cloud).toMatchObject({
        modelAccess: "byok",
        endpoint: "https://openrouter.ai",
      });
      expect(JSON.stringify(gateway)).not.toContain("/private/gw-key");
      const subscribed = yield* bridge.task({ id: "hof-abc789" });
      expect(subscribed.started).toBe("2026-11-20T09:00:00Z");
      expect(subscribed.cloud).toMatchObject({ modelAccess: "subscription", plan: "codex" });
      expect(subscribed.cloud).not.toHaveProperty("problem");
      expect(JSON.stringify(subscribed)).not.toContain("/private/auth.json");
      expect(
        yield* bridge.stopTask({ id: "hof-abc456", reason: "Stopped from LibraOS Next" }),
      ).toEqual({});
    }),
  );

  it.effect("re-runs a stuck task's check as a fixed argument list and shows its last run", () =>
    Effect.gen(function* () {
      const calls: ReadonlyArray<string>[] = [];
      let code = 0;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        if (input.args[1] === "show") {
          return Effect.succeed(
            output(`{
              "id":"hof-abc456","state":"claimed","worker_state":"gone","report_note":"Tests fail on main",
              "verdict":{"verdict":"act","next":"not finished (worker gone)"},
              "results":[{"check_result":"failed: exit 1"},{"check_result":"not run"}]
            }`),
          );
        }
        calls.push(input.args);
        return Effect.succeed({
          ...output(code === 0 ? `{"result":"passed"}` : ""),
          code: ChildProcessSpawner.ExitCode(code),
          stderr: code === 0 ? "" : "check failed (exit 1): vp test\n1 failed",
        });
      });
      expect(yield* bridge.recheckTask({ id: "hof-abc456" })).toEqual({});
      code = 1;
      const failure = yield* Effect.flip(bridge.recheckTask({ id: "hof-abc456" }));
      expect(failure).toMatchObject({
        _tag: "AgentdCommandError",
        message: "check failed (exit 1): vp test\n1 failed",
      });
      yield* Effect.flip(bridge.recheckTask({ id: "--session=x" }));
      expect(yield* bridge.task({ id: "hof-abc456" })).toMatchObject({
        report: "Tests fail on main",
        verdict: { check: "failed: exit 1", next: "not finished (worker gone)" },
      });
      expect(calls).toEqual([
        ["handoff", "recheck", "hof-abc456"],
        ["handoff", "recheck", "hof-abc456"],
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("answers an approval with fixed arguments, never forced, and passes on a refusal", () =>
    Effect.gen(function* () {
      const calls: ReadonlyArray<string>[] = [];
      let refuse = false;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        calls.push(input.args);
        return Effect.succeed({
          ...output(refuse ? "" : `{"id":"apr-d82d80a90c","state":"approved"}`),
          code: ChildProcessSpawner.ExitCode(refuse ? 1 : 0),
          stderr: refuse
            ? "this is your own task, so on a team someone else answers it: ask Les"
            : "",
        });
      });
      expect(yield* bridge.answerApproval({ id: "apr-d82d80a90c", approve: true })).toEqual({});
      expect(
        yield* bridge.answerApproval({
          id: "apr-d82d80a90c",
          approve: false,
          note: "  60m is enough ",
        }),
      ).toEqual({});
      yield* bridge.answerApproval({ id: "apr-d82d80a90c", approve: true, note: "   " });
      refuse = true;
      expect(
        yield* Effect.flip(bridge.answerApproval({ id: "apr-d82d80a90c", approve: true })),
      ).toMatchObject({
        _tag: "AgentdCommandError",
        message: "this is your own task, so on a team someone else answers it: ask Les",
      });
      const before = calls.length;
      yield* Effect.flip(bridge.answerApproval({ id: "--force", approve: true }));
      yield* Effect.flip(
        bridge.answerApproval({ id: "apr-d82d80a90c", approve: true, note: "--force" }),
      );
      expect(calls.length).toBe(before);
      expect(calls.slice(0, 3)).toEqual([
        ["approval", "answer", "apr-d82d80a90c", "--approve"],
        ["approval", "answer", "apr-d82d80a90c", "--reject", "--note", "60m is enough"],
        ["approval", "answer", "apr-d82d80a90c", "--approve"],
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("starts an existing unassigned local task through the app session", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      const cwd = process.cwd();
      const queued = {
        id: "hof-0e3d000001",
        state: "offered",
        to_session: "any",
        origin: { dir: cwd },
        created: "2026-11-20T09:00:00+00:00",
      };
      let details: Record<string, unknown> = queued;
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath, AGENTD_USER: "work-account" },
        (input) => {
          const line = input.args.join(" ");
          calls.push(line);
          switch (line) {
            case "handoff show hof-0e3d000001 --json":
              return Effect.succeed(output(JSON.stringify(details)));
            case "handoff list --limit 20 --json":
              return Effect.succeed(output("[]"));
            case `session join --id agentd-new --tool other --label agentd new --wake pull --cwd ${cwd}`:
            case `handoff dispatch hof-0e3d000001 --tool codex --cwd ${cwd} --session agentd-new`:
            case `handoff dispatch hof-0e3d000001 --tool codex --force --cwd ${cwd} --session agentd-new`:
            case `handoff dispatch hof-0e3d000001 --tool pi --cwd ${cwd} --session agentd-new`:
              return Effect.succeed(output("{}"));
            default:
              return Effect.die(`unexpected agentd ${line}`);
          }
        },
      );
      const input = { id: queued.id, worker: "codex", action: "queued" } as const;
      expect(yield* bridge.retryStart({ ...input, worker: "pi" })).toMatchObject({ started: true });
      expect(calls.at(-1)).toBe(
        `handoff dispatch hof-0e3d000001 --tool pi --cwd ${cwd} --session agentd-new`,
      );
      details = { ...queued, state: "claimed", dispatched: "2026-11-24T09:00:00+00:00" };
      expect(yield* bridge.task({ id: queued.id })).toMatchObject({
        started: "2026-11-24T09:00:00+00:00",
        created: queued.created,
      });
      for (const state of ["cancelled", "blocked", "held"]) {
        details = { ...queued, state };
        expect(yield* bridge.task({ id: queued.id })).toMatchObject({
          started: null,
          created: queued.created,
        });
      }
      details = {
        ...queued,
        state: "claimed",
        history: [
          { state: "offered", created: queued.created },
          { state: "claimed", note: "", created: "2026-11-23T09:00:00+00:00" },
          { state: "claimed", note: "Reported progress", created: "2026-11-24T09:00:00+00:00" },
        ],
      };
      expect(yield* bridge.task({ id: queued.id })).toMatchObject({
        started: "2026-11-23T09:00:00+00:00",
      });
      const reofferedAt = "2026-11-24T09:00:00+00:00";
      details = {
        ...queued,
        history: [
          { state: "offered", created: queued.created },
          { state: "claimed", created: "2026-11-23T09:00:00+00:00", note: "" },
          {
            state: "offered",
            created: reofferedAt,
            note: "the watchdog will start its worker again",
          },
          {
            state: "offered",
            created: "2026-11-24T09:01:00+00:00",
            note: "not dispatched: folder busy",
          },
        ],
      };
      expect(yield* bridge.task({ id: queued.id })).toMatchObject({
        queuedSince: reofferedAt,
      });

      const parked = { ...queued, project: "libraos/next", parked: "4 worker rounds, the limit" };
      details = {
        ...parked,
        worker: "codex",
        worker_cwd: cwd,
        origin: null,
        a2a_state: "input-required",
      };
      expect(yield* bridge.task({ id: queued.id })).toMatchObject({
        parked: parked.parked,
        startFolder: cwd,
      });
      expect((yield* bridge.task({ id: queued.id })).queuePickup).toBeUndefined();
      const forceParked = { ...input, action: "parked" } as const;
      expect(yield* bridge.retryStart(forceParked)).toMatchObject({ started: true });
      expect(calls.at(-1)).toBe(
        `handoff dispatch hof-0e3d000001 --tool codex --force --cwd ${cwd} --session agentd-new`,
      );
      for (const changed of [
        { parked: null },
        { claimer: "codex-ab1234" },
        { to_user: "alice" },
        { required_labels: ["gpu=a100"] },
        { worker_cwd: `${cwd}/missing-queued-checkout` },
      ]) {
        details = { ...parked, ...changed };
        calls.length = 0;
        yield* Effect.flip(bridge.retryStart(forceParked));
        expect(calls).toEqual(["handoff show hof-0e3d000001 --json"]);
      }
      for (const [reason, parkAction, message] of [
        ["breaker: too many failed attempts", "unpark", /handoff unpark/],
        ["budget: worker spent its budget", "unpark", /handoff unpark/],
        ["undelivered: commit did not reach origin", "unpark", /handoff unpark/],
        ["diverged: branch diverged from origin", "unpark", /handoff unpark/],
        ["repository command: setup requires approval", "approval", /Engine Inbox/],
      ] as const) {
        details = { ...parked, parked: reason };
        calls.length = 0;
        const failure = yield* Effect.flip(bridge.retryStart(forceParked));
        expect(failure.message).toMatch(message);
        expect(calls).toEqual(["handoff show hof-0e3d000001 --json"]);
        expect(yield* bridge.task({ id: queued.id })).toMatchObject({ parked: reason, parkAction });
      }

      details = { ...queued, origin: { dir: "another-checkout" }, worker_cwd: cwd };
      expect(yield* bridge.retryStart(input)).toEqual({ id: queued.id, started: true, note: null });
      expect(calls.slice(-2)).toEqual([
        `session join --id agentd-new --tool other --label agentd new --wake pull --cwd ${cwd}`,
        `handoff dispatch hof-0e3d000001 --tool codex --cwd ${cwd} --session agentd-new`,
      ]);
      expect(
        yield* bridge.retryStart({
          id: queued.id,
          worker: "codex",
          action: "force",
          blocking: "hof-123abc",
          queued: true,
        }),
      ).toMatchObject({ started: true });
      expect(calls.at(-1)).toBe(
        `handoff dispatch hof-0e3d000001 --tool codex --force --cwd ${cwd} --session agentd-new`,
      );
      details = {
        ...queued,
        project: "libraos/next",
        check_cmd: "git status --short",
        queue_reason: "awaiting check approval",
      };
      expect(yield* bridge.retryStart(input)).toEqual({ id: queued.id, started: true, note: null });
      details = { ...queued, to_user: "work-account" };
      expect(yield* bridge.retryStart(input)).toMatchObject({ started: true });
      for (const queueReason of [
        "spec before code: missing spec",
        "project concurrency limit: libraos/next",
      ]) {
        details = { ...queued, project: "libraos/next", queue_reason: queueReason };
        expect(yield* bridge.task({ id: queued.id })).toMatchObject({ queueBlock: queueReason });
        expect(yield* Effect.flip(bridge.retryStart(input))).toMatchObject({
          message: queueReason,
        });
      }
      for (const [changed, pickup] of [
        [{ to_session: "codex-other" }, "recipient"],
        [{ to_user: "alice" }, "recipient"],
        [{ to_user: "work-account" }, undefined],
        [{ to_user: "work-account", required_labels: ["gpu=a100"] }, "remote"],
        [{ project: "libraos/next", queue_reason: "awaiting check approval" }, undefined],
        [{ project: "libraos/next", queue_reason: "spec before code: missing spec" }, undefined],
        [
          { project: "libraos/next", queue_reason: "project concurrency limit: libraos/next" },
          undefined,
        ],
        [{ project: "libraos/next", required_labels: ["gpu=a100"] }, "remote"],
        [{ project: "libraos/next", queue_reason: "awaiting eligible worker poll" }, "remote"],
        [{ project: "libraos/next" }, undefined],
        [{ project: "libraos/next", via_run: 1 }, undefined],
        [
          { project: "libraos/next", queue_reason: "no live worker serves project libraos/next" },
          undefined,
        ],
      ] as const) {
        details = { ...queued, ...changed };
        expect((yield* bridge.task({ id: queued.id })).queuePickup).toBe(pickup);
      }
      for (const workerField of ["worker", "worker_tool", "start_tool"]) {
        details = { ...queued, [workerField]: "claude" };
        expect((yield* bridge.task({ id: queued.id })).workerTool).toBe("claude");
      }
      for (const changed of [
        { state: "claimed" },
        { worker_running: true },
        { worker_state: "blocked" },
        { start_tool: "claude", dispatched: "2026-11-24T09:00:00+00:00" },
        { parked: "Environment setup failed" },
        { worker: "codex" },
        { worker_tool: "codex" },
        { cloud_state: "queued" },
        { to_session: "codex-other" },
        { origin: null },
        { origin: { dir: "relative" } },
        { worker_cwd: `${cwd}/missing-queued-checkout` },
        { budget_state: "budget_exceeded" },
        { budget_state: "stopped" },
        { claimer: "codex-ab1234" },
        { project: "libraos/next", body: { labels: "gpu=a100" } },
        { project: "libraos/next", queue_reason: "awaiting eligible worker poll" },
      ]) {
        details = { ...queued, ...changed };
        calls.length = 0;
        const failure = yield* Effect.flip(bridge.retryStart({ ...input, worker: "claude" }));
        const refusal =
          "origin" in changed || "worker_cwd" in changed
            ? "no-checkout"
            : "to_session" in changed
              ? "has-recipient"
              : "no-longer-queued";
        expect(failure).toMatchObject({ queuedStartRefusal: refusal });
        expect(
          calls.every((call) => call.startsWith("handoff show") || call.startsWith("handoff list")),
        ).toBe(true);
      }
    }),
  );

  it.effect("includes older offers when the recent task page fills", () =>
    Effect.gen(function* () {
      const recent = Array.from({ length: 20 }, (_, index) => ({
        id: `hof-${index.toString(16).padStart(6, "0")}`,
        state: index === 0 ? "offered" : "done",
      }));
      const older = { id: "hof-abcdef", state: "offered" };
      const firstOffered = yield* Deferred.make<void>();
      let olderReads = 0;
      let recentReads = 0;
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath, AGENTD_USER: "work-account" },
        (input) => {
          const key = input.args.join(" ");
          if (key === "handoff list --limit 20 --json") {
            const current = recentReads++ === 0 ? recent : recent.slice(1).concat(recent[0]!);
            return Effect.succeed(output(JSON.stringify(current)));
          }
          if (key === "handoff list --state offered --limit 20 --user work-account --json") {
            olderReads++;
            return Deferred.succeed(firstOffered, undefined).pipe(
              Effect.as(output(JSON.stringify([recent[0], older]))),
            );
          }
          return Deferred.succeed(firstOffered, undefined).pipe(
            Effect.andThen(Effect.die(`unexpected agentd ${key}`)),
          );
        },
      );
      const lists = yield* bridge.subscribeTasks.pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(firstOffered);
      yield* TestClock.adjust("5 seconds");
      const [first, second] = yield* Fiber.join(lists);
      expect(first?.map((row) => row.id)).toEqual([...recent.map((row) => row.id), older.id]);
      expect(second?.at(-1)?.id).toBe(older.id);
      expect(olderReads).toBe(1);
    }),
  );

  it.effect("names the task holding the directory, and releases or forces past it as chosen", () =>
    Effect.gen(function* () {
      const calls: string[] = [];
      let running = false;
      const refusal =
        "error: dispatch refused: /work/app already has handoff hof-b10c4ed001, claimed by session codex-615065aa16; wait for it, use another worktree or issue, or override with --force";
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const line = input.args.join(" ");
        calls.push(line);
        if (input.args[0] === "new") return Effect.succeed(output(`{"handoff":"hof-0e3d000001"}`));
        switch (line) {
          case "handoff dispatch hof-0e3d000001 --tool codex":
            return Effect.succeed(
              calls.includes(
                "handoff done hof-b10c4ed001 --cancel --reason Released from LibraOS Next to start hof-0e3d000001 --session agentd-new",
              )
                ? output("{}")
                : { ...output("", 1), stderr: refusal },
            );
          case "handoff dispatch hof-0e3d000001 --tool codex --force":
          case "handoff done hof-b10c4ed001 --cancel --reason Released from LibraOS Next to start hof-0e3d000001 --session agentd-new":
            return Effect.succeed(output("{}"));
          case "handoff list --limit 20 --json":
            return Effect.succeed(
              output(
                JSON.stringify([
                  {
                    id: "hof-b10c4ed001",
                    state: "claimed",
                    goal: "Tidy the README",
                    ...(running ? { worker_running: true } : {}),
                  },
                ]),
              ),
            );
          default:
            return Effect.die(`unexpected agentd ${line}`);
        }
      });
      const started = yield* bridge.startTask({
        goal: "Fix the login form",
        accept: [],
        check: null,
        worker: "codex",
        budget: "30m",
        cwd: "/work/app",
        issue: null,
      });
      expect(started).toEqual({
        id: "hof-0e3d000001",
        started: false,
        note: refusal,
        blocking: {
          id: "hof-b10c4ed001",
          state: "claimed",
          goal: "Tidy the README",
          running: false,
        },
      });

      const retry = { id: "hof-0e3d000001", worker: "codex", blocking: "hof-b10c4ed001" } as const;
      running = true;
      const live = yield* Effect.flip(bridge.retryStart({ ...retry, action: "release" }));
      expect(live.message).toBe(
        "Task hof-b10c4ed001 still has a worker running, so it was not released.",
      );
      expect(calls.some((call) => call.startsWith("handoff done"))).toBe(false);

      calls.length = 0;
      expect(yield* bridge.retryStart({ ...retry, action: "force" })).toMatchObject({
        started: true,
      });
      expect(calls).toEqual(["handoff dispatch hof-0e3d000001 --tool codex --force"]);

      running = false;
      calls.length = 0;
      expect(yield* bridge.retryStart({ ...retry, action: "release" })).toMatchObject({
        started: true,
      });
      expect(calls).toEqual([
        "handoff list --limit 20 --json",
        "handoff done hof-b10c4ed001 --cancel --reason Released from LibraOS Next to start hof-0e3d000001 --session agentd-new",
        "handoff dispatch hof-0e3d000001 --tool codex",
      ]);
    }),
  );

  it.effect(
    "names a missing provider binding, and Start again dispatches the same task once bound",
    () =>
      Effect.gen(function* () {
        const calls: string[] = [];
        let bound = false;
        const refusal =
          "error: dispatch refused: provider gateway for a codex worker needs dispatch.codex_base_url, which is not set: bind it in Settings > Worker providers (an owner, signed in to the dash or the app), or at your own terminal: libraos-engine config set dispatch.codex_base_url URL --key-file FILE, or offer with --provider direct";
        const held = {
          id: "hof-0e3d000002",
          state: "offered",
          to_session: "any",
          start_tool: "codex",
          origin: { dir: "/work/app" },
        };
        const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
          const line = input.args.join(" ");
          calls.push(line);
          if (input.args[0] === "new") return Effect.succeed(output(`{"handoff":"${held.id}"}`));
          switch (line) {
            case `handoff dispatch ${held.id} --tool codex`:
              return Effect.succeed(bound ? output("{}") : { ...output("", 1), stderr: refusal });
            case `handoff show ${held.id} --json`:
              return Effect.succeed(output(JSON.stringify(held)));
            default:
              return Effect.die(`unexpected agentd ${line}`);
          }
        });
        const started = yield* bridge.startTask({
          goal: "Fix the login form",
          accept: [],
          check: null,
          worker: "codex",
          budget: "30m",
          cwd: "/work/app",
          issue: null,
        });
        expect(started).toEqual({
          id: held.id,
          started: false,
          note: refusal,
          providerRefusal: { tool: "codex", problem: "unbound" },
        });

        // Bound and approved in Settings: the held task is dispatched as it was, not offered again.
        bound = true;
        calls.length = 0;
        expect(
          yield* bridge.retryStart({ id: held.id, worker: "codex", action: "queued" }),
        ).toEqual({ id: held.id, started: true, note: null });
        expect(calls).toEqual([
          `handoff show ${held.id} --json`,
          `handoff dispatch ${held.id} --tool codex`,
        ]);
      }),
  );

  it.effect("reads worker providers from Engine, and shows none on an Engine without them", () =>
    Effect.gen(function* () {
      let answer = output(
        JSON.stringify({
          tools: [
            {
              tool: "codex",
              base_url: "https://gw.example.com/v1",
              key_file: "/keys/codex",
              usable: true,
              requests: [],
            },
          ],
        }),
      );
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) =>
        input.args.join(" ") === "provider status --json"
          ? Effect.succeed(answer)
          : Effect.die(`unexpected agentd ${input.args.join(" ")}`),
      );
      expect(yield* bridge.workerProviders).toEqual({
        supported: true,
        tools: [
          {
            tool: "codex",
            origin: "https://gw.example.com",
            hasKeyFile: true,
            usable: true,
            keyProblem: null,
            requests: [],
          },
        ],
      });
      answer = { ...output("", 2), stderr: "error: unknown command provider" };
      expect(yield* bridge.workerProviders).toEqual({ supported: false, tools: [] });
    }),
  );

  it.effect("names a missing provider binding when Engine refuses the offer itself", () =>
    Effect.gen(function* () {
      const refusal =
        "error: provider gateway for a pi worker needs dispatch.pi_base_url, which is not set: bind it in Settings > Worker providers";
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) =>
        input.args[0] === "new"
          ? Effect.succeed({ ...output("", 1), stderr: refusal })
          : Effect.die(`unexpected agentd ${input.args.join(" ")}`),
      );
      const failure = yield* Effect.flip(
        bridge.startTask({
          goal: "Fix the login form",
          accept: [],
          check: null,
          worker: "pi",
          budget: "30m",
          cwd: "/work/app",
          issue: null,
        }),
      );
      expect(failure).toMatchObject({
        message: refusal,
        providerRefusal: { tool: "pi", problem: "unbound" },
      });
    }),
  );

  it.effect("follows a task's progress after the last step it has, until the task ends", () =>
    Effect.gen(function* () {
      const step = (seq: number, phase: string, text: string) => ({
        seq,
        at: "2026-12-04T10:00:00Z",
        phase,
        text,
      });
      const answers = [
        {
          state: "running",
          events: [step(1, "setup", "Clone acme/app"), step(2, "agent", "Edit src/auth.ts")],
          next: 2,
        },
        { state: "running", events: [], next: 2 },
        { state: "completed", events: [step(3, "done", "Pushed agentd/hof-c357b80b83")], next: 3 },
      ];
      const calls: Array<string> = [];
      const read = yield* Queue.unbounded<void>();
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        if (!key.startsWith("handoff progress ")) return Effect.die(`unexpected agentd ${key}`);
        calls.push(key);
        return Queue.offer(read, undefined).pipe(
          Effect.as(output(JSON.stringify(answers.shift()))),
        );
      });
      const frames = yield* bridge
        .subscribeTaskProgress({ id: "hof-c357b80b83" })
        .pipe(Stream.runCollect, Effect.forkChild);
      yield* Queue.take(read);
      yield* TestClock.adjust("5 seconds");
      yield* Queue.take(read);
      yield* TestClock.adjust("5 seconds");
      expect(yield* Fiber.join(frames)).toEqual([
        {
          state: "running",
          events: [step(1, "setup", "Clone acme/app"), step(2, "agent", "Edit src/auth.ts")],
        },
        { state: "completed", events: [step(3, "done", "Pushed agentd/hof-c357b80b83")] },
      ]);
      expect(calls).toEqual([
        "handoff progress hof-c357b80b83 --after 0 --json",
        "handoff progress hof-c357b80b83 --after 2 --json",
        "handoff progress hof-c357b80b83 --after 2 --json",
      ]);
    }),
  );

  it.effect(
    "stops following progress the Job API doesn't keep, and fails without the command",
    () =>
      Effect.gen(function* () {
        const unsupported = yield* makeBridge({ AGENTD_BIN: process.execPath }, () =>
          Effect.succeed(
            output(JSON.stringify({ state: "running", events: [], next: 0, unsupported: true })),
          ),
        );
        expect(
          yield* unsupported
            .subscribeTaskProgress({ id: "hof-c357b80b83" })
            .pipe(Stream.runCollect),
        ).toEqual([{ state: "running", events: [] }]);
        const older = yield* makeBridge({ AGENTD_BIN: process.execPath }, () =>
          Effect.succeed({ ...output(""), stderr: 'unknown command "progress"', code: 2 as never }),
        );
        const error = yield* older
          .subscribeTaskProgress({ id: "hof-c357b80b83" })
          .pipe(Stream.runCollect, Effect.flip);
        expect(error.message).toBe('unknown command "progress"');
      }),
  );

  it.effect("syncs open cloud jobs beside the task list, never holding it up", () =>
    Effect.gen(function* () {
      const row = (state: string) =>
        JSON.stringify([
          { id: "hof-c10d000001", goal: "Fix it", state: "claimed", cloud_state: state },
        ]);
      let listed = row("queued");
      const syncStarted = yield* Deferred.make<void>();
      const firstListed = yield* Deferred.make<void>();
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const key = input.args.join(" ");
        if (key === "handoff list --limit 20 --json") {
          const answer = listed;
          listed = row("running");
          return Deferred.succeed(firstListed, undefined).pipe(Effect.as(output(answer)));
        }
        // A Job API that never answers.
        if (key === "cloud sync")
          return Deferred.succeed(syncStarted, undefined).pipe(Effect.andThen(Effect.never));
        return Effect.die(`unexpected agentd ${key}`);
      });
      yield* TestClock.setTime(31_000);
      const lists = yield* bridge.subscribeTasks.pipe(
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(firstListed);
      yield* TestClock.adjust("5 seconds");
      const [first, second] = yield* Fiber.join(lists);
      yield* Deferred.await(syncStarted);
      expect(first?.[0]?.cloudState).toBe("queued");
      expect(second?.[0]?.cloudState).toBe("running");
    }),
  );

  it.effect("repairs services only as confirmed, and says so only once they run this agentd", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const units = path.join(home, ".config", "systemd", "user");
      yield* fs.makeDirectory(units, { recursive: true });
      const unit = path.join(units, "agentd-watchdog.service");
      yield* fs.writeFileString(unit, "[Service]\nExecStart=/gone/agentd watchdog\n");
      let rewrites = false;
      // Whether install gets as far as the timer: it writes the service first, stops at an error.
      let writesTimer = false;
      // Whether systemd can start the timer; enabling it links it into timers.target either way.
      let starts = false;
      let active = false;
      const runs: Array<string> = [];
      const bridge = yield* makeBridge(
        { PATH: "", AGENTD_BIN: process.execPath, AGENTD_DESKTOP_BUNDLED: "1" },
        (input) => {
          runs.push([input.command, ...input.args].join(" "));
          if (input.command === "systemctl") {
            if (input.args[1] === "is-active")
              return Effect.succeed(active ? output("active\n") : output("inactive\n", 3));
            if (input.args[1] !== "enable") return Effect.succeed(output(""));
            const timer = path.join(units, "agentd-watchdog.timer");
            const wants = path.join(units, "timers.target.wants");
            // systemd links only a timer that is written.
            const link = fs.makeDirectory(wants, { recursive: true }).pipe(
              Effect.andThen(
                fs
                  .symlink(
                    path.join(units, "agentd-watchdog.timer"),
                    path.join(wants, "agentd-watchdog.timer"),
                  )
                  .pipe(Effect.ignore),
              ),
              Effect.orDie,
              Effect.andThen(
                Effect.sync(() => {
                  active = starts;
                  return output("", starts ? 0 : 1);
                }),
              ),
            );
            return fs.exists(timer).pipe(
              Effect.orDie,
              Effect.flatMap((written) => (written ? link : Effect.succeed(output("", 1)))),
            );
          }
          if (input.args[0] !== "install") return Effect.succeed(output(""));
          if (!rewrites)
            return Effect.succeed(
              output("then: systemctl --user enable --now agentd-watchdog.timer\n"),
            );
          const service = fs.writeFileString(
            unit,
            `[Service]\nExecStart=${process.execPath} watchdog\n`,
          );
          if (!writesTimer) return service.pipe(Effect.orDie, Effect.as(output("", 1)));
          return service.pipe(
            Effect.andThen(
              fs.writeFileString(path.join(units, "agentd-watchdog.timer"), "[Timer]\n"),
            ),
            Effect.orDie,
            Effect.as(output("then: systemctl --user enable --now agentd-watchdog.timer\n")),
          );
        },
      ).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      // A scope other than the one confirmed now: refused, nothing run.
      expect(
        yield* Effect.flip(bridge.repairServices({ moves: ["watchdog", "dash"] })),
      ).toMatchObject({ _tag: "AgentdCommandError" });
      expect(runs.filter((run) => run.includes("install"))).toEqual([]);
      // An install that leaves the stale program in effect is no repair.
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      rewrites = true;
      // Install rewrites the service, then fails before the timer: a failure, and the next Repair
      // runs install again.
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      runs.length = 0;
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      expect(runs).toContain(`${process.execPath} install`);
      writesTimer = true;
      // The unit is rewritten, systemd enables its timer but can't start it: still a failure, and
      // the same Repair is still offered.
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      // Once systemd can start it, the same Repair starts the timer, and then has nothing to do.
      starts = true;
      runs.length = 0;
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: true });
      expect(runs).toContain("systemctl --user enable --now agentd-watchdog.timer");
      runs.length = 0;
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: true });
      expect(runs.filter((run) => !run.startsWith("systemctl --user show"))).toEqual([
        "systemctl --user is-active agentd-watchdog.timer",
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps Repair while systemd still runs the stale service a failed reload kept", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const units = path.join(home, ".config", "systemd", "user");
      const wants = path.join(units, "timers.target.wants");
      yield* fs.makeDirectory(wants, { recursive: true });
      const unit = path.join(units, "agentd-watchdog.service");
      yield* fs.writeFileString(unit, "[Service]\nExecStart=/gone/agentd watchdog\n");
      yield* fs.writeFileString(path.join(units, "agentd-watchdog.timer"), "[Timer]\n");
      yield* fs.symlink(
        path.join(units, "agentd-watchdog.timer"),
        path.join(wants, "agentd-watchdog.timer"),
      );
      // The timer is on throughout; what it starts is the service systemd last loaded.
      let loaded = "/gone/agentd";
      let reloads = false;
      const runs: Array<string> = [];
      const bridge = yield* makeBridge(
        { PATH: "", AGENTD_BIN: process.execPath, AGENTD_DESKTOP_BUNDLED: "1" },
        (input) => {
          runs.push([input.command, ...input.args].join(" "));
          if (input.command === "systemctl") {
            switch (input.args[1]) {
              case "is-active":
                return Effect.succeed(output("active\n"));
              case "show":
                return fs.readFileString(unit).pipe(
                  Effect.orDie,
                  Effect.map((text) =>
                    output(
                      `NeedDaemonReload=${text.includes(loaded) ? "no" : "yes"}\n` +
                        `ExecStart={ path=${loaded} ; argv[]=${loaded} watchdog ; ignore_errors=no }\n`,
                    ),
                  ),
                );
              case "daemon-reload":
                if (!reloads) return Effect.succeed(output("", 1));
                loaded = process.execPath;
                return Effect.succeed(output(""));
              default:
                return Effect.succeed(output(""));
            }
          }
          if (input.args[0] !== "install") return Effect.succeed(output(""));
          return fs
            .writeFileString(unit, `[Service]\nExecStart=${process.execPath} watchdog\n`)
            .pipe(
              Effect.orDie,
              Effect.as(output("then: systemctl --user enable --now agentd-watchdog.timer\n")),
            );
        },
      ).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      // The file is rewritten but the reload fails: the timer still runs the gone agentd.
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      runs.length = 0;
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: false });
      expect(runs).toContain("systemctl --user daemon-reload");
      // Once systemd reloads, the same Repair succeeds, and then has nothing to do.
      reloads = true;
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: true });
      runs.length = 0;
      expect(yield* bridge.repairServices({ moves: ["watchdog"] })).toEqual({ ok: true });
      expect(runs.some((run) => run.includes("install"))).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("reads a shown services problem again on each status read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const units = path.join(home, ".config", "systemd", "user");
      yield* fs.makeDirectory(units, { recursive: true });
      const unit = path.join(units, "agentd-dash.service");
      yield* fs.writeFileString(unit, "[Service]\nExecStart=/gone/agentd dash\n");
      const bridge = yield* makeBridge(
        { PATH: "", AGENTD_BIN: process.execPath, AGENTD_DESKTOP_BUNDLED: "1" },
        (input) => {
          const key = input.args.join(" ");
          if (key === "version") return Effect.succeed(output("agentd v0.1.15\n"));
          if (key === "doctor --json") return Effect.succeed(output(DOCTOR_JSON, 1));
          return Effect.succeed(output(""));
        },
      ).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      // A Repair of another scope only reads the services: the stale dash is now known.
      yield* Effect.flip(bridge.repairServices({ moves: ["watchdog"] }));
      expect((yield* bridge.status).servicesProblem).toMatchObject({ moves: ["dash"] });
      // Fixed by hand, as the notice says: the next read no longer shows it.
      yield* fs.writeFileString(unit, `[Service]\nExecStart=${process.execPath} dash\n`);
      expect(yield* bridge.status).not.toHaveProperty("servicesProblem");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("checks the services again once a new install pass is recorded", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const units = path.join(home, ".config", "systemd", "user");
      yield* fs.makeDirectory(units, { recursive: true });
      const unit = path.join(units, "agentd-dash.service");
      yield* fs.writeFileString(unit, `[Service]\nExecStart=${process.execPath} dash\n`);
      const record = path.join(home, "agentd-install.json");
      const pass = (action: string) =>
        fs.writeFileString(
          record,
          JSON.stringify({
            action,
            path: path.join(home, "agentd"),
            directory: home,
            onPath: true,
            pathLine: null,
            skills: [],
          }),
        );
      yield* pass("unchanged");
      const bridge = yield* makeBridge(
        {
          PATH: "",
          AGENTD_BIN: process.execPath,
          AGENTD_DESKTOP_BUNDLED: "1",
          AGENTD_DESKTOP_INSTALL_RECORD: record,
        },
        (input) => {
          const key = input.args.join(" ");
          if (key === "version") return Effect.succeed(output("agentd v0.1.15\n"));
          if (key === "doctor --json") return Effect.succeed(output(DOCTOR_JSON, 1));
          return Effect.succeed(output(""));
        },
      ).pipe(
        Effect.provideService(HostProcess.Platform, "linux"),
        Effect.provideService(HostProcess.HomeDirectory, home),
      );
      expect(yield* bridge.status).not.toHaveProperty("servicesProblem");
      // The services broke after the start check; the same pass doesn't look again.
      yield* fs.writeFileString(unit, "[Service]\nExecStart=/gone/agentd dash\n");
      expect(yield* bridge.status).not.toHaveProperty("servicesProblem");
      // A later install pass (a new agentd placed) does.
      yield* pass("replaced");
      expect((yield* bridge.status).servicesProblem).toMatchObject({ moves: ["dash"] });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("answers every method with AgentdNotFoundError when there is no agentd", () =>
    Effect.gen(function* () {
      const bridge = yield* makeBridge({ PATH: "" }, () => Effect.die("agentd must not run"));
      const id = "hof-a6e5f4e329";
      const failures = yield* Effect.forEach(
        [
          bridge.status,
          Stream.runHead(bridge.subscribeTasks),
          bridge.task({ id }),
          Stream.runHead(bridge.subscribeTaskOutput({ id })),
          bridge.stopTask({ id, reason: "not needed" }),
          bridge.startTask({
            goal: "Fix it",
            accept: [],
            check: null,
            worker: "codex",
            budget: "30m",
            cwd: "/repo",
            issue: null,
          }),
          bridge.approvals,
          bridge.inbox,
          bridge.people({}),
          bridge.connectAgent({ agent: "opencode", dryRun: true }),
          bridge.joinTeam({ server: "https://agentd.example", ticket: "adt_0123456789abcdefXYZ" }),
        ],
        (effect) => Effect.flip(effect),
      );
      expect(failures.map((error) => error._tag)).toEqual(
        Array.from({ length: 11 }, () => "AgentdNotFoundError"),
      );
      expect(failures[0]).not.toHaveProperty("bundled");
      const bundled = yield* makeBridge(
        { PATH: "", AGENTD_BIN: "/missing/agentd", AGENTD_DESKTOP_BUNDLED: "1" },
        () => Effect.die("agentd must not run"),
      );
      expect(yield* Effect.flip(bundled.status)).toMatchObject({
        _tag: "AgentdNotFoundError",
        bundled: true,
      });
    }),
  );

  it.effect("runs libraos-engine from PATH, else libraos-core, else agentd", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      // Each case gets its own PATH: command lookups are cached per PATH.
      const ranWith = Effect.fn(function* (installed: { early: string[]; late: string[] }) {
        const root = yield* fs.makeTempDirectoryScoped();
        for (const [dir, names] of Object.entries(installed)) {
          yield* fs.makeDirectory(path.join(root, dir));
          for (const name of names) {
            yield* fs.writeFileString(path.join(root, dir, name), "#!/bin/sh\n");
            yield* fs.chmod(path.join(root, dir, name), 0o755);
          }
        }
        const commands: string[] = [];
        const bridge = yield* makeBridge(
          { PATH: `${path.join(root, "early")}:${path.join(root, "late")}` },
          (input) => {
            commands.push(input.command);
            return Effect.succeed(output("[]"));
          },
        );
        yield* Effect.exit(bridge.inbox);
        return path.relative(root, commands[0]!);
      });

      expect(yield* ranWith({ early: ["agentd"], late: [] })).toBe(path.join("early", "agentd"));
      expect(yield* ranWith({ early: ["agentd"], late: ["libraos-core"] })).toBe(
        path.join("late", "libraos-core"),
      );
      expect(yield* ranWith({ early: ["agentd", "libraos-core"], late: ["libraos-engine"] })).toBe(
        path.join("late", "libraos-engine"),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("Retry dispatches a task Start offered but agentd's readiness refused", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "app");
      yield* fs.makeDirectory(repo);
      // As `new --no-start` leaves it: offered, its start tool named, never dispatched.
      const held = {
        id: "hof-1806ec8f61",
        state: "offered",
        to_session: "any",
        start_tool: "claude",
        worker: null,
        worker_cwd: repo,
        origin: { dir: repo },
        dispatched: null,
        claimer: null,
      };
      let details: Record<string, unknown> = held;
      const readiness = `error: dispatch readiness: Claude Code does not trust ${repo} ("Workspace not trusted" at start)`;
      let trusted = false;
      const calls: string[] = [];
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) => {
        if (input.command === "git") return Effect.succeed(output(`${path.join(repo, ".git")}\n`));
        const line = input.args.join(" ");
        calls.push(line);
        if (line === `handoff show ${held.id} --json`)
          return Effect.succeed(output(JSON.stringify(details)));
        if (line === `handoff dispatch ${held.id} --tool claude`) {
          return Effect.succeed(
            trusted
              ? output("{}")
              : { ...output(""), code: ChildProcessSpawner.ExitCode(1), stderr: readiness },
          );
        }
        if (line === "handoff list --limit 20 --json") return Effect.succeed(output("[]"));
        return Effect.die(`unexpected agentd ${line}`);
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
      const retry = { id: held.id, worker: "claude", action: "queued" } as const;

      // Claude Code was never trusted here: the app asks, as Start does, before agentd runs.
      expect(yield* Effect.flip(bridge.retryStart(retry))).toMatchObject({
        untrustedFolder: repo,
      });
      expect(calls).toEqual([`handoff show ${held.id} --json`]);
      calls.length = 0;
      // agentd's readiness refuses again: the same actionable reason, the task still offered.
      const refused = yield* bridge.retryStart({ ...retry, trustedFolder: repo });
      expect(refused).toMatchObject({ id: held.id, started: false });
      expect(refused.note).toContain("Workspace not trusted");
      expect(calls).toEqual([
        `handoff show ${held.id} --json`,
        `handoff dispatch ${held.id} --tool claude`,
      ]);
      calls.length = 0;
      trusted = true;
      expect(yield* bridge.retryStart(retry)).toEqual({ id: held.id, started: true, note: null });
      // Dispatched once, as Start did: its own worktree, never the app session's checkout.
      expect(calls.filter((call) => call.startsWith("handoff dispatch"))).toEqual([
        `handoff dispatch ${held.id} --tool claude`,
      ]);
      expect(calls.some((call) => call.startsWith("session join"))).toBe(false);

      // Once a worker has it, it is no longer waiting.
      for (const changed of [
        { state: "claimed", claimer: "claude-ab1234" },
        { dispatched: "2026-12-03T05:50:00+00:00" },
        { worker_running: true },
        { cloud_state: "queued" },
      ]) {
        details = { ...held, ...changed };
        expect(yield* Effect.flip(bridge.retryStart(retry))).toMatchObject({
          queuedStartRefusal: "no-longer-queued",
        });
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("Trust and Retry start again a task whose worker did not start or left unclaimed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "new-repo");
      yield* fs.makeDirectory(repo);
      // As Engine leaves a Claude worker that exited before claiming in a folder it doesn't trust.
      const gone = {
        id: "hof-abc456",
        state: "offered",
        to_session: "any",
        worker: "claude",
        worker_tool: "claude",
        worker_cwd: repo,
        origin: { dir: repo },
        dispatched: "2026-12-04T03:00:00+00:00",
        dispatch_failed: 0,
        claimer: null,
        worker_running: false,
        worker_state: "gone",
        worker_note: "Claude Code does not trust this folder",
      };
      let details: Record<string, unknown> = gone;
      const calls: string[] = [];
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) => {
        if (input.command === "git") return Effect.succeed(output(`${path.join(repo, ".git")}\n`));
        const line = input.args.join(" ");
        calls.push(line);
        if (line === `handoff show ${gone.id} --json`)
          return Effect.succeed(output(JSON.stringify(details)));
        if (line === `handoff dispatch ${gone.id} --tool claude`)
          return Effect.succeed(output("{}"));
        if (line.startsWith("handoff list")) return Effect.succeed(output("[]"));
        return Effect.die(`unexpected agentd ${line}`);
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
      const retry = { id: gone.id, worker: "claude", action: "queued" } as const;
      const dispatches = () => calls.filter((call) => call.startsWith("handoff dispatch"));

      expect(yield* Effect.flip(bridge.retryStart(retry))).toMatchObject({ untrustedFolder: repo });
      expect(dispatches()).toEqual([]);
      expect(yield* bridge.retryStart({ ...retry, trustedFolder: repo })).toEqual({
        id: gone.id,
        started: true,
        note: null,
      });
      // The same task again in its own checkout, as Engine's Start again: no app session, no --cwd.
      expect(dispatches()).toEqual([`handoff dispatch ${gone.id} --tool claude`]);
      expect(calls.some((call) => call.startsWith("session join"))).toBe(false);

      // A refused dispatch Engine marked failed before any worker ran is started again alike.
      const refused = { ...gone, worker_state: null, dispatch_failed: 1 };
      for (const failed of [refused, { ...refused, dispatch_failed: true }]) {
        details = failed;
        calls.length = 0;
        expect(yield* bridge.retryStart(retry)).toMatchObject({ started: true });
        expect(dispatches()).toEqual([`handoff dispatch ${gone.id} --tool claude`]);
      }

      for (const changed of [
        { state: "claimed" },
        { claimer: "claude-ab1234" },
        { worker_running: true },
        { worker_state: "stopped" },
        { worker_state: null },
        { parked: "breaker: too many failed attempts" },
        { budget_state: "budget_exceeded" },
        { budget_state: "stopped" },
        { cloud_state: "failed" },
        { required_labels: ["gpu=a100"] },
        { to_session: "codex-other" },
      ]) {
        details = { ...gone, ...changed };
        calls.length = 0;
        yield* Effect.flip(bridge.retryStart(retry));
        expect(dispatches()).toEqual([]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("Trust this repository trusts the checkout itself when only a parent was trusted", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "work", "new-repo");
      yield* fs.makeDirectory(repo, { recursive: true });
      // Claude Code trusts a parent; Engine's readiness still refused the worker's worktree.
      const parent = { projects: { [path.join(home, "work")]: { hasTrustDialogAccepted: true } } };
      yield* fs.writeFileString(path.join(home, ".claude.json"), JSON.stringify(parent));
      const offered = {
        id: "hof-abc789",
        state: "offered",
        to_session: "any",
        worker: "claude",
        worker_tool: "claude",
        worker_cwd: repo,
        origin: { dir: repo },
        dispatched: "2026-12-04T03:00:00+00:00",
        dispatch_failed: 1,
        claimer: null,
        worker_running: false,
        worker_note: `dispatch readiness: Claude Code does not trust ${repo}`,
      };
      const calls: string[] = [];
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) => {
        if (input.command === "git") return Effect.succeed(output(`${path.join(repo, ".git")}\n`));
        const line = input.args.join(" ");
        calls.push(line);
        if (line === `handoff show ${offered.id} --json`)
          return Effect.succeed(output(JSON.stringify(offered)));
        if (line === `handoff dispatch ${offered.id} --tool claude`)
          return Effect.succeed(output("{}"));
        if (line.startsWith("handoff list")) return Effect.succeed(output("[]"));
        return Effect.die(`unexpected agentd ${line}`);
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
      const trust = {
        id: offered.id,
        worker: "claude",
        action: "queued",
        confirmTrust: true,
      } as const;
      const dispatches = () => calls.filter((call) => call.startsWith("handoff dispatch"));

      // Retry alone counts the parent's trust, as Claude Code's own check does.
      const { confirmTrust: _, ...retry } = trust;
      expect(yield* bridge.retryStart(retry)).toMatchObject({ started: true });
      calls.length = 0;
      expect(yield* Effect.flip(bridge.retryStart(trust))).toMatchObject({ untrustedFolder: repo });
      expect(dispatches()).toEqual([]);
      expect(yield* bridge.retryStart({ ...trust, trustedFolder: repo })).toMatchObject({
        started: true,
      });
      expect(dispatches()).toEqual([`handoff dispatch ${offered.id} --tool claude`]);
      const config = JSON.parse(yield* fs.readFileString(path.join(home, ".claude.json")));
      expect(config.projects[repo]).toEqual({ hasTrustDialogAccepted: true });
      // Trusted itself now: Trust and Retry go straight to the start.
      calls.length = 0;
      expect(yield* bridge.retryStart(trust)).toMatchObject({ started: true });
      expect(dispatches()).toEqual([`handoff dispatch ${offered.id} --tool claude`]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("one trust starts every waiting task of the checkout, each once", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "app");
      const other = path.join(home, "other");
      yield* fs.makeDirectory(repo);
      yield* fs.makeDirectory(other);
      const refused = (id: string, extra: Record<string, unknown> = {}) => ({
        id,
        title: id,
        state: "offered",
        to_session: "any",
        worker: "claude",
        worker_tool: "claude",
        worker_cwd: repo,
        origin: { dir: repo },
        dispatched: "2026-12-26T03:00:00+00:00",
        dispatch_failed: 1,
        claimer: null,
        worker_running: false,
        worker_note: `dispatch readiness: Claude Code does not trust ${repo}`,
        ...extra,
      });
      const tasks = new Map<string, Record<string, unknown>>(
        [
          // Newest first, as Engine lists them.
          refused("hof-0000000009", { parent: "hof-00000000aa" }),
          refused("hof-0000000008", { parent: "hof-00000000bb" }),
          refused("hof-0000000007", { dispatch_retry_at: "2026-12-26T03:05:00+00:00" }),
          refused("hof-0000000006", { parent: "hof-0000000001" }),
          refused("hof-0000000005", { worker_cwd: other, origin: { dir: other } }),
          refused("hof-0000000004", { worker_note: "dispatch readiness: no disk space" }),
          refused("hof-0000000003"),
          refused("hof-0000000002"),
          refused("hof-0000000001"),
          refused("hof-00000000aa", { state: "done", worker_branch: "agentd/here" }),
          refused("hof-00000000bb", { state: "done", worker_branch: "agentd/gone" }),
        ].map((task) => [task.id, task]),
      );
      const dispatched: string[] = [];
      const lists: string[] = [];
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) => {
        if (input.command === "git" && input.args[0] === "for-each-ref")
          return Effect.succeed(
            output(input.args.includes("refs/heads/agentd/here") ? "refs/heads/agentd/here\n" : ""),
          );
        if (input.command === "git")
          return Effect.succeed(output(`${path.join(input.cwd ?? repo, ".git")}\n`));
        const [, verb, id = ""] = input.args;
        if (verb === "list") lists.push(input.args.join(" "));
        if (verb === "show") return Effect.succeed(output(JSON.stringify(tasks.get(id))));
        if (verb === "list")
          return Effect.succeed(
            output(JSON.stringify([...tasks.values()].filter((task) => task.state === "offered"))),
          );
        if (verb === "dispatch") {
          dispatched.push(id);
          tasks.set(id, { ...tasks.get(id), state: "claimed", worker_running: true });
          return Effect.succeed(output("{}"));
        }
        return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
      const trust = {
        id: "hof-0000000002",
        worker: "claude",
        action: "queued",
        confirmTrust: true,
        trustedFolder: repo,
      } as const;

      // Two clicks at once: the second finds its task already started.
      yield* Effect.all([bridge.retryStart(trust), Effect.exit(bridge.retryStart(trust))], {
        concurrency: 2,
      });
      // Not the one refused for something else, in another folder, that Engine starts itself, or
      // whose parent isn't done or left no branch here.
      expect(dispatched).toEqual([
        "hof-0000000002",
        "hof-0000000001",
        "hof-0000000003",
        "hof-0000000009",
      ]);
      // More can wait than the 20 a page shows.
      expect(lists.some((line) => line.includes("--limit 500"))).toBe(true);

      const dependent = yield* Effect.flip(bridge.retryStart({ ...trust, id: "hof-0000000006" }));
      expect(dependent.message).toContain("builds on an earlier one");
      expect(dispatched).toHaveLength(4);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("Retry during a trust's sweep never starts the same task twice", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "app");
      yield* fs.makeDirectory(repo);
      const refused = (id: string) => ({
        id,
        state: "offered",
        to_session: "any",
        worker: "claude",
        worker_tool: "claude",
        worker_cwd: repo,
        origin: { dir: repo },
        dispatched: "2026-12-26T03:00:00+00:00",
        dispatch_failed: 1,
        claimer: null,
        worker_running: false,
        worker_note: `dispatch readiness: Claude Code does not trust ${repo}`,
      });
      const UNLISTED = "hof-0000000003";
      const tasks = new Map<string, Record<string, unknown>>(
        ["hof-0000000002", "hof-0000000001", UNLISTED].map((id) => [id, refused(id)]),
      );
      const sweeping = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const dispatched: string[] = [];
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) => {
        if (input.command === "git") return Effect.succeed(output(`${path.join(repo, ".git")}\n`));
        const [, verb, id = ""] = input.args;
        if (verb === "show") return Effect.succeed(output(JSON.stringify(tasks.get(id))));
        if (verb === "list")
          return Effect.succeed(
            output(JSON.stringify([...tasks.values()].filter((task) => task.id !== UNLISTED))),
          );
        if (verb !== "dispatch") return Effect.succeed(output("{}"));
        dispatched.push(id);
        return Effect.gen(function* () {
          if (id === "hof-0000000001") {
            yield* Deferred.succeed(sweeping, undefined);
            yield* Deferred.await(release);
          }
          tasks.set(id, { ...tasks.get(id), state: "claimed", worker_running: true });
          return output("{}");
        });
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));

      const trust = yield* Effect.forkChild(
        bridge.retryStart({
          id: "hof-0000000002",
          worker: "claude",
          action: "queued",
          confirmTrust: true,
          trustedFolder: repo,
        }),
      );
      yield* Deferred.await(sweeping);
      const retry = yield* Effect.forkChild(
        Effect.exit(
          bridge.retryStart({ id: "hof-0000000001", worker: "claude", action: "queued" }),
        ),
      );
      // Another task's whole Retry runs meanwhile, so the first one had the time to start its own.
      yield* bridge.retryStart({ id: UNLISTED, worker: "claude", action: "queued" });
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(trust);
      yield* Fiber.join(retry);
      expect(dispatched).toEqual(["hof-0000000002", "hof-0000000001", UNLISTED]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("takes a trusted folder only from a project here", () =>
    Effect.gen(function* () {
      const asked: unknown[] = [];
      const known = ProjectId.make("project:known");
      const ask = (projectId: ProjectId) =>
        projectFolderTrust(
          {
            get: (id) =>
              Effect.succeed(
                id === known ? Option.some({ workspaceRoot: "/work/app" } as never) : Option.none(),
              ),
          },
          {
            folderTrust: (input) =>
              Effect.sync(() => {
                asked.push(input);
                return { untrustedFolder: null };
              }),
          },
          { projectId, trustedFolder: "/work/app" },
        );
      yield* Effect.flip(ask(ProjectId.make("project:unknown")));
      expect(asked).toEqual([]);
      yield* ask(known);
      expect(asked).toEqual([{ cwd: "/work/app", trustedFolder: "/work/app" }]);
    }),
  );

  it.effect("asks for a new project's trust once, only where Claude Code starts the tasks", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "app");
      yield* fs.makeDirectory(repo);
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) =>
        Effect.succeed(
          output(input.command === "git" ? `${path.join(repo, ".git")}\n` : "claude\n"),
        ),
      ).pipe(Effect.provideService(HostProcess.HomeDirectory, home));

      expect(yield* bridge.folderTrust({ cwd: repo })).toEqual({ untrustedFolder: repo });
      expect(yield* bridge.folderTrust({ cwd: repo, trustedFolder: repo })).toEqual({
        untrustedFolder: null,
      });
      expect(yield* bridge.folderTrust({ cwd: repo })).toEqual({ untrustedFolder: null });
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("asks before a Claude worker runs where Claude Code was never trusted", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "app");
      const worktree = path.join(home, "app-wt");
      const ran: string[] = [];
      const bridge = yield* makeBridge({ PATH: "", AGENTD_BIN: process.execPath }, (input) => {
        if (input.command === "git") return Effect.succeed(output(`${path.join(repo, ".git")}\n`));
        ran.push(input.args[0]!);
        return Effect.succeed(
          output(input.args[0] === "new" ? '{"handoff":"hof-a6e5f4e329"}' : "{}"),
        );
      }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
      const input = {
        goal: "Fix it",
        accept: [],
        check: null,
        worker: "claude",
        budget: "30m",
        cwd: worktree,
        issue: null,
      } as const;

      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ untrustedFolder: repo });
      expect(ran).toEqual([]);
      // Another worker is not Claude Code's to trust.
      yield* bridge.startTask({ ...input, worker: "codex" });
      expect(ran).toEqual(["new", "handoff"]);

      expect(yield* bridge.startTask({ ...input, trustClaudeFolder: true })).toMatchObject({
        started: true,
      });
      expect(JSON.parse(yield* fs.readFileString(path.join(home, ".claude.json")))).toEqual({
        projects: { [repo.replace(/\\/g, "/")]: { hasTrustDialogAccepted: true } },
      });
      // Trusted now: no question the next time.
      yield* bridge.startTask(input);
      expect(ran).toEqual(["new", "handoff", "new", "handoff", "new", "handoff"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("checks the hosted account and checkout's GitHub access through Engine JSON", () =>
    Effect.gen(function* () {
      const repo = "acme/app";
      const platform = yield* HostProcess.Platform;
      const cwd = platform === "win32" ? "C:\\work\\app" : "/work/app";
      let answer = output("");
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const common = githubEngine(input);
        if (common !== null) return Effect.succeed(common);
        switch (input.args.join(" ")) {
          case "cloud github status --json":
          case "cloud github access acme/app --json":
            return Effect.succeed(answer);
          default:
            return Effect.die(`unexpected Engine call ${input.args.join(" ")}`);
        }
      });
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: false })).toMatchObject({
        githubAvailable: true,
        project: repo,
      });

      const status = bridge.cloudGitHubCheck({ cwd: null });
      answer = output('{"connected":false,"github_login":"","revoked":false}');
      expect(yield* status).toMatchObject({ state: "not_connected" });
      answer = output('{"connected":true,"github_login":"octo","revoked":true}');
      expect(yield* status).toMatchObject({ state: "token_revoked", login: "octo" });
      answer = output(
        '{"connected":true,"github_login":"octo-org_emu","revoked":false,"token":"not-a-client-field"}',
      );
      expect(yield* status).toEqual({ state: "connected", login: "octo-org_emu" });

      const access = bridge.cloudGitHubCheck({ cwd });
      const installUrl = "https://github.com/apps/libraos/installations/new";
      for (const reason of [
        "not_connected",
        "token_revoked",
        "no_push",
        "not_found",
        "app_not_installed",
      ]) {
        const login = reason === "not_connected" ? "" : "octo";
        answer = output(
          JSON.stringify({
            authorized: false,
            reason,
            github_login: login,
            app_installed: false,
            install_url: installUrl,
          }),
        );
        expect(yield* access).toEqual({
          state: reason,
          repository: repo,
          login: login || null,
          installUrl,
        });
      }
      answer = output(
        '{"authorized":true,"github_login":"octo","app_installed":false,"install_url":"https://fake.example/login"}',
      );
      expect(yield* access).toEqual({
        state: "app_not_installed",
        repository: repo,
        login: "octo",
        installUrl: null,
      });
      answer = output('{"authorized":true,"github_login":"octo","app_installed":true}');
      expect(yield* access).toEqual({ state: "ready", repository: repo, login: "octo" });
      answer = {
        ...output("", 1),
        stderr:
          "cloud github access: github_unsupported: this Cloud does not provide the GitHub connection API (HTTP 404)",
      };
      expect(yield* access).toEqual({ state: "unsupported" });
      answer = { ...output("", 1), stderr: "remote returned 503: token-not-for-client" };
      expect(yield* Effect.flip(access)).toMatchObject({
        message: "LibraOS Engine couldn’t check GitHub access.",
      });
    }),
  );

  it.effect(
    "reads what recent cloud jobs cost from the Cloud Workers Engine, and nothing else",
    () =>
      Effect.gen(function* () {
        const asked: string[] = [];
        for (const cloud of [true, false]) {
          const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
            const call = input.args.join(" ");
            asked.push(call);
            if (call === "handoff offer --help")
              return Effect.succeed(
                output(`usage: agentd handoff offer${cloud ? " [--cloud]" : ""}`),
              );
            if (call === "cloud estimate --tool codex --json")
              return Effect.succeed(
                output(
                  '{"n":25,"source":"cloud","window_days":30,"tool":"codex","low_usd":"1.00","median_usd":"2.00","high_usd":"4.00"}',
                ),
              );
            const common = githubEngine(input);
            return common === null
              ? Effect.die(`unexpected Engine call ${call}`)
              : Effect.succeed(common);
          });
          expect(yield* bridge.cloudEstimate({ tool: "codex" })).toEqual(
            cloud ? { jobs: 25, lowUsd: 1, medianUsd: 2, highUsd: 4 } : null,
          );
        }
        // An Engine without Cloud Workers is never asked.
        expect(asked.filter((call) => call.startsWith("cloud estimate"))).toEqual([
          "cloud estimate --tool codex --json",
        ]);
      }),
  );

  it.effect("does not start or probe GitHub on older Engines or custom Job APIs", () =>
    Effect.gen(function* () {
      for (const old of [true, false]) {
        const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
          if (old && input.args.join(" ") === "help cloud")
            return Effect.succeed(output(CLOUD_SETUP_HELP));
          const common = githubEngine(input, old ? HOSTED_JOB_API : "https://jobs.example.com");
          return common === null
            ? Effect.die(`unexpected Engine call ${input.args.join(" ")}`)
            : Effect.succeed(common);
        });
        expect(yield* bridge.cloudSetup({ cwd: null, includeBalance: false })).not.toHaveProperty(
          "githubAvailable",
        );
        expect(yield* bridge.cloudGitHubCheck({ cwd: null })).toEqual({ state: "unsupported" });
        expect(yield* Effect.flip(bridge.cloudGitHubConnect())).toMatchObject({
          message: "This Cloud Workers setup can’t connect GitHub.",
        });
      }
    }),
  );

  it.effect(
    "forwards the GitHub verification code while the fake Engine is waiting, then reads each terminal state",
    () =>
      Effect.gen(function* () {
        const url = "https://console.libraos.com/github/connect/ghc_fake";
        const pending = JSON.stringify({ state: "pending", url, code: "ABCD-1234" }) + "\n";
        const encoder = new TextEncoder();
        const finalStates = [
          [
            { state: "connected", github_login: "octo", token: "not-a-client-field" },
            { state: "connected", login: "octo" },
          ],
          [{ state: "denied", reason: "private reason" }, { state: "denied" }],
          [{ state: "expired" }, { state: "expired" }],
          [{ state: "failed" }, { state: "failed" }],
        ] as const;
        let final = yield* Deferred.make<string>();
        const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
          const common = githubEngine(input);
          if (common !== null) return Effect.succeed(common);
          if (input.args.join(" ") !== "cloud github connect --json --no-browser")
            return Effect.die(`unexpected Engine call ${input.args.join(" ")}`);
          return Effect.sync(() => {
            input.onStdoutChunk?.(encoder.encode(pending.slice(0, 17)));
            input.onStdoutChunk?.(encoder.encode(pending.slice(17)));
          }).pipe(
            Effect.andThen(Deferred.await(final)),
            Effect.map((terminal) => output(pending + terminal, 1)),
          );
        });
        for (const [terminal, expected] of finalStates) {
          final = yield* Deferred.make<string>();
          const first = yield* bridge.cloudGitHubConnect();
          expect(first).toMatchObject({ state: "pending", url, code: "ABCD-1234" });
          if (first.state !== "pending") return yield* Effect.die("missing verification code");
          expect(yield* bridge.cloudGitHubConnect()).toEqual(first);
          const waiting = yield* Effect.forkChild(
            bridge.cloudGitHubWait({ attempt: first.attempt }),
          );
          yield* Deferred.succeed(final, JSON.stringify(terminal));
          expect(yield* Fiber.join(waiting)).toEqual(expected);
        }
      }),
  );

  it.effect("lists the repositories Cloud Workers can use through the fake Engine's JSON", () =>
    Effect.gen(function* () {
      const calls: Array<string> = [];
      let answer = output("");
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const common = githubEngine(input);
        if (common !== null) return Effect.succeed(common);
        const line = input.args.join(" ");
        if (!line.startsWith("cloud repos")) return Effect.die(`unexpected Engine call ${line}`);
        calls.push(line);
        return Effect.succeed(answer);
      });
      const listed = {
        connected: true,
        github_login: "octo",
        repos: [
          { full_name: "Acme/App", private: true, default_branch: "main" },
          { full_name: "acme/docs", private: false, default_branch: "main" },
          { full_name: "-bad/name", private: false },
        ],
        page: 1,
        truncated: false,
        installations: [],
        install_url: "https://github.com/apps/libraos/installations/new",
        settings_url: "https://console.libraos.com/settings",
        token: "not-a-client-field",
      };
      answer = output(JSON.stringify(listed));
      expect(yield* bridge.cloudRepos({ query: "" })).toEqual({
        state: "listed",
        reason: null,
        login: "octo",
        repos: [
          { fullName: "Acme/App", private: true },
          { fullName: "acme/docs", private: false },
        ],
        truncated: false,
        installUrl: "https://github.com/apps/libraos/installations/new",
        settingsUrl: "https://console.libraos.com/settings",
      });

      // A truncated list is searched by Engine: the query follows the flags, never as one itself.
      answer = output(JSON.stringify({ ...listed, repos: [listed.repos[0]], truncated: true }));
      expect(yield* bridge.cloudRepos({ query: "--app" })).toMatchObject({
        truncated: true,
        repos: [{ fullName: "Acme/App" }],
      });
      expect(calls).toEqual(["cloud repos --json", "cloud repos --json app"]);

      for (const reason of ["not_connected", "token_revoked", "app_not_installed"]) {
        answer = output(
          JSON.stringify({
            connected: reason !== "not_connected",
            reason,
            repos: [],
            truncated: false,
            install_url: "https://github.com/apps/libraos/installations/new",
            settings_url: "javascript:alert(1)",
          }),
        );
        expect(yield* bridge.cloudRepos({ query: "" })).toEqual({
          state: "listed",
          reason,
          login: null,
          repos: [],
          truncated: false,
          installUrl: "https://github.com/apps/libraos/installations/new",
          settingsUrl: null,
        });
      }

      // An Engine before `cloud repos`, or an older Console, keeps the checkout's origin.
      for (const stderr of [
        "unknown cloud command",
        "cloud repos: github_unsupported: this Cloud does not provide the GitHub connection API (HTTP 404)",
        "cloud repos: repos_unsupported: this Job API does not list repositories (HTTP 404)",
      ]) {
        answer = { ...output("", 2), stderr };
        expect(yield* bridge.cloudRepos({ query: "" })).toEqual({ state: "unsupported" });
      }
      for (const failure of [
        { ...output("", 1), stderr: "cloud repos: 502 github_unavailable" },
        output("not json"),
      ]) {
        answer = failure;
        expect(yield* Effect.flip(bridge.cloudRepos({ query: "" }))).toMatchObject({
          message: "LibraOS Engine couldn’t list your GitHub repositories.",
        });
      }

      const old = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) =>
        input.args.join(" ") === "handoff offer --help"
          ? Effect.succeed(output("usage: agentd handoff offer [--goal G]"))
          : input.args[0] === "version"
            ? Effect.succeed(output("agentd v0.1.0"))
            : Effect.die(`unexpected Engine call ${input.args.join(" ")}`),
      );
      expect(yield* old.cloudRepos({ query: "" })).toEqual({ state: "unsupported" });
    }),
  );

  it.effect("offers a cloud task on the repository chosen in the picker, not the origin", () =>
    Effect.gen(function* () {
      const offers: Array<ReadonlyArray<string>> = [];
      let origin = "git@github.com:acme/app.git";
      const ledger = cloudLedger();
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        if (input.args.includes("--cloud") && !input.args.includes("--help")) {
          offers.push(input.args);
          ledger.record(input.args, `hof-abc12${offers.length}`, "queued");
          return Effect.succeed(
            output(
              JSON.stringify({ handoff: `hof-abc12${offers.length}`, cloud: { state: "queued" } }),
            ),
          );
        }
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.20"));
          case "remote get-url":
            return Effect.succeed(output(origin));
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer":
            return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
          default:
            return Effect.die(`unexpected Engine call ${input.args.join(" ")}`);
        }
      });
      const platform = yield* HostProcess.Platform;
      const cwd = platform === "win32" ? "C:\\work\\app" : "/work/app";
      const task = (goal: string, project?: string) =>
        bridge.startTask({
          cwd,
          goal,
          accept: [],
          check: null,
          cloud: {
            modelAccess: "libraos",
            budget: "$5",
            ...(project === undefined ? {} : { project }),
          },
        });
      const projectOf = (args: ReadonlyArray<string>) => args[args.indexOf("--project") + 1];

      yield* task("On the origin");
      yield* task("On the docs", "Acme/Docs");
      // A chosen repository needs no GitHub origin on the checkout.
      origin = "https://git.example.net/acme/app.git";
      yield* task("Still on the docs", "acme/docs");
      expect(offers.map(projectOf)).toEqual(["acme/app", "acme/docs", "acme/docs"]);
    }),
  );

  it.effect("reads Cloud plan percentages with and without legacy worker minutes", () =>
    Effect.gen(function* () {
      const monthEndsAt = "2027-01-01T00:00:00Z";
      const allowance = {
        used_percent: 12.5,
        reserved_percent: "3.0",
        left_percent: 84.5,
        available_now_percent: 40,
        windows: [
          { name: "5h", used_percent: 60, resets_at: "2026-12-01T05:00:00Z" },
          { name: "7d", used_percent: 0, resets_at: null },
          { name: "month", used_percent: 12.5, resets_at: monthEndsAt },
        ],
        month_ends_at: monthEndsAt,
      };
      let plan: unknown = allowance;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.13"));
          case "handoff offer":
            return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
          case "help cloud":
            return Effect.succeed(output("usage: agentd cloud sync | balance"));
          case "cloud balance":
            return Effect.succeed(output(JSON.stringify({ available_usd: 2, plan })));
          default:
            return Effect.die("unexpected command");
        }
      });
      const setup = bridge.cloudSetup({ cwd: null, includeBalance: true });
      // A key without the budget scope: the Job API withholds the balance, the key still works.
      const withheld = output(
        JSON.stringify({
          available_usd: null,
          held_usd: null,
          route: { setting: "auto", available_now_usd: "10000.00" },
        }),
      );
      const scopeless = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) =>
        input.args.slice(0, 2).join(" ") === "cloud balance"
          ? Effect.succeed(withheld)
          : input.args[0] === "version"
            ? Effect.succeed(output("agentd v0.1.36"))
            : Effect.succeed(output("usage: agentd handoff offer [--cloud]")),
      );
      expect(
        yield* encodeCloudSetup(yield* scopeless.cloudSetup({ cwd: null, includeBalance: true })),
      ).toMatchObject({
        accountRead: true,
        balanceUsd: null,
        balanceText: null,
        plan: null,
        problem: null,
        routeSetting: "auto",
      });
      const expected = {
        usedPercent: 12.5,
        reservedPercent: 3,
        leftPercent: 84.5,
        availableNowPercent: 40,
        windows: [
          { name: "5h", usedPercent: 60, resetsAt: "2026-12-01T05:00:00Z" },
          { name: "7d", usedPercent: 0, resetsAt: null },
          { name: "month", usedPercent: 12.5, resetsAt: monthEndsAt },
        ],
        monthEndsAt,
      };
      const wire = yield* encodeCloudSetup(yield* setup);
      expect(wire).toMatchObject({
        balanceUsd: 2,
        plan: { ...expected, includedMinutes: null },
      });

      plan = { ...allowance, worker_minutes_included: 300, worker_minutes_left: 200 };
      expect(yield* setup).toMatchObject({
        plan: { ...expected, includedMinutes: 300, leftMinutes: 200 },
      });
      plan = { used_percent: 0, windows: "unknown" };
      expect(yield* setup).toMatchObject({ plan: { usedPercent: 0, windows: [] } });

      plan = {
        used_percent: -3,
        left_percent: "unknown",
        available_now_percent: 102,
        month_ends_at: "soon",
        windows: [
          null,
          { name: "day", used_percent: 5 },
          { name: "5h", used_percent: false },
          { name: "7d", used_percent: "5.5", resets_at: "soon" },
        ],
      };
      expect(yield* setup).toMatchObject({
        balanceUsd: 2,
        plan: {
          usedPercent: null,
          reservedPercent: null,
          leftPercent: null,
          availableNowPercent: null,
          monthEndsAt: null,
          windows: [{ name: "7d", usedPercent: 5.5, resetsAt: null }],
        },
      });
    }),
  );

  it.effect("offers cloud jobs against origin and passes only absolute key file paths", () =>
    Effect.gen(function* () {
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      let origin = "git@github.com:fork-owner/its-fork.git";
      let version = "agentd v0.1.13";
      let help = "usage: agentd handoff offer [--cloud]";
      let receipt = '{"handoff":"hof-abc123","cloud":{"state":"queued"}}';
      let balance = output('{"available_usd":"12.75","default_budget":"30m,$5"}');
      const ledger = cloudLedger();
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        if (input.args.includes("--cloud")) {
          const parsed = JSON.parse(receipt) as { handoff: string; cloud: { state: string } };
          ledger.record(input.args, parsed.handoff, parsed.cloud.state);
        }
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output(version));
          case "remote get-url":
            return Effect.succeed(output(origin));
          case "cloud balance":
            return Effect.succeed(balance);
          // v0.1.13 predates `help cloud` and `cloud setup`.
          case "help cloud":
            return Effect.succeed({ ...output("", 1), stderr: "error: unknown command help" });
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer":
            return Effect.succeed(output(input.args.includes("--help") ? help : receipt));
          default:
            return Effect.die("unexpected command");
        }
      });

      const platform = yield* HostProcess.Platform;
      const path = yield* Effect.provide(Path.Path, NodeServices.layer);
      const cwd = platform === "win32" ? "C:\\work\\fork" : "/work/fork";
      const keyFile = path.join(cwd, "private", "OpenAI key.txt");
      const input = { cwd, goal: "Fix the check", accept: ["Pass it"], check: "pnpm test" };
      // A probe agentd answers with nothing is no answer: the option stays, with Retry.
      help = "";
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        supported: true,
        unreachable: true,
      });
      help = "usage: agentd handoff offer [--cloud]";
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toEqual({
        supported: true,
        canConfigure: false,
        setupNeedsUpgrade: true,
        setupUrl: null,
        subscription: null,
        project: "fork-owner/its-fork",
        accountRead: true,
        balanceUsd: 12.75,
        balanceText: null,
        plan: null,
        routeSetting: null,
        defaultBudget: "30m,$5",
        problem: null,
      });
      balance = output(
        JSON.stringify({
          available_usd: "8.50",
          held_usd: "1.00",
          plan: {
            name: "Team",
            worker_minutes_included: 3600,
            worker_minutes_used: "1800",
            worker_minutes_reserved: 200,
            worker_minutes_left: 1600,
            month_ends_at: "2026-12-01T00:00:00Z",
          },
        }),
      );
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        balanceUsd: 8.5,
        plan: {
          name: "Team",
          includedMinutes: 3600,
          usedMinutes: 1800,
          reservedMinutes: 200,
          leftMinutes: 1600,
          monthEndsAt: "2026-12-01T00:00:00Z",
        },
      });
      // A malformed plan keeps the credit and drops only what can't be read.
      balance = output(
        '{"available_usd":2,"plan":{"worker_minutes_included":"lots","worker_minutes_used":-5,"month_ends_at":"soon"}}',
      );
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        balanceUsd: 2,
        plan: {
          name: null,
          includedMinutes: null,
          usedMinutes: null,
          reservedMinutes: null,
          leftMinutes: null,
          monthEndsAt: null,
        },
      });
      balance = output('{"available_usd":2,"plan":"pro"}');
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        balanceUsd: 2,
        plan: null,
      });
      balance = output('{"available_usd":"12.75","default_budget":"30m,$5"}');
      expect(
        yield* bridge.startTask({ ...input, cloud: { modelAccess: "libraos", budget: "$5" } }),
      ).toEqual({ id: "hof-abc123", started: true, note: null });
      const byok = { modelAccess: "byok", budget: "20m,$8", openaiKeyFile: keyFile } as const;
      yield* bridge.startTask({ ...input, check: null, cloud: byok });
      const offers = () =>
        runs.filter(({ args }) => args.includes("--cloud")).map(({ args, stdin }) => [args, stdin]);
      expect(offers()).toEqual([
        [
          [
            "handoff",
            "offer",
            "--cloud",
            "--idem",
            expect.stringMatching(SUBMISSION),
            "--state",
            expect.stringMatching(MARKER),
            "--to",
            "any",
            "--session",
            "agentd-new",
            "--budget",
            "$5",
            "--model-access",
            "libraos",
            "--project",
            "fork-owner/its-fork",
            "--goal",
            "Fix the check",
            "--accept",
            "Pass it",
            "--check",
            "pnpm test",
            "--json",
          ],
          undefined,
        ],
        [
          [
            "handoff",
            "offer",
            "--cloud",
            "--idem",
            expect.stringMatching(SUBMISSION),
            "--state",
            expect.stringMatching(MARKER),
            "--to",
            "any",
            "--session",
            "agentd-new",
            "--budget",
            "20m,$8",
            "--model-access",
            "byok",
            "--openai-key-file",
            keyFile,
            "--project",
            "fork-owner/its-fork",
            "--goal",
            "Fix the check",
            "--accept",
            "Pass it",
            "--no-check",
            "--json",
          ],
          undefined,
        ],
      ]);
      // The unanswered probe is asked again; an answer is kept.
      expect(runs.filter(({ args }) => args.includes("--help"))).toHaveLength(2);
      expect(
        runs.filter(({ args }) => args[0] === "remote").map((run) => [run.args, run.cwd]),
      ).toEqual(Array.from({ length: 6 }, () => [["remote", "get-url", "--", "origin"], cwd]));

      const pastedKey = "sk-example-credential";
      yield* Effect.flip(
        bridge.startTask({ ...input, cloud: { ...byok, openaiKeyFile: pastedKey } }),
      );
      yield* Effect.flip(bridge.startTask({ ...input, cloud: { ...byok, budget: "20m" } }));
      expect(JSON.stringify(runs)).not.toContain(pastedKey);
      // A key file in the other provider's field is refused here, for callers that can't check it.
      const keys = yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const dir = yield* fs.makeTempDirectoryScoped();
        const anthropic = path.join(dir, "anthropic.key");
        const openai = path.join(dir, "openai.key");
        yield* fs.writeFileString(anthropic, "sk-ant-api03-example\n");
        yield* fs.writeFileString(openai, "  sk-proj-example\n");
        return { anthropic, openai };
      }).pipe(Effect.provide(NodeServices.layer));
      const before = offers().length;
      expect(
        yield* Effect.flip(
          bridge.startTask({ ...input, cloud: { ...byok, openaiKeyFile: keys.anthropic } }),
        ),
      ).toMatchObject({
        message:
          "The file in the OpenAI key field holds an Anthropic key, so nothing was submitted. Put each key file in its own provider’s field.",
        wrongKeyFile: "openai",
      });
      expect(
        (yield* Effect.flip(
          bridge.startTask({
            ...input,
            cloud: { modelAccess: "byok", budget: "20m,$8", anthropicKeyFile: keys.openai },
          }),
        )).message,
      ).toContain("Anthropic key field holds an OpenAI key");
      expect(offers()).toHaveLength(before);

      receipt =
        '{"handoff":"hof-abc123","cloud":{"state":"submitting","error":"402: insufficient credit"}}';
      expect(yield* bridge.startTask({ ...input, cloud: byok })).toEqual({
        id: "hof-abc123",
        started: false,
        note: "There is not enough LibraOS credit for this dollar cap.",
      });
      origin = "https://git.example.net/fork-owner/its-fork.git";
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: false })).toMatchObject({
        supported: true,
        project: null,
      });
      // Without a GitHub origin the account is still read: the task names its repository.
      balance = output("LibraOS balance: $12.75\n");
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        project: null,
        balanceText: "LibraOS balance: $12.75",
      });
      yield* Effect.flip(bridge.startTask({ ...input, cloud: byok }));
      expect(offers()).toHaveLength(3);

      origin = "ssh://git@ssh.github.com:443/fork-owner/its-fork.git";
      balance = output("LibraOS balance: $12.75\n");
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        project: "fork-owner/its-fork",
        balanceUsd: null,
        balanceText: "LibraOS balance: $12.75",
      });
      balance = output("set [cloud] url and the account key in key_file", 1);
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: true })).toMatchObject({
        problem: "setup",
        balanceText: null,
      });

      version = "agentd v0.1.0";
      help = "usage: agentd handoff offer [--goal G]";
      expect(yield* bridge.cloudSetup({ cwd, includeBalance: false })).toMatchObject({
        supported: false,
      });
      expect(runs.filter(({ args }) => args.includes("--help"))).toHaveLength(3);
    }),
  );

  it.effect("checks agentd before retrying a cloud Start whose outcome is unknown", () =>
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const ledger = cloudLedger();
      let offer: (args: ReadonlyArray<string>) => ProcessRunner.ProcessRunOutput = () =>
        output("killed", 137);
      let origin = "https://github.com/acme/app.git";
      let failPinAdd = false;
      let brokenPins = false;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input.args);
        if (brokenPins && input.args[0] === "pin") return Effect.succeed(output("<html>"));
        const handoffPin = input.args[1] === "add" && input.args[2]?.includes('"handoff"');
        if (failPinAdd && input.args[0] === "pin" && handoffPin)
          return Effect.succeed(output("ledger busy", 1));
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.14"));
          case "remote get-url":
            return Effect.succeed(output(origin));
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer":
            return Effect.succeed(
              input.args.includes("--help")
                ? output("usage: agentd handoff offer [--cloud]")
                : offer(input.args),
            );
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const platform = yield* HostProcess.Platform;
      const cwd = platform === "win32" ? "C:\\work\\app" : "/work/app";
      const clone = platform === "win32" ? "D:\\other\\app" : "/other/app";
      const input = {
        cwd,
        goal: "Fix the check",
        accept: [],
        check: "pnpm test",
        cloud: { modelAccess: "libraos", budget: "$5" },
      } as const;
      const offers = () => runs.filter((args) => args.includes("--cloud"));
      const keys = () => offers().map((args) => args[args.indexOf("--idem") + 1]);

      // Killed with nothing recorded: unknown, and a retry of the same draft reuses the paid key.
      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ outcomeUnknown: true });
      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ outcomeUnknown: true });
      expect(keys()).toHaveLength(2);
      expect(new Set(keys()).size).toBe(1);

      // A different draft is refused while that reservation has no task, until the user replaces it.
      const other = { ...input, goal: "Update the changelog" };
      const refused = yield* Effect.flip(bridge.startTask(other));
      expect(refused).toMatchObject({ replaceSubmission: keys()[0] });
      expect(refused.message).toBe(
        "LibraOS Engine hasn’t confirmed your last cloud submission for this project, and it may still start. Replace it with this one? If it started, this one isn’t sent.",
      );
      expect(offers()).toHaveLength(2);

      // The first offer's task shows up only after the last lookup, and wins the shared key: the
      // replacement is not this draft's start, whether agentd answers with that task or refuses.
      const replace = { ...other, cloud: { ...other.cloud, replaceSubmission: keys()[0]! } };
      // The same answer for another repository, which has no unconfirmed submission, offers nothing:
      // it would start a second job beside the one that may still run.
      const elsewhere = yield* Effect.flip(
        bridge.startTask({ ...replace, cloud: { ...replace.cloud, project: "octo/site" } }),
      );
      expect(elsewhere.message).toBe(
        "LibraOS Engine no longer holds the submission you chose to replace for this repository, so nothing was submitted. Press Start again.",
      );
      expect(offers()).toHaveLength(2);
      failPinAdd = true;
      for (const answer of [
        output('{"handoff":"hof-aabbcc","cloud":{"state":"queued"}}'),
        output("idempotency key reused with different request", 1),
      ]) {
        offer = () => {
          ledger.record(offers()[0]!, "hof-aabbcc", "queued");
          return answer;
        };
        expect(yield* bridge.startTask(replace)).toMatchObject({
          id: "hof-aabbcc",
          started: false,
          earlier: true,
        });
        ledger.handoffs.delete("hof-aabbcc");
      }
      expect(offers()).toHaveLength(4);
      failPinAdd = false;

      // agentd recorded the offer but the answer was lost, and so was the record of its task.
      offer = (args) => {
        ledger.record(args, "hof-aabbcc", "queued");
        return output("connection reset", 1);
      };
      failPinAdd = true;
      expect(
        yield* bridge.startTask({
          ...other,
          cloud: { ...other.cloud, replaceSubmission: keys()[0]! },
        }),
      ).toMatchObject({ id: "hof-aabbcc", started: false });
      expect(new Set(keys()).size).toBe(1);
      // The same draft again finds its own task; a different draft from another checkout of the
      // same project finds it as the earlier submission. Neither offers anything.
      const again = yield* bridge.startTask(other);
      expect(again).toMatchObject({ id: "hof-aabbcc", started: false });
      expect(again).not.toHaveProperty("earlier");
      failPinAdd = false;
      origin = "git@github.com:acme/app.git";
      expect(yield* bridge.startTask({ ...input, cwd: clone })).toMatchObject({
        id: "hof-aabbcc",
        started: false,
        earlier: true,
        note: expect.stringContaining("hof-aabbcc"),
      });
      expect(offers()).toHaveLength(5);

      // A task agentd is still submitting holds the project: no offer from any checkout.
      ledger.handoffs.set("hof-aabbcc", {
        ...ledger.handoffs.get("hof-aabbcc"),
        cloud_state: "submitting",
      });
      const held = yield* Effect.flip(bridge.startTask(other));
      expect(held.message).toBe(
        "Task hof-aabbcc for acme/app is still being submitted to Cloud Workers. Wait for it, or stop it in Background tasks, before starting another.",
      );
      expect(offers()).toHaveLength(5);

      // Once it is queued, a new Start is a new submission with a new key.
      ledger.handoffs.set("hof-aabbcc", {
        ...ledger.handoffs.get("hof-aabbcc"),
        cloud_state: "queued",
      });
      offer = (args) => {
        ledger.record(args, "hof-ddeeff", "queued");
        return output('{"handoff":"hof-ddeeff","cloud":{"state":"queued"}}');
      };
      expect(yield* bridge.startTask(other)).toEqual({
        id: "hof-ddeeff",
        started: true,
        note: null,
      });
      expect(new Set(keys()).size).toBe(2);

      // A reservation agentd cannot list is an unknown outcome, never a blind offer.
      brokenPins = true;
      expect(yield* Effect.flip(bridge.startTask(other))).toMatchObject({ outcomeUnknown: true });
      expect(offers()).toHaveLength(6);
    }),
  );

  it.effect("never offers a delayed Replace once its reservation has a task or a successor", () =>
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      const ledger = cloudLedger();
      let offer: (args: ReadonlyArray<string>) => ProcessRunner.ProcessRunOutput = () =>
        output("killed", 137);
      let failSearch = false;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input.args);
        if (failSearch && input.args[0] === "find") return Effect.succeed(output("", 1));
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.14"));
          case "remote get-url":
            return Effect.succeed(output("https://github.com/acme/app.git"));
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer":
            return Effect.succeed(
              input.args.includes("--help")
                ? output("usage: agentd handoff offer [--cloud]")
                : offer(input.args),
            );
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const platform = yield* HostProcess.Platform;
      const input = {
        cwd: platform === "win32" ? "C:\\work\\app" : "/work/app",
        goal: "Fix the check",
        accept: [],
        check: "pnpm test",
        cloud: { modelAccess: "libraos", budget: "$5" },
      } as const;
      const other = { ...input, goal: "Update the changelog" };
      const offers = () =>
        runs.filter((args) => args.includes("--cloud") && !args.includes("--help"));
      const keys = () => offers().map((args) => args[args.indexOf("--idem") + 1]!);

      // The first window's offer is lost, and a different draft is asked to replace it.
      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ outcomeUnknown: true });
      const asked = yield* Effect.flip(bridge.startTask(other));
      expect(asked).toMatchObject({ replaceSubmission: keys()[0] });
      const replace = { ...other, cloud: { ...other.cloud, replaceSubmission: keys()[0]! } };

      // Another window retries the first draft until its task is recorded.
      offer = (args) => {
        ledger.record(args, "hof-aabbcc", "queued");
        return output('{"handoff":"hof-aabbcc","cloud":{"state":"queued"}}');
      };
      expect(yield* bridge.startTask(input)).toMatchObject({ id: "hof-aabbcc", started: true });
      expect(offers()).toHaveLength(2);

      // The delayed Replace gets that task back and offers nothing under a new key.
      expect(yield* bridge.startTask(replace)).toMatchObject({
        id: "hof-aabbcc",
        started: false,
        earlier: true,
      });
      expect(offers()).toHaveLength(2);

      // Engine's search failing doesn't make that task's outcome unknown: the reservation names it.
      failSearch = true;
      expect(yield* bridge.startTask(replace)).toMatchObject({
        id: "hof-aabbcc",
        started: false,
        earlier: true,
      });
      failSearch = false;
      expect(offers()).toHaveLength(2);

      // A later submission took the project's reservation: the old Replace answers nothing now.
      offer = () => output("killed", 137);
      expect(yield* Effect.flip(bridge.startTask(other))).toMatchObject({ outcomeUnknown: true });
      expect(new Set(keys()).size).toBe(2);
      const stale = yield* Effect.flip(bridge.startTask(replace));
      expect(stale.message).toBe(
        "LibraOS Engine no longer holds the submission you chose to replace for this repository, so nothing was submitted. Press Start again.",
      );
      expect(stale).not.toHaveProperty("replaceSubmission");
      expect(offers()).toHaveLength(3);
    }),
  );

  it.effect("runs cloud tasks on the chosen Claude or ChatGPT plan's own file, or none", () =>
    Effect.gen(function* () {
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      let help =
        "usage: agentd handoff offer [--cloud] [--model-access libraos|byok|subscription] [--claude-token-file F] [--codex-auth-file F]";
      // Recorded shape of `agentd cloud subscription --json`, trimmed.
      let report = output(
        '{"providers":{"claude":{"provider":"claude","configured":true,"file":"/home/me/.secrets/claude-token","valid":true,"expires_about":"2027-11-01"},"codex":{"provider":"codex","configured":false,"valid":false}},"default_provider":"claude","model_access":"subscription"}',
      );
      let claudeFile = output('"/home/me/.secrets/claude-token"');
      let codexFile = output('""');
      const ledger = cloudLedger();
      let handoff = 0;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        switch (input.args.slice(0, 3).join(" ")) {
          case "cloud subscription --json":
            return Effect.succeed(report);
          case "config get cloud.claude_token_file":
            return Effect.succeed(claudeFile);
          case "config get cloud.claude_token_expires_about":
            return Effect.succeed(output('"2027-10-02"'));
          case "config get cloud.codex_auth_file":
            return Effect.succeed(codexFile);
        }
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            // agentd's help is read once per version.
            return Effect.succeed(
              output(
                help.includes("codex")
                  ? "agentd v0.1.16"
                  : help.includes("claude")
                    ? "agentd v0.1.14"
                    : "agentd v0.1.13",
              ),
            );
          case "help cloud":
            return Effect.succeed(output("usage: agentd cloud sync | balance"));
          case "remote get-url":
            return Effect.succeed(output("git@github.com:acme/app.git"));
          case "cloud balance":
            return Effect.succeed(output('{"available_usd":"4.00"}'));
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer": {
            if (input.args.includes("--help")) return Effect.succeed(output(help));
            const id = `hof-abc12${handoff++}`;
            ledger.record(input.args, id, "queued");
            return Effect.succeed(output(`{"handoff":"${id}","cloud":{"state":"queued"}}`));
          }
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      }).pipe(
        // No Codex sign-in to find in a home that doesn't exist.
        Effect.provideService(
          HostProcess.HomeDirectory,
          `${NodeOS.tmpdir()}/no-such-home-for-subscription-test`,
        ),
      );
      const platform = yield* HostProcess.Platform;
      const path = yield* Effect.provide(Path.Path, NodeServices.layer);
      const cwd = platform === "win32" ? "C:\\work\\app" : "/work/app";
      const authFile = path.join(cwd, "private", "auth.json");
      const task = (goal: string, cloud: Record<string, string>) =>
        bridge.startTask({
          cwd,
          goal,
          accept: [],
          check: null,
          cloud: { budget: "$3", modelAccess: "subscription", ...cloud },
        });
      const credentialFlags = () =>
        runs
          .filter(({ args }) => args.includes("--cloud"))
          .map(({ args }) =>
            args.filter(
              (arg, i) =>
                /^--(?:model-access|claude-token-file|codex-auth-file)$/.test(args[i - 1] ?? "") ||
                /^--(?:model-access|claude-token-file|codex-auth-file)$/.test(arg),
            ),
          );

      expect((yield* bridge.cloudSetup({ cwd, includeBalance: true })).subscription).toEqual({
        claude: { supported: true, configured: true, valid: true, expiresAbout: "2027-11-01" },
        codex: { supported: true, configured: false, valid: null, expiresAbout: null },
        setupUnavailable: platform === "win32",
        planSetup: true,
        codexSignIn: null,
      });
      // With no flag agentd runs on whichever plan is set up, so the chosen plan's file is named.
      yield* task("On the configured Claude token", { plan: "claude" });
      yield* task("On a chosen Claude token", { plan: "claude", claudeTokenFile: authFile });
      yield* task("On a chosen ChatGPT login", { plan: "codex", codexAuthFile: authFile });
      // Only Claude is set up: ChatGPT is refused before anything is submitted, never run on Claude.
      expect((yield* Effect.flip(task("ChatGPT, not set up", { plan: "codex" }))).message).toBe(
        "Your ChatGPT plan isn’t set up for Codex. Run codex login in a terminal.",
      );
      codexFile = output('"/home/me/.codex/auth.json"');
      yield* task("On the configured ChatGPT login", { plan: "codex" });
      claudeFile = output('""');
      expect((yield* Effect.flip(task("Claude, not set up", { plan: "claude" }))).message).toBe(
        "Your Claude subscription isn’t set up. Run claude setup-token in a terminal and save the token in a private file.",
      );
      claudeFile = output("config is locked", 1);
      expect((yield* Effect.flip(task("Claude, unreadable", { plan: "claude" }))).message).toBe(
        "LibraOS Engine couldn’t read which Claude token is set up, so nothing was submitted. Try again.",
      );
      claudeFile = output('"/home/me/.secrets/claude-token"');
      expect(credentialFlags()).toEqual([
        ["--model-access", "subscription", "--claude-token-file", "/home/me/.secrets/claude-token"],
        ["--model-access", "subscription", "--claude-token-file", authFile],
        ["--model-access", "subscription", "--codex-auth-file", authFile],
        ["--model-access", "subscription", "--codex-auth-file", "/home/me/.codex/auth.json"],
      ]);
      expect((yield* Effect.flip(task("No plan", {}))).message).toBe(
        "Choose the plan this cloud task runs on.",
      );
      // An expiry already past is not valid, whatever else agentd says.
      yield* TestClock.setTime(Date.parse("2027-11-02T00:00:00Z"));
      expect(
        (yield* bridge.cloudSetup({ cwd, includeBalance: true })).subscription?.claude,
      ).toEqual({ supported: true, configured: true, valid: false, expiresAbout: "2027-11-01" });
      yield* TestClock.setTime(0);

      // v0.1.14: Claude only; the token state comes from agentd's config keys. Its expiry dates any
      // nonempty file, so whether the token is valid is not known until a task runs.
      help = "usage: agentd handoff offer [--cloud] [--claude-token-file F]";
      report = output("unknown cloud command", 2);
      expect((yield* bridge.cloudSetup({ cwd, includeBalance: true })).subscription).toEqual({
        claude: { supported: true, configured: true, valid: null, expiresAbout: "2027-10-02" },
        codex: { supported: false, configured: false, valid: null, expiresAbout: null },
        setupUnavailable: platform === "win32",
        planSetup: true,
        codexSignIn: null,
      });
      yield* task("v0.1.14, on the configured Claude token", { plan: "claude" });
      expect((yield* Effect.flip(task("Too old", { plan: "codex" }))).message).toBe(
        "This version of LibraOS Engine can’t run Codex on your ChatGPT plan. Run libraos-engine upgrade, then try again.",
      );
      help = "usage: agentd handoff offer [--cloud]";
      expect((yield* bridge.cloudSetup({ cwd, includeBalance: true })).subscription).toBeNull();
      expect((yield* Effect.flip(task("Older", { plan: "claude" }))).message).toBe(
        "This version of LibraOS Engine can’t run Cloud Workers on your own subscription. Run libraos-engine upgrade, then try again.",
      );
      expect(credentialFlags()).toHaveLength(5);
      expect(credentialFlags()[4]).toEqual([
        "--model-access",
        "subscription",
        "--claude-token-file",
        "/home/me/.secrets/claude-token",
      ]);
      expect(runs.some(({ args }) => args.join(" ") === "cloud subscription --json")).toBe(true);
    }),
  );

  it.effect(
    "sets a plan up through agentd: a pasted Claude token kept private, Codex's own auth.json found here",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const token = `sk-ant-oat01-${"a".repeat(40)}`;
        const tokens = path.join(home, ".config", "libraos");
        const sets: Array<ReadonlyArray<string>> = [];
        let codex = '{"configured":false,"valid":false}';
        let configured = '""';
        // What agentd answers a `config set`, with what the file held when it read it.
        let refusal: string | null = null;
        const held: Array<string> = [];
        const env: NodeJS.ProcessEnv = { AGENTD_BIN: process.execPath };
        const bridge = yield* makeBridge(env, (input) => {
          const line = input.args.join(" ");
          if (line === "version") return Effect.succeed(output("agentd v0.1.16"));
          if (line === "handoff offer --help")
            return Effect.succeed(
              output(
                "usage: agentd handoff offer [--cloud] [--claude-token-file F] [--codex-auth-file F]",
              ),
            );
          if (line === "help cloud") return Effect.succeed(output("usage: agentd cloud balance"));
          if (line === "cloud balance --json")
            return Effect.succeed(output('{"available_usd":"4.00"}'));
          if (line === "cloud subscription --json")
            return Effect.succeed(
              output(`{"providers":{"claude":{"configured":false},"codex":${codex}}}`),
            );
          if (line === "config get cloud.claude_token_file --json")
            return Effect.succeed(output(configured));
          if (input.args.slice(0, 2).join(" ") === "config set") {
            sets.push(input.args);
            const file = input.args[3]!;
            return fs.readFileString(file).pipe(
              Effect.orElseSucceed(() => "(none)"),
              Effect.map((text) => {
                held.push(text);
                return refusal === null ? output("{}") : output(refusal, 1);
              }),
            );
          }
          return Effect.die(`unexpected agentd ${line}`);
        }).pipe(Effect.provideService(HostProcess.HomeDirectory, home));
        const subscription = () =>
          bridge
            .cloudSetup({ cwd: null, includeBalance: true })
            .pipe(Effect.map((setup) => setup.subscription));

        // No Codex sign-in in a file: nothing to use, and nothing set.
        expect(yield* subscription()).toMatchObject({ planSetup: true, codexSignIn: null });
        expect((yield* Effect.flip(bridge.cloudPlanSetup({ plan: "codex" }))).message).toMatch(
          /Run codex login/,
        );
        expect(sets).toEqual([]);

        // ~/.codex/auth.json: found while ChatGPT isn't set up, and agentd is pointed at it alone.
        const auth = path.join(home, ".codex", "auth.json");
        yield* fs.makeDirectory(path.dirname(auth), { recursive: true });
        yield* fs.writeFileString(auth, '{"auth_mode":"chatgpt"}');
        expect(yield* subscription()).toMatchObject({ codexSignIn: auth });
        yield* bridge.cloudPlanSetup({ plan: "codex" });
        expect(sets).toEqual([["config", "set", "cloud.codex_auth_file", auth]]);
        // agentd's refusal (an API-key sign-in) is shown, and the setting it had stays its own.
        refusal = `error: ${auth} is an API-key sign-in, not a ChatGPT one`;
        expect((yield* Effect.flip(bridge.cloudPlanSetup({ plan: "codex" }))).message).toBe(
          refusal,
        );
        refusal = null;
        // $CODEX_HOME is where Codex keeps it; a relative one names no file.
        const codexHome = path.join(home, "codex-home");
        yield* fs.makeDirectory(codexHome);
        yield* fs.writeFileString(path.join(codexHome, "auth.json"), "{}");
        env.CODEX_HOME = codexHome;
        expect(yield* subscription()).toMatchObject({
          codexSignIn: path.join(codexHome, "auth.json"),
        });
        env.CODEX_HOME = "codex-home";
        expect(yield* subscription()).toMatchObject({ codexSignIn: null });
        delete env.CODEX_HOME;
        // Once ChatGPT is set up there is nothing to offer.
        codex = '{"configured":true,"valid":true}';
        expect(yield* subscription()).toMatchObject({ codexSignIn: null });

        // Anything but a setup-token alone is refused before a file is written or agentd is asked.
        sets.length = 0;
        const saved = () =>
          fs.readDirectory(tokens).pipe(
            Effect.orElseSucceed((): Array<string> => []),
            Effect.map((names) => names.map((name) => path.join(tokens, name)).toSorted()),
          );
        for (const pasted of ["sk-ant-api03-abcdefghijkl", `${token}\n${token}`, "hello"]) {
          expect(
            (yield* Effect.flip(bridge.cloudPlanSetup({ plan: "claude", token: pasted }))).message,
          ).toBe(
            "Paste the token claude setup-token printed, on one line. It starts with sk-ant-oat.",
          );
        }
        expect(sets).toEqual([]);
        expect(yield* saved()).toEqual([]);

        // Saved alone in a file only this user can read, before agentd is pointed at it.
        yield* bridge.cloudPlanSetup({ plan: "claude", token: `  ${token}\n` });
        const [first] = yield* saved();
        expect(sets).toEqual([["config", "set", "cloud.claude_token_file", first]]);
        expect(held.at(-1)).toBe(`${token}\n`);
        if ((yield* HostProcess.Platform) !== "win32")
          expect((yield* fs.stat(first!)).mode & 0o777).toBe(0o600);

        // agentd refuses a new token: it goes, the one agentd reads stays whole, and the reason
        // never carries the token.
        configured = JSON.stringify(first);
        refusal = `error: cloud.claude_token_file must hold the token from claude setup-token, not ${token}`;
        const refused = yield* Effect.flip(bridge.cloudPlanSetup({ plan: "claude", token }));
        expect(refused.message).not.toContain(token);
        expect(refused.message).toContain("[redacted]");
        expect(yield* saved()).toEqual([first]);
        expect(yield* fs.readFileString(first!)).toBe(`${token}\n`);

        // A new token agentd takes replaces the app's earlier file, which nothing reads any more.
        refusal = null;
        const renewed = `sk-ant-oat01-${"b".repeat(40)}`;
        yield* bridge.cloudPlanSetup({ plan: "claude", token: renewed });
        const [second] = yield* saved();
        expect(second).not.toBe(first);
        expect(yield* saved()).toEqual([second]);
        expect(yield* fs.readFileString(second!)).toBe(`${renewed}\n`);
        // A file the person chose is theirs: never removed.
        const own = path.join(home, "my-claude-token");
        yield* fs.writeFileString(own, `${token}\n`);
        configured = JSON.stringify(own);
        yield* bridge.cloudPlanSetup({ plan: "claude", token });
        expect(yield* fs.exists(own)).toBe(true);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("runs a cloud task on a custom gateway's endpoint and key file, never the key", () =>
    Effect.gen(function* () {
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      let help =
        "usage: agentd handoff offer [--cloud] [--model-access console|byok|subscription] [--anthropic-key-file F] [--openai-key-file F] [--model-endpoint URL --model-format openai|anthropic|both --model-key-file F]";
      const ledger = cloudLedger();
      let handoff = 0;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(
              output(help.includes("--model-endpoint") ? "agentd v0.1.36" : "agentd v0.1.35"),
            );
          case "remote get-url":
            return Effect.succeed(output("git@github.com:acme/app.git"));
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer": {
            if (input.args.includes("--help")) return Effect.succeed(output(help));
            const id = `hof-abc12${handoff++}`;
            ledger.record(input.args, id, "queued");
            return Effect.succeed(output(`{"handoff":"${id}","cloud":{"state":"queued"}}`));
          }
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const cwd = "/work/app";
      const endpoint = {
        url: "https://gateway.example.com/v1",
        format: "both",
        keyFile: "/home/me/.t3/secrets/custom-gateway-key-acme.bin",
      } as const;
      const task = (goal: string, cloud: Partial<AgentdCloudTaskInput["cloud"]>) =>
        bridge.startTask(
          {
            cwd,
            goal,
            accept: [],
            check: null,
            cloud: { budget: "$3", modelAccess: "byok", gateway: "acme", ...cloud },
          },
          endpoint,
        );
      const offers = () =>
        runs
          .filter(({ args }) => args.includes("--cloud") && !args.includes("--help"))
          .map(({ args }) => args);

      yield* task("On the gateway", {});
      const offered = offers()[0] ?? [];
      const at = offered.indexOf("--model-access");
      expect(offered.slice(at, at + 8)).toEqual([
        "--model-access",
        "byok",
        "--model-endpoint",
        "https://gateway.example.com/v1",
        "--model-format",
        "both",
        "--model-key-file",
        "/home/me/.t3/secrets/custom-gateway-key-acme.bin",
      ]);
      expect(offered).not.toContain("--anthropic-key-file");
      expect(offered).not.toContain("--openai-key-file");
      // The gateway is the job's one credential: no key files or other model access beside it.
      expect(
        (yield* Effect.flip(task("Beside a key file", { anthropicKeyFile: "/home/me/a.key" })))
          .message,
      ).toBe(
        "A cloud task on your own gateway uses the gateway’s key alone, with no other model access or key files.",
      );
      expect((yield* Effect.flip(task("On LibraOS", { modelAccess: "libraos" }))).message).toBe(
        "A cloud task on your own gateway uses the gateway’s key alone, with no other model access or key files.",
      );
      // An Engine before --model-endpoint says it needs a newer one; nothing is offered.
      help = "usage: agentd handoff offer [--cloud] [--model-access console|byok|subscription]";
      expect((yield* Effect.flip(task("Too old", {}))).message).toBe(
        "This version of LibraOS Engine can’t run a cloud task on your own gateway. It needs LibraOS Engine v0.1.36 or later: run libraos-engine upgrade, then try again.",
      );
      expect(offers()).toHaveLength(1);
    }),
  );

  it.effect("installs the cloud account key from stdin only, to the Job API shown", () =>
    Effect.gen(function* () {
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      const key = "lcw_live_0123456789abcdefghij";
      const libraos = "https://cloud-api.libraos.com";
      let target = output(`{"url":"${libraos}","dry_run":true}`);
      const cloudHelp =
        "usage: agentd cloud sync | balance | setup [--url URL] [--key-file FILE|-] [--dry-run] [--json]";
      let balanceRefusal =
        "a cloud handoff needs [cloud] url for the Job API. Run agentd cloud setup";
      let setup = output(
        '{"url":"https://cloud-api.libraos.com","balance":{"available_usd":12.5}}',
      );
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.14"));
          case "help cloud":
            return Effect.succeed({ ...output("", 1), stderr: "error: unknown command help" });
          case "handoff offer":
            return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
          case "cloud setup":
            return Effect.succeed(setup);
          case "cloud balance":
            return Effect.succeed(
              output(
                "a cloud handoff needs [cloud] url for the Job API. Run agentd cloud setup",
                1,
              ),
            );
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const setups = () => runs.filter(({ args }) => args[1] === "setup");

      // Before v0.1.15 Engine has neither `help cloud` nor `cloud setup`: the app keeps the Console
      // link, and an upgrade adds setup.
      expect(yield* bridge.cloudSetup({ cwd: null, includeBalance: true })).toMatchObject({
        supported: true,
        canConfigure: false,
        project: null,
        problem: "setup",
      });
      expect((yield* Effect.flip(bridge.cloudConfigure({ key, url: libraos }))).message).toBe(
        "This version of LibraOS Engine can’t set up Cloud Workers. Run libraos-engine upgrade, then try again.",
      );
      expect(setups()).toEqual([]);

      // The version is the cache key: the same agentd version keeps its answer, a new one asks again.
      const upgraded = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        if (input.args.join(" ") === "help cloud") return Effect.succeed(output(cloudHelp));
        if (input.args[0] === "version") return Effect.succeed(output("agentd v0.1.15"));
        if (input.args.join(" ") === "handoff offer --help")
          return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
        if (input.args.join(" ") === "cloud setup --dry-run --json") return Effect.succeed(target);
        if (input.args[1] === "setup") return Effect.succeed(setup);
        if (input.args.join(" ") === "cloud balance --json")
          return Effect.succeed(output(balanceRefusal, 1));
        return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
      });
      // A fresh install, [cloud] unset: v0.1.15's balance refusal is a setup problem, with the form.
      expect(yield* upgraded.cloudSetup({ cwd: null, includeBalance: true })).toMatchObject({
        canConfigure: true,
        setupUrl: libraos,
        problem: "setup",
      });
      // Later Engines word it differently and name their own command; still the form.
      for (const name of ["agentd", "libraos-core", "libraos-engine"]) {
        balanceRefusal = `Cloud Workers are not set up: [cloud] url is missing. Run ${name} cloud setup`;
        expect(yield* upgraded.cloudSetup({ cwd: null, includeBalance: true })).toMatchObject({
          canConfigure: true,
          setupUrl: libraos,
          problem: "setup",
          balanceUsd: null,
          balanceText: null,
        });
      }
      expect(yield* upgraded.cloudSetup({ cwd: null, includeBalance: false })).toMatchObject({
        canConfigure: true,
        setupUrl: libraos,
      });
      expect(yield* upgraded.cloudConfigure({ key: `  ${key}\n`, url: libraos })).toEqual({
        balanceUsd: 12.5,
      });

      setup = output("cloud setup: the Job API refused the account key (HTTP 401)", 1);
      expect((yield* Effect.flip(upgraded.cloudConfigure({ key, url: libraos }))).message).toBe(
        "The Job API refused this account key. Copy the whole key and try again.",
      );
      setup = output(`cloud setup: unexpected answer near ${key}`, 1);
      expect((yield* Effect.flip(upgraded.cloudConfigure({ key, url: libraos }))).message).toBe(
        "unexpected answer near [redacted]",
      );
      expect(
        (yield* Effect.flip(upgraded.cloudConfigure({ key: "two\nlines", url: libraos }))).message,
      ).toBe("Paste the account key on one line.");

      // A separately hosted Job API ([cloud] url) is shown, and the key is bound to it.
      const custom = "https://jobs.example.com";
      target = output(`{"url":"${custom}","dry_run":true}`);
      expect(yield* upgraded.cloudSetup({ cwd: null, includeBalance: false })).toMatchObject({
        setupUrl: custom,
      });
      setup = output(`{"url":"${custom}","balance":{"available_usd":"3.00"}}`);
      expect(yield* upgraded.cloudConfigure({ key, url: custom })).toEqual({ balanceUsd: 3 });
      // agentd that won't say where: no destination, so the app asks for no key.
      target = output("cloud setup: use an HTTPS Job API URL", 1);
      expect(yield* upgraded.cloudSetup({ cwd: null, includeBalance: false })).toMatchObject({
        setupUrl: null,
      });
      for (const url of ["http://jobs.example.com", "https://u:p@jobs.example.com", "--url"]) {
        expect((yield* Effect.flip(upgraded.cloudConfigure({ key, url }))).message).toMatch(
          /Job API address/,
        );
      }

      const keyed = setups().filter(({ args }) => !args.includes("--dry-run"));
      expect(keyed.map(({ args, stdin }) => [args, stdin])).toEqual([
        ...Array.from({ length: 3 }, () => [
          ["cloud", "setup", "--url", libraos, "--key-file", "-", "--json"],
          `${key}\n`,
        ]),
        [["cloud", "setup", "--url", custom, "--key-file", "-", "--json"], `${key}\n`],
      ]);
      expect(
        setups()
          .filter(({ args }) => args.includes("--dry-run"))
          .every(({ stdin }) => stdin === undefined),
      ).toBe(true);
      expect(JSON.stringify(runs.map(({ args }) => args))).not.toContain(key);
    }),
  );

  it.effect("asks for a retry, not an upgrade, while the cloud command probe has no answer", () =>
    Effect.gen(function* () {
      const key = "lcw_live_0123456789abcdefghij";
      let version = "v0.1.31-rc1";
      const probes = {
        timeout: { ...output(""), timedOut: true },
        // A crash after the first line of usage: still no answer.
        crash: {
          ...output("usage: libraos-core cloud COMMAND [--help]", 2),
          stderr: "panic: help renderer failed",
        },
        unknown: { ...output("", 1), stderr: "error: unknown command help" },
        usage: output(`${CLOUD_SETUP_HELP}\n  github connect | status`),
        unlisted: output("usage: libraos-core cloud balance | enroll"),
      };
      let probe: keyof typeof probes = "timeout";
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        switch (input.args.join(" ")) {
          case "version":
            return Effect.succeed(output(`libraos-core ${version}`));
          case "handoff offer --help":
            return Effect.succeed(output("usage: libraos-core handoff offer [--cloud]"));
          case "help cloud":
            return Effect.succeed(probes[probe]);
          case "cloud setup --dry-run --json":
            return Effect.succeed(output(JSON.stringify({ url: HOSTED_JOB_API })));
          case "cloud balance --json":
            return Effect.succeed(
              output(
                "Cloud Workers are not set up: [cloud] url is missing. Run libraos-core cloud setup",
                1,
              ),
            );
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const setup = bridge.cloudSetup({ cwd: null, includeBalance: true });
      const configure = Effect.flip(bridge.cloudConfigure({ key, url: HOSTED_JOB_API }));
      const keyed = () => runs.filter(({ stdin }) => stdin !== undefined);
      const retry = "LibraOS Engine didn’t answer, so the key wasn’t sent. Try again.";

      // The newest Engine timed out, or crashed partway: whether it has `cloud setup` is unknown.
      for (const failed of ["timeout", "crash"] as const) {
        probe = failed;
        const answer = yield* setup;
        expect(answer).toMatchObject({ supported: true, unreachable: true, problem: "setup" });
        expect(answer).not.toHaveProperty("canConfigure");
        expect((yield* configure).message).toBe(retry);
      }

      // Neither was kept: the next read asks again, and this answer is kept.
      probe = "usage";
      expect(yield* setup).toMatchObject({
        canConfigure: true,
        setupUrl: HOSTED_JOB_API,
        githubAvailable: true,
        problem: "setup",
      });
      probe = "timeout";
      expect(yield* setup).toMatchObject({ canConfigure: true, problem: "setup" });

      // An Engine from before `help cloud` and `cloud setup` (v0.1.15) refuses the command: an
      // upgrade adds setup. That answer is complete, so it is kept too.
      version = "v0.1.14";
      probe = "unknown";
      expect(yield* setup).toMatchObject({
        supported: true,
        canConfigure: false,
        setupNeedsUpgrade: true,
        problem: "setup",
      });
      probe = "timeout";
      expect(yield* setup).not.toHaveProperty("unreachable");
      expect((yield* configure).message).toBe(
        "This version of LibraOS Engine can’t set up Cloud Workers. Run libraos-engine upgrade, then try again.",
      );

      // An Engine that answered without the setup form the app drives: nothing says an upgrade helps.
      version = "v0.1.40";
      probe = "unlisted";
      const unlisted = yield* setup;
      expect(unlisted).toMatchObject({ supported: true, problem: "setup" });
      expect(unlisted).not.toHaveProperty("canConfigure");
      expect(unlisted).not.toHaveProperty("setupNeedsUpgrade");
      expect(unlisted).not.toHaveProperty("unreachable");
      expect((yield* configure).message).toBe(
        "LibraOS Engine didn’t offer Cloud Workers setup to this app, so the key wasn’t sent. Run libraos-engine cloud setup in a terminal instead.",
      );
      expect(keyed()).toEqual([]);
    }),
  );

  it.effect("reads a key the Job API rejects as setup to replace, not as signed in", () =>
    Effect.gen(function* () {
      let balance = output(
        "GET /v1/account: 401 unknown key (Console: invalid_account_key: unknown key)",
        1,
      );
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        switch (input.args.join(" ")) {
          case "version":
            return Effect.succeed(output("libraos-core v0.1.31-rc1"));
          case "handoff offer --help":
            return Effect.succeed(output("usage: libraos-core handoff offer [--cloud]"));
          case "help cloud":
            return Effect.succeed(output(`${CLOUD_SETUP_HELP}\n  github connect | status`));
          case "cloud setup --dry-run --json":
            return Effect.succeed(output(JSON.stringify({ url: HOSTED_JOB_API })));
          case "cloud balance --json":
            return Effect.succeed(balance);
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const setup = bridge.cloudSetup({ cwd: null, includeBalance: true });

      const rejected = yield* setup;
      expect(rejected).toMatchObject({
        supported: true,
        canConfigure: true,
        setupUrl: HOSTED_JOB_API,
        problem: "setup",
        keyRejected: true,
      });
      expect(rejected).not.toHaveProperty("unreachable");

      // Console's code alone says it as well.
      balance = output("cloud balance: refused: invalid_account_key", 1);
      expect(yield* setup).toMatchObject({ problem: "setup", keyRejected: true });

      // Other 401s aren't the key's fault: a clock outside the window is fixed on this host.
      balance = output(
        "GET /v1/account: 401 timestamp outside the window; check this host's clock",
        1,
      );
      const clock = yield* setup;
      expect(clock).toMatchObject({ problem: "balance" });
      expect(clock).not.toHaveProperty("keyRejected");

      // A key that isn't installed at all is setup, never rejected.
      balance = output(
        "Cloud Workers are not set up: [cloud] url is missing. Run libraos-core cloud setup",
        1,
      );
      const missing = yield* setup;
      expect(missing).toMatchObject({ problem: "setup" });
      expect(missing).not.toHaveProperty("keyRejected");

      balance = output('{"available_usd":"4.00"}');
      const working = yield* setup;
      expect(working).toMatchObject({ problem: null, balanceUsd: 4 });
      expect(working).not.toHaveProperty("keyRejected");
    }),
  );

  it.effect("sends a bundled Engine older than cloud setup to an app update, not an upgrade", () =>
    Effect.gen(function* () {
      const key = "lcw_live_0123456789abcdefghij";
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      // The desktop app runs its bundled Engine, or a newer one: here one pinned before v0.1.15.
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath, AGENTD_DESKTOP_BUNDLED: "1" },
        (input) => {
          runs.push(input);
          switch (input.args.join(" ")) {
            case "version":
              return Effect.succeed(output("agentd v0.1.14"));
            case "handoff offer --help":
              return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
            case "help cloud":
              return Effect.succeed({ ...output("", 1), stderr: "error: unknown command help" });
            case "cloud balance --json":
              return Effect.succeed({
                ...output("", 78),
                stderr: "Cloud Workers are not set up: [cloud] url is missing.",
              });
            default:
              return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
          }
        },
      );
      const answer = yield* bridge.cloudSetup({ cwd: null, includeBalance: true });
      expect(answer).toMatchObject({ supported: true, canConfigure: false, problem: "setup" });
      expect(answer).not.toHaveProperty("setupNeedsUpgrade");
      expect(
        (yield* Effect.flip(bridge.cloudConfigure({ key, url: HOSTED_JOB_API }))).message,
      ).toBe(
        "This app’s LibraOS Engine can’t set up Cloud Workers. Update LibraOS Next, then try again.",
      );
      expect(runs.filter(({ stdin }) => stdin !== undefined)).toEqual([]);
    }),
  );

  it.effect("asks for a retry, not an older Engine, while the Cloud Workers probe crashes", () =>
    Effect.gen(function* () {
      const key = "lcw_live_0123456789abcdefghij";
      let version = "v0.1.31-rc1";
      const offers = {
        // Usage cut off before --cloud, then a crash: no answer, even with some usage printed.
        crash: {
          ...output("usage: libraos-core handoff offer [--help]", 2),
          stderr: "panic: help renderer failed",
        },
        cloud: output("usage: libraos-core handoff offer [--cloud] [--where WHERE] [--push]"),
        legacy: output("usage: agentd handoff offer [--goal G]"),
      };
      let offer: keyof typeof offers = "crash";
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        switch (input.args.join(" ")) {
          case "version":
            return Effect.succeed(output(`libraos-core ${version}`));
          case "handoff offer --help":
            return Effect.succeed(offers[offer]);
          case "help cloud":
            return Effect.succeed(output(`${CLOUD_SETUP_HELP}\n  github connect | status`));
          case "cloud setup --dry-run --json":
            return Effect.succeed(output(JSON.stringify({ url: HOSTED_JOB_API })));
          case "cloud balance --json":
            return Effect.succeed({
              ...output("", 78),
              stderr: "Cloud Workers are not set up: [cloud] url is missing.",
            });
          case "config get cloud.model_access --json":
            return Effect.succeed(output('"console"'));
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const setup = bridge.cloudSetup({ cwd: null, includeBalance: true });
      const configure = Effect.flip(bridge.cloudConfigure({ key, url: HOSTED_JOB_API }));
      const offerReads = () =>
        runs.filter(({ args }) => args.join(" ") === "handoff offer --help").length;
      const nothing = {
        project: null,
        balanceUsd: null,
        balanceText: null,
        defaultBudget: null,
        problem: null,
      };

      expect(yield* setup).toEqual({ ...nothing, supported: true, unreachable: true });
      expect((yield* configure).message).toBe(
        "LibraOS Engine didn’t answer, so the key wasn’t sent. Try again.",
      );
      expect(runs.filter(({ stdin }) => stdin !== undefined)).toEqual([]);

      // Not kept: once Engine answers, the same version sets up Cloud Workers.
      offer = "cloud";
      expect(yield* setup).toMatchObject({
        supported: true,
        canConfigure: true,
        setupUrl: HOSTED_JOB_API,
        problem: "setup",
      });
      expect(offerReads()).toBe(3);

      // A whole help without --cloud is an Engine without Cloud Workers, and is kept.
      version = "v0.1.0";
      offer = "legacy";
      expect(yield* setup).toEqual({ ...nothing, supported: false });
      offer = "crash";
      expect(yield* setup).toEqual({ ...nothing, supported: false });
      expect(offerReads()).toBe(4);
    }),
  );

  it.effect(
    "asks for a retry while Engine hasn't said where a key goes or whether the account has one",
    () =>
      Effect.gen(function* () {
        const timedOut = { ...output(""), timedOut: true };
        const missingKey = {
          ...output("", 78),
          stderr: "Cloud Workers are not set up: [cloud] url is missing.",
        };
        const engine = {
          help: [output(`${CLOUD_SETUP_HELP}\n  github connect | status`)],
          target: [output(JSON.stringify({ url: HOSTED_JOB_API }))],
          balance: [missingKey],
        };
        // Each read takes the next answer; the last one repeats.
        const next = (answers: Array<ProcessRunner.ProcessRunOutput>) =>
          answers.length > 1 ? answers.shift()! : answers[0]!;
        const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
          switch (input.args.join(" ")) {
            case "version":
              return Effect.succeed(output("libraos-core v0.1.31-rc1"));
            case "handoff offer --help":
              return Effect.succeed(output("usage: libraos-core handoff offer [--cloud]"));
            case "help cloud":
              return Effect.succeed(next(engine.help));
            case "cloud setup --dry-run --json":
              return Effect.succeed(next(engine.target));
            case "cloud balance --json":
              return Effect.succeed(next(engine.balance));
            default:
              return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
          }
        });
        const setup = bridge.cloudSetup({ cwd: null, includeBalance: true });
        const form = { canConfigure: true, setupUrl: HOSTED_JOB_API, problem: "setup" };

        // A fresh machine whose Job API lookup timed out: where a key would go is unknown.
        engine.target.unshift(timedOut);
        expect(yield* setup).toMatchObject({ unreachable: true, setupUrl: null, problem: "setup" });
        expect(yield* setup).toMatchObject(form);

        // The account read timed out, with or without the setup probe: it may need no key at all.
        engine.balance.unshift(timedOut);
        expect(yield* setup).toMatchObject({ supported: true, unreachable: true });
        engine.help.unshift(timedOut);
        engine.balance.unshift(timedOut);
        expect(yield* setup).toMatchObject({ supported: true, unreachable: true });
        const recovered = yield* setup;
        expect(recovered).toMatchObject(form);
        expect(recovered).not.toHaveProperty("unreachable");

        // Engine answered that it won't say where (a [cloud] url it refuses): no Retry for that.
        engine.target.unshift(output("cloud setup: use an HTTPS Job API URL", 1));
        const refused = yield* setup;
        expect(refused).toMatchObject({ canConfigure: true, setupUrl: null, problem: "setup" });
        expect(refused).not.toHaveProperty("unreachable");
      }),
  );

  it.effect(
    "keeps a configured account's checkout, routing and balance when setup is unknown",
    () =>
      Effect.gen(function* () {
        const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
          switch (input.args.join(" ")) {
            case "version":
              return Effect.succeed(output("libraos-core v0.1.31-rc1"));
            case "handoff offer --help":
              return Effect.succeed(
                output("usage: libraos-core handoff offer [--cloud] [--where WHERE] [--push]"),
              );
            case "help cloud":
              return Effect.succeed({ ...output(""), timedOut: true });
            case "remote get-url -- origin":
              return Effect.succeed(output("git@github.com:Example/Worker.git"));
            case "cloud balance --json":
              return Effect.succeed(
                output(JSON.stringify({ available_usd: "25", route: { setting: "auto" } })),
              );
            case "config get cloud.model_access --json":
              return Effect.succeed(output('"console"'));
            default:
              return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
          }
        });
        const answer = yield* bridge.cloudSetup({ cwd: "/review/checkout", includeBalance: true });
        expect(answer).toMatchObject({
          supported: true,
          project: "example/worker",
          routing: true,
          routeSetting: "auto",
          balanceUsd: 25,
          problem: null,
        });
        expect(answer).not.toHaveProperty("unreachable");
        expect(answer).not.toHaveProperty("canConfigure");
        expect(answer).not.toHaveProperty("githubAvailable");
      }),
  );

  it.effect("keeps a cloud reservation unless agentd positively refused the offer", () =>
    Effect.gen(function* () {
      const runs: Array<ReadonlyArray<string>> = [];
      let ledger = cloudLedger();
      let offerSays = "error: runner unavailable";
      let brokenFind = false;
      let breakLedgerOnOffer = false;
      let brokenJoin = false;
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input.args);
        if (brokenFind && input.args[0] === "find")
          return Effect.succeed(output("ledger locked", 1));
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.14"));
          case "remote get-url":
            return Effect.succeed(output("https://github.com/acme/app.git"));
          case "session join":
            return Effect.succeed(brokenJoin ? output("ledger busy", 1) : output("{}"));
          case "handoff offer":
            if (input.args.includes("--help"))
              return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
            brokenFind = breakLedgerOnOffer;
            return Effect.succeed(output(offerSays, 1));
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const platform = yield* HostProcess.Platform;
      const input = {
        cwd: platform === "win32" ? "C:\\work\\app" : "/work/app",
        goal: "Fix the check",
        accept: [],
        check: "pnpm test",
        cloud: { modelAccess: "libraos", budget: "$5" },
      } as const;
      const keys = () =>
        runs
          .filter((args) => args.includes("--cloud") && !args.includes("--help"))
          .map((args) => args[args.indexOf("--idem") + 1]);

      // A runner error with no task on the ledger may still have reached the Job API.
      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ outcomeUnknown: true });
      // So may one whose ledger can't be read after it.
      breakLedgerOnOffer = true;
      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ outcomeUnknown: true });
      breakLedgerOnOffer = false;
      brokenFind = false;
      // A retry whose session join fails offers nothing and keeps the reservation too.
      brokenJoin = true;
      yield* Effect.flip(bridge.startTask(input));
      brokenJoin = false;
      expect(keys()).toHaveLength(2);
      offerSays = "error: 402: insufficient credit";
      expect((yield* Effect.flip(bridge.startTask(input))).message).toBe(
        "There is not enough LibraOS credit for this dollar cap.",
      );
      expect(new Set(keys()).size).toBe(1);
      // A refused retry says nothing of the earlier attempt: the next Start still reuses its key.
      yield* Effect.flip(bridge.startTask(input));
      expect(new Set(keys()).size).toBe(1);

      // A refusal never gives the key up, even for a reservation this Start made itself: a
      // different draft reuses it without asking, as does a Start after a failed session join.
      ledger = cloudLedger();
      runs.length = 0;
      yield* Effect.flip(bridge.startTask(input));
      const changed = yield* Effect.flip(
        bridge.startTask({ ...input, goal: "Update the changelog" }),
      );
      expect(changed).not.toHaveProperty("replaceSubmission");
      brokenJoin = true;
      yield* Effect.flip(bridge.startTask(input));
      brokenJoin = false;
      yield* Effect.flip(bridge.startTask(input));
      expect(keys()).toHaveLength(3);
      expect(new Set(keys()).size).toBe(1);

      ledger = cloudLedger();
      for (const reason of ["not_connected", "token_revoked", "no_push", "app_not_installed"]) {
        offerSays = `error: ${reason}: private Engine details. Nothing was held or submitted`;
        const refused = yield* Effect.flip(
          bridge.startTask({ ...input, goal: `Refused ${reason}` }),
        );
        expect(refused).toMatchObject({ cloudGitHubRefusal: reason });
        expect(refused.message).not.toContain("private Engine details");
        expect(refused).not.toHaveProperty("outcomeUnknown");
      }

      // A first Start whose session join fails offered nothing: a different draft just replaces it.
      ledger = cloudLedger();
      brokenJoin = true;
      yield* Effect.flip(bridge.startTask(input));
      brokenJoin = false;
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "After a failed join" })),
      ).not.toHaveProperty("replaceSubmission");

      // A refused draft retried after a top-up, whose answer is lost: the release of the refused
      // offer says nothing of the retry, so a different draft must ask before replacing it.
      ledger = cloudLedger();
      runs.length = 0;
      offerSays = "error: 402: insufficient credit";
      yield* Effect.flip(bridge.startTask(input));
      offerSays = "error: runner unavailable";
      expect(yield* Effect.flip(bridge.startTask(input))).toMatchObject({ outcomeUnknown: true });
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Retry aftermath" })),
      ).toMatchObject({ replaceSubmission: keys()[0] });
      expect(keys()).toHaveLength(2);
      // A release written late, by a server whose earlier offer was refused, doesn't apply either.
      ledger.pins.push({
        session: ledger.pins[0]!.session,
        text: releaseRecord(keys()[0]!, RESERVE_ATTEMPT),
      });
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Retry aftermath" })),
      ).toMatchObject({ replaceSubmission: keys()[0] });
      // A later attempt's refusal doesn't cover an earlier one still in flight: another server
      // pinned its attempt for the same draft and hasn't heard back.
      ledger = cloudLedger();
      runs.length = 0;
      offerSays = "error: 402: insufficient credit";
      yield* Effect.flip(bridge.startTask(input));
      ledger.pins.push({
        session: ledger.pins[0]!.session,
        text: attemptRecord(keys()[0]!, submissionFingerprint(input, "acme/app"), "other-server"),
      });
      yield* Effect.flip(bridge.startTask(input));
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Retry aftermath" })),
      ).toMatchObject({ replaceSubmission: keys()[0] });
      // Once that one is refused too, nothing is left open.
      ledger.pins.push({
        session: ledger.pins[0]!.session,
        text: releaseRecord(keys()[0]!, "other-server"),
      });
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Retry aftermath" })),
      ).not.toHaveProperty("replaceSubmission");
      // Two servers that reserved the same draft at once: one's refusal leaves the other's open.
      ledger = cloudLedger();
      runs.length = 0;
      offerSays = "error: 402: insufficient credit";
      yield* Effect.flip(bridge.startTask(input));
      const fingerprint = submissionFingerprint(input, "acme/app");
      ledger.pins.push({
        session: ledger.pins[0]!.session,
        text: reserveRecord(keys()[0]!, null, fingerprint, "other-server"),
      });
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Retry aftermath" })),
      ).toMatchObject({ replaceSubmission: keys()[0] });

      ledger = cloudLedger();
      runs.length = 0;
      yield* Effect.flip(bridge.startTask(input));
      yield* Effect.flip(bridge.startTask(input));
      yield* Effect.flip(bridge.startTask(input));
      offerSays = "error: runner unavailable";

      // After a refusal, a different draft whose outcome is lost is the one a third must replace.
      offerSays = "error: runner unavailable";
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Bump the version" })),
      ).toMatchObject({ outcomeUnknown: true });
      const third = yield* Effect.flip(bridge.startTask({ ...input, goal: "Tidy the README" }));
      expect(third).toMatchObject({ replaceSubmission: keys()[0] });
      expect(keys()).toHaveLength(4);
      // Its retry, and the replaced draft once confirmed, go under the same key without asking.
      yield* Effect.flip(bridge.startTask({ ...input, goal: "Bump the version" }));
      yield* Effect.flip(
        bridge.startTask({
          ...input,
          goal: "Tidy the README",
          cloud: { ...input.cloud, replaceSubmission: keys()[0]! },
        }),
      );
      expect(
        yield* Effect.flip(bridge.startTask({ ...input, goal: "Bump the version" })),
      ).toMatchObject({ replaceSubmission: keys()[0] });
      expect(keys()).toHaveLength(6);
      expect(new Set(keys()).size).toBe(1);
    }),
  );

  it.effect("keeps one cloud key while another server shares the ledger", () =>
    Effect.gen(function* () {
      const ledger = cloudLedger();
      const offers: Array<string> = [];
      const secondOffering = yield* Deferred.make<void>();
      const secondMayFinish = yield* Deferred.make<void>();
      const platform = yield* HostProcess.Platform;
      const input = {
        cwd: platform === "win32" ? "C:\\work\\app" : "/work/app",
        goal: "Fix the check",
        accept: [],
        check: "pnpm test",
        cloud: { modelAccess: "libraos", budget: "$5" },
      } as const;
      const server = (
        offer: (args: ReadonlyArray<string>) => Effect.Effect<ProcessRunner.ProcessRunOutput>,
      ) =>
        makeBridge({ AGENTD_BIN: process.execPath }, (run) => {
          const recorded = ledger.answer(run.args);
          if (recorded !== null) return Effect.succeed(recorded);
          switch (run.args.slice(0, 2).join(" ")) {
            case "version":
              return Effect.succeed(output("agentd v0.1.14"));
            case "remote get-url":
              return Effect.succeed(output("https://github.com/acme/app.git"));
            case "session join":
              return Effect.succeed(output("{}"));
            case "handoff offer":
              if (run.args.includes("--help"))
                return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
              offers.push(run.args[run.args.indexOf("--idem") + 1]!);
              return offer(run.args);
            default:
              return Effect.die(`unexpected agentd ${run.args.join(" ")}`);
          }
        });
      // The second server's offer reaches agentd and is slow to answer; it makes a task.
      const other = yield* server((args) =>
        Deferred.succeed(secondOffering, undefined).pipe(
          Effect.andThen(Deferred.await(secondMayFinish)),
          Effect.andThen(
            Effect.sync(() => {
              ledger.record(args, "hof-aabbcc", "queued");
              return output('{"handoff":"hof-aabbcc","cloud":{"state":"queued"}}');
            }),
          ),
        ),
      );
      type Start = ReturnType<typeof other.startTask>;
      let second: Fiber.Fiber<Effect.Success<Start>, Effect.Error<Start>> | undefined;
      // The first is refused before a task; the second picks up its reservation in that window.
      const first = yield* server(() =>
        Effect.gen(function* () {
          if (second === undefined) {
            second = yield* Effect.forkChild(other.startTask(input));
            yield* Deferred.await(secondOffering);
          }
          return output("error: 402: insufficient credit", 1);
        }),
      );
      yield* Effect.flip(first.startTask(input));
      // The next Start on the first server may not offer under a fresh key.
      yield* Effect.flip(first.startTask(input));
      yield* Deferred.succeed(secondMayFinish, undefined);
      yield* Fiber.join(second!);
      expect(offers).toHaveLength(3);
      expect(new Set(offers).size).toBe(1);
    }),
  );

  it.effect("names cloud refusals in one line, and reads GitHub origins in every form", () =>
    Effect.gen(function* () {
      let origin = "";
      let refusal = "";
      const ledger = cloudLedger();
      const offers: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const recorded = ledger.answer(input.args);
        if (recorded !== null) return Effect.succeed(recorded);
        switch (input.args.slice(0, 2).join(" ")) {
          case "version":
            return Effect.succeed(output("agentd v0.1.14"));
          case "help cloud":
            return Effect.succeed(output("usage: agentd cloud sync | balance"));
          case "remote get-url":
            return origin === "timeout"
              ? Effect.fail(
                  new ProcessRunner.ProcessTimeoutError({
                    command: "git",
                    argumentCount: 4,
                    timeoutMs: 5000,
                  }),
                )
              : origin.startsWith("exit ")
                ? Effect.succeed({
                    ...output("", Number(origin.slice(5, 8))),
                    stderr: origin.slice(9),
                  })
                : Effect.succeed(output(`${origin}\n`));
          case "session join":
            return Effect.succeed(output("{}"));
          case "handoff offer":
            if (input.args.includes("--help"))
              return Effect.succeed(output("usage: agentd handoff offer [--cloud]"));
            offers.push(input.args);
            return Effect.succeed(output(`error: ${refusal}`, 1));
          default:
            return Effect.die(`unexpected agentd ${input.args.join(" ")}`);
        }
      });
      const platform = yield* HostProcess.Platform;
      const cwd = platform === "win32" ? "C:\\work\\app" : "/work/app";
      for (const [form, project] of [
        ["https://github.com/Acme/App.git", "acme/app"],
        ["https://www.github.com/acme/app/", "acme/app"],
        ["https://ci-bot@github.com/acme/app", "acme/app"],
        ["git+ssh://git@github.com/acme/app.git", "acme/app"],
        ["ssh://git@github.com:22/acme/app.git", "acme/app"],
        ["ssh://git@ssh.github.com:443/acme/app.git", "acme/app"],
        ["git@github.com:acme/task-sk-0123456789abcdef.git", "acme/task-sk-0123456789abcdef"],
        ["git@github.com:acme/app.js", "acme/app.js"],
        ["https://github.com/acme/..", null],
        ["https://github.example.com/acme/app.git", null],
        ["git@gitlab.com:acme/app.git", null],
        ["https://github.com/acme", null],
      ] as const) {
        origin = form;
        expect((yield* bridge.cloudSetup({ cwd, includeBalance: false })).project, form).toBe(
          project,
        );
      }
      // git not answering, or failing to read the checkout, is not "no GitHub origin": the app
      // must retry, never run it here.
      for (const unknown of [
        "timeout",
        "exit 128 fatal: unable to access '.git/config': Permission denied",
      ]) {
        origin = unknown;
        expect(yield* bridge.cloudSetup({ cwd, includeBalance: false }), unknown).toMatchObject({
          project: null,
          checkoutUnknown: true,
        });
      }
      for (const missing of [
        "exit 002 error: No such remote 'origin'",
        "exit 128 fatal: not a git repository (or any of the parent directories): .git",
      ]) {
        origin = missing;
        const setup = yield* bridge.cloudSetup({ cwd, includeBalance: false });
        expect(setup.project, missing).toBeNull();
        expect(setup.checkoutUnknown, missing).not.toBe(true);
      }

      origin = "git@github.com:acme/app.git";
      const path = yield* Effect.provide(Path.Path, NodeServices.layer);
      const keyFile = path.join(cwd, "risk-assessment-keys", "byok", "cloud-key", "openai.txt");
      const input = {
        cwd,
        goal: "Fix the check",
        accept: [],
        check: null,
        cloud: { modelAccess: "byok", budget: "$5", openaiKeyFile: keyFile },
      } as const;
      for (const [said, reason] of [
        [
          "the GitHub App is not installed on acme/app: the repository's owner installs it once",
          "The repository owner must install the Cloud Workers GitHub App on this repository.",
        ],
        [
          `cloud.openai_key_file ${keyFile} can be read or written by others (mode 644)`,
          `${keyFile} can be read by other users. Run chmod 600 ${keyFile}, then try again.`,
        ],
        [
          "--model-access subscription is not offered through an agentd server",
          "Submit cloud tasks from a local LibraOS Engine session, not through a team server.",
        ],
        [
          "the Claude subscription is not enabled for this account",
          "Running on your Claude subscription isn’t available yet. Use LibraOS or your API key.",
        ],
        ["402: insufficient credit", "There is not enough LibraOS credit for this dollar cap."],
        [
          "set [cloud] url first",
          "Cloud Workers aren’t set up. Check the cloud configuration and account key file.",
        ],
      ] as const) {
        refusal = said;
        expect((yield* Effect.flip(bridge.startTask(input))).message, said).toBe(reason);
      }
      expect(offers.every((args) => args.includes(keyFile))).toBe(true);
      // Each refusal made no task: the next Start reuses its key without asking.
      expect(new Set(offers.map((args) => args[args.indexOf("--idem") + 1])).size).toBe(1);
      refusal = `cloud.openai_key_file ${keyFile} can be read or written by others (mode 644)`;
      const other = { ...input, goal: "Update the changelog" };
      const shared = yield* Effect.flip(bridge.startTask(other));
      expect(shared).toMatchObject({ privateFile: keyFile });
      expect(shared).not.toHaveProperty("replaceSubmission");
    }),
  );

  it.effect("sends the joinTeam ticket on stdin, never in the arguments", () =>
    Effect.gen(function* () {
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        return Effect.succeed(output("joined\n"));
      });
      const ticket = "adt_0123456789abcdefXYZ";
      yield* bridge.joinTeam({ server: "https://agentd.example/team/", ticket: ` ${ticket} ` });
      expect(runs.map((run) => [run.args, run.stdin])).toEqual([
        [
          ["connect", "--server", "https://agentd.example/team", "--ticket-file", "-"],
          `${ticket}\n`,
        ],
      ]);
    }),
  );

  it.effect("makes a backup to the device's public key and keeps only the newest", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped();
      const older = "agentd-backup-20261120T080000Z-00000000.age";
      yield* fs.writeFileString(`${dir}/${older}`, "old");
      yield* fs.writeFileString(`${dir}/keep.txt`, "not ours");
      const runs: Array<ProcessRunner.ProcessRunInput> = [];
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        runs.push(input);
        return Effect.succeed(
          output(
            JSON.stringify({
              path: input.args[3],
              size: 2048,
              sha256: "a".repeat(64),
              created: "2026-11-21T10:15:00Z",
              names: ["ledger.db"],
            }),
          ),
        );
      });
      const recipient = `age1${"q".repeat(58)}`;
      const made = yield* bridge.backupCreate({ recipient }, dir);
      expect(made).toEqual({
        fileName: expect.stringMatching(/^agentd-backup-\d{8}T\d{6}Z-[0-9a-f]{8}\.age$/),
        bytes: 2048,
        sha256: "a".repeat(64),
        created: "2026-11-21T10:15:00Z",
      });
      expect(runs.map((run) => [run.args, run.stdin])).toEqual([
        [
          ["backup", "create", "-o", `${dir}/${made.fileName}`, "--recipient", recipient, "--json"],
          undefined,
        ],
      ]);
      expect([...(yield* fs.readDirectory(dir))].sort()).toEqual(["keep.txt"]);

      // A recipient that is not an age public key, such as a private key, reaches no agentd.
      for (const bad of [
        `AGE-SECRET-KEY-1${"Q".repeat(58)}`,
        `-${recipient}`,
        `age1${"b".repeat(58)}`,
      ]) {
        const refused = yield* Effect.flip(bridge.backupCreate({ recipient: bad }, dir));
        expect(refused).toMatchObject({ message: "not an age public key (age1...)" });
      }
      expect(runs).toHaveLength(1);

      // A failed backup removes no earlier one.
      const failing = yield* makeBridge({ AGENTD_BIN: process.execPath }, () =>
        Effect.succeed(output("", 1)),
      );
      yield* fs.writeFileString(`${dir}/${older}`, "old");
      yield* Effect.flip(failing.backupCreate({ recipient }, dir));
      expect([...(yield* fs.readDirectory(dir))].sort()).toEqual([older, "keep.txt"]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("combines issue and repository holdings without naming the user or finished work", () =>
    Effect.gen(function* () {
      const cwd = "C:\\work\\app";
      const issue = "acme/app#42";
      const bob = { user: "Bob", via: "server", handoff: "hof-abcd42" };
      const file = { ...bob, resource: "repo:github.com/acme/app#src/login.ts" };
      const results = new Map([
        [cwd, { resource: "tree:github.com/acme/app@feature", holders: [] }],
        [
          issue,
          {
            holders: [
              { ...bob, resource: issue, activity: "Fix login", state: "claimed" },
              file,
              { user: "Les", via: "server", resource: issue, handoff: "hof-abcd43" },
              { user: "Tess", resource: issue, handoff: "hof-abcd44", state: "done" },
            ],
          },
        ],
        [
          "acme/app",
          {
            holders: [
              { user: "work-account", resource: "tree:github.com/acme/app@elsewhere" },
              { ...bob, path: "/work/app", resource: "tree:github.com/acme/app@elsewhere" },
            ],
          },
        ],
        [
          "repo:github.com/acme/app#",
          {
            holders: [file, { user: "Ari", resource: "repo:github.com/acme/app#README.md" }],
          },
        ],
      ]);
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath, AGENTD_USER: "work-account" },
        ({ args }) => {
          if (args[0] === "doctor") return Effect.succeed(output(DOCTOR_JSON, 1));
          const answer = args[0] === "who" && results.get(args[1]!);
          return answer
            ? Effect.succeed(output(JSON.stringify({ ...answer, server: "https://team.example" })))
            : Effect.die(`unexpected agentd ${args.join(" ")}`);
        },
      );

      expect(yield* bridge.taskOthers({ cwd, issue })).toEqual([
        {
          person: "Bob",
          work: "hof-abcd42",
          activity: "Fix login",
          paths: ["src/login.ts", "/work/app"],
        },
        { person: "Ari", work: null, activity: null, paths: ["README.md"] },
      ]);
    }),
  );

  it.effect("does not ask who when the environment is off a team", () =>
    Effect.gen(function* () {
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, ({ args }) =>
        args[0] === "doctor"
          ? Effect.succeed(
              output(
                '{"checks":[{"id":"server","status":"pass","detail":"not joined to an agentd server: local mode"}]}',
              ),
            )
          : Effect.die(`unexpected agentd ${args.join(" ")}`),
      );

      expect(yield* bridge.taskOthers({ cwd: "/repo", issue: null })).toEqual([]);
    }),
  );

  it.effect.each(["error", "server_note", "slow"] as const)(
    "discards partial overlap answers when a who lookup returns %s",
    (failure) =>
      Effect.gen(function* () {
        const issueStarted = yield* Deferred.make<void>();
        const bridge = yield* makeBridge(
          { AGENTD_BIN: process.execPath, AGENTD_USER: "work-account" },
          ({ args }) => {
            if (args[0] === "doctor") return Effect.succeed(output(DOCTOR_JSON, 1));
            if (args[0] === "who" && args[1] === "/repo") {
              return Effect.succeed(
                output(
                  '{"server":"https://team.example","holders":[{"user":"Bob","path":"/repo"}]}',
                ),
              );
            }
            if (args[0] === "who" && args[1] === "acme/app#42") {
              switch (failure) {
                case "error":
                  return Effect.succeed(output("lookup failed", 1));
                case "server_note":
                  return Effect.succeed(
                    output(
                      '{"server":"https://team.example","server_note":"lookup failed","holders":[]}',
                    ),
                  );
                case "slow":
                  return Deferred.succeed(issueStarted, undefined).pipe(
                    Effect.andThen(Effect.never),
                  );
              }
            }
            return Effect.die(`unexpected agentd ${args.join(" ")}`);
          },
        );

        const result = yield* bridge
          .taskOthers({ cwd: "/repo", issue: "acme/app#42" })
          .pipe(Effect.forkScoped);
        if (failure === "slow") {
          yield* Deferred.await(issueStarted);
          yield* TestClock.adjust("3 seconds");
        }
        expect(yield* Fiber.join(result)).toEqual([]);
      }),
  );

  it.effect("reads the estimate for the draft's size and suggests a check from the project", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped();
      const runs: Array<ReadonlyArray<string>> = [];
      let estimate = output('{"high":4.98,"low":1.78,"median":3.11,"n":846,"type":"small"}');
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, ({ args }) => {
        runs.push(args);
        return args[1] === "estimate" ? Effect.succeed(estimate) : Effect.die("unexpected");
      });

      expect(yield* bridge.taskDefaults({ cwd, size: "small" })).toEqual({
        estimate: { type: "small", low: 1.78, median: 3.11, high: 4.98, jobs: 846 },
        check: null,
      });
      yield* fs.writeFileString(path.join(cwd, "go.mod"), "module example.com/x\n");
      yield* fs.writeFileString(path.join(cwd, "package.json"), '{"scripts":{"test":"vitest"}}');
      yield* fs.writeFileString(path.join(cwd, "pnpm-lock.yaml"), "");
      estimate = output("agentd: no ledger", 1);
      expect(yield* bridge.taskDefaults({ cwd, size: "" })).toEqual({
        estimate: null,
        check: "pnpm test",
      });
      expect(runs).toEqual([
        ["handoff", "estimate", "--type", "small", "--json"],
        ["handoff", "estimate", "--type", "implement", "--json"],
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.live("reads the Git identity in the task's folder and sets it globally", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const repo = path.join(home, "repo");
      yield* fs.makeDirectory(repo);
      const real = yield* ProcessRunner.make();
      // Real git, with its global config in the temporary home instead of this user's.
      const gitEnv = {
        GIT_CONFIG_GLOBAL: path.join(home, "gitconfig"),
        GIT_CONFIG_NOSYSTEM: "1",
        HOME: home,
      };
      yield* real.run({ command: "git", args: ["init", "--quiet", repo], env: gitEnv });
      const runs: Array<{ args: ReadonlyArray<string>; cwd: string | undefined }> = [];
      const bridge = yield* makeBridge({ PATH: "" }, (input) => {
        runs.push({ args: input.args, cwd: input.cwd });
        return real.run({ ...input, env: gitEnv });
      });

      expect(yield* bridge.gitIdentity({ cwd: repo })).toEqual({ name: "", email: "" });
      yield* bridge.setGitIdentity({ name: " Ada Lovelace ", email: "ada@example.com" });
      expect(yield* bridge.gitIdentity({ cwd: repo })).toEqual({
        name: "Ada Lovelace",
        email: "ada@example.com",
      });
      expect(yield* fs.readFileString(gitEnv.GIT_CONFIG_GLOBAL)).toContain("name = Ada Lovelace");
      expect(runs).toEqual([
        { args: ["config", "--get", "user.name"], cwd: repo },
        { args: ["config", "--get", "user.email"], cwd: repo },
        { args: ["config", "--global", "--", "user.name", "Ada Lovelace"], cwd: undefined },
        { args: ["config", "--global", "--", "user.email", "ada@example.com"], cwd: undefined },
        { args: ["config", "--get", "user.name"], cwd: repo },
        { args: ["config", "--get", "user.email"], cwd: repo },
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("AgentdBridge cloud-first routing", () => {
  const ROUTING_HELP =
    "usage: agentd handoff offer [--cloud] [--where auto|local|cloud] [--push] [--goal G]";
  const routedInput = {
    goal: "Fix export",
    accept: [],
    check: "pnpm test",
    worker: "codex",
    budget: "60m",
    cwd: "/work/app",
    issue: null,
    where: "auto",
  } as const;

  const engine =
    (
      calls: Array<ReadonlyArray<string>>,
      answers: {
        readonly help?: string;
        readonly newHelp?: string;
        readonly routed?: ProcessRunner.ProcessRunOutput;
      },
    ) =>
    (input: ProcessRunner.ProcessRunInput) => {
      calls.push(input.args);
      const line = input.args.join(" ");
      if (line === "version") return Effect.succeed(output("agentd v0.1.30"));
      if (line === "handoff offer --help")
        return Effect.succeed(output(answers.help ?? ROUTING_HELP));
      if (line === "new --help")
        return Effect.succeed(output(answers.newHelp ?? "usage: agentd new [GOAL] [--idem KEY]"));
      if (line === "help cloud") return Effect.succeed(output("usage: agentd cloud balance"));
      if (input.args[0] === "new" && !input.args.includes("--no-start"))
        return Effect.succeed(answers.routed ?? output("{}"));
      if (input.args[0] === "new")
        return Effect.succeed(output(JSON.stringify({ handoff: "hof-777aaa" })));
      if (line === "handoff dispatch hof-777aaa --tool codex")
        return Effect.succeed(output("started"));
      return Effect.die(`unexpected Engine call ${line}`);
    };

  it.effect("lets Engine place an automatic task, pushing first when asked", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, {
          routed: output(
            JSON.stringify({
              handoff: "hof-555bbb",
              state: "claimed",
              to: "cloud",
              placement: "cloud",
              where: "auto",
              started: true,
              cloud: { state: "submitting" },
            }),
          ),
        }),
      );
      const input = yield* decodeStartTask({ ...routedInput, push: true });
      expect(yield* bridge.startTask(input)).toEqual({
        id: "hof-555bbb",
        started: true,
        note: null,
        placement: "cloud",
      });
      const routed = calls.find((args) => args[0] === "new");
      expect(routed).toEqual([
        "new",
        "Fix export",
        "--verify",
        "pnpm test",
        "--worker",
        "codex",
        "--budget",
        "60m",
        "--cwd",
        "/work/app",
        "--push",
      ]);
      // The account's setting decides: no --where is sent, and no --no-start that skips routing.
      expect(routed).not.toContain("--where");
      expect((yield* bridge.cloudSetup({ cwd: null, includeBalance: false })).routing).toBe(true);
    }),
  );

  it.effect("names a missing provider binding when Engine cancels an automatic task", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const refusal =
        "error: the worker did not start, so handoff hof-555ddd was cancelled (agentd handoff show hof-555ddd has its text): provider gateway for a codex worker needs dispatch.codex_base_url, which is not set: bind it in Settings > Worker providers";
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, { routed: { ...output("", 1), stderr: refusal } }),
      );
      const failure = yield* Effect.flip(bridge.startTask(yield* decodeStartTask(routedInput)));
      expect(failure).toMatchObject({
        message: refusal,
        providerRefusal: { tool: "codex", problem: "unbound" },
      });
    }),
  );

  it.effect("sends Start's key so a retry after a lost answer makes no second task", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, {
          routed: output(JSON.stringify({ handoff: "hof-555bbb", started: true, replayed: true })),
        }),
      );
      const input = yield* decodeStartTask({ ...routedInput, idem: "next-a1" });
      expect(yield* bridge.startTask(input)).toMatchObject({ id: "hof-555bbb", started: true });
      expect(calls.find((args) => args[0] === "new" && args[1] !== "--help")?.slice(-2)).toEqual([
        "--idem",
        "next-a1",
      ]);
    }),
  );

  it.effect("leaves the key out for an Engine whose new doesn't take it", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, {
          newHelp: "usage: agentd new [GOAL] [--where auto|local] [--push]",
          routed: output(JSON.stringify({ handoff: "hof-555bbb", started: true })),
        }),
      );
      const input = yield* decodeStartTask({ ...routedInput, idem: "next-a1" });
      expect(yield* bridge.startTask(input)).toMatchObject({ id: "hof-555bbb" });
      expect(calls.find((args) => args[0] === "new" && args[1] !== "--help")).not.toContain(
        "--idem",
      );
    }),
  );

  it.effect("starts nothing when Engine doesn't say whether new takes the key", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, { newHelp: "" }),
      );
      const input = yield* decodeStartTask({ ...routedInput, idem: "next-a1" });
      yield* Effect.flip(bridge.startTask(input));
      expect(calls.filter((args) => args[0] === "new" && args[1] !== "--help")).toEqual([]);
    }),
  );

  it.effect("reports a task Engine kept on this machine with its reason", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, {
          routed: output(
            JSON.stringify({
              handoff: "hof-555ccc",
              started: true,
              placement: "local",
              route_reason: "allowance_exhausted",
              route_note: "Runs on this machine: the plan's Cloud Workers allowance is used up.",
            }),
          ),
        }),
      );
      expect(yield* bridge.startTask(yield* decodeStartTask(routedInput))).toEqual({
        id: "hof-555ccc",
        started: true,
        note: null,
        placement: "local",
        routeReason: "allowance_exhausted",
      });
    }),
  );

  it.effect("reads Run tasks on as Console tells Engine for its own Cloud Workers key", () =>
    Effect.gen(function* () {
      let balance = JSON.stringify({
        available_usd: "4.00",
        route: { setting: " Auto ", eligible: true, funding: "plan" },
      });
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        const line = input.args.join(" ");
        if (line === "version") return Effect.succeed(output("agentd v0.1.30"));
        if (line === "handoff offer --help") return Effect.succeed(output(ROUTING_HELP));
        if (line === "help cloud") return Effect.succeed(output("usage: agentd cloud balance"));
        if (line === "cloud balance --json") return Effect.succeed(output(balance));
        if (line === "config get cloud.model_access --json")
          return Effect.succeed(output('"console"'));
        return Effect.die(`unexpected Engine call ${line}`);
      });
      const read = () => bridge.cloudSetup({ cwd: null, includeBalance: true });
      expect(yield* read()).toMatchObject({ balanceUsd: 4, routeSetting: "auto" });
      balance = JSON.stringify({ available_usd: "4.00", route: { setting: "local" } });
      expect((yield* read()).routeSetting).toBe("local");
      // A Console from before routing sends no route block; nothing else reads as a setting.
      for (const route of [undefined, null, "auto", { setting: "cloud" }]) {
        balance = JSON.stringify({ available_usd: "4.00", route });
        expect((yield* read()).routeSetting).toBeNull();
      }
      expect(yield* bridge.cloudSetup({ cwd: null, includeBalance: false })).not.toHaveProperty(
        "routeSetting",
      );
    }),
  );

  it.effect("refuses an automatic task on an Engine without --where, offering nothing", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const bridge = yield* makeBridge(
        { AGENTD_BIN: process.execPath },
        engine(calls, { help: "usage: agentd handoff offer [--cloud] [--goal G]" }),
      );
      expect(
        yield* Effect.flip(bridge.startTask(yield* decodeStartTask(routedInput))),
      ).toMatchObject({ message: expect.stringContaining("can’t choose where a task runs") });
      expect(calls.some((args) => args[0] === "new")).toBe(false);
      expect((yield* bridge.cloudSetup({ cwd: null, includeBalance: false })).routing).toBe(
        undefined,
      );
    }),
  );

  it.effect(
    "starts a local task the usual way when Engine's dispatch found the directory held",
    () =>
      Effect.gen(function* () {
        const calls: Array<ReadonlyArray<string>> = [];
        const bridge = yield* makeBridge(
          { AGENTD_BIN: process.execPath },
          engine(calls, {
            routed: {
              ...output("", 1),
              stderr:
                "the worker did not start, so handoff hof-555ddd was cancelled (agentd handoff show hof-555ddd has its text): dispatch refused: /work/app already has handoff hof-0a1b2c3d4e, claimed by session codex-615065aa16; wait for it, use another worktree or issue, or override with --force",
            },
          }),
        );
        const started = yield* bridge.startTask(yield* decodeStartTask(routedInput));
        expect(started).toMatchObject({ id: "hof-777aaa", started: true });
        expect(calls.filter((args) => args[0] === "new")).toHaveLength(2);
        expect(calls.at(-1)).toEqual(["handoff", "dispatch", "hof-777aaa", "--tool", "codex"]);
      }),
  );

  it.effect("continues an automatic cloud task on this machine from its checkout", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      let answer: object = { handoff: "hof-555fff", placement: "local", continues: "hof-555eee" };
      const bridge = yield* makeBridge({ AGENTD_BIN: process.execPath }, (input) => {
        calls.push(input.args);
        const line = input.args.join(" ");
        if (line === "handoff show hof-555eee --json")
          return Effect.succeed(
            output(JSON.stringify({ id: "hof-555eee", state: "done", origin: { dir: null } })),
          );
        if (line === "handoff continue hof-555eee --where local --session agentd-new --json")
          return Effect.succeed(output(JSON.stringify(answer)));
        return Effect.die(`unexpected Engine call ${line}`);
      });
      // A receipt naming only the new task is an offer, never a start the app can report.
      expect(yield* bridge.continueTask({ id: "hof-555eee" })).toMatchObject({
        id: "hof-555fff",
        started: false,
        note: expect.stringContaining("didn’t say its worker started"),
        placement: "local",
      });
      answer = { handoff: "hof-555fff", state: "offered", existing: true, continues: "hof-555eee" };
      expect(yield* bridge.continueTask({ id: "hof-555eee" })).toMatchObject({
        started: false,
        note: expect.stringContaining("already continues"),
      });
      answer = { handoff: "hof-555fff", placement: "local", started: true };
      expect(yield* bridge.continueTask({ id: "hof-555eee" })).toEqual({
        id: "hof-555fff",
        started: true,
        note: null,
        placement: "local",
      });
    }),
  );
});
