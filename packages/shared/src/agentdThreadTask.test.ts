import { describe, expect, it } from "@effect/vitest";

import {
  isUntrustedProblem,
  threadPlanEndPrompt,
  threadTaskEnded,
  threadTaskEndPrompt,
  threadTaskWait,
  withoutThreadTaskCost,
  threadTaskRefusedPrompt,
} from "./agentdThreadTask.ts";

const local = { workerState: null, workerRunning: true, runsOn: "local", cloudState: null };

describe("threadTaskEnded", () => {
  it("ends with a finished task", () => {
    expect(threadTaskEnded({ ...local, state: "done", workerRunning: false })).toBe(true);
    expect(threadTaskEnded({ ...local, state: "cancelled", workerRunning: false })).toBe(true);
  });

  it("ends when a local worker exits or is stopped without finishing", () => {
    expect(
      threadTaskEnded({ ...local, state: "claimed", workerRunning: false, workerState: "gone" }),
    ).toBe(true);
    expect(
      threadTaskEnded({ ...local, state: "claimed", workerRunning: false, workerState: "stopped" }),
    ).toBe(true);
  });

  it("goes on while a worker runs or waits for a person", () => {
    expect(threadTaskEnded({ ...local, state: "claimed" })).toBe(false);
    expect(threadTaskEnded({ ...local, state: "claimed", workerState: "blocked" })).toBe(false);
    expect(threadTaskEnded({ ...local, state: "offered", workerRunning: false })).toBe(false);
  });

  it("goes on when a local worker exits before claiming, so a Retry is still reported", () => {
    const gone = { ...local, workerRunning: false, workerState: "gone" };
    expect(threadTaskEnded({ ...gone, state: "offered" })).toBe(false);
    expect(threadTaskEnded({ ...gone, state: "offered", workerState: "stopped" })).toBe(true);
  });

  it("follows a cloud job to its final state", () => {
    const cloud = { ...local, runsOn: "cloud", workerRunning: false, state: "claimed" };
    expect(threadTaskEnded({ ...cloud, cloudState: "running" })).toBe(false);
    expect(threadTaskEnded({ ...cloud, cloudState: "completed" })).toBe(true);
    expect(threadTaskEnded({ ...cloud, cloudState: "budget_exceeded" })).toBe(true);
  });
});

describe("threadTaskWait", () => {
  const claimed = { ...local, state: "claimed" };
  const offered = { ...local, state: "offered", workerRunning: false };

  it.each([
    ["a working worker", { ...claimed, a2aState: "working" }, null, null],
    ["a blocked worker", { ...claimed, workerState: "blocked" }, null, "worker"],
    ["a worker's question", { ...claimed, workerState: "waiting_answer" }, null, "worker"],
    ["input-required", { ...claimed, a2aState: "input-required" }, null, "worker"],
    ["auth-required", { ...claimed, a2aState: "auth-required" }, null, "person"],
    [
      "a spent budget",
      { ...claimed, a2aState: "auth-required" },
      { budgetState: "budget_exceeded" },
      "budget",
    ],
    [
      "a worker stopped at its minutes",
      { ...claimed, workerRunning: false },
      { budgetState: "stopped" },
      "budget",
    ],
    ["a worker running again after a raise", claimed, { budgetState: "stopped" }, null],
    [
      "a stopped worker's task someone took over",
      { ...claimed, workerRunning: false },
      { budgetState: "stopped", takenOver: true },
      null,
    ],
    ["a budget warning", claimed, { budgetState: "warned" }, null],
    [
      "a refused start",
      { ...offered, workerState: "blocked", a2aState: "input-required" },
      { startProblemCode: "folder_not_trusted" },
      null,
    ],
    [
      "a finished task",
      { ...claimed, state: "done", workerState: "blocked" },
      { budgetState: "budget_exceeded" },
      null,
    ],
  ] as const)("%s", (_, task, details, wait) => {
    expect(threadTaskWait(task, details, false)).toBe(wait);
  });

  it("says approval only for one Engine lists, also while the worker still runs", () => {
    expect(threadTaskWait({ ...claimed, a2aState: "working" }, null, true)).toBe("approval");
    expect(threadTaskWait({ ...claimed, state: "done" }, null, true)).toBeNull();
    const refused = { startProblemCode: "folder_not_trusted" };
    expect(threadTaskWait(offered, refused, true)).toBeNull();
  });
});

describe("threadTaskEndPrompt", () => {
  it("names the task, where it ran, its verdict, check, branch and cost", () => {
    const text = threadTaskEndPrompt({
      id: "hof-c357b80b83",
      state: "done",
      runsOn: "cloud",
      verdict: "verified",
      check: "passed",
      branch: "agentd/hof-c357b80b83",
      costUsd: 0.1109,
    });
    expect(text).toContain("hof-c357b80b83");
    expect(text).toContain("ran on a Cloud Worker");
    expect(text).toContain("verdict verified");
    expect(text).toContain("check passed");
    expect(text).toContain("branch agentd/hof-c357b80b83");
    expect(text).toContain("US$0.11");
    expect(withoutThreadTaskCost(text)).toContain("branch agentd/hof-c357b80b83). Read it");
    expect(text).toContain("handoff_show");
  });

  it("asks for a plain reply in the user's language, without ids, branches or git steps", () => {
    const text = threadTaskEndPrompt({
      id: "hof-c357b80b83",
      state: "done",
      runsOn: "cloud",
      verdict: "verified",
      check: "passed",
      branch: "agentd/hof-c357b80b83",
      costUsd: null,
    });
    for (const part of [
      "in the language of the user's messages in this thread",
      "what changed, whether its check passed, and what they can do next",
      "Pull to local, Continue or Open pull request on the task's card",
      "Show no task ids, branch names, commits or git commands",
      "no git or push advice, unless the user asks for them",
    ]) {
      expect(text).toContain(part);
    }
  });

  it("carries no free text a worker wrote", () => {
    const text = threadTaskEndPrompt({
      id: "hof-c357b80b83",
      state: "done",
      runsOn: "local",
      verdict: "needs_work",
      check: "failed: secret-project/payroll.test.ts exited 1",
      branch: "agentd/x; rm -rf /",
      costUsd: null,
    });
    expect(text).toContain("check failed");
    expect(text).not.toContain("payroll");
    expect(text).not.toContain("rm -rf");
    expect(text).toContain("ran on this machine");
  });
});

describe("isUntrustedProblem", () => {
  it.each([
    [
      'dispatch readiness: Claude Code does not trust /w/app ("Workspace not trusted" at start)',
      true,
    ],
    ["readiness warning: workspace not trusted", true],
    ["not trusted for Claude Code: /w/app", true],
    ["folder_not_trusted", true],
    ["the gateway uses a certificate this system does not trust", false],
    ["the Engine does not trust it by itself", false],
    ["no such folder: /w/trust-service", false],
    [null, false],
  ])("%s: %s", (problem, untrusted) => {
    expect(isUntrustedProblem(problem)).toBe(untrusted);
  });

  it("goes by Engine's code when there is one", () => {
    expect(isUntrustedProblem("Not started.", "folder_not_trusted")).toBe(true);
    expect(isUntrustedProblem("Claude Code does not trust it", "parent_closed")).toBe(false);
  });
});

describe("threadTaskRefusedPrompt", () => {
  it("promises a start for the clicked card's task only, and asks for each task's state", () => {
    const one = threadTaskRefusedPrompt({ ids: ["hof-a"], untrusted: true });
    expect(one).toContain("That starts the task on that card;");
    expect(one).not.toContain("another");
    const group = threadTaskRefusedPrompt({ ids: ["hof-a", "hof-b"], untrusted: true });
    expect(group).toContain("one whose card still waits needs its own Trust and start");
    expect(group).toContain("read each of them with `handoff_show`");
    expect(group).toContain("task by task");
  });

  it("covers a task that started, was cancelled or could not be read since", () => {
    const note = threadTaskRefusedPrompt({ ids: ["hof-a"], untrusted: false });
    for (const part of ["say only that the work has started", "will not run", "could not be read"])
      expect(note).toContain(part);
  });

  it("sends the agent to the reason the task gives now, whatever refused it first", () => {
    for (const untrusted of [true, false]) {
      const note = threadTaskRefusedPrompt({ ids: ["hof-a"], untrusted });
      expect(note).toContain("the reason it gives now, its `not_started`");
      expect(note).toContain("for `folder_not_trusted`, choose Trust and start");
      expect(note).toContain("what its `message` says, not Trust and start");
    }
  });
});

describe("threadPlanEndPrompt", () => {
  const ended = [
    { id: "hof-a1", branch: "agentd/hof-a1", costUsd: 0.146 },
    { id: "hof-b2", branch: "agentd/hof-b2", costUsd: 0.103 },
  ].map((task) => ({
    ...task,
    state: "done",
    runsOn: "local" as const,
    verdict: "verified",
    check: "passed",
  }));

  it("lists each task with its own cost, asks for one table and closes the plan", () => {
    const text = threadPlanEndPrompt({ id: "hof-root", ended, open: 0, costUsd: 0.2549 });
    expect(text).toContain("branch agentd/hof-a1, cost US$0.15");
    expect(text).toContain("branch agentd/hof-b2, cost US$0.10");
    expect(text).toContain("`handoff_done` id=hof-root");
    expect(text).toContain("the plan hof-root (2 tasks, cost US$0.25) you");
    expect(text).toContain("so call none final");
  });

  it("leaves a plan open while tasks have not ended", () => {
    const text = threadPlanEndPrompt({ id: "hof-root", ended, open: 1, costUsd: null });
    expect(text).toContain("One task has not ended");
    expect(text).toContain("(3 tasks) you");
    expect(text).not.toContain("handoff_done");
  });

  it("marks what an earlier turn reported, so that only the rest is news", () => {
    const [first, second] = ended;
    const text = threadPlanEndPrompt({
      id: "hof-root",
      ended: [
        { ...first!, reported: true },
        { ...second!, reported: false },
      ],
      open: 0,
      costUsd: 0.25,
    });
    expect(text).toContain("branch agentd/hof-a1, already reported, cost US$0.15)");
    expect(text).toContain("branch agentd/hof-b2, cost US$0.10)");
    expect(text).toContain("tasks marked already reported");
    expect(withoutThreadTaskCost(text)).toContain("agentd/hof-a1, already reported)");
    expect(threadPlanEndPrompt({ id: "hof-root", ended, open: 0, costUsd: 0.25 })).not.toContain(
      "already reported",
    );
  });

  it("carries no amount for a team member", () => {
    expect(
      withoutThreadTaskCost(threadPlanEndPrompt({ id: "hof-root", ended, open: 0, costUsd: 0.25 })),
    ).not.toMatch(/US\$/);
  });
});
