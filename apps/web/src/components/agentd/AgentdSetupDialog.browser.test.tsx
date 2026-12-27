import "~/index.css";

import type { AgentdCloudSetup } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { render } from "../../../test/render";
import { AgentdSetupDialogHost, openAgentdLinkDialog } from "./AgentdSetupDialog";

const state = vi.hoisted(() => ({
  account: null as AgentdCloudSetup | null,
  refresh: vi.fn(),
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      setupStart: { permissionAtom: () => allowed },
      cloudConfigure: { permissionAtom: () => allowed },
    },
    useAgentdEula: () => ({ data: null, error: null }),
    useAgentdSetup: () => ({ data: null }),
    useAgentdStatus: () => ({ data: { setUp: true, firstSetup: false }, refresh: () => {} }),
    useAgentdCloudAccount: () => ({ data: state.account, error: null, refresh: state.refresh }),
  };
});
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosGateway: () => ({ data: { account: null } }),
  useLibraosGatewayCommands: () => ({ canChange: false }),
  openLibraosSignInPage: () => {},
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));

const environmentId = EnvironmentId.make("environment-onboarding");

it("keeps the link step open with Retry while LibraOS Engine hasn't answered", async () => {
  // A fresh install whose `help cloud` probe timed out: the account needs setup, its form is unknown.
  state.account = {
    supported: true,
    unreachable: true,
    project: null,
    balanceUsd: null,
    balanceText: null,
    defaultBudget: null,
    problem: "setup",
  };
  openAgentdLinkDialog(environmentId);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <AgentdSetupDialogHost />
    </AppAtomRegistryProvider>,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByText("Couldn’t reach LibraOS Engine.")).toBeVisible();
  await expect.element(page.getByText(/upgrade/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(state.refresh).toHaveBeenCalledTimes(1);
  await expect.element(page.getByRole("dialog")).toBeVisible();
});
