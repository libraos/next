const assert = require("node:assert/strict");
const test = require("node:test");

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const {
  besideTests,
  decide,
  formatOutputs,
  readWorkspace,
  selectJobs,
} = require("./ci-changes.cjs");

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
    changed_tests: [],
    mobile_ui: false,
    ci_scripts: false,
  });
});

test("a change in one package runs only the tests beside it", () => {
  const jobs = pr(["packages/shared/src/git.ts"]);
  assert.equal(jobs.tier, 1);
  // Not gitHelpers.test.ts (another file's) nor sub/git.test.ts (another folder's).
  assert.deepEqual(jobs.changed_tests, ["packages/shared/src/git.test.ts"]);
  assert.equal(jobs.mobile_ui, false);
});

test("a changed browser test, or the component it tests, runs that browser test", () => {
  assert.deepEqual(pr(["apps/web/src/components/Sidebar.browser.test.tsx"]).changed_tests, [
    "apps/web/src/components/Sidebar.browser.test.tsx",
  ]);
  assert.deepEqual(pr(["apps/web/src/components/Sidebar.tsx"]).changed_tests, [
    "apps/web/src/components/Sidebar.browser.test.tsx",
    "apps/web/src/components/Sidebar.logic.test.ts",
  ]);
});

test("a deleted source file selects nothing", () => {
  assert.deepEqual(pr(["packages/shared/src/removed.ts"]).changed_tests, []);
});

test("a change under apps/mobile runs the mobile UI tests", () => {
  const jobs = pr(["apps/mobile/src/app/index.tsx"]);
  assert.equal(jobs.tier, 1);
  assert.equal(jobs.mobile_ui, true);
});

test("a change under .github/ runs tier 2 and the CI script tests", () => {
  for (const file of [
    ".github/workflows/ci.yml",
    ".github/scripts/ci-changes.cjs",
    ".github/CODEOWNERS",
  ]) {
    assert.deepEqual(pr(["docs/user/install.md", file]), {
      tier: 2,
      reason: `changes CI: ${JSON.stringify(file)}`,
      full_tests: true,
      changed_tests: [],
      mobile_ui: true,
      ci_scripts: true,
    });
  }
});

// No test sits beside a dependency change, so tier 1 would run no unit suite for it.
test("a dependency or workspace change alone runs tier 2", () => {
  for (const file of [
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "package.json",
    ".pnpmfile.cjs",
    "patches/react-native-image-viewing@0.2.2.patch",
  ]) {
    const jobs = pr([file]);
    assert.equal(jobs.tier, 2, file);
    assert.equal(jobs.full_tests, true, file);
    assert.equal(jobs.mobile_ui, true, file);
  }
  // A package's own manifest stays tier 1: its package's tests run beside it.
  assert.equal(pr(["apps/web/package.json"]).tier, 1);
  assert.equal(
    selectJobs({ event: "push", ref: "refs/heads/main", files: ["pnpm-lock.yaml"], tracked }).tier,
    2,
  );
});

test("the full-tests label runs tier 2", () => {
  assert.equal(pr(["docs/user/install.md"], ["bug", "full-tests"]).tier, 2);
});

test("an unreadable change runs tier 2, on a pull request and on a push to main", () => {
  assert.equal(pr(null).tier, 2);
  const push = selectJobs({ event: "push", ref: "refs/heads/main", files: null, tracked });
  assert.equal(push.tier, 2);
  assert.equal(push.full_tests, true);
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
  assert.deepEqual(jobs.changed_tests, ["packages/shared/src/git.test.ts"]);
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

test("a .test.mjs under .github/scripts is a node test, not a vitest one", () => {
  const tracked = [".github/scripts/asc-next-build-number.test.mjs"];
  assert.deepEqual(besideTests([tracked[0]], tracked), { vitest: [], node: tracked });
  assert.equal(pr([tracked[0]]).ci_scripts, true);
});

test("a change to .github/scripts runs the CI script tests", () => {
  assert.equal(pr([".github/scripts/nightly-issue.test.cjs"]).ci_scripts, true);
  assert.equal(pr(["packages/shared/src/git.ts"]).ci_scripts, false);
});

const outputs = (text) =>
  text
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("=")[0]);

// $GITHUB_OUTPUT reads one `key=value` record per line, so a raw line break in a path would let
// a pull request's file name set any output.
test("a test file name with a line break cannot add or change an output", () => {
  const evil = "packages/shared/src/x\ntier=1\nfull_tests=false\nmobile_ui=false.test.ts";
  const { reason, ...jobs } = selectJobs({
    event: "pull_request",
    ref: "refs/pull/1/merge",
    files: [evil],
    tracked: [...tracked, evil],
  });
  assert.equal(jobs.tier, 1, reason);
  assert.deepEqual(jobs.changed_tests, [evil]);
  const values = { ...jobs, ...decide([evil], readWorkspace(), false).outputs };
  const lines = formatOutputs(values);
  for (const line of lines) assert.doesNotMatch(line, /[\r\n]/);
  const changed = lines.find((line) => line.startsWith("changed_tests="));
  assert.deepEqual(JSON.parse(changed.slice("changed_tests=".length)), [evil]);
  assert.equal(lines.filter((line) => line.startsWith("tier=")).length, 1);
  assert.throws(() => formatOutputs({ ...values, test_packages: "a\ntier=1" }), /test_packages/);
  assert.throws(() => formatOutputs({ ...values, tier: "1\nx=1" }), /tier/);
  assert.throws(() => formatOutputs({ ...values, build: "false" }), /build/);
});

test("the script prints only the fixed output keys, one record each, for a hostile path", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ci-changes-"));
  try {
    const evil = "packages/shared/src/a\nbuild=false\ntier=1.test.ts";
    const pathsFile = path.join(dir, "paths");
    const trackedFile = path.join(dir, "tracked");
    fs.writeFileSync(pathsFile, `${evil}\0`);
    fs.writeFileSync(trackedFile, `${evil}\0`);
    const stdout = execFileSync(
      process.execPath,
      [
        path.join(__dirname, "ci-changes.cjs"),
        "--event",
        "pull_request",
        "--ref",
        "refs/pull/1/merge",
        "--labels",
        "",
        "--paths",
        pathsFile,
        "--tracked",
        trackedFile,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const keys = outputs(stdout);
    assert.deepEqual(keys, [...new Set(keys)]);
    assert.deepEqual(keys.toSorted(), [
      "build",
      "changed_tests",
      "ci_scripts",
      "desktop_launch",
      "full_tests",
      "mobile_native",
      "mobile_ui",
      "release_smoke",
      "rust",
      "test",
      "test_packages",
      "test_server",
      "test_web",
      "tier",
    ]);
    assert.match(stdout, /^build=true$/m);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
