# 650: tiered tests

A pull request runs tier 1 (checks, typecheck, web build, the tests beside the change); every suite
runs nightly on main, on a release tag, by hand, and on a PR labeled `full-tests` or changing
`.github/` or the dependencies (`pnpm-lock.yaml`, `pnpm-workspace.yaml`, the root `package.json`,
`.pnpmfile.cjs`, `patches/`). In doubt, tier 2: an unreadable diff runs everything on a pull request
and on a push to main.

- `.github/scripts/ci-changes.cjs`: picks the tier and lists the tests beside the change (`selectJobs`); prints only fixed output keys with checked values, the test list as one JSON line (`formatOutputs`), so a file name with a line break cannot write its own output.
- `.github/actions/ci-changes/action.yml`: passes event, ref and labels; on a PR runs the base branch's copy of the script; writes outputs only when the script succeeds.
- `.github/workflows/ci.yml`: nightly, tag and manual triggers; no `labeled` trigger; shards only in tier 2; a `Unit tests (changed)` job for tier 1; a `CI script tests` job for the node:test files (tier 2 and any `.github/scripts` change); a nightly with a failed, cancelled or timed-out job reports an issue.
- `.github/workflows/full-tests-label.yml`: new. On `pull_request` `labeled`, one job runs only for the label `full-tests` on a pull request whose head is in this repository; `actions: write` only; it starts `ci.yml` and `mobile.yml` by `workflow_dispatch` on the head branch (`gh workflow run FILE --ref "$BRANCH"`, the branch passed through an env variable, no `github.event` value in the script). Both workflows run every suite on `workflow_dispatch` (`ci-changes` treats any event but a pull request or a branch push as tier 2; Mobile's `changes` job runs everything when the event is not a pull request). A fork pull request's label is read at its next push or reopen, as before.
- `.github/workflows/mobile.yml`: no `labeled` trigger; reads the diff NUL-separated without renames, as the CI action does; `.github/`, dependency changes, an unreadable diff and the `full-tests` label run everything; a nightly with a failed or cancelled job reports an issue.
- `.github/workflows/release.yml`: a tag builds only from a commit with a passing nightly or manual full run.
- `scripts/check-changed.ts`: its header and summary say the full suites run nightly.
- `AGENTS.md`, `CONTRIBUTING.md`: say the tiers.

Why no `labeled` trigger: GitHub cannot filter that event by label name, so any label (`bug`)
started a second run for the same revision whose checks all skipped under the usual names. The
`full-tests` label is read when the pull request is opened, reopened or pushed to. For a pull
request from this repository, `full-tests-label.yml` also starts the full run when the label is
added; for a fork pull request the label is read at the next push or reopen.

Why `Unit tests (web 1/2)` was cancelled on #642 and #649: both first attempts ran exactly 30
minutes, the job's `timeout-minutes`, sitting in `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`,
which never finished (339 of 340 files reported). In tier 2 that shard now runs only at night, and
a nightly whose shard is cancelled at its limit is reported; the hang itself is still open.

## Open, left for the owner (review of PR #654)

- The `pull_request` event. Both workflows run on `pull_request`, so the pull request's own copy of
  the workflows and of `.github/actions/ci-changes` decides which jobs run: a PR that edits them can
  choose its own tier and job conditions, and Mobile's whole selector is inline in the PR's
  workflow. Only the selector script is read from the base branch. The review's fix is a base-side
  `pull_request_target` policy job that reads PR metadata without running PR code, with the build
  and tests kept in unprivileged jobs. Left as is while `main` has no required checks: nothing yet
  relies on these checks being the base's.
- No aggregate check proves the selected tier's jobs ran: GitHub counts a skipped required check as
  passing. Needed before any of these checks is made required.
- Release gates. A desktop `v*` draft needs a passing scheduled or manual `ci.yml` run on its
  commit, but not a passing `mobile.yml` run, and the tag's own CI is not a prerequisite. A
  `mobile-v*` tag (and a manual Mobile release) uploads to TestFlight and Play internal once the
  bundle check passes, while the Android and iOS UI suites may be failing or still running; this
  predates #650. The desktop guard also lives in the workflow at the tag's target, so a tag on an
  older commit skips it. The owner decides these gates.
- The web shard's hang in `ChatView.cloudGateway.browser.test.tsx` (above).
