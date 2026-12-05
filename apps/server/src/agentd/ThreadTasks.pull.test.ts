// @effect-diagnostics nodeBuiltinImport:off -- Builds real git repositories, as Pull to local runs git.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { AgentdTask } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";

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

const gitFailed = (stderr: string, code: number) =>
  Effect.succeed({
    stdout: "",
    stderr,
    code: code as never,
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
  });

// Git before 3-way apply into an index alone: it refuses --3way with --cached.
const legacyGit = Layer.effect(
  ProcessRunner.ProcessRunner,
  Effect.gen(function* () {
    const runner = yield* ProcessRunner.make();
    return ProcessRunner.ProcessRunner.of({
      run: (input) =>
        input.args.includes("--3way") && input.args.includes("--cached")
          ? gitFailed("error: --cached and --3way cannot be used together.\n", 128)
          : runner.run(input),
    });
  }),
);

// Runs `act` just before Git hashes the files the job's changes replace ("verify"), or before it
// stages the job's files, the last step before they are written ("write").
const aroundGit = (when: "verify" | "write", act: () => void) =>
  Layer.effect(
    ProcessRunner.ProcessRunner,
    Effect.gen(function* () {
      const runner = yield* ProcessRunner.make();
      let done = false;
      return ProcessRunner.ProcessRunner.of({
        run: (input) => {
          const at =
            when === "verify"
              ? input.args[0] === "hash-object" && input.args.includes("--stdin-paths")
              : input.args[0] === "checkout-index" &&
                input.args.some((arg) => arg.startsWith("--prefix="));
          if (done || !at) return runner.run(input);
          done = true;
          act();
          return runner.run(input);
        },
      });
    }),
  ).pipe(Layer.provide(NodeServices.layer));

// The pull's file system, with its renames into a checkout file named `name` passed to `into`.
const renamingInto = (
  name: string,
  into: (
    rename: Effect.Effect<void, PlatformError.PlatformError>,
    to: string,
  ) => Effect.Effect<void, PlatformError.PlatformError>,
) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      return FileSystem.FileSystem.of({
        ...fs,
        rename: (from, to) =>
          NodePath.basename(to) === name ? into(fs.rename(from, to), to) : fs.rename(from, to),
      });
    }),
  ).pipe(Layer.provide(NodeServices.layer));

const renameFailed = (to: string) =>
  Effect.fail(
    PlatformError.systemError({
      _tag: "PermissionDenied",
      module: "FileSystem",
      method: "rename",
      description: "denied by the test",
      pathOrDescriptor: to,
    }),
  );

const layerFor = (
  read: AgentdTask,
  git = ProcessRunner.layer,
  files: Layer.Layer<FileSystem.FileSystem> = NodeServices.layer,
) =>
  ThreadTasks.layer.pipe(
    Layer.provide(Layer.mock(AgentdBridge)({ task: () => Effect.succeed(read) })),
    Layer.provide(Layer.mock(Orchestrator.OrchestratorV2)({})),
    Layer.provide(Layer.mock(ProjectionStore.ProjectionStoreV2)({})),
    Layer.provide(Layer.mock(ProjectStore.ProjectStoreV2)({})),
    Layer.provide(git),
    Layer.provide(files),
    Layer.provide(Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agentd-pull-" }))),
    Layer.provide(NodeServices.layer),
  );

const layer = ThreadTasks.layer.pipe(
  Layer.provide(Layer.mock(AgentdBridge)({ task: () => Effect.succeed(task) })),
  Layer.provide(Layer.mock(Orchestrator.OrchestratorV2)({})),
  Layer.provide(Layer.mock(ProjectionStore.ProjectionStoreV2)({})),
  Layer.provide(Layer.mock(ProjectStore.ProjectStoreV2)({})),
  Layer.provide(ProcessRunner.layer),
  Layer.provide(Layer.fresh(ServerConfig.layerTest(process.cwd(), { prefix: "agentd-pull-" }))),
  Layer.provide(NodeServices.layer),
);

const pull = (cwd: string, options: { readonly checkout?: boolean } = {}) =>
  Effect.gen(function* () {
    const tasks = yield* ThreadTasks.ThreadTasks;
    return yield* tasks.pullBranch({ id: TASK, cwd, overUncommitted: false, ...options });
  });

const APP = "one\ntwo\nthree\nfour\nfive\nsix\nseven\n";
const WORK_IN_PROGRESS = "base\nmy work in progress\n";

// A checkout a cloud job was uploaded from, as Engine leaves it: the person's uncommitted change
// still in the working tree, and the job's branch in the checkout only: the base, Engine's commit
// of that change, then the job's own commit. origin has no such branch.
function uploadedRepository(
  options: {
    readonly jobAdds?: string;
    readonly replacesDirectory?: boolean;
    readonly changesLink?: boolean;
  } = {},
) {
  const work = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "agentd-thread-upload-"));
  const hosted = NodePath.join(work, "origin");
  const checkout = NodePath.join(work, "checkout");
  NodeFS.mkdirSync(hosted);
  runGit(hosted, "init", "-q");
  identify(hosted);
  runGit(hosted, "symbolic-ref", "HEAD", "refs/heads/main");
  NodeFS.writeFileSync(NodePath.join(hosted, ".gitignore"), "config.local\n");
  NodeFS.writeFileSync(NodePath.join(hosted, "README.md"), "base\n");
  NodeFS.writeFileSync(NodePath.join(hosted, "app.txt"), APP);
  if (options.changesLink) NodeFS.symlinkSync("base-target", NodePath.join(hosted, "link"));
  if (options.replacesDirectory) {
    NodeFS.mkdirSync(NodePath.join(hosted, "cache"));
    NodeFS.writeFileSync(NodePath.join(hosted, "cache", "tracked.txt"), "tracked\n");
    NodeFS.writeFileSync(NodePath.join(hosted, "z-notes.txt"), APP);
  }
  runGit(hosted, "add", ".");
  runGit(hosted, "commit", "-qm", "Base");
  runGit(work, "clone", "-q", hosted, checkout);
  identify(checkout);
  const write = (file: string, text: string) =>
    NodeFS.writeFileSync(NodePath.join(checkout, file), text);
  write("README.md", WORK_IN_PROGRESS);
  const scratchIndex = { ...process.env, GIT_INDEX_FILE: NodePath.join(work, "upload-index") };
  const plumbing = (...args: string[]) =>
    NodeChildProcess.execFileSync("git", ["-C", checkout, ...args], {
      encoding: "utf8",
      env: scratchIndex,
    }).trim();
  plumbing("read-tree", "HEAD");
  plumbing("add", "README.md");
  if (options.changesLink) {
    NodeFS.unlinkSync(NodePath.join(checkout, "link"));
    NodeFS.symlinkSync("local-target", NodePath.join(checkout, "link"));
    plumbing("add", "link");
  }
  const uploaded = plumbing(
    "commit-tree",
    plumbing("write-tree"),
    "-p",
    "HEAD",
    "-m",
    "Uncommitted changes on main for a cloud job",
  );
  const job = NodePath.join(work, "job");
  runGit(checkout, "worktree", "add", "-q", "-b", BRANCH, job, uploaded);
  NodeFS.writeFileSync(NodePath.join(job, "app.txt"), APP.replace("six", "six, by the job"));
  NodeFS.writeFileSync(NodePath.join(job, "NEW.md"), "from the job\n");
  if (options.changesLink) {
    NodeFS.unlinkSync(NodePath.join(job, "link"));
    NodeFS.symlinkSync("task-target", NodePath.join(job, "link"));
  }
  if (options.jobAdds !== undefined) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(job, options.jobAdds)), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(job, options.jobAdds), "the job's copy\n");
  }
  if (options.replacesDirectory) {
    NodeFS.rmSync(NodePath.join(job, "cache"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(job, "cache"), "the job's replacement\n");
    NodeFS.writeFileSync(NodePath.join(job, "z-notes.txt"), APP.replace("six", "six, by the job"));
  }
  runGit(job, "add", "-f", ".");
  runGit(job, "commit", "-qm", "Job result");
  runGit(checkout, "worktree", "remove", "--force", job);
  const files = () =>
    Object.fromEntries(
      ["README.md", "app.txt", "NEW.md", "config.local"].map((file) => [
        file,
        NodeFS.existsSync(NodePath.join(checkout, file))
          ? NodeFS.readFileSync(NodePath.join(checkout, file), "utf8")
          : null,
      ]),
    );
  return {
    checkout,
    uploaded,
    write,
    files,
    read: (file: string) => NodeFS.readFileSync(NodePath.join(checkout, file), "utf8"),
    head: () => runGit(checkout, "rev-parse", "HEAD"),
    branch: () => runGit(checkout, "symbolic-ref", "--short", "HEAD"),
    staged: () => runGit(checkout, "diff", "--cached", "--name-only"),
    // Files the pull made for itself and left in the checkout.
    leftovers: () =>
      NodeFS.readdirSync(checkout, { recursive: true, encoding: "utf8" }).filter(
        (entry) => !entry.startsWith(".git/") && NodePath.basename(entry).startsWith(".agentd-"),
      ),
    [Symbol.dispose]: () => NodeFS.rmSync(work, { recursive: true, force: true }),
  };
}

const uploadedTask = (extra: Partial<AgentdTask> = {}): AgentdTask => ({
  ...task,
  resultLocation: "checkout",
  ...extra,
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

describe("Pull to local of an uploaded job", () => {
  it.live("adds the job's own changes to the same uncommitted work, fetching nothing", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      // A fetch would fail: the result is read from the checkout alone.
      runGit(repo.checkout, "remote", "set-url", "origin", NodePath.join(repo.checkout, "gone"));
      const before = repo.head();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
      );
      expect(result).toEqual({ outcome: "applied", branch: BRANCH });
      expect(repo.files()).toEqual({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": APP.replace("six", "six, by the job"),
        "NEW.md": "from the job\n",
        "config.local": null,
      });
      expect(repo.head()).toBe(before);
      expect(repo.branch()).toBe("main");
      expect(repo.staged()).toBe("");
    }),
  );

  it.live("keeps edits made since the upload, and says so when asked again", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      repo.write("app.txt", APP.replace("one", "one, by me"));
      const provided = layerFor(uploadedTask({ uploadedCommit: repo.uploaded }));
      expect(yield* pull(repo.checkout).pipe(Effect.provide(provided))).toEqual({
        outcome: "applied",
        branch: BRANCH,
      });
      expect(repo.files()["app.txt"]).toBe(
        APP.replace("one", "one, by me").replace("six", "six, by the job"),
      );
      expect(yield* pull(repo.checkout).pipe(Effect.provide(provided))).toEqual({
        outcome: "current",
        branch: BRANCH,
      });
    }),
  );

  it.live("finds the uploaded commit on the branch when Engine's task names none", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      const result = yield* pull(repo.checkout).pipe(Effect.provide(layerFor(uploadedTask())));
      expect(result).toEqual({ outcome: "applied", branch: BRANCH });
      expect(repo.files()).toMatchObject({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": APP.replace("six", "six, by the job"),
      });
    }),
  );

  it.live(
    "reads an older Engine's uploaded job from the checkout when origin lacks its branch",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository();
        const result = yield* pull(repo.checkout).pipe(Effect.provide(layerFor(task)));
        expect(result).toEqual({ outcome: "applied", branch: BRANCH });
        expect(repo.files()["NEW.md"]).toBe("from the job\n");
      }),
  );

  it.live("applies the job's changes with a Git that has no 3-way apply into an index alone", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(
            uploadedTask({ uploadedCommit: repo.uploaded }),
            legacyGit.pipe(Layer.provide(NodeServices.layer)),
          ),
        ),
      );
      expect(result).toEqual({ outcome: "applied", branch: BRANCH });
      expect(repo.files()).toMatchObject({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": APP.replace("six", "six, by the job"),
        "NEW.md": "from the job\n",
      });
    }),
  );

  it.live("applies nothing on a conflict and names the conflicting file", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      repo.write("app.txt", APP.replace("six", "six, by me"));
      const before = repo.files();
      const head = repo.head();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["app.txt"] });
      expect(repo.files()).toEqual(before);
      expect(repo.head()).toBe(head);
      expect(repo.staged()).toBe("");
    }),
  );

  it.live("does not replace a file the checkout ignores", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ jobAdds: "config.local" });
      repo.write("config.local", "my secret config\n");
      const before = repo.files();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["config.local"] });
      expect(repo.files()).toEqual(before);
    }),
  );

  it.live("changes no file when a folder the job turns into a file holds an ignored one", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ replacesDirectory: true });
      const notes = APP.replace("one", "one, by me");
      repo.write("z-notes.txt", notes);
      repo.write("cache/config.local", "local config\n");
      const before = repo.files();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["cache"] });
      expect(repo.files()).toEqual(before);
      expect(repo.read("z-notes.txt")).toBe(notes);
      expect(repo.read("cache/tracked.txt")).toBe("tracked\n");
      expect(repo.read("cache/config.local")).toBe("local config\n");
      expect(repo.staged()).toBe("");
    }),
  );

  it.live("changes no file when an untracked file is where the job adds a folder", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ jobAdds: "docs/guide.md" });
      repo.write("docs", "my notes\n");
      const before = repo.files();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["docs"] });
      expect(repo.files()).toEqual(before);
      expect(repo.read("docs")).toBe("my notes\n");
    }),
  );

  // A folder the person can't write to stops `git apply` after it removed the files it replaces.
  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "puts every file back when writing the job's changes fails partway",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ replacesDirectory: true, jobAdds: "locked/new.txt" });
        const notes = APP.replace("one", "one, by me");
        repo.write("z-notes.txt", notes);
        const locked = NodePath.join(repo.checkout, "locked");
        NodeFS.mkdirSync(locked);
        NodeFS.chmodSync(locked, 0o555);
        const before = repo.files();
        try {
          const result = yield* pull(repo.checkout).pipe(
            Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
          );
          expect(result).toEqual({
            outcome: "conflict",
            branch: BRANCH,
            conflicts: ["locked/new.txt"],
          });
        } finally {
          NodeFS.chmodSync(locked, 0o755);
        }
        expect(repo.files()).toEqual(before);
        expect(repo.read("z-notes.txt")).toBe(notes);
        expect(repo.read("cache/tracked.txt")).toBe("tracked\n");
        expect(NodeFS.readdirSync(locked)).toEqual([]);
        expect(repo.staged()).toBe("");
      }),
  );

  it.live("keeps an edit saved while the pull runs, and applies nothing", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      const saved = APP.replace("one", "one, just saved in the editor");
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(
            uploadedTask({ uploadedCommit: repo.uploaded }),
            aroundGit("verify", () => repo.write("app.txt", saved)),
          ),
        ),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["app.txt"] });
      expect(repo.files()).toEqual({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": saved,
        "NEW.md": null,
        "config.local": null,
      });
      expect(repo.staged()).toBe("");
    }),
  );

  it.live(
    "keeps an edit saved just before the job's changes are written, and applies nothing",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository();
        const saved = APP.replace("one", "one, just saved in the editor");
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              aroundGit("write", () => repo.write("app.txt", saved)),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["app.txt"] });
        expect(repo.files()).toEqual({
          "README.md": WORK_IN_PROGRESS,
          "app.txt": saved,
          "NEW.md": null,
          "config.local": null,
        });
        expect(repo.leftovers()).toEqual([]);
      }),
  );

  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "keeps a file made executable while the pull runs, and applies nothing",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository();
        const app = NodePath.join(repo.checkout, "app.txt");
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              aroundGit("write", () => NodeFS.chmodSync(app, 0o755)),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["app.txt"] });
        expect(NodeFS.statSync(app).mode & 0o111).not.toBe(0);
        expect(repo.files()["app.txt"]).toBe(APP);
        expect(repo.leftovers()).toEqual([]);
      }),
  );

  // The save leaves the job's lines alone; writing then fails at a folder the person can't write.
  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "keeps an edit saved just before the job's changes are written when writing fails",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ jobAdds: "a-locked/new.txt" });
        const saved = APP.replace("one", "one, just saved in the editor");
        const locked = NodePath.join(repo.checkout, "a-locked");
        NodeFS.mkdirSync(locked);
        NodeFS.chmodSync(locked, 0o555);
        try {
          const result = yield* pull(repo.checkout).pipe(
            Effect.provide(
              layerFor(
                uploadedTask({ uploadedCommit: repo.uploaded }),
                aroundGit("write", () => repo.write("app.txt", saved)),
              ),
            ),
          );
          expect(result).toEqual({
            outcome: "conflict",
            branch: BRANCH,
            conflicts: ["a-locked/new.txt"],
          });
        } finally {
          NodeFS.chmodSync(locked, 0o755);
        }
        expect(repo.files()).toEqual({
          "README.md": WORK_IN_PROGRESS,
          "app.txt": saved,
          "NEW.md": null,
          "config.local": null,
        });
        expect(repo.staged()).toBe("");
        expect(repo.leftovers()).toEqual([]);
      }),
  );

  it.live("puts back what each write replaced when a later one fails", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ jobAdds: "z-last.txt" });
      repo.write("app.txt", APP.replace("one", "one, by me"));
      const before = repo.files();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(
            uploadedTask({ uploadedCommit: repo.uploaded }),
            ProcessRunner.layer,
            renamingInto("z-last.txt", (_rename, to) => renameFailed(to)),
          ),
        ),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["z-last.txt"] });
      expect(repo.files()).toEqual(before);
      expect(NodeFS.existsSync(NodePath.join(repo.checkout, "z-last.txt"))).toBe(false);
      expect(repo.leftovers()).toEqual([]);
      expect(repo.staged()).toBe("");
    }),
  );

  it.live("keeps an edit saved after the job's version was written when a later write fails", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ jobAdds: "z-last.txt" });
      const saved = APP.replace("one", "one, just saved in the editor");
      const error = yield* Effect.flip(
        pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              ProcessRunner.layer,
              renamingInto("z-last.txt", (_rename, to) =>
                Effect.sync(() => repo.write("app.txt", saved)).pipe(
                  Effect.andThen(renameFailed(to)),
                ),
              ),
            ),
          ),
        ),
      );
      expect(error.message).toContain("left as they are now: app.txt.");
      expect(repo.files()).toEqual({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": saved,
        "NEW.md": null,
        "config.local": null,
      });
      expect(repo.leftovers()).toEqual([]);
    }),
  );

  it.live("finishes writing the job's changes when the request is interrupted meanwhile", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      const local = APP.replace("one", "one, by me");
      repo.write("app.txt", local);
      const written = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      const fiber = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(
            uploadedTask({ uploadedCommit: repo.uploaded }),
            ProcessRunner.layer,
            renamingInto("NEW.md", (rename) =>
              rename.pipe(
                Effect.andThen(Deferred.succeed(written, undefined)),
                Effect.andThen(Deferred.await(resume)),
              ),
            ),
          ),
        ),
        Effect.forkChild,
      );
      yield* Deferred.await(written);
      const interrupted = yield* Fiber.interrupt(fiber).pipe(Effect.forkChild);
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.await(interrupted);
      expect(repo.files()).toEqual({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": local.replace("six", "six, by the job"),
        "NEW.md": "from the job\n",
        "config.local": null,
      });
      expect(repo.leftovers()).toEqual([]);
    }),
  );

  it.live("leaves nothing of its own when interrupted before writing", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ jobAdds: "z-last.txt" });
      const before = repo.files();
      const copied = yield* Deferred.make<void>();
      const files = Layer.effect(
        FileSystem.FileSystem,
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          let copies = 0;
          return FileSystem.FileSystem.of({
            ...fs,
            copyFile: (from, to) =>
              fs
                .copyFile(from, to)
                .pipe(
                  Effect.andThen(
                    ++copies === 2
                      ? Deferred.succeed(copied, undefined).pipe(Effect.andThen(Effect.never))
                      : Effect.void,
                  ),
                ),
          });
        }),
      ).pipe(Layer.provide(NodeServices.layer));
      const fiber = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(uploadedTask({ uploadedCommit: repo.uploaded }), ProcessRunner.layer, files),
        ),
        Effect.forkChild,
      );
      yield* Deferred.await(copied);
      expect(repo.leftovers()).toHaveLength(2);
      yield* Fiber.interrupt(fiber);
      expect(repo.files()).toEqual(before);
      expect(repo.leftovers()).toEqual([]);
    }),
  );

  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "keeps the person's link when writing fails after the job's link is ready",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ changesLink: true, jobAdds: "z-locked/new.txt" });
        const link = NodePath.join(repo.checkout, "link");
        const locked = NodePath.join(repo.checkout, "z-locked");
        NodeFS.mkdirSync(locked);
        NodeFS.chmodSync(locked, 0o555);
        try {
          const result = yield* pull(repo.checkout).pipe(
            Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
          );
          expect(result).toEqual({
            outcome: "conflict",
            branch: BRANCH,
            conflicts: ["z-locked/new.txt"],
          });
        } finally {
          NodeFS.chmodSync(locked, 0o755);
        }
        expect(NodeFS.readlinkSync(link)).toBe("local-target");
        expect(repo.leftovers()).toEqual([]);
      }),
  );

  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "puts the person's link back when a write after it fails",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ changesLink: true, jobAdds: "z-last.txt" });
        const link = NodePath.join(repo.checkout, "link");
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              ProcessRunner.layer,
              renamingInto("z-last.txt", (_rename, to) =>
                Effect.suspend(() => {
                  expect(NodeFS.readlinkSync(link)).toBe("task-target");
                  return renameFailed(to);
                }),
              ),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["z-last.txt"] });
        expect(NodeFS.lstatSync(link).isSymbolicLink()).toBe(true);
        expect(NodeFS.readlinkSync(link)).toBe("local-target");
        expect(repo.leftovers()).toEqual([]);
      }),
  );

  // Git writes nothing through a link, so a file found through one is never the job's.
  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "writes nothing through a folder that became a link out of the checkout",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ jobAdds: "link/new.md" });
        const outside = NodePath.join(NodePath.dirname(repo.checkout), "outside");
        NodeFS.mkdirSync(outside);
        const before = repo.files();
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              aroundGit("write", () =>
                NodeFS.symlinkSync(outside, NodePath.join(repo.checkout, "link")),
              ),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["link/new.md"] });
        expect(NodeFS.readdirSync(outside)).toEqual([]);
        expect(repo.files()).toEqual(before);
      }),
  );

  // The undo moves the job's file aside before it removes it, and removes only that file: a folder
  // swapped for a link meanwhile has the file outside moved within its own folder, and back.
  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "removes nothing out of the checkout when a folder becomes a link during the undo",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ jobAdds: "a/new.md" });
        const outside = NodePath.join(NodePath.dirname(repo.checkout), "outside");
        NodeFS.mkdirSync(outside);
        NodeFS.writeFileSync(NodePath.join(outside, "new.md"), "the job's copy\n");
        const error = yield* Effect.flip(
          pull(repo.checkout).pipe(
            Effect.provide(
              layerFor(
                uploadedTask({ uploadedCommit: repo.uploaded }),
                ProcessRunner.layer,
                renamingInto("app.txt", (_rename, to) =>
                  Effect.sync(() => {
                    const folder = NodePath.join(repo.checkout, "a");
                    NodeFS.renameSync(folder, NodePath.join(repo.checkout, "a-moved"));
                    NodeFS.symlinkSync(outside, folder);
                  }).pipe(Effect.andThen(renameFailed(to))),
                ),
              ),
            ),
          ),
        );
        expect(error.message).toContain("left as they are now: a/new.md.");
        expect(NodeFS.readdirSync(outside)).toEqual(["new.md"]);
        expect(NodeFS.readFileSync(NodePath.join(outside, "new.md"), "utf8")).toBe(
          "the job's copy\n",
        );
        expect(repo.files()["NEW.md"]).toBeNull();
        expect(repo.files()["app.txt"]).toBe(APP);
      }),
  );

  it.live("turns a folder into the job's file", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ replacesDirectory: true });
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
      );
      expect(result).toEqual({ outcome: "applied", branch: BRANCH });
      expect(repo.read("cache")).toBe("the job's replacement\n");
      expect(repo.read("z-notes.txt")).toBe(APP.replace("six", "six, by the job"));
      expect(repo.leftovers()).toEqual([]);
      expect(repo.staged()).toBe("");
    }),
  );

  it.live("puts a folder back when a write after the file replacing it fails", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ replacesDirectory: true });
      const before = repo.files();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(
            uploadedTask({ uploadedCommit: repo.uploaded }),
            ProcessRunner.layer,
            renamingInto("z-notes.txt", (_rename, to) => renameFailed(to)),
          ),
        ),
      );
      expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["z-notes.txt"] });
      expect(repo.files()).toEqual(before);
      expect(repo.read("cache/tracked.txt")).toBe("tracked\n");
      expect(repo.read("z-notes.txt")).toBe(APP);
      expect(repo.leftovers()).toEqual([]);
    }),
  );

  it.live("checks out the branch only once the checkout has no uncommitted changes", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      const provided = layerFor(uploadedTask({ uploadedCommit: repo.uploaded }));
      const refused = yield* pull(repo.checkout, { checkout: true }).pipe(Effect.provide(provided));
      expect(refused).toEqual({ outcome: "uncommitted", branch: BRANCH });
      expect(repo.branch()).toBe("main");
      expect(repo.files()["README.md"]).toBe(WORK_IN_PROGRESS);

      runGit(repo.checkout, "checkout", "--", "README.md");
      const result = yield* pull(repo.checkout, { checkout: true }).pipe(Effect.provide(provided));
      expect(result).toEqual({ outcome: "checked-out", branch: BRANCH });
      expect(repo.branch()).toBe(BRANCH);
      expect(repo.files()).toMatchObject({
        "README.md": WORK_IN_PROGRESS,
        "NEW.md": "from the job\n",
      });
    }),
  );

  it.live("brings in a pushed task's branch from origin as before", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: true, workerTracks: "SAMPLE.md" });
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor({ ...task, resultLocation: "origin" })),
      );
      expect(result).toEqual({ outcome: "merged", branch: BRANCH });
      expect(repo.read("SAMPLE.md")).toBe("worker sample\n");
      expect(runGit(repo.checkout, "log", "-1", "--format=%s", "HEAD^2")).toBe("Worker result");
    }),
  );

  it.live("still asks before bringing a pushed task's branch over uncommitted work", () =>
    Effect.gen(function* () {
      using repo = repository({ localCommit: false, workerTracks: "SAMPLE.md" });
      NodeFS.writeFileSync(NodePath.join(repo.checkout, "README.md"), "my change\n");
      const before = repo.head();
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(layerFor({ ...task, resultLocation: "origin" })),
      );
      expect(result).toEqual({ outcome: "uncommitted", branch: BRANCH });
      expect(repo.head()).toBe(before);
      expect(repo.read("README.md")).toBe("my change\n");
    }),
  );
});
