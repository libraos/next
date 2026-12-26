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
  missingScope: false,
  setRoute: vi.fn(),
  routeError: null as string | null,
  setModelSource: vi.fn(),
  refreshAccount: vi.fn(),
  ssh: { supported: true, hosts: [], modelMissing: {} } as {
    supported: boolean;
    hosts: Array<{
      name: string;
      user: string;
      host: string;
      port: number;
      lastConnect: string | null;
      refused: string | null;
    }>;
    modelMissing: Record<string, string>;
  } | null,
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      cloudConfigure: { permissionAtom: () => allowed },
      setCloudModelSource: { permissionAtom: () => allowed },
    },
    useAgentdCloudAccount: () => ({
      data: state.account,
      error: null,
      refresh: state.refreshAccount,
    }),
    useAgentdCommands: () => ({ setCloudModelSource: state.setModelSource }),
    useAgentdSshHosts: () => ({ data: state.ssh }),
  };
});
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosCredits: () => ({
    environmentId: null,
    connected: true,
    data: state.credits,
    missingScope: state.missingScope,
  }),
  useSetLibraosCloudRoute: () => ({
    canChange: true,
    set: state.setRoute,
    saving: false,
    error: state.routeError,
  }),
  useLibraosGateway: () => ({ data: { account: null } }),
  useLibraosGatewayCommands: () => ({ canChange: false }),
  openLibraosSignInPage: () => {},
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));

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
  state.missingScope = false;
  state.routeError = null;
  state.setRoute.mockReset().mockResolvedValue(undefined);
  state.refreshAccount.mockReset();
  state.setModelSource.mockReset().mockResolvedValue(AsyncResult.success({}));
  state.ssh = { supported: true, hosts: [], modelMissing: {} };
}

const BOX = {
  name: "box",
  user: "ann",
  host: "box.example.com",
  port: 22,
  lastConnect: null,
  refused: null,
};

function TargetSetting() {
  const target = useClientSettings((settings) => settings.agentdRunTasksTargets[environmentId]);
  return <p>target: {target ?? "none"}</p>;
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

it("shows This machine when Engine's Cloud Workers account routes but the sign-in's doesn't", async () => {
  setup(
    { ...CREDITS, route: { ...ROUTE, setting: "local" } },
    { ...ACCOUNT, routeSetting: "auto" },
  );
  await using _screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  await expect
    .element(page.getByRole("combobox", { name: "Run tasks on" }))
    .toHaveTextContent("This machine");
  await expect
    .element(
      page.getByText(
        "Cloud Workers on this machine use another LibraOS account, which is set to Cloud Workers first. Tasks you hand to a worker here stay on this machine.",
      ),
    )
    .toBeVisible();
});

it("shows This machine when Engine's Cloud Workers account says so, and reads it again after a change", async () => {
  setup(CREDITS, { ...ACCOUNT, routeSetting: "local" });
  await using _screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await expect.element(select).toHaveTextContent("This machine");
  await expect
    .element(
      page.getByText(
        "Cloud Workers on this machine use another LibraOS account, which is set to this machine, so tasks you hand to a worker run here.",
      ),
    )
    .toBeVisible();
  await select.click();
  await page
    .getByRole("option", { name: "Cloud Workers first (falls back to this machine)" })
    .click();
  expect(state.setRoute).toHaveBeenCalledExactlyOnceWith("auto");
  await vi.waitFor(() => expect(state.refreshAccount).toHaveBeenCalledOnce());
});

it("says nothing of another account when both say the same", async () => {
  setup(CREDITS, { ...ACCOUNT, routeSetting: "auto" });
  await using _screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  await expect
    .element(page.getByRole("combobox", { name: "Run tasks on" }))
    .toHaveTextContent("Cloud Workers first (falls back to this machine)");
  await expect.element(page.getByText(/another LibraOS account/)).not.toBeInTheDocument();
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

it("shows the local default for a key without the budget scope and keeps the saved preference", async () => {
  setup(null);
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, agentdRunTasksOn: "cloud" });
  state.missingScope = true;
  await using _screen = await render(
    <>
      <RunTasksOnSetting environmentId={environmentId} linked={true} />
      <LocalSetting />
    </>,
  );
  await expect.element(page.getByText("This machine", { exact: true })).toBeVisible();
  await expect.element(page.getByText(/This LibraOS key can't read usage/)).toBeVisible();
  await expect.element(page.getByText("local: cloud")).toBeVisible();
  expect(page.getByRole("combobox", { name: "Run tasks on" }).all()).toHaveLength(0);
});

it("offers Retry in the setup steps while LibraOS Engine hasn't said whether it can set up", async () => {
  // Sign-in turned Cloud Workers first on; this machine needs a key, and `help cloud` timed out.
  setup(CREDITS, { ...ACCOUNT, balanceUsd: null, unreachable: true, problem: "setup" });
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, agentdCloudChecklistDone: false });
  await using _screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={false} />,
  );
  await expect.element(page.getByRole("heading", { name: "Set up Cloud Workers" })).toBeVisible();
  await expect.element(page.getByText("Couldn’t reach LibraOS Engine.")).toBeVisible();
  await expect.element(page.getByText(/terminal|upgrade/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(state.refreshAccount).toHaveBeenCalledOnce();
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

it("lists the SSH hosts and keeps the one chosen on this machine", async () => {
  setup();
  state.ssh = {
    supported: true,
    hosts: [BOX, { ...BOX, name: "lab", port: 2222 }],
    modelMissing: {},
  };
  await using _screen = await render(
    <>
      <RunTasksOnSetting environmentId={environmentId} linked={true} />
      <TargetSetting />
    </>,
  );
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await select.click();
  await expect.element(page.getByText("ann@box.example.com")).toBeVisible();
  await expect.element(page.getByText("ann@box.example.com:2222")).toBeVisible();
  await page.getByRole("option", { name: /SSH host box/ }).click();
  await expect.element(page.getByText("target: ssh:box")).toBeVisible();
  await expect.element(select).toHaveTextContent("SSH host box");
  expect(state.setRoute).not.toHaveBeenCalled();
  // This machine clears it again.
  await select.click();
  await page.getByRole("option", { name: "This machine" }).click();
  await expect.element(page.getByText("target: none")).toBeVisible();
});

it("says when the chosen SSH host is gone and runs tasks on this machine", async () => {
  setup({ ...CREDITS, route: null }, ACCOUNT);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    agentdCloudChecklistDone: true,
    agentdRunTasksOn: "cloud",
    agentdRunTasksTargets: { [environmentId]: "ssh:old" },
  });
  state.ssh = { supported: true, hosts: [BOX], modelMissing: {} };
  await using _screen = await render(
    <>
      <RunTasksOnSetting environmentId={environmentId} linked={true} />
      <TargetSetting />
    </>,
  );
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await expect.element(select).toHaveTextContent("This machine");
  await expect
    .element(
      page.getByText("SSH host old is no longer in LibraOS Engine, so tasks run on this machine."),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Stop using it" }).click();
  await expect.element(page.getByText("target: none")).toBeVisible();
  await expect.element(select).toHaveTextContent("Cloud Workers");
});

it("shows This machine while a chosen host is refused or unread, and keeps hosts per environment", async () => {
  setup({ ...CREDITS, route: null }, ACCOUNT);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    agentdCloudChecklistDone: true,
    agentdRunTasksOn: "cloud",
    agentdRunTasksTargets: { [environmentId]: "ssh:box", other: "ssh:lab" },
  });
  state.ssh = {
    supported: true,
    hosts: [{ ...BOX, refused: "not on the team's list" }],
    modelMissing: {},
  };
  await using screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await expect.element(select).toHaveTextContent("This machine");
  await expect.element(page.getByText(/SSH host box is not allowed/)).toBeVisible();
  await screen.unmount();

  state.ssh = null;
  await using _unread = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  await expect.element(select).toHaveTextContent("This machine");
  await _unread.unmount();

  // Each environment keeps its own Engine's host.
  state.ssh = { supported: true, hosts: [BOX, { ...BOX, name: "lab" }], modelMissing: {} };
  await using _other = await render(
    <RunTasksOnSetting environmentId={EnvironmentId.make("other")} linked={true} />,
  );
  await expect.element(select).toHaveTextContent("SSH host lab");
});

it("keeps SSH hosts choosable while the team admin sets the account's choice", async () => {
  setup({ ...CREDITS, route: { ...ROUTE, member: true } });
  state.ssh = { supported: true, hosts: [BOX], modelMissing: {} };
  await using _screen = await render(
    <>
      <RunTasksOnSetting environmentId={environmentId} linked={true} />
      <TargetSetting />
    </>,
  );
  await expect.element(page.getByText("Your team admin sets this.")).toBeVisible();
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await select.click();
  await expect.element(page.getByRole("option", { name: "This machine" })).toBeDisabled();
  await page.getByRole("option", { name: /SSH host box/ }).click();
  await expect.element(page.getByText("target: ssh:box")).toBeVisible();
  // The account's own choice clears the host without changing the account.
  await select.click();
  await page.getByRole("option", { name: /Cloud Workers first/ }).click();
  await expect.element(page.getByText("target: none")).toBeVisible();
  expect(state.setRoute).not.toHaveBeenCalled();
});

it("names the command to add an SSH host, and offers none with an older Engine", async () => {
  setup({ ...CREDITS, route: null }, ACCOUNT);
  await using screen = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  await expect.element(page.getByText("libraos-engine env add ssh NAME user@host")).toBeVisible();
  await screen.unmount();

  setup({ ...CREDITS, route: null }, ACCOUNT);
  state.ssh = { supported: false, hosts: [], modelMissing: {} };
  await using _older = await render(
    <RunTasksOnSetting environmentId={environmentId} linked={true} />,
  );
  const select = page.getByRole("combobox", { name: "Run tasks on" });
  await expect.element(select).toHaveTextContent("This machine");
  await expect.element(page.getByText(/env add ssh/)).not.toBeInTheDocument();
  await select.click();
  await expect.element(page.getByRole("option", { name: "Cloud Workers" })).toBeVisible();
  await expect.element(page.getByRole("option", { name: /SSH host/ })).not.toBeInTheDocument();
});
