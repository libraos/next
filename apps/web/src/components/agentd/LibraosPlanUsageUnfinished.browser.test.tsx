import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const here = EnvironmentId.make("env-1");
const state = vi.hoisted(() => ({
  gateway: { connected: true, account: { email: "ada@example.com" } as object | null },
  setup: {
    supported: true,
    problem: "setup" as string | null,
    canConfigure: true,
    setupUrl: "https://cloud-api.libraos.com",
  },
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  useLibraosGateway: () => ({ environmentId: "env-1", data: state.gateway }),
}));
vi.mock("../../lib/agentdState", () => ({
  useAgentdCloudAccount: () => ({ data: state.setup, refresh: () => {} }),
  useAgentdCloudBalance: () => ({ refresh: () => {} }),
}));
vi.mock("./CloudWorkersSetup", () => ({
  CloudWorkersSignIn: ({ environmentId }: { environmentId: string }) => (
    <button type="button">Finish sign-in on {environmentId}</button>
  ),
}));

import { LibraosPlanUsageUnfinished } from "./LibraosPlanUsageUnfinished";

it("offers to finish the sign-in only when signed in while Engine holds no account", async () => {
  {
    await using _screen = await render(<LibraosPlanUsageUnfinished />);
    await expect.element(page.getByText(/your plan’s usage can’t be shown/)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: `Finish sign-in on ${here}` }))
      .toBeVisible();
  }
  // Engine holds the account: the plan bars are there, so nothing is said.
  state.setup = { ...state.setup, problem: null };
  {
    await using _screen = await render(<LibraosPlanUsageUnfinished />);
    expect(page.getByRole("button").all()).toHaveLength(0);
  }
  // Signed out: the page's own sign-in prompt covers it.
  state.setup = { ...state.setup, problem: "setup" };
  state.gateway = { connected: false, account: null };
  await using _screen = await render(<LibraosPlanUsageUnfinished />);
  expect(page.getByRole("button").all()).toHaveLength(0);
});
