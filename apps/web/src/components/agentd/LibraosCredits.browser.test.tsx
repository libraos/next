import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  LibraosGatewayCredits,
  LibraosGatewayOwnerCredits,
} from "@t3tools/contracts/libraosGateway";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  credits: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosGatewayCredits | null,
    error: null as string | null,
    isPending: false,
    missingScope: false,
    dataUpdatedAt: 0,
    refresh: () => {},
  },
  buying: {
    canBuy: true,
    buy: (_usd: number) => Promise.resolve(),
    buying: null as number | null,
    error: null as string | null,
    opened: null as string | null,
  },
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  useLibraosCredits: () => state.credits,
  useBuyLibraosCredits: () => state.buying,
  useGatewayEnvironment: () => null,
  useLibraosGateway: () => ({ environmentId: null, data: null }),
}));

import { LibraosCreditsPanel, LibraosCreditsUsageRow } from "./LibraosCredits";
import { LibraosPlanAllowance } from "./LibraosPlanAllowance";
import { useLibraosLimitAccount } from "./useLibraosLimitAccount";

const environmentId = "env-1" as EnvironmentId;
const balance = (
  overrides: Partial<LibraosGatewayOwnerCredits> = {},
): LibraosGatewayOwnerCredits => ({
  availableUsd: 12.34,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20, 50],
  creditsUrl: "https://console.libraos.com/credits?ws=acme",
  plan: null,
  ...overrides,
});

function setup(credits: Partial<typeof state.credits>, buying: Partial<typeof state.buying> = {}) {
  const buy = vi.fn((_usd: number) => Promise.resolve());
  state.credits = {
    ...state.credits,
    data: null,
    error: null,
    isPending: false,
    missingScope: false,
    ...credits,
  };
  state.buying = { canBuy: true, buy, buying: null, error: null, opened: null, ...buying };
  return buy;
}

it("shows a team member the plan and their own limit, not who pays, with nothing to buy and no billing link", async () => {
  setup({
    data: {
      member: true,
      admin: { name: "Ada", email: "owner@example.com" },
      plan: {
        name: "Team",
        memberLimit: { limitPercent: 25, usedPercent: 100, resetsAt: "2027-01-01T00:00:00Z" },
      },
    },
  });
  await using screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect.element(page.getByText("Plan: Team")).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/paid by|owner@example\.com/i);
  await expect
    .element(
      page.getByText("Your limit: 25% of the monthly allowance, 100% used, resets Jan 1, 2027"),
    )
    .toBeVisible();
  await expect.element(page.getByText("Your team’s owner can raise your limit.")).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/\$/);
  expect(page.getByRole("button").all()).toHaveLength(0);
  expect(page.getByRole("link").all()).toHaveLength(0);
});

it("with no balance from Console shows only a Buy credits link, and no error", async () => {
  setup({ data: null });
  await using screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  const link = page.getByRole("link", { name: "Buy credits" });
  await expect.element(link).toHaveAttribute("href", "https://console.libraos.com/credits");
  expect(screen.container.textContent).toBe("Buy credits");
});

it("shows the balance, held credit and Console's amounts, and buys the one chosen", async () => {
  const buy = setup({ data: balance({ heldUsd: 0.5 }) });
  await using _screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect
    .element(page.getByText("$12.34 available, $0.50 held by running work"))
    .toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Manage billing" }))
    .toHaveAttribute("href", "https://console.libraos.com/credits?ws=acme");
  await expect.element(page.getByText(/almost used up/)).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Buy $20" }).click();
  expect(buy).toHaveBeenCalledExactlyOnceWith(20);
});

it("warns when an enforced balance is almost used up", async () => {
  setup({ data: balance({ availableUsd: 1.5 }) });
  await using _screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect.element(page.getByText("$1.50 available")).toBeVisible();
  await expect.element(page.getByText(/almost used up/)).toBeVisible();
});

it("says where to finish paying once the checkout is open", async () => {
  const url = "https://checkout.stripe.com/c/pay/cs_test_123";
  setup({ data: balance() }, { opened: url });
  await using _screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect
    .element(
      page.getByText(/Finish paying in your browser; the balance updates when you come back/),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open the checkout page" }))
    .toHaveAttribute("href", url);
});

it("shows a refused checkout with the Credits page beside it", async () => {
  setup(
    { data: balance() },
    { error: "LibraOS could not start a checkout: Stripe did not answer." },
  );
  await using _screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect
    .element(page.getByText(/could not start a checkout: Stripe did not answer/))
    .toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Buy on the Credits page" }))
    .toHaveAttribute("href", "https://console.libraos.com/credits?ws=acme");
});

it("cannot buy without permission to change this environment", async () => {
  setup({ data: balance() }, { canBuy: false });
  await using _screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect.element(page.getByRole("button", { name: "Buy $10" })).toBeDisabled();
});

it("on Usage, a key without the budget scope says in one line it can't read usage", async () => {
  setup({ error: "LibraOS could not read the balance (HTTP 403).", missingScope: true });
  await using screen = await render(<LibraosCreditsUsageRow />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(
      "This LibraOS key can't read usage. Sign out and sign in again, or connect a key that has the budget scope.",
    );
  expect(screen.getByText(/HTTP 403/).all()).toHaveLength(0);
});

it.each([
  ["owner", balance({ amountsUsd: [10, 20] })],
  ["member", { member: true as const, admin: { name: null, email: null }, plan: null }],
])(
  "on Usage, a team on its company gateway (%s) sees Cloud's line, not bars or credits to buy",
  async (_who, credits) => {
    const gateway = {
      url: "https://gateway.example.com",
      message: "Model use for your team is on your company gateway: https://gateway.example.com",
    };
    setup({ data: { ...credits, gateway } });
    await using screen = await render(<LibraosCreditsUsageRow />);
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(
        "Model use for your team is on your company gateway: https://gateway.example.com",
      );
    await expect
      .element(screen.getByRole("link", { name: "https://gateway.example.com" }))
      .toHaveAttribute("href", "https://gateway.example.com");
    expect(screen.getByRole("button", { name: "Buy credits" }).all()).toHaveLength(0);
    expect(screen.getByText(/available/).all()).toHaveLength(0);
  },
);

function PlanBars() {
  const account = useLibraosLimitAccount(() => "This computer");
  if (account?.libraosAllowance === undefined) return <p>No bars</p>;
  return (
    <>
      <p>{account.plan}</p>
      <LibraosPlanAllowance allowance={account.libraosAllowance} now={0} />
    </>
  );
}

it("on Usage, a company gateway's use shows as a Team's bars and resets once Console counts it", async () => {
  const resetsAt = "2027-01-01T00:00:00Z";
  const usage = {
    usedPercent: 10,
    resetsAt,
    windows: [
      { name: "5h" as const, usedPercent: 40, reservedPercent: null, resetsAt },
      { name: "7d" as const, usedPercent: 25, reservedPercent: null, resetsAt },
      { name: "month" as const, usedPercent: 10, reservedPercent: null, resetsAt },
    ],
  };
  const plan = { name: "Enterprise", overage: false, usage };
  const gateway = { url: null, message: "On your company gateway." };
  const counted = { ...gateway, usageCounted: true as const };
  setup({ data: { ...balance({ plan }), gateway: counted } });
  {
    await using screen = await render(<PlanBars />);
    await expect.element(screen.getByText("Enterprise")).toBeVisible();
    for (const text of ["5-hour", "40% used", "Weekly", "25% used", "Monthly", "10% used"])
      await expect.element(screen.getByText(text, { exact: true })).toBeVisible();
    expect(screen.getByText(/^Resets /).all()).toHaveLength(3);
  }
  const memberLimit = { limitPercent: 30, usedPercent: 50, resetsAt };
  const member = {
    member: true as const,
    admin: { name: null, email: null },
    plan: { name: "Enterprise", memberLimit, usage },
  };
  setup({ data: { ...member, gateway: counted } });
  {
    await using screen = await render(<PlanBars />);
    await expect.element(screen.getByText("Your limit")).toBeVisible();
    await expect.element(screen.getByText("50% used")).toBeVisible();
    expect(screen.getByText(/^Resets /).all()).toHaveLength(1);
  }
  setup({ data: { ...member, gateway } });
  await using screen = await render(<PlanBars />);
  await expect.element(screen.getByText("No bars")).toBeVisible();
});

it("on Usage, a company gateway whose use counts on the plan leaves the row as a Team's", async () => {
  const gateway = { url: null, message: "On your company gateway.", usageCounted: true as const };
  const memberLimit = { limitPercent: 25, usedPercent: 40, resetsAt: null };
  const plan = { name: "Enterprise", memberLimit };
  setup({ data: { member: true, admin: { name: null, email: null }, plan, gateway } });
  {
    await using screen = await render(<LibraosCreditsUsageRow />);
    await expect
      .element(screen.getByText("Your limit: 25% of the monthly allowance, 40% used"))
      .toBeVisible();
  }
  setup({ data: { ...balance({ plan: { name: "Enterprise", overage: false } }), gateway } });
  await using screen = await render(<LibraosCreditsUsageRow />);
  await expect.element(screen.getByText("$12.34 available")).toBeVisible();
  expect(screen.getByText(/company gateway/).all()).toHaveLength(0);
});

it("in the credits panel, a team on its company gateway is offered no amounts", async () => {
  setup({
    data: {
      ...balance(),
      gateway: { url: null, message: "Model use for your team is on your company gateway." },
    },
  });
  await using screen = await render(<LibraosCreditsPanel environmentId={environmentId} />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Model use for your team is on your company gateway.");
  expect(screen.getByRole("button", { name: "Buy $10" }).all()).toHaveLength(0);
  expect(screen.getByRole("link", { name: "Manage billing" }).all()).toHaveLength(0);
});
