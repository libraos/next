import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import {
  makeWorkspaces,
  workspaceActionOf,
  workspacesOf,
  workspaceStartOf,
  workspaceTasksOf,
} from "./agentdWorkspaces.ts";

// A workspace object as docs/cli.md ("Workspace commands as JSON") gives it.
const DEV = {
  name: "dev",
  provider: "gateway",
  state: "running",
  state_detail: "",
  owner: "ana",
  repo: "example/app",
  problem: null,
  spend: { today: 1.25, month: 14.5, so_far: 20, as_of: null },
  limit: { per_day: 20, per_month: null, reached: null },
  price_per_hour: 0.42,
  currency: "USD",
  local_key: true,
  gateway_id: "wsp-0123456789abcdef01234567",
  updated_at: "2026-12-08T10:00:00Z",
};

const DEV_CARD = {
  name: "dev",
  state: "running",
  repo: "example/app",
  problem: null,
  spentToday: 1.25,
  spentMonth: 14.5,
  limitPerDay: 20,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: 0.42,
  currency: "USD",
  localKey: true,
};

const ok = (stdout: string) => ({ stdout, stderr: "", code: 0 });
const refused = (code: string, message: string) => ({
  stdout: `${JSON.stringify({ error: { code, message } })}\n`,
  stderr: "",
  code: 1,
});

describe("workspacesOf", () => {
  it("reads Engine's list into cards", () => {
    expect(workspacesOf(ok(`${JSON.stringify({ workspaces: [DEV] })}\n`))).toEqual({
      state: "listed",
      workspaces: [DEV_CARD],
    });
    expect(workspacesOf(ok(JSON.stringify({ workspaces: [] })))).toEqual({
      state: "listed",
      workspaces: [],
    });
  });

  it("keeps a figure the gateway did not name as null, never zero", () => {
    const quiet = {
      ...DEV,
      spend: { today: null, month: null, so_far: null, as_of: null },
      limit: { per_day: null, per_month: 300, reached: "month" },
      price_per_hour: null,
      currency: null,
      state: "saved_at_limit",
    };
    expect(workspacesOf(ok(JSON.stringify({ workspaces: [quiet] })))).toEqual({
      state: "listed",
      workspaces: [
        {
          ...DEV_CARD,
          state: "saved_at_limit",
          spentToday: null,
          spentMonth: null,
          limitPerDay: null,
          limitPerMonth: 300,
          limitReached: "month",
          pricePerHour: null,
        },
      ],
    });
  });

  it("reads a state it does not know as unreachable, and drops a name Engine would refuse", () => {
    const listed = workspacesOf(
      ok(
        JSON.stringify({
          workspaces: [
            { ...DEV, state: "hibernating" },
            { ...DEV, name: "../etc" },
            { ...DEV, name: "other", local_key: false, spend: "lots", limit: null },
          ],
        }),
      ),
    );
    expect(listed).toEqual({
      state: "listed",
      workspaces: [
        { ...DEV_CARD, state: "unreachable" },
        {
          ...DEV_CARD,
          name: "other",
          localKey: false,
          spentToday: null,
          spentMonth: null,
          limitPerDay: null,
          limitReached: null,
        },
      ],
    });
  });

  it("says an Engine without the JSON list has none", () => {
    for (const stderr of [
      'unknown command "workspace" for "libraos-engine"',
      "flag provided but not defined: -json",
    ])
      expect(workspacesOf({ stdout: "", stderr, code: 2 })).toEqual({ state: "unsupported" });
  });

  it("passes Engine's refusal on with its code, and anything else as failed", () => {
    expect(workspacesOf(refused("agent_terminal", "Run this from your own terminal."))).toEqual({
      state: "failed",
      error: { code: "agent_terminal", message: "Run this from your own terminal." },
    });
    expect(workspacesOf(refused("interrupted", "Stopped."))).toEqual({
      state: "failed",
      error: { code: "failed", message: "Stopped." },
    });
    expect(workspacesOf({ stdout: "panic: boom", stderr: "", code: 2 })).toEqual({
      state: "failed",
      error: { code: "failed", message: "LibraOS Engine couldn’t list your workspaces." },
    });
    expect(workspacesOf(ok("not json"))).toEqual({
      state: "failed",
      error: { code: "failed", message: "LibraOS Engine couldn’t list your workspaces." },
    });
  });
});

describe("workspaceActionOf", () => {
  it("reads open's last line after its stages", () => {
    const stdout = [
      { stage: "creating", at: "2026-12-08T10:00:00Z" },
      { stage: "starting_engine", at: "2026-12-08T10:01:00Z" },
      { stage: "ready", at: "2026-12-08T10:02:00Z" },
      { workspace: DEV },
    ]
      .map((line) => JSON.stringify(line))
      .join("\n");
    expect(workspaceActionOf(ok(`${stdout}\n`))).toEqual({
      kind: "workspace",
      workspace: DEV_CARD,
    });
  });

  it("reads an open that failed part way as its error", () => {
    const stdout = [
      JSON.stringify({ stage: "creating", at: "2026-12-08T10:00:00Z" }),
      JSON.stringify({ error: { code: "limit_reached", message: "The day's limit is reached." } }),
    ].join("\n");
    expect(workspaceActionOf({ stdout, stderr: "", code: 1 })).toEqual({
      kind: "error",
      error: { code: "limit_reached", message: "The day's limit is reached." },
    });
  });

  it("reads rm's receipt, keeping only what Engine names", () => {
    const removed = {
      removed: {
        name: "dev",
        local_only: false,
        gateway_confirmed: true,
        archived_key: "/root/.secrets/workspace/removed/dev",
        remains: ["saved_snapshots", "gateway_usage_records", "something_new"],
      },
    };
    expect(workspaceActionOf(ok(JSON.stringify(removed)))).toEqual({
      kind: "removed",
      name: "dev",
      gatewayConfirmed: true,
      remains: ["saved_snapshots", "gateway_usage_records"],
    });
  });

  it("is failed for output it can't read", () => {
    expect(workspaceActionOf({ stdout: "", stderr: "killed", code: null })).toEqual({
      kind: "error",
      error: { code: "failed", message: "LibraOS Engine didn’t finish the command." },
    });
  });
});

describe("makeWorkspaces", () => {
  it.effect("runs each action as Engine's JSON command", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const workspaces = makeWorkspaces({
        binary: Effect.succeed("/opt/engine"),
        runProcess: (input) => {
          calls.push(input.args);
          return Effect.succeed({
            stdout: JSON.stringify({ workspace: DEV }),
            stderr: "",
            code: 0,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          } as never);
        },
      });
      yield* workspaces.act({ name: "dev", action: "open" });
      yield* workspaces.act({ name: "dev", action: "stop" });
      yield* workspaces.act({ name: "dev", action: "rm" });
      yield* workspaces.list();
      expect(calls).toEqual([
        ["workspace", "open", "dev", "--json"],
        ["workspace", "stop", "dev", "--json"],
        ["workspace", "rm", "dev", "--json"],
        ["workspace", "list", "--json"],
      ]);
    }),
  );
});

const json = (...objects: Array<unknown>) => objects.map((o) => JSON.stringify(o)).join("\n");

describe("workspaceTasksOf", () => {
  it("reads a workspace's tasks, each shown in that workspace", () => {
    const answer = workspaceTasksOf("dev", {
      stdout: json({
        workspace: "dev",
        updated_at: "2026-12-08T13:00:00Z",
        reachable: true,
        tasks: [
          { id: "hof-1", title: "Fix the build", state: "claimed", worker_running: true },
          {
            id: "hof-2",
            title: "Old",
            state: "done",
            placement: { kind: "workspace", name: "dev" },
          },
          {
            id: "hof-3",
            title: "Sent on",
            state: "claimed",
            placement: "cloud",
            cloud_state: "running",
          },
          { id: 7, title: "not a row" },
        ],
      }),
      stderr: "",
      code: 0,
    });
    expect(answer?.reachable).toBe(true);
    expect(answer?.updatedAt).toBe("2026-12-08T13:00:00Z");
    expect(answer?.tasks.map((task) => [task.id, task.workspace ?? null])).toEqual([
      ["hof-1", "dev"],
      ["hof-2", "dev"],
      ["hof-3", null],
    ]);
  });

  it("keeps a saved workspace's last read as unreachable", () => {
    const answer = workspaceTasksOf("dev", {
      stdout: json({ workspace: "dev", updated_at: null, reachable: false, tasks: [] }),
      stderr: "",
      code: 0,
    });
    expect(answer).toEqual({ name: "dev", reachable: false, updatedAt: null, tasks: [] });
  });

  it("is nothing when Engine has no workspace tasks", () => {
    expect(
      workspaceTasksOf("dev", { stdout: "", stderr: 'unknown command "tasks"', code: 1 }),
    ).toBeNull();
  });
});

describe("workspaceStartOf", () => {
  it("reads the task after the wake stages", () => {
    expect(
      workspaceStartOf("dev", {
        stdout: json(
          { stage: "starting_engine", at: "2026-12-08T13:00:00Z" },
          { stage: "ready", at: "2026-12-08T13:00:05Z" },
          { id: "hof-9", state: "claimed", placement: { kind: "workspace", name: "dev" } },
        ),
        stderr: "",
        code: 0,
      }),
    ).toEqual({
      kind: "started",
      task: { id: "hof-9", started: true, note: null, workspace: "dev" },
    });
  });

  // `workspace new --json` on Engine main: read back right after the worker started, so the
  // state is still "offered" although the task is running.
  it("takes exit 0 with a task as started, whatever state the task was read in", () => {
    expect(
      workspaceStartOf("dev", {
        stdout: json({ task: { id: "hof-9", state: "offered" } }),
        stderr: "",
        code: 0,
      }),
    ).toEqual({
      kind: "started",
      task: { id: "hof-9", started: true, note: null, workspace: "dev" },
    });
  });

  it("says why a created task was not started when Engine says so", () => {
    expect(
      workspaceStartOf("dev", {
        stdout: json({
          task: { id: "hof-9", state: "offered" },
          started: false,
          not_started: { code: "queued", message: "Queued behind hof-8." },
        }),
        stderr: "",
        code: 0,
      }),
    ).toEqual({
      kind: "started",
      task: { id: "hof-9", started: false, note: "Queued behind hof-8.", workspace: "dev" },
    });
  });

  it("passes on Engine's refusal, such as no checkout of the repository inside", () => {
    expect(
      workspaceStartOf("dev", {
        stdout: json({
          error: { code: "repo_not_in_workspace", message: "dev has no checkout of example/web." },
        }),
        stderr: "",
        code: 1,
      }),
    ).toEqual({
      kind: "error",
      error: { code: "repo_not_in_workspace", message: "dev has no checkout of example/web." },
    });
  });

  it("says to update an Engine without workspace new", () => {
    const answer = workspaceStartOf("dev", {
      stdout: "",
      stderr: 'unknown command "new" for "workspace"',
      code: 2,
    });
    expect(answer.kind === "error" && answer.error.code).toBe("engine_older");
  });
});

describe("makeWorkspaces tasks", () => {
  it.effect("reads only the workspaces this computer holds the key of", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const workspaces = makeWorkspaces({
        binary: Effect.succeed("/opt/engine"),
        runProcess: (input) => {
          calls.push(input.args);
          const stdout =
            input.args[1] === "list"
              ? json({
                  workspaces: [DEV, { ...DEV, name: "elsewhere", local_key: false }],
                })
              : json({ workspace: "dev", updated_at: null, reachable: true, tasks: [] });
          return Effect.succeed({
            stdout,
            stderr: "",
            code: 0,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
          } as never);
        },
      });
      const answers = yield* workspaces.tasks();
      expect(answers.map((answer) => answer.name)).toEqual(["dev"]);
      expect(calls).toEqual([
        ["workspace", "list", "--json"],
        ["workspace", "tasks", "dev", "--json"],
      ]);
    }),
  );
});
