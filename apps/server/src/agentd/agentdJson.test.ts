import { describe, expect, it } from "@effect/vitest";

import { agentdTask, agentdTaskRow, routeFields } from "./agentdJson.ts";

describe("Engine routing on task rows", () => {
  it("carries placement, route_reason and route_where from handoff list", () => {
    expect(
      agentdTaskRow({
        id: "hof-abc123",
        title: "Fix export",
        state: "offered",
        placement: "local",
        route_reason: "allowance_exhausted",
        route_where: "auto",
      }),
    ).toMatchObject({
      runsOn: "local",
      placement: "local",
      routeReason: "allowance_exhausted",
      routeWhere: "auto",
    });
  });

  it("leaves them out for an older Engine or a task nothing routed", () => {
    expect(routeFields({})).toEqual({});
    expect(routeFields({ placement: "moon", route_reason: "", route_where: null })).toEqual({});
  });
});

describe("a cloud job's cost page", () => {
  const job = (cloud: Record<string, unknown>) =>
    agentdTask(
      {
        id: "hof-abc123",
        state: "claimed",
        title: "Fix export",
        budget: "60m,$5",
        cloud: { state: "running", worker_usd: 0.2, inference_usd: 0.3, total_usd: 0.5, ...cloud },
      },
      null,
    );

  it("carries Engine's cost_url beside the job's budget", () => {
    const task = job({ cost_url: "https://console.libraos.com/workers/jobs/hof-abc123" });
    expect(task.budget).toBe("60m,$5");
    expect(task.cloud?.costUrl).toBe("https://console.libraos.com/workers/jobs/hof-abc123");
  });

  it("has none from an older Engine, or a URL the browser shouldn't open", () => {
    for (const cloud of [
      {},
      { cost_url: null },
      { cost_url: "" },
      { cost_url: "javascript:alert(1)" },
      { cost_url: "file:///etc/passwd" },
      { cost_url: "not a url" },
    ]) {
      expect(job(cloud).cloud).not.toHaveProperty("costUrl");
    }
  });
});

describe("why an offered task's worker didn't start", () => {
  const readiness =
    'dispatch readiness: Claude Code does not trust /work/new-repo ("Workspace not trusted" at start)';
  const offered = (extra: Record<string, unknown>) =>
    agentdTask({ id: "hof-abc123", state: "offered", title: "Fix export", ...extra }, null);

  it("is the worker note Engine left, beside a routing note that would hide it", () => {
    const task = offered({
      worker_note: readiness,
      cloud: { state: null, reason: "repository_not_installed: the App is not installed" },
    });
    expect(task.startProblem).toBe(readiness);
  });

  it("is the last refused dispatch in history since the task was last taken", () => {
    const history = [
      { state: "offered", created: "2026-12-04T17:00:00Z", kind: null, note: "" },
      {
        state: "offered",
        created: "2026-12-04T17:00:05Z",
        kind: "diag",
        note: "dispatch failed: old",
      },
      { state: "claimed", created: "2026-12-04T17:01:00Z", kind: null, note: "" },
      { state: "offered", created: "2026-12-04T17:02:00Z", kind: null, note: "lost" },
      {
        state: "offered",
        created: "2026-12-04T17:02:05Z",
        kind: "diag",
        note: `error: ${readiness}`,
      },
      { state: "offered", created: "2026-12-04T17:02:06Z", kind: "diag", note: "queued" },
    ];
    expect(offered({ history }).startProblem).toBe(`error: ${readiness}`);
    expect(offered({ history: history.slice(0, 4) }).startProblem).toBeUndefined();
  });

  it("is not kept once a worker has the task", () => {
    expect(
      agentdTask({ id: "hof-abc123", state: "claimed", worker_note: readiness }, null),
    ).not.toHaveProperty("startProblem");
  });
});

describe("whether a worker took an offered task before", () => {
  const offered = (extra: Record<string, unknown>) =>
    agentdTask({ id: "hof-abc123", state: "offered", title: "Fix export", ...extra }, null);
  const queued = { state: "offered", created: "2026-12-04T17:00:00Z", kind: null, note: "" };

  it("is so once a worker claimed it, even after its failed check released it", () => {
    const task = offered({
      history: [
        queued,
        { state: "claimed", created: "2026-12-04T17:01:00Z", kind: null, note: "" },
        { state: "offered", created: "2026-12-04T17:03:00Z", kind: null, note: "check failed" },
      ],
      results: [{ check_result: "failed: exit 1", diff_stat: "1 file changed" }],
    });
    expect(task.workedOn).toBe(true);
  });

  it("is so when an ended worker's branch carries changes", () => {
    expect(offered({ results: [{ check_result: "", diff_stat: "1 file changed" }] }).workedOn).toBe(
      true,
    );
  });

  it("is not for a worker that exited before claiming it, or a diagnostic logged as claimed", () => {
    const task = offered({
      history: [
        queued,
        { state: "claimed", created: "2026-12-04T17:00:05Z", kind: "run", note: "started" },
      ],
      results: [{ check_result: "not run", diff_stat: "" }],
    });
    expect(task).not.toHaveProperty("workedOn");
  });
});
