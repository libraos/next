import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { LibraosGatewayCredits, LibraosGatewayPlans } from "@t3tools/contracts/libraosGateway";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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

import { LibraosPlansPanel, SeeLibraosPlansButton } from "./LibraosPlans";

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

it("keeps cards in a row equal height with each badge inside its card", async () => {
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
    <div style={{ width: "30rem" }}>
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

const LONG_LINE =
  "Cloud Workers that keep running long tasks after you close your computer, up to forty hours a month";
const longLines = Array.from({ length: 9 }, (_, index) => `${LONG_LINE} (${index + 1}).`);
const longPlans = (overrides: Partial<LibraosGatewayPlans> = {}): LibraosGatewayPlans => {
  const data = everyState();
  return {
    ...data,
    plans: data.plans.map((plan) => ({
      ...plan,
      summary: `${LONG_LINE}. ${LONG_LINE}. ${LONG_LINE}.`,
      includes: longLines,
    })),
    ...overrides,
  };
};
const cardBoxes = () =>
  ["Plus", "Pro", "Team", "Legacy"].map((name) => card(name).element().getBoundingClientRect());

it.each([
  [1280, 800],
  [390, 780],
])(
  "in a %ix%i window the popup is one column that scrolls within 70% of the height",
  async (width, height) => {
    const before = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(width, height);
    try {
      setup({ data: longPlans() });
      await using _screen = await render(<SeeLibraosPlansButton environmentId={environmentId} />);
      await page.getByRole("button", { name: "See plans" }).click();
      const popup = page.getByRole("dialog", { name: "LibraOS plans" });
      await expect.element(card("Plus")).toBeVisible();
      const plansFit = () => {
        const boxes = cardBoxes();
        const list = card("Plus").element().parentElement!.getBoundingClientRect();
        for (const [index, box] of boxes.entries()) {
          expect(box.left).toBe(list.left);
          expect(box.width).toBeCloseTo(list.width, 0);
          if (index > 0) expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1]!.bottom);
        }
        const box = popup.element().getBoundingClientRect();
        expect(box.height).toBeGreaterThan(height * 0.4);
        expect(box.height).toBeLessThanOrEqual(height * 0.7 + 1);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.bottom).toBeLessThanOrEqual(height);
      };
      await vi.waitFor(plansFit);

      await card("Plus").getByRole("button", { name: "Show 5 more" }).click();
      await vi.waitFor(plansFit);

      // The heading and Manage plan stay while the last card is scrolled to.
      card("Legacy").element().scrollIntoView({ block: "end" });
      const inside = popup.element().getBoundingClientRect();
      for (const kept of [
        popup.getByRole("heading", { name: "Plans" }),
        popup.getByRole("link", { name: "Manage plan" }),
        card("Legacy").getByRole("button", { name: "Show 5 more" }),
      ]) {
        const box = kept.element().getBoundingClientRect();
        expect(box.top).toBeGreaterThanOrEqual(inside.top);
        expect(box.bottom).toBeLessThanOrEqual(inside.bottom);
      }
    } finally {
      await page.viewport(before.width, before.height);
    }
  },
);

it("sizes cards by the room around them: at least 14rem, or the full width of a narrow place", async () => {
  setup({ data: longPlans() });
  for (const [width, columns] of [
    ["50rem", 3],
    ["22rem", 1],
    ["12rem", 1],
  ] as const) {
    await using _screen = await render(
      <div style={{ width }}>
        <LibraosPlansPanel environmentId={environmentId} />
      </div>,
    );
    await expect.element(card("Plus")).toBeVisible();
    const boxes = cardBoxes();
    expect(new Set(boxes.map((box) => box.left)).size).toBe(columns);
    if (columns > 1) for (const box of boxes) expect(box.width).toBeGreaterThanOrEqual(224);
  }
});

it("shows 4 lines and a two-row summary, the rest behind one control per card, by keyboard too", async () => {
  setup({ data: longPlans() });
  await using _screen = await render(
    <div style={{ width: "22rem" }}>
      <LibraosPlansPanel environmentId={environmentId} />
    </div>,
  );
  // Pro is the current plan, held to the same.
  for (const name of ["Plus", "Pro", "Team", "Legacy"]) {
    await expect.element(card(name).getByRole("button", { name: "Show 5 more" })).toBeVisible();
    expect(listedLines(name)).toEqual(longLines.slice(0, 4));
  }
  const summary = card("Pro").getByText(`${LONG_LINE}. ${LONG_LINE}`, { exact: false }).element();
  const rowHeight = Number.parseFloat(getComputedStyle(summary).lineHeight);
  expect(summary.getBoundingClientRect().height).toBeLessThanOrEqual(rowHeight * 2 + 1);

  const more = card("Pro").getByRole("button", { name: "Show 5 more" });
  await expect.element(more).toHaveAttribute("aria-expanded", "false");
  (more.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  const less = card("Pro").getByRole("button", { name: "Show less" });
  await expect.element(less).toHaveAttribute("aria-expanded", "true");
  expect(listedLines("Pro")).toEqual(longLines);
  expect(summary.scrollHeight).toBeLessThanOrEqual(summary.clientHeight);
  expect(listedLines("Plus")).toHaveLength(4);
  await userEvent.keyboard("{Enter}");
  await expect.element(more).toBeVisible();
  expect(listedLines("Pro")).toHaveLength(4);
});

it("has no control on a card of 4 lines, unless its summary is cut off", async () => {
  const data = longPlans();
  setup({
    data: {
      ...data,
      plans: data.plans.map((plan) => ({
        ...plan,
        summary: plan.id === "personal" ? plan.summary : "Short.",
        includes: longLines.slice(0, 4),
      })),
    },
  });
  await using _screen = await render(
    <div style={{ width: "22rem" }}>
      <LibraosPlansPanel environmentId={environmentId} />
    </div>,
  );
  const more = card("Plus").getByRole("button", { name: "Show more" });
  await expect.element(more).toBeVisible();
  expect(listedLines("Pro")).toHaveLength(4);
  expect(page.getByRole("button", { name: /^Show/ }).elements()).toHaveLength(1);
  const summary = card("Plus").getByText(`${LONG_LINE}. ${LONG_LINE}`, { exact: false }).element();
  expect(summary.scrollHeight).toBeGreaterThan(summary.clientHeight);
  await more.click();
  await expect.element(card("Plus").getByRole("button", { name: "Show less" })).toBeVisible();
  expect(summary.scrollHeight).toBeLessThanOrEqual(summary.clientHeight);
});

it("shows Console's lead above the lines, uncounted, and its note under the cards; nothing when not sent", async () => {
  const lead = "Everything in Plus, and:";
  const note = "Prices in US dollars, tax not included.";
  const sent = longPlans({ note });
  setup({
    data: {
      ...sent,
      plans: sent.plans.map((plan) => (plan.id === "pro" ? { ...plan, includesLead: lead } : plan)),
    },
  });
  let withBoth: string;
  {
    await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
    await expect.element(card("Pro").getByText(lead)).toBeVisible();
    expect(page.getByText(lead).elements()).toHaveLength(1);
    expect(listedLines("Pro")).toEqual(longLines.slice(0, 4));
    const follows = (first: Element, second: Element) =>
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(
      follows(card("Pro").getByText(lead).element(), card("Pro").getByRole("list").element()),
    ).toBeTruthy();
    await expect.element(page.getByText(note)).toBeVisible();
    expect(follows(card("Legacy").element(), page.getByText(note).element())).toBeTruthy();
    withBoth = screen.container.textContent;
  }
  setup({ data: longPlans() });
  await using screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect.element(card("Pro")).toBeVisible();
  expect(screen.container.textContent).toBe(withBoth.replace(lead, "").replace(note, ""));
  expect(screen.container.querySelectorAll("p:empty")).toHaveLength(0);
});

const perSeatPlans = (): LibraosGatewayPlans => {
  const data = everyState();
  return {
    ...data,
    plans: data.plans.map((plan) =>
      plan.id === "pro" || plan.id === "personal" ? { ...plan, perSeat: true } : plan,
    ),
  };
};

it("says a per-seat price is per seat, by month and by year, and leaves the others as they were", async () => {
  setup({ data: perSeatPlans() });
  await using _screen = await render(<LibraosPlansPanel environmentId={environmentId} />);
  await expect
    .element(card("Plus").getByText("$9 per seat per month", { exact: true }))
    .toBeVisible();
  await expect
    .element(card("Pro").getByText("$480 per seat per year", { exact: true }))
    .toBeVisible();
  await expect.element(card("Team").getByText("$50 per month", { exact: true })).toBeVisible();
  await expect.element(card("Legacy").getByText("$5 per month", { exact: true })).toBeVisible();
});

it.each(["en", "de", "ru"] as const)(
  "keeps a per-seat price, badge and button inside a 14rem card and a narrower one (%s)",
  async (locale) => {
    const data = perSeatPlans();
    setup({
      data: {
        ...data,
        plans: data.plans.map((plan) => ({
          ...plan,
          name: `${plan.name} for teams`,
          priceUsd: 1234.5,
        })),
      },
    });
    for (const width of ["14rem", "10rem"]) {
      await using _screen = await render(
        <div style={{ width }}>
          <LibraosPlansPanel environmentId={environmentId} />
        </div>,
        { locale },
      );
      for (const name of ["Plus for teams", "Pro for teams"]) {
        await expect.element(card(name)).toBeVisible();
        const element = card(name).element();
        expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
        const box = element.getBoundingClientRect();
        for (const inside of element.querySelectorAll("p, button, [data-slot=badge]")) {
          const { left, right, bottom } = inside.getBoundingClientRect();
          expect(left).toBeGreaterThanOrEqual(box.left);
          expect(right).toBeLessThanOrEqual(box.right);
          expect(bottom).toBeLessThanOrEqual(box.bottom);
        }
      }
    }
  },
);
