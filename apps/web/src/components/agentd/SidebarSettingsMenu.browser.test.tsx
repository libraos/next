import type {
  LibraosGatewayAccount,
  LibraosGatewayCredits,
  LibraosGatewayPlans,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { Sidebar, SidebarFooter, SidebarMenu, SidebarProvider } from "../ui/sidebar";
import { TooltipProvider } from "../ui/tooltip";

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

import { SidebarSettingsMenu } from "./SidebarSettingsMenu";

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

function Footer() {
  return (
    <TooltipProvider>
      <SidebarProvider defaultOpen>
        <Sidebar collapsible="icon">
          <SidebarFooter>
            <SidebarMenu>
              <SidebarSettingsMenu />
            </SidebarMenu>
          </SidebarFooter>
        </Sidebar>
      </SidebarProvider>
    </TooltipProvider>
  );
}

const settings = () => page.getByRole("button", { name: "Settings" });

it("signed in as an owner, one menu holds Settings, the account, billing and Sign out", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, ownerCredits);
  await using screen = await render(<Footer />);
  // The account has no row of its own beside the button.
  expect(page.getByText("ada@example.com").all()).toHaveLength(0);

  await settings().click();
  const menu = page.getByRole("menu");
  await expect.element(menu.getByText("ada@example.com", { exact: true })).toBeVisible();
  await expect.element(menu.getByText("Ada's Lab · Owner · Plus", { exact: true })).toBeVisible();

  await page.getByRole("menuitem", { name: "Plans & billing" }).click();
  expect(state.openPage).toHaveBeenCalledExactlyOnceWith("https://console.libraos.com/plans");

  await settings().click();
  await page.getByRole("menuitem", { name: "Account & credits" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");

  await settings().click();
  await page.getByRole("menuitem", { name: "Sign out…" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.search).toMatchObject({ setupEndpoint: "gateway" });

  await settings().click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings");
});

it("signed in as a team member, says who pays and offers no billing", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "mo@example.com", workspace: "Boss Co" }, memberCredits, null);
  await using _screen = await render(<Footer />);
  await settings().click();
  await expect
    .element(
      page
        .getByRole("menu")
        .getByText("Boss Co · Member · Team · paid by boss@example.com", { exact: true }),
    )
    .toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Account & credits" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: "Plans & billing" }).all()).toHaveLength(0);
});

it("names no role and offers no billing until the balance says whose key it is", async () => {
  await page.viewport(1280, 800);
  signIn({ email: "ada@example.com", workspace: "Ada's Lab" }, null, null);
  state.credits = { data: null, error: null, isSuccess: false };
  await using _screen = await render(<Footer />);
  await settings().click();
  await expect
    .element(page.getByRole("menu").getByText("ada@example.com", { exact: true }))
    .toBeVisible();
  expect(page.getByText(/Owner|Member/).all()).toHaveLength(0);
  expect(page.getByRole("menuitem", { name: "Plans & billing" }).all()).toHaveLength(0);
});

it("signed out, shows a Sign in button where the account's name would be", async () => {
  await page.viewport(1280, 800);
  signOut();
  await using screen = await render(<Footer />);
  await settings().click();
  await expect.element(page.getByRole("menuitem", { name: "Settings" })).toBeVisible();
  expect(page.getByRole("menuitem", { name: /Sign out/ }).all()).toHaveLength(0);
  expect(page.getByText(/@/).all()).toHaveLength(0);
  await page.getByRole("button", { name: "Sign in to LibraOS" }).click();
  expect(screen.router?.state.location.pathname).toBe("/settings/providers");
  expect(screen.router?.state.location.hash).toBe("libraos-credits");
});

it("opens Settings directly while the account is unread or no environment can read it", async () => {
  await page.viewport(1280, 800);
  state.gateway = { environmentId: "env-1", data: null, error: null };
  await using screen = await render(<Footer />);
  await settings().click();
  expect(page.getByRole("menu").all()).toHaveLength(0);
  expect(screen.router?.state.location.pathname).toBe("/settings");
});
