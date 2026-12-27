import { createMemoryHistory } from "@tanstack/react-router";
import {
  LibraosGatewayError,
  type LibraosGatewayCredits,
  type LibraosGatewaySignIn,
  type LibraosGatewayStatus,
  type LibraosPlanResetUseInput,
  type LibraosPlanResetUseResult,
  type LibraosPlanResets,
} from "@t3tools/contracts/libraosGateway";
import { WS_METHODS } from "@t3tools/contracts/rpc";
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
import { libraosGatewayQueries } from "~/lib/libraosGatewayState";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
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

// Each code is new: the app remembers the last one it saw end, across tests too.
let codes = 0;

/** The server's side of a connect sign-in: one code at a time, open until approved or cancelled. */
function fakeSignIn(before: Partial<LibraosGatewayStatus> = {}) {
  let status: LibraosGatewayStatus = {
    connected: false,
    models: [],
    agentd: null,
    account: null,
    signIn: null,
    notice: null,
    ...before,
  };
  const opened = { close: vi.fn(), opener: null, location: { href: "" } };
  const open = vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);
  type Ended = Effect.Effect<LibraosGatewayStatus, LibraosGatewayError>;
  let done = Promise.withResolvers<Ended>();
  const server = {
    refuseStart: null as string | null,
    /** Holds back each status read until it is done. */
    statusRead: Promise.resolve(),
    cancels: 0,
    opened,
    approve: () => {
      const { signInAgain: _kept, ...rest } = status;
      status = {
        ...rest,
        connected: true,
        account: { email: "ada@example.com", workspace: "Ada" },
        signIn: null,
      };
      done.resolve(Effect.succeed(status));
    },
  };
  const answers = [
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.promise(() => server.statusRead).pipe(Effect.map(() => status)),
    ),
    answerRpc(WS_METHODS.libraosGatewayCredits, () => Effect.succeed(credits)),
    answerRpc(WS_METHODS.libraosGatewayPlans, () => Effect.succeed(null)),
    answerRpc(WS_METHODS.libraosGatewayPlanResets, () => Effect.succeed(null)),
    answerRpc(WS_METHODS.libraosGatewaySignInStart, () =>
      Effect.suspend(() => {
        if (server.refuseStart !== null)
          return Effect.fail(new LibraosGatewayError({ message: server.refuseStart }));
        const userCode = `CODE-${++codes}`;
        const signIn: LibraosGatewaySignIn = {
          purpose: "connect",
          userCode,
          verificationUri: "https://console.libraos.com/device",
          verificationUriComplete: `https://console.libraos.com/device?code=${userCode}`,
          expiresAt: Date.parse("2099-01-01T00:00:00Z"),
        };
        done = Promise.withResolvers();
        status = { ...status, signIn };
        return Effect.succeed(signIn);
      }),
    ),
    answerRpc(WS_METHODS.libraosGatewaySignInWait, () =>
      Effect.flatten(Effect.promise(() => done.promise)),
    ),
    answerRpc(WS_METHODS.libraosGatewaySignInCancel, () =>
      Effect.sync(() => {
        server.cancels += 1;
        status = { ...status, signIn: null };
        done.resolve(Effect.fail(new LibraosGatewayError({ message: "Sign-in cancelled." })));
        return status;
      }),
    ),
  ];
  return Object.assign(server, {
    [Symbol.dispose]: () => {
      for (const answer of answers) answer[Symbol.dispose]();
      open.mockRestore();
    },
  });
}

async function openApp(path = "/settings/account") {
  await page.viewport(1280, 800);
  appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  return render(<AppRoot router={router} />, { router: false });
}

const card = () => page.getByRole("region", { name: "LibraOS", exact: true });
const waiting = () => page.getByRole("region", { name: "Sign in to LibraOS", exact: true });
const signedInMessage = () => page.getByText("Signed in to LibraOS", { exact: true });

it("the LibraOS card's Sign in shows the code; Cancel, a failed start and an approval each end it", async () => {
  using _environment = installFakeEnvironment([]);
  using server = fakeSignIn();
  await using _app = await openApp();
  const signIn = card().getByRole("button", { name: "Sign in", exact: true });

  await signIn.click();
  await expect.element(waiting().getByText(`CODE-${codes}`)).toBeVisible();
  await expect.element(waiting().getByText("Waiting for approval…")).toBeVisible();
  await expect.element(waiting().getByRole("button", { name: "Open LibraOS again" })).toBeVisible();
  expect(server.opened.location.href).toContain(`CODE-${codes}`);
  expect(card().query()).toBeNull();
  await waiting().getByRole("button", { name: "Cancel" }).click();
  await expect.element(signIn).toBeVisible();
  await vi.waitFor(() => expect(server.cancels).toBe(1));

  server.refuseStart = "LibraOS could not start a sign-in.";
  await signIn.click();
  await expect.element(waiting().getByRole("alert")).toHaveTextContent(server.refuseStart);
  expect(server.opened.close).toHaveBeenCalledOnce();

  server.refuseStart = null;
  await waiting().getByRole("button", { name: "Try again" }).click();
  await expect.element(waiting().getByText(`CODE-${codes}`)).toBeVisible();
  const read = Promise.withResolvers<void>();
  server.statusRead = read.promise;
  server.approve();
  await expect.element(signedInMessage()).toBeVisible();
  // The status read before the approval still says signed out: no second Sign in on its word.
  await expect.element(card().getByText("Checking connection…")).toBeVisible();
  expect(signIn.query()).toBeNull();
  read.resolve();
  await expect.element(card().getByText("ada@example.com")).toBeVisible();
  expect(waiting().query()).toBeNull();
});

it("Sign in again on the card and Sign in in the account menu show the code there too", async () => {
  using _environment = installFakeEnvironment([]);
  {
    using server = fakeSignIn({
      connected: true,
      account: { email: "ada@example.com", workspace: "Ada" },
      signInAgain: true,
    });
    await using _app = await openApp();
    await card().getByRole("button", { name: "Sign in again" }).click();
    await expect.element(waiting().getByText(`CODE-${codes}`)).toBeVisible();
    const read = Promise.withResolvers<void>();
    server.statusRead = read.promise;
    server.approve();
    await expect.element(signedInMessage()).toBeVisible();
    await expect.element(card().getByText("Checking connection…")).toBeVisible();
    read.resolve();
    await expect.element(card().getByText("ada@example.com")).toBeVisible();
    await expect
      .element(card().getByRole("button", { name: "Sign in again" }))
      .not.toBeInTheDocument();
  }
  using _server = fakeSignIn();
  // The menu starts it and opens Settings → Account.
  await using _app = await openApp("/");
  await page.getByTestId("sidebar-account-button").click();
  await page.getByRole("menuitem", { name: "Sign in to LibraOS" }).click();
  await expect.element(waiting().getByText(`CODE-${codes}`)).toBeVisible();
  await waiting().getByRole("button", { name: "Cancel" }).click();
  await expect.element(card().getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
});
