import type { AgentdWorkspaceDefaults } from "@t3tools/contracts/agentd";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosCompanyGateway } from "@t3tools/contracts/libraosGateway";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const fake = vi.hoisted(() => ({
  defaults: null as AgentdWorkspaceDefaults | null,
  refreshed: vi.fn(),
  keyRun: vi.fn(),
  libraos: null as { connected: boolean; account?: { email: string } | null } | null,
  gateways: [] as Array<{ id: string; name: string; url: string; hasKey: boolean }>,
  setUp: undefined as LibraosCompanyGateway["setUp"],
  ownChoice: undefined as LibraosCompanyGateway["ownChoice"],
  creditsRefreshed: vi.fn(),
}));

vi.mock("~/lib/agentdState", () => ({
  agentdEnvironment: { workspaceGatewayKey: {} },
  useAgentdWorkspaceDefaults: () => ({ data: fake.defaults, refresh: fake.refreshed }),
  useAgentdCloudAccount: () => ({ data: null, refresh: () => {} }),
}));
vi.mock("~/lib/libraosGatewayState", () => ({
  useLibraosGateway: () => ({ data: fake.libraos }),
  useLibraosCredits: () => ({
    data: { gateway: { setUp: fake.setUp, ownChoice: fake.ownChoice } },
    refresh: fake.creditsRefreshed,
  }),
  useLibraosSignIn: () => ({ canChange: true, view: null, start: () => {} }),
  useLibraosGatewayCommands: () => ({ canChange: true }),
  openLibraosSignInPage: () => {},
}));
vi.mock("~/lib/customGatewayState", () => ({
  useCustomGateways: () => ({ data: { gateways: fake.gateways } }),
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => fake.keyRun }));

import { WorkspaceSourceSettings } from "./AgentdWorkspaceSource";

const here = EnvironmentId.make("env-here");
const READ: Extract<AgentdWorkspaceDefaults, { state: "read" }> = {
  state: "read",
  credential: "account",
  gateway: "https://console.example.com",
  agreementAccepted: true,
  availableUsd: null,
  pricePerHour: null,
  limitPerDay: null,
  limitPerMonth: null,
  currency: "USD",
  canOpen: true,
  reason: null,
};
const NONE: AgentdWorkspaceDefaults = {
  ...READ,
  credential: "none",
  gateway: null,
  canOpen: false,
  reason: "no_credential",
};

function setup(defaults: AgentdWorkspaceDefaults, gateways: typeof fake.gateways = []) {
  fake.defaults = defaults;
  fake.gateways = gateways;
  fake.libraos = { connected: true, account: { email: "ana@example.com" } };
  fake.refreshed.mockReset();
  fake.setUp = undefined;
  fake.ownChoice = undefined;
  fake.creditsRefreshed.mockReset();
  fake.keyRun.mockReset().mockResolvedValue({ _tag: "Success", value: { kind: "done" } });
  return render(<WorkspaceSourceSettings environmentId={here} />);
}

const keysSent = () => fake.keyRun.mock.calls.map(([{ input }]) => input);

it("on the account, names LibraOS Cloud and shows no key field until the person asks for their own gateway", async () => {
  await using _screen = await setup(READ);
  await expect
    .element(page.getByText("LibraOS Cloud, billed to your LibraOS account."))
    .toBeVisible();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Use your own gateway" }).click();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).not.toBeInTheDocument();
});

it("saves a typed gateway key and reads the defaults again", async () => {
  await using _screen = await setup(NONE);
  const save = page.getByRole("button", { name: "Save key" });
  await expect.element(save).toBeDisabled();
  await page.getByLabelText("Gateway address").fill("https://gateway.example.com");
  await page.getByLabelText("Gateway key", { exact: true }).fill("cg-example-key");
  await save.click();
  expect(keysSent()).toEqual([
    { action: "set", url: "https://gateway.example.com", key: "cg-example-key" },
  ]);
  await expect.poll(() => fake.refreshed.mock.calls.length).toBe(1);
});

it("uses a gateway saved in Providers without asking for its address or key again", async () => {
  await using _screen = await setup(NONE, [
    { id: "gw-1", name: "Team gateway", url: "https://gateway.example.com/v1", hasKey: true },
    { id: "gw-2", name: "Keyless", url: "https://open.example.com/v1", hasKey: false },
  ]);
  await expect.element(page.getByText("Team gateway (gateway.example.com)")).toBeVisible();
  await expect.element(page.getByLabelText("Gateway key", { exact: true })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Use this gateway" }).click();
  expect(keysSent()).toEqual([{ action: "use", gatewayId: "gw-1" }]);
});

it("shows Engine's reason when the key isn't saved", async () => {
  await using _screen = await setup(NONE);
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
  await using _screen = await setup({
    ...READ,
    credential: "key_file",
    gateway: "https://gateway.example.com",
  });
  await expect
    .element(page.getByText("Your gateway at gateway.example.com, billed by whoever runs it."))
    .toBeVisible();
  await page.getByRole("button", { name: "Remove key" }).click();
  expect(keysSent()).toEqual([{ action: "clear" }]);
  // Nobody said that there is a company gateway to go to.
  await expect.element(companyButton()).not.toBeInTheDocument();
});

const companyButton = () => page.getByRole("button", { name: "Use your company gateway" });

it("after Remove key an account on a company gateway takes that back here, and is told when it can't (core#2211)", async () => {
  const opening = setup(NONE);
  fake.ownChoice = true;
  fake.keyRun.mockResolvedValueOnce({
    _tag: "Success",
    value: { kind: "error", error: { code: "unreachable", message: "In English." } },
  });
  await using _screen = await opening;
  await companyButton().click();
  await expect
    .element(
      page.getByText(/^Your company gateway couldn’t be set up now, and nothing was changed/),
    )
    .toBeVisible();
  await companyButton().click();
  await expect.element(page.getByRole("alert")).not.toBeInTheDocument();
  expect(keysSent()).toEqual([{ action: "company" }, { action: "company" }]);
  // Where workspaces open is read again.
  await expect.poll(() => fake.refreshed.mock.calls.length).toBe(2);
  expect(fake.creditsRefreshed).toHaveBeenCalledTimes(2);
});

it("a key of the person's own is replaced by the company's only once they confirm it (core#2211)", async () => {
  const opening = setup({
    ...READ,
    credential: "key_file",
    gateway: "https://personal.example.com",
  });
  fake.ownChoice = true;
  const first = { origin: "https://personal.example.com", change: "cfg-1" };
  const later = { origin: "https://later.example.com", change: "cfg-2" };
  const held = (key: typeof first) => ({ _tag: "Success", value: { kind: "held", key } });
  fake.keyRun
    .mockResolvedValueOnce(held(first))
    .mockResolvedValueOnce(held(first))
    // Another key was saved in a terminal while the question stood.
    .mockResolvedValueOnce(held(later));
  await using _screen = await opening;
  await companyButton().click();
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText(/Your gateway at personal\.example\.com/)).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await companyButton().click();
  await dialog.getByRole("button", { name: "Replace key" }).click();
  await expect.element(dialog.getByText(/Your gateway at later\.example\.com/)).toBeVisible();
  await expect.element(dialog.getByText(/so nothing was replaced/)).toBeVisible();
  await dialog.getByRole("button", { name: "Replace key" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  // Each yes names the key that was on the screen.
  expect(keysSent()).toEqual([
    { action: "company" },
    { action: "company" },
    { action: "company", replace: first },
    { action: "company", replace: later },
  ]);
});

it("says when the gateway comes with the LibraOS account, whose key can still be replaced (core#2155)", async () => {
  const opening = setup({
    ...READ,
    provider: "gateway",
    credential: "account",
    gateway: "https://gateway.example.com",
  });
  fake.setUp = "here";
  await using _screen = await opening;
  await expect
    .element(
      page.getByText("Your company gateway at gateway.example.com, set by your LibraOS account."),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Remove key" }).click();
  expect(keysSent()).toEqual([{ action: "clear" }]);
  // Read again, as it is the account's no more.
  await expect.poll(() => fake.creditsRefreshed.mock.calls.length).toBe(1);
});
