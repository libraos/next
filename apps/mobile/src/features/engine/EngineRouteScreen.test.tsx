import {
  AgentdCommandError,
  AgentdHostedKnowledgeStatus,
  AgentdNotFoundError,
  AgentdStatus,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Query = { data: unknown; failure: unknown; refresh: () => void };

const { Children, Section, queries, allowed, readDenied } = vi.hoisted(() => {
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
  };
});

vi.mock("react-native", () => ({ View: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: (key: string) => allowed.has(key) }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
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
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (key: string | null) =>
    key === null ? { data: null, failure: null, refresh: vi.fn() } : queries.get(key),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <progress />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({ confirm: vi.fn() }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: { label: string }) => <button>{label}</button>,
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
    readDenied.current = false;
    queries.set("workspaces", answered({ state: "listed", workspaces: [] }));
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
});
