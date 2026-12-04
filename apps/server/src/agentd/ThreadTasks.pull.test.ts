// @effect-diagnostics nodeBuiltinImport:off -- Builds real git repositories, as Pull to local runs git.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { AgentdTask } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import * as ThreadTasks from "./ThreadTasks.ts";

const TASK = "hof-aabbccddee";
const BRANCH = `agentd/${TASK}`;

function runGit(cwd: string, ...args: string[]): string {
  return NodeChildProcess.execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" }).trim();
}

function identify(cwd: string) {
  runGit(cwd, "config", "user.email", "pull@example.com");
  runGit(cwd, "config", "user.name", "Pull");
  runGit(cwd, "config", "commit.gpgsign", "false");
}

// A hosted repository whose task branch starts tracking a path the checkout's .gitignore ignores,
// and a clone of it holding the person's own copy of that ignored file.
function repository(options: { readonly localCommit: boolean; readonly workerTracks: string }) {
  const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-thread-pull-"));
  const hosted = NodePath.join(work, "origin");
  const checkout = NodePath.join(work, "checkout");
  NodeFS.mkdirSync(hosted);
  runGit(hosted, "init", "-q");
  identify(hosted);
  runGit(hosted, "symbolic-ref", "HEAD", "refs/heads/main");
  NodeFS.writeFileSync(NodePath.join(hosted, ".gitignore"), "config.local\n.secrets/\n");
  NodeFS.writeFileSync(NodePath.join(hosted, "README.md"), "base\n");
  runGit(hosted, "add", ".gitignore", "README.md");
  runGit(hosted, "commit", "-qm", "Base");
  runGit(work, "clone", "-q", hosted, checkout);
  identify(checkout);
  runGit(hosted, "checkout", "-qb", BRANCH);
  NodeFS.mkdirSync(NodePath.dirname(NodePath.join(hosted, options.workerTracks)), {
    recursive: true,
  });
  NodeFS.writeFileSync(NodePath.join(hosted, options.workerTracks), "worker sample\n");
  runGit(hosted, "add", "-f", options.workerTracks);
  runGit(hosted, "commit", "-qm", "Worker result");
  runGit(hosted, "checkout", "-q", "main");
  NodeFS.writeFileSync(NodePath.join(checkout, "config.local"), "my secret config\n");
  NodeFS.mkdirSync(NodePath.join(checkout, ".secrets"));
  NodeFS.writeFileSync(NodePath.join(checkout, ".secrets", "key"), "my key\n");
  if (options.localCommit) {
    NodeFS.writeFileSync(NodePath.join(checkout, "LOCAL.md"), "local work\n");
    runGit(checkout, "add", "LOCAL.md");
    runGit(checkout, "commit", "-qm", "Local work");
  }
  return {
    checkout,
    head: () => runGit(checkout, "rev-parse", "HEAD"),
    read: (file: string) => NodeFS.readFileSync(NodePath.join(checkout, file), "utf8"),
    [Symbol.dispose]: () => NodeFS.rmSync(work, { recursive: true, force: true }),
  };
}

const task: AgentdTask = {
  id: TASK,
  title: "Add a config sample",
  goal: "Add a config sample",
  state: "done",
  workerState: null,
  workerTool: "claude",
  runsOn: "cloud",
  accept: [],
  check: null,
  verdict: null,
  costUsd: null,
  costEstimate: false,
  budget: null,
  budgetState: null,
  branch: BRANCH,
  note: null,
  project: null,
  hasLog: false,
  started: null,
  created: null,
  queuedSince: null,
  startFolder: null,
  updated: null,
};

const layer = ThreadTasks.layer.pipe(
  Layer.provide(Layer.mock(AgentdBridge)({ task: () => Effect.succeed(task) })),
  Layer.provide(Layer.mock(Orchestrator.OrchestratorV2)({})),
  Layer.provide(Layer.mock(ProjectionStore.ProjectionStoreV2)({})),
  Layer.provide(Layer.mock(ProjectStore.ProjectStoreV2)({})),
  Layer.provide(ProcessRunner.layer),
  Layer.provide(Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agentd-pull-" }))),
  Layer.provide(NodeServices.layer),
);

const pull = (cwd: string) =>
  Effect.gen(function* () {
    const tasks = yield* ThreadTasks.ThreadTasks;
    return yield* tasks.pullBranch({ id: TASK, cwd, overUncommitted: false });
  });

describe("Pull to local", () => {
  it.live("brings in a branch and leaves the person's ignored files alone", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: true, workerTracks: "SAMPLE.md" });
      const result = yield* pull(repo.checkout);
      expect(result).toEqual({ outcome: "merged", branch: BRANCH });
      expect(repo.read("SAMPLE.md")).toBe("worker sample\n");
      expect(repo.read("config.local")).toBe("my secret config\n");
      expect(repo.read(".secrets/key")).toBe("my key\n");
    }).pipe(Effect.provide(layer)),
  );

  it.live("does not fast-forward over a file the checkout ignores", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: false, workerTracks: "config.local" });
      const before = repo.head();
      const result = yield* pull(repo.checkout);
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH });
      expect(repo.read("config.local")).toBe("my secret config\n");
      expect(repo.head()).toBe(before);
    }).pipe(Effect.provide(layer)),
  );

  it.live("does not merge over a file the checkout ignores", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: true, workerTracks: "config.local" });
      const before = repo.head();
      const result = yield* pull(repo.checkout);
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH });
      expect(repo.read("config.local")).toBe("my secret config\n");
      expect(repo.head()).toBe(before);
    }).pipe(Effect.provide(layer)),
  );

  it.live("does not merge into a folder the checkout ignores", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: true, workerTracks: ".secrets/key" });
      const before = repo.head();
      const result = yield* pull(repo.checkout);
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH });
      expect(repo.read(".secrets/key")).toBe("my key\n");
      expect(repo.head()).toBe(before);
    }).pipe(Effect.provide(layer)),
  );

  it.live("protects root-level ignored work when a Code project opens a subdirectory", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: true, workerTracks: "config.local" });
      const subproject = NodePath.join(repo.checkout, "packages", "web");
      NodeFS.mkdirSync(subproject, { recursive: true });
      const before = repo.head();
      const result = yield* pull(subproject);
      expect({
        outcome: result.outcome,
        ignoredFile: repo.read("config.local"),
        head: repo.head(),
      }).toEqual({
        outcome: "conflict",
        ignoredFile: "my secret config\n",
        head: before,
      });
    }).pipe(Effect.provide(layer)),
  );

  it.live("brings in a branch when a Code project opens a subdirectory", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: true, workerTracks: "SAMPLE.md" });
      const subproject = NodePath.join(repo.checkout, "packages", "web");
      NodeFS.mkdirSync(subproject, { recursive: true });
      const result = yield* pull(subproject);
      expect(result).toEqual({ outcome: "merged", branch: BRANCH });
      expect(repo.read("SAMPLE.md")).toBe("worker sample\n");
      expect(repo.read("config.local")).toBe("my secret config\n");
    }).pipe(Effect.provide(layer)),
  );

  it.live("says a folder outside any Git checkout is not one", () =>
    Effect.gen(function* () {
      const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-thread-pull-"));
      try {
        const error = yield* Effect.flip(pull(folder));
        expect(error.message).toBe("This folder is not a Git checkout.");
      } finally {
        NodeFS.rmSync(folder, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(layer)),
  );
});
