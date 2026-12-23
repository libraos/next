import { createMemoryHistory } from "@tanstack/react-router";
import {
  LibraosGatewayError,
  WS_METHODS,
  type LibraosGatewayCredits,
  type LibraosPlanResetUseInput,
  type LibraosPlanResetUseResult,
  type LibraosPlanResets,
} from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { AppRoot } from "~/AppRoot";
// The _chat layout loads ChatView lazily; importing it here keeps its first transform out of the
// test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { answerRpc, installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const credits: LibraosGatewayCredits = {
  availableUsd: 44.48,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [10, 20],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Plus", overage: false },
  route: null,
};

it("the plan's owner uses a reset in Settings, and the balance and resets are read again", async () => {
  // A narrow window opens Settings with the mobile sidebar over it.
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1280, 800);
  await using _viewport = {
    [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
  };
  using _environment = installFakeEnvironment([]);
  let resets: LibraosPlanResets = {
    canUse: true,
    available: [
      { id: "rg_full", kind: "full", expiresAt: "2099-12-27T12:00:00Z" },
      { id: "rg_week", kind: "weekly", expiresAt: "2099-12-30T12:00:00Z" },
    ],
    history: [{ id: "rg_old", kind: "five_hour", state: "expired", at: "2026-11-01T12:00:00Z" }],
  };
  let creditReads = 0;
  let budgetWithheld = false;
  const missingBudget = new LibraosGatewayError({
    message: "This key lacks the budget scope.",
    reason: "missing_scope",
  });
  const uses: LibraosPlanResetUseInput[] = [];
  using _status = answerRpc(WS_METHODS.libraosGatewayStatus, () =>
    Effect.succeed({
      connected: true,
      models: [],
      agentd: null,
      account: { email: "ada@example.com", workspace: "Ada" },
      signIn: null,
      notice: null,
    }),
  );
  using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, () =>
    Effect.suspend(() => {
      creditReads += 1;
      return budgetWithheld ? Effect.fail(missingBudget) : Effect.succeed(credits);
    }),
  );
  using _plans = answerRpc(WS_METHODS.libraosGatewayPlans, () => Effect.succeed(null));
  using _resets = answerRpc(WS_METHODS.libraosGatewayPlanResets, () =>
    Effect.suspend(() => (budgetWithheld ? Effect.fail(missingBudget) : Effect.succeed(resets))),
  );
  using _use = answerRpc(WS_METHODS.libraosGatewayUsePlanReset, (input: LibraosPlanResetUseInput) =>
    Effect.sync((): LibraosPlanResetUseResult => {
      uses.push(input);
      if (input.id === "rg_week" && !budgetWithheld) return { refused: "month_used_up" };
      resets = {
        ...resets,
        available: resets.available.filter((grant) => grant.id !== input.id),
        history: [
          { id: input.id, kind: "full", state: "used", at: "2026-12-13T12:00:00Z" },
          ...resets.history,
        ],
      };
      return { used: true };
    }),
  );
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/settings/account"] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    // AppRoot brings its own router.
    router: false,
  });

  await expect.element(page.getByRole("heading", { name: "Usage limit resets" })).toBeVisible();
  await expect.element(page.getByText("Full reset")).toBeVisible();
  await expect.element(page.getByText("Weekly reset")).toBeVisible();
  await expect.element(page.getByText(/^Expires .*2099/).first()).toBeVisible();
  // History stays collapsed until asked for.
  expect(page.getByText(/^5-hour reset · Expired /).query()).toBeNull();
  const readsBefore = creditReads;

  await page.getByRole("button", { name: "Use reset" }).first().click();
  await expect.element(page.getByRole("alertdialog", { name: "Use a full reset?" })).toBeVisible();
  expect(uses).toEqual([]);
  await page.getByRole("alertdialog").getByRole("button", { name: "Use reset" }).click();

  await expect
    .element(page.getByText("Reset used. Your 5-hour and weekly limits are restored."))
    .toBeVisible();
  expect(uses).toEqual([{ id: "rg_full" }]);
  await vi.waitFor(() => expect(creditReads).toBeGreaterThan(readsBefore));
  await expect.element(page.getByText("Full reset")).not.toBeInTheDocument();

  await page.getByRole("button", { name: "History" }).click();
  await expect.element(page.getByText(/^Full reset · Used /)).toBeVisible();
  await expect.element(page.getByText(/^5-hour reset · Expired /)).toBeVisible();

  // Console refuses the weekly one: the month has no room left.
  await page.getByRole("button", { name: "Use reset" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Use reset" }).click();
  await expect
    .element(
      page.getByText(
        "Your monthly allowance is used up; a reset restores only the 5-hour and weekly limits.",
      ),
    )
    .toBeVisible();
  expect(uses).toEqual([{ id: "rg_full" }, { id: "rg_week" }]);
  await expect.element(page.getByText("Weekly reset")).toBeVisible();

  // Using a reset still works with the narrowed key, but the follow-up reads refuse budget data.
  budgetWithheld = true;
  await page.getByRole("button", { name: "Use reset" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Use reset" }).click();
  await expect.element(page.getByText(/This LibraOS key can't read usage/)).toBeVisible();
  await expect
    .element(page.getByRole("heading", { name: "Usage limit resets" }))
    .not.toBeInTheDocument();
  await expect.element(page.getByText(/\$44\.48 available/)).not.toBeInTheDocument();
  expect(uses).toEqual([{ id: "rg_full" }, { id: "rg_week" }, { id: "rg_week" }]);
});
