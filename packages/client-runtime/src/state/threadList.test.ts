import * as DateTime from "effect/DateTime";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { threadKey } from "./entities.ts";
import {
  delegatedUnderShownParent,
  inboxThreads,
  partitionThreadList,
  sessionProjectKey,
  sessionSection,
  sessionSummary,
} from "./threadList.ts";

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

it("chooses the Inbox's rows before it sorts them, so settled threads cost no sort", () => {
  const now = "2026-04-10T00:00:00.000Z";
  let settledReads = 0;
  const settled = Array.from({ length: 3 }, (_, index) => ({
    ...shell(`settled-${index}`, null),
    runtime: null,
    settledOverride: "settled" as const,
    get settledAt() {
      settledReads++;
      return "2026-04-01T00:00:00.000Z";
    },
  }));
  const older = { ...shell("older", null), runtime: null, updatedAt: "2026-04-02T00:00:00.000Z" };
  const newer = { ...shell("newer", null), runtime: null, updatedAt: "2026-04-03T00:00:00.000Z" };
  const active = inboxThreads([...settled, older, newer], now).find((s) => s.section === "active");
  expect(active?.threads.map((thread) => thread.id)).toEqual(["newer", "older"]);
  expect(settledReads).toBe(0);
});

it("lists and counts a delegated task on its own when the view leaves out its parent", () => {
  const now = "2026-04-10T00:00:00.000Z";
  const parent = {
    ...shell("parent", null),
    runtime: null,
    projectId: ProjectId.make("parent-project"),
  };
  const child = {
    ...shell("child", null),
    runtime: null,
    projectId: ProjectId.make("child-project"),
    delegatedFrom: { environmentId: parent.environmentId, threadId: parent.id, title: "Parent" },
    settledOverride: "settled" as const,
    settledAt: "2026-04-01T00:00:00.000Z",
  };
  const key = threadKey({ environmentId: child.environmentId, threadId: child.id });
  const under = new Set([key]);
  const threads = [parent, child];
  expect(delegatedUnderShownParent(threads, under, () => true)).toEqual(under);
  expect(delegatedUnderShownParent(threads, under, () => false).size).toBe(0);

  const summary = (
    delegated: EnvironmentThreadShell,
    projects: EnvironmentThreadShell[] = [parent, child],
  ) =>
    sessionSummary([parent, delegated], new Map(), now, {
      projectKeys: new Set(projects.map(sessionProjectKey)),
      delegatedUnderParent: under,
    });
  // Its own project's Settled page lists it; a page that also holds the parent does not.
  expect(summary(child).settledCount([child])).toBe(1);
  expect(summary(child).settledCount([child, parent])).toBe(0);
  const asking = { ...child, settledOverride: null, hasPendingApprovals: true };
  expect(summary(asking).attention).toBe(0);
  expect(summary(asking, [child]).attention).toBe(1);
});
