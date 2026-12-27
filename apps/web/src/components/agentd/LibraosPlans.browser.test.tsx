import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosGatewayCredits, LibraosGatewayPlans } from "@t3tools/contracts/libraosGateway";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  plans: {
    environmentId: "env-1",
    connected: true,
    data: null as LibraosGatewayPlans | null,
    error: null as string | null,
    isPending: false,
    isSuccess: true,
    missingScope: false,
    refresh: vi.fn(),
  },
  credits: { data: null } as { data: LibraosGatewayCredits | null; missingScope?: boolean },
  subscribing: {
    canSubscribe: true,
    subscribe: (_plan: string) => Promise.resolve(),
    subscribing: null as string | null,
    error: null as string | null,
    opened: null as string | null,
  },
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  useLibraosPlans: () => state.plans,
  useLibraosCredits: () => state.credits,
  useSubscribeLibraosPlan: () => state.subscribing,
}));

import { LibraosPlansPanel } from "./LibraosPlans";

const environmentId = "env-1" as EnvironmentId;
const MANAGE_URL = "https://console.libraos.com/plans?ws=acme";
const offered = (overrides: Partial<LibraosGatewayPlans> = {}): LibraosGatewayPlans => ({
  plans: [
    {
      id: "personal",
      name: "Plus",
      priceUsd: 9,
      interval: "month",
      summary: "Model use and Cloud Worker time included.",
      state: "available",
    },
    {
      id: "pro",
      name: "Pro",
      priceUsd: 480,
      interval: "year",
      summary: "More tokens for long runs.",
      state: "available",
    },
    {
      id: "team",
      name: "Team",
      priceUsd: 50,
      interval: "month",
      summary: "Shared credit.",
      state: "coming_soon",
    },
    {
      id: "old",
      name: "Legacy",
      priceUsd: 5,
      interval: "month",
      summary: "",
      state: "unavailable",
    },
  ],
  current: null,
  manageUrl: MANAGE_URL,
  ...overrides,
});

function setup(
  plans: Partial<typeof state.plans>,
  subscribing: Partial<typeof state.subscribing> = {},
) {
  const subscribe = vi.fn((_plan: string) => Promise.resolve());
  state.plans = {
    ...state.plans,
    data: null,
    error: null,
    isPending: false,
    isSuccess: true,
    missingScope: false,
    ...plans,
  };
  state.plans.refresh.mockClear();
  state.credits = { data: null };
  state.subscribing = {
    canSubscribe: true,
    subscribe,
    subscribing: null,
    error: null,
    opened: null,
    ...subscribing,
  };
  return subscribe;
}

const card = (name: string) => page.getByRole("listitem", { name });

it("shows a team member nothing to subscribe to and no link to the plans page", async () => {
  setup({ data: null });
  state.credits = {
    data: {
      member: true,
      admin: { name: null, email: "owner@example.com" },
      plan: { name: "Team", memberLimit: null },
    },
  };
  await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  expect(screen.container.textContent).toBe("");
});

it("with no plans from Console says none are on offer, beside a See plans link", async () => {
  setup({ data: null });
  await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  const link = page.getByRole("link", { name: "See plans" });
  await expect.element(link).toHaveAttribute("href", "https://console.libraos.com/credits");
  expect(screen.container.textContent).toBe("No plans on offer right now.See plans");
});

it("says it is reading the plans, and offers Retry when they cannot be read", async () => {
  setup({ data: null, isSuccess: false });
  {
    await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
    await expect.element(screen.getByText("Reading plans…")).toBeVisible();
    expect(screen.getByText("No plans on offer right now.").all()).toHaveLength(0);
  }
  setup({ data: null, isSuccess: false, error: "Couldn't reach LibraOS." });
  await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect.element(screen.getByText("Couldn't reach LibraOS.")).toBeVisible();
  await screen.getByRole("button", { name: "Retry" }).click();
  expect(state.plans.refresh).toHaveBeenCalledOnce();
});

it("says once a key without the budget scope can't read plans, with no Retry", async () => {
  const refused = { data: null, isSuccess: false, error: "Console refused", missingScope: true };
  {
    setup(refused);
    await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
    await expect.element(screen.getByText(/This LibraOS key can't read usage/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" }).all()).toHaveLength(0);
    expect(screen.getByText("Console refused").all()).toHaveLength(0);
  }
  // Beside the balance panel, which already says it: nothing more.
  setup(refused);
  state.credits = { data: null, missingScope: true };
  await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  expect(screen.container.textContent).toBe("");
});

it("shows a card per plan with Console's name, price and summary, and subscribes to one", async () => {
  const subscribe = setup({ data: offered() });
  await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect.element(card("Plus").getByText("$9 per month")).toBeVisible();
  await expect
    .element(card("Plus").getByText("Model use and Cloud Worker time included."))
    .toBeVisible();
  await expect.element(card("Pro").getByText("$480 per year")).toBeVisible();
  await expect.element(card("Team").getByText("Coming soon")).toBeVisible();
  expect(card("Team").getByRole("button").elements()).toHaveLength(0);
  expect(card("Legacy").getByRole("button").elements()).toHaveLength(0);
  expect(screen.container.querySelectorAll("a, button")).toHaveLength(2);
  await expect.element(page.getByRole("link", { name: "Manage plan" })).not.toBeInTheDocument();
  await card("Plus").getByRole("button", { name: "Subscribe to Plus" }).click();
  expect(subscribe).toHaveBeenCalledExactlyOnceWith("personal");
});

it("marks the current plan and links Console to manage it", async () => {
  const data = offered({ current: "personal" });
  setup({
    data: {
      ...data,
      plans: data.plans.map((plan) =>
        plan.id === "personal" ? { ...plan, state: "current" as const } : plan,
      ),
    },
  });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect.element(card("Plus").getByText("Current plan")).toBeVisible();
  expect(card("Plus").getByRole("button").elements()).toHaveLength(0);
  await expect
    .element(page.getByRole("link", { name: "Manage plan" }))
    .toHaveAttribute("href", MANAGE_URL);
});

it("says where to finish subscribing once the checkout is open", async () => {
  const url = "https://checkout.stripe.com/c/pay/cs_test_plan";
  setup({ data: offered() }, { opened: url });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect.element(page.getByText(/Finish subscribing in your browser/)).toBeVisible();
  await expect
    .element(page.getByRole("link", { name: "Open the checkout page" }))
    .toHaveAttribute("href", url);
});

it("shows a refused checkout with Console's plans page beside it", async () => {
  setup(
    { data: offered() },
    { error: "LibraOS could not start a checkout: You already have an active plan." },
  );
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect
    .element(page.getByText(/could not start a checkout: You already have/))
    .toBeVisible();
  await expect
    .element(page.getByRole("alert").getByRole("link", { name: "See plans" }))
    .toHaveAttribute("href", MANAGE_URL);
});

it("shows the plan being opened and holds the other Subscribe buttons", async () => {
  setup({ data: offered() }, { subscribing: "pro" });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect
    .element(card("Pro").getByRole("button", { name: "Opening checkout…" }))
    .toBeDisabled();
  await expect
    .element(card("Plus").getByRole("button", { name: "Subscribe to Plus" }))
    .toBeDisabled();
});

it("cannot subscribe without permission to change this environment", async () => {
  setup({ data: offered() }, { canSubscribe: false });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect
    .element(card("Plus").getByRole("button", { name: "Subscribe to Plus" }))
    .toBeDisabled();
});

const INCLUDES = {
  personal: ["Model use included.", "Cloud Worker time included."],
  pro: ["Five times Plus's model use.", "Priority Cloud Workers.", "Longer runs."],
  team: ["One bill for the team.", "Subscribe or upgrade to Team on Console's Plans page."],
  old: ["No longer sold."],
} as const;

const withIncludes = (data: LibraosGatewayPlans): LibraosGatewayPlans => ({
  ...data,
  plans: data.plans.map((plan) => ({
    ...plan,
    summary: `For ${plan.name}.`,
    includes: INCLUDES[plan.id as keyof typeof INCLUDES],
  })),
});

const everyState = (): LibraosGatewayPlans => {
  const data = offered({ current: "pro" });
  return {
    ...data,
    plans: data.plans.map((plan) =>
      plan.id === "pro" ? { ...plan, state: "current" as const } : plan,
    ),
  };
};

const listedLines = (name: string) =>
  card(name)
    .getByRole("list")
    .getByRole("listitem")
    .elements()
    .map((item) => item.textContent);

it("lists what each plan includes under its summary, above its badge or button, in every state", async () => {
  setup({ data: withIncludes(everyState()) });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  const expected = [
    {
      name: "Plus",
      id: "personal",
      action: () => card("Plus").getByRole("button", { name: "Subscribe to Plus" }),
    },
    { name: "Pro", id: "pro", action: () => card("Pro").getByText("Current plan") },
    { name: "Team", id: "team", action: () => card("Team").getByText("Coming soon") },
    { name: "Legacy", id: "old", action: null },
  ] as const;
  for (const { name, id, action } of expected) {
    await expect.element(card(name).getByText(`For ${name}.`, { exact: false })).toBeVisible();
    expect(listedLines(name)).toEqual(INCLUDES[id]);
    const summary = card(name).getByText(/^For /).element();
    const list = card(name).getByRole("list").element();
    expect(summary.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    if (action === null) {
      expect(card(name).getByRole("button").elements()).toHaveLength(0);
      continue;
    }
    await expect.element(action()).toBeVisible();
    expect(
      list.compareDocumentPosition(action().element()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  }
});

it("shows only the summary, with no list, in every state when Console sends no includes", async () => {
  setup({ data: everyState() });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect
    .element(card("Plus").getByText("Model use and Cloud Worker time included."))
    .toBeVisible();
  await expect
    .element(card("Plus").getByRole("button", { name: "Subscribe to Plus" }))
    .toBeVisible();
  await expect.element(card("Pro").getByText("More tokens for long runs.")).toBeVisible();
  await expect.element(card("Pro").getByText("Current plan")).toBeVisible();
  await expect.element(card("Team").getByText("Shared credit.")).toBeVisible();
  await expect.element(card("Team").getByText("Coming soon")).toBeVisible();
  await expect.element(card("Legacy")).toBeVisible();
  for (const name of ["Plus", "Pro", "Team", "Legacy"]) {
    expect(card(name).getByRole("list").elements()).toHaveLength(0);
  }
});

it("keeps cards in a row equal height with each badge inside its card at a narrow width", async () => {
  const data = withIncludes(everyState());
  setup({
    data: {
      ...data,
      plans: data.plans.map((plan) =>
        plan.id === "pro"
          ? {
              ...plan,
              includes: [
                ...INCLUDES.pro,
                "A very long line about tokens, workers and everything else the plan comes with.",
                "https://console.libraos.com/plans/pro/a-very-long-unbroken-address-for-details",
              ],
            }
          : plan,
      ),
    },
  });
  await using _screen = await render(
    <div style={{ width: "22rem" }}>
      <LibraosPlansPanel environmentId={environmentId} />
    </div>,
  );
  await expect.element(card("Pro").getByText("Current plan")).toBeVisible();
  const plus = card("Plus").element().getBoundingClientRect();
  const pro = card("Pro").element().getBoundingClientRect();
  expect(plus.top).toBe(pro.top);
  expect(plus.height).toBe(pro.height);
  for (const name of ["Plus", "Pro"]) {
    const box = card(name).element().getBoundingClientRect();
    const action = (
      name === "Pro" ? card(name).getByText("Current plan") : card(name).getByRole("button")
    )
      .element()
      .getBoundingClientRect();
    expect(action.bottom).toBeLessThanOrEqual(box.bottom);
    expect(box.right).toBeLessThanOrEqual(
      card(name).element().parentElement!.getBoundingClientRect().right,
    );
    expect(card(name).element().scrollWidth).toBeLessThanOrEqual(card(name).element().clientWidth);
  }
});
