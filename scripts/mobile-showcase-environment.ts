// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date -- This host-side fixture creates an isolated local environment.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeUtil from "node:util";

const execFile = NodeUtil.promisify(NodeChildProcess.execFile);

const SHOWCASE_PROJECT_ID = "libraos-next";
const SHOWCASE_THREAD_ID = "computer-status";

export const SHOWCASE_SCENES = [
  "threads",
  "thread",
  "terminal",
  "review",
  "environments",
  "agent-activity",
] as const;
export type ShowcaseScene = (typeof SHOWCASE_SCENES)[number];

const MODEL_SELECTION = JSON.stringify({ instanceId: "codex", model: "gpt-5.4" });
const PROJECT_SCRIPTS = JSON.stringify([
  {
    id: "dev",
    name: "Dev",
    command: "pnpm dev",
    icon: "play",
    runOnWorktreeCreate: false,
  },
  {
    id: "test",
    name: "Tests",
    command: "pnpm test",
    icon: "test",
    runOnWorktreeCreate: false,
  },
]);

const SHOWCASE_TERMINAL_PROMPT =
  "\u001b[1;32m→\u001b[0m \u001b[1;36mnext\u001b[0m \u001b[1;34mgit:(\u001b[1;31mfeat/computer-status\u001b[1;34m)\u001b[0m \u001b[1;33m✗\u001b[0m ";

const SHOWCASE_TERMINAL_BUFFER = [
  `${SHOWCASE_TERMINAL_PROMPT}pnpm test`,
  "",
  "  \u001b[32m✓\u001b[0m computerStatus.test.ts \u001b[2m(3 tests)\u001b[0m",
  "  \u001b[32m✓\u001b[0m threadList.test.ts \u001b[2m(14 tests)\u001b[0m",
  "  \u001b[32m✓\u001b[0m pairing.test.ts \u001b[2m(7 tests)\u001b[0m",
  "",
  "  \u001b[2mTest Files\u001b[0m  \u001b[1;32m3 passed\u001b[0m \u001b[2m(3)\u001b[0m",
  "  \u001b[2m     Tests\u001b[0m  \u001b[1;32m24 passed\u001b[0m \u001b[2m(24)\u001b[0m",
  "",
  `${SHOWCASE_TERMINAL_PROMPT}git status --short`,
  " \u001b[31mM\u001b[0m src/home/computerStatus.ts",
  "\u001b[31m??\u001b[0m src/home/ComputerStatusCard.tsx",
  "\u001b[31m??\u001b[0m src/home/computerStatus.test.ts",
  "",
  SHOWCASE_TERMINAL_PROMPT,
].join("\r\n");

/* oxlint-disable typescript/no-unnecessary-template-expression -- these two templates are source text for the showcase; the string placeholders emit a literal ${...} into the generated files */
const BASE_COMPUTER_STATUS = `export function computerLabel(total: number): string {
  return \`${"${total}"} computers\`;
}
`;

const UPDATED_COMPUTER_STATUS = `export function computerLabel(online: number, total: number): string {
  if (online === 0) return "No computers online";
  if (online === total) return "All computers online";
  return \`${"${online} of ${total}"} computers online\`;
}
`;
/* oxlint-enable typescript/no-unnecessary-template-expression */

const COMPUTER_STATUS_CARD = `import { Text, View } from "react-native";

import { computerLabel } from "./computerStatus";

export function ComputerStatusCard(props: { online: number; total: number }) {
  return (
    <View className="rounded-2xl bg-card p-4">
      <Text className="font-semibold">Your computers</Text>
      <Text>{computerLabel(props.online, props.total)}</Text>
    </View>
  );
}
`;

const COMPUTER_STATUS_TEST = `import { expect, it } from "vitest";

import { computerLabel } from "./computerStatus";

it("says when no computer is online", () => {
  expect(computerLabel(0, 3)).toBe("No computers online");
});

it("counts the computers that are online", () => {
  expect(computerLabel(2, 3)).toBe("2 of 3 computers online");
});

it("says when every computer is online", () => {
  expect(computerLabel(3, 3)).toBe("All computers online");
});
`;

const PROJECT_FAVICONS = {
  libraosNext: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="15" fill="#151f3a"/>
  <g fill="#6f9cf5"><rect x="16" y="16" width="5.5" height="14.7"/><rect x="16" y="33.3" width="5.5" height="14.7"/><rect x="42.5" y="16" width="5.5" height="14.7"/><rect x="42.5" y="33.3" width="5.5" height="14.7"/></g>
  <path d="M16 16h5.5L48 48h-5.5z" fill="#e6bd62"/>
</svg>`,
  ordersApi: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="15" fill="#0f766e"/>
  <g fill="#fff"><rect x="16" y="18" width="32" height="7" rx="3.5"/><rect x="16" y="29" width="24" height="7" rx="3.5"/><rect x="16" y="40" width="28" height="7" rx="3.5"/></g>
</svg>`,
  docsSite: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="15" fill="#b45309"/>
  <path d="M20 14h17l9 9v27H20z" fill="#fff"/><path d="M37 14v9h9z" fill="#fcd9a5"/>
  <g fill="#b45309"><rect x="25" y="30" width="16" height="3"/><rect x="25" y="37" width="16" height="3"/></g>
</svg>`,
} as const;

// The phone's default rows without the agent's logo: store screenshots show no other company's mark.
const SHOWCASE_ROW_LAYOUT = {
  top: ["projectIcon", "title:wrap", "time"],
  middle: [],
  bottom: ["environment:wide", "spacer", "pullRequest"],
  hidden: ["projectName", "branch:wide", "terminals", "subagents", "issues", "agents"],
  keep: ["middle", "bottom"],
};

export const SHOWCASE_PROJECTS = [
  {
    id: SHOWCASE_PROJECT_ID,
    title: "LibraOS Next",
    directory: "next",
    repositoryUrl: "https://github.com/libraos/next.git",
    favicon: PROJECT_FAVICONS.libraosNext,
  },
  {
    id: "orders-api",
    title: "Orders API",
    directory: "orders-api",
    repositoryUrl: "https://git.example.com/sample/orders-api.git",
    favicon: PROJECT_FAVICONS.ordersApi,
  },
  {
    id: "docs-site",
    title: "Docs Site",
    directory: "docs-site",
    repositoryUrl: "https://git.example.com/sample/docs-site.git",
    favicon: PROJECT_FAVICONS.docsSite,
  },
] as const;

export const SHOWCASE_ENVIRONMENTS = [
  {
    id: "work-laptop",
    label: "Work laptop",
    projectIds: [SHOWCASE_PROJECT_ID],
  },
  {
    id: "build-server",
    label: "Build server",
    projectIds: ["orders-api"],
  },
  {
    id: "cloud-workspace",
    label: "Cloud workspace",
    projectIds: ["docs-site"],
  },
] as const;

// apps/mobile/src/features/showcase and scripts/mobile-e2e/journey.ts name some of these ids and titles.
export const SHOWCASE_THREADS = [
  {
    id: SHOWCASE_THREAD_ID,
    projectId: SHOWCASE_PROJECT_ID,
    title: "Show which computers are online",
    branch: "feat/computer-status",
    minutesAgo: 3,
    request:
      "Show on the home screen how many of my computers are online. Plan it, make the change and run the tests.",
    response:
      "The home screen now shows how many of your computers are online.\n\n**Plan**\n\n1. Count the computers that are online\n2. Show the count in a card on the home screen\n3. Test none, some and all online\n\n**Edited**\n\n- `computerStatus.ts`\n- `ComputerStatusCard.tsx`\n- `computerStatus.test.ts`\n\n**Ran** `pnpm test`: 24 tests passed.\n\nShould the card stay on screen when every computer is online, or hide until one goes offline?",
  },
  {
    id: "pair-with-code",
    projectId: SHOWCASE_PROJECT_ID,
    title: "Pair a phone by scanning a code",
    branch: "feat/pair-with-code",
    minutesAgo: 21,
    state: "approval" as const,
    request: "Let me pair a phone by scanning a code on the computer's screen.",
    response:
      "The scanner works and its tests pass. I need your approval to install the camera package before I finish.",
  },
  {
    id: "faster-order-search",
    projectId: "orders-api",
    title: "Speed up order search",
    branch: "perf/order-search",
    minutesAgo: 12,
    state: "working" as const,
    request: "Searching orders by customer is slow. Find out why and fix it.",
    response: null,
  },
  {
    id: "review-refunds",
    projectId: "orders-api",
    title: "Review the refund changes",
    branch: "feat/refunds",
    minutesAgo: 44,
    request: "Review the changes on this branch before I open a pull request.",
    response:
      "I read the four changed files and found one problem.\n\n- `refunds.ts`: sending the same request twice refunds the order twice. Check the request ID first.\n\nThe rest looks good. Should I fix it?",
    snoozeMinutes: 90,
  },
  {
    id: "getting-started-guide",
    projectId: "docs-site",
    title: "Rewrite the getting started guide",
    branch: "docs/getting-started",
    minutesAgo: 34,
    state: "plan" as const,
    request: "Plan a shorter getting started guide. Don't change any files yet.",
    response:
      "**Plan**\n\n1. Start with the install command\n2. Move the settings to their own page\n3. End with a first example to try\n\nShould the old page redirect to the new one?",
  },
  {
    id: "check-links",
    projectId: "docs-site",
    title: "Check every link on the site",
    branch: "fix/broken-links",
    minutesAgo: 52,
    request: "Find the broken links on the site and fix them.",
    response:
      "I checked every page and fixed three broken links. The site builds without warnings.",
    snoozeMinutes: 8 * 60,
  },
  {
    id: "keep-scroll-position",
    projectId: SHOWCASE_PROJECT_ID,
    title: "Keep the scroll position",
    branch: "fix/scroll-position",
    minutesAgo: 5 * 60,
    settled: true,
    request: "Going back to the thread list should not jump to the top.",
    response: "The list now returns to where you left it. I added a test for it.",
  },
  {
    id: "nightly-export",
    projectId: "orders-api",
    title: "Fix the nightly export",
    branch: "fix/nightly-export",
    minutesAgo: 28 * 60,
    settled: true,
    request: "Last night's export stopped halfway. Find out why.",
    response:
      "One order had no address, and the export stopped there. It now skips that order and reports it.",
  },
  {
    id: "search-page",
    projectId: "docs-site",
    title: "Add a search page",
    branch: "feat/search-page",
    minutesAgo: 2 * 24 * 60,
    settled: true,
    request: "Add a page that searches the docs.",
    response: "The search page is ready and linked from the menu.",
  },
] as const;

function minutesBefore(now: number, minutes: number): string {
  return new Date(now - minutes * 60_000).toISOString();
}

async function runGit(workspaceRoot: string, args: ReadonlyArray<string>): Promise<void> {
  await execFile("git", [...args], {
    cwd: workspaceRoot,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Sample Author",
      GIT_AUTHOR_EMAIL: "author@example.com",
      GIT_COMMITTER_NAME: "Sample Author",
      GIT_COMMITTER_EMAIL: "author@example.com",
    },
  });
}

async function initializeRepository(input: {
  readonly workspaceRoot: string;
  readonly repositoryUrl: string;
  readonly commitMessage: string;
}): Promise<void> {
  await runGit(input.workspaceRoot, ["init", "-b", "main"]);
  await runGit(input.workspaceRoot, ["remote", "add", "origin", input.repositoryUrl]);
  await runGit(input.workspaceRoot, ["add", "."]);
  await runGit(input.workspaceRoot, ["commit", "-m", input.commitMessage]);
}

async function seedPrimaryWorkspace(
  workspaceRoot: string,
  project: (typeof SHOWCASE_PROJECTS)[number],
): Promise<void> {
  const home = NodePath.join(workspaceRoot, "src/home");
  await NodeFSP.mkdir(home, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(workspaceRoot, "package.json"),
    `${JSON.stringify({ name: "next", private: true, scripts: { test: "vitest run" } }, null, 2)}\n`,
  );
  await NodeFSP.writeFile(NodePath.join(workspaceRoot, "favicon.svg"), project.favicon);
  await NodeFSP.writeFile(NodePath.join(home, "computerStatus.ts"), BASE_COMPUTER_STATUS);
  await initializeRepository({
    workspaceRoot,
    repositoryUrl: project.repositoryUrl,
    commitMessage: "List computers",
  });
  await runGit(workspaceRoot, ["checkout", "-b", "feat/computer-status"]);
  await NodeFSP.writeFile(NodePath.join(home, "computerStatus.ts"), UPDATED_COMPUTER_STATUS);
  await NodeFSP.writeFile(NodePath.join(home, "ComputerStatusCard.tsx"), COMPUTER_STATUS_CARD);
  await NodeFSP.writeFile(NodePath.join(home, "computerStatus.test.ts"), COMPUTER_STATUS_TEST);
}

async function seedCompanionWorkspace(input: {
  readonly workspaceRoot: string;
  readonly title: string;
  readonly repositoryUrl: string;
  readonly favicon: string;
}): Promise<void> {
  await NodeFSP.mkdir(input.workspaceRoot, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(input.workspaceRoot, "favicon.svg"), input.favicon);
  await NodeFSP.writeFile(
    NodePath.join(input.workspaceRoot, "README.md"),
    `# ${input.title}\n\nSample project for the LibraOS Next store screenshots.\n`,
  );
  await initializeRepository({
    workspaceRoot: input.workspaceRoot,
    repositoryUrl: input.repositoryUrl,
    commitMessage: `Seed ${input.title} workspace`,
  });
}

function insertThread(
  database: NodeSqlite.DatabaseSync,
  now: number,
  input: {
    readonly id: string;
    readonly projectId: string;
    readonly title: string;
    readonly branch: string;
    readonly minutesAgo: number;
    readonly state?: "working" | "approval" | "plan";
    readonly settled?: boolean;
    readonly snoozeMinutes?: number;
    readonly workspaceRoot: string;
  },
): void {
  const turnId = `${input.id}-turn`;
  const updatedAt = minutesBefore(now, input.minutesAgo);
  const isWorking = input.state === "working";
  const snoozedUntil =
    input.snoozeMinutes === undefined
      ? null
      : new Date(now + input.snoozeMinutes * 60_000).toISOString();
  const snoozedAt =
    input.snoozeMinutes === undefined
      ? null
      : minutesBefore(now, Math.max(1, Math.floor(input.minutesAgo / 2)));
  database
    .prepare(
      `INSERT INTO projection_threads (
        thread_id, project_id, title, model_selection_json, runtime_mode, interaction_mode,
        branch, worktree_path, latest_turn_id, latest_user_message_at, pending_approval_count,
        pending_user_input_count, has_actionable_proposed_plan, created_at, updated_at,
        archived_at, deleted_at, settled_override, settled_at, snoozed_until, snoozed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
    )
    .run(
      input.id,
      input.projectId,
      input.title,
      MODEL_SELECTION,
      "full-access",
      input.state === "plan" ? "plan" : "default",
      input.branch,
      input.workspaceRoot,
      turnId,
      minutesBefore(now, input.minutesAgo + 1),
      input.state === "approval" ? 1 : 0,
      input.state === "plan" ? 1 : 0,
      minutesBefore(now, input.minutesAgo + 120),
      updatedAt,
      input.settled ? "settled" : null,
      input.settled ? updatedAt : null,
      snoozedUntil,
      snoozedAt,
    );
  database
    .prepare(
      `INSERT INTO projection_thread_sessions (
        thread_id, status, provider_name, provider_instance_id, provider_session_id,
        provider_thread_id, runtime_mode, active_turn_id, last_error, updated_at
      ) VALUES (?, ?, 'Codex', 'codex', NULL, NULL, 'full-access', ?, NULL, ?)`,
    )
    .run(input.id, isWorking ? "running" : "ready", isWorking ? turnId : null, updatedAt);
}

// V2 still owns projection_projects; upsert project rows without deleting them with V1 thread data.
const SEEDED_V1_TABLES = [
  "projection_thread_messages",
  "projection_thread_sessions",
  "projection_threads",
] as const;

const SEEDED_PROJECTION_TABLES = [...SEEDED_V1_TABLES, "projection_projects"] as const;

const SEEDED_THREAD_COLUMNS = ["snoozed_until", "snoozed_at"] as const;

function hasSeedableSchema(dbPath: string): boolean {
  let database: NodeSqlite.DatabaseSync;
  try {
    database = new NodeSqlite.DatabaseSync(dbPath, { readOnly: true });
  } catch {
    return false;
  }
  try {
    const tableCount = database
      .prepare(
        `SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name IN (${SEEDED_PROJECTION_TABLES.map(() => "?").join(", ")})`,
      )
      .get(...SEEDED_PROJECTION_TABLES) as { count: number };
    if (tableCount.count !== SEEDED_PROJECTION_TABLES.length) return false;

    const threadColumns = database.prepare("PRAGMA table_info(projection_threads)").all() as Array<{
      name: string;
    }>;
    const threadColumnNames = new Set(threadColumns.map((column) => column.name));
    return SEEDED_THREAD_COLUMNS.every((column) => threadColumnNames.has(column));
  } catch {
    return false;
  } finally {
    database.close();
  }
}

async function waitForSeedableSchema(dbPath: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hasSeedableSchema(dbPath)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`The environment server did not migrate ${dbPath} within ${timeoutMs}ms.`);
}

function seedDatabase(
  dbPath: string,
  workspaceRoots: ReadonlyMap<string, string>,
  projects: ReadonlyArray<(typeof SHOWCASE_PROJECTS)[number]>,
  threads: ReadonlyArray<(typeof SHOWCASE_THREADS)[number]>,
  now: number,
): void {
  // The running server writes migrations/projections concurrently; wait for its lock instead of failing SQLITE_BUSY.
  const database = new NodeSqlite.DatabaseSync(dbPath, { timeout: 30_000 });
  try {
    database.exec("BEGIN IMMEDIATE");
    for (const table of SEEDED_V1_TABLES) {
      database.exec(`DELETE FROM ${table}`);
    }
    const insertProject = database.prepare(
      `INSERT OR REPLACE INTO projection_projects (
          project_id, title, workspace_root, default_model_selection_json, scripts_json,
          created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
    );
    for (const [index, project] of projects.entries()) {
      const workspaceRoot = workspaceRoots.get(project.id);
      if (!workspaceRoot) throw new Error(`Missing workspace root for ${project.id}.`);
      const latestThreadMinutes = Math.min(
        ...threads
          .filter((thread) => thread.projectId === project.id)
          .map((thread) => thread.minutesAgo),
      );
      insertProject.run(
        project.id,
        project.title,
        workspaceRoot,
        MODEL_SELECTION,
        PROJECT_SCRIPTS,
        minutesBefore(now, 60 * 24 * (90 - index * 12)),
        minutesBefore(now, latestThreadMinutes),
      );
    }

    for (const thread of threads) {
      const workspaceRoot = workspaceRoots.get(thread.projectId);
      if (!workspaceRoot) throw new Error(`Missing workspace root for ${thread.projectId}.`);
      insertThread(database, now, {
        ...thread,
        ...("state" in thread ? { state: thread.state } : {}),
        workspaceRoot,
      });
    }

    const insertMessage = database.prepare(
      `INSERT INTO projection_thread_messages (
        message_id, thread_id, turn_id, role, text, is_streaming, attachments_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
    );
    for (const thread of threads) {
      const turnId = `${thread.id}-turn`;
      const requestTime = minutesBefore(now, thread.minutesAgo + 5);
      insertMessage.run(
        `${thread.id}-request`,
        thread.id,
        turnId,
        "user",
        thread.request,
        requestTime,
        requestTime,
      );
      if (thread.response !== null) {
        const responseTime = minutesBefore(now, thread.minutesAgo);
        insertMessage.run(
          `${thread.id}-answer`,
          thread.id,
          turnId,
          "assistant",
          thread.response,
          responseTime,
          responseTime,
        );
      }
    }

    database.exec("COMMIT");
  } catch (error) {
    // Failed BEGIN or automatic rollback leaves no transaction; preserve the original error if rollback fails.
    try {
      database.exec("ROLLBACK");
    } catch {}
    throw error;
  } finally {
    database.close();
  }
}

export async function seedShowcaseEnvironment(input: {
  readonly baseDir: string;
  readonly projectIds?: ReadonlyArray<string>;
  readonly now?: number;
}): Promise<{ readonly dbPath: string; readonly workspaceRoot: string }> {
  const now = input.now ?? Date.now();
  const selectedProjectIds = new Set(
    input.projectIds ?? SHOWCASE_PROJECTS.map((project) => project.id),
  );
  const projects = SHOWCASE_PROJECTS.filter((project) => selectedProjectIds.has(project.id));
  if (projects.length === 0) throw new Error("At least one showcase project must be selected.");
  const threads = SHOWCASE_THREADS.filter((thread) => selectedProjectIds.has(thread.projectId));
  const workspaceBase = NodePath.join(input.baseDir, "workspace");
  const workspaceRoots = new Map(
    projects.map(
      (project) => [project.id, NodePath.join(workspaceBase, project.directory)] as const,
    ),
  );
  const primaryProject =
    projects.find((project) => project.id === SHOWCASE_PROJECT_ID) ?? projects[0];
  if (!primaryProject) throw new Error("The primary showcase workspace is not configured.");
  const workspaceRoot = workspaceRoots.get(primaryProject.id);
  if (!workspaceRoot) throw new Error("The primary showcase workspace is not configured.");
  const dbPath = NodePath.join(input.baseDir, "userdata", "statev2.sqlite");
  if (primaryProject.id === SHOWCASE_PROJECT_ID) {
    await seedPrimaryWorkspace(workspaceRoot, primaryProject);
  }
  await Promise.all(
    projects
      .filter((project) => project.id !== SHOWCASE_PROJECT_ID)
      .map(async (project) => {
        const projectWorkspaceRoot = workspaceRoots.get(project.id);
        if (!projectWorkspaceRoot) throw new Error(`Missing workspace root for ${project.id}.`);
        await seedCompanionWorkspace({
          workspaceRoot: projectWorkspaceRoot,
          title: project.title,
          repositoryUrl: project.repositoryUrl,
          favicon: project.favicon,
        });
      }),
  );
  // Listening precedes migration completion; wait for the schema before reseeding.
  await waitForSeedableSchema(dbPath);
  seedDatabase(dbPath, workspaceRoots, projects, threads, now);

  await NodeFSP.writeFile(
    NodePath.join(input.baseDir, "userdata", "settings.json"),
    `${JSON.stringify({ defaultSidebarRowLayout: SHOWCASE_ROW_LAYOUT, defaultSidebarRowLayoutSetAt: new Date(now).toISOString() }, null, 2)}\n`,
  );

  const terminalDirectory = NodePath.join(input.baseDir, "userdata", "logs", "terminals");
  if (selectedProjectIds.has(SHOWCASE_PROJECT_ID)) {
    const safeThreadId = Buffer.from(SHOWCASE_THREAD_ID).toString("base64url");
    await NodeFSP.mkdir(terminalDirectory, { recursive: true });
    await NodeFSP.writeFile(
      NodePath.join(terminalDirectory, `terminal_${safeThreadId}.log`),
      SHOWCASE_TERMINAL_BUFFER,
    );
  }
  return { dbPath, workspaceRoot };
}
