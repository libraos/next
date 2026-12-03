import "~/index.css";

import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  type AgentdCloudSetup,
  type LibraosCloudRoute,
  type LibraosGatewayCredits,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { __setClientSettingsForTests, useClientSettings } from "~/hooks/useSettings";
import { render } from "../../../test/render";
import { CloudModelSourceSetting, RunTasksOnSetting } from "./RunTasksOnSetting";

const state = vi.hoisted(() => ({
  account: null as AgentdCloudSetup | null,
  credits: null as LibraosGatewayCredits | null,
  setRoute: vi.fn(),
  routeError: null as string | null,
  setModelSource: vi.fn(),
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: { setCloudModelSource: { permissionAtom: () => allowed } },
    useAgentdCloudAccount: () => ({ data: state.account, error: null, refresh: () => {} }),
    useAgentdCommands: () => ({ setCloudModelSource: state.setModelSource }),
  };
});
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosCredits: () => ({ environmentId: null, connected: true, data: state.credits }),
  useSetLibraosCloudRoute: () => ({
    canChange: true,
    set: state.setRoute,
    saving: false,
    error: state.routeError,
  }),
}));

const environmentId = EnvironmentId.make("environment-settings");

const ROUTE: LibraosCloudRoute = {
  setting: "auto",
  eligible: true,
  reason: null,
  funding: "plan",
  availableNowPercent: 40,
  maxRunning: 3,
  busy: false,
  upgradeUrl: null,
  creditsUrl: null,
  overageUrl: null,
};

const CREDITS: LibraosGatewayCredits = {
  availableUsd: 10,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Plus", overage: false },
  route: ROUTE,
};

const ACCOUNT: AgentdCloudSetup = {
  supported: true,
  routing: true,
  modelSource: "console",
  project: null,
  balanceUsd: 10,
  balanceText: null,
  defaultBudget: null,
  problem: null,
};

function setup(credits: LibraosGatewayCredits | null = CREDITS, account = ACCOUNT) {
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, agentdCloudChecklistDone: true });
  state.account = account;
  state.credits = credits;
  state.routeError = null;
  state.setRoute.mockReset();
  state.setModelSource.mockReset().mockResolvedValue(AsyncResult.success({}));
}

function LocalSetting() {
  return <p>local: {useClientSettings((settings) => settings.agentdRunTasksOn)}</p>;
}

it("reads and changes the account's Run tasks on when Engine and Console route", async () => {
  setup();
  await using _screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await expect
    .element(select)
    .toHaveTextContent("Cloud Workers first (falls back to this machine)");
  await expect.element(page.getByText(/keeps this for all your machines/)).toBeVisible();
  await select.click();
  await page.getByRole("option", { name: "This machine" }).click();
  expect(state.setRoute).toHaveBeenCalledExactlyOnceWith("local");
});

it("says a free account's Cloud Workers are paid from credits, and shows a team member's refusal", async () => {
  setup({ ...CREDITS, plan: null, route: { ...ROUTE, setting: "local", funding: "credits" } });
  state.routeError = "Only your team's owner can change where tasks run.";
  await using _screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  await expect
    .element(page.getByRole("combobox", { name: "Run tasks on" }))
    .toHaveTextContent("This machine");
  await expect
    .element(page.getByText("Without a plan, Cloud Workers are paid from your LibraOS credits."))
    .toBeVisible();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Only your team's owner can change where tasks run.");
});

it("keeps the setting on this client with an older Engine or no route block", async () => {
  for (const [credits, account] of [
    [CREDITS, { ...ACCOUNT, routing: undefined }],
    [{ ...CREDITS, route: null }, ACCOUNT],
  ] as const) {
    setup(credits, account as AgentdCloudSetup);
    await using _screen = await render(
      <>
        <RunTasksOnSetting environmentId={environmentId} linked={true} />
        <LocalSetting />
      </>,
    );
    const select = page.getByRole("combobox", { name: "Run tasks on" });
    await expect.element(select).toHaveTextContent("This machine");
    await select.click();
    await page.getByRole("option", { name: "Cloud Workers" }).click();
    await expect.element(page.getByText("local: cloud")).toBeVisible();
    expect(state.setRoute).not.toHaveBeenCalled();
  }
});

it("sets the model source for cloud tasks in Engine", async () => {
  setup();
  await using _screen = await render(<CloudModelSourceSetting environmentId={environmentId} />);
  await expect
    .element(
      page.getByText("LibraOS models draw both model use and worker time from your allowance."),
    )
    .toBeVisible();
  await page.getByRole("combobox", { name: "Model source for cloud tasks" }).click();
  await page.getByRole("option", { name: "My API key" }).click();
  expect(state.setModelSource).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { modelSource: "byok" },
  });
});
