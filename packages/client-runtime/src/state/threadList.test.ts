import * as DateTime from "effect/DateTime";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { partitionThreadList, sessionSection, sessionSummary } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });
});

it("does not double count an older settled thread mounted by search or mix identical project IDs across machines", () => {
  const now = "2026-04-10T00:00:00.000Z";
  const base = shell("old", null);
  const row = {
    ...base,
    settledOverride: "settled" as const,
    settledAt: "2026-04-01T00:00:00.000Z",
  };
  const older = {
    ...row,
    source: {
      ...base.source,
      lineage: base.lineage,
      settledOverride: row.settledOverride,
      settledAt: DateTime.makeUnsafe(row.settledAt),
    },
  };
  const remote = { ...row, environmentId: EnvironmentId.make("remote") };
  const summary = sessionSummary(
    [older, remote, { ...base, hasPendingApprovals: true, id: ThreadId.make("other") }],
    new Map([
      [
        base.environmentId,
        {
          older: {
            before: now,
            beforeMs: Date.parse(now),
            counts: new Map([[base.projectId, 15]]),
          },
          pages: { reads: [], frontier: null, status: "ready" },
        },
      ],
    ]),
    now,
  );
  expect(summary.settledCount([base])).toBe(15);
  expect(summary.settledCount([remote])).toBe(1);
  expect(summary.settledCount([base, remote])).toBe(16);
  expect(summary.attention).toBe(1);
});

it("lists an idle thread as active and a running thread that waits on another thread as working", () => {
  const now = "2026-04-10T00:00:00.000Z";
  const runtime = (status: "idle" | "running") =>
    ({ status }) as NonNullable<EnvironmentThreadShell["runtime"]>;
  const idle = { ...shell("idle", null), runtime: runtime("idle") };
  const blocked = {
    ...shell("blocked", null),
    runtime: runtime("running"),
    blockedOnThreadWait: true,
  };
  expect(sessionSection(idle, now)).toBe("active");
  expect(sessionSection(blocked, now)).toBe("working");
});

it("keeps a held completion and a run on a reconnecting machine in working", () => {
  const now = "2026-04-10T00:00:00.000Z";
  const base = shell("held", null);
  const idle = { status: "idle" } as NonNullable<EnvironmentThreadShell["runtime"]>;
  const running = { ...idle, status: "running" as const };
  const command = (awaited: boolean) =>
    [{ kind: "command", awaited }] as unknown as EnvironmentThreadShell["pendingBackgroundTasks"];
  const section = (over: Partial<EnvironmentThreadShell>) =>
    sessionSection({ ...base, ...over }, now);
  expect(section({ runtime: idle, pendingBackgroundTasks: command(true) })).toBe("working");
  expect(section({ runtime: idle, pendingBackgroundTasks: command(false) })).toBe("active");
  for (const connectionPhase of ["connecting", "reconnecting", "offline"] as const) {
    expect(section({ runtime: running, connectionPhase })).toBe("working");
    expect(section({ runtime: idle, connectionPhase })).toBe("active");
  }
});

it("counts and lists a settled thread under a snooze as settled", () => {
  const now = "2026-04-10T00:00:00.000Z";
  const thread = {
    ...shell("both", "2026-05-01T00:00:00.000Z"),
    settledOverride: "settled" as const,
    settledAt: "2026-04-09T00:00:00.000Z",
  };
  expect(sessionSection(thread, now)).toBe("settled");
  expect(sessionSummary([thread], new Map(), now).settledCount([thread])).toBe(1);
});
