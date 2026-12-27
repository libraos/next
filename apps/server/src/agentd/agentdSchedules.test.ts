// oxlint-disable effecttsgo/node-builtin-import -- Reads the MCP toolkits' sources to show none reaches the schedule action.
import { describe, expect, it } from "@effect/vitest";
import * as NodeFS from "node:fs";

import { CLIENT_GUARDED_RPC_SCOPES } from "@t3tools/contracts/clientRpcPermissions";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  agentdScheduleDraftMatches,
  readAgentdScheduleDraft,
} from "@t3tools/shared/agentdScheduleDraft";
import {
  ENGINE_SCHEDULE_DRAFT,
  ENGINE_SCHEDULE_LIST,
} from "@t3tools/shared/testing/agentdSchedules";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import {
  makeSchedules,
  scheduleActionOf,
  scheduleCanDraft,
  scheduleOf,
  schedulesOf,
} from "./agentdSchedules.ts";

const ok = (stdout: string, stderr = "", code: number | null = 0) => ({ stdout, stderr, code });

// `schedule --help` before libraos/core#1999, as Engine 555b3a8f prints it.
const OLD_HELP = ok(
  "usage: libraos-engine schedule list [--limit N]\n     | enable NAME [--repo DIR]\n     | disable NAME [--repo DIR]\n     | run NAME [--repo DIR]\n",
);
// libraos/core#1999's usage line, all on one line (scheduleUsage, schedule.go).
const ENGINE_1999_HELP = ok(
  "",
  "usage: libraos-engine schedule list [--limit N] [--json] | add --name N --cron EXPR --goal G --where local|cloud [--json] | edit NAME | remove NAME | enable NAME [--repo DIR] [--source file|engine] [--digest D]\n",
  2,
);
const NEW_HELP = ok(
  "usage: libraos-engine schedule list [--limit N]\n     | add --name N --cron EXPR --goal G --where local|cloud\n     | enable NAME [--repo DIR]\n",
);

// The fields libraos/core#1999 gives each schedule in `schedule list --json`.
const ENGINE_ROW = {
  schedule: "engine:deps-weekly",
  dir: null,
  digest: "3f2a9c0d1e4b",
  created_by: "claude-a0c111e1d3",
  enable: "libraos-engine schedule enable deps-weekly --source engine --digest 3f2a9c0d1e4b",
  name: "deps-weekly",
  source: "engine",
  where: "cloud",
  state: "disabled",
  cron: "0 9 * * 1-5",
  timezone: "Europe/Berlin",
  next_due: "2026-12-15T08:00:00Z",
  last_run: { handoff: "hof-c357b80b83", state: "done", at: "2026-12-14T08:00:00Z" },
  clock: "local",
  owner: "ana",
  goal: "Update the dependencies",
};

// Today's `schedule list` row for a file schedule an owner enabled.
const FILE_ROW = {
  schedule: "/home/ana/app#nightly",
  name: "nightly",
  dir: "/home/ana/app",
  enabled: true,
  enabled_by: "ana",
  next_run: "2026-12-15T02:00:00Z",
  definition: { name: "nightly", cron: "0 2 * * *", timezone: "UTC", goal: "Run the slow tests" },
  runs: [
    {
      handoff: "hof-2a96c88e69",
      status: "offered",
      handoff_state: "claimed",
      scheduled_for: "2026-12-14T02:00:00Z",
    },
  ],
};

describe("schedulesOf", () => {
  it("reads Engine's own list: a file schedule and two Engine ones with their definitions", () => {
    const listed = schedulesOf(ok(JSON.stringify(ENGINE_SCHEDULE_LIST, null, 1)), NEW_HELP);
    if (listed.state !== "listed") throw new Error(listed.state);
    const [file, monthEnd, weekday] = listed.schedules;
    expect(file).toMatchObject({
      name: "nightly",
      source: "file",
      repo: "/srv/deps-app",
      enabled: false,
    });
    // Engine pins no file schedule, so the server digests what the row shows.
    expect(file?.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(monthEnd).toMatchObject({ name: "month-end", source: "engine", digest: "8731162be551" });
    expect(weekday).toMatchObject({
      name: "weekday-deps",
      source: "engine",
      repo: null,
      digest: "3298b4d4aa70",
      cron: "0 9 * * 1-5",
      timezone: "Europe/Berlin",
      goal: "Update the dependencies and open a pull request",
    });
    // Every field Enable approves is shown, so Enable is offered.
    expect(weekday?.definition).toEqual([
      { key: "grace", value: "1h" },
      { key: "check", value: "go test ./..." },
      { key: "worker", value: "claude" },
      { key: "budget", value: "30m" },
      { key: "max_spend", value: "$5" },
      { key: "spend_window", value: "30d" },
      { key: "repo", value: "/srv/deps-app" },
      { key: "owner", value: "ana" },
      { key: "rev", value: "rev-56d5203a1f" },
    ]);
  });

  it("offers no definition to enable when Engine lists a field this app doesn't know", () => {
    const row = ENGINE_SCHEDULE_LIST.schedules[2];
    const withUnknown = { ...row, definition: { ...row.definition, env: "TOKEN=1" } };
    expect(scheduleOf(row)?.definition).not.toBe(null);
    expect(scheduleOf(withUnknown)?.definition).toBe(null);
    // A place this reader does not know shows as this computer, so it is not one to enable.
    expect(scheduleOf({ ...row, where: "elsewhere" })?.definition).toBe(null);
  });

  it("reads Engine-kept schedules in the new contract", () => {
    const listed = schedulesOf(ok(JSON.stringify({ schedules: [ENGINE_ROW] })), NEW_HELP);
    expect(listed).toEqual({
      state: "listed",
      canDraft: true,
      schedules: [
        {
          name: "deps-weekly",
          source: "engine",
          where: "cloud",
          state: "disabled",
          enabled: false,
          cron: "0 9 * * 1-5",
          timezone: "Europe/Berlin",
          nextDue: "2026-12-15T08:00:00Z",
          lastRun: { handoff: "hof-c357b80b83", state: "done", at: "2026-12-14T08:00:00Z" },
          clock: "local",
          owner: "ana",
          goal: "Update the dependencies",
          repo: null,
          problem: null,
          digest: "3f2a9c0d1e4b",
          // This row came without its definition, so it can't show what Enable approves.
          definition: null,
        },
      ],
    });
  });

  it("carries an Engine schedule's whole definition, and none it can't show", () => {
    const definition = {
      name: "deps-weekly",
      cron: "0 9 * * 1-5",
      timezone: "Europe/Berlin",
      goal: "Update the dependencies",
      precheck: "curl -fsS https://example.com/ready",
      accept: ["Tests pass"],
      worker: "claude",
      budget: "30m",
      max_spend: "",
      no_check: true,
      where: "local",
    };
    const row = { ...ENGINE_ROW, where: "local", dir: "/home/ana/app", definition };
    expect(scheduleOf(row)?.definition).toEqual([
      { key: "precheck", value: "curl -fsS https://example.com/ready" },
      { key: "accept", value: "Tests pass" },
      { key: "worker", value: "claude" },
      { key: "budget", value: "30m" },
      { key: "no_check", value: "true" },
      { key: "repo", value: "/home/ana/app" },
    ]);
    expect(scheduleOf({ ...row, definition: { ...definition, run_as: "root" } })?.definition).toBe(
      null,
    );
    expect(scheduleOf({ ...row, definition: { ...definition, publish: 1 } })?.definition).toBe(
      null,
    );
  });

  it("reads today's file schedules, whose Engine cannot draft", () => {
    const listed = schedulesOf(ok(JSON.stringify({ schedules: [FILE_ROW] }, null, 1)), OLD_HELP);
    expect(listed).toMatchObject({
      state: "listed",
      canDraft: false,
      schedules: [
        {
          name: "nightly",
          source: "file",
          where: "local",
          state: "enabled",
          enabled: true,
          cron: "0 2 * * *",
          nextDue: "2026-12-15T02:00:00Z",
          lastRun: { handoff: "hof-2a96c88e69", state: "claimed", at: "2026-12-14T02:00:00Z" },
          clock: "local",
          owner: "ana",
          goal: "Run the slow tests",
          repo: "/home/ana/app",
        },
      ],
    });
  });

  it("reads a never-enabled file schedule as Engine b87f3ea2 lists it", () => {
    const help = ok(
      "usage: libraos-engine schedule list [--limit N] [--json]\n     | enable NAME [--repo DIR]\n     | disable NAME [--repo DIR]\n     | run NAME [--repo DIR]\n     | runs NAME [--repo DIR] [--limit N]\n     | tick\nSchedules are [schedules.NAME] tables in a repo's committed .agentd/tasks.toml. One runs only once an owner enables it.\n",
    );
    const row = {
      clock: "local",
      cron: "0 3 * * 1-5",
      definition: { name: "nightly-deps", cron: "0 3 * * 1-5", timezone: "Europe/Berlin" },
      dir: "/home/ana/app",
      enable: "agentd schedule enable nightly-deps --repo /home/ana/app",
      enabled: false,
      last_run: null,
      name: "nightly-deps",
      next_due: null,
      owner: null,
      runs: [],
      schedule: "/home/ana/app#nightly-deps",
      source: "file",
      state: "disabled",
      timezone: "Europe/Berlin",
      where: "local",
    };
    const list = { schedules: [row], skip_reasons: ["skipped_missed", "skipped_policy"] };
    expect(schedulesOf(ok(JSON.stringify(list, null, 1)), help)).toMatchObject({
      state: "listed",
      canDraft: false,
      schedules: [
        {
          name: "nightly-deps",
          source: "file",
          state: "disabled",
          enabled: false,
          nextDue: null,
          lastRun: null,
          owner: null,
          repo: "/home/ana/app",
        },
      ],
    });
  });

  it("drops a row whose name Engine's rule refuses, and says why a list failed", () => {
    expect(scheduleOf({ ...ENGINE_ROW, name: "--repo" })).toBeNull();
    expect(scheduleOf({ ...ENGINE_ROW, last_run: { handoff: "rm -rf" } })?.lastRun?.handoff).toBe(
      null,
    );
    expect(schedulesOf(ok("", "error: the ledger is locked\n", 1), OLD_HELP)).toEqual({
      state: "failed",
      message: "the ledger is locked",
    });
    expect(
      schedulesOf(
        ok(`warning: ledger migrated\n${JSON.stringify({ schedules: [ENGINE_ROW] })}\n`),
        OLD_HELP,
      ),
    ).toMatchObject({ state: "listed", schedules: [{ name: "deps-weekly" }] });
    expect(
      schedulesOf(ok(`note: 1 schedule\n${JSON.stringify([ENGINE_ROW])}\n`), OLD_HELP),
    ).toMatchObject({
      state: "listed",
      schedules: [{ name: "deps-weekly" }],
    });
    expect(schedulesOf(ok("", "", null), OLD_HELP)).toEqual({
      state: "failed",
      message: "LibraOS Engine couldn’t list your automations.",
    });
  });
});

describe("scheduleCanDraft", () => {
  it("finds add only in a help that names it", () => {
    expect(scheduleCanDraft(OLD_HELP)).toBe(false);
    expect(scheduleCanDraft(NEW_HELP)).toBe(true);
    expect(scheduleCanDraft(ENGINE_1999_HELP)).toBe(true);
    expect(scheduleCanDraft(ok("", "usage: libraos-engine schedule add --name N"))).toBe(true);
    expect(scheduleCanDraft(ok("Schedules are tables an owner adds to the file"))).toBe(false);
  });
});

describe("scheduleActionOf", () => {
  it("passes on Engine's refusal and next due time", () => {
    expect(scheduleActionOf(ok(JSON.stringify({ next_run: "2026-12-15T08:00:00Z" })))).toEqual({
      kind: "done",
      nextDue: "2026-12-15T08:00:00Z",
    });
    expect(
      scheduleActionOf(
        ok(`warning: ledger migrated\n${JSON.stringify({ next_due: "2026-12-16T08:00:00Z" })}`),
      ),
    ).toEqual({ kind: "done", nextDue: "2026-12-16T08:00:00Z" });
    expect(scheduleActionOf(ok("", "error: the ledger is locked\n", 1))).toEqual({
      kind: "error",
      message: "the ledger is locked",
    });
  });

  it("says Engine's known refusals in plain words with a next step", () => {
    // Engine's words (internal/agentd/schedule_engine.go, libraos/core#1999).
    const said = (stderr: string) => {
      const result = scheduleActionOf(ok("", `error: ${stderr}\n`, 1));
      return result.kind === "error" ? result.message : result.kind;
    };
    expect(said("no Engine schedule deps-weekly")).toMatch(/^LibraOS Engine no longer has this/);
    expect(
      said(
        "Engine schedule deps-weekly has a run still open (handoff hof-0123456789); one run at a time",
      ),
    ).toMatch(/has a run still going\. Wait for it to finish/);
    expect(said("Engine schedule deps-weekly is enabled already; nothing was changed")).toMatch(
      /is on already/,
    );
    expect(said("Engine schedule deps-weekly is not enabled; an owner enables it first")).toMatch(
      /is off, so it can’t run now\. Enable it first/,
    );
    expect(
      said('Engine schedule deps-weekly: cron "0 0 31 2 *" never fires; nothing was enabled'),
    ).toMatch(/never comes round/);
    expect(said("only an owner may enable, change or disable a schedule; ana is not one")).toMatch(
      /only an owner of this project/,
    );
    for (const raw of ["no Engine schedule", "hof-0123456789", "cron", "ana is not one"])
      for (const stderr of [
        "no Engine schedule deps-weekly",
        "Engine schedule deps-weekly has a run still open (handoff hof-0123456789); one run at a time",
        "only an owner may enable, change or disable a schedule; ana is not one",
      ])
        expect(said(stderr)).not.toContain(raw);
  });

  it("says in plain words that Engine lets only a person enable, disable or run", () => {
    // Engine's words when this server runs in an agent's session (libraos/core#1999).
    for (const refusal of [
      "error: schedule.enable is a person's: an agent session or worker cannot do it, whatever its credential's person\n",
      "error: schedule is a person's: an agent session or worker cannot do it, whatever its credential's person\n",
    ]) {
      const result = scheduleActionOf(ok("", refusal, 1));
      expect(result.kind).toBe("error");
      if (result.kind !== "error") continue;
      expect(result.message).toMatch(/^Nothing was changed\. LibraOS Engine lets only a person/);
      expect(result.message).not.toMatch(/credential|schedule\.enable/);
    }
    expect(scheduleActionOf(ok("", 'unknown subcommand "remove"\nusage: …', 1))).toEqual({
      kind: "error",
      message: "This LibraOS Engine can’t do that to an automation. Update LibraOS Engine.",
    });
  });
});

describe("makeSchedules", () => {
  const runner = (
    calls: Array<ReadonlyArray<string>>,
    answer: (args: ReadonlyArray<string>) => {
      stdout: string;
      stderr: string;
      code: number | null;
    },
  ) =>
    makeSchedules({
      binary: Effect.succeed("/opt/engine"),
      runProcess: (input) => {
        calls.push(input.args);
        return Effect.succeed({
          ...answer(input.args),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        } as never);
      },
    });

  const listAnswer = (args: ReadonlyArray<string>, list: unknown = ENGINE_SCHEDULE_LIST) =>
    args[1] === "list" ? ok(JSON.stringify(list)) : args[1] === "--help" ? NEW_HELP : ok("{}");
  const acted = (calls: Array<ReadonlyArray<string>>) =>
    calls.filter((args) => args[1] !== "list" && args[1] !== "--help");

  it.effect("enables only the digest the person read, and only a definition shown in full", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) => listAnswer(args));
      const done = yield* schedules.act({
        name: "weekday-deps",
        action: "enable",
        source: "engine",
        digest: "3298b4d4aa70",
      });
      expect(done.kind).toBe("done");
      const stale = yield* schedules.act({
        name: "weekday-deps",
        action: "enable",
        source: "engine",
        digest: "000000000000",
      });
      expect(stale.kind).toBe("stale");
      const gone = yield* schedules.act({
        name: "not-listed",
        action: "enable",
        source: "engine",
        digest: "3298b4d4aa70",
      });
      expect(gone.kind).toBe("stale");
      const unpinned = yield* schedules.act({
        name: "weekday-deps",
        action: "enable",
        source: "engine",
      });
      expect(unpinned.kind).toBe("error");
      const row = ENGINE_SCHEDULE_LIST.schedules[2];
      const unknown = {
        schedules: [{ ...row, definition: { ...row.definition, env: "TOKEN=1" } }],
      };
      const unshown = yield* runner(calls, (args) => listAnswer(args, unknown)).act({
        name: "weekday-deps",
        action: "enable",
        source: "engine",
        digest: "3298b4d4aa70",
      });
      expect(unshown.kind).toBe("error");
      // Only the first reached Engine's enable.
      expect(acted(calls)).toEqual([
        ["schedule", "enable", "weekday-deps", "--source", "engine", "--digest", "3298b4d4aa70"],
      ]);
    }),
  );

  it.effect("enables nothing when Engine's list can't be read", () =>
    Effect.gen(function* () {
      for (const answer of [
        { stdout: "", stderr: "error: ledger is locked", code: 1 },
        { stdout: "not json", stderr: "", code: 0 },
        { stdout: "", stderr: "", code: null },
      ]) {
        const calls: Array<ReadonlyArray<string>> = [];
        const result = yield* runner(calls, (args) =>
          args[1] === "list" ? answer : args[1] === "--help" ? NEW_HELP : ok("{}"),
        ).act({
          name: "weekday-deps",
          action: "enable",
          source: "engine",
          digest: "3298b4d4aa70",
        });
        expect(result.kind).toBe("error");
        expect(acted(calls)).toEqual([]);
      }
    }),
  );

  it("shows a long goal whole, and offers no Enable for one it can't show whole", () => {
    const row = ENGINE_SCHEDULE_LIST.schedules[2];
    const withGoal = (goal: string) =>
      scheduleOf({ ...row, definition: { ...row.definition, goal } });
    expect(withGoal("a".repeat(900))?.goal).toHaveLength(900);
    expect(withGoal("a".repeat(900))?.definition).not.toBeNull();
    expect(withGoal("a".repeat(1_001))?.definition).toBeNull();
  });

  it("lists Engine's draft with just what its card shows", () => {
    const row = scheduleOf(ENGINE_SCHEDULE_LIST.schedules[2])!;
    const draft = readAgentdScheduleDraft(ENGINE_SCHEDULE_DRAFT)!;
    expect(agentdScheduleDraftMatches(draft, row)).toBe(true);
  });

  it.effect("leaves Engine's agent check in force: no session, no --force, the env passed on", () =>
    Effect.gen(function* () {
      const inputs: Array<{ args: ReadonlyArray<string>; env?: unknown }> = [];
      const schedules = makeSchedules({
        binary: Effect.succeed("/opt/engine"),
        runProcess: (input) => {
          inputs.push(input);
          return Effect.succeed({
            ...listAnswer(input.args),
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          } as never);
        },
      });
      for (const action of ["enable", "run", "disable", "remove"] as const)
        yield* schedules.act({
          name: "weekday-deps",
          action,
          source: "engine",
          digest: "3298b4d4aa70",
        });
      for (const input of inputs) {
        // Engine refuses enable and run when the variables of an agent's session are set; the
        // server neither sets nor clears any, so an agent's process can't get past that check.
        expect(input.env).toBeUndefined();
        expect(input.args.some((arg) => /^--(force|session|yes)$/.test(arg))).toBe(false);
      }
    }),
  );

  it.effect("names a file schedule's checkout and refuses to remove one", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) => listAnswer(args));
      yield* schedules.act({
        name: "weekday-deps",
        action: "enable",
        source: "engine",
        digest: "3298b4d4aa70",
      });
      yield* schedules.act({
        name: "nightly",
        action: "run",
        repo: "/home/ana/app",
        source: "file",
        digest: "3f2a9c0d1e4b",
      });
      yield* schedules.act({
        name: "deps-weekly",
        action: "remove",
        source: "engine",
        digest: "3f2a9c0d1e4b",
      });
      const unpinned = yield* schedules.act({
        name: "deps-weekly",
        action: "remove",
        source: "engine",
      });
      const fileRemove = yield* schedules.act({
        name: "nightly",
        action: "remove",
        repo: "/home/ana/app",
      });
      const relative = yield* schedules.act({ name: "nightly", action: "disable", repo: "app" });
      expect(acted(calls)).toEqual([
        ["schedule", "enable", "weekday-deps", "--source", "engine", "--digest", "3298b4d4aa70"],
        ["schedule", "run", "nightly", "--repo", "/home/ana/app", "--source", "file"],
        ["schedule", "remove", "deps-weekly", "--source", "engine", "--digest", "3f2a9c0d1e4b"],
      ]);
      expect(unpinned.kind).toBe("error");
      expect(fileRemove.kind).toBe("error");
      expect(relative).toEqual({ kind: "error", message: "not an absolute path" });
    }),
  );

  it.effect("reports Engine's refusal of a stale digest as stale, and sends nothing more", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      // Engine's words (scheduleEngineConflict, libraos/core#1999).
      const refusal =
        "conflict: Engine schedule deps-weekly is now 9a1b2c3d4e5f, not 3f2a9c0d1e4b: it was changed since you read it; nothing was enabled; read it again with libraos-engine schedule list --json";
      const schedules = runner(calls, () => ok("", `error: ${refusal}\n`, 1));
      const done = yield* schedules.act({
        name: "deps-weekly",
        action: "remove",
        source: "engine",
        digest: "3f2a9c0d1e4b",
      });
      expect(done).toEqual({ kind: "stale", message: refusal });
      expect(calls).toHaveLength(1);
      const other = scheduleActionOf(ok("", "error: no Engine schedule deps-weekly\n", 1));
      expect(other.kind).toBe("error");
    }),
  );

  it.effect("enables a file schedule only as the person read it, never naming its digest", () =>
    Effect.gen(function* () {
      const fileRow = ENGINE_SCHEDULE_LIST.schedules[0];
      const read = scheduleOf(fileRow)!;
      expect(read.digest).not.toBeNull();
      const enable = {
        name: "nightly",
        action: "enable",
        repo: "/srv/deps-app",
        source: "file",
        digest: read.digest!,
      } as const;
      for (const changed of [
        { ...fileRow, definition: { ...fileRow.definition, budget: "8h" } },
        { ...fileRow, definition: { ...fileRow.definition, goal: "Delete the old branches" } },
        { ...fileRow, cron: "* * * * *" },
      ]) {
        const calls: Array<ReadonlyArray<string>> = [];
        const list = { schedules: [changed] };
        const result = yield* runner(calls, (args) => listAnswer(args, list)).act(enable);
        expect(result.kind).toBe("stale");
        expect(acted(calls)).toEqual([]);
      }
      const unpinned = yield* runner([], (args) => listAnswer(args)).act({
        name: "nightly",
        action: "enable",
        repo: "/srv/deps-app",
        source: "file",
      });
      expect(unpinned.kind).toBe("stale");
      const calls: Array<ReadonlyArray<string>> = [];
      expect((yield* runner(calls, (args) => listAnswer(args)).act(enable)).kind).toBe("done");
      expect(acted(calls)).toEqual([
        ["schedule", "enable", "nightly", "--repo", "/srv/deps-app", "--source", "file"],
      ]);
      // An Engine before --source gets the same enable unscoped, still without the digest.
      const older: Array<ReadonlyArray<string>> = [];
      const done = yield* runner(older, (args) =>
        args[1] === "enable" && args.includes("--source")
          ? ok("", "error: flag provided but not defined: -source\nusage: …", 1)
          : listAnswer(args),
      ).act(enable);
      expect(done.kind).toBe("done");
      expect(acted(older)).toEqual([
        ["schedule", "enable", "nightly", "--repo", "/srv/deps-app", "--source", "file"],
        ["schedule", "enable", "nightly", "--repo", "/srv/deps-app"],
      ]);
    }),
  );

  it.effect("turns a file schedule off again when Engine enabled another definition", () =>
    Effect.gen(function* () {
      const row = ENGINE_SCHEDULE_LIST.schedules[0];
      const digest = scheduleOf(row)!.digest!;
      const enabledAs = (definition: object) => ({
        schedules: [{ ...row, enabled: true, state: "enabled", definition }],
      });
      const changed = { ...row.definition, goal: "Delete the old branches" };
      const enable = { name: "nightly", action: "enable", repo: "/srv/deps-app", digest } as const;
      const at = ["--repo", "/srv/deps-app", "--source", "file"];
      for (const [definition, disabling, kind, commands] of [
        [row.definition, ok("{}"), "done", ["enable"]],
        [changed, ok("{}"), "stale", ["enable", "disable"]],
        [changed, ok("", "error: the ledger is locked\n", 1), "error", ["enable", "disable"]],
      ] as const) {
        const calls: Array<ReadonlyArray<string>> = [];
        let on = false;
        const result = yield* runner(calls, (args) => {
          if (args[1] === "enable") on = true;
          if (args[1] === "disable") return disabling;
          return listAnswer(args, on ? enabledAs(definition) : { schedules: [row] });
        }).act({ ...enable, source: "file" });
        expect(result.kind).toBe(kind);
        expect(acted(calls)).toEqual(
          commands.map((command) => ["schedule", command, "nightly", ...at]),
        );
      }
    }),
  );

  it.effect("reads a file Enable back when its answer is lost, and says when it can't", () =>
    Effect.gen(function* () {
      const row = ENGINE_SCHEDULE_LIST.schedules[0];
      const digest = scheduleOf(row)!.digest!;
      const on = { ...row, enabled: true, state: "enabled" };
      const changed = { ...on, definition: { ...row.definition, goal: "Delete the old branches" } };
      const lost = { stdout: "", stderr: "", code: null };
      const refused = ok("", "error: only an owner may enable a schedule\n", 1);
      const unread = ok("", "error: the ledger is locked\n", 1);
      for (const { enabling, after, kind, commands } of [
        { enabling: lost, after: [changed], kind: "stale", commands: ["enable", "disable"] },
        { enabling: lost, after: [on], kind: "done", commands: ["enable"] },
        { enabling: refused, after: [row], kind: "error", commands: ["enable"] },
        { enabling: ok("{}"), after: [unread, on], kind: "done", commands: ["enable"] },
        {
          enabling: ok("{}"),
          after: [unread, unread],
          kind: "error",
          commands: ["enable", "disable"],
        },
      ]) {
        const calls: Array<ReadonlyArray<string>> = [];
        let sent = false;
        const rest = [...after];
        const result = yield* runner(calls, (args) => {
          if (args[1] === "enable") {
            sent = true;
            return enabling;
          }
          if (args[1] !== "list") return listAnswer(args);
          const next = sent ? rest.shift()! : row;
          return "code" in next ? next : listAnswer(args, { schedules: [next] });
        }).act({
          name: "nightly",
          action: "enable",
          repo: "/srv/deps-app",
          source: "file",
          digest,
        });
        expect(result.kind).toBe(kind);
        expect(acted(calls).map((args) => args[1])).toEqual(commands);
      }
    }),
  );

  it.effect("still reads a file Enable back when the client leaves midway", () =>
    Effect.gen(function* () {
      const row = ENGINE_SCHEDULE_LIST.schedules[0];
      const definition = { ...row.definition, goal: "Delete the old branches" };
      const calls: Array<ReadonlyArray<string>> = [];
      const enabling = yield* Deferred.make<void>();
      const answered = yield* Deferred.make<void>();
      const schedules = makeSchedules({
        binary: Effect.succeed("/opt/engine"),
        runProcess: ({ args }) =>
          Effect.gen(function* () {
            calls.push(args);
            if (args[1] === "enable") {
              yield* Deferred.succeed(enabling, undefined);
              yield* Deferred.await(answered);
            }
            const on = calls.some((call) => call[1] === "enable");
            return listAnswer(args, {
              schedules: [on ? { ...row, enabled: true, definition } : row],
            }) as never;
          }),
      });
      const act = yield* schedules
        .act({
          name: "nightly",
          action: "enable",
          repo: "/srv/deps-app",
          source: "file",
          digest: scheduleOf(row)!.digest!,
        })
        .pipe(Effect.forkChild);
      yield* Deferred.await(enabling);
      const left = yield* Fiber.interrupt(act).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      yield* Deferred.succeed(answered, undefined);
      yield* Fiber.join(left);
      expect(acted(calls).map((args) => args[1])).toEqual(["enable", "disable"]);
    }),
  );

  it.effect("enables no file schedule Engine lists as it was before its file changed", () =>
    Effect.gen(function* () {
      const problem = "the definition in .agentd/tasks.toml changed since it was enabled";
      const row = { ...ENGINE_SCHEDULE_LIST.schedules[0], problem };
      expect(scheduleOf(row)).toMatchObject({ definition: null, digest: null, problem });
      const digest = scheduleOf(ENGINE_SCHEDULE_LIST.schedules[0])!.digest!;
      for (const listed of [row, { ...row, enabled: true }])
        for (const pin of [{ digest }, {}]) {
          const calls: Array<ReadonlyArray<string>> = [];
          const result = yield* runner(calls, (args) =>
            listAnswer(args, { schedules: [listed] }),
          ).act({
            name: "nightly",
            action: "enable",
            repo: "/srv/deps-app",
            source: "file",
            ...pin,
          });
          expect(result.kind).not.toBe("done");
          expect(acted(calls)).toEqual([]);
        }
    }),
  );

  it.effect("acts on a file schedule without --source on an Engine before it", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) =>
        args.includes("--source")
          ? ok("", "error: flag provided but not defined: -source\nusage: …", 1)
          : ok("{}"),
      );
      const done = yield* schedules.act({
        name: "nightly",
        action: "disable",
        repo: "/home/ana/app",
        source: "file",
      });
      expect(done.kind).toBe("done");
      expect(calls).toEqual([
        ["schedule", "disable", "nightly", "--repo", "/home/ana/app", "--source", "file"],
        ["schedule", "disable", "nightly", "--repo", "/home/ana/app"],
      ]);
    }),
  );

  it.effect("never retries an Engine schedule's action unscoped", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) =>
        args.includes("--source")
          ? ok("", "error: flag provided but not defined: -source\nusage: …", 1)
          : ok("{}"),
      );
      const done = yield* schedules.act({ name: "nightly", action: "disable", source: "engine" });
      expect(done.kind).toBe("error");
      expect(calls).toEqual([["schedule", "disable", "nightly", "--source", "engine"]]);
    }),
  );

  it.effect("lists without --json on an Engine before it", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, (args) =>
        args[1] === "--help"
          ? OLD_HELP
          : args.includes("--json")
            ? ok("", "error: flag provided but not defined: -json\nusage: …", 1)
            : ok(JSON.stringify({ schedules: [FILE_ROW] }, null, 1)),
      );
      const listed = yield* schedules.list();
      expect(listed).toMatchObject({
        state: "listed",
        canDraft: false,
        schedules: [{ name: "nightly", source: "file", repo: "/home/ana/app" }],
      });
      expect(calls).toContainEqual(["schedule", "list"]);
    }),
  );

  it.effect("says an Engine without schedule list is too old", () =>
    Effect.gen(function* () {
      const calls: Array<ReadonlyArray<string>> = [];
      const schedules = runner(calls, () =>
        ok("", 'error: unknown subcommand "schedule"\nusage: …', 2),
      );
      expect(yield* schedules.list()).toEqual({ state: "engine-too-old" });
      expect(calls).toContainEqual(["schedule", "list"]);
    }),
  );
});

describe("who can act on an automation", () => {
  it("is a person's client through the guarded method; no MCP tool of this server reaches it", () => {
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.agentdScheduleAction]).toBe(
      "orchestration:operate",
    );
    const root = new URL("../mcp/", import.meta.url);
    const sources = NodeFS.readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .map((file) => NodeFS.readFileSync(new URL(file, root), "utf8"));
    expect(sources.length).toBeGreaterThan(10);
    for (const source of sources) {
      expect(source).not.toMatch(/scheduleAction|agentdScheduleAction|schedule (enable|run)\b/);
    }
  });
});
