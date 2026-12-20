# 650: tiered tests

A pull request runs tier 1 (checks, typecheck, web build, the tests beside the change); every suite
runs nightly on main, on a release tag, by hand, and on a PR labeled `full-tests` or changing `.github/`.

- `.github/scripts/ci-changes.cjs`: picks the tier and lists the tests beside the change (`selectJobs`).
- `.github/actions/ci-changes/action.yml`: passes event, ref and labels; on a PR runs the base branch's copy of the script.
- `.github/workflows/ci.yml`: nightly, tag and manual triggers; shards only in tier 2; a `Unit tests (changed)` job for tier 1; a failing nightly reports an issue.
- `.github/workflows/mobile.yml`: the `full-tests` label and `.github/` changes run the UI tests; a failing nightly reports an issue.
- `.github/workflows/release.yml`: a tag builds only from a commit with a passing nightly or manual full run.
- `scripts/check-changed.ts`: its header and summary say the full suites run nightly.
- `AGENTS.md`, `CONTRIBUTING.md`: say the tiers.

Why `Unit tests (web 1/2)` was cancelled on #642 and #649: both first attempts ran exactly 30
minutes, the job's `timeout-minutes`, sitting in `apps/web/src/components/ChatView.cloudGateway.browser.test.tsx`,
which never finished (339 of 340 files reported). In tier 2 that shard now runs only at night; the
hang itself is still open.
