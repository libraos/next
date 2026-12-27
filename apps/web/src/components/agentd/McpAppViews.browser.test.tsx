import type { AgentdPluginListing } from "@t3tools/contracts/agentdPlugins";
import { EnvironmentId, ProjectId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { useEffect, useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { TimelineRowActivityCtx, TimelineRowCtx } from "../chat/timelineRowContext";

const ENVIRONMENT = EnvironmentId.make("environment-1");
const THREAD = ThreadId.make("thread-1");
const PROJECT = ProjectId.make("project-1");

// One environment's settings: the switch writes a patch, the gate reads the result.
const settings = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const store = {
    enabled: true,
    plugins: undefined as ReadonlyArray<AgentdPluginListing> | undefined,
    pluginQueries: [] as Array<{ environmentId: unknown; projectId: unknown }>,
    patches: [] as Array<{ environmentId: unknown; patch: unknown }>,
    frames: { mounted: 0, unmounted: 0 },
    set(enabled: boolean) {
      store.enabled = enabled;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return store;
});

vi.mock(import("~/hooks/useSettings"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useEnvironmentSettings: ((
      _environmentId: unknown,
      selector: (s: { enableMcpAppViews: boolean }) => unknown,
    ) => {
      const enabled = useSyncExternalStore(settings.subscribe, () => settings.enabled);
      return selector({ enableMcpAppViews: enabled });
    }) as unknown as typeof actual.useEnvironmentSettings,
    useUpdateEnvironmentSettings: ((environmentId: unknown) =>
      (patch: { enableMcpAppViews?: boolean }) => {
        settings.patches.push({ environmentId, patch });
        if (patch.enableMcpAppViews !== undefined) settings.set(patch.enableMcpAppViews);
      }) as unknown as typeof actual.useUpdateEnvironmentSettings,
  };
});

vi.mock(import("~/state/entities"), async (importOriginal) => ({
  ...(await importOriginal()),
  useQuietThreadShell: (() => ({ projectId: PROJECT })) as never,
}));

vi.mock(import("~/lib/agentdState"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAgentdPlugins: ((environmentId: unknown, projectId: unknown) => {
    settings.pluginQueries.push({ environmentId, projectId });
    const plugins = useSyncExternalStore(settings.subscribe, () => settings.plugins);
    return { data: plugins === undefined ? null : { plugins } };
  }) as never,
}));

vi.mock(import("../chat/McpAppFrame"), () => ({
  McpAppFrame: (() => {
    useEffect(() => {
      settings.frames.mounted += 1;
      return () => {
        settings.frames.unmounted += 1;
      };
    }, []);
    return <div data-testid="mcp-app-frame" />;
  }) as never,
}));

import { McpAppTimelineRow } from "../chat/TimelineAssistantRows";
import { McpAppViewsSwitch } from "./McpAppViews";

const ROW = {
  kind: "mcp-app" as const,
  id: "row-1",
  createdAt: "2026-12-01T00:00:00.000Z",
  sourceThreadId: THREAD,
  itemId: TurnItemId.make("item-1"),
  revision: "1",
  mcpApp: {
    attachmentId: "attachment-1",
    server: "outreach",
    tool: "test_send",
    resourceUri: "ui://outreach/draft",
  },
};

function Harness() {
  return (
    <TimelineRowCtx
      value={
        {
          activeThreadEnvironmentId: ENVIRONMENT,
          threadRef: { environmentId: ENVIRONMENT, threadId: THREAD },
          onSendAppMessage: () => {},
          onAppFullscreenChange: () => {},
        } as never
      }
    >
      <TimelineRowActivityCtx value={{ awaitingUser: false } as never}>
        <McpAppViewsSwitch environmentId={ENVIRONMENT} />
        <McpAppTimelineRow row={ROW} />
      </TimelineRowActivityCtx>
    </TimelineRowCtx>
  );
}

function outreachPlugin(state: AgentdPluginListing["state"]): AgentdPluginListing {
  return {
    id: "outreach",
    origin: { kind: "official" },
    name: "Outreach mailer",
    description: "",
    author: "",
    licence: "",
    version: "1.0.0",
    hooks: [],
    enabled: state !== "off",
    state,
    mcpServers: [{ name: "outreach", command: "outreach-mcp", args: [], env: [], missing: [] }],
  };
}

function reset() {
  settings.enabled = true;
  settings.plugins = undefined;
  settings.pluginQueries = [];
  settings.patches = [];
  settings.frames = { mounted: 0, unmounted: 0 };
}

it("the environment switch unmounts the app view and mounts it again, leaving a line while off", async () => {
  reset();
  await using screen = await render(<Harness />);
  const toggle = screen.getByRole("switch", { name: "Show app views from tools" });
  const offLine = screen.getByText("App views are off in this environment", { exact: false });

  await expect.element(screen.getByTestId("mcp-app-frame")).toBeInTheDocument();
  await expect.element(offLine).not.toBeInTheDocument();
  expect(settings.frames).toEqual({ mounted: 1, unmounted: 0 });

  await userEvent.click(toggle);
  expect(settings.patches).toEqual([
    { environmentId: ENVIRONMENT, patch: { enableMcpAppViews: false } },
  ]);
  await expect.element(screen.getByTestId("mcp-app-frame")).not.toBeInTheDocument();
  await expect.element(offLine).toBeInTheDocument();
  expect(settings.frames).toEqual({ mounted: 1, unmounted: 1 });

  await userEvent.click(toggle);
  expect(settings.patches.at(-1)).toEqual({
    environmentId: ENVIRONMENT,
    patch: { enableMcpAppViews: true },
  });
  await expect.element(screen.getByTestId("mcp-app-frame")).toBeInTheDocument();
  await expect.element(offLine).not.toBeInTheDocument();
  expect(settings.frames).toEqual({ mounted: 2, unmounted: 1 });
});

it("labels a view with the plugin that gave its server, and hides it while that plugin is off", async () => {
  reset();
  await using screen = await render(<Harness />);
  const label = screen.getByText("App view from Outreach mailer (Official)");
  const offLine = screen.getByText("Outreach mailer is off, so its app view is not shown", {
    exact: false,
  });

  // The listing is not known yet: the view shows, unlabelled.
  await expect.element(screen.getByTestId("mcp-app-frame")).toBeInTheDocument();
  await expect.element(label).not.toBeInTheDocument();
  expect(settings.pluginQueries.at(-1)).toEqual({ environmentId: ENVIRONMENT, projectId: PROJECT });

  settings.plugins = [outreachPlugin("on")];
  settings.set(true);
  await expect.element(label).toBeInTheDocument();
  // The label arriving does not load the view again.
  expect(settings.frames).toEqual({ mounted: 1, unmounted: 0 });

  settings.plugins = [outreachPlugin("off")];
  settings.set(true);
  await expect.element(screen.getByTestId("mcp-app-frame")).not.toBeInTheDocument();
  await expect.element(offLine).toBeInTheDocument();
  expect(settings.frames).toEqual({ mounted: 1, unmounted: 1 });

  settings.plugins = [outreachPlugin("on")];
  settings.set(true);
  await expect.element(screen.getByTestId("mcp-app-frame")).toBeInTheDocument();
  await expect.element(offLine).not.toBeInTheDocument();
  expect(settings.frames).toEqual({ mounted: 2, unmounted: 1 });
});
