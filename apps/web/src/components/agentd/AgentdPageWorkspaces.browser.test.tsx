import {
  EnvironmentId,
  type AgentdWorkspace,
  type AgentdWorkspaceActionInput,
  type AgentdWorkspaceDefaults,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";

const fake = vi.hoisted(() => ({
  defaults: { state: "unsupported" } as AgentdWorkspaceDefaults,
  workspaces: [] as AgentdWorkspace[],
  run: vi.fn(),
  keyRun: vi.fn(),
  refreshed: vi.fn(),
}));

vi.mock("~/lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: {
      workspaceAction: { permissionAtom: () => allowed },
      workspaceGatewayKey: { key: true },
    },
    useAgentdWorkspaces: () => ({
      data: { state: "listed", workspaces: fake.workspaces },
      error: null,
      refresh: () => {},
    }),
    useAgentdWorkspaceDefaults: () => ({ data: fake.defaults, refresh: fake.refreshed }),
  };
});
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand: (command: { key?: boolean }) => (command.key ? fake.keyRun : fake.run),
}));

import { AgentdPageWorkspaces } from "./AgentdPageWorkspaces";

const here = EnvironmentId.make("env-here");
const READ: Extract<AgentdWorkspaceDefaults, { state: "read" }> = {
  state: "read",
  credential: "account",
  gateway: "https://gateway.example.com",
  agreementAccepted: true,
  availableUsd: 12.5,
  pricePerHour: 0.1,
  limitPerDay: 20,
  limitPerMonth: null,
  currency: "USD",
  canOpen: true,
  reason: null,
};

function setup(defaults: AgentdWorkspaceDefaults, workspaces: AgentdWorkspace[] = []) {
  fake.defaults = defaults;
  fake.workspaces = workspaces;
  fake.run.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "failed", message: "stand-in" } },
  });
  fake.refreshed.mockReset();
  fake.keyRun.mockReset().mockResolvedValue({ _tag: "Success", value: { kind: "done" } });
  return render(
    <AppAtomRegistryProvider>
      <AgentdPageWorkspaces environmentId={here} />
    </AppAtomRegistryProvider>,
  );
}

const sent = () => fake.run.mock.calls.map(([{ input }]) => input as AgentdWorkspaceActionInput);

it("shows the price and the room left, and opens with the default spending limit", async () => {
  await using _screen = await setup(READ);
  await expect.element(page.getByText(/\$0\.10 an hour while running/)).toBeVisible();
  await expect.element(page.getByText(/\$12\.50 available/)).toBeVisible();
  await expect.element(page.getByLabelText("Spending limit (USD)")).toHaveValue("20");
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([{ name: "dev", action: "open", limit: { per: "day", usd: 20 } }]);
});

it("sends the limit the person typed, and won't open without one", async () => {
  await using _screen = await setup({ ...READ, limitPerDay: null, pricePerHour: null });
  await expect.element(page.getByText(/The gateway hasn’t named a price\./)).toBeVisible();
  const open = page.getByRole("button", { name: "Open workspace" });
  await expect.element(open).toBeDisabled();
  await page.getByLabelText("Spending limit (USD)").fill("7.5");
  await open.click();
  expect(sent()).toEqual([{ name: "dev", action: "open", limit: { per: "day", usd: 7.5 } }]);
});

it("says why a workspace can't be opened and keeps Open off", async () => {
  await using _screen = await setup({
    ...READ,
    credential: "none",
    canOpen: false,
    reason: "no_credential",
  });
  await expect
    .element(page.getByText("Save a gateway key above to open a workspace."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Open workspace" })).toBeDisabled();
});

it("saves a gateway key from the page and reads the defaults again", async () => {
  await using _screen = await setup({
    ...READ,
    credential: "none",
    gateway: null,
    canOpen: false,
    reason: "no_credential",
  });
  const save = page.getByRole("button", { name: "Save key" });
  await expect.element(save).toBeDisabled();
  await page.getByLabelText("Gateway address").fill("https://gateway.example.com");
  await page.getByLabelText("Gateway key", { exact: true }).fill("cg-example-key");
  await save.click();
  expect(fake.keyRun.mock.calls.map(([{ input }]) => input)).toEqual([
    { action: "set", url: "https://gateway.example.com", key: "cg-example-key" },
  ]);
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).toHaveValue("");
  expect(fake.refreshed).toHaveBeenCalledTimes(1);
});

it("shows Engine's reason when the key isn't saved", async () => {
  await using _screen = await setup({ ...READ, credential: "none", gateway: null });
  fake.keyRun.mockResolvedValue({
    _tag: "Success",
    value: { kind: "error", error: { code: "failed", message: "The gateway refused the key." } },
  });
  await page.getByLabelText("Gateway address").fill("https://gateway.example.com");
  await page.getByLabelText("Gateway key", { exact: true }).fill("cg-example-key");
  await page.getByRole("button", { name: "Save key" }).click();
  await expect.element(page.getByText("The gateway refused the key.")).toBeVisible();
  expect(fake.refreshed).not.toHaveBeenCalled();
});

it("names the gateway a saved key is for and removes the key", async () => {
  await using _screen = await setup({ ...READ, credential: "key_file" });
  await expect
    .element(page.getByText("Workspaces open with a key for https://gateway.example.com."))
    .toBeVisible();
  await page.getByRole("button", { name: "Remove key" }).click();
  expect(fake.keyRun.mock.calls.map(([{ input }]) => input)).toEqual([{ action: "clear" }]);
});

it("asks for a name only with an Engine that can't say its defaults", async () => {
  await using _screen = await setup({ state: "unsupported" });
  await expect.element(page.getByLabelText(/Spending limit/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Open workspace" }).click();
  expect(sent()).toEqual([{ name: "dev", action: "open" }]);
});

it("keeps Wake on a saved workspace's card and Remove behind its name and the question", async () => {
  await using _screen = await setup(READ, [
    {
      name: "docs",
      state: "saved",
      repo: null,
      problem: null,
      spentToday: null,
      spentMonth: null,
      limitPerDay: 20,
      limitPerMonth: null,
      limitReached: null,
      pricePerHour: null,
      currency: "USD",
      localKey: true,
    },
  ]);
  await expect.element(page.getByRole("button", { name: "Wake", exact: true })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Remove", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "docs", exact: true }).click();
  await page
    .getByRole("region", { name: "Details of docs" })
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  expect(sent()).toEqual([]);
  await expect.element(page.getByText("Remove the workspace docs?")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  expect(sent()).toEqual([{ name: "docs", action: "rm" }]);
});
