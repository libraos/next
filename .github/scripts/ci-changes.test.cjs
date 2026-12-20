const assert = require("node:assert/strict");
const test = require("node:test");

const { besideTests, selectJobs } = require("./ci-changes.cjs");

const tracked = [
  "docs/user/install.md",
  "packages/shared/src/git.ts",
  "packages/shared/src/git.test.ts",
  "packages/shared/src/gitHelpers.test.ts",
  "packages/shared/src/sub/git.test.ts",
  "apps/web/src/components/Sidebar.tsx",
  "apps/web/src/components/Sidebar.browser.test.tsx",
  "apps/web/src/components/Sidebar.logic.test.ts",
  "apps/mobile/src/app/index.tsx",
  ".github/workflows/ci.yml",
  ".github/scripts/ci-changes.cjs",
];

const pr = (files, labels = []) =>
  selectJobs({ event: "pull_request", ref: "refs/pull/1/merge", labels, files, tracked });

test("a docs-only pull request is tier 1 and runs no tests", () => {
  assert.deepEqual(pr(["docs/user/install.md"]), {
    tier: 1,
    reason: "pull request",
    full_tests: false,
    changed_tests: "",
    mobile_ui: false,
  });
});

test("a change in one package runs only the tests beside it", () => {
  const jobs = pr(["packages/shared/src/git.ts"]);
  assert.equal(jobs.tier, 1);
  // Not gitHelpers.test.ts (another file's) nor sub/git.test.ts (another folder's).
  assert.equal(jobs.changed_tests, "packages/shared/src/git.test.ts");
  assert.equal(jobs.mobile_ui, false);
});

test("a changed browser test, or the component it tests, runs that browser test", () => {
  assert.equal(
    pr(["apps/web/src/components/Sidebar.browser.test.tsx"]).changed_tests,
    "apps/web/src/components/Sidebar.browser.test.tsx",
  );
  assert.equal(
    pr(["apps/web/src/components/Sidebar.tsx"]).changed_tests,
    "apps/web/src/components/Sidebar.browser.test.tsx apps/web/src/components/Sidebar.logic.test.ts",
  );
});

test("a deleted source file selects nothing", () => {
  assert.equal(pr(["packages/shared/src/removed.ts"]).changed_tests, "");
});

test("a change under apps/mobile runs the mobile UI tests", () => {
  const jobs = pr(["apps/mobile/src/app/index.tsx"]);
  assert.equal(jobs.tier, 1);
  assert.equal(jobs.mobile_ui, true);
});

test("a change under .github/ runs tier 2", () => {
  for (const file of [".github/workflows/ci.yml", ".github/scripts/ci-changes.cjs"]) {
    assert.deepEqual(pr(["docs/user/install.md", file]), {
      tier: 2,
      reason: `changes CI: ${file}`,
      full_tests: true,
      changed_tests: "",
      mobile_ui: true,
    });
  }
});

test("the full-tests label runs tier 2", () => {
  assert.equal(pr(["docs/user/install.md"], ["bug", "full-tests"]).tier, 2);
});

test("an unreadable change runs tier 2", () => {
  assert.equal(pr(null).tier, 2);
});

test("the schedule, a release tag and a manual run are tier 2", () => {
  for (const [event, ref] of [
    ["schedule", "refs/heads/main"],
    ["push", "refs/tags/v1.2.3"],
    ["workflow_dispatch", "refs/heads/main"],
  ]) {
    const jobs = selectJobs({ event, ref, files: null, tracked });
    assert.equal(jobs.tier, 2, event);
    assert.equal(jobs.full_tests, true);
    assert.equal(jobs.mobile_ui, true);
  }
});

test("a push to main is tier 1: its whole suite runs at night", () => {
  const jobs = selectJobs({
    event: "push",
    ref: "refs/heads/main",
    files: ["packages/shared/src/git.ts"],
    tracked,
  });
  assert.equal(jobs.tier, 1);
  assert.equal(jobs.changed_tests, "packages/shared/src/git.test.ts");
});

test("node:test files under .github are not handed to vitest", () => {
  assert.deepEqual(
    besideTests(
      [".github/scripts/ci-changes.cjs"],
      [".github/scripts/ci-changes.cjs", ".github/scripts/ci-changes.test.cjs"],
    ),
    { vitest: [], node: [".github/scripts/ci-changes.test.cjs"] },
  );
});
