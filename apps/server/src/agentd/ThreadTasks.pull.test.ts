// oxlint-disable effecttsgo/node-builtin-import -- Builds real git repositories, as Pull to local runs git.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { AgentdTask } from "@t3tools/contracts/agentd";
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

type Write = (
  write: Effect.Effect<void, PlatformError.PlatformError>,
  to: string,
) => Effect.Effect<void, PlatformError.PlatformError>;

// The pull's file system, with its writes of the job's files (the copies it made) into a checkout
// file named as a key of `into` passed to that: a hard link, or a rename where that fails.
const writingInto = (into: Record<string, Write>) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const copies = new Set<string>();
      const job = (
        from: string,
        to: string,
        write: Effect.Effect<void, PlatformError.PlatformError>,
      ) => {
        const hook = copies.has(from) ? into[NodePath.basename(to)] : undefined;
        return hook === undefined ? write : hook(write, to);
      };
      return FileSystem.FileSystem.of({
        ...fs,
        copyFile: (from, to) =>
          fs.copyFile(from, to).pipe(Effect.tap(() => Effect.sync(() => copies.add(to)))),
        link: (from, to) => job(from, to, fs.link(from, to)),
        rename: (from, to) => job(from, to, fs.rename(from, to)),
      });
    }),
  ).pipe(Layer.provide(NodeServices.layer));

// The pull's file system, running `before` once just before it moves a checkout file `name` aside.
const movingAside = (name: string, before: () => void) =>
  Layer.effect(
    FileSystem.FileSystem,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      let done = false;
      return FileSystem.FileSystem.of({
        ...fs,
        rename: (from, to) => {
          if (done || NodePath.basename(from) !== name) return fs.rename(from, to);
          done = true;
          return Effect.sync(before).pipe(Effect.andThen(fs.rename(from, to)));
        },
      });
    }),
  ).pipe(Layer.provide(NodeServices.layer));

// What an editor's save does: the new text goes to a file beside it, renamed over it.
const editorSave = (file: string, text: string) => {
  const next = NodePath.join(NodePath.dirname(file), "editor-save.tmp");
  NodeFS.writeFileSync(next, text);
  NodeFS.renameSync(next, file);
};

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
    readonly makesExecutable?: boolean;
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
  if (options.makesExecutable) runGit(job, "update-index", "--chmod=+x", "app.txt");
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

  it.live("keeps an edit saved just before the file the job replaces is moved aside", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository();
      const app = NodePath.join(repo.checkout, "app.txt");
      const saved = APP.replace("one", "one, just saved in the editor");
      let savedFirst = false;
      const result = yield* pull(repo.checkout).pipe(
        Effect.provide(
          layerFor(
            uploadedTask({ uploadedCommit: repo.uploaded }),
            ProcessRunner.layer,
            movingAside("app.txt", () => {
              editorSave(app, saved);
              savedFirst = true;
            }),
          ),
        ),
      );
      expect(savedFirst).toBe(true);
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

  it.live(
    "keeps an edit saved just as the job's version goes in its place, and applies nothing",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository();
        const app = NodePath.join(repo.checkout, "app.txt");
        const saved = APP.replace("one", "one, just saved in the editor");
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              ProcessRunner.layer,
              writingInto({
                "app.txt": (write) =>
                  Effect.sync(() => editorSave(app, saved)).pipe(Effect.andThen(write)),
              }),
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

  it.live(
    "keeps an edit saved just as the job's version goes in its place when a later write fails",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ jobAdds: "z-last.txt" });
        const app = NodePath.join(repo.checkout, "app.txt");
        const saved = APP.replace("one", "one, just saved in the editor");
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              ProcessRunner.layer,
              writingInto({
                "app.txt": (write) =>
                  Effect.sync(() => editorSave(app, saved)).pipe(Effect.andThen(write)),
                "z-last.txt": (_write, to) => renameFailed(to),
              }),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["app.txt"] });
        expect(repo.read("app.txt")).toBe(saved);
        expect(repo.files()["NEW.md"]).toBeNull();
        expect(NodeFS.existsSync(NodePath.join(repo.checkout, "z-last.txt"))).toBe(false);
        expect(repo.leftovers()).toEqual([]);
      }),
  );

  // An editor that keeps the file open writes to the person's file after the pull moved it aside.
  it.live("keeps a write to a file the job replaces while the job's files are written", () =>
    Effect.gen(function* () {
      using repo = uploadedRepository({ jobAdds: "z-last.txt" });
      const open = NodeFS.openSync(NodePath.join(repo.checkout, "app.txt"), "r+");
      try {
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              ProcessRunner.layer,
              writingInto({
                "z-last.txt": (write) =>
                  Effect.sync(() => NodeFS.writeSync(open, "ONE", 0)).pipe(Effect.andThen(write)),
              }),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["app.txt"] });
      } finally {
        NodeFS.closeSync(open);
      }
      expect(repo.files()).toEqual({
        "README.md": WORK_IN_PROGRESS,
        "app.txt": APP.replace("one", "ONE"),
        "NEW.md": null,
        "config.local": null,
      });
      expect(NodeFS.existsSync(NodePath.join(repo.checkout, "z-last.txt"))).toBe(false);
      expect(repo.leftovers()).toEqual([]);
    }),
  );

  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "keeps a private file private, and the job's copy of it private all along",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository();
        const app = NodePath.join(repo.checkout, "app.txt");
        const local = APP.replace("one", "one, a private draft");
        repo.write("app.txt", local);
        NodeFS.chmodSync(app, 0o600);
        const copies: number[] = [];
        const files = Layer.effect(
          FileSystem.FileSystem,
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            return FileSystem.FileSystem.of({
              ...fs,
              copyFile: (from, to) =>
                fs
                  .copyFile(from, to)
                  .pipe(Effect.tap(() => Effect.sync(() => copies.push(NodeFS.statSync(to).mode)))),
            });
          }),
        ).pipe(Layer.provide(NodeServices.layer));
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(uploadedTask({ uploadedCommit: repo.uploaded }), ProcessRunner.layer, files),
          ),
        );
        expect(result).toEqual({ outcome: "applied", branch: BRANCH });
        expect(repo.read("app.txt")).toBe(local.replace("six", "six, by the job"));
        expect(NodeFS.statSync(app).mode & 0o777).toBe(0o600);
        expect(copies).toHaveLength(2);
        expect(copies.map((mode) => mode & 0o077)).toEqual([0, 0]);
        const gitDefault = NodeFS.statSync(NodePath.join(repo.checkout, ".gitignore")).mode & 0o777;
        expect(NodeFS.statSync(NodePath.join(repo.checkout, "NEW.md")).mode & 0o777).toBe(
          gitDefault,
        );
      }),
  );

  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "makes a file executable as the job does, for no one the person's file didn't allow",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ makesExecutable: true });
        const app = NodePath.join(repo.checkout, "app.txt");
        NodeFS.chmodSync(app, 0o640);
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
        );
        expect(result).toEqual({ outcome: "applied", branch: BRANCH });
        expect(NodeFS.statSync(app).mode & 0o777).toBe(0o750);
      }),
  );

  const otherGroup = process.getgroups?.().find((group) => group !== process.getgid?.());
  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32" || otherGroup === undefined)(
    "keeps the group of a file it replaces",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository();
        const app = NodePath.join(repo.checkout, "app.txt");
        NodeFS.chownSync(app, -1, otherGroup ?? -1);
        NodeFS.chmodSync(app, 0o640);
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(layerFor(uploadedTask({ uploadedCommit: repo.uploaded }))),
        );
        expect(result).toEqual({ outcome: "applied", branch: BRANCH });
        expect(NodeFS.statSync(app).gid).toBe(otherGroup);
        expect(NodeFS.statSync(app).mode & 0o777).toBe(0o640);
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
            writingInto({ "z-last.txt": (_write, to) => renameFailed(to) }),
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
              writingInto({
                "z-last.txt": (_write, to) =>
                  Effect.sync(() => repo.write("app.txt", saved)).pipe(
                    Effect.andThen(renameFailed(to)),
                  ),
              }),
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
            writingInto({
              "NEW.md": (write) =>
                write.pipe(
                  Effect.andThen(Deferred.succeed(written, undefined)),
                  Effect.andThen(Deferred.await(resume)),
                ),
            }),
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
              writingInto({
                "z-last.txt": (_write, to) =>
                  Effect.suspend(() => {
                    expect(NodeFS.readlinkSync(link)).toBe("task-target");
                    return renameFailed(to);
                  }),
              }),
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
                writingInto({
                  "app.txt": (_write, to) =>
                    Effect.sync(() => {
                      const folder = NodePath.join(repo.checkout, "a");
                      if (NodeFS.lstatSync(folder).isSymbolicLink()) return;
                      NodeFS.renameSync(folder, NodePath.join(repo.checkout, "a-moved"));
                      NodeFS.symlinkSync(outside, folder);
                    }).pipe(Effect.andThen(renameFailed(to))),
                }),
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
            writingInto({ "z-notes.txt": (_write, to) => renameFailed(to) }),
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

  it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "puts a private folder back private when a write after the file replacing it fails",
    () =>
      Effect.gen(function* () {
        using repo = uploadedRepository({ replacesDirectory: true });
        const folder = NodePath.join(repo.checkout, "cache");
        NodeFS.chmodSync(NodePath.join(folder, "tracked.txt"), 0o600);
        NodeFS.chmodSync(folder, 0o700);
        const result = yield* pull(repo.checkout).pipe(
          Effect.provide(
            layerFor(
              uploadedTask({ uploadedCommit: repo.uploaded }),
              ProcessRunner.layer,
              writingInto({ "z-notes.txt": (_write, to) => renameFailed(to) }),
            ),
          ),
        );
        expect(result).toEqual({ outcome: "conflict", branch: BRANCH, conflicts: ["z-notes.txt"] });
        expect(repo.read("cache/tracked.txt")).toBe("tracked\n");
        expect(NodeFS.statSync(folder).mode & 0o777).toBe(0o700);
        expect(NodeFS.statSync(NodePath.join(folder, "tracked.txt")).mode & 0o777).toBe(0o600);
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
