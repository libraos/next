import { describe, expect, it } from "@effect/vitest";
import { AgentdHandoffProgressJson, AgentdHandoffShowJson } from "@t3tools/contracts/agentd";
import * as Schema from "effect/Schema";

import {
  ENGINE_FOLDER,
  ENGINE_REASONS,
  engineRefusedStart,
  OLDER_ENGINE_REASONS,
} from "./__fixtures__/engineRefusedStart.ts";
import { agentdTask, agentdTaskRow, routeFields, taskProgress } from "./agentdJson.ts";

const decodeShow = Schema.decodeUnknownSync(Schema.fromJsonString(AgentdHandoffShowJson));
const decodeProgress = Schema.decodeUnknownSync(Schema.fromJsonString(AgentdHandoffProgressJson));

// In the shape of Engine's `handoff show --json` for a cloud task with the job's progress and change
// summary; the per-path list and fields this app doesn't read stay to show they are ignored.
const CLOUD_SHOW_JSON = `{
 "id": "hof-c357b80b83",
 "state": "claimed",
 "title": "Add a line to the README",
 "cloud_state": "running",
 "worker_branch": "agentd/hof-c357b80b83",
 "worker_changes": {
  "files": 5,
  "additions": 42,
  "deletions": 18,
  "truncated": false,
  "paths": [
   { "path": "README.md", "additions": 1, "deletions": 0, "status": "M" },
   { "path": "src/auth.ts", "additions": 41, "deletions": 18, "status": "M" }
  ]
 },
 "cloud": {
  "state": "running",
  "total_usd": 0.04,
  "progress_latest": { "seq": 12, "at": "2026-12-04T10:00:02Z", "phase": "check", "text": "go test ./..." }
 }
}`;

// `handoff progress ID --after 10 --json`, as the Job API route answers it.
const PROGRESS_JSON = `{
 "state": "running",
 "events": [
  { "seq": 11, "at": "2026-12-04T10:00:00Z", "phase": "agent", "text": "Edit src/auth.ts" },
  { "seq": 12, "at": "2026-12-04T10:00:02Z", "phase": "check", "text": "go test ./..." }
 ],
 "next": 12
}`;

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

  it("names the workspace an Engine inside one placed the task in, and nothing else it sends", () => {
    expect(routeFields({ placement: { kind: "workspace", name: "dev" } })).toEqual({
      workspace: "dev",
    });
    expect(routeFields({ placement: { kind: "workspace", name: "Dev; rm -rf" } })).toEqual({});
    expect(routeFields({ placement: { kind: "moon", name: "dev" } })).toEqual({});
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

describe("a cloud job's own endpoint", () => {
  it("decodes a response from an Engine that has no model_endpoint, and names none", () => {
    const show = decodeShow(
      `{"id":"hof-c357b80b83","state":"claimed","cloud":{"state":"running"},"body":{"model_access":"byok"}}`,
    );
    expect(agentdTask(show, null).cloud).not.toHaveProperty("endpoint");
  });

  it("keeps an https origin and nothing else", () => {
    const named = (endpoint: string | null) =>
      agentdTask(
        decodeShow(
          JSON.stringify({
            id: "hof-c357b80b83",
            state: "claimed",
            cloud: { state: "running", model_endpoint: endpoint },
            body: { model_access: "byok" },
          }),
        ),
        null,
      ).cloud;
    expect(named("https://gw.example.com/v1?k=1")).toMatchObject({
      endpoint: "https://gw.example.com",
    });
    expect(named(null)).not.toHaveProperty("endpoint");
    expect(named("http://gw.example.com")).not.toHaveProperty("endpoint");
  });
});

describe("a task's progress and changes", () => {
  it("reads Engine's latest step and change summary from handoff show", () => {
    const task = agentdTask(decodeShow(CLOUD_SHOW_JSON), null);
    expect(task.progress).toEqual({
      seq: 12,
      at: "2026-12-04T10:00:02Z",
      phase: "check",
      text: "go test ./...",
    });
    expect(task.changes).toEqual({ files: 5, additions: 42, deletions: 18 });
  });

  it("leaves both out for an older Engine, so the card stays as it was", () => {
    const task = agentdTask(
      decodeShow(`{"id":"hof-c357b80b83","state":"claimed","cloud":{"state":"running"}}`),
      null,
    );
    expect(task).not.toHaveProperty("progress");
    expect(task).not.toHaveProperty("changes");
  });

  it("drops a step without a sequence number or text, and counts that are not whole numbers", () => {
    const task = agentdTask(
      {
        id: "hof-c357b80b83",
        state: "done",
        worker_changes: { files: 2, additions: null, deletions: 1 },
        cloud: {
          state: "completed",
          progress_latest: { seq: null, phase: "done", text: "Pushed" },
        },
      },
      null,
    );
    expect(task).not.toHaveProperty("progress");
    expect(task).not.toHaveProperty("changes");
    expect(
      agentdTask(
        {
          id: "hof-c357b80b83",
          state: "done",
          cloud: { state: "completed", progress_latest: { seq: 3, phase: null, text: "  " } },
        },
        null,
      ),
    ).not.toHaveProperty("progress");
  });

  it("reads handoff progress with the sequence number to ask after next", () => {
    expect(taskProgress(decodeProgress(PROGRESS_JSON), 10)).toEqual({
      state: "running",
      events: [
        { seq: 11, at: "2026-12-04T10:00:00Z", phase: "agent", text: "Edit src/auth.ts" },
        { seq: 12, at: "2026-12-04T10:00:02Z", phase: "check", text: "go test ./..." },
      ],
      next: 12,
      unsupported: false,
    });
  });

  it("skips steps it already has and never asks after an older number", () => {
    expect(taskProgress(decodeProgress(PROGRESS_JSON), 11)).toMatchObject({
      events: [{ seq: 12 }],
      next: 12,
    });
    expect(
      taskProgress({ state: "running", events: [{ seq: 14, text: "Edit a.ts" }], next: 3 }, 12),
    ).toMatchObject({ events: [{ seq: 14, phase: "", at: null }], next: 14 });
  });

  it("says when the Job API keeps no progress", () => {
    expect(
      taskProgress(
        decodeProgress(`{"state":"running","events":[],"next":0,"unsupported":true}`),
        0,
      ),
    ).toEqual({ state: "running", events: [], next: 0, unsupported: true });
  });
});

describe("where an uploaded job's result is", () => {
  it("reads Engine's result location and the commit the upload went up as", () => {
    const task = agentdTask(
      decodeShow(`{
 "id": "hof-0a1b2c3d4e",
 "state": "done",
 "cloud_state": "completed",
 "placement": "cloud",
 "result_location": "checkout",
 "result_checkout": "/work/repo",
 "worker_branch": "agentd/hof-0a1b2c3d4e",
 "body": { "goal": "Add a line", "upload_head": "0123456789abcdef0123456789abcdef01234567", "upload_dir": "/work/repo" }
}`),
      null,
    );
    expect(task).toMatchObject({
      resultLocation: "checkout",
      uploadedCommit: "0123456789abcdef0123456789abcdef01234567",
      branch: "agentd/hof-0a1b2c3d4e",
    });
  });

  it("leaves both out for a pushed job from an older Engine", () => {
    const task = agentdTask(decodeShow(CLOUD_SHOW_JSON), null);
    expect(task).not.toHaveProperty("resultLocation");
    expect(task).not.toHaveProperty("uploadedCommit");
  });
});

it("carries the A2A state and the worker's liveness of a task read on its own", () => {
  const claimed = { id: "hof-abc123", state: "claimed", title: "Fix export" };
  expect(
    agentdTask({ ...claimed, a2a_state: "input-required", worker_running: true }, null),
  ).toMatchObject({ a2aState: "input-required", workerRunning: true });
  expect(agentdTask(claimed, null)).not.toHaveProperty("workerRunning");
  expect(agentdTask({ ...claimed, takeover: "ses-1" }, null).takenOver).toBe(true);
  expect(agentdTask({ ...claimed, takeover: "" }, null)).not.toHaveProperty("takenOver");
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

  it("is Engine's own code and sentence where it sends them, not a park to release", () => {
    const task = offered({
      worker_state: "blocked",
      worker_note: "readiness:folder",
      parked: "waiting for readiness: folder",
      not_started: {
        reason_code: "folder_not_trusted",
        message: "Not started: trust it.",
        since: "t1",
      },
    });
    expect(task).toMatchObject({
      startProblem: "Not started: trust it.",
      startProblemCode: "folder_not_trusted",
      startProblemAt: "t1",
    });
    expect(task).not.toHaveProperty("parked");
    expect(task).not.toHaveProperty("startRetries");
    expect(offered({ not_started: { reason_code: "parent_not_started" } }).startRetries).toBe(true);
  });

  it.each(ENGINE_REASONS)("reads Engine's own list and show of a start refused for %s", (code) => {
    const { row, show } = engineRefusedStart("hof-abc123", code);
    expect(agentdTaskRow(row)).toMatchObject({
      state: "offered",
      runsOn: "local",
      workerState: "blocked",
      a2aState: "input-required",
      workerRunning: false,
    });
    const task = agentdTask(show, null);
    expect(task).toMatchObject({
      startProblem: show.not_started?.message,
      startProblemCode: code,
      startProblemAt: "2026-12-28T01:00:00+00:00",
    });
    for (const field of ["parked", "waitingFor"]) expect(task).not.toHaveProperty(field);
    expect(task.startProblem).not.toContain(ENGINE_FOLDER);
  });

  it.each(OLDER_ENGINE_REASONS)("reads the park of an Engine without not_started: %s", (code) => {
    const task = agentdTask(engineRefusedStart("hof-abc123", code, { older: true }).show, null);
    expect(task).toMatchObject({
      startProblemCode: code,
      startProblemAt: "2026-12-28T01:00:00+00:00",
    });
    for (const field of ["parked", "waitingFor"]) expect(task).not.toHaveProperty(field);
  });

  it("leaves other parks to be released, a sign-in lost at work among them", () => {
    for (const parked of ["breaker: 3 failed attempts", "auth required: claude signed out"])
      expect(offered({ parked, worker_note: "auth_required:exit" })).toMatchObject({ parked });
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

describe("a task's check without Core's verdict", () => {
  const show = (results: ReadonlyArray<{ check_result: string }>, state = "done") =>
    agentdTask({ id: "hof-abc123", state, check_cmd: "vp test", results }, null).verdict;

  it("shows a finished task's last failed run, not a check that never ran", () => {
    expect(show([{ check_result: "not run" }, { check_result: "failed: exit 1" }])).toEqual({
      verdict: "act",
      check: "failed: exit 1",
      delivery: null,
      next: null,
    });
    expect(show([{ check_result: "timed_out after 10m" }], "delivered")?.check).toBe(
      "timed_out after 10m",
    );
  });

  it("leaves a passed, missing, superseded or unfinished run without a verdict", () => {
    expect(show([{ check_result: "passed" }])).toBeNull();
    expect(show([{ check_result: "not run" }])).toBeNull();
    expect(show([])).toBeNull();
    // A later attempt ran no check: the earlier failure is not this task's answer.
    expect(show([{ check_result: "failed: exit 1" }, { check_result: "not run" }])).toBeNull();
    // Started again, or waiting for a worker: only Core says what to do.
    expect(show([{ check_result: "failed: exit 1" }], "claimed")).toBeNull();
    expect(show([{ check_result: "failed: exit 1" }], "offered")).toBeNull();
  });
});

describe("What a plan's task cost", () => {
  // Engine answers a plan's root and each of its tasks with one table for the whole plan.
  const cost = {
    jobs: 5,
    inference: {
      items: [
        { job: "hof-a1", usd: 0.1, kind: "execution" },
        { job: "hof-b2", usd: 0.2, kind: "execution" },
        { job: "hof-a1", usd: 0.05, kind: "execution" },
      ],
    },
    worker: { items: [{ job: "hof-a1", usd: null, kind: "verification" }] },
    total: { usd: 0.35, estimate: true },
  };
  const read = (show: Record<string, unknown>) =>
    agentdTask(
      decodeShow(JSON.stringify({ state: "done", title: "Add tags", cost, ...show })),
      null,
    );

  it("is the sum of its own attempts, not the plan's total", () => {
    const task = read({ id: "hof-a1", plan_root: "hof-root", worker_tool: "claude" });
    expect(task.costUsd).toBeCloseTo(0.15);
    expect(task.planId).toBe("hof-root");
    expect(task.planCostUsd).toBeUndefined();
  });

  it("is unknown for a task with no priced attempt yet", () => {
    expect(read({ id: "hof-c3", plan_root: "hof-root" }).costUsd).toBeNull();
  });

  it("is the plan's total on its root only, under its own name", () => {
    const root = read({ id: "hof-root", children: ["hof-a1", "hof-b2", "hof-c3"] });
    expect(root.costUsd).toBeNull();
    expect(root.planCostUsd).toBe(0.35);
    expect(root.planTasks).toEqual(["hof-a1", "hof-b2", "hof-c3"]);
  });

  it("stays the total for a task on its own, or from an Engine without the lines", () => {
    expect(read({ id: "hof-a1", cost: { ...cost, jobs: 1 } }).costUsd).toBe(0.35);
    expect(read({ id: "hof-a1", cost: { total: { usd: 0.35 } } }).costUsd).toBe(0.35);
  });
});
