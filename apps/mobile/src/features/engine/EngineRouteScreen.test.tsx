import { AgentdCommandError, AgentdNotFoundError, AgentdStatus } from "@t3tools/contracts/agentd";
import { AgentdHostedKnowledgeStatus } from "@t3tools/contracts/agentdHostedKnowledge";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Query = { data: unknown; failure: unknown; refresh: () => void };

const {
  Children,
  Section,
  queries,
  allowed,
  readDenied,
  presses,
  sent,
  dialogAlert,
  dialogConfirm,
  navigate,
  answer,
} = vi.hoisted(() => {
  const Children = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const Section = ({ title, children }: { title: string; children?: ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
  return {
    Children,
    Section,
    queries: new Map<string, Query>(),
    allowed: new Set<string>(),
    readDenied: { current: false },
    presses: new Map<string, Array<() => void>>(),
    sent: [] as Array<unknown>,
    dialogAlert: vi.fn(),
    dialogConfirm: vi.fn(),
    navigate: vi.fn(),
    answer: { current: { kind: "done", nextDue: null } as unknown },
  };
});

vi.mock("react-native", () => ({ View: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (key: string) => allowed.has(key) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate }) }));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../../state/session", () => ({
  useEnvironmentScopeDenied: () => readDenied.current,
}));
vi.mock("../../state/agentd", () => ({
  agentdEnvironment: {
    status: () => "status",
    tasks: () => "tasks",
    approvals: () => "approvals",
    hostedKnowledge: () => "hostedKnowledge",
    stopTask: { permissionAtom: () => "canOperate" },
    workspaces: () => "workspaces",
    workspaceAction: { permissionAtom: () => "canAct" },
    workspaceSession: { permissionAtom: () => "canOpenTerminal" },
    schedules: () => "schedules",
    scheduleAction: { permissionAtom: () => "canSchedule" },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (key: string | null) =>
    key === null ? { data: null, failure: null, refresh: vi.fn() } : queries.get(key),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    sent.push(value);
    return { _tag: "Success", value: answer.current };
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <progress />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({
    children,
    onPress,
    numberOfLines,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    numberOfLines?: number;
  }) => {
    if (onPress !== undefined && typeof children === "string")
      presses.set(children, [...(presses.get(children) ?? []), onPress]);
    return <span data-lines={numberOfLines}>{children}</span>;
  },
}));
vi.mock("../../components/ui/Dialog", () => ({ confirm: dialogConfirm, alert: dialogAlert }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: { label: string; onPress?: () => void }) => {
    if (onPress !== undefined) presses.set(label, [...(presses.get(label) ?? []), onPress]);
    return <button>{label}</button>;
  },
}));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label, description }: { label: string; description?: string }) => (
    <span>
      {label}
      {description === undefined ? null : <small>{description}</small>}
    </span>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: Section }));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("../settings/components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./EngineSelfcheck", () => ({ EngineSelfcheck: () => <h2>Recurring problems</h2> }));

import { ENGINE_SCHEDULE_LIST } from "@t3tools/shared/testing/agentdSchedules";
import { readAgentdScheduleDefinition } from "@t3tools/shared/agentdScheduleDraft";

import { EngineRouteScreen } from "./EngineRouteScreen";

const environmentId = EnvironmentId.make("environment-1");
const decodeStatus = Schema.decodeUnknownSync(AgentdStatus);
const decodeKnowledge = Schema.decodeUnknownSync(AgentdHostedKnowledgeStatus);

const answered = (data: unknown): Query => ({ data, failure: null, refresh: vi.fn() });
const refused = (failure: unknown): Query => ({ data: null, failure, refresh: vi.fn() });

const status = (setUp: boolean) =>
  decodeStatus({
    version: "agentd v0.1.13 0d0b360a58c0",
    ok: setUp,
    setUp,
    teamServer: null,
    checks: [],
  });

function render() {
  return renderToStaticMarkup(<EngineRouteScreen route={{ params: { environmentId } }} />);
}

describe("EngineRouteScreen", () => {
  beforeEach(() => {
    queries.clear();
    allowed.clear();
    presses.clear();
    sent.length = 0;
    dialogAlert.mockClear();
    dialogConfirm.mockClear();
    navigate.mockClear();
    answer.current = { kind: "done", nextDue: null };
    readDenied.current = false;
    queries.set("workspaces", answered({ state: "listed", workspaces: [] }));
    queries.set("schedules", answered({ state: "listed", schedules: [] }));
    queries.set("tasks", answered([]));
    queries.set("approvals", answered([]));
    queries.set(
      "hostedKnowledge",
      answered(decodeKnowledge({ state: "unavailable", connected: false, reason: "notSetUp" })),
    );
  });

  // The UI flow pair-and-engine.yaml waits for this text on a host without LibraOS Engine.
  it.each([
    ["agentd is not installed", refused(new AgentdNotFoundError({ message: "agentd not found" }))],
    [
      "agentd refuses as not set up",
      refused(new AgentdCommandError({ message: "run agentd init", notSetUp: true })),
    ],
    ["agentd says it is not set up", answered(status(false))],
  ])("asks to set up LibraOS Engine when %s", (_name, statusQuery) => {
    queries.set("status", statusQuery);
    const html = render();
    expect(html).toContain("Set up LibraOS Engine on your computer");
    expect(html).not.toContain("Hosted knowledge base");
  });

  it("shows tasks, approvals and the hosted knowledge base once set up", () => {
    queries.set("status", answered(status(true)));
    queries.set(
      "hostedKnowledge",
      answered(
        decodeKnowledge({
          state: "on",
          connected: true,
          url: "https://acme.libraos.ai",
          documents: 2,
          size: "3 MB",
        }),
      ),
    );
    const html = render();
    expect(html).toContain("No tasks yet");
    expect(html).toContain("Nothing waits on you");
    expect(html).toContain("Hosted knowledge base");
    expect(html).toContain("On: 2 documents, 3 MB");
    expect(html).toContain("https://acme.libraos.ai");
    expect(html).not.toContain("Set up LibraOS Engine");
  });

  describe("Workspaces", () => {
    const workspace = (name: string, state: string, localKey = true) => ({
      name,
      state,
      repo: "acme/api",
      problem: null,
      spentToday: 4,
      spentMonth: 30,
      limitPerDay: 20,
      limitPerMonth: null,
      limitReached: null,
      pricePerHour: 0.42,
      currency: "USD",
      localKey,
    });

    beforeEach(() => {
      queries.set("status", answered(status(true)));
    });

    it("lists each workspace with Open, Save and Wake where they apply, and no Remove", () => {
      allowed.add("canAct").add("canOpenTerminal");
      queries.set(
        "workspaces",
        answered({
          state: "listed",
          workspaces: [
            workspace("dev", "running"),
            workspace("docs", "saved"),
            workspace("ci", "running", false),
          ],
        }),
      );
      const html = render();
      expect(html).toContain("Workspaces");
      expect(html).toContain("Running · acme/api");
      expect(html).toContain("$4.00 of the $20.00 daily limit");
      expect(html.match(/<button>Open<\/button>/g)).toHaveLength(1);
      expect(html.match(/<button>Save<\/button>/g)).toHaveLength(1);
      expect(html.match(/<button>Wake<\/button>/g)).toHaveLength(1);
      expect(html).not.toContain("Remove");
      expect(html).toContain("Opened from another computer. Manage it from there.");
    });

    it.each([
      ["the list is empty", { state: "listed", workspaces: [] }, "No workspaces."],
      ["Engine has no workspaces", { state: "unsupported" }, "has no workspaces. Update it"],
    ])("says so when %s", (_name, list, message) => {
      queries.set("workspaces", answered(list));
      expect(render()).toContain(message);
    });

    it("says when the list failed and when the connection may not read it", () => {
      queries.set("workspaces", refused(new Error("socket closed")));
      expect(render()).toContain("Couldn&#x27;t read workspaces from LibraOS Engine.");
      readDenied.current = true;
      expect(render()).toContain("This connection doesn’t have permission to see workspaces.");
    });
  });

  describe("Automations", () => {
    const schedule = (name: string, enabled: boolean, clock: "local" | "cloud") => ({
      name,
      source: "engine",
      where: "cloud",
      state: enabled ? "enabled" : "disabled",
      enabled,
      cron: "0 9 * * 1-5",
      timezone: "UTC",
      nextDue: enabled ? "2026-12-16T09:00:00Z" : null,
      lastRun: null as unknown,
      clock,
      owner: null,
      goal: "Review the open pull requests",
      repo: null as string | null,
      problem: null,
      digest: "3f2a9c0d1e4b" as string | null,
      definition: [] as Array<{ key: string; value: string }> | null,
    });

    // Engine's real list, as the server hands it on (agentdSchedules.ts reads it the same way).
    const fromEngine = () =>
      ENGINE_SCHEDULE_LIST.schedules.map((row) => {
        const engine = row.source === "engine";
        const read = readAgentdScheduleDefinition(
          engine ? { ...row.definition, repo: row.dir } : row.definition,
          new Set(["name", "goal", "cron", "timezone", "where"]),
        );
        return {
          ...schedule(row.name, false, "local"),
          where: "local",
          source: row.source,
          goal: row.definition.goal,
          cron: row.cron,
          timezone: row.timezone,
          repo: engine ? null : row.dir,
          // The server works out a task file's digest itself (fileDigest in agentdSchedules.ts).
          digest: engine ? row.digest : "f11e5c4ed0a1",
          definition: read.problem === undefined ? [...read.fields] : null,
        };
      });

    beforeEach(() => {
      queries.set("status", answered(status(true)));
    });

    it("lists file and Engine automations with state, where, next and last run", () => {
      allowed.add("canSchedule");
      queries.set(
        "schedules",
        answered({
          state: "listed",
          schedules: [
            {
              ...schedule("reviews", true, "local"),
              lastRun: { handoff: "hof-c357b80b83", state: "done", at: "2026-12-15T09:00:00Z" },
            },
            { ...schedule("digest", false, "cloud"), source: "file", repo: "/work/app" },
          ],
        }),
      );
      const html = render();
      expect(html).toContain("Every weekday at 9:00");
      expect(html).toContain("Starts when this computer is on");
      expect(html).toContain("Runs while this computer is off");
      expect(html).toContain("Next: ");
      expect(html).toContain("Last run: done");
      expect(html).toContain("<button>Open its task</button>");
      expect(html).toContain("From .agentd/tasks.toml");
      expect(html).not.toContain("libraos-engine schedule enable");
      expect(html.match(/<button>Disable<\/button>/g)).toHaveLength(1);
      expect(html.match(/<button>Run now<\/button>/g)).toHaveLength(1);
      expect(html.match(/<button>Enable<\/button>/g)).toHaveLength(1);
      // Only an Engine automation can be deleted here; a task file's is edited in its file.
      expect(html.match(/<button>Delete<\/button>/g)).toHaveLength(1);
    });

    it("sends disable and run now with the row's identity, then refreshes", async () => {
      allowed.add("canSchedule");
      const listed = answered({
        state: "listed",
        schedules: [schedule("reviews", true, "local")],
      });
      queries.set("schedules", listed);
      render();
      presses.get("Run now")?.[0]?.();
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      presses.get("Disable")?.[0]?.();
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      expect(sent).toEqual([
        { environmentId, input: { name: "reviews", action: "run", source: "engine" } },
        { environmentId, input: { name: "reviews", action: "disable", source: "engine" } },
      ]);
      expect(listed.refresh).toHaveBeenCalledTimes(2);
    });

    it("enables Engine's own list with the digest shown, and deletes only after confirming", async () => {
      allowed.add("canSchedule");
      queries.set("schedules", answered({ state: "listed", schedules: fromEngine() }));
      const html = render();
      expect(html).toContain("check: go test ./...");
      // month-end runs on day 31.
      expect(html).toContain("Months without day 31 are skipped.");
      expect(html).toContain("max_spend: $5");
      expect(html.match(/<button>Enable<\/button>/g)).toHaveLength(3);
      expect(html.match(/<button>Delete<\/button>/g)).toHaveLength(2);
      const [nightly, monthEnd, weekday] = presses.get("Enable") ?? [];
      weekday?.();
      await vi.waitFor(() => expect(sent).toHaveLength(1));
      monthEnd?.();
      await vi.waitFor(() => expect(sent).toHaveLength(2));
      nightly?.();
      await vi.waitFor(() => expect(sent).toHaveLength(3));
      presses.get("Delete")?.[1]?.();
      expect(sent).toHaveLength(3);
      expect(dialogConfirm).toHaveBeenCalledTimes(1);
      dialogConfirm.mock.calls[0]?.[0].onConfirm();
      await vi.waitFor(() => expect(sent).toHaveLength(4));
      expect(sent.map((value) => (value as { input: unknown }).input)).toEqual([
        { name: "weekday-deps", action: "enable", source: "engine", digest: "3298b4d4aa70" },
        { name: "month-end", action: "enable", source: "engine", digest: "8731162be551" },
        {
          name: "nightly",
          action: "enable",
          source: "file",
          repo: "/srv/deps-app",
          digest: "f11e5c4ed0a1",
        },
        { name: "weekday-deps", action: "remove", source: "engine", digest: "3298b4d4aa70" },
      ]);
    });

    it("says the automation changed when Engine refuses a stale digest, and reloads", async () => {
      allowed.add("canSchedule");
      const listed = answered({
        state: "listed",
        schedules: [schedule("reviews", false, "local")],
      });
      queries.set("schedules", listed);
      answer.current = { kind: "stale", message: "conflict" };
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      const container = document.createElement("div");
      const root = createRoot(container);
      using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
      act(() => root.render(<EngineRouteScreen route={{ params: { environmentId } }} />));
      await act(async () => presses.get("Enable")?.at(-1)?.());
      expect(listed.refresh).toHaveBeenCalledTimes(1);
      expect(sent).toHaveLength(1);
      expect(container.textContent).toContain(
        "This automation changed since you read it, so nothing was done. Here it is as it is now.",
      );
      expect(container.textContent).not.toContain("conflict");
    });

    it("shows the whole goal beside Enable, and folds it elsewhere", () => {
      allowed.add("canSchedule");
      const goal = Array.from({ length: 8 }, (_, index) => `Step ${index + 1}`).join("\n");
      const row = (name: string, enabled: boolean) => ({
        ...schedule(name, enabled, "local"),
        goal,
      });
      queries.set(
        "schedules",
        answered({ state: "listed", schedules: [row("offered", false), row("on", true)] }),
      );
      const html = render();
      expect(html.match(/<button>Enable<\/button>/g)).toHaveLength(1);
      const shown = [...html.matchAll(/<span( data-lines="\d+")?>Step 1/g)].map((m) => m[1]);
      // Each goal is laid out twice: once unseen to count its lines, once shown.
      expect(shown).toEqual([undefined, undefined, undefined, ' data-lines="3"']);
    });

    it("shows the terminal command instead of Enable for a definition it can't show whole", () => {
      allowed.add("canSchedule");
      queries.set(
        "schedules",
        answered({
          state: "listed",
          schedules: [{ ...schedule("reviews", false, "local"), definition: null }],
        }),
      );
      const html = render();
      expect(html).not.toContain("<button>Enable</button>");
      expect(html).toContain(
        "libraos-engine schedule enable reviews --source engine --digest 3f2a9c0d1e4b",
      );
    });

    it("opens the last run's task on its own screen when its link is tapped", () => {
      queries.set(
        "tasks",
        answered([
          {
            id: "hof-c357b80b83",
            title: "Review the open pull requests",
            state: "done",
            workerState: null,
            workerRunning: false,
            workerTool: "claude",
            runsOn: "local",
            project: "next",
            issue: null,
            started: null,
            branch: null,
            updated: null,
          },
        ]),
      );
      queries.set(
        "schedules",
        answered({
          state: "listed",
          schedules: [
            {
              ...schedule("reviews", true, "local"),
              lastRun: { handoff: "hof-c357b80b83", state: "done", at: "2026-12-15T09:00:00Z" },
            },
          ],
        }),
      );
      render();
      presses.get("Open its task")?.[0]?.();
      expect(navigate).toHaveBeenCalledWith("SettingsEngineTask", {
        environmentId,
        id: "hof-c357b80b83",
      });
      expect(dialogAlert).not.toHaveBeenCalled();
    });

    it("offers no Disable to a connection that may not change automations", () => {
      queries.set(
        "schedules",
        answered({ state: "listed", schedules: [schedule("reviews", true, "local")] }),
      );
      const html = render();
      expect(html).toContain("reviews");
      expect(html).not.toContain("<button>Disable</button>");
    });

    it("says a newer Engine is needed when it can't list automations", () => {
      queries.set("schedules", answered({ state: "engine-too-old" }));
      expect(render()).toContain("Automations need a newer LibraOS Engine.");
    });
  });
});
