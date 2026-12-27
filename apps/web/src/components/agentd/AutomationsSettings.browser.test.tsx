import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import type { AgentdSchedule, AgentdSchedules } from "@t3tools/contracts/agentdSchedules";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { readAgentdScheduleDefinition } from "@t3tools/shared/agentdScheduleDraft";
import { ENGINE_SCHEDULE_LIST } from "@t3tools/shared/testing/agentdSchedules";

import { render } from "../../../test/render";
import { AutomationsSettings } from "./AutomationsSettings";

const state = vi.hoisted(() => ({
  environmentId: null as string | null,
  list: null as AgentdSchedules | null,
  sent: [] as Array<unknown>,
  answer: { kind: "done", nextDue: null } as unknown,
  refreshed: 0,
}));

const environmentId = EnvironmentId.make("automations-settings-environment");
const otherEnvironmentId = EnvironmentId.make("automations-settings-other");

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: { scheduleAction: { permissionAtom: () => allowed } },
    useAgentdSchedules: () => ({
      data: state.list,
      error: null,
      refresh: () => {
        state.refreshed += 1;
      },
    }),
  };
});

vi.mock("../../state/environments", () => ({
  usePrimaryEnvironmentId: () => state.environmentId ?? environmentId,
}));
vi.mock("../settings/settingsLayout", () => ({
  SettingsPageContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  SettingsSection: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
}));
vi.mock("./WorkerReadiness", () => ({ useAgentdState: () => ({ state: "ready" }) }));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    state.sent.push(value);
    return { _tag: "Success", value: state.answer };
  },
}));

const schedule = (extra: Partial<AgentdSchedule> = {}): AgentdSchedule => ({
  name: "pr-review",
  source: "engine",
  where: "local",
  state: "disabled",
  enabled: false,
  cron: "0 9 * * 1-5",
  timezone: "UTC",
  nextDue: null,
  lastRun: null,
  clock: "local",
  owner: null,
  goal: "Review the open pull requests",
  repo: null,
  problem: null,
  digest: "3f2a9c0d1e4b",
  definition: [],
  ...extra,
});

const listed = (...schedules: AgentdSchedule[]): AgentdSchedules => ({
  state: "listed",
  canDraft: true,
  schedules,
});

// Engine's real list, as the server hands it on (agentdSchedules.ts reads it the same way).
const fromEngine = (): AgentdSchedules =>
  listed(
    ...ENGINE_SCHEDULE_LIST.schedules.map((row) => {
      const engine = row.source === "engine";
      const read = readAgentdScheduleDefinition(
        engine ? { ...row.definition, repo: row.dir } : row.definition,
        new Set(["name", "goal", "cron", "timezone", "where"]),
      );
      return schedule({
        name: row.name,
        source: row.source,
        cron: row.cron,
        timezone: row.timezone,
        goal: row.definition.goal,
        repo: engine ? null : row.dir,
        digest: engine ? row.digest : null,
        definition: read.problem === undefined ? read.fields : null,
      });
    }),
  );

const ui = () => (
  <RegistryProvider>
    <AutomationsSettings />
  </RegistryProvider>
);

it("lists file and Engine automations and sends each action to Engine with its identity", async () => {
  state.list = {
    state: "listed",
    canDraft: false,
    schedules: [
      schedule(),
      schedule({
        name: "deps",
        source: "file",
        state: "enabled",
        enabled: true,
        repo: "/work/app",
        digest: null,
        lastRun: { handoff: "hof-0123456789", state: "done", at: "2026-12-15T09:00:00Z" },
      }),
    ],
  };
  state.sent = [];
  await using screen = await render(ui());
  await expect.element(screen.getByText(/needs a newer LibraOS Engine/)).toBeVisible();
  const engineRow = screen.getByRole("listitem", { name: "pr-review" });
  const fileRow = screen.getByRole("listitem", { name: "deps" });
  await expect.element(fileRow.getByText(/change or remove it in that file/)).toBeVisible();
  await expect
    .element(fileRow.getByRole("link", { name: "Open its task" }))
    .toHaveAttribute("href", "/agentd#agentd-task-hof-0123456789");
  await expect.element(fileRow.getByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  await expect.element(engineRow.getByRole("button", { name: "Run now" })).not.toBeInTheDocument();

  await engineRow.getByRole("button", { name: "Enable" }).click();
  await fileRow.getByRole("button", { name: "Run now" }).click();
  await fileRow.getByRole("button", { name: "Disable" }).click();
  await engineRow.getByRole("button", { name: "Delete" }).click();
  await engineRow.getByRole("button", { name: "Delete" }).click();
  expect(state.sent.map((sent) => (sent as { input: unknown }).input)).toEqual([
    { name: "pr-review", action: "enable", source: "engine", digest: "3f2a9c0d1e4b" },
    { name: "deps", action: "run", source: "file", repo: "/work/app" },
    { name: "deps", action: "disable", source: "file", repo: "/work/app" },
    { name: "pr-review", action: "remove", source: "engine", digest: "3f2a9c0d1e4b" },
  ]);
});

it("says a newer Engine is needed when it can't list automations", async () => {
  state.list = { state: "engine-too-old" };
  await using screen = await render(ui());
  await expect
    .element(screen.getByText("Automations need a newer LibraOS Engine. Update LibraOS Engine."))
    .toBeVisible();
});

it("offers no Enable for an Engine automation listed without its digest", async () => {
  state.list = listed(schedule({ digest: null }));
  state.sent = [];
  await using screen = await render(ui());
  await expect
    .element(screen.getByText("libraos-engine schedule enable pr-review --source engine"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  expect(state.sent).toEqual([]);
});

it("asks again before Delete once the automation's definition changed", async () => {
  state.list = listed(schedule());
  state.sent = [];
  await using screen = await render(ui());
  await screen.getByRole("button", { name: "Delete" }).click();
  await expect.element(screen.getByText("Delete this automation?")).toBeVisible();
  state.list = listed(schedule({ digest: "9b8c7d6e5f4a", goal: "Merge every open pull request" }));
  await screen.rerender(ui());
  await expect.element(screen.getByText("Merge every open pull request")).toBeVisible();
  await expect.element(screen.getByText("Delete this automation?")).not.toBeInTheDocument();
  expect(state.sent).toEqual([]);
  await screen.getByRole("button", { name: "Delete" }).click();
  await expect.element(screen.getByText("Delete this automation?")).toBeVisible();
  await screen.getByRole("button", { name: "Delete" }).click();
  await expect
    .poll(() => state.sent)
    .toEqual([
      {
        environmentId,
        input: { name: "pr-review", action: "remove", source: "engine", digest: "9b8c7d6e5f4a" },
      },
    ]);
});

it("shows a precheck before Enable, and offers no Enable for a definition it wasn't given", async () => {
  state.list = listed(
    schedule({ definition: [{ key: "precheck", value: "curl -fsS https://example.com/ready" }] }),
    schedule({ name: "deps", definition: null }),
  );
  state.sent = [];
  await using screen = await render(ui());
  const shown = screen.getByRole("listitem", { name: "pr-review" });
  const unshown = screen.getByRole("listitem", { name: "deps" });
  await expect.element(shown.getByText("curl -fsS https://example.com/ready")).toBeVisible();
  await expect.element(shown.getByRole("button", { name: "Enable" })).toBeVisible();
  await expect.element(unshown.getByText(/Part of this automation can’t be shown/)).toBeVisible();
  await expect
    .element(
      unshown.getByText(
        "libraos-engine schedule enable deps --source engine --digest 3f2a9c0d1e4b",
      ),
    )
    .toBeVisible();
  await expect.element(unshown.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
});

it("drops an open Delete confirmation when the environment changes", async () => {
  state.list = listed(schedule());
  state.sent = [];
  state.environmentId = null;
  await using screen = await render(ui());
  await screen.getByRole("button", { name: "Delete" }).click();
  await expect.element(screen.getByText("Delete this automation?")).toBeVisible();
  state.environmentId = otherEnvironmentId;
  await screen.rerender(ui());
  await expect.element(screen.getByText("Delete this automation?")).not.toBeInTheDocument();
  state.environmentId = null;
  expect(state.sent).toEqual([]);
});

it("acts on Engine's own list: Enable with the digest shown, no Delete for a task file's", async () => {
  state.list = fromEngine();
  state.sent = [];
  state.answer = { kind: "done", nextDue: null };
  await using screen = await render(ui());
  const file = screen.getByRole("listitem", { name: "nightly" });
  const weekday = screen.getByRole("listitem", { name: "weekday-deps" });
  await expect.element(file.getByText(/\.agentd\/tasks\.toml/)).toBeVisible();
  await expect.element(file.getByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  await expect.element(weekday.getByText("go test ./...")).toBeVisible();
  await expect.element(weekday.getByText("$5")).toBeVisible();
  await expect
    .element(
      screen
        .getByRole("listitem", { name: "month-end" })
        .getByText("Months without day 31 are skipped."),
    )
    .toBeVisible();
  await weekday.getByRole("button", { name: "Enable" }).click();
  await screen
    .getByRole("listitem", { name: "month-end" })
    .getByRole("button", { name: "Enable" })
    .click();
  await file.getByRole("button", { name: "Enable" }).click();
  expect(state.sent.map((sent) => (sent as { input: unknown }).input)).toEqual([
    { name: "weekday-deps", action: "enable", source: "engine", digest: "3298b4d4aa70" },
    { name: "month-end", action: "enable", source: "engine", digest: "8731162be551" },
    { name: "nightly", action: "enable", source: "file", repo: "/srv/deps-app" },
  ]);
});

it("reloads and says so when Engine refuses a digest that is no longer its own", async () => {
  state.list = fromEngine();
  state.sent = [];
  state.refreshed = 0;
  state.answer = { kind: "stale", message: "conflict: Engine schedule weekday-deps is now 9a1b…" };
  await using screen = await render(ui());
  const weekday = screen.getByRole("listitem", { name: "weekday-deps" });
  await weekday.getByRole("button", { name: "Enable" }).click();
  await expect
    .element(weekday.getByText(/changed since you read it, so nothing was done/))
    .toBeVisible();
  expect(state.refreshed).toBe(1);
  state.answer = { kind: "done", nextDue: null };
});

it("shows the terminal command instead of Enable for a definition with a field it doesn't know", async () => {
  const [, , weekday] = ENGINE_SCHEDULE_LIST.schedules;
  const read = readAgentdScheduleDefinition(
    { ...weekday.definition, env: "TOKEN=1" },
    new Set(["name", "goal", "cron", "timezone", "where"]),
  );
  expect(read.problem).toBe("unshown");
  state.list = listed(schedule({ name: "weekday-deps", digest: "3298b4d4aa70", definition: null }));
  state.sent = [];
  await using screen = await render(ui());
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  await expect
    .element(
      screen.getByText(
        "libraos-engine schedule enable weekday-deps --source engine --digest 3298b4d4aa70",
      ),
    )
    .toBeVisible();
});

it("offers Disable and Run now on an enabled one, Enable again once it is off", async () => {
  state.list = listed(schedule({ state: "enabled", enabled: true }));
  state.sent = [];
  state.answer = { kind: "done", nextDue: null };
  await using screen = await render(ui());
  await screen.getByRole("button", { name: "Run now" }).click();
  await expect.element(screen.getByText(/Started\./)).toBeVisible();
  await screen.getByRole("button", { name: "Disable" }).click();
  state.list = listed(schedule());
  await screen.rerender(ui());
  await expect.element(screen.getByRole("button", { name: "Enable" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Run now" })).not.toBeInTheDocument();
  expect(state.sent.map((sent) => (sent as { input: { action: string } }).input.action)).toEqual([
    "run",
    "disable",
  ]);
});

it("folds a goal by the lines it takes, not its length", async () => {
  const lines = Array.from({ length: 8 }, (_, index) => `Step ${index + 1}`).join("\n");
  const on = { state: "enabled", enabled: true } as const;
  state.list = listed(
    schedule({ ...on, goal: lines }),
    schedule({ ...on, name: "short", goal: "Short goal" }),
  );
  await using screen = await render(ui());
  const long = screen.getByRole("listitem", { name: "pr-review" });
  const short = screen.getByRole("listitem", { name: "short" });
  await expect
    .element(short.getByRole("button", { name: "Show the whole goal" }))
    .not.toBeInTheDocument();
  const more = long.getByRole("button", { name: "Show the whole goal" });
  await expect.element(more).toBeVisible();
  await more.click();
  await expect.element(long.getByRole("button", { name: "Show less" })).toBeVisible();
});

it("shows the whole goal beside Enable, folded only where Enable isn't offered", async () => {
  const lines = Array.from({ length: 8 }, (_, index) => `Step ${index + 1}`).join("\n");
  state.list = listed(
    schedule({ goal: lines }),
    schedule({ name: "on", state: "enabled", enabled: true, goal: lines }),
  );
  await using screen = await render(ui());
  const offered = screen.getByRole("listitem", { name: "pr-review" });
  const on = screen.getByRole("listitem", { name: "on" });
  await expect.element(offered.getByRole("button", { name: "Enable" })).toBeVisible();
  const goal = offered.getByText(/Step 8/);
  await expect.element(goal).toBeVisible();
  await expect.element(goal).not.toHaveClass("line-clamp-3");
  await expect
    .element(offered.getByRole("button", { name: "Show the whole goal" }))
    .not.toBeInTheDocument();
  await expect.element(on.getByRole("button", { name: "Show the whole goal" })).toBeVisible();
});
