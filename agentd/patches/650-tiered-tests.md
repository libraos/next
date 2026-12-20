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
