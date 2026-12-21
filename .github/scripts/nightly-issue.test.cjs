const assert = require("node:assert/strict");
const test = require("node:test");

const {
  TITLE,
  assertNightlyPassed,
  issueBody,
  reportFailingNightly,
} = require("./nightly-issue.cjs");

const context = { repo: { owner: "libraos", repo: "next" }, runId: 9 };

const defaultJobs = [
  {
    name: "Unit tests (web 1/2)",
    html_url: "https://job/1",
    conclusion: "failure",
    steps: [{ name: "Test", conclusion: "failure" }],
  },
  { name: "Typecheck", html_url: "https://job/2", conclusion: "success", steps: [] },
];

function fakeGithub({ greenRuns = [], openIssues = [], runsOnSha = [], jobs = defaultJobs } = {}) {
  const calls = [];
  const rest = {
    actions: {
      getWorkflowRun: async () => ({
        data: { name: "CI", html_url: "https://ci/9", head_sha: "bbbbbbbbbbbbbbbb" },
      }),
      listJobsForWorkflowRun: "jobs",
      listWorkflowRuns: async (params) => ({
        data: { workflow_runs: params.head_sha ? runsOnSha : greenRuns },
      }),
    },
    repos: {
      listCommits: async ({ sha }) => {
        calls.push(["commits", sha]);
        return { data: [{ sha: "eeeeeeeeeeeeeeee", commit: { message: "feat: y" } }] };
      },
      compareCommitsWithBasehead: async ({ basehead }) => {
        calls.push(["compare", basehead]);
        return {
          data: { commits: [{ sha: "cccccccccccccccc", commit: { message: "fix: x\n\nbody" } }] },
        };
      },
    },
    issues: {
      listForRepo: "issues",
      create: async (params) => {
        calls.push(["create", params]);
        return { data: { number: 77 } };
      },
      createComment: async (params) => {
        calls.push(["comment", params]);
        return { data: {} };
      },
    },
  };
  const paginate = async (method) => (method === "jobs" ? jobs : openIssues);
  return { calls, github: { rest, paginate } };
}

test("a failing nightly opens one issue naming the failing jobs and the merges since green", async () => {
  const { calls, github } = fakeGithub({ greenRuns: [{ head_sha: "aaaaaaaaaaaaaaaa" }] });
  assert.equal(await reportFailingNightly({ github, context }), 77);
  assert.deepEqual(calls[0], ["compare", "aaaaaaaaaaaaaaaa...bbbbbbbbbbbbbbbb"]);
  const [kind, { title, body }] = calls[1];
  assert.equal(kind, "create");
  assert.equal(title, TITLE);
  assert.match(body, /\[`Unit tests \(web 1\/2\)`\]\(https:\/\/job\/1\) failure \(step: `Test`\)/);
  assert.doesNotMatch(body, /Typecheck/);
  assert.match(body, /Merged since the last green nightly \(aaaaaaaaaaaa\)/);
  assert.match(body, /- cccccccccccc `fix: x`$/m);
});

test("a second failing nightly comments on the open issue", async () => {
  const { calls, github } = fakeGithub({ openIssues: [{ number: 5, title: TITLE }] });
  assert.equal(await reportFailingNightly({ github, context, workflow: "mobile.yml" }), 5);
  assert.deepEqual(calls[0], ["commits", "bbbbbbbbbbbbbbbb"]);
  assert.equal(calls[1][0], "comment");
  assert.equal(calls[1][1].issue_number, 5);
  assert.match(calls[1][1].body, /no green nightly found/);
  assert.match(calls[1][1].body, /- eeeeeeeeeeee `feat: y`$/m);
});

// A shard cancelled at its time limit concludes `cancelled`, not `failure`.
test("a cancelled or timed-out job is reported with the failed ones", async () => {
  const { calls, github } = fakeGithub({
    jobs: [
      {
        name: "Unit tests (web 1/2)",
        html_url: "https://job/1",
        conclusion: "cancelled",
        steps: [{ name: "Test", conclusion: "cancelled" }],
      },
      { name: "UI tests (iOS)", html_url: "https://job/3", conclusion: "timed_out", steps: [] },
      { name: "Typecheck", html_url: "https://job/2", conclusion: "success", steps: [] },
      { name: "Unit tests (changed)", html_url: "https://job/4", conclusion: "skipped" },
    ],
  });
  await reportFailingNightly({ github, context });
  const { body } = calls.find(([kind]) => kind === "create")[1];
  assert.match(
    body,
    /\[`Unit tests \(web 1\/2\)`\]\(https:\/\/job\/1\) cancelled \(step: `Test`\)/,
  );
  assert.match(body, /\[`UI tests \(iOS\)`\]\(https:\/\/job\/3\) timed_out/);
  assert.doesNotMatch(body, /Typecheck|Unit tests \(changed\)/);
});

test("Markdown in a commit subject or job name is shown as text", () => {
  const body = issueBody({
    run: { name: "CI [x](https://evil)", html_url: "https://ci/9", head_sha: "bbbbbbbbbbbbbbbb" },
    failing: [
      {
        name: "job `a` <img src=x> @team",
        html_url: "https://job/1",
        conclusion: "failure",
        steps: [{ name: "**step**", conclusion: "failure" }],
      },
    ],
    commits: [
      {
        sha: "cccccccccccccccc",
        commit: { message: "fix: [click](https://evil) @org/team #1\n\nbody" },
      },
      { sha: "dddddddddddddddd", commit: { message: "``" } },
    ],
    green: { head_sha: "aaaaaaaaaaaaaaaa" },
  });
  assert.match(body, /^- cccccccccccc `fix: \[click\]\(https:\/\/evil\) @org\/team #1`$/m);
  assert.match(body, /^- dddddddddddd ``` `` ```$/m);
  assert.match(
    body,
    /\[``job `a` <img src=x> @team``\]\(https:\/\/job\/1\) failure \(step: `\*\*step\*\*`\)/,
  );
  assert.match(body, /The nightly `CI \[x\]\(https:\/\/evil\)` run/);
});

test("a release needs a passing nightly or manual full run on its commit", async () => {
  const sha = "dddddddddddd";
  await assert.rejects(
    assertNightlyPassed({ github: fakeGithub().github, context, sha }),
    /No passing nightly ran on dddddddddddd/,
  );
  await assert.rejects(
    assertNightlyPassed({
      github: fakeGithub({ runsOnSha: [{ event: "push" }] }).github,
      context,
      sha,
    }),
  );
  for (const event of ["schedule", "workflow_dispatch"]) {
    await assertNightlyPassed({
      github: fakeGithub({ runsOnSha: [{ event }] }).github,
      context,
      sha,
    });
  }
});
