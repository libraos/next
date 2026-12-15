import { describe, expect, it } from "vite-plus/test";

import {
  agentdTaskIdFromHash,
  agentdTaskLink,
  agentdTaskApprovals,
  agentdTaskBelongsToProject,
  agentdTaskBudgetUse,
  agentdTaskSection,
  agentdTasksNeedingApproval,
  finishedAgentdTaskCheck,
  finishedAgentdTaskLabel,
  isFinishedAgentdTask,
  isQueuedAgentdTask,
  isStuckAgentdTask,
  queuedAgentdTaskReason,
  queuedAgentdTaskWait,
  runningAgentdTaskLabel,
} from "./backgroundTasks.logic";

describe("background task states", () => {
  it.each([
    ["offered", null, false, "local", true],
    ["offered", null, true, "local", false],
    ["offered", "blocked", false, "local", false],
    ["offered", null, false, "cloud", false],
    ["blocked", null, false, "local", false],
    ["done", null, false, "local", false],
  ] as const)(
    "classifies %s / %s / %s / %s as queued: %s",
    (state, workerState, workerRunning, runsOn, queued) => {
      expect(isQueuedAgentdTask({ state, workerState, workerRunning, runsOn })).toBe(queued);
    },
  );

  it.each([
    [null, "Won't start on its own: no agent chosen"],
    ["Codex", "Waiting for a Codex worker"],
    ["Claude Code", "Waiting for a Claude Code worker"],
  ])("explains why a task with agent %s is queued", (worker, reason) => {
    expect(queuedAgentdTaskReason(worker)).toBe(reason);
  });

  it.each([
    [null, null, false],
    [-60_000, "Queued for less than a minute", false],
    [60_000, "Queued for 1 minute", false],
    [20 * 60_000, "Queued for 20 minutes", false],
    [2 * 3_600_000, "Queued for 2 hours", false],
    [86_400_000, "Queued for 1 day", false],
    [86_400_001, "Queued for 1 day", true],
    [4 * 86_400_000, "Queued for 4 days", true],
  ])("describes a wait of %s ms", (elapsed, label, long) => {
    const now = Date.UTC(2026, 10, 24);
    const created = elapsed === null ? null : new Date(now - elapsed).toISOString();
    expect(queuedAgentdTaskWait(created, now)).toEqual({ label, long });
  });

  it.each([
    ["offered", false],
    ["claimed", false],
    ["blocked", false],
    ["held", false],
    ["done", true],
    ["delivered", true],
    ["cancelled", true],
    ["declined", true],
  ])("classifies %s as finished: %s", (state, finished) => {
    expect(isFinishedAgentdTask(state)).toBe(finished);
  });

  const claimed = {
    id: "hof-123abc",
    state: "claimed",
    workerState: null,
    workerRunning: true,
    runsOn: "local",
  } as const;
  const approval = (handoff: string | null) => ({ id: "apr-1", handoff });

  it.each([
    ["no approval", "running", claimed, []],
    ["an approval for another task", "running", claimed, [approval("hof-999fff")]],
    ["an approval without a task", "running", claimed, [approval(null)]],
    ["its own approval", "waiting", claimed, [approval(claimed.id)]],
    [
      "its own approval while queued",
      "waiting",
      { ...claimed, state: "offered", workerRunning: false },
      [approval(claimed.id)],
    ],
    [
      "its own approval in the cloud",
      "running",
      { ...claimed, runsOn: "cloud" },
      [approval(claimed.id)],
    ],
    [
      "its own approval once done",
      "finished",
      { ...claimed, state: "done" },
      [approval(claimed.id)],
    ],
    [
      "a suspect worker Engine is checking",
      "running",
      { ...claimed, workerState: "suspect", workerRunning: false },
      [],
    ],
    [
      "a suspect worker and its own approval",
      "waiting",
      { ...claimed, workerState: "suspect", workerRunning: false },
      [approval(claimed.id)],
    ],
    ["a blocked worker", "waiting", { ...claimed, workerState: "blocked" }, []],
  ] as const)("lists a task with %s under %s", (_case, section, status, approvals) => {
    expect(agentdTaskSection(status, null, approvals)).toBe(section);
  });

  it.each([
    ["claimed", "gone", null, "local", true],
    ["claimed", null, "failed: exit 1", "local", true],
    ["offered", null, "timed out after 10m (limit 10m)", "local", true],
    ["claimed", null, "passed", "local", false],
    ["claimed", "running", null, "local", false],
    ["done", "gone", "failed: exit 1", "local", false],
    ["claimed", "gone", null, "cloud", false],
  ] as const)(
    "calls %s / %s / check %s on %s stuck: %s",
    (state, workerState, check, runsOn, stuck) => {
      const verdict = check === null ? null : { verdict: "act", check, delivery: null, next: null };
      expect(isStuckAgentdTask({ state, workerState, verdict, runsOn })).toBe(stuck);
    },
  );

  it("keeps only the task's own approvals", () => {
    const own = approval("hof-123abc");
    expect(
      agentdTaskApprovals([approval("hof-999fff"), own, approval(null)], "hof-123abc"),
    ).toEqual([own]);
  });

  it("marks only the workers a pending approval names as needing approval", () => {
    expect(
      agentdTasksNeedingApproval(
        [{ id: "hof-123abc" }, { id: "hof-456def" }, { id: "hof-789aaa" }],
        [approval("hof-123abc"), approval("hof-123abc"), approval("hof-999fff"), approval(null)],
      ),
    ).toEqual(new Set(["hof-123abc"]));
  });

  it.each([
    ["done", "verified", "passed: pnpm test", "Verified"],
    ["done", "act", "passed: pnpm test", "Needs work"],
    ["done", "wait", "passed: pnpm test", "Needs work"],
    ["done", "act", "failed: pnpm test", "Failed"],
    ["done", "act", "timed_out: pnpm test", "Failed"],
    ["cancelled", "act", null, "Stopped"],
    ["declined", "act", null, "Failed"],
    ["done", null, null, "Result unavailable"],
  ])("describes %s with verdict %s and check %s as %s", (state, verdict, check, label) => {
    expect(finishedAgentdTaskLabel(state, verdict === null ? null : { verdict, check })).toBe(
      label,
    );
  });

  it.each([
    ["done", "no check ran", { failed: false, text: "Not verified: no check ran", failing: null }],
    [
      "done",
      "no run on record of its check: pnpm test",
      { failed: false, text: "Not verified: no check ran", failing: null },
    ],
    ["done", null, { failed: false, text: "Not verified: no check ran", failing: null }],
    [
      "done",
      "failed: pnpm test (12 tests, on abc1234); failing: widget.test.ts > draws; revert test: not evidence",
      { failed: true, text: "Check failed", failing: "widget.test.ts > draws" },
    ],
    ["done", "timed_out: pnpm test", { failed: true, text: "Check failed", failing: null }],
    ["delivered", "failed: exit 1", { failed: true, text: "Check failed", failing: null }],
    ["done", "passed: pnpm test (12 tests, on abc1234)", null],
    ["cancelled", null, null],
    ["declined", null, null],
  ])("tells the user what %s with check %s means, never Engine's next", (state, check, line) => {
    const verdict = {
      verdict: "act",
      check,
      delivery: null,
      next: "act on it: offer the fix to a worker (handoff_offer with worker, cwd and parent)",
    };
    expect(finishedAgentdTaskCheck(state, verdict)).toEqual(line);
  });

  it("has no check line without a verdict, or for one Engine verified", () => {
    expect(finishedAgentdTaskCheck("done", null)).toBeNull();
    expect(finishedAgentdTaskCheck("done", { verdict: "verified", check: null })).toBeNull();
  });

  it.each([
    ["claimed", null, true, null, "Running"],
    ["claimed", "blocked", false, null, "Waiting for a person"],
    ["claimed", "waiting_answer", false, null, "Waiting for a person"],
    ["claimed", null, false, "budget_exceeded", "Waiting for a person"],
    ["claimed", "suspect", false, null, "Checking the worker…"],
    ["claimed", "suspect", true, null, "Running"],
    ["claimed", "suspect", false, "budget_exceeded", "Waiting for a person"],
    ["claimed", "gone", false, null, "Worker exited"],
    ["claimed", "stopped", false, null, "Worker stopped"],
    ["offered", null, false, null, "Queued"],
    ["blocked", null, false, null, "Waiting for other tasks"],
    ["claimed", null, false, null, "Assigned"],
  ])(
    "describes %s / %s / %s / %s as %s",
    (state, workerState, workerRunning, budgetState, label) => {
      expect(runningAgentdTaskLabel({ state, workerState, workerRunning }, budgetState)).toBe(
        label,
      );
    },
  );
});

describe("agentdTaskBelongsToProject", () => {
  it("matches a fork by its checkout even when the project resolves to upstream", () => {
    const task = {
      workerCwd: "/home/me/agentd-desktop-next",
      project: "libraos/agentd-desktop-next",
    };
    expect(
      agentdTaskBelongsToProject(task, "/home/me/agentd-desktop-next", "pingdotgg/t3code"),
    ).toBe(true);
    expect(agentdTaskBelongsToProject(task, "/home/me/agentd-desktop-next/apps/web", null)).toBe(
      false,
    );
    expect(agentdTaskBelongsToProject(task, "/home/me/agentd-desktop", null)).toBe(false);
  });

  it("matches a checkout inside the project folder, and Windows paths without case", () => {
    expect(
      agentdTaskBelongsToProject(
        { workerCwd: "/home/me/mono/pkg", project: null },
        "/home/me/mono/",
        null,
      ),
    ).toBe(true);
    expect(
      agentdTaskBelongsToProject(
        { workerCwd: "C:\\Users\\Me\\Repo", project: null },
        "c:/users/me/repo",
        null,
      ),
    ).toBe(true);
  });

  it("falls back to the repository when agentd reports no checkout", () => {
    expect(
      agentdTaskBelongsToProject({ project: "LibraOS/Site" }, "/home/me/site", "libraos/site"),
    ).toBe(true);
    expect(agentdTaskBelongsToProject({ project: "libraos/site" }, "/home/me/site", null)).toBe(
      false,
    );
  });
});

describe("agentd task budget use", () => {
  const running = { finished: false, state: "claimed", verdict: null, budgetState: null };
  const minutes = (n: number) => n * 60_000;

  it("takes the larger of time and money used", () => {
    expect(
      agentdTaskBudgetUse({ ...running, budget: "90m,$15", elapsedMs: minutes(52), costUsd: 2.1 }),
    ).toEqual({ fraction: 52 / 90, tone: "progress" });
    expect(
      agentdTaskBudgetUse({ ...running, budget: "90m,$15", elapsedMs: minutes(10), costUsd: 12 }),
    ).toEqual({ fraction: 0.8, tone: "progress" });
  });

  it("warns from 85% and caps at the whole budget", () => {
    expect(
      agentdTaskBudgetUse({ ...running, budget: "90m", elapsedMs: minutes(80), costUsd: null }),
    ).toEqual({ fraction: 80 / 90, tone: "warning" });
    expect(
      agentdTaskBudgetUse({ ...running, budget: "$5", elapsedMs: minutes(1), costUsd: 6 }),
    ).toEqual({ fraction: 1, tone: "warning" });
  });

  it("fills the bar when the task ends", () => {
    const ended = { budget: "30m", elapsedMs: minutes(5), costUsd: 1, budgetState: null };
    expect(
      agentdTaskBudgetUse({
        ...ended,
        finished: true,
        state: "done",
        verdict: { verdict: "verified", check: "passed" },
      }),
    ).toEqual({ fraction: 1, tone: "success" });
    expect(
      agentdTaskBudgetUse({
        ...ended,
        finished: true,
        state: "done",
        verdict: { verdict: "act", check: "failed: exit 1" },
      }),
    ).toEqual({ fraction: 1, tone: "failure" });
    expect(
      agentdTaskBudgetUse({ ...ended, finished: true, state: "cancelled", verdict: null }),
    ).toEqual({ fraction: 1, tone: "warning" });
  });

  it("has no bar without a budget", () => {
    expect(
      agentdTaskBudgetUse({ ...running, budget: null, elapsedMs: minutes(5), costUsd: 1 }),
    ).toBeNull();
  });
});

describe("task links", () => {
  it("reads back the task a link names, with or without the leading #", () => {
    const link = agentdTaskLink("hof-bb56dc3d3a");
    expect(link.hash).toBe("agentd-task-hof-bb56dc3d3a");
    expect(agentdTaskIdFromHash(link.hash)).toBe("hof-bb56dc3d3a");
    expect(agentdTaskIdFromHash(`#${link.hash}`)).toBe("hof-bb56dc3d3a");
    expect(agentdTaskIdFromHash("agentd-task-")).toBeNull();
    expect(agentdTaskIdFromHash("assistant-citation=abc")).toBeNull();
    expect(agentdTaskIdFromHash("")).toBeNull();
  });

  it("gives each navigation a fresh reveal so the same task opens again", () => {
    expect(agentdTaskLink("hof-1").state.agentdTaskReveal).not.toBe(
      agentdTaskLink("hof-1").state.agentdTaskReveal,
    );
  });
});
