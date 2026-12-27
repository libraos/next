// Unknown paths run every job; recognized packages pull in their dependents.
// scripts/check-changed.ts shares these decisions so local checks match CI.
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");

const INERT = [
  /^docs\//,
  /^\.(agents|cursor|vscode|devcontainer|macroscope|repos)\//,
  /^[^/]+\.md$/,
  /^LICENSE$/,
  // AgentD Next patch notes and design docs.
  /^agentd\/(patches|design)\/|^agentd\/[^/]+\.md$/,
];

// Shared test setup and vendored mobile dependencies affect every package.
const RUNS_EVERYTHING = [
  /^packages\/shared\/src\/(HostProcess|testing\/(longTempDir|providerEnv|gitEnv|gitRepositoryEnv))\.ts$/,
  /^apps\/mobile\/deps\//,
];

// Includes cross-package reads absent from package.json dependencies.
const EXTRA_OWNERS = [
  // Vite configs and tsconfigs of these apps import scripts/lib directly.
  [/^scripts\/lib\//, ["@t3tools/desktop", "@t3tools/mobile", "@t3tools/web", "t3"]],
  // scripts/build-desktop-artifact.ts reads the GNOME extension manifest.
  [/^apps\/desktop\/gnome-extension\//, ["@t3tools/scripts"]],
  [/^native\/browser-secret\//, ["@t3tools/desktop"]],
  [/^native\/kde-snap-shot\//, ["@t3tools/desktop"]],
  [/^native\/libghostty-vt\//, ["@t3tools/web", "@t3tools/mobile-nitro"]],
  // apps/mobile-nitro imports/bundles/symlinks shared catalogs, assets, browser streams, and native sources from apps/mobile.
  [/^apps\/mobile\/gt\.config\.json$/, ["@t3tools/mobile-nitro"]],
  [/^apps\/mobile\/src\/i18n\/translations\//, ["@t3tools/mobile-nitro"]],
  [/^apps\/mobile\/assets\//, ["@t3tools/mobile-nitro"]],
  [
    /^apps\/mobile\/src\/features\/(browser\/preview-stream|devices\/device-stream)\.browser\.ts$/,
    ["@t3tools/mobile-nitro"],
  ],
  [/^apps\/mobile\/modules\/(t3-highlights|t3-terminal)\//, ["@t3tools/mobile-nitro"]],
  [
    /^apps\/mobile\/modules\/t3-preview-tunnel\/ios\/T3SocksListener\.swift$/,
    ["@t3tools/mobile-nitro"],
  ],
];
const RUST = /^native\/(resource-monitor|kde-snap-shot|hyprland-snap-shot)\//;

// These tests read other packages without declaring dependencies.
const TEST_ONLY_DEPS = {
  // Evals import the server's source to test its real model-facing text, and each client's search
  // order to test where results land.
  "@t3tools/evals": [
    "t3",
    "@t3tools/client-runtime",
    "@t3tools/mobile",
    "@t3tools/mobile-nitro",
    "@t3tools/web",
  ],
  "@t3tools/provider-pi": ["@t3tools/client-runtime"],
  "@t3tools/scripts": [
    "@t3tools/desktop",
    "@t3tools/mobile",
    "@t3tools/web",
    "t3",
    "@t3tools/provider-cursor",
  ],
};
// The server bundles the web build without importing it.
const BUILD_ONLY_DEPS = { t3: ["@t3tools/web"] };

const MOBILE_NATIVE =
  /^apps\/mobile\/.*\.(swift|kt|kts)$|^apps\/mobile\/(\.swiftlint\.yml|detekt\.yml|\.editorconfig|Brewfile)$|^scripts\/mobile-native-static-check\.ts$|^package\.json$|^\.github\/workflows\/ci\.yml$|^\.github\/scripts\/ci-changes\.cjs$|^\.github\/actions\/ci-changes\//s;

// Startup, migration, settlement, and sidebar paths that decide whether an upgraded user's
// threads show after launch. Build runs scripts/smoke-desktop-app.ts for them, so they do not
// first fail in the release launch check.
const DESKTOP_LAUNCH = [
  /^apps\/desktop\/src\/((main|boot|compileCache|serverCompileCache)\.ts$|(app|backend|window)\/)/,
  /^apps\/desktop\/src\/electron\/(ElectronApp|ElectronProtocol|ElectronWindow)\.ts$/,
  /^apps\/web\/src\/((main|AppRoot|appInit)\.tsx|(bootstrap|router)\.ts)$/,
  /^apps\/web\/src\/.*sidebar/is,
  /^apps\/server\/src\/(bin|binMain|server|serverRuntimeStartup)\.ts$/,
  /^apps\/server\/src\/persistence\/Migrations/,
  /^apps\/server\/src\/orchestration-v2\/((ThreadSettlementService|ProjectionStore)\.ts$|legacy\/)/,
  /^packages\/contracts\/src\/settings\.ts$/,
  /^scripts\/(smoke-desktop-app\.ts|fixtures\/desktop-launch\/)/,
];

const OWN_TEST_JOB = new Set(["t3", "@t3tools/web", "@t3tools/monorepo"]);
// Packages whose `test` task lives in vite.config.ts (for Vite+ caching) rather than package.json scripts.
const VITE_TASK_TEST_PACKAGES = new Set([
  "@t3tools/client-runtime",
  "@t3tools/contracts",
  "@t3tools/desktop",
  "@t3tools/evals",
  "@t3tools/issue-tracker-jira",
  "@t3tools/issue-tracker-linear",
  "@t3tools/marketing",
  "@t3tools/mobile",
  "@t3tools/oxlint-plugin-t3code",
  "@t3tools/provider-acp",
  "@t3tools/provider-acp-registry",
  "@t3tools/provider-core",
  "@t3tools/provider-cursor",
  "@t3tools/provider-fx",
  "@t3tools/provider-kiro",
  "@t3tools/provider-muse",
  "@t3tools/provider-opencode",
  "@t3tools/provider-pi",
  "@t3tools/provider-testing",
  "@t3tools/secret-provider-core",
  "@t3tools/secret-provider-onepassword",
  "@t3tools/shared",
  "@t3tools/source-control-azure-devops",
  "@t3tools/source-control-bitbucket",
  "@t3tools/source-control-bitbucket-data-center",
  "@t3tools/source-control-core",
  "@t3tools/source-control-cursor-origin",
  "@t3tools/source-control-forgejo",
  "@t3tools/source-control-gitcafe",
  "@t3tools/source-control-github",
  "@t3tools/source-control-gitlab",
  "@t3tools/source-control-tanstack-source",
  "@t3tools/ssh",
  "@t3tools/tailscale",
  "@t3tools/task-cache",
  "effect-acp",
  "effect-codex-app-server",
  "t3code-relay",
]);

function readWorkspace() {
  const patterns = [];
  let inPackages = false;
  for (const line of fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8").split("\n")) {
    if (/^\S/.test(line)) inPackages = line.startsWith("packages:");
    const entry = inPackages && line.match(/^\s+-\s+["']?([^"'\s]+)/);
    if (entry) patterns.push(entry[1]);
  }

  const dirs = patterns.flatMap((pattern) => {
    if (!pattern.endsWith("/*")) return [pattern];
    const parent = pattern.slice(0, -2);
    return fs.readdirSync(path.join(root, parent)).map((name) => `${parent}/${name}`);
  });

  const packages = [];
  for (const dir of dirs) {
    const manifestPath = path.join(root, dir, "package.json");
    if (!fs.existsSync(manifestPath)) continue;
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const deps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
    };
    packages.push({
      name: manifest.name,
      dir,
      hasTest: Boolean(manifest.scripts?.test) || VITE_TASK_TEST_PACKAGES.has(manifest.name),
      deps: Object.keys(deps).filter(
        (dep) =>
          String(deps[dep]).startsWith("workspace:") &&
          !BUILD_ONLY_DEPS[manifest.name]?.includes(dep),
      ),
    });
  }
  return packages;
}

// [] means inert; null means unknown and requires every job.
function ownersOf(file, roots) {
  const extra = EXTRA_OWNERS.flatMap(([pattern, names]) => (pattern.test(file) ? names : []));
  if (INERT.some((pattern) => pattern.test(file))) return extra;
  // A manifest can change dependencies or versions other packages read.
  if (path.posix.basename(file) === "package.json") return null;
  if (RUNS_EVERYTHING.some((pattern) => pattern.test(file))) return null;
  // scripts/build-desktop-artifact.test.ts reads the crates' sources.
  if (RUST.test(file)) return ["@t3tools/scripts", ...extra];

  let end = file.lastIndexOf("/");
  while (end > 0) {
    const owner = roots.get(file.slice(0, end));
    if (owner) return [owner.name, ...extra];
    end = file.lastIndexOf("/", end - 1);
  }
  return extra.length > 0 ? extra : null;
}

function decide(files, packages, full) {
  const all = new Set(packages.map((pkg) => pkg.name));
  const roots = new Map(packages.map((pkg) => [pkg.dir, pkg]));
  let affected = new Set();
  let everything = full || files === null;
  let rust = false;

  for (const file of files ?? []) {
    if (RUST.test(file)) rust = true;
    const owners = ownersOf(file, roots);
    if (owners === null) {
      everything = true;
      console.error(`Runs everything: ${JSON.stringify(file)}`);
    } else {
      for (const owner of owners) affected.add(owner);
    }
  }

  // Release smoke reads scripts/ itself, not what the scripts tests read.
  let scriptsChanged = everything;
  if (everything) {
    affected = all;
  } else {
    let grew = true;
    while (grew) {
      grew = false;
      for (const pkg of packages) {
        if (!affected.has(pkg.name) && pkg.deps.some((dep) => affected.has(dep))) {
          affected.add(pkg.name);
          grew = true;
        }
      }
    }
    scriptsChanged = affected.has("@t3tools/scripts");
    for (const [name, deps] of Object.entries(TEST_ONLY_DEPS)) {
      if (deps.some((dep) => affected.has(dep))) affected.add(name);
    }
  }

  const tested = packages.filter(
    (pkg) => pkg.hasTest && !OWN_TEST_JOB.has(pkg.name) && affected.has(pkg.name),
  );
  const has = (name) => affected.has(name);
  const desktopLaunch =
    everything ||
    files.some(
      (file) => !/\.test\.tsx?$/.test(file) && DESKTOP_LAUNCH.some((pattern) => pattern.test(file)),
    );

  return {
    affected: [...affected].sort(),
    outputs: {
      build: has("@t3tools/desktop") || has("t3") || has("@t3tools/web") || desktopLaunch,
      desktop_launch: desktopLaunch,
      test: tested.length > 0,
      // Empty means every package the Test job covers.
      test_packages: everything ? "" : tested.map((pkg) => pkg.name).join(" "),
      test_web: has("@t3tools/web"),
      test_server: has("t3"),
      rust: everything || rust,
      release_smoke: scriptsChanged,
      mobile_native: files === null || files.some((file) => MOBILE_NATIVE.test(file)),
    },
  };
}

const FULL_TESTS_LABEL = "full-tests";
const TEST_FILE = /\.test\.[cm]?[jt]sx?$/;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|astro)$/;
const MOBILE_UI = /^(apps\/mobile\/|scripts\/mobile-|pnpm-lock\.yaml$)/;
// Dependencies and the workspace reach every package, but no test sits beside them.
const DEPENDENCIES =
  /^(pnpm-lock\.yaml|pnpm-workspace\.yaml|package\.json|\.pnpmfile\.cjs)$|^patches\//;

// Tier 1 (a pull request) runs the tests beside the change; tier 2 runs every suite. In doubt,
// tier 2: an unreadable change, a dependency change (no test sits beside it), and a change under
// .github/ (its own copy of this selection must not choose less). A push to a branch is tier 1
// too: main's whole suite runs at night.
function decideTier({ event, ref = "", labels = [], files }) {
  const branchPush = event === "push" && ref.startsWith("refs/heads/");
  if (event !== "pull_request" && !branchPush) return { tier: 2, reason: `${event} ${ref}`.trim() };
  if (labels.includes(FULL_TESTS_LABEL)) return { tier: 2, reason: `labeled ${FULL_TESTS_LABEL}` };
  if (files === null) return { tier: 2, reason: "the change could not be read" };
  const ci = files.find((file) => file.startsWith(".github/"));
  if (ci) return { tier: 2, reason: `changes CI: ${JSON.stringify(ci)}` };
  const dependency = files.find((file) => DEPENDENCIES.test(file));
  if (dependency) return { tier: 2, reason: `changes dependencies: ${JSON.stringify(dependency)}` };
  return { tier: 1, reason: branchPush ? `push to ${ref}` : "pull request" };
}

// The changed test files and the ones beside a changed source file (foo.ts -> foo.test.ts,
// foo.browser.test.tsx), as scripts/check-changed.ts selects them. `tracked` is every file in
// the checkout; a deleted file selects nothing.
function besideTests(files, tracked) {
  const present = new Set(tracked);
  const selected = new Set();
  for (const file of files) {
    if (!present.has(file) || !CODE_FILE.test(file)) continue;
    if (TEST_FILE.test(file)) {
      selected.add(file);
      continue;
    }
    const prefix = file.replace(CODE_FILE, ".");
    for (const candidate of tracked) {
      if (
        candidate.startsWith(prefix) &&
        !candidate.slice(prefix.length).includes("/") &&
        TEST_FILE.test(candidate)
      ) {
        selected.add(candidate);
      }
    }
  }
  // node:test files under .github/scripts run with `node --test`, not vitest.
  const tests = [...selected].sort();
  return {
    vitest: tests.filter((file) => !file.startsWith(".github/")),
    node: tests.filter((file) => file.startsWith(".github/")),
  };
}

// What each tier runs: tier 2 every suite, tier 1 the tests beside the change and the mobile
// UI tests when the change touches the app. The node:test files under .github/scripts run in
// tier 2 and whenever .github/scripts changes.
function selectJobs({ event, ref, labels, files, tracked }) {
  const { tier, reason } = decideTier({ event, ref, labels, files });
  if (tier === 2 || files === null) {
    return { tier, reason, full_tests: true, changed_tests: [], mobile_ui: true, ci_scripts: true };
  }
  const { vitest } = besideTests(files, tracked);
  return {
    tier,
    reason,
    full_tests: false,
    changed_tests: vitest,
    mobile_ui: files.some((file) => MOBILE_UI.test(file)),
    ci_scripts: files.some((file) => file.startsWith(".github/scripts/")),
  };
}

// Every workflow output, under a fixed key with a checked value. A path can hold any byte but
// NUL, a line break included, so paths leave only as one JSON line: printed raw, a file name could
// write its own `key=value` record into $GITHUB_OUTPUT.
const PACKAGE_LIST = /^(?:[@\w./-]+(?: [@\w./-]+)*)?$/;
const OUTPUTS = {
  tier: (value) => (value === 1 || value === 2 ? String(value) : undefined),
  changed_tests: (value) =>
    Array.isArray(value) && value.every((file) => typeof file === "string")
      ? JSON.stringify(value)
      : undefined,
  test_packages: (value) =>
    typeof value === "string" && PACKAGE_LIST.test(value) ? value : undefined,
};
const BOOLEAN_OUTPUTS = [
  "full_tests",
  "mobile_ui",
  "ci_scripts",
  "build",
  "desktop_launch",
  "test",
  "test_web",
  "test_server",
  "rust",
  "release_smoke",
  "mobile_native",
];
for (const key of BOOLEAN_OUTPUTS) {
  OUTPUTS[key] = (value) => (typeof value === "boolean" ? String(value) : undefined);
}

function formatOutputs(values) {
  return Object.entries(OUTPUTS).map(([key, format]) => {
    const value = format(values[key]);
    if (value === undefined || /[\r\n]/.test(value)) {
      throw new Error(`Invalid CI output ${key}: ${JSON.stringify(values[key])}`);
    }
    return `${key}=${value}`;
  });
}

// NUL-separated (`git diff -z`, `git ls-files -z`): newline-separated output quotes unusual paths.
const readPaths = (file) => fs.readFileSync(file, "utf8").split("\0").filter(Boolean);

function main() {
  const args = process.argv.slice(2);
  const option = (name) => {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
  };
  const pathsFile = option("--paths");
  const files = pathsFile === undefined ? null : readPaths(pathsFile);
  const trackedFile = option("--tracked");
  const { reason, ...jobs } = selectJobs({
    event: option("--event") ?? "workflow_dispatch",
    ref: option("--ref"),
    labels: (option("--labels") ?? "").split(",").filter(Boolean),
    files,
    tracked: trackedFile === undefined ? [] : readPaths(trackedFile),
  });
  console.error(`Tier ${jobs.tier}: ${reason}`);
  const { affected, outputs } = decide(files, readWorkspace(), jobs.tier === 2);
  console.error(`Affected packages: ${affected.join(", ") || "none"}`);
  for (const line of formatOutputs({ ...jobs, ...outputs })) console.log(line);
}

module.exports = { readWorkspace, decide, besideTests, selectJobs, formatOutputs };

if (require.main === module) main();
