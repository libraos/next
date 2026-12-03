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

const { Children, Section, queries } = vi.hoisted(() => {
  const Children = ({ children }: { children?: ReactNode }) => <>{children}</>;
  const Section = ({ title, children }: { title: string; children?: ReactNode }) => (
    <section>
      <h2>{title}</h2>
      {children}
    </section>
  );
  return { Children, Section, queries: new Map<string, Query>() };
});

vi.mock("react-native", () => ({ View: Children }));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => false }));
vi.mock("../../state/agentd", () => ({
  agentdEnvironment: {
    status: () => "status",
    tasks: () => "tasks",
    approvals: () => "approvals",
    hostedKnowledge: () => "hostedKnowledge",
    stopTask: { permissionAtom: () => "canOperate" },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (key: string) => queries.get(key),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <progress />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({ confirm: vi.fn() }));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label }: { label: string }) => <span>{label}</span>,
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
});
