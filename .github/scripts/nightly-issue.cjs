// The nightly run of ci.yml runs every suite (tier 2). A failing one opens or updates one issue;
// a release is built only from a commit whose nightly passed.
const TITLE = "Nightly tests are failing on main";
const WORKFLOW = "ci.yml";

async function lastGreenNightly({ github, context, workflow }) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...context.repo,
    workflow_id: workflow,
    event: "schedule",
    branch: "main",
    status: "success",
    per_page: 1,
  });
  return data.workflow_runs[0];
}

function issueBody({ run, failing, commits, green }) {
  const lines = [
    `The nightly ${run.name} run ${run.html_url} failed on ${run.head_sha.slice(0, 12)}.`,
    "",
    "## Failing jobs",
    "",
    ...failing.map((job) => {
      const steps = (job.steps ?? []).filter((step) => step.conclusion === "failure");
      const where = steps.length > 0 ? ` (step: ${steps.map((step) => step.name).join(", ")})` : "";
      return `- [${job.name}](${job.html_url})${where}`;
    }),
    "",
    green
      ? `## Merged since the last green nightly (${green.head_sha.slice(0, 12)})`
      : "## Recent commits (no green nightly found)",
    "",
    ...(commits.length > 0
      ? commits.map(
          (commit) => `- ${commit.sha.slice(0, 12)} ${commit.commit.message.split("\n")[0]}`,
        )
      : ["- none"]),
    "",
    "No release is built until a nightly passes.",
  ];
  return lines.join("\n");
}

// Both nightly workflows report to the same open issue, each run as a comment.
async function reportFailingNightly({ github, context, workflow = WORKFLOW }) {
  const runId = context.runId;
  const { data: run } = await github.rest.actions.getWorkflowRun({
    ...context.repo,
    run_id: runId,
  });
  const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
    ...context.repo,
    run_id: runId,
    per_page: 100,
  });
  const failing = jobs.filter((job) => job.conclusion === "failure");
  const green = await lastGreenNightly({ github, context, workflow });
  let commits = [];
  if (green) {
    const { data } = await github.rest.repos.compareCommitsWithBasehead({
      ...context.repo,
      basehead: `${green.head_sha}...${run.head_sha}`,
    });
    commits = data.commits;
  }
  const body = issueBody({ run, failing, commits, green });

  const open = await github.paginate(github.rest.issues.listForRepo, {
    ...context.repo,
    state: "open",
    creator: "github-actions[bot]",
    per_page: 100,
  });
  const existing = open.find((issue) => issue.title === TITLE && !issue.pull_request);
  if (existing) {
    await github.rest.issues.createComment({
      ...context.repo,
      issue_number: existing.number,
      body,
    });
    return existing.number;
  }
  const { data: created } = await github.rest.issues.create({
    ...context.repo,
    title: TITLE,
    body,
  });
  return created.number;
}

// A full run that passed: the nightly, or one dispatched by hand on the commit.
const FULL_RUN_EVENTS = new Set(["schedule", "workflow_dispatch"]);

// Refuses a release from a commit no passing full run (tier 2) ran on.
async function assertNightlyPassed({ github, context, sha }) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...context.repo,
    workflow_id: WORKFLOW,
    head_sha: sha,
    status: "success",
    per_page: 100,
  });
  if (!data.workflow_runs.some((run) => FULL_RUN_EVENTS.has(run.event))) {
    throw new Error(
      `No passing nightly ran on ${sha}. Release from a commit whose nightly passed, or run ${WORKFLOW} on it by hand (workflow_dispatch) and tag again once it passes.`,
    );
  }
}

module.exports = { TITLE, issueBody, reportFailingNightly, assertNightlyPassed };
