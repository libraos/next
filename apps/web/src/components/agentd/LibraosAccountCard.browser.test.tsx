import type {
  EnvironmentId,
  LibraosGatewayAccount,
  LibraosGatewayCredits,
  LibraosGatewayOwnerCredits,
  LibraosGatewayPlans,
  LibraosGatewaySignIn,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { toastManager } from "../ui/toast";

const state = vi.hoisted(() => ({
  gateway: {
    environmentId: "env-1",
    data: { connected: true, refusal: null, account: null, signIn: null, notice: null } as {
      connected: boolean;
      refusal: string | null;
      account: LibraosGatewayAccount | null;
      signIn: LibraosGatewaySignIn | null;
      notice: string | null;
      switchAccount?: boolean;
    } | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
    refresh: () => {},
  },
  start: vi.fn(),
  calls: [] as string[],
  disconnect: vi.fn(),
  signInStart: vi.fn(),
  signInWait: vi.fn(),
  signInCancel: vi.fn(),
  openPage: vi.fn((_url: string) => {}),
  credits: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosGatewayCredits | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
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
    useLibraosGatewayCommands: () => ({
      canChange: true,
      disconnect: state.disconnect,
      signInStart: state.signInStart,
      signInWait: state.signInWait,
      signInCancel: state.signInCancel,
    }),
    useLibraosCredits: () => state.credits,
    useLibraosPlans: () => state.plans,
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

const settled = (name: string, value: unknown = {}) =>
  vi.fn(async () => {
    state.calls.push(name);
    return { _tag: "Success", value };
  });

const revokeSignIn: LibraosGatewaySignIn = {
  purpose: "revoke",
  userCode: "WXYZ-1234",
  verificationUri: "https://console.libraos.com/device",
  verificationUriComplete: "https://console.libraos.com/device?code=WXYZ-1234",
  expiresAt: 1_900_000_000_000,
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
    data: { connected, refusal, account, signIn: null, notice: null, switchAccount: true },
  };
  state.credits = { ...state.credits, connected, data: credits, error: null, isSuccess: true };
  state.plans = {
    ...state.plans,
    connected,
    data: connected ? plans : null,
    error: null,
    isSuccess: true,
  };
  state.buy.mockClear();
  state.subscribe.mockClear();
  state.calls = [];
  state.start = vi.fn(async () => {
    state.calls.push("signIn.start");
  });
  state.disconnect = settled("disconnect");
  state.signInStart = settled("signInStart", revokeSignIn);
  state.signInWait = settled("signInWait", { connected: false, notice: null });
  state.signInCancel = settled("signInCancel");
  state.setOverage.mockReset();
  state.setOverage.mockResolvedValue("saved");
  state.overageError = null;
  state.openPage.mockClear();
  state.credits.refresh.mockClear();
  state.plans.refresh.mockClear();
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

it("names the account's plan", async () => {
  setup(true, balance({ plan: { name: "Pro", overage: false } }));
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("$12.34 available · Plan: Pro")).toBeVisible();
});

const member = (usedPercent: number): LibraosGatewayCredits => ({
  member: true,
  admin: { name: null, email: "owner@example.com" },
  plan: {
    name: "Team",
    memberLimit: { limitPercent: 25, usedPercent, resetsAt: "2027-01-01T00:00:00Z" },
  },
});

it("for a team member shows who pays, the plan and their own limit, with no Buy credits or Plans", async () => {
  setup(true, member(40), null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(
      screen.getByText(
        "Paid by your team (owner: owner@example.com) · Plan: Team · Your limit: 25% of the monthly allowance, 40% used, resets Jan 1, 2027",
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(1);
  await expect.element(screen.getByRole("button", { name: "Switch account" })).toBeVisible();
  expect(screen.getByText(/\$|available|owner can raise/).all()).toHaveLength(0);
});

it("tells a team member at their limit that the team's owner can raise it", async () => {
  setup(true, member(100), null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(
      screen.getByText(
        "Paid by your team (owner: owner@example.com) · Plan: Team · Your limit: 25% of the monthly allowance, 100% used, resets Jan 1, 2027 · Your team’s owner can raise your limit.",
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(1);
});

it("for a team member whose owner set no limit and whose team has no plan, says only who pays", async () => {
  setup(true, { member: true, admin: { name: null, email: null }, plan: null }, null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("Paid by your team", { exact: true })).toBeVisible();
  expect(screen.getByRole("button").all()).toHaveLength(1);
});

it("signed out, is one line and Sign in starts the sign-in", async () => {
  setup(false, null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByText("Use models through LibraOS Gateway, pay as you go."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Sign in" }).click();
  expect(state.start).toHaveBeenCalledOnce();
  expect(screen.getByRole("button", { name: "Buy credits" }).all()).toHaveLength(0);
});

it("with a key the Gateway rejects, says so and offers Reconnect, not Buy credits", async () => {
  setup(true, balance(), plansBody, "Invalid API key");
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("LibraOS Gateway rejected this key")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Reconnect" }))
    .toHaveAttribute("href", "/settings/providers?setupEndpoint=gateway");
  expect(screen.getByRole("button", { name: "Buy credits" }).all()).toHaveLength(0);
  expect(screen.getByText(/available/).all()).toHaveLength(0);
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
    await expect.element(screen.getByRole("button", { name: "Switch account" })).toBeEnabled();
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

it("signed out or with a rejected key, shows no account and no Switch account", async () => {
  setup(false, null, null, null, signedIn);
  {
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByRole("button", { name: "Sign in" })).toBeVisible();
    expect(screen.getByText(/Signed in as|@|API key/).all()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Switch account" }).all()).toHaveLength(0);
  }
  setup(true, balance(), plansBody, "Invalid API key", signedIn);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect.element(screen.getByText("LibraOS Gateway rejected this key")).toBeVisible();
  expect(screen.getByText(/Signed in as|@/).all()).toHaveLength(0);
  expect(screen.getByRole("button", { name: "Switch account" }).all()).toHaveLength(0);
});

// A host before Switch account (0.6.3) runs its own disconnect, which deletes Pi's directory with
// the sessions the Pi · LibraOS threads resume from.
it("offers no Switch account on a host whose disconnect would delete Pi's sessions", async () => {
  for (const account of [signedIn, null]) {
    setup(true, balance(), plansBody, null, account);
    const { switchAccount: _supported, ...legacy } = state.gateway.data!;
    state.gateway = { ...state.gateway, data: legacy };
    await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
    await expect.element(screen.getByRole("button", { name: "Buy credits" })).toBeVisible();
    await expect
      .element(
        screen.getByText(account ? /Signed in as ada@example.com/ : "Connected with an API key"),
      )
      .toBeVisible();
    expect(screen.getByRole("button", { name: "Switch account" }).all()).toHaveLength(0);
  }
});

it("Switch account asks first, and Cancel leaves the key connected", async () => {
  setup(true, balance(), plansBody, null, signedIn);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await screen.getByRole("button", { name: "Switch account" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText("Switch LibraOS account?")).toBeVisible();
  await expect
    .element(dialog.getByText(/uses the account signed in to LibraOS Console in that browser/))
    .toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(state.calls).toEqual([]);
});

it("Switch account revokes this computer's key in LibraOS, then starts a new sign-in", async () => {
  setup(true, balance(), plansBody, null, signedIn);
  state.signInWait = settled("signInWait", {
    connected: false,
    notice: "The key was revoked in LibraOS.",
  });
  using toast = vi.spyOn(toastManager, "add");
  // The web build opens the sign-in tab during the click; a blocked popup answers null.
  using _open = vi.spyOn(window, "open").mockReturnValue(null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await screen.getByRole("button", { name: "Switch account" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Switch account" }).click();
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce());
  expect(state.calls).toEqual(["signInStart", "signInWait", "signIn.start"]);
  // Switching: the sign-in after it gives the Gateway agents back the settings made on them.
  expect(state.signInStart).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { purpose: "revoke", switching: true },
  });
  expect(state.disconnect).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledExactlyOnceWith({
    type: "info",
    title: "The key was revoked in LibraOS.",
  });
});

it("Switch account with a pasted key removes it here, then starts a new sign-in", async () => {
  setup(true, balance(), plansBody, null, null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await screen.getByRole("button", { name: "Switch account" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect.element(dialog.getByText(/The API key is removed from this computer/)).toBeVisible();
  await dialog.getByRole("button", { name: "Switch account" }).click();
  await vi.waitFor(() => expect(state.start).toHaveBeenCalledOnce());
  expect(state.calls).toEqual(["disconnect", "signIn.start"]);
  expect(state.disconnect).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { switching: true },
  });
  expect(state.signInStart).not.toHaveBeenCalled();
});

it("does not sign in again when the revoke is cancelled, and says why", async () => {
  setup(true, balance(), plansBody, null, signedIn);
  state.signInWait = vi.fn(async () => {
    state.calls.push("signInWait");
    return {
      _tag: "Failure",
      cause: Cause.fail(new Error("Cancelled. The key is still connected.")),
    };
  });
  using _open = vi.spyOn(window, "open").mockReturnValue(null);
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await screen.getByRole("button", { name: "Switch account" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Switch account" }).click();
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Cancelled. The key is still connected.");
  expect(state.calls).toEqual(["signInStart", "signInWait"]);
  expect(state.start).not.toHaveBeenCalled();
});

it("while the revoke waits for approval, shows its code with Continue in browser and Cancel", async () => {
  setup(true, balance(), plansBody, null, signedIn);
  state.gateway = {
    ...state.gateway,
    data: { connected: true, refusal: null, account: signedIn, signIn: revokeSignIn, notice: null },
  };
  // Never answers: the revoke is still waiting.
  state.signInWait = vi.fn(() => new Promise(() => {}));
  await using screen = await render(<LibraosAccountCard environmentId={environmentId} />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent(
      "To revoke the key in LibraOS, sign in in your browser and click Approve. Check that the page shows WXYZ-1234.",
    );
  await expect
    .element(screen.getByText("Signed in as ada@example.com · Ada's Lab", { exact: true }))
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Buy credits" }).all()).toHaveLength(0);
  await screen.getByRole("button", { name: "Continue in browser" }).click();
  expect(state.openPage).toHaveBeenCalledExactlyOnceWith(revokeSignIn.verificationUriComplete);
  await screen.getByRole("button", { name: "Cancel" }).click();
  expect(state.signInCancel).toHaveBeenCalledOnce();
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
  await expect.element(screen.getByText(/Paid by your team/)).toBeVisible();
  expect(screen.getByRole("switch").all()).toHaveLength(0);
});
