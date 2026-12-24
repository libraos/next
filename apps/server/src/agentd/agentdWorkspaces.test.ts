import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import {
  gatewayOriginOf,
  savedGatewayKeyInput,
  makeWorkspaces,
  workspaceActionOf,
  workspaceAgentAccessDisclosureOf,
  workspaceAgentAccessOf,
  workspacePortsOf,
  workspaceDefaultsOf,
  workspacesOf,
  workspaceStartOf,
  workspaceTaskOf,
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
  ownGateway: { origin: null },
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

  it("tells a workspace on the person's own gateway from a LibraOS Cloud one (core#2138)", () => {
    const listed = (entry: Record<string, unknown>) => {
      const read = workspacesOf(ok(JSON.stringify({ workspaces: [{ ...DEV, ...entry }] })));
      return read.state === "listed" ? read.workspaces[0]?.ownGateway : "unread";
    };
    // Engine v0.1.40 says only the provider it opened with; a newer one names the gateway too.
    expect(listed({})).toEqual({ origin: null });
    expect(listed({ model_gateway: "https://gateway.example.com/v1" })).toEqual({
      origin: "https://gateway.example.com",
    });
    expect(listed({ model_gateway: { url: "https://gateway.example.com" } })).toEqual({
      origin: "https://gateway.example.com",
    });
    expect(listed({ provider: "cloud", console_id: "cws_0123456789abcdef" })).toBeUndefined();
    // Without `model_gateway`, only the problem of one on another gateway than the one set now
    // says which gateway it is on (core#2145).
    expect(
      listed({
        problem:
          'workspace "dev" was started on the computing gateway https://old.example.com, and [gateway] url now names https://gateway.example.com',
      }),
    ).toEqual({ origin: "https://old.example.com" });
  });

  it("tells a workspace the key held now can't manage from one it couldn't ask about (core#2181)", () => {
    const listed = (entry: Record<string, unknown>) => {
      const read = workspacesOf(
        ok(JSON.stringify({ workspaces: [{ ...DEV, state: "unreachable", ...entry }] })),
      );
      return read.state === "listed" ? read.workspaces[0]?.unmanaged : "unread";
    };
    const unknown = (problem: string) => listed({ state_detail: "unknown", problem });
    // As Engine lists it after another person signed in: the owner is still the first one's.
    expect(listed({ state_detail: "missing" })).toBe("missing");
    expect(
      unknown(
        "[gateway] url is not set, so no gateway workspace can be managed; set [gateway] url and key_file to the computing gateway",
      ),
    ).toBe("no_key");
    expect(
      unknown(
        "this Engine is not signed in to LibraOS Cloud and has no [gateway] key_file, so no workspace can be managed; sign in with libraos-engine cloud setup (or the desktop app), or set [gateway] url and key_file",
      ),
    ).toBe("no_key");
    expect(
      unknown(
        'workspace "dev" was started on the computing gateway https://old.example.com, and [gateway] url now names https://gateway.example.com',
      ),
    ).toBe("no_key");
    // An outage and a key that ran out say nothing of whose it is.
    expect(
      unknown("the computing gateway did not answer GET /workspaces/v1/workspaces/ID"),
    ).toBeUndefined();
    expect(unknown("the computing gateway answered HTTP 401 (unauthorized)")).toBeUndefined();
    expect(listed({ state: "running", state_detail: "running" })).toBeUndefined();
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

  it("reads agent access, who opened it and its Console id, and leaves them out for an older Engine", () => {
    const listed = workspacesOf(
      ok(
        JSON.stringify({
          workspaces: [
            { ...DEV, agent_access: true, opened_by: "agent", console_id: "cws_0123abcd" },
            { ...DEV, name: "docs", agent_access: false, opened_by: "person" },
            { ...DEV, name: "odd", agent_access: "yes", opened_by: "robot", console_id: "wsp-1" },
          ],
        }),
      ),
    );
    expect(listed).toEqual({
      state: "listed",
      workspaces: [
        { ...DEV_CARD, agentAccess: true, openedBy: "agent", consoleId: "cws_0123abcd" },
        { ...DEV_CARD, name: "docs", agentAccess: false, openedBy: "person" },
        { ...DEV_CARD, name: "odd" },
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

  it("reads open's to_set, keeping only items and places Engine names", () => {
    const toSet = [
      {
        item: "git_identity",
        reason: "git has no name or email inside",
        one_of: true,
        commands: [{ where: "here", command: "libraos-engine workspace set dev git-identity" }],
      },
      {
        item: "github",
        reason: "gh inside has no GitHub token git uses",
        one_of: true,
        commands: [
          { where: "inside", command: "gh auth login" },
          { where: "elsewhere", command: "dropped" },
        ],
      },
      { item: "something_new", reason: "unknown", one_of: false, commands: [] },
    ];
    expect(workspaceActionOf(ok(JSON.stringify({ workspace: { ...DEV, to_set: toSet } })))).toEqual(
      {
        kind: "workspace",
        workspace: DEV_CARD,
        toSet: [
          {
            item: "git_identity",
            reason: "git has no name or email inside",
            oneOf: true,
            commands: [{ where: "here", command: "libraos-engine workspace set dev git-identity" }],
          },
          {
            item: "github",
            reason: "gh inside has no GitHub token git uses",
            oneOf: true,
            commands: [{ where: "inside", command: "gh auth login" }],
          },
        ],
      },
    );
    expect(workspaceActionOf(ok(JSON.stringify({ workspace: { ...DEV, to_set: [] } })))).toEqual({
      kind: "workspace",
      workspace: DEV_CARD,
      toSet: [],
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

  it("passes on an open the gateway refused for having no workspaces", () => {
    const stdout = JSON.stringify({
      error: { code: "workspaces_unavailable", message: "The gateway has no workspaces." },
    });
    expect(workspaceActionOf({ stdout, stderr: "", code: 1 })).toEqual({
      kind: "error",
      error: { code: "workspaces_unavailable", message: "The gateway has no workspaces." },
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
      yield* workspaces.list();
      yield* workspaces.act({ name: "dev", action: "open" });
      yield* workspaces.act({ name: "dev", action: "stop" });
      yield* workspaces.act({ name: "dev", action: "rm" });
      yield* workspaces.list();
      yield* workspaces.list();
      expect(calls).toEqual([
        ["workspace", "list", "--json"],
        ["workspace", "open", "dev", "--json"],
        ["workspace", "stop", "dev", "--json"],
        ["workspace", "rm", "dev", "--json"],
        // Right after an action Engine's cached list can predate it.
        ["workspace", "list", "--json", "--refresh"],
        ["workspace", "list", "--json"],
      ]);
    }),
  );

  it.effect(
    "asks Engine for a new key for a running workspace, and says when it can't (core#2209)",
    () =>
      Effect.gen(function* () {
        const calls: Array<ReadonlyArray<string>> = [];
        const answers = [
          json({
            workspace_key: {
              name: "dev",
              renewed: true,
              source: "workspace_key",
              expires_at: "2026-12-25T12:00:00Z",
            },
          }),
          json({
            workspace_key: { name: "dev", renewed: false, source: "person", expires_at: null },
          }),
        ].map((stdout) => ({ stdout, stderr: "", code: 0 }));
        const refused = (stdout: string, stderr = "", code: number | null = 1) =>
          answers.push({ stdout, stderr, code } as never);
        refused(json({ error: { code: "not_running", message: "Wake it first." } }));
        // An Engine from before the command, in either of its forms.
        refused("", "unknown command workspace renew-key\nusage: libraos-engine workspace …", 2);
        refused(json({ error: { code: "usage", message: "unknown command workspace renew-key" } }));
        refused("", "", null);
        const workspaces = makeWorkspaces({
          binary: Effect.succeed("/opt/engine"),
          runProcess: (input) => {
            calls.push(input.args);
            return Effect.succeed(answers.shift() as never);
          },
        });
        const renew = workspaces.renewKey("dev");
        expect(yield* renew).toEqual({ kind: "key", renewed: true });
        expect(calls).toEqual([["workspace", "renew-key", "dev", "--json"]]);
        expect(yield* renew).toEqual({ kind: "key", renewed: false });
        const codes = yield* Effect.forEach([1, 2, 3, 4], () =>
          renew.pipe(Effect.map((answer) => (answer.kind === "error" ? answer.error.code : null))),
        );
        expect(codes).toEqual(["not_running", "engine_older", "engine_older", "failed"]);
      }),
  );

  it.effect("reads the list without the refresh flag from an Engine that refuses it", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const workspaces = makeWorkspaces({
        binary: Effect.succeed("/opt/engine"),
        runProcess: (input) => {
          calls.push(input.args);
          const refused = input.args.includes("--refresh");
          return Effect.succeed({
            stdout: refused ? "" : JSON.stringify({ workspaces: [DEV] }),
            stderr: refused ? "flag provided but not defined: -refresh" : "",
            code: refused ? 2 : 0,
          } as never);
        },
      });
      yield* workspaces.act({ name: "dev", action: "stop" });
      expect((yield* workspaces.list()).state).toBe("listed");
      yield* workspaces.list();
      expect(calls.slice(1)).toEqual([
        ["workspace", "list", "--json", "--refresh"],
        ["workspace", "list", "--json"],
        ["workspace", "list", "--json"],
      ]);
    }),
  );

  it.effect("keeps asking for a refresh until one succeeds, one read at a time", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const answers = [
        { stdout: "", stderr: "", code: null },
        { stdout: JSON.stringify({ workspaces: [DEV] }), stderr: "", code: 0 },
      ];
      const release = yield* Deferred.make<void>();
      const workspaces = makeWorkspaces({
        binary: Effect.succeed("/opt/engine"),
        runProcess: (input) => {
          calls.push(input.args);
          if (!input.args.includes("--refresh"))
            return Effect.succeed({ ...answers[1], stdout: "" } as never);
          const answer = answers.shift()!;
          return (answer.code === 0 ? Deferred.await(release) : Effect.void).pipe(
            Effect.as(answer as never),
          );
        },
      });
      yield* workspaces.act({ name: "dev", action: "stop" });
      // A refresh that times out is a failure, not the cached list from before the stop.
      expect((yield* workspaces.list()).state).toBe("failed");
      const first = yield* Effect.forkChild(workspaces.list());
      const second = yield* Effect.forkChild(workspaces.list());
      yield* Effect.yieldNow;
      yield* Effect.yieldNow;
      expect(calls).toHaveLength(3);
      calls.push(["released"]);
      yield* Deferred.succeed(release, undefined);
      expect((yield* Fiber.join(first)).state).toBe("listed");
      yield* Fiber.join(second);
      expect(calls.slice(1)).toEqual([
        ["workspace", "list", "--json", "--refresh"],
        ["workspace", "list", "--json", "--refresh"],
        ["released"],
        // The read that waited answers from the cache the refresh just wrote.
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

const DEFAULTS = {
  credential: { state: "account", gateway: "https://gateway.example.com" },
  agreement: { accepted: true, digest: "abc" },
  available: { usd: 12.5, limited_by: "person" },
  sizes: [
    { name: "small", vcpu: 2, memory_mib: 4096, price_per_hour: 0.1 },
    { name: "large", vcpu: 8, memory_mib: 16384, price_per_hour: 0.4 },
  ],
  default_size: "small",
  limit: { per_day: 20, per_month: null },
  currency: "USD",
  can_open: true,
  reason: null,
  updated_at: "2026-12-08T10:00:00Z",
};

describe("workspaceDefaultsOf", () => {
  const out = (stdout: string, code = 0, stderr = "") => ({ stdout, stderr, code });

  it("reads the credential, the room left, the default size's price and the default limit", () => {
    expect(workspaceDefaultsOf(out(json(DEFAULTS)))).toEqual({
      state: "read",
      provider: "gateway",
      credential: "account",
      gateway: "https://gateway.example.com",
      agreementAccepted: true,
      availableUsd: 12.5,
      pricePerHour: 0.1,
      limitPerDay: 20,
      limitPerMonth: null,
      currency: "USD",
      canOpen: true,
      reason: null,
    });
  });

  it("keeps an unknown amount or price as not known, never zero, and passes Engine's reason", () => {
    const answer = workspaceDefaultsOf(
      out(
        json({
          ...DEFAULTS,
          credential: { state: "none", gateway: null },
          available: { usd: null, limited_by: null },
          sizes: [],
          can_open: false,
          reason: "no_credential",
        }),
      ),
    );
    expect(answer).toMatchObject({
      credential: "none",
      gateway: null,
      availableUsd: null,
      pricePerHour: null,
      canOpen: false,
      reason: "no_credential",
    });
  });

  it("says a new one opens on LibraOS Cloud, also while Console opens none (core#2145)", () => {
    const answer = workspaceDefaultsOf(
      out(
        json({
          ...DEFAULTS,
          provider: "cloud",
          credential: { state: "none", gateway: null },
          can_open: false,
          reason: "workspaces_unavailable",
        }),
      ),
    );
    expect(answer).toMatchObject({ provider: "cloud", credential: "none" });
    expect(workspaceDefaultsOf(out(json({ ...DEFAULTS, provider: "moon" })))).not.toHaveProperty(
      "provider",
    );
  });

  it("passes on the gateway saying it has workspaces turned off", () => {
    const answer = workspaceDefaultsOf(
      out(json({ ...DEFAULTS, can_open: false, reason: "workspaces_unavailable" })),
    );
    expect(answer).toMatchObject({ canOpen: false, reason: "workspaces_unavailable" });
  });

  it("is unsupported for an Engine without the command", () => {
    expect(workspaceDefaultsOf(out("", 2, "unknown subcommand defaults"))).toEqual({
      state: "unsupported",
    });
  });
});

describe("makeWorkspaces open", () => {
  const opened = (calls: Array<ReadonlyArray<string>>) =>
    makeWorkspaces({
      binary: Effect.succeed("/opt/engine"),
      runProcess: (input) => {
        calls.push(input.args);
        return Effect.succeed({
          stdout: json({ workspace: DEV }),
          stderr: "",
          code: 0,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
        } as never);
      },
    });

  it.effect("passes the form's spending limit to open", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      yield* opened(calls).act({ name: "dev", action: "open", limit: { per: "month", usd: 50 } });
      yield* opened(calls).act({
        name: "cloud",
        action: "open",
        limits: [
          { per: "day", usd: 2 },
          { per: "month", usd: 20 },
        ],
      });
      expect(calls).toEqual([
        ["workspace", "open", "dev", "--limit-per-month", "50", "--json"],
        ["workspace", "open", "cloud", "--limit-per-day", "2", "--limit-per-month", "20", "--json"],
      ]);
    }),
  );

  it.effect("passes the repository to check out, with or without a limit", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const workspaces = opened(calls);
      yield* workspaces.act({ name: "dev", action: "open", repo: "example/app" });
      yield* workspaces.act({
        name: "dev",
        action: "open",
        repo: "example/app",
        limit: { per: "day", usd: 5 },
      });
      yield* workspaces.act({ name: "dev", action: "wake", repo: "example/app" });
      expect(calls).toEqual([
        ["workspace", "open", "dev", "--repo", "example/app", "--json"],
        ["workspace", "open", "dev", "--repo", "example/app", "--limit-per-day", "5", "--json"],
        ["workspace", "wake", "dev", "--json"],
      ]);
    }),
  );

  it.effect("sends no limit flag without one, nor on wake", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const workspaces = opened(calls);
      yield* workspaces.act({ name: "dev", action: "open" });
      yield* workspaces.act({ name: "dev", action: "wake", limit: { per: "day", usd: 5 } });
      expect(calls).toEqual([
        ["workspace", "open", "dev", "--json"],
        ["workspace", "wake", "dev", "--json"],
      ]);
    }),
  );
});

describe("makeWorkspaces gatewayKey", () => {
  type Call = { readonly args: ReadonlyArray<string>; readonly stdin: string | undefined };
  const engine = (calls: Array<Call>, stdout = "", code = 0) =>
    makeWorkspaces({
      binary: Effect.succeed("/opt/engine"),
      runProcess: (input) => {
        calls.push({ args: input.args, stdin: input.stdin });
        return Effect.succeed({
          stdout,
          stderr: "",
          code,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
        } as never);
      },
    });

  it.effect("sends the key on stdin and only the gateway's origin as an argument", () =>
    Effect.gen(function* () {
      const calls: Array<Call> = [];
      const result = yield* engine(calls).gatewayKey({
        action: "set",
        url: " https://gateway.example.com/console?x=1 ",
        key: " cg-example-key ",
      });
      expect(result).toEqual({ kind: "done" });
      expect(calls).toEqual([
        {
          args: [
            "workspace",
            "credential",
            "set",
            "--url",
            "https://gateway.example.com",
            "--json",
          ],
          stdin: "cg-example-key\n",
        },
      ]);
    }),
  );

  it.effect("marks a sign-in's key as the account's, and only that one", () =>
    Effect.gen(function* () {
      const calls: Array<Call> = [];
      const key = { action: "set", url: "https://gateway.example.com", key: "k" } as const;
      yield* engine(calls).gatewayKey(key, { last: null });
      yield* engine(calls).gatewayKey(key);
      const sets = calls.filter(({ args }) => args[1] === "credential");
      expect(sets.map(({ args }) => args.includes("--account"))).toEqual([true, false]);
    }),
  );

  it.effect("names the change of a sign-in's key only when no other can be meant", () =>
    Effect.gen(function* () {
      const change = (id: string, state = "applied", key = "gateway.url") => ({ id, key, state });
      const other = (id: string) => change(id, "applied", "dispatch.claude_model");
      const [ours, theirs, older] = [change("cfg-2"), change("cfg-3"), change("cfg-1")];
      const others = Array.from({ length: 50 }, (_, index) => other(`cfg-o${index}`));
      for (const [before, after, expected] of [
        [[], [ours], "cfg-2"],
        [[older], [other("cfg-4"), ours, older], "cfg-2"],
        // Its history is full, and shows no change of the gateway from before.
        [others, [ours, ...others.slice(0, 49)], "cfg-2"],
        [[older], [change("cfg-3", "failed"), ours, older], "cfg-2"],
        // Someone else's just after or before, saved or still on its way.
        [[older], [theirs, ours, older], null],
        [[older], [change("cfg-3", "pending"), ours, older], null],
        [others, [theirs, ours, ...others.slice(0, 48)], null],
        // Ours can be out of sight.
        [[older], [theirs, ...others.slice(0, 49)], null],
        [null, [ours], null],
        [[older], null, null],
      ] as const) {
        const reads = [before, before, after];
        const { gatewayKey, gatewayChange } = makeWorkspaces({
          binary: Effect.succeed("/opt/engine"),
          runProcess: ({ args }) =>
            Effect.sync(() => {
              const shown = args[1] === "history" ? reads.shift() : {};
              const code = shown === null ? 1 : 0;
              return { stdout: JSON.stringify(shown), stderr: "", code } as never;
            }),
        });
        const key = { action: "set", url: "https://gateway.example.com", key: "k" } as const;
        const last = yield* gatewayChange;
        expect(yield* gatewayKey(key, { last })).toEqual({ kind: "done", change: expected });
        expect(reads).toEqual([]);
      }
    }),
  );

  it.effect("sets no sign-in's key over a change it wasn't told of (core#2211)", () =>
    Effect.gen(function* () {
      const change = (id: string, state = "applied") => ({ id, key: "gateway.url", state });
      const [theirs, older] = [change("cfg-2"), change("cfg-1")];
      const saving = change("cfg-2", "pending");
      for (const [seen, now] of [
        [[older], [theirs, older]],
        [[], [theirs]],
        [null, [theirs]],
        // It is still being made, so nobody can have judged the key by it.
        [[saving], [saving]],
        // Engine doesn't say any more, so there can be one.
        [[older], null],
        [[], null],
      ]) {
        const reads = [seen, now];
        const told: Array<string | undefined> = [];
        const { gatewayKey, gatewayChange } = makeWorkspaces({
          binary: Effect.succeed("/opt/engine"),
          runProcess: ({ args }) =>
            Effect.sync(() => {
              if (args[1] !== "history") told.push(args[1]);
              const shown = args[1] === "history" ? reads.shift() : {};
              const code = shown === null ? 1 : 0;
              return { stdout: JSON.stringify(shown), stderr: "", code } as never;
            }),
        });
        const key = { action: "set", url: "https://gateway.example.com", key: "k" } as const;
        const last = yield* gatewayChange;
        expect(yield* gatewayKey(key, { last })).toMatchObject({ kind: "error", moved: true });
        expect(told).toEqual([]);
      }
    }),
  );

  it.effect("refuses an address that isn't https, or a key of several lines, before Engine", () =>
    Effect.gen(function* () {
      const calls: Array<Call> = [];
      const workspaces = engine(calls);
      const address = yield* workspaces.gatewayKey({
        action: "set",
        url: "http://gateway.example.com",
        key: "k",
      });
      const key = yield* workspaces.gatewayKey({
        action: "set",
        url: "https://gateway.example.com",
        key: "a\nb",
      });
      expect([address.kind, key.kind]).toEqual(["error", "error"]);
      expect(calls).toEqual([]);
    }),
  );

  it.effect("gives Engine's reason without the key in it", () =>
    Effect.gen(function* () {
      const calls: Array<Call> = [];
      const stdout = json({
        error: { code: "failed", message: "the gateway refused cg-example-key" },
      });
      const result = yield* engine(calls, stdout, 1).gatewayKey({
        action: "set",
        url: "https://gateway.example.com",
        key: "cg-example-key",
      });
      expect(result).toEqual({
        kind: "error",
        error: { code: "failed", message: "the gateway refused [redacted]" },
      });
    }),
  );

  it.effect("clears the key, and says so when Engine has no such command", () =>
    Effect.gen(function* () {
      const calls: Array<Call> = [];
      expect(yield* engine(calls).gatewayKey({ action: "clear" })).toEqual({ kind: "done" });
      expect(calls[0]?.args).toEqual(["workspace", "credential", "clear", "--json"]);
      const old = yield* engine([], "", 2).gatewayKey({ action: "clear" });
      expect(old.kind).toBe("error");
    }),
  );
});

describe("makeWorkspaces gatewayHeld and gatewayChange", () => {
  /** Engine's answers by command; one it isn't given fails. */
  const engine = (answers: Readonly<Record<string, unknown>>) =>
    makeWorkspaces({
      binary: Effect.succeed("/opt/engine"),
      runProcess: ({ args }) => {
        const answer = answers[args.slice(0, 2).join(" ")];
        return Effect.succeed({
          // `config` prints its JSON over several lines.
          stdout:
            answer === undefined ? "" : JSON.stringify(answer, null, args[0] === "config" ? 1 : 0),
          stderr: "",
          code: answer === undefined ? 1 : 0,
        } as never);
      },
    });
  const GATEWAY = "https://gateway.example.com";
  const CONFIGURED = { "gateway.url": `${GATEWAY}/v1`, "gateway.key_file": "configured" };
  const CLOUD = {
    ...DEFAULTS,
    provider: "cloud",
    credential: { state: "account", gateway: "https://console.example.com" },
  };
  const ONTO_IT = { opensCloud: false };
  const held = (state: string, gateway: string | null) => ({
    ...DEFAULTS,
    credential: { state, gateway },
  });

  it.effect("says whose key it is only as far as Engine does", () =>
    Effect.gen(function* () {
      for (const [defaults, settings, expected] of [
        [held("account", GATEWAY), undefined, { origin: GATEWAY, account: true, ...ONTO_IT }],
        [held("key_file", GATEWAY), undefined, { origin: GATEWAY, account: false, ...ONTO_IT }],
        // The gateway refuses the key.
        [held("none", GATEWAY), undefined, { origin: GATEWAY, account: null, ...ONTO_IT }],
        [held("none", null), CONFIGURED, { origin: GATEWAY, account: null, ...ONTO_IT }],
        [CLOUD, CONFIGURED, { origin: GATEWAY, account: null, opensCloud: true }],
        [
          CLOUD,
          { ...CONFIGURED, "gateway.key_file": "not configured" },
          { origin: null, account: null, opensCloud: true },
        ],
        [CLOUD, undefined, null],
        [undefined, CONFIGURED, null],
      ] as const)
        expect(
          yield* engine({ "workspace defaults": defaults, "config get": settings }).gatewayHeld,
        ).toEqual(expected);
    }),
  );

  it.effect("names the gateway's last change, not one that failed or another setting's", () =>
    Effect.gen(function* () {
      const change = (id: string, key: string, new_value: string, state = "applied") => ({
        id,
        key,
        new_value,
        state,
      });
      const history = [
        change("cfg-5", "gateway+dispatch", "init --model-key"),
        change("cfg-4", "gateway.url", `${GATEWAY}:8443/v1`, "failed"),
        change("cfg-3", "gateway.url", "(cleared by workspace credential clear, key removed)"),
        change("cfg-2", "gateway.url", `${GATEWAY}/v1 (key changed by workspace credential set)`),
      ];
      const last = (shown: ReadonlyArray<unknown>) =>
        engine({ "config history": shown }).gatewayChange;
      expect(yield* last(history)).toEqual({ id: "cfg-5", origin: null });
      expect(yield* last(history.slice(1))).toEqual({ id: "cfg-3", origin: null });
      expect(yield* last(history.slice(3))).toEqual({ id: "cfg-2", origin: GATEWAY });
      const other = change("cfg-6", "dispatch.claude_model", "opus");
      expect(yield* last([other])).toEqual({ id: null, origin: null });
      // Named before it is made, and left so when Engine is stopped at it.
      const saving = {
        ...change("cfg-7", "gateway.url", `${GATEWAY}/v1 (key changed)`, "pending"),
        created: "1970-01-01T00:00:00+00:00",
      };
      const pending = { id: "cfg-7", origin: GATEWAY, pending: true };
      expect(yield* last([saving, ...history])).toEqual(pending);
      yield* TestClock.adjust("6 minutes");
      expect(yield* last([saving, ...history])).toBeNull();
      expect(yield* last([...history, saving])).toEqual({ id: "cfg-5", origin: null });
      // It goes back 50 changes: the gateway's may be older.
      expect(yield* last(Array.from({ length: 50 }, () => other))).toBeNull();
      // Shown to the owner only.
      expect(yield* engine({}).gatewayChange).toBeNull();
    }),
  );
});

describe("makeWorkspaces agentAccess", () => {
  const engine = (calls: Array<ReadonlyArray<string>>, stdout: string, code = 0) =>
    makeWorkspaces({
      binary: Effect.succeed("/opt/engine"),
      runProcess: (input) => {
        calls.push(input.args);
        return Effect.succeed({
          stdout,
          stderr: "",
          code,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
        } as never);
      },
    });
  const set = (on: boolean) =>
    json({
      set: { name: "dev", item: "agent-access", state: on ? "on" : "off", agent_access: on },
    });

  it.effect("turns a workspace's agent access on and off with Engine's set command", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      expect(yield* engine(calls, set(true)).agentAccess({ name: "dev", on: true })).toEqual({
        kind: "set",
        agentAccess: true,
      });
      expect(yield* engine(calls, set(false)).agentAccess({ name: "dev", on: false })).toEqual({
        kind: "set",
        agentAccess: false,
      });
      expect(calls).toEqual([
        ["workspace", "set", "dev", "agent-access", "on", "--json"],
        ["workspace", "set", "dev", "agent-access", "off", "--json"],
      ]);
    }),
  );

  it.effect("turns it on with the digest the person was shown, and off without one", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      expect(
        yield* engine(calls, set(true)).agentAccess({ name: "dev", on: true, confirm: DIGEST }),
      ).toEqual({ kind: "set", agentAccess: true });
      yield* engine(calls, set(false)).agentAccess({ name: "dev", on: false, confirm: DIGEST });
      expect(calls).toEqual([
        ["workspace", "set", "dev", "agent-access", "on", "--confirm", DIGEST, "--json"],
        ["workspace", "set", "dev", "agent-access", "off", "--json"],
      ]);
    }),
  );

  it.effect("asks Engine for the disclosure with --disclosure", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      expect(yield* engine(calls, disclosureLine()).agentAccessDisclosure({ name: "dev" })).toEqual(
        { kind: "disclosure", text: DISCLOSURE_TEXT, sha256: DIGEST },
      );
      expect(calls).toEqual([
        ["workspace", "set", "dev", "agent-access", "--disclosure", "--json"],
      ]);
    }),
  );
});

const DIGEST = "0123456789abcdef".repeat(4);
// Engine's disclosure, as workspace_agent_confirm.go words it, for an example workspace.
const DISCLOSURE_TEXT = [
  "Turn on agent access to workspace dev (id wsp-0123456789abcdef01234567, record 0a1b2c3d4e5f), you@example.com's.",
  "What becomes readable: an agent's exec runs commands inside this workspace as you.",
  "Who can turn it off: you@example.com, at any time.",
].join("\n\n");
const disclosureLine = (fields: Record<string, unknown> = {}) =>
  json({
    disclosure: {
      name: "dev",
      id: "wsp-0123456789abcdef01234567, record 0a1b2c3d4e5f",
      person: "you@example.com",
      agent_access: false,
      text: DISCLOSURE_TEXT,
      sha256: DIGEST,
      confirm: `libraos-engine workspace set dev agent-access on --confirm ${DIGEST}`,
      ...fields,
    },
  });

describe("workspaceAgentAccessDisclosureOf", () => {
  it("keeps Engine's text exactly as written, with its digest", () => {
    expect(workspaceAgentAccessDisclosureOf(ok(disclosureLine()))).toEqual({
      kind: "disclosure",
      text: DISCLOSURE_TEXT,
      sha256: DIGEST,
    });
  });

  it("says an Engine that rejects --disclosure turns it on only at a terminal", () => {
    // An Engine before --disclosure, with --json, prints its usage error as a JSON line.
    const older = {
      stdout: `${JSON.stringify({
        error: {
          code: "usage",
          message:
            "workspace set: flag provided but not defined: -disclosure\nusage: libraos-engine workspace set NAME agent-access on|off [--json]",
        },
      })}\n`,
      stderr: "",
      code: 2,
    };
    expect(workspaceAgentAccessDisclosureOf(older)).toEqual({ kind: "unsupported" });
    expect(
      workspaceAgentAccessDisclosureOf({
        stdout: "",
        stderr: "flag provided but not defined: -disclosure",
        code: 2,
      }),
    ).toEqual({ kind: "unsupported" });
  });

  it("passes any other usage refusal on, rather than taking it for an older Engine", () => {
    expect(
      workspaceAgentAccessDisclosureOf(
        refused(
          "usage",
          "workspace set NAME agent-access --disclosure takes no on, off or --confirm",
        ),
      ),
    ).toEqual({
      kind: "error",
      error: {
        code: "failed",
        message: "workspace set NAME agent-access --disclosure takes no on, off or --confirm",
      },
    });
  });

  it("passes Engine's refusal on with its code", () => {
    expect(workspaceAgentAccessDisclosureOf(refused("agent_not_allowed", "Not here."))).toEqual({
      kind: "error",
      error: { code: "agent_not_allowed", message: "Not here." },
    });
    expect(workspaceAgentAccessDisclosureOf(refused("not_workspace_person", "Not yours."))).toEqual(
      { kind: "error", error: { code: "not_workspace_person", message: "Not yours." } },
    );
  });

  it("offers nothing to confirm when the text or its digest can't be read whole", () => {
    for (const fields of [
      { sha256: "not-a-digest" },
      { sha256: DIGEST.slice(1) },
      { text: "" },
      { text: 42 },
      { text: "x".repeat(16_001) },
    ])
      expect(workspaceAgentAccessDisclosureOf(ok(disclosureLine(fields)))).toMatchObject({
        kind: "error",
        error: { code: "failed" },
      });
    expect(
      workspaceAgentAccessDisclosureOf({ stdout: disclosureLine(), stderr: "", code: 1 }),
    ).toMatchObject({ kind: "error", error: { code: "failed" } });
    expect(workspaceAgentAccessDisclosureOf(ok("{}"))).toMatchObject({ kind: "error" });
  });
});

describe("workspaceAgentAccessOf", () => {
  it("passes Engine's refusal on with its code", () => {
    expect(
      workspaceAgentAccessOf(refused("agent_not_allowed", "Turn it on at your own terminal.")),
    ).toEqual({
      kind: "error",
      error: { code: "agent_not_allowed", message: "Turn it on at your own terminal." },
    });
    expect(workspaceAgentAccessOf(refused("not_workspace_person", "Not yours."))).toEqual({
      kind: "error",
      error: { code: "not_workspace_person", message: "Not yours." },
    });
  });

  it("says when the digest is not that of the workspace's text as it is now", () => {
    expect(
      workspaceAgentAccessOf(refused("disclosure_mismatch", "agent access was not changed")),
    ).toEqual({
      kind: "error",
      error: { code: "disclosure_mismatch", message: "agent access was not changed" },
    });
  });

  it("says to update an Engine without the switch, and fails on what it can't read", () => {
    expect(
      workspaceAgentAccessOf({ stdout: "", stderr: 'unknown command "set"', code: 2 }),
    ).toMatchObject({ error: { code: "engine_older" } });
    expect(workspaceAgentAccessOf(ok("{}"))).toMatchObject({ error: { code: "failed" } });
    expect(
      workspaceAgentAccessOf(ok(JSON.stringify({ set: { name: "dev", agent_access: "on" } }))),
    ).toMatchObject({ error: { code: "failed" } });
  });
});

describe("gatewayOriginOf", () => {
  it("takes https and loopback http, and nothing carrying a sign-in", () => {
    expect(gatewayOriginOf("http://127.0.0.1:8080/x")).toBe("http://127.0.0.1:8080");
    expect(gatewayOriginOf("https://user:pw@gateway.example.com")).toBeNull();
    expect(gatewayOriginOf("gateway.example.com")).toBeNull();
  });
});

describe("savedGatewayKeyInput", () => {
  it("sends a saved gateway's own address and key, and leaves one with no key to be refused", () => {
    const use = { action: "use", gatewayId: "gw-1" } as const;
    expect(savedGatewayKeyInput(use, { base: "https://gateway.example.com/v1", key: "k" })).toEqual(
      { action: "set", url: "https://gateway.example.com/v1", key: "k" },
    );
    expect(savedGatewayKeyInput(use, { base: "https://gateway.example.com/v1", key: null })).toBe(
      use,
    );
    expect(savedGatewayKeyInput(use, null)).toBe(use);
  });
});

describe("workspaceTaskOf", () => {
  const out = (stdout: string, code = 0, stderr = "") => ({ stdout, stderr, code });
  // `handoff show ID --json` inside, as `workspace task` passes it on.
  const SHOW = {
    id: "hof-1a2b3c",
    state: "done",
    title: "Fix the build",
    body: { goal: "Fix the build" },
    check_cmd: "pnpm test",
    verdict: { verdict: "verified", check: "passed", delivery: null, next: null },
    worker_branch: "agentd/hof-1a2b3c",
    cost: { total: { usd: 1.25, estimate: false } },
    placement: { kind: "workspace", name: "dev" },
  };

  it("reads the task's state, check, branch and cost through this computer's decoder", () => {
    const answer = workspaceTaskOf(
      "hof-1a2b3c",
      out(
        json({
          workspace: "dev",
          id: "hof-1a2b3c",
          updated_at: "2026-12-08T10:00:00Z",
          reachable: true,
          task: SHOW,
          progress: null,
        }),
      ),
    );
    expect(answer).toMatchObject({
      kind: "task",
      reachable: true,
      updatedAt: "2026-12-08T10:00:00Z",
      task: {
        id: "hof-1a2b3c",
        state: "done",
        check: "pnpm test",
        verdict: { check: "passed" },
        branch: "agentd/hof-1a2b3c",
        costUsd: 1.25,
      },
    });
  });

  it("keeps a task not read yet, and a saved workspace's last answer", () => {
    expect(
      workspaceTaskOf(
        "hof-1a2b3c",
        out(
          json({
            workspace: "dev",
            id: "hof-1a2b3c",
            updated_at: null,
            reachable: false,
            task: null,
          }),
        ),
      ),
    ).toEqual({ kind: "task", reachable: false, updatedAt: null, task: null });
  });

  it("passes on Engine's refusal, and refuses an answer about another task or of another shape", () => {
    expect(
      workspaceTaskOf(
        "hof-1a2b3c",
        out(json({ error: { code: "not_found", message: "No such task." } }), 1),
      ),
    ).toEqual({ kind: "error", error: { code: "not_found", message: "No such task." } });
    for (const line of [
      { workspace: "dev", id: "hof-999999", reachable: true, task: SHOW },
      { workspace: "dev", id: "hof-1a2b3c", reachable: true, task: { ...SHOW, id: "hof-999999" } },
      { workspace: "dev", id: "hof-1a2b3c", reachable: true, task: { state: 7 } },
    ])
      expect(workspaceTaskOf("hof-1a2b3c", out(json(line))).kind).toBe("error");
    expect(workspaceTaskOf("hof-1a2b3c", out("", 2, "unknown subcommand task"))).toMatchObject({
      kind: "error",
      error: { code: "engine_older" },
    });
  });
});

describe("workspacePortsOf", () => {
  it("lists each port once in order and leaves out a row that isn't a port", () => {
    expect(
      workspacePortsOf({
        stdout: json({
          ports: [
            { port: 8080, address: "0.0.0.0", process: "node" },
            { port: 3000, address: "127.0.0.1", process: null },
            { port: 3000, address: "::1", process: "vite" },
            { port: "22", address: "0.0.0.0", process: "sshd" },
            { port: 70000, address: "0.0.0.0", process: "x" },
          ],
          skipped: 1,
          updated_at: "2026-12-08T19:00:00Z",
        }),
        stderr: "",
        code: 0,
      }),
    ).toEqual({
      kind: "ports",
      ports: [
        { port: 3000, process: "vite", localAddress: null },
        { port: 8080, process: "node", localAddress: null },
      ],
    });
  });

  it("passes on Engine's refusal, and says to update an Engine without the command", () => {
    expect(
      workspacePortsOf({
        stdout: json({ error: { code: "unreachable", message: "dev is saved." } }),
        stderr: "",
        code: 1,
      }),
    ).toEqual({ kind: "error", error: { code: "unreachable", message: "dev is saved." } });
    const old = workspacePortsOf({ stdout: "", stderr: "unknown command ports", code: 2 });
    expect(old.kind === "error" ? old.error.code : null).toBe("engine_older");
  });
});

describe("workspaceStartOf, a folder Claude Code doesn't trust", () => {
  it("says where to trust it, and keeps Engine's own words", () => {
    const answer = workspaceStartOf("dev", {
      stdout: json({
        error: { code: "folder_not_trusted", message: "claude does not trust /home/ana/app" },
      }),
      stderr: "",
      code: 1,
    });
    expect(answer).toEqual({
      kind: "error",
      error: {
        code: "folder_not_trusted",
        message:
          "The task wasn’t started: the worker doesn’t trust the repository’s folder in workspace dev yet. Trust it once from the workspace’s Terminal, then start the task again. LibraOS Engine said: claude does not trust /home/ana/app",
      },
    });
  });
});
