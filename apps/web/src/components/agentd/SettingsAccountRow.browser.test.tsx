import type {
  LibraosGatewayAccount,
  LibraosGatewayCredits,
  LibraosGatewayPlans,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  gateway: {
    environmentId: "env-1" as string | null,
    data: null as {
      connected: boolean;
      refusal: string | null;
      account: LibraosGatewayAccount | null;
    } | null,
    error: null as string | null,
  },
  credits: { data: null as LibraosGatewayCredits | null, error: null, isSuccess: true },
  plans: { data: null as LibraosGatewayPlans | null, error: null, isSuccess: true },
  openPage: vi.fn((_url: string) => {}),
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  openLibraosSignInPage: state.openPage,
  useLibraosGateway: () => state.gateway,
  useLibraosCredits: () => state.credits,
  useLibraosPlans: () => state.plans,
}));

import { SettingsAccountRow } from "./SettingsAccountRow";

const ownerCredits: LibraosGatewayCredits = {
  availableUsd: 12.34,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20, 50],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Plus", overage: false },
};
const memberCredits: LibraosGatewayCredits = {
  member: true,
  admin: { name: null, email: "boss@example.com" },
  plan: { name: "Team", memberLimit: null },
};
const plansBody: LibraosGatewayPlans = {
  plans: [],
  current: null,
  manageUrl: "https://console.libraos.com/plans",
};

function signIn(
  account: LibraosGatewayAccount | null,
  credits: LibraosGatewayCredits | null,
  plans: LibraosGatewayPlans | null = plansBody,
) {
  state.gateway = {
    environmentId: "env-1",
    data: { connected: true, refusal: null, account },
    error: null,
  };
  state.credits = { data: credits, error: null, isSuccess: true };
  state.plans = { data: plans, error: null, isSuccess: true };
  state.openPage.mockClear();
}

function signOut() {
  state.gateway = {
    environmentId: "env-1",
    data: { connected: false, refusal: null, account: null },
    error: null,
  };
  state.credits = { data: null, error: null, isSuccess: true };
  state.plans = { data: null, error: null, isSuccess: true };
}

const row = (name: string | RegExp) => page.getByRole("button", { name });

it("signed in as an owner, names the account and its menu leads to credits, billing and signing out", async () => {
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, ownerCredits);
  await using screen = await render(<SettingsAccountRow />);
  const trigger = row("LibraOS account: ada@example.com");
  await expect.element(trigger.getByText("ada@example.com", { exact: true })).toBeVisible();
  await expect.element(trigger.getByText("Plus", { exact: true })).toBeVisible();

  await trigger.click();
  await expect
    .element(page.getByRole("menu").getByText("Ada's Lab · Owner", { exact: true }))
    .toBeVisible();
  await page.getByRole("menuitem", { name: "Plans & billing" }).click();
  expect(state.openPage).toHaveBeenCalledExactlyOnceWith("https://console.libraos.com/plans");

  await trigger.click();
  await page.getByRole("menuitem", { name: "Account & credits" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");

  await trigger.click();
  await page.getByRole("menuitem", { name: "Sign out…" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.search).toMatchObject({ setupEndpoint: "gateway" });
});

it("signed in as a team member, says who pays and offers no billing", async () => {
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, memberCredits, null);
  await using _screen = await render(<SettingsAccountRow />);
  const trigger = row("LibraOS account: mo@example.com");
  await expect
    .element(trigger.getByText("Team · paid by boss@example.com", { exact: true }))
    .toBeVisible();
  await trigger.click();
  await expect
    .element(page.getByRole("menu").getByText("Boss Co · Member", { exact: true }))
    .toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Sign out…" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Plans & billing" }).all()).toHaveLength(0);
});

it("names no role and offers no billing until the balance says whose key it is", async () => {
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, null, null);
  state.credits = { data: null, error: null, isSuccess: false };
  await using _screen = await render(<SettingsAccountRow />);
  await row("LibraOS account: ada@example.com").click();
  await expect
    .element(page.getByRole("menu").getByText("Ada's Lab", { exact: true }))
    .toBeVisible();
  expect(page.getByText(/Owner|Member/).all()).toHaveLength(0);
  expect(page.getByRole("menuitem", { name: "Plans & billing" }).all()).toHaveLength(0);
});

it("signed out, a Sign in button stands where the account's name would be", async () => {
  signOut();
  await using screen = await render(<SettingsAccountRow />);
  expect(page.getByText(/@/).all()).toHaveLength(0);
  await row("Sign in to LibraOS").click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");
});

it("shows nothing while the status is unread or no environment can read it", async () => {
  state.gateway = { environmentId: "env-1", data: null, error: null };
  {
    await using screen = await render(<SettingsAccountRow />);
    expect(screen.getByRole("button").all()).toHaveLength(0);
  }
  state.gateway = { environmentId: null, data: null, error: null };
  await using screen = await render(<SettingsAccountRow />);
  expect(screen.getByRole("button").all()).toHaveLength(0);
});
