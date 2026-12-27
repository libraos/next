import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  LibraosGatewayAccount,
  LibraosGatewayCredits,
  LibraosGatewayMemberCredits,
  LibraosGatewayOwnerCredits,
  LibraosGatewayPlans,
  LibraosPlanResets,
} from "@t3tools/contracts/libraosGateway";
import type { LibraosTeamAccount } from "@t3tools/contracts/libraosTeams";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  gateway: {
    environmentId: "env-1",
    data: { connected: true, refusal: null, account: null } as {
      connected: boolean;
      refusal: string | null;
      account: LibraosGatewayAccount | null;
      signInAgain?: boolean;
    } | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
    refresh: () => {},
  },
  start: vi.fn(),
  credits: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosGatewayCredits | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
    missingScope: false,
    refresh: vi.fn(),
  },
  plans: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosGatewayPlans | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
    refresh: vi.fn(),
  },
  buy: vi.fn((_usd: number) => Promise.resolve()),
  subscribe: vi.fn((_plan: string) => Promise.resolve()),
  setOverage: vi.fn((_on: boolean): Promise<"saved" | "unsupported" | "failed"> =>
    Promise.resolve("saved"),
  ),
  overageError: null as string | null,
  openPage: vi.fn((_url: string) => {}),
  // A Console without resets (404) reads as no data.
  resets: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosPlanResets | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
    refresh: vi.fn(),
  },
  applyReset: vi.fn((_id: string) => Promise.resolve("used" as const)),
  // Console's account in use; null from a Console without teams.
  team: null as LibraosTeamAccount | null,
}));

vi.mock("../../lib/libraosTeamsState", () => ({
  useLibraosTeamAccounts: () => ({
    accounts: state.team === null ? null : [state.team],
    current: state.team,
    isPending: false,
  }),
}));

vi.mock("../../lib/libraosGatewayState", async () => {
  const { useState } = await import("react");
  return {
    openLibraosSignInPage: state.openPage,
    useSetLibraosPlanOverage: () => {
      const [error, setError] = useState<string | null>(null);
      return {
        canChange: true,
        saving: false,
        error,
        set: async (on: boolean) => {
          setError(null);
          const outcome = await state.setOverage(on);
          if (outcome === "failed") setError(state.overageError);
          return outcome;
        },
      };
    },
    useLibraosGateway: () => state.gateway,
    useLibraosSignIn: () => ({ canChange: true, start: state.start }),
    useLibraosCredits: () => state.credits,
    useLibraosPlans: () => state.plans,
    useLibraosPlanResets: () => state.resets,
    useApplyLibraosPlanReset: () => ({
      canApply: true,
      apply: state.applyReset,
      applying: null,
      error: null,
    }),
    useBuyLibraosCredits: () => ({
      canBuy: true,
      buy: state.buy,
      buying: null,
      error: null,
      opened: null,
    }),
    useSubscribeLibraosPlan: () => ({
      canSubscribe: true,
      subscribe: state.subscribe,
      subscribing: null,
      error: null,
      opened: null,
    }),
  };
});

import { LibraosAccountCard } from "./LibraosAccountCard";

const environmentId = "env-1" as EnvironmentId;
const balance = (
  overrides: Partial<LibraosGatewayOwnerCredits> = {},
): LibraosGatewayOwnerCredits => ({
  availableUsd: 12.34,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20, 50],
  creditsUrl: "https://console.libraos.com/credits",
  plan: null,
  ...overrides,
});
const plansBody: LibraosGatewayPlans = {
  plans: [
    {
      id: "pro",
      name: "Pro",
      priceUsd: 20,
      interval: "month",
      summary: "For one person.",
      state: "available",
    },
  ],
  current: null,
  manageUrl: "https://console.libraos.com/plans",
};

const signedIn: LibraosGatewayAccount = { email: "ada@example.com", workspace: "Ada's Lab" };

function setup(
  connected: boolean,
  credits: LibraosGatewayCredits | null,
  plans: LibraosGatewayPlans | null = plansBody,
  refusal: string | null = null,
  account: LibraosGatewayAccount | null = null,
) {
  state.gateway = {
    ...state.gateway,
    data: { connected, refusal, account },
  };
  state.credits = {
    ...state.credits,
    connected,
    data: credits,
    error: null,
    isSuccess: true,
    missingScope: false,
  };
  state.plans = {
    ...state.plans,
    connected,
    data: connected ? plans : null,
    error: null,
    isSuccess: true,
  };
  state.buy.mockClear();
  state.subscribe.mockClear();
  state.setOverage.mockReset();
  state.setOverage.mockResolvedValue("saved");
  state.overageError = null;
  state.openPage.mockClear();
  state.start.mockClear();
  state.credits.refresh.mockClear();
  state.plans.refresh.mockClear();
  state.resets = { ...state.resets, connected, data: null, error: null };
  state.applyReset.mockClear();
  state.team = null;
}

it("shows the balance and plan on one line, with Buy credits and Plans opening their lists", async () => {
  setup(true, balance());
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("$12.34 available · No plan")).toBeVisible();
  // Nothing to buy or subscribe to is shown until its button is pressed.
  expect(screen.getByRole("button", { name: /Buy \$/ }).all()).toHaveLength(0);
  expect(screen.getByRole("button", { name: /^Subscribe/ }).all()).toHaveLength(0);

  await screen.getByRole("button", { name: "Buy credits" }).click();
  await page.getByRole("button", { name: "Buy $20" }).click();
  expect(state.buy).toHaveBeenCalledExactlyOnceWith(20);
  await userEvent.keyboard("{Escape}");

  await screen.getByRole("button", { name: "Plans" }).click();
  await page.getByRole("button", { name: "Subscribe to Pro" }).click();
  expect(state.subscribe).toHaveBeenCalledExactlyOnceWith("pro");
});

it("a link to the plans opens their list", async () => {
  setup(true, balance());
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByRole("button", { name: "Plans" })).toBeVisible();
  expect(page.getByRole("button", { name: "Subscribe to Pro" }).all()).toHaveLength(0);
  await screen.router?.navigate({ to: ".", hash: "libraos-plans" });
  await expect.element(page.getByRole("button", { name: "Subscribe to Pro" })).toBeVisible();
});

it("names the account's plan", async () => {
  setup(true, balance({ plan: { name: "Pro", overage: false } }));
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("$12.34 available · Plan: Pro")).toBeVisible();
});

const member = (usedPercent: number): LibraosGatewayMemberCredits => ({
  member: true,
  admin: { name: null, email: "owner@example.com" },
  plan: {
    name: "Team",
    memberLimit: { limitPercent: 25, usedPercent, resetsAt: "2027-01-01T00:00:00Z" },
  },
});

it("for a team member shows the plan and their own limit, not who pays, with no Buy credits or Plans", async () => {
  setup(true, member(40), null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(
      screen.getByText(
        "Plan: Team · Your limit: 25% of the monthly allowance, 40% used, resets Jan 1, 2027",
        { exact: true },
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(0);
  expect(screen.getByText(/\$|available|owner can raise|paid by/i).all()).toHaveLength(0);
});

it("tells a team member at their limit that the team's owner can raise it", async () => {
  setup(true, member(100), null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(
      screen.getByText(
        "Plan: Team · Your limit: 25% of the monthly allowance, 100% used, resets Jan 1, 2027 · Your team’s owner can raise your limit.",
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(0);
});

it("for a team member whose owner set no limit and whose team has no plan, adds no line", async () => {
  setup(true, { member: true, admin: { name: null, email: null }, plan: null }, null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByRole("heading", { name: "LibraOS" })).toBeVisible();
  expect(screen.getByRole("status").element().textContent).toBe("");
  expect(screen.getByText(/paid by/i).all()).toHaveLength(0);
  expect(screen.getByRole("button").all()).toHaveLength(0);
});

it("signed out, is one line and Sign in starts the sign-in", async () => {
  setup(false, null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText(/^One account for cloud workers/)).toBeVisible();
  await expect.element(screen.getByText(/pay as you go/)).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Sign in" }).click();
  expect(state.start).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Buy credits" }).all()).toHaveLength(0);
});

it("with a key the Gateway rejects, marks the Gateway route unavailable and offers Reconnect, not Buy credits", async () => {
  setup(true, balance(), plansBody, "Invalid API key");
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByText(/^LibraOS Gateway models are unavailable: the Gateway rejected/))
    .toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Reconnect" }))
    .toHaveAttribute("href", "/settings/providers?setupEndpoint=gateway");
  expect(screen.getByRole("button", { name: "Buy credits" }).all()).toHaveLength(0);
  expect(screen.getByText(/\d available/).all()).toHaveLength(0);
});

it("at zero says the credits are used up, with Buy credits", async () => {
  setup(true, balance({ availableUsd: 0 }));
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Credits used up. Buy credits to use LibraOS Gateway. · No plan"))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Buy credits" })).toBeVisible();
});

it("says what it is still reading, and offers Retry for a read that failed", async () => {
  setup(true, null, null);
  state.credits = { ...state.credits, isSuccess: false };
  state.plans = { ...state.plans, isSuccess: false };
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByText("Reading balance… · Reading plan…")).toBeVisible();
    expect(screen.getByText(/No plan/).all()).toHaveLength(0);
  }
  state.credits = { ...state.credits, error: "Couldn't reach LibraOS." };
  state.plans = { ...state.plans, error: "Couldn't reach LibraOS." };
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText(/Balance unavailable · Plan unavailable/)).toBeVisible();
  await screen.getByRole("button", { name: "Retry" }).click();
  expect(state.credits.refresh).toHaveBeenCalledOnce();
  expect(state.plans.refresh).toHaveBeenCalledOnce();
});

it("with a key without the budget scope, says in one line it can't read usage, with no Retry", async () => {
  setup(true, null, null, null, signedIn);
  state.credits = { ...state.credits, isSuccess: false, error: "refused", missingScope: true };
  state.plans = { ...state.plans, isSuccess: false, error: "refused" };
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(
      "This LibraOS key can't read usage. Sign out and sign in again, or connect a key that has the budget scope.",
    );
  expect(screen.getByRole("button", { name: "Retry" }).all()).toHaveLength(0);
  expect(screen.getByText(/Balance unavailable/).all()).toHaveLength(0);
});

it("is checking until the status is in, and the Plans popover says when none are on offer", async () => {
  setup(true, balance(), { ...plansBody, plans: [] });
  state.gateway = { ...state.gateway, data: null, isSuccess: false };
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByText("Checking connection…")).toBeVisible();
  }
  setup(true, balance(), { ...plansBody, plans: [] });
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await screen.getByRole("button", { name: "Plans" }).click();
  await expect.element(page.getByText("No plans on offer right now.")).toBeVisible();
});

it("names the account a sign-in connected, with its workspace when that is not the email", async () => {
  setup(true, balance(), plansBody, null, signedIn);
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect
      .element(screen.getByText("Signed in as ada@example.com · Ada's Lab", { exact: true }))
      .toBeVisible();
    await expect.element(screen.getByText("$12.34 available · No plan")).toBeVisible();
  }
  setup(true, balance(), plansBody, null, {
    email: "ada@example.com",
    workspace: "ADA@example.com",
  });
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Signed in as ada@example.com", { exact: true }))
    .toBeVisible();
});

it("names a team member's own account and whose team it is", async () => {
  setup(true, member(40), null, null, { email: "member@example.com", workspace: "Team" });
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect
      .element(
        screen.getByText("Signed in as member@example.com · member of owner@example.com’s team", {
          exact: true,
        }),
      )
      .toBeVisible();
  }
  setup(true, { member: true, admin: { name: null, email: null }, plan: null }, null, null, {
    email: "member@example.com",
    workspace: "",
  });
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Signed in as member@example.com · team member", { exact: true }))
    .toBeVisible();
});

it("with a pasted key, says it is connected with an API key and names no account", async () => {
  setup(true, balance(), plansBody, null, null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("Connected with an API key")).toBeVisible();
  expect(screen.getByText(/Signed in as|@/).all()).toHaveLength(0);
});

it("connected, gives no account-change guidance and no way to the connect screen", async () => {
  const accounts: [LibraosGatewayCredits, LibraosGatewayAccount | null][] = [
    [balance(), signedIn],
    [member(40), { email: "member@example.com", workspace: "Team" }],
    [balance(), null],
  ];
  for (const [credits, account] of accounts) {
    setup(true, credits, plansBody, null, account);
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByRole("status")).toBeVisible();
    expect(screen.getByText(/another account|disconnect|sign out|sign in/i).all()).toHaveLength(0);
    expect(
      screen
        .getByRole("link")
        .all()
        .filter((link) => link.element().getAttribute("href")?.includes("setupEndpoint")),
    ).toHaveLength(0);
  }
});

it("signed out, shows no account; a rejected Gateway key keeps the account signed in", async () => {
  setup(false, null, null, null, signedIn);
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(screen.getByText(/Signed in as|@|API key/).all()).toHaveLength(0);
  }
  setup(true, balance(), plansBody, "Invalid API key", signedIn);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText(/Gateway models are unavailable/)).toBeVisible();
  await expect.element(screen.getByText(/Signed in as/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Sign in" }).all()).toHaveLength(0);
});

const overageSwitch = () => page.getByRole("switch", { name: "Use credits after the plan limit" });
const overageUrl = "https://console.libraos.com/plans#overage";
const onPlan = (overage: boolean) =>
  balance({
    plan: { name: "Plus", overage },
    route: {
      setting: "local",
      eligible: true,
      reason: null,
      funding: "plan",
      availableNowPercent: 100,
      maxRunning: null,
      busy: false,
      upgradeUrl: null,
      creditsUrl: null,
      overageUrl,
    },
  });

it("on a plan, the owner turns credits after the plan limit on and off", async () => {
  setup(true, onPlan(false));
  {
    await using _screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(overageSwitch()).not.toBeChecked();
    await expect
      .element(
        page.getByText("When your plan’s limit is reached, keep going on your LibraOS credits."),
      )
      .toBeVisible();
    await overageSwitch().click();
    expect(state.setOverage).toHaveBeenCalledExactlyOnceWith(true);
    // Shown as made until the balance is read again with it.
    await expect.element(overageSwitch()).toBeChecked();
  }
  setup(true, onPlan(true));
  await using _screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(overageSwitch()).toBeChecked();
  await overageSwitch().click();
  expect(state.setOverage).toHaveBeenCalledExactlyOnceWith(false);
  await expect.element(overageSwitch()).not.toBeChecked();
});

it("shows Console's refusal beside the switch and leaves it as it was", async () => {
  setup(true, onPlan(false));
  state.setOverage.mockResolvedValue("failed");
  state.overageError = "Your plan has no setting to use credits after its limit.";
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await overageSwitch().click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Your plan has no setting to use credits after its limit.");
  await expect.element(overageSwitch()).not.toBeChecked();
});

it("with a Console that cannot change it from the app, opens Console's page for it", async () => {
  setup(true, onPlan(false));
  state.setOverage.mockResolvedValue("unsupported");
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await overageSwitch().click();
  await expect.element(screen.getByText(/Change it in LibraOS Console\./)).toBeVisible();
  expect(state.openPage).toHaveBeenCalledExactlyOnceWith(overageUrl);
  await expect
    .element(screen.getByRole("link", { name: "Open LibraOS Console" }))
    .toHaveAttribute("href", overageUrl);
  await expect.element(overageSwitch()).not.toBeChecked();
});

it("offers no switch without a plan, or to a team member", async () => {
  setup(true, balance());
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByText("$12.34 available · No plan")).toBeVisible();
    expect(screen.getByRole("switch").all()).toHaveLength(0);
  }
  setup(true, member(40), null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText(/Plan: Team/)).toBeVisible();
  expect(screen.getByRole("switch").all()).toHaveLength(0);
});

const grants: LibraosPlanResets["available"] = [
  { id: "rg_1", kind: "full", expiresAt: "2099-12-27T12:00:00Z" },
  { id: "rg_2", kind: "five_hour", expiresAt: "2099-12-30T12:00:00Z" },
];

it("tells a team member how many resets the team has and whom to ask, with no Use reset", async () => {
  setup(true, member(40), null);
  state.resets = { ...state.resets, data: { canUse: false, available: grants, history: [] } };
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Your team has 2 resets. Ask the team’s owner to use one."))
    .toBeVisible();
  await expect.element(screen.getByText("5-hour reset")).toBeVisible();
  expect(screen.getByRole("button", { name: "Use reset" }).all()).toHaveLength(0);
});

it("tells an owner on a plan with no resets that one shows up here once granted", async () => {
  setup(true, balance({ plan: { name: "Pro", overage: false } }));
  state.resets = { ...state.resets, data: { canUse: true, available: [], history: [] } };
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByRole("heading", { name: "Usage limit resets" })).toBeVisible();
  await expect
    .element(
      screen.getByText(
        "No resets right now. When you get one, it shows up here with its expiry date.",
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Use reset" }).all()).toHaveLength(0);
});

it("shows no resets from a Console without them, or for an account with no plan and no grants", async () => {
  setup(true, balance({ plan: { name: "Pro", overage: false } }));
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByText("$12.34 available · Plan: Pro")).toBeVisible();
    expect(screen.getByText("Usage limit resets").query()).toBeNull();
  }
  setup(true, balance());
  state.resets = { ...state.resets, data: { canUse: true, available: [], history: [] } };
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("$12.34 available · No plan")).toBeVisible();
  expect(screen.getByText("Usage limit resets").query()).toBeNull();
});

it.each([
  ["an owner", balance({ plan: null })],
  ["a member", { ...member(40), plan: null }],
])(
  "for %s whose team is on its company gateway, says Cloud's line instead of the plan: no Buy credits, Plans, switch or resets",
  async (_who, credits) => {
    const gateway = {
      url: "https://gateway.example.com",
      message: "Model use for your team is on your company gateway: https://gateway.example.com",
    };
    setup(true, { ...credits, gateway });
    state.resets = { ...state.resets, data: { canUse: true, available: grants, history: [] } };
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect
      .element(screen.getByRole("status"))
      .toHaveTextContent(
        "Model use for your team is on your company gateway: https://gateway.example.com",
      );
    await expect
      .element(screen.getByRole("link", { name: "https://gateway.example.com" }))
      .toHaveAttribute("href", "https://gateway.example.com");
    expect(screen.getByRole("button").all()).toHaveLength(0);
    expect(screen.getByRole("switch").all()).toHaveLength(0);
    expect(screen.getByText(/available|Usage limit resets|used up/).all()).toHaveLength(0);
  },
);

it("shows the plan as a Team's where Console counts the company gateway's use", async () => {
  const gateway = {
    url: "https://gateway.example.com",
    message: "Model use for your team is on your company gateway: https://gateway.example.com",
    usageCounted: true as const,
  };
  const enterprise = { name: "Enterprise", overage: false };
  setup(true, { ...balance({ plan: enterprise }), gateway });
  state.resets = { ...state.resets, data: { canUse: true, available: grants, history: [] } };
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByText("$12.34 available · Plan: Enterprise")).toBeVisible();
    await expect.element(screen.getByText("Usage limit resets")).toBeVisible();
    await expect.element(screen.getByRole("switch")).toBeVisible();
    expect(screen.getByText(/company gateway/).all()).toHaveLength(0);
  }
  const limited = member(100);
  setup(true, { ...limited, plan: { ...limited.plan!, name: "Enterprise" }, gateway });
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(
      screen.getByText(
        "Plan: Enterprise · Your limit: 25% of the monthly allowance, 100% used, resets Jan 1, 2027 · Your team’s owner can raise your limit.",
      ),
    )
    .toBeVisible();
  expect(screen.getByText(/company gateway/).all()).toHaveLength(0);
});

it("for a Viewer says whose team they view and that it uses no models: no limit, no resets", async () => {
  setup(true, member(40), null, null, { email: "vi@example.com", workspace: "Viewed team" });
  state.team = {
    accountId: "acc_view",
    name: "Viewed team",
    role: "viewer",
    group: "viewer",
    billingOnly: false,
    canUseModels: false,
    plan: "Team",
    status: "ok",
    current: true,
  };
  state.resets = { ...state.resets, data: { canUse: false, available: grants, history: [] } };
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(
      screen.getByText("Signed in as vi@example.com · Viewer of Viewed team", { exact: true }),
    )
    .toBeVisible();
  await expect
    .element(
      screen.getByText("Plan: Team · This account doesn't use LibraOS models", { exact: true }),
    )
    .toBeVisible();
  expect(screen.getByText(/member of|Your limit|Usage limit resets/).all()).toHaveLength(0);
  expect(screen.getByRole("button").all()).toHaveLength(0);
});

it("asks an Enterprise sign-in without a device proof to sign in again, and starts the sign-in", async () => {
  setup(true, balance({ plan: { name: "Enterprise", overage: false } }), plansBody, null, signedIn);
  state.gateway = { ...state.gateway, data: { ...state.gateway.data!, signInAgain: true } };
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect
      .element(
        screen.getByText("Sign in to LibraOS again to keep your plan's rate in LibraOS agents."),
      )
      .toBeVisible();
    await screen.getByRole("button", { name: "Sign in again" }).click();
    expect(state.start).toHaveBeenCalledOnce();
  }

  // A Viewer uses no models, so there is no rate to keep.
  state.team = {
    accountId: "acc_view",
    name: "Viewed team",
    role: "viewer",
    group: "viewer",
    billingOnly: false,
    canUseModels: false,
    plan: "Team",
    status: "ok",
    current: true,
  };
  await using viewer = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(viewer.getByText(/This account doesn't use LibraOS models/)).toBeVisible();
  expect(viewer.getByRole("button", { name: "Sign in again" }).all()).toHaveLength(0);
});
