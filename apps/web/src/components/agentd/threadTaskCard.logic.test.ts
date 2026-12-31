import { describe, expect, it } from "vite-plus/test";

import {
  adminLabel,
  latestProgress,
  memberLimitKind,
  threadTaskFailedCheck,
  progressLine,
  progressPhaseLabel,
  threadTaskChanges,
  threadTaskFixes,
  threadTaskPhase,
  threadTaskPlacement,
  threadTaskProgressLine,
  type ThreadTaskFixInput,
} from "./threadTaskCard.logic";

const row = {
  state: "claimed",
  workerState: null,
  workerRunning: true,
  runsOn: "local" as const,
  cloudState: null,
  a2aState: null,
};
const details = {
  created: null,
  note: null,
  budgetState: null,
  workerTool: "claude",
  verdict: null,
};
const route = {
  funding: "plan" as const,
  upgradeUrl: "https://console.example.com/upgrade",
  creditsUrl: "https://console.example.com/credits",
  overageUrl: "https://console.example.com/overage",
};
const fixes = (input: Partial<ThreadTaskFixInput>) =>
  threadTaskFixes({
    phase: "running",
    reason: null,
    member: false,
    offer: { id: "hof-c357b80b83" },
    route,
    startProblem: null,
    ...input,
  }).map((fix) => fix.kind);

describe("threadTaskPhase", () => {
  it("starts before Engine lists the task, then runs", () => {
    expect(threadTaskPhase(null, null)).toBe("starting");
    expect(threadTaskPhase(row, details)).toBe("running");
    expect(threadTaskPhase({ ...row, runsOn: "cloud", cloudState: "running" }, null)).toBe(
      "running",
    );
  });

  it("waits for a person when its worker asks", () => {
    expect(threadTaskPhase({ ...row, workerState: "blocked" }, details)).toBe("waiting");
    expect(threadTaskPhase({ ...row, workerState: "suspect", workerRunning: false }, details)).toBe(
      "running",
    );
  });

  it("waits for a person while Engine lists an approval for a working task", () => {
    const working = { ...row, a2aState: "working" };
    expect(threadTaskPhase(working, details, Number.NaN, true)).toBe("waiting");
    expect(threadTaskPhase(working, details, Number.NaN, false)).toBe("running");
  });

  it("is not started when Engine holds a refused start, and offers what clears it", () => {
    // As Engine lists one (a2astate.go, coordination.go HandoffList), mapped by the server's
    // agentdTaskRow; its engineRefusedStart fixture has the raw JSON.
    const held = {
      ...row,
      state: "offered",
      workerRunning: false,
      workerState: "blocked",
      a2aState: "input-required",
    };
    const refused = (startProblemCode: string) => {
      const phase = threadTaskPhase(held, { ...details, startProblem: "No.", startProblemCode });
      return [phase, ...fixes({ phase, startProblem: "No.", startProblemCode })];
    };
    expect(refused("folder_not_trusted")).toEqual(["not-started", "trust-folder"]);
    for (const code of [
      "codex_sandbox_read_only",
      "codex_not_approved",
      "provider_not_bound",
      "not_signed_in",
    ])
      expect(refused(code), code).toEqual(["not-started", "retry"]);
    for (const code of ["parent_not_started", "parent_closed"])
      expect(refused(code), code).toEqual(["not-started"]);
    // An Engine that only words it, and a worker that claimed it since and now asks something.
    const worded = { ...details, startProblem: "Claude Code does not trust /work/new-repo" };
    expect(threadTaskPhase(held, worded)).toBe("not-started");
    expect(
      threadTaskPhase(
        { ...held, state: "claimed" },
        { ...worded, startProblemCode: "folder_not_trusted" },
      ),
    ).toBe("waiting");
  });

  it("ends with a finished task or a final cloud job", () => {
    expect(threadTaskPhase({ ...row, state: "done", workerRunning: false }, details)).toBe("ended");
    expect(
      threadTaskPhase(
        { ...row, runsOn: "cloud", workerRunning: false, cloudState: "completed" },
        null,
      ),
    ).toBe("ended");
  });

  it("is not started when a local start failed, never silently offered", () => {
    const offered = { ...row, state: "offered", workerRunning: false };
    expect(threadTaskPhase(offered, details)).toBe("starting");
    expect(
      threadTaskPhase(offered, {
        ...details,
        startProblem: "dispatch readiness: Claude Code does not trust /work/new-repo",
      }),
    ).toBe("not-started");
    expect(threadTaskPhase(offered, { ...details, parked: "dispatch_failed" })).toBe("not-started");
    const created = "2026-12-03T12:00:00Z";
    const at = (minutes: number) => Date.parse(created) + minutes * 60_000;
    expect(threadTaskPhase(offered, { ...details, created }, at(1))).toBe("starting");
    expect(threadTaskPhase(offered, { ...details, created }, at(3))).toBe("not-started");
  });

  // A routing note (why it runs here) is no start problem: Starting…, and no Retry, for the grace.
  it("is starting, with no Retry, while a fresh offer's worker is being started", () => {
    const offered = { ...row, state: "offered", workerRunning: false };
    const created = "2026-12-03T12:00:00Z";
    const routed = { ...details, created, note: "Cloud Workers couldn’t find this repository" };
    const phase = threadTaskPhase(offered, routed, Date.parse(created) + 30_000);
    expect(phase).toBe("starting");
    expect(fixes({ phase, startProblem: routed.note })).toEqual([]);
    expect(threadTaskPhase(offered, routed, Date.parse(created) + 3 * 60_000)).toBe("not-started");
  });

  // Claude Code refusing an untrusted new repository: its worker exits before claiming the task.
  it("is not started, not ended, when a local worker exits before claiming the task", () => {
    const gone = { ...row, state: "offered", workerRunning: false, workerState: "gone" };
    const refused = { ...details, startProblem: "Claude Code does not trust this folder" };
    const phase = threadTaskPhase(gone, refused);
    expect(phase).toBe("not-started");
    expect(fixes({ phase, startProblem: refused.startProblem })).toEqual(["trust-folder"]);
    expect(threadTaskPhase({ ...gone, state: "claimed" }, refused)).toBe("ended");
  });

  // Engine releases the claim when the check it runs on the worker's commits fails, branch kept.
  it("is stopped, with Re-run check and Pull to local, once a failed check released the claim", () => {
    const released = { ...row, state: "offered", workerRunning: false, workerState: "gone" };
    const failed = {
      ...details,
      verdict: { verdict: "act", check: "failed: exit 1", delivery: null, next: null },
    };
    const phase = threadTaskPhase(released, { ...failed, workedOn: true });
    expect(phase).toBe("stopped");
    expect(threadTaskFailedCheck(failed.verdict.check)).toBe("failed: exit 1");
    expect(fixes({ phase, check: "vp test", branch: "agentd/hof-c357b80b83" })).toEqual([
      "recheck",
      "pull",
    ]);
    // The failed check alone says a worker took it.
    expect(threadTaskPhase(released, failed)).toBe("stopped");
  });

  it("is stopped, with Pull to local only, when its worker stopped and no check ran", () => {
    const released = { ...row, state: "offered", workerRunning: false, workerState: "gone" };
    const stopped = {
      ...details,
      workedOn: true,
      verdict: { verdict: "act", check: null, delivery: null, next: null },
    };
    const phase = threadTaskPhase(released, stopped);
    expect(phase).toBe("stopped");
    expect(threadTaskFailedCheck(stopped.verdict.check)).toBeNull();
    expect(fixes({ phase, check: null, branch: "agentd/hof-c357b80b83" })).toEqual(["pull"]);
  });

  it("is not started, with Retry, when no worker ever took it", () => {
    const gone = { ...row, state: "offered", workerRunning: false, workerState: "gone" };
    const never = {
      ...details,
      verdict: { verdict: "act", check: null, delivery: null, next: null },
    };
    const phase = threadTaskPhase(gone, never);
    expect(phase).toBe("not-started");
    expect(fixes({ phase, check: "vp test", branch: "agentd/hof-c357b80b83" })).toEqual(["retry"]);
  });
});

describe("threadTaskFailedCheck", () => {
  it("is the first line of a failed or timed-out check, else nothing", () => {
    expect(threadTaskFailedCheck("failed: vp test; failing: card\nmore output")).toBe(
      "failed: vp test; failing: card",
    );
    expect(threadTaskFailedCheck("timed out after 10m (limit 10m)")).toBe(
      "timed out after 10m (limit 10m)",
    );
    expect(threadTaskFailedCheck("passed")).toBeNull();
    expect(threadTaskFailedCheck(null)).toBeNull();
  });
});

describe("threadTaskPlacement", () => {
  it("is the cloud with how it is paid", () => {
    expect(threadTaskPlacement({ id: "hof-c357b80b83", placement: "cloud" }, null, route)).toEqual({
      placement: "cloud",
      reason: null,
      funding: "plan",
    });
  });

  it("is this machine with the offer's reason, else the task's", () => {
    expect(
      threadTaskPlacement(
        { id: "hof-c357b80b83", placement: "local", routeReason: "no_credit" },
        null,
        route,
      ),
    ).toEqual({ placement: "local", reason: "no_credit", funding: null });
    expect(
      threadTaskPlacement(
        { id: "hof-c357b80b83" },
        { placement: "local", routeReason: "github_not_ready", runsOn: "local" },
        route,
      ),
    ).toEqual({ placement: "local", reason: null, funding: null });
  });

  it("is unknown until Engine says", () => {
    expect(threadTaskPlacement({ id: "hof-c357b80b83" }, null, route)).toBeNull();
  });
});

describe("threadTaskFixes", () => {
  it("offers nothing for a task running in the cloud", () => {
    expect(fixes({})).toEqual([]);
  });

  it("offers Upgrade, Buy credits and Turn on overage when the plan is used up", () => {
    expect(fixes({ reason: "allowance_exhausted" })).toEqual(["upgrade", "buy-credits", "overage"]);
  });

  it("offers Buy credits with no credit", () => {
    expect(fixes({ reason: "no_credit" })).toEqual(["buy-credits"]);
  });

  it("asks nothing about GitHub on a task that runs here instead", () => {
    const offer = {
      id: "hof-c357b80b83",
      placement: "local" as const,
      routeReason: "github_not_ready",
      installUrl: "https://github.com/apps/x",
    };
    expect(fixes({ reason: "github_not_ready", offer })).toEqual([]);
    expect(threadTaskPlacement(offer, null, null)).toEqual({
      placement: "local",
      reason: null,
      funding: null,
    });
  });

  it("offers Set up Cloud Workers when they are not set up", () => {
    expect(fixes({ reason: "not_signed_in" })).toEqual(["set-up-cloud"]);
  });

  it("only says so when Cloud Workers are busy or not enabled", () => {
    expect(fixes({ reason: "cloud_busy" })).toEqual([]);
    expect(fixes({ reason: "not_enabled" })).toEqual([]);
  });

  it("offers only Trust and start when an untrusted folder kept it from starting", () => {
    expect(
      fixes({
        phase: "not-started",
        reason: "github_not_ready",
        startProblem: "dispatch failed: Claude Code has not trusted /work/new-repo",
      }),
    ).toEqual(["trust-folder"]);
  });

  it("offers Trust and start when the card's own Retry failed for trust", () => {
    const retryError =
      'dispatch readiness: Claude Code does not trust /work/new-repo ("Workspace not trusted" at start)';
    expect(fixes({ phase: "not-started", startProblem: null, retryError })).toEqual([
      "trust-folder",
    ]);
    expect(fixes({ phase: "not-started", retryError: "LibraOS Engine is not running" })).toEqual([
      "retry",
    ]);
  });

  it("says to install an agent when none could start", () => {
    expect(fixes({ phase: "not-started", startProblem: "claude: command not found" })).toEqual([
      "install-agent",
      "retry",
    ]);
  });

  it("shows a team member no money buttons", () => {
    expect(fixes({ reason: "allowance_exhausted", member: true })).toEqual([]);
    expect(fixes({ reason: "no_credit", member: true })).toEqual([]);
    expect(fixes({ reason: "member_limit", member: true })).toEqual([]);
  });
});

describe("team member wording", () => {
  it("tells a member's own share from the team's pool", () => {
    expect(memberLimitKind("member_limit")).toBe("member_limit");
    expect(memberLimitKind("allowance_exhausted")).toBe("team_pool");
    expect(memberLimitKind("github_not_ready")).toBeNull();
  });

  it("names the admin as Console does", () => {
    expect(adminLabel("Ada", "ada@example.com")).toBe("Ada (ada@example.com)");
    expect(adminLabel(null, "ada@example.com")).toBe("ada@example.com");
    expect(adminLabel(null, null)).toBeNull();
  });
});

const step = (seq: number, phase: string, text: string) => ({
  seq,
  at: "2026-12-04T10:00:00Z",
  phase,
  text,
});

describe("progress line", () => {
  it("puts each of Engine's phases in words", () => {
    expect(
      ["setup", "agent", "check", "fix", "push", "done"].map((phase) => progressPhaseLabel(phase)),
    ).toEqual([
      "Setting up",
      "Working",
      "Running check",
      "Fixing check failures",
      "Pushing",
      "Finishing",
    ]);
    expect(progressPhaseLabel("deploy")).toBeNull();
  });

  it("shows the phase and the step, or the step alone for a phase it does not know", () => {
    expect(progressLine(step(4, "check", "go test ./..."))).toBe("Running check · go test ./...");
    expect(progressLine(step(5, "deploy", "Upload build"))).toBe("Upload build");
  });

  it("keeps the newest step by Engine's sequence number", () => {
    const older = step(3, "agent", "Edit src/auth.ts");
    const newer = step(7, "check", "go test ./...");
    expect(latestProgress(older, newer)).toBe(newer);
    expect(latestProgress(newer, older)).toBe(newer);
    expect(latestProgress(undefined, older, null)).toBe(older);
    expect(latestProgress(undefined, null)).toBeNull();
  });

  it("shows a running task's latest step, and nothing once it ended", () => {
    const latest = step(4, "check", "go test ./...");
    expect(threadTaskProgressLine("running", latest)).toBe("Running check · go test ./...");
    expect(threadTaskProgressLine("waiting", latest)).toBe("Running check · go test ./...");
    expect(threadTaskProgressLine("ended", latest)).toBeNull();
  });

  it("adds no line when Engine gives no progress, so the card stays as it was", () => {
    expect(threadTaskProgressLine("running", null)).toBeNull();
    expect(threadTaskProgressLine("running", latestProgress(undefined, undefined))).toBeNull();
  });
});

describe("changes line", () => {
  const changes = { files: 5, additions: 42, deletions: 18 };

  it("shows a finished task's changes", () => {
    expect(threadTaskChanges("ended", { changes })).toEqual(changes);
  });

  it("shows nothing while the task runs, without counts from Engine, or with no files", () => {
    expect(threadTaskChanges("running", { changes })).toBeNull();
    expect(threadTaskChanges("ended", {})).toBeNull();
    expect(threadTaskChanges("ended", null)).toBeNull();
    expect(
      threadTaskChanges("ended", { changes: { files: 0, additions: 0, deletions: 0 } }),
    ).toBeNull();
  });
});
