import "~/index.css";

import type { AgentdCloudSetup } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { render } from "../../../test/render";
import { AgentdCloudSummary } from "./AgentdPageCloud";
import { WorkersSettings } from "./WorkersSettings";

const state = vi.hoisted(() => ({
  account: null as AgentdCloudSetup | null,
  setUp: true,
  linked: true as boolean | null,
  checklistShown: false,
  scope: undefined as { kind: string; environmentId?: string } | undefined,
}));

vi.mock("~/lib/agentdState", () => ({
  useAgentdCloudAccount: () => ({ data: state.account, error: null, refresh: () => {} }),
}));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/state/environments")>()),
  usePrimaryEnvironmentId: () => environmentId,
}));
vi.mock("../settings/SettingsScopeContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../settings/SettingsScopeContext")>()),
  useOptionalSettingsScope: () =>
    state.scope === undefined
      ? null
      : {
          scope: state.scope,
          search: { machine: state.scope.environmentId },
          groups: [],
          connectedEnvironments: [],
          targets: [],
          singleEnvironment: false,
          selectScope: () => {},
        },
}));
vi.mock("./WorkerReadiness", () => ({
  useAgentdState: () => ({
    state: state.setUp ? "on" : "not-set-up",
    status: { setUp: state.setUp, ok: true },
  }),
}));
vi.mock("./AgentdSetupDialog", () => ({
  useCanSetUpAgentd: () => false,
  openAgentdSetupDialog: () => {},
}));
vi.mock("./AgentdIndicator", () => ({
  AgentdStatusLines: () => null,
  useCloudWorkersLinked: () => state.linked,
}));
vi.mock("./WorkerPermissionMode", () => ({ WorkerPermissionModeRow: () => null }));
vi.mock("./WorkerGatewaySettings", () => ({ WorkerGatewaySettings: () => null }));
vi.mock("./WorkerProviderSettings", async () => {
  const { SettingsSection } = await import("../settings/settingsLayout");
  return {
    WorkerProviderSettings: (props: { environmentId: string }) => (
      <SettingsSection id="worker-providers" title="Worker providers">
        <p>Providers of {props.environmentId}</p>
      </SettingsSection>
    ),
  };
});
vi.mock("./LocalWorkerLimitRow", () => ({ LocalWorkerLimitRow: () => null }));
vi.mock("./RunTasksOnSetting", () => ({
  RunTasksOnSetting: () => null,
  CloudModelSourceSetting: () => null,
  useCloudWorkersChecklistShown: () => state.checklistShown,
}));
vi.mock("./CloudWorkersSetup", () => ({ CloudWorkersSetup: () => <p>Cloud Workers key form</p> }));
vi.mock("./CloudWorkersGitHubSetup", () => ({
  CloudWorkersGitHubSetup: () => <p>GitHub connection</p>,
}));

const environmentId = EnvironmentId.make("environment-workers");

const LINKED: AgentdCloudSetup = {
  supported: true,
  routing: true,
  modelSource: "console",
  project: null,
  balanceUsd: 12.5,
  balanceText: null,
  defaultBudget: null,
  problem: null,
  canConfigure: true,
};

function setup(account: AgentdCloudSetup | null = LINKED) {
  __setClientSettingsForTests(DEFAULT_CLIENT_SETTINGS);
  state.account = account;
  state.setUp = true;
  state.linked = account === null ? null : account.problem !== "setup";
  state.checklistShown = false;
  state.scope = undefined;
}

it("manages Cloud Workers in Settings → Workers without the LibraOS Engine page", async () => {
  setup();
  await using screen = await render(<WorkersSettings />, { router: "/settings/workers" });
  const cloud = screen.container.querySelector<HTMLElement>("#workers-cloud");
  expect(cloud).not.toBeNull();
  await expect.element(page.getByText("Available LibraOS credit: $12.50")).toBeVisible();
  await expect.element(page.getByText("GitHub connection")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Replace the account key" })).toBeVisible();
  expect(cloud?.textContent).toContain("Available LibraOS credit");
  expect(screen.container.querySelector('a[href*="agentd-cloud"]')).toBeNull();
});

it.each([
  ["a plain Workers URL", "/settings/workers", null, environmentId],
  // Settings keeps the machine chosen on another page in the URL.
  [
    "the sidebar entry with another machine selected",
    "/settings/workers?machine=second-machine",
    "second-machine",
    environmentId,
  ],
  [
    "a refused start's link",
    "/settings/workers?machine=second-machine&taskMachine=true#worker-providers",
    "second-machine",
    "second-machine",
  ],
])("%s shows the right machine's providers", async (_name, url, machine, shown) => {
  setup();
  if (machine !== null) state.scope = { kind: "environment", environmentId: machine };
  await using screen = await render(<WorkersSettings />, { router: url });
  // The page takes its target out of the URL once it is shown.
  await vi.waitFor(() => expect(screen.router?.state.location.hash).toBe(""));
  await expect.element(page.getByText(`Providers of ${shown}`)).toBeVisible();
});

it("sets up Cloud Workers right in Settings → Workers", async () => {
  setup({ ...LINKED, problem: "setup", balanceUsd: null });
  await using _screen = await render(<WorkersSettings />, { router: "/settings/workers" });
  await expect
    .element(page.getByText("Cloud Workers aren’t set up on this machine."))
    .toBeVisible();
  await expect.element(page.getByText("Cloud Workers key form")).toBeVisible();
});

it("leaves sign-in to the Run tasks on checklist while it shows, so the key form is not there twice", async () => {
  setup({ ...LINKED, problem: "setup", balanceUsd: null });
  state.checklistShown = true;
  await using _screen = await render(<WorkersSettings />, { router: "/settings/workers" });
  await expect
    .element(page.getByText("Finish the setup steps under Run tasks on above."))
    .toBeVisible();
  await expect.element(page.getByText("Cloud Workers key form")).not.toBeInTheDocument();
});

it("asks for LibraOS Engine before Cloud Workers", async () => {
  setup();
  state.setUp = false;
  await using _screen = await render(<WorkersSettings />, { router: "/settings/workers" });
  await expect
    .element(page.getByText("Set up LibraOS Engine first, then link your LibraOS account here."))
    .toBeVisible();
  await expect.element(page.getByText("Available LibraOS credit: $12.50")).not.toBeInTheDocument();
});

it("lands on the Cloud Workers card, focused, from #workers-cloud", async () => {
  setup();
  await using screen = await render(<WorkersSettings />, {
    router: "/settings/workers#workers-cloud",
  });
  const cloud = screen.container.querySelector<HTMLElement>("#workers-cloud");
  await expect.poll(() => document.activeElement).toBe(cloud);
  await expect.element(page.getByText("Available LibraOS credit: $12.50")).toBeInViewport();
});

it("sends the LibraOS Engine page's Cloud Workers summary to Settings → Workers", async () => {
  setup();
  await using screen = await render(<AgentdCloudSummary environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Cloud Workers are set up. Available LibraOS credit: $12.50"))
    .toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Cloud Workers settings" }))
    .toHaveAttribute("href", "/settings/workers#workers-cloud");
});
