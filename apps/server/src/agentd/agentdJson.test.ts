import { describe, expect, it } from "@effect/vitest";
import { AgentdHandoffProgressJson, AgentdHandoffShowJson } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import {
  agentdSshHosts,
  agentdSshModelMissing,
  agentdTask,
  agentdTaskRow,
  routeFields,
  taskProgress,
} from "./agentdJson.ts";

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

describe("agentdSshHosts", () => {
  it("reads the SSH hosts of env list, ignoring unknown fields and other kinds", () => {
    const hosts = agentdSshHosts(
      JSON.stringify({
        environments: [
          {
            name: "box",
            kind: "ssh",
            person: "ann",
            user: "ann",
            host: "box.example.com",
            port: 2222,
            key_file: "/home/ann/.ssh/id_ed25519",
            last_connect: "2026-12-10T09:00:00Z",
            installed: { claude: "2.0.1" },
            future: true,
          },
          { name: "pod", kind: "k8s", user: "ann", host: "pod.example.com", port: 22 },
        ],
        more: 1,
      }),
    );
    expect(hosts).toEqual([
      {
        name: "box",
        user: "ann",
        host: "box.example.com",
        port: 2222,
        lastConnect: "2026-12-10T09:00:00Z",
        refused: null,
      },
    ]);
  });

  it("drops a host with a bad name, host or port", () => {
    const entry = { name: "box", kind: "ssh", user: "ann", host: "box.example.com", port: 22 };
    expect(
      agentdSshHosts(
        JSON.stringify({
          environments: [
            { ...entry, name: "Box" },
            { ...entry, name: "../box" },
            { ...entry, host: "" },
            { ...entry, port: 0 },
            { ...entry, port: 70000 },
            { ...entry, port: "22" },
            { ...entry, last_connect: 5 },
            entry,
          ],
        }),
      ),
    ).toEqual([
      {
        name: "box",
        user: "ann",
        host: "box.example.com",
        port: 22,
        lastConnect: null,
        refused: null,
      },
    ]);
  });

  it("carries the team policy's refusal", () => {
    const entry = { name: "box", kind: "ssh", user: "ann", host: "box.example.com", port: 22 };
    expect(
      agentdSshHosts(
        JSON.stringify({
          environments: [
            {
              ...entry,
              allowed: false,
              refused: "SSH host box.example.com is not one your team's admin allows",
            },
            { ...entry, name: "off", allowed: false },
            { ...entry, name: "ok", allowed: true },
          ],
        }),
      )?.map((host) => [host.name, host.refused]),
    ).toEqual([
      ["box", "SSH host box.example.com is not one your team's admin allows"],
      ["off", "your team's SSH policy does not allow this host"],
      ["ok", null],
    ]);
  });

  it("names the agent CLIs an SSH task would have no model key for", () => {
    expect(
      agentdSshModelMissing(
        JSON.stringify({
          environments: [],
          model_access: {
            claude: { ready: false, fix: "set [dispatch] claude_base_url" },
            codex: { ready: true },
            "Bad Tool": { ready: false },
            pi: { ready: false },
          },
        }),
      ),
    ).toEqual({
      claude: "set [dispatch] claude_base_url",
      pi: "LibraOS Engine has no model key to send to an SSH host",
    });
    expect(agentdSshModelMissing(JSON.stringify({ environments: [] }))).toEqual({});
    expect(agentdSshModelMissing("nope")).toEqual({});
  });

  it("is null for an answer it can't read", () => {
    expect(agentdSshHosts("not json")).toBeNull();
    expect(agentdSshHosts("[]")).toBeNull();
    expect(agentdSshHosts(JSON.stringify({ environments: {} }))).toBeNull();
    expect(agentdSshHosts(JSON.stringify({ environments: [] }))).toEqual([]);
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
