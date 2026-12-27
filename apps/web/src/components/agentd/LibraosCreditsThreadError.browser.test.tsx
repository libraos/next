import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  LibraosGatewayCredits,
  LibraosGatewayOwnerCredits,
  LibraosGatewayPlans,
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
    refresh: () => {},
  },
  plans: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosGatewayPlans | null,
    error: null as string | null,
    isPending: false,
    refresh: () => {},
  },
  /** What Console answers PATCH plan_overage, as the hook reports it. */
  setOverage: vi.fn((_on: boolean): Promise<"saved" | "unsupported" | "failed"> =>
    Promise.resolve("saved"),
  ),
  overageError: null as string | null,
  openPage: vi.fn((_url: string) => {}),
}));

vi.mock(import("../../hooks/useSettings"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePrimarySettings: ((selector: (settings: { timestampFormat: "24-hour" }) => unknown) =>
    selector({ timestampFormat: "24-hour" })) as never,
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
    useLibraosCredits: () => state.credits,
    useBuyLibraosCredits: () => ({
      canBuy: true,
      buy: () => Promise.resolve(),
      buying: null,
      error: null,
      opened: null,
    }),
    useLibraosPlans: () => state.plans,
    useSubscribeLibraosPlan: () => ({
      canSubscribe: true,
      subscribe: () => Promise.resolve(),
      subscribing: null,
      error: null,
      opened: null,
    }),
  };
});

import { LibraosCreditsThreadError } from "./LibraosCreditsThreadError";

const environmentId = "env-1" as EnvironmentId;
const noop = () => {};
const plans: LibraosGatewayPlans = {
  plans: [
    {
      id: "pro",
      name: "Pro",
      priceUsd: 20,
      interval: "month",
      summary: "More tokens.",
      state: "available",
    },
  ],
  current: null,
  manageUrl: "https://console.libraos.com/plans",
};

it("says the credits ran out, shows the balance, and retries the failed run", async () => {
  state.plans = { ...state.plans, data: plans };
  state.credits = {
    ...state.credits,
    data: {
      availableUsd: 0,
      heldUsd: 0,
      enforced: true,
      amountsUsd: [10, 20],
      creditsUrl: "https://console.libraos.com/credits",
      plan: null,
    },
  };
  const retry = vi.fn();
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="out-of-credits"
      message={null}
      provider="Claude Code (LibraOS)"
      onRetry={retry}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText("Your LibraOS credits have run out.")).toBeVisible();
  await expect.element(page.getByText("$0 available")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Buy credits" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "See plans" })).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(retry).toHaveBeenCalledOnce();
});

it("without a resumable run offers Buy credits and asks for a new message instead of Retry", async () => {
  state.credits = { ...state.credits, data: null };
  // Console without plans: no See plans beside Buy credits.
  state.plans = { ...state.plans, data: null };
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="out-of-credits"
      message={null}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText(/then send a message to continue/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Buy credits" }))
    .toHaveAttribute("href", "https://console.libraos.com/credits");
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "See plans" })).not.toBeInTheDocument();
});

it("tells a team member at their own limit to ask the team's owner, with no Buy credits or See plans", async () => {
  state.plans = { ...state.plans, data: plans };
  state.credits = {
    ...state.credits,
    data: {
      member: true,
      admin: { name: "Ada", email: "owner@example.com" },
      plan: {
        name: "Team",
        memberLimit: { limitPercent: 25, usedPercent: 100, resetsAt: "2027-01-01T00:00:00Z" },
      },
    },
  };
  const retry = vi.fn();
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="member-limit"
      message={null}
      provider="Codex (LibraOS)"
      onRetry={retry}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText("Your limit on your team’s plan is reached.")).toBeVisible();
  await expect
    .element(page.getByText("Your team’s owner, owner@example.com, can raise it."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Buy credits" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("link", { name: "Buy credits" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "See plans" })).not.toBeInTheDocument();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(retry).toHaveBeenCalledOnce();
});

it("says a member limit refusal is the team owner's even before the account is read", async () => {
  state.credits = { ...state.credits, data: null };
  state.plans = { ...state.plans, data: plans };
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="member-limit"
      message={null}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText("Your team’s owner can raise it.")).toBeVisible();
  await expect.element(page.getByRole("link", { name: "Buy credits" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "See plans" })).not.toBeInTheDocument();
});

it("tells a team member out of the team's credits to ask the owner, never to buy", async () => {
  state.plans = { ...state.plans, data: plans };
  state.credits = {
    ...state.credits,
    data: { member: true, admin: { name: null, email: "owner@example.com" }, plan: null },
  };
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="out-of-credits"
      message={null}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText("Your team’s LibraOS credits have run out.")).toBeVisible();
  await expect
    .element(page.getByText("Ask your team’s owner, owner@example.com, to add credits."))
    .toBeVisible();
  await expect.element(page.getByRole("link", { name: "Buy credits" })).not.toBeInTheDocument();
  await expect.element(page.getByText(/available/)).not.toBeInTheDocument();
});

const UNTIL = "2026-12-09T08:05:00.000Z";
const PLAN_LIMIT_MESSAGE =
  '429: {"type":"plan_limit_reached","message":"Your Plus plan\'s weekly limit is reached until 9 Dec 2026 08:05 UTC. To keep going on your credits after a plan limit, turn on \\"Use credits after the plan limit\\" on the Plans page."}';
// The day part depends on today; the time must be this machine's, in 24-hour form.
const localTime = new Date(UNTIL).toTimeString().slice(0, 5);
const plusHeadline = new RegExp(`^Your Plus limit is reached until (?:.+ )?${localTime}\\.$`);
const overageUrl = "https://console.libraos.com/plans#overage";

function owner(overrides: Partial<LibraosGatewayOwnerCredits> = {}): LibraosGatewayOwnerCredits {
  return {
    availableUsd: 44.48,
    heldUsd: 0,
    enforced: true,
    amountsUsd: [10, 20],
    creditsUrl: "https://console.libraos.com/credits",
    plan: { name: "Plus", overage: false },
    route: {
      setting: "local",
      eligible: false,
      reason: "allowance_exhausted",
      funding: null,
      availableNowPercent: null,
      maxRunning: null,
      busy: false,
      upgradeUrl: null,
      creditsUrl: null,
      overageUrl,
    },
    ...overrides,
  };
}

function planLimit(
  credits: LibraosGatewayCredits | null,
  setOverage: (on: boolean) => Promise<"saved" | "unsupported" | "failed"> = () =>
    Promise.resolve("saved"),
) {
  state.plans = { ...state.plans, data: plans };
  state.credits = { ...state.credits, data: credits };
  state.setOverage.mockReset();
  state.setOverage.mockImplementation(setOverage);
  state.openPage.mockReset();
  state.overageError = null;
}

const noTokenPlanCopy = () => {
  expect(page.getByText(/Token Plan|until the plan renews/).all()).toHaveLength(0);
};

it("an owner at the plan's limit with a balance turns on credits after the limit, then the run retries", async () => {
  planLimit(owner());
  const retry = vi.fn();
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider="Pi (LibraOS)"
      onRetry={retry}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText(plusHeadline)).toBeVisible();
  await expect
    .element(
      page.getByText("Turn on “Use credits after the plan limit” to keep going on your credits."),
    )
    .toBeVisible();
  await expect.element(page.getByText("$44.48 available")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "See plans" })).toBeVisible();
  // Buying would not help: the switch is the way on, and Retry would only be refused again.
  await expect.element(page.getByRole("button", { name: "Buy credits" })).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  noTokenPlanCopy();

  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await expect
    .element(
      page.getByText(
        "Charge use past your plan’s limit to your credits ($44.48 available). You can turn this off in Settings.",
      ),
    )
    .toBeVisible();
  expect(state.setOverage).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect.element(page.getByText("Credits after the plan limit are on.")).toBeVisible();
  expect(state.setOverage).toHaveBeenCalledExactlyOnceWith(true);
  expect(retry).toHaveBeenCalledOnce();
  expect(state.openPage).not.toHaveBeenCalled();
});

it("Cancel on the confirmation turns nothing on", async () => {
  planLimit(owner());
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect
    .element(page.getByRole("button", { name: "Use credits to keep going" }))
    .toBeVisible();
  expect(state.setOverage).not.toHaveBeenCalled();
});

it("without a resumable run, says to send a message once credits after the limit are on", async () => {
  planLimit(owner());
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect.element(page.getByText("Credits after the plan limit are on.")).toBeVisible();
  await expect.element(page.getByText("Send a message to continue.")).toBeVisible();
});

it("at a zero balance offers the switch beside Buy credits, and does not retry a run that has no credits", async () => {
  planLimit(owner({ availableUsd: 0 }));
  const retry = vi.fn();
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={retry}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect
    .element(
      page.getByText("Turn on “Use credits after the plan limit” and buy credits to keep going."),
    )
    .toBeVisible();
  await expect.element(page.getByText("$0 available")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Buy credits" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "See plans" })).toBeVisible();
  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await expect
    .element(page.getByText(/Charge use past your plan’s limit to your credits \(\$0 available\)/))
    .toBeVisible();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect.element(page.getByText("Credits after the plan limit are on.")).toBeVisible();
  await expect
    .element(page.getByText("Buy credits, then retry to continue where the agent stopped."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Buy credits" })).toBeVisible();
  expect(retry).not.toHaveBeenCalled();
});

it("with a Console that cannot turn it on from the app, opens Console's page for it", async () => {
  planLimit(owner(), () => Promise.resolve("unsupported"));
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect
    .element(
      page.getByText(
        /Turn on “Use credits after the plan limit” in LibraOS Console, then send a message to continue\./,
      ),
    )
    .toBeVisible();
  expect(state.openPage).toHaveBeenCalledExactlyOnceWith(overageUrl);
  await expect
    .element(page.getByRole("link", { name: "Open LibraOS Console" }))
    .toHaveAttribute("href", overageUrl);
});

it("shows Console's refusal in the banner and lets the owner try again", async () => {
  planLimit(owner(), () => Promise.resolve("failed"));
  state.overageError = "LibraOS could not change credits after the plan limit: Try again later.";
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await page.getByRole("button", { name: "Use credits to keep going" }).click();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect
    .element(
      page.getByText("LibraOS could not change credits after the plan limit: Try again later."),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Use credits to keep going" }))
    .toBeVisible();
  expect(state.openPage).not.toHaveBeenCalled();
});

it("with credits after the limit already on, the credits ran out too: Buy credits and Retry", async () => {
  planLimit(owner({ availableUsd: 0, plan: { name: "Plus", overage: true } }));
  const retry = vi.fn();
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={retry}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText(plusHeadline)).toBeVisible();
  await expect
    .element(page.getByText("Buy credits, then retry to continue where the agent stopped."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Buy credits" })).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Use credits to keep going" }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Retry" }).click();
  expect(retry).toHaveBeenCalledOnce();
  noTokenPlanCopy();
});

it("before the account is read, names no plan or time it does not know and offers Buy credits", async () => {
  planLimit(null);
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message="plan_limit_reached"
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText("Your plan’s limit is reached.")).toBeVisible();
  await expect
    .element(page.getByText("Buy credits, then send a message to continue."))
    .toBeVisible();
  await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  noTokenPlanCopy();
  await page.getByRole("button", { name: "See plans" }).click();
  await expect
    .element(page.getByRole("dialog", { name: "LibraOS plans" }).getByText("$20 per month"))
    .toBeVisible();
});

it("tells a team member at the team plan's limit to ask the owner, with nothing to turn on", async () => {
  planLimit({
    member: true,
    admin: { name: null, email: "owner@example.com" },
    plan: { name: "Team", memberLimit: null },
  });
  await using _screen = await render(
    <LibraosCreditsThreadError
      environmentId={environmentId}
      refusal="plan-limit"
      message={PLAN_LIMIT_MESSAGE}
      provider={null}
      onRetry={null}
      retrying={false}
      onDismiss={noop}
    />,
  );
  await expect.element(page.getByText("Your team’s plan limit is reached.")).toBeVisible();
  await expect
    .element(
      page.getByText("Ask your team’s owner, owner@example.com, if you need to keep going sooner."),
    )
    .toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Use credits to keep going" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByRole("link", { name: "Buy credits" })).not.toBeInTheDocument();
});

it.each([
  {
    banner: "an owner at the plan's limit",
    credits: owner(),
    refusal: "plan-limit",
    headline: plusHeadline,
    action: "Use credits to keep going",
  },
  {
    banner: "an owner out of credits",
    credits: owner({ availableUsd: 0, plan: null }),
    refusal: "out-of-credits",
    headline: "Your LibraOS credits have run out.",
    action: "Buy credits",
  },
  {
    banner: "a team member at the team plan's limit",
    credits: {
      member: true,
      admin: { name: null, email: "owner@example.com" },
      plan: { name: "Team", memberLimit: null },
    },
    refusal: "plan-limit",
    headline: "Your team’s plan limit is reached.",
    action: "Retry",
  },
] as const)(
  "keeps the text and buttons inside the banner in a 560 px chat ($banner)",
  async ({ credits, refusal, headline, action }) => {
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(900, 400);
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    planLimit(credits);
    await using screen = await render(
      <div style={{ width: 560 }}>
        <LibraosCreditsThreadError
          environmentId={environmentId}
          refusal={refusal}
          message={PLAN_LIMIT_MESSAGE}
          provider="Claude Code · LibraOS"
          onRetry={noop}
          retrying={false}
          onDismiss={noop}
        />
      </div>,
    );
    const alert = screen.getByRole("alert");
    const parts = {
      headline: screen.getByText(headline),
      action: screen.getByRole("button", { name: action }),
      dismiss: screen.getByRole("button", { name: "Dismiss error" }),
    };
    for (const part of Object.values(parts)) await expect.element(part).toBeVisible();
    const box = alert.element().getBoundingClientRect();
    const inside = (part: (typeof parts)[keyof typeof parts]) => {
      const rect = part.element().getBoundingClientRect();
      return (
        rect.left >= box.left &&
        rect.right <= box.right &&
        rect.top >= box.top &&
        rect.bottom <= box.bottom
      );
    };
    expect({
      headline: inside(parts.headline),
      action: inside(parts.action),
      dismiss: inside(parts.dismiss),
    }).toEqual({ headline: true, action: true, dismiss: true });
  },
);
