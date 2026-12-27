import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ensureClientSettingsHydrated } from "../../hooks/useSettings";
import type { EnvironmentPresentation } from "../../state/environments";

const environmentId = EnvironmentId.make("browser-settings");
const config = Schema.decodeSync(ServerConfig)({
  environment: {
    environmentId,
    label: "Desk",
    platform: { os: "linux", arch: "x64" },
    serverVersion: "1.0.0",
    orchestrationProtocolVersion: 2,
    capabilities: {},
  },
  auth: {
    policy: "loopback-browser",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["browser-session-cookie"],
    sessionCookieName: "t3_session",
  },
  cwd: "/workspace/browser",
  keybindingsConfigPath: "/workspace/keybindings.json",
  keybindings: [],
  issues: [],
  providers: [],
  availableEditors: [],
  observability: {
    logsDirectoryPath: "/workspace/logs",
    localTracingEnabled: false,
    otlpTracesEnabled: false,
    otlpMetricsEnabled: false,
  },
  settings: {},
});
const environment: EnvironmentPresentation = {
  environmentId,
  label: "Desk",
  displayUrl: "http://localhost:12345",
  relayManaged: false,
  pinned: false,
  entry: {
    target: new PrimaryConnectionTarget({
      environmentId,
      label: "Desk",
      httpBaseUrl: "http://localhost:12345",
      wsBaseUrl: "ws://localhost:12345/ws",
    }),
    profile: Option.none(),
    enabled: true,
  },
  connection: { phase: "connected", error: null, traceId: null },
  refusedRouteIds: [],
  serverConfig: config,
};

// Profiles only work in the desktop app.
vi.mock(import("../../env"), async (original) => ({ ...(await original()), isElectron: true }));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online" as const,
    environments: [environment],
    presentationById: new Map(),
  }),
  usePrimaryEnvironmentId: () => environmentId,
  usePrimaryEnvironment: () => environment,
  readEnvironment: () => environment,
}));
vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
  useEnvironmentsWithScope: () => new Set([environmentId]),
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useServerConfigs: () => new Map([[environmentId, config]]),
}));

import { BrowserSettingsPanel } from "./IntegrationsSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";

it("offers no cookie import from other browsers when adding a profile", async () => {
  await ensureClientSettingsHydrated();
  await using screen = await render(
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <BrowserSettingsPanel />
    </SettingsScopeProvider>,
    { router: "/settings/browser" },
  );

  await userEvent.click(screen.getByRole("button", { name: "Add profile" }));
  await expect.element(page.getByRole("menuitem", { name: "Blank profile" })).toBeVisible();
  expect(document.body.textContent).not.toContain("Import from");
  expect(document.body.textContent).not.toContain("Looking for browsers");
});
