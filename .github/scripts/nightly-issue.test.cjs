const assert = require("node:assert/strict");
const test = require("node:test");

const { TITLE, assertNightlyPassed, reportFailingNightly } = require("./nightly-issue.cjs");

const context = { repo: { owner: "libraos", repo: "next" }, runId: 9 };

function fakeGithub({ greenRuns = [], openIssues = [], runsOnSha = [] } = {}) {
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
  const paginate = async (method) =>
    method === "jobs"
      ? [
          {
            name: "Unit tests (web 1/2)",
            html_url: "https://job/1",
            conclusion: "failure",
            steps: [{ name: "Test", conclusion: "failure" }],
          },
          { name: "Typecheck", html_url: "https://job/2", conclusion: "success", steps: [] },
        ]
      : openIssues;
  return { calls, github: { rest, paginate } };
}

test("a failing nightly opens one issue naming the failing jobs and the merges since green", async () => {
  const { calls, github } = fakeGithub({ greenRuns: [{ head_sha: "aaaaaaaaaaaaaaaa" }] });
  assert.equal(await reportFailingNightly({ github, context }), 77);
  assert.deepEqual(calls[0], ["compare", "aaaaaaaaaaaaaaaa...bbbbbbbbbbbbbbbb"]);
  const [kind, { title, body }] = calls[1];
  assert.equal(kind, "create");
  assert.equal(title, TITLE);
  assert.match(body, /\[Unit tests \(web 1\/2\)\]\(https:\/\/job\/1\) \(step: Test\)/);
  assert.doesNotMatch(body, /Typecheck/);
  assert.match(body, /Merged since the last green nightly \(aaaaaaaaaaaa\)/);
  assert.match(body, /- cccccccccccc fix: x$/m);
});

test("a second failing nightly comments on the open issue", async () => {
  const { calls, github } = fakeGithub({ openIssues: [{ number: 5, title: TITLE }] });
  assert.equal(await reportFailingNightly({ github, context, workflow: "mobile.yml" }), 5);
  assert.equal(calls[0][0], "comment");
  assert.equal(calls[0][1].issue_number, 5);
  assert.match(calls[0][1].body, /no green nightly found/);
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
