import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const config = vi.hoisted(() => ({
  value: null as { settings: { enableMcpAppViews: boolean } } | null,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => config.value,
}));

import { McpAppViewGate } from "./McpAppViewGate";

const ENVIRONMENT = EnvironmentId.make("environment-1");
const OFF_LINE = "App views are off in this environment. The tool's text result is shown instead.";

let cleanup: (() => Promise<void>) | null = null;
afterEach(async () => {
  await cleanup?.();
  cleanup = null;
});

async function renderGate() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  cleanup = () => act(async () => root.unmount());
  await act(async () =>
    root.render(
      <McpAppViewGate environmentId={ENVIRONMENT}>
        <div data-testid="mcp-app-view" />
      </McpAppViewGate>,
    ),
  );
  return container;
}

it("shows a line instead of the view when the environment turned app views off", async () => {
  config.value = { settings: { enableMcpAppViews: false } };
  const container = await renderGate();
  expect(container.querySelector("[data-testid=mcp-app-view]")).toBeNull();
  expect(container.textContent).toBe(OFF_LINE);
});

it("shows the view when app views are on, or before the environment's config loads", async () => {
  config.value = { settings: { enableMcpAppViews: true } };
  let container = await renderGate();
  expect(container.querySelector("[data-testid=mcp-app-view]")).not.toBeNull();
  expect(container.textContent).toBe("");
  await cleanup?.();

  config.value = null;
  container = await renderGate();
  expect(container.querySelector("[data-testid=mcp-app-view]")).not.toBeNull();
});
