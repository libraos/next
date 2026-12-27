import { RegistryProvider } from "@effect/atom-react";
import { createMemoryHistory } from "@tanstack/react-router";
import type { AgentdTask } from "@t3tools/contracts/agentd";
import type { AgentdSchedule } from "@t3tools/contracts/agentdSchedules";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  LibraosGatewayError,
  type LibraosGatewayCredits,
  type LibraosGatewayPlans,
} from "@t3tools/contracts/libraosGateway";
import type {
  LibraosTeam,
  LibraosTeamAccount,
  LibraosTeamInvite,
  LibraosTeamInviteByLinkInput,
  LibraosTeamInviteInput,
  LibraosTeamInviteResult,
  LibraosTeamMemberLimitInput,
  LibraosTeamsSummary,
  LibraosTeamSwitchInput,
} from "@t3tools/contracts/libraosTeams";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import {
  USAGE_CONTRACT_VERSION,
  type UsageBucket,
  type UsageSummary,
  type UsageSummaryInput,
} from "@t3tools/contracts/usage";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { AppRoot } from "~/AppRoot";
// The _chat layout loads ChatView lazily; importing it here keeps its first transform out of the
// first test's timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { libraosGatewayQueries, libraosTeamQueries } from "~/lib/libraosGatewayState";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import {
  answerRpc,
  ENVIRONMENT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { AmountsKeeper } from "./amounts";
import { libraosConsoleUrl } from "./libraosConsole";
import { ThreadTaskCard } from "./ThreadTaskCard";

// The socket is the only fake layer: the server's answers stand for Console's team API.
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

const owner: LibraosGatewayCredits = {
  availableUsd: 10,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Team", overage: false },
  route: null,
};
/** What Console tells a Member's key, and a Viewer's. */
const seat: LibraosGatewayCredits = {
  member: true,
  admin: { name: "Ada", email: "ada@example.com" },
  plan: {
    name: "Team",
    memberLimit: { limitPercent: 25, usedPercent: 40, resetsAt: "2027-01-01T00:00:00Z" },
  },
  route: null,
};
const plans: LibraosGatewayPlans = {
  plans: [
    {
      id: "team",
      name: "Team",
      priceUsd: 297,
      interval: "month",
      summary: "",
      state: "available",
    },
  ],
  current: null,
  manageUrl: "https://console.libraos.com/plans",
};

const account = (
  accountId: string,
  name: string,
  role: LibraosTeamAccount["role"],
  group: LibraosTeamAccount["group"],
  extra: Partial<LibraosTeamAccount> = {},
): LibraosTeamAccount => ({
  accountId,
  name,
  role,
  group,
  billingOnly: group === "managed",
  canUseModels: group === "own" || group === "member",
  plan: "Team",
  status: "ok",
  current: false,
  ...extra,
});

const JOIN_URL = "https://console.libraos.com/team/join?token=tok_";

/** A fake Console with the team API: the person's accounts, All teams, one Team and its changes. */
function fakeConsole(
  list: ReadonlyArray<LibraosTeamAccount>,
  currentId: string,
  {
    alone = false,
    canOpenTeam,
    refuseNewTeam = false,
    inviteByLink,
    signedOut = false,
  }: {
    /** The account in use has only its owner in it. */
    readonly alone?: boolean;
    /** All teams' `can_open_team`; left out as an older Console does. */
    readonly canOpenTeam?: boolean;
    /** Console refuses New team (libraos/cloud#877) whatever All teams said. */
    readonly refuseNewTeam?: boolean;
    /** The Team's "Generate invite links" (libraos/cloud#886); left out as an older Console does. */
    readonly inviteByLink?: boolean;
    /** No key is connected. */
    readonly signedOut?: boolean;
  } = {},
) {
  const state = {
    accounts: list.map((a) => ({ ...a, current: a.accountId === currentId })),
    limits: new Map<string, number | null>([["m_ann", 20]]),
    switches: [] as LibraosTeamSwitchInput[],
    invites: [] as LibraosTeamInviteInput[],
    limitChanges: [] as LibraosTeamMemberLimitInput[],
    newTeams: [] as string[],
    inviteByLink,
    inviteByLinkChanges: [] as LibraosTeamInviteByLinkInput[],
    pending: [] as LibraosTeamInvite[],
  };
  const current = () => state.accounts.find((a) => a.current)!;
  const summary = (): LibraosTeamsSummary => {
    const rows = state.accounts.map((a, i) => ({
      ...a,
      seatsUsed: a.role === "member" ? null : 1 + (i % 3),
      seatsIncluded: a.role === "member" ? null : 3,
      members: a.role === "member" ? null : i % 4,
      viewers: a.role === "member" ? null : i % 2,
      spendUsd: a.role === "member" ? null : [12.5, 30, 0, 7.25][i % 4]!,
      weeklyUsedPercent: a.role === "member" ? null : [40, 85, 100, 10][i % 4]!,
      needsAttention: a.status !== "ok",
    }));
    return {
      rows: rows.toSorted(
        (x, y) =>
          Number(y.needsAttention) - Number(x.needsAttention) || x.name.localeCompare(y.name),
      ),
      totals: {
        teams: rows.length,
        spendUsd: rows.reduce((sum, row) => sum + (row.spendUsd ?? 0), 0),
        needsAttention: rows.filter((row) => row.needsAttention).length,
      },
      ...(canOpenTeam === undefined ? {} : { canOpenTeam }),
    };
  };
  const team = (): LibraosTeam | null => {
    const now = current();
    if (now.role === "member") return null;
    return {
      account: now,
      seats: {
        used: alone ? 1 : 3,
        included: alone ? null : 3,
        extra: 0,
        extraSeatUsd: 99,
        capped: false,
        ownerTakesSeat: !now.billingOnly,
      },
      people: [
        {
          id: "owner",
          email: "inv@example.com",
          role: "owner",
          billingOnly: now.billingOnly,
          spendUsd: 0,
          usedPercent: 0,
          limitPercent: null,
          limitDefault: false,
        },
        ...(alone
          ? []
          : [
              {
                id: "m_ann",
                email: "ann@example.com",
                role: "member" as const,
                billingOnly: false,
                spendUsd: 12.5,
                usedPercent: 10,
                limitPercent: state.limits.get("m_ann") ?? null,
                limitDefault: false,
              },
              {
                id: "v_bob",
                email: "bob@example.com",
                role: "viewer" as const,
                billingOnly: false,
                spendUsd: null,
                usedPercent: null,
                limitPercent: null,
                limitDefault: false,
              },
            ]),
      ],
      invites: state.pending,
      ...(state.inviteByLink === undefined ? {} : { inviteByLink: state.inviteByLink }),
    };
  };
  const answers = [
    answerRpc(WS_METHODS.libraosGatewayStatus, () =>
      Effect.sync(() => ({
        connected: !signedOut,
        models: [],
        agentd: null,
        account: signedOut ? null : { email: "inv@example.com", workspace: current().name },
        signIn: null,
        notice: null,
      })),
    ),
    answerRpc(WS_METHODS.libraosGatewayCredits, () =>
      Effect.sync(() => (current().role === "owner" ? owner : seat)),
    ),
    answerRpc(WS_METHODS.libraosGatewayPlans, () => Effect.succeed(plans)),
    answerRpc(WS_METHODS.libraosGatewayTeamUsage, () =>
      Effect.succeed({
        resetsAt: "2027-01-01T00:00:00Z",
        members: [
          {
            email: "ann@example.com",
            owner: false,
            usedPercent: 10,
            reservedPercent: 2,
            limitPercent: 20,
            limitUsedPercent: 50,
            limitDefault: false,
          },
        ],
      }),
    ),
    answerRpc(WS_METHODS.libraosGatewayTeamAccounts, () =>
      Effect.sync(() => ({ accounts: state.accounts })),
    ),
    answerRpc(WS_METHODS.libraosGatewayTeamsSummary, () => Effect.sync(summary)),
    answerRpc(WS_METHODS.libraosGatewayTeam, () => Effect.sync(team)),
    answerRpc(WS_METHODS.libraosGatewaySwitchTeam, (input: LibraosTeamSwitchInput) =>
      Effect.sync(() => {
        state.switches.push(input);
        state.accounts = state.accounts.map((a) => ({
          ...a,
          current: a.accountId === input.accountId,
        }));
        return { account: current() };
      }),
    ),
    answerRpc(WS_METHODS.libraosGatewayTeamSetMemberLimit, (input: LibraosTeamMemberLimitInput) =>
      Effect.sync(() => {
        state.limitChanges.push(input);
        state.limits.set(input.id, input.limitPercent);
        return { id: input.id, limitPercent: input.limitPercent };
      }),
    ),
    answerRpc(WS_METHODS.libraosGatewayTeamInvite, (input: LibraosTeamInviteInput) =>
      Effect.sync((): LibraosTeamInviteResult => {
        state.invites.push(input);
        const extra = input.role === "member" ? Math.max(input.emails.length, 1) : 0;
        return {
          effect: {
            role: input.role,
            seatsLeft: input.role === "member" ? 0 : null,
            seatsIncluded: input.role === "member" ? 3 : null,
            seatsAdded: extra,
            extraSeats: extra,
            extraSeatUsd: 99,
            monthlyChangeUsd: 99 * extra,
            needsConfirm: extra > 0,
            refusal: null,
          },
          sent: input.dryRun
            ? []
            : input.emails.map((email, i) => {
                const invite = {
                  id: `inv_${state.pending.length}`,
                  email,
                  role: input.role,
                  expiresAt: "2027-01-01T00:00:00Z",
                  byLink: state.inviteByLink === true,
                };
                state.pending = [...state.pending, invite];
                return {
                  ...invite,
                  inviteUrl: invite.byLink ? `${JOIN_URL}${i}${email.split("@")[0]}` : null,
                };
              }),
          refused: [],
        };
      }),
    ),
    answerRpc(WS_METHODS.libraosGatewayTeamSetInviteByLink, (input: LibraosTeamInviteByLinkInput) =>
      Effect.sync(() => {
        state.inviteByLinkChanges.push(input);
        state.inviteByLink = input.inviteByLink;
        return { inviteByLink: input.inviteByLink };
      }),
    ),
    answerRpc(WS_METHODS.libraosGatewayNewTeam, (input: { readonly name: string }) =>
      Effect.suspend(() => {
        state.newTeams.push(input.name);
        return refuseNewTeam
          ? Effect.fail(
              new LibraosGatewayError({
                message:
                  "New teams are part of Team. Upgrade your account to Team, then open the team.",
                code: "team_plan_required",
              }),
            )
          : Effect.succeed({
              accountId: "acc_new",
              name: input.name,
              checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_1",
            });
      }),
    ),
  ];
  return Object.assign(state, {
    /** Stripe says it is paid: Console lists the Team. */
    pay: (name: string) => {
      state.accounts = [...state.accounts, account("acc_new", name, "owner", "managed")];
    },
    [Symbol.dispose]: () => {
      for (const answer of answers) answer[Symbol.dispose]();
    },
  });
}

/** The app's reads outlive one test: each test's Console is read afresh. */
function forgetTeams() {
  const target = { environmentId: ENVIRONMENT_ID, input: {} };
  appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
  appAtomRegistry.refresh(libraosGatewayQueries.credits(ENVIRONMENT_ID));
  appAtomRegistry.refresh(libraosTeamQueries.teamAccounts(target));
  appAtomRegistry.refresh(libraosTeamQueries.teamsSummary(target));
  appAtomRegistry.refresh(libraosTeamQueries.team(target));
}

async function openApp(path: string) {
  await page.viewport(1280, 900);
  forgetTeams();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return Object.assign(app, { router });
}

const button = () => page.getByTestId("sidebar-account-button");

/** Waits for the text to be in the element (regex text matchers misread here). */
async function expectText(locator: { query(): Element | null }, text: string) {
  await expect.poll(() => locator.query()?.textContent ?? "").toContain(text);
}
const menuItem = (name: string) => page.getByRole("menuitem", { name, exact: true });

const portfolio = (count: number) => [
  account("acc_own", "Lab", "owner", "own"),
  ...Array.from({ length: count - 1 }, (_, i) =>
    i === count - 2 && count > 2
      ? account("acc_view", `Viewed ${i}`, "viewer", "viewer")
      : account(`acc_${i}`, `Portfolio ${String(i + 1).padStart(2, "0")}`, "owner", "managed"),
  ),
];

it("the account button and menu with one, two and twelve teams", async () => {
  using _environment = installFakeEnvironment([]);
  {
    using _console = fakeConsole(portfolio(1), "acc_own");
    await using _app = await openApp("/");
    await expectText(button(), "INLab");
    expect(page.getByTestId("sidebar-team-count").query()).toBeNull();
    await button().click();
    await expect.element(menuItem("New team")).toBeVisible();
    expect(menuItem("All teams").query()).toBeNull();
    expect(page.getByTestId("sidebar-team-list").query()).toBeNull();
    await userEvent.keyboard("{Escape}");
  }
  {
    using _console = fakeConsole(portfolio(2), "acc_own");
    await using _app = await openApp("/");
    await expectText(button(), "Lab · Owner");
    await expectText(page.getByTestId("sidebar-team-count"), "2 teams");
    await button().click();
    const list = page.getByTestId("sidebar-team-list");
    await expect.element(list.getByText("Your account")).toBeVisible();
    await expect.element(list.getByText("Teams you manage")).toBeVisible();
    await expect.element(menuItem("Portfolio 01 Owner (billing only)")).toBeVisible();
    expect(page.getByRole("textbox", { name: "Search teams" }).query()).toBeNull();
    await expect.element(menuItem("All teams")).toBeVisible();
    await expect.element(menuItem("Invite people")).toBeVisible();
    await expect.element(menuItem("New team")).toBeVisible();
    await userEvent.keyboard("{Escape}");
  }
  using _console = fakeConsole(portfolio(12), "acc_own");
  await using _app = await openApp("/");
  await expectText(page.getByTestId("sidebar-team-count"), "12 teams");
  await button().click();
  await expect.element(page.getByText("Teams you view")).toBeVisible();
  const search = page.getByRole("textbox", { name: "Search teams" });
  await expect.element(search).toBeVisible();
  await search.fill("portfolio 1");
  await expect.element(menuItem("Portfolio 10 Owner (billing only)")).toBeVisible();
  expect(menuItem("Portfolio 02 Owner (billing only)").query()).toBeNull();
  expect(menuItem("Lab Owner").query()).toBeNull();
});

it("a Member's only team has no All teams: the menu has none and Settings → Teams opens the team", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole([account("acc_seat", "Seat team", "member", "member")], "acc_seat");
  await using app = await openApp("/");
  await expectText(button(), "Seat team · Member");
  await button().click();
  await expect.element(page.getByTestId("sidebar-team-list")).toBeVisible();
  expect(menuItem("All teams").query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  await app.router.navigate({ to: "/settings/team", search: { view: "all" } });
  await expectText(page.getByTestId("team-heading"), "Seat team · Your role: Member");
  expect(page.getByTestId("all-teams-totals").query()).toBeNull();
  expect(page.getByRole("tab", { name: "All teams" }).query()).toBeNull();
});

it("switching from the menu says which team is in use, and the button follows", async () => {
  using _environment = installFakeEnvironment([]);
  using console = fakeConsole(portfolio(3), "acc_own");
  await using _app = await openApp("/");
  await button().click();
  await menuItem("Portfolio 01 Owner (billing only)").click();
  await expect.element(page.getByText("Now using Portfolio 01")).toBeVisible();
  expect(console.switches).toEqual([{ accountId: "acc_0" }]);
  await expectText(button(), "Portfolio 01 · Owner (billing only)");
  await button().click();
  await expect
    .element(page.getByText("This account doesn't use LibraOS models").first())
    .toBeVisible();
});

const allTeamsNames = () =>
  Array.from(
    document.querySelectorAll('[data-testid="all-teams-row"] button'),
    (node) => node.textContent,
  );

it("All teams totals what was charged to credits, and from six teams sorts by attention, name or spend", async () => {
  using _environment = installFakeEnvironment([]);
  const list = portfolio(6);
  list[2] = { ...list[2]!, status: "payment_failed" };
  using _console = fakeConsole(list, "acc_own");
  await using _app = await openApp("/settings/team");
  // Two or more teams open on All teams.
  await expect.element(page.getByTestId("all-teams-totals")).toBeVisible();
  await expectText(
    page.getByTestId("all-teams-totals"),
    "6 teams · $92.25 charged to credits this month · 1 needs attention",
  );
  await expectText(page.getByTestId("all-teams-table"), "Charged to credits");
  const names = allTeamsNames;
  expect(names()).toEqual([
    "Portfolio 02",
    "Lab",
    "Portfolio 01",
    "Portfolio 03",
    "Portfolio 04",
    "Viewed 4",
  ]);
  await expect.element(page.getByText("Payment failed")).toBeVisible();
  const bars = Array.from(document.querySelectorAll('[data-testid="weekly-bar"]'), (bar) =>
    bar.getAttribute("data-tone"),
  );
  expect(bars).toContain("warning");
  expect(bars).toContain("used");

  await page.getByRole("button", { name: "Spend", exact: true }).click();
  expect(names()).toEqual([
    "Portfolio 01",
    "Viewed 4",
    "Lab",
    "Portfolio 04",
    "Portfolio 03",
    "Portfolio 02",
  ]);
  await page.getByRole("button", { name: "Name", exact: true }).click();
  expect(names()).toEqual([
    "Lab",
    "Portfolio 01",
    "Portfolio 02",
    "Portfolio 03",
    "Portfolio 04",
    "Viewed 4",
  ]);
  await page.getByRole("searchbox", { name: "Search teams" }).fill("view");
  expect(names()).toEqual(["Viewed 4"]);
});

it("All teams with fewer than six teams has no search or sort, and no spend on a Member's row", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole(
    [...portfolio(3), account("acc_seat", "Seat team", "member", "member")],
    "acc_own",
    { canOpenTeam: true },
  );
  await using _app = await openApp("/settings/team");
  await expectText(
    page.getByTestId("all-teams-totals"),
    "4 teams · $42.50 charged to credits this month",
  );
  expect(allTeamsNames()).toEqual(["Lab", "Portfolio 01", "Seat team", "Viewed 1"]);
  expect(page.getByRole("searchbox", { name: "Search teams" }).query()).toBeNull();
  expect(page.getByRole("group", { name: "Sort teams" }).query()).toBeNull();
  await expect.element(page.getByRole("button", { name: "New team" })).toBeVisible();
  const seat = page.getByTestId("all-teams-row").filter({ hasText: "Seat team" });
  expect(seat.element().textContent).not.toContain("$");
});

it("the owner changes a member's limit in place", async () => {
  using _environment = installFakeEnvironment([]);
  using console = fakeConsole(portfolio(2), "acc_0");
  await using _app = await openApp("/settings/team?view=team");
  await expectText(
    page.getByTestId("team-heading"),
    "Portfolio 01 · Your role: Owner (billing only)",
  );
  await expectText(page.getByTestId("team-seats"), "3 of 3 seats used");
  const ann = page.getByTestId("team-person").filter({ hasText: "ann@example.com" });
  await expectText(ann, "$12.50 Cloud Workers this month");
  await expect.element(ann.getByText("Used 10% of the team allowance")).toBeVisible();
  await expect
    .element(
      ann.getByText("Limit: 20% of the allowance (50% of it used) · 2% reserved by running jobs", {
        exact: true,
      }),
    )
    .toBeVisible();
  await page.getByRole("button", { name: "Change the limit of ann@example.com" }).click();
  const field = page.getByRole("textbox", { name: "Limit of ann@example.com, in percent" });
  await field.fill("35");
  await ann.getByRole("button", { name: "Save" }).click();
  await expect.element(ann.getByText(/^Limit: 35% of the allowance/)).toBeVisible();
  expect(console.limitChanges).toEqual([{ id: "m_ann", limitPercent: 35 }]);
  // A Viewer uses no models: no limit to change.
  const bob = page.getByTestId("team-person").filter({ hasText: "bob@example.com" });
  expect(bob.getByRole("button", { name: /Change the limit/ }).query()).toBeNull();
  await expectText(page.getByTestId("your-seat"), "You manage Portfolio 01");
});

it("Invite prices the seats before sending, and a Viewer is free", async () => {
  using _environment = installFakeEnvironment([]);
  using console = fakeConsole(portfolio(2), "acc_0");
  await using _app = await openApp("/settings/team?view=team&invite=1");
  const dialog = page.getByRole("dialog", { name: "Invite people to Portfolio 01" });
  await expect.element(dialog).toBeVisible();
  await expectText(
    dialog.getByTestId("invite-role-member"),
    "Uses models. Takes a seat (0 of 3 left).",
  );
  await expectText(
    dialog.getByTestId("invite-role-viewer"),
    "Sees usage and billing. Can't change anything. Free, no seat.",
  );
  await dialog.getByRole("textbox", { name: "Email addresses" }).fill("a@x.com, b@x.com");
  await expectText(dialog.getByTestId("invite-effect"), "Adds 2 extra seats: +$198/month.");
  await expect
    .element(dialog.getByRole("button", { name: "Invite and pay +$198/month" }))
    .toBeVisible();
  expect(console.invites.every((invite) => invite.dryRun)).toBe(true);

  await dialog.getByTestId("invite-role-viewer").click();
  await expectText(
    dialog.getByTestId("invite-effect"),
    "Viewers take no seat, so nothing changes on the bill.",
  );
  const emails = dialog.getByRole("textbox", { name: "Email addresses" });
  await emails.fill("a@x.com");
  await expect.element(dialog.getByRole("button", { name: "Invite as Viewer" })).toBeVisible();
  await emails.fill("a@x.com, b@x.com");
  await dialog.getByRole("button", { name: "Invite 2 as Viewers" }).click();
  await expect.element(page.getByText("Invited 2 people to Portfolio 01")).toBeVisible();
  expect(console.invites.filter((invite) => !invite.dryRun)).toEqual([
    {
      emails: ["a@x.com", "b@x.com"],
      role: "viewer",
      dryRun: false,
      confirmExtraSeat: false,
    },
  ]);
});

it("the owner sets Generate invite links; a Viewer, a Member and an older Console see no setting", async () => {
  using _environment = installFakeEnvironment([]);
  {
    // A Console from before the setting.
    using _console = fakeConsole(portfolio(2), "acc_0");
    await using _app = await openApp("/settings/team?view=team");
    await expectText(page.getByTestId("team-seats"), "3 of 3 seats used");
    await expect.element(page.getByTestId("your-seat")).toBeVisible();
    expect(page.getByTestId("invite-by-link").query()).toBeNull();
  }
  {
    using _console = fakeConsole(portfolio(3), "acc_view", { inviteByLink: true });
    await using _app = await openApp("/settings/team?view=team");
    await expectText(page.getByTestId("team-heading"), "Viewed 1 · Your role: Viewer");
    await expectText(page.getByTestId("team-people"), "ann@example.com");
    expect(page.getByTestId("invite-by-link").query()).toBeNull();
  }
  {
    using _console = fakeConsole(
      [account("acc_seat", "Seat team", "member", "member")],
      "acc_seat",
      { inviteByLink: true },
    );
    await using _app = await openApp("/settings/team?view=team");
    await expectText(page.getByTestId("team-heading"), "Seat team · Your role: Member");
    expect(page.getByTestId("invite-by-link").query()).toBeNull();
  }
  using console = fakeConsole(portfolio(2), "acc_0", { inviteByLink: false });
  await using _app = await openApp("/settings/team?view=team");
  const setting = page.getByRole("checkbox", { name: "Generate invite links" });
  await expect.element(setting).not.toBeChecked();
  await expectText(
    page.getByTestId("invite-by-link"),
    "Invites give you a link to share instead of an email.",
  );
  expect(page.getByTestId("invite-links-warning").query()).toBeNull();
  await setting.click();
  await expect.element(setting).toBeChecked();
  await expect
    .poll(() => page.getByTestId("invite-links-warning").query()?.textContent)
    .toBe(
      "Each link is shown once, and anyone who has it can join as that person. Share it only with them.",
    );
  expect(console.inviteByLinkChanges).toEqual([{ inviteByLink: true }]);
  await setting.click();
  await expect.element(setting).not.toBeChecked();
  expect(console.inviteByLinkChanges).toEqual([{ inviteByLink: true }, { inviteByLink: false }]);
  expect(page.getByTestId("invite-links-warning").query()).toBeNull();
});

it("inviting with links on shows each link once, with Copy and Copy all, and keeps none", async () => {
  using _environment = installFakeEnvironment([]);
  using console = fakeConsole(portfolio(2), "acc_0", { inviteByLink: true });
  using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await using _app = await openApp("/settings/team?view=team&invite=1");
  const form = page.getByRole("dialog", { name: "Invite people to Portfolio 01" });
  await expectText(form, "You get a link for each person. A link works once, for 7 days.");
  await form.getByTestId("invite-role-viewer").click();
  await form.getByRole("textbox", { name: "Email addresses" }).fill("a@x.com, b@x.com");
  await form.getByRole("button", { name: "Generate 2 invite links" }).click();

  const dialog = page.getByRole("dialog", { name: "Invite links for Portfolio 01" });
  await expect.element(dialog).toBeVisible();
  await expectText(
    dialog.getByTestId("invite-links-warning"),
    "Each link is shown once, and anyone who has it can join as that person. Share it only with them.",
  );
  const rows = dialog.getByTestId("invite-link");
  await expect
    .poll(() => rows.all().map((row) => row.element().textContent))
    .toEqual([`a@x.comCopy${JOIN_URL}0a`, `b@x.comCopy${JOIN_URL}1b`]);
  // Links are not "Invited": nobody was told anything yet.
  expect(page.getByText("Invited 2 people to Portfolio 01").query()).toBeNull();

  await dialog.getByRole("button", { name: "Copy the link for b@x.com" }).click();
  await expect.poll(() => write.mock.calls.at(-1)?.[0]).toBe(`${JOIN_URL}1b`);
  await dialog.getByRole("button", { name: "Copy all" }).click();
  await expect
    .poll(() => write.mock.calls.at(-1)?.[0])
    .toBe(`a@x.com\t${JOIN_URL}0a\nb@x.com\t${JOIN_URL}1b`);

  // The pending invites say they went as links.
  const pending = page.getByTestId("team-people").getByText("Link", { exact: true });
  await expect.poll(() => pending.all().length).toBe(2);

  await dialog.getByRole("button", { name: "Done" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  // Nothing keeps a link: not the page, not storage.
  expect(document.body.textContent).not.toContain("tok_");
  for (const storage of [localStorage, sessionStorage]) {
    for (let i = 0; i < storage.length; i++) {
      expect(storage.getItem(storage.key(i)!) ?? "").not.toContain("tok_");
    }
  }
  expect(console.invites.filter((invite) => !invite.dryRun)).toHaveLength(1);
});

it("a Viewer sees the team with one banner line and no controls", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole(portfolio(3), "acc_view");
  await using _app = await openApp("/settings/team?view=team");
  await expectText(page.getByTestId("team-heading"), "Viewed 1 · Your role: Viewer");
  await expect
    .poll(() => page.getByTestId("viewer-banner").query()?.textContent)
    .toBe("You can see this team's usage. Only its owner can make changes.");
  await expectText(page.getByTestId("team-people"), "ann@example.com");
  for (const name of [/Invite people/, /Change the limit/, /^Remove$/, /^Revoke$/]) {
    expect(page.getByRole("button", { name }).query()).toBeNull();
  }
  expect(page.getByTestId("your-seat").query()).toBeNull();
});

it("an own account not on Team offers only Upgrade to Team: no New team, and nothing to manage", async () => {
  using _environment = installFakeEnvironment([]);
  // An older Console: who may open a team is read from the plan.
  using _console = fakeConsole(
    [account("acc_own", "inv@example.com", "owner", "own", { plan: "Plus" })],
    "acc_own",
    { alone: true },
  );
  await using app = await openApp("/");
  await button().click();
  await expect.element(menuItem("Settings")).toBeVisible();
  expect(menuItem("New team").query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  // A link to New team opens nothing.
  await app.router.navigate({ to: "/settings/team", search: { new: true } });
  await expectText(page.getByTestId("team-heading"), "inv@example.com · Your role: Owner");
  const card = page.getByTestId("not-on-team");
  await expectText(card, "Your account is not on Team.");
  await expectText(
    card,
    "This account becomes the team: you take a seat and use LibraOS models with the people you invite.",
  );
  expect(card.element().textContent).not.toContain("separate team");
  await expect
    .element(card.getByRole("link", { name: "Upgrade to Team" }))
    .toHaveAttribute("href", libraosConsoleUrl("/team"));
  expect(card.getByRole("button").all()).toHaveLength(0);
  expect(page.getByRole("dialog", { name: "New team" }).query()).toBeNull();
  for (const testId of ["team-seats", "your-seat", "team-people"]) {
    expect(page.getByTestId(testId).query()).toBeNull();
  }
  for (const name of [/Invite people/, /Change the limit/, /Give my seat/]) {
    expect(page.getByRole("button", { name }).query()).toBeNull();
  }
});

it("Console's can_open_team false hides New team in the menu and All teams, and its link opens nothing", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole(portfolio(3), "acc_own", { canOpenTeam: false });
  await using app = await openApp("/");
  await button().click();
  await expect.element(menuItem("All teams")).toBeVisible();
  // The plan reads Team: New team shows until Console's word is read.
  await expect.poll(() => menuItem("New team").query()).toBeNull();
  await userEvent.keyboard("{Escape}");
  await app.router.navigate({ to: "/settings/team", search: { view: "all" } });
  await expect.element(page.getByTestId("all-teams-table")).toBeVisible();
  expect(page.getByRole("button", { name: "New team" }).query()).toBeNull();
  // A link to New team opens nothing: the team view instead.
  await app.router.navigate({ to: "/settings/team", search: { view: "all", new: true } });
  await expectText(page.getByTestId("team-heading"), "Lab · Your role: Owner");
  expect(page.getByRole("dialog", { name: "New team" }).query()).toBeNull();
});

it("a New team Console refuses anyway shows Console's words", async () => {
  using _environment = installFakeEnvironment([]);
  using console = fakeConsole(portfolio(2), "acc_own", { refuseNewTeam: true });
  const tab = { opener: {} as unknown, location: { href: "" }, close: vi.fn() };
  const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  await using _app = await openApp("/settings/team?new=1");
  const dialog = page.getByRole("dialog", { name: "New team" });
  await dialog.getByRole("textbox", { name: "Team name" }).fill("Gamma");
  await dialog.getByRole("button", { name: "Continue to checkout" }).click();
  await expectText(
    dialog.getByRole("alert"),
    "New teams are part of Team. Upgrade your account to Team, then open the team.",
  );
  expect(console.newTeams).toEqual(["Gamma"]);
  expect(tab.close).toHaveBeenCalledOnce();
  open.mockRestore();
});

it("an own account on Team with only its owner is managed as before, its one seat singular", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole(
    [account("acc_own", "inv@example.com", "owner", "own", { plan: "Team" })],
    "acc_own",
    { alone: true },
  );
  await using _app = await openApp("/settings/team");
  await expectText(page.getByTestId("team-seats"), "1 seat used");
  await expect.element(page.getByRole("button", { name: "Invite people" })).toBeVisible();
  await expectText(page.getByTestId("your-seat"), "You use 1 seat.");
  await expectText(page.getByTestId("team-people"), "inv@example.com");
  expect(page.getByTestId("not-on-team").query()).toBeNull();
});

it("New team opens Stripe's checkout, then switches to the paid team and opens Invite", async () => {
  using _environment = installFakeEnvironment([]);
  // An older Console: New team follows the account in use, which turns to the new team once paid.
  using console = fakeConsole(portfolio(2), "acc_own");
  const tab = { opener: {} as unknown, location: { href: "" }, close: vi.fn() };
  const open = vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  await using app = await openApp("/");
  await button().click();
  await menuItem("New team").click();
  const dialog = page.getByRole("dialog", { name: "New team" });
  await expectText(
    dialog.getByTestId("new-team-price"),
    "Team: $297/month, 3 seats included; you don't use a seat.",
  );
  await dialog.getByRole("textbox", { name: "Team name" }).fill("Gamma");
  await dialog.getByRole("button", { name: "Continue to checkout" }).click();
  await expect.element(dialog.getByText(/Finish paying for Gamma in your browser/)).toBeVisible();
  expect(console.newTeams).toEqual(["Gamma"]);
  expect(open).toHaveBeenCalledOnce();
  expect(tab.location.href).toBe("https://checkout.stripe.com/c/pay/cs_test_1");

  console.pay("Gamma");
  window.dispatchEvent(new Event("focus"));
  window.dispatchEvent(new Event("focus"));
  await expect.element(page.getByText("Now using Gamma")).toBeVisible();
  expect(console.switches).toEqual([{ accountId: "acc_new" }]);
  await expect.element(page.getByRole("dialog", { name: "Invite people to Gamma" })).toBeVisible();
  expect(app.router.state.location.pathname).toBe("/settings/team");
  open.mockRestore();
});

const usageBucket = (day: UsageBucket["day"], extra: Partial<UsageBucket>): UsageBucket => ({
  day,
  provider: "claude",
  model: "claude-opus-5-5",
  totals: {
    uncachedInputTokens: 300_000,
    cachedInputTokens: 600_000,
    cacheCreationTokens: 50_000,
    outputTokens: 50_000,
    reasoningTokens: 0,
  },
  costUsd: 12.34,
  cacheSavingsUsd: 3.21,
  categoryCostUsd: { input: 5, cacheRead: 2.34, cacheWrite: 1, output: 4 },
  fastCostUsd: 2,
  speedPremiumUsd: 1,
  costSource: "modelPriced",
  records: 10,
  unpricedRecords: 1,
  unpricedTokens: 10_000,
  sessions: 3,
  ...extra,
});

/** Two agents' use on the window's last day, priced on this computer. */
const usageAnswer = () =>
  answerRpc(WS_METHODS.serverGetUsageSummary, (input: UsageSummaryInput) =>
    Effect.succeed({
      contractVersion: USAGE_CONTRACT_VERSION,
      readAt: "2026-12-23T12:00:00.000Z",
      timeZone: input.timeZone,
      sinceDay: input.sinceDay,
      untilDay: input.untilDay,
      buckets: [
        usageBucket(input.untilDay, {}),
        usageBucket(input.untilDay, { provider: "codex", model: "gpt-5.5", costUsd: 4.56 }),
      ],
      sources: (["claude", "codex"] as const).map((provider) => ({
        fingerprint: {
          hostId: "render",
          provider,
          resolvedHomePath: `/home/render/.${provider}`,
          volumeId: provider,
        },
        status: "ok" as const,
        scannedFiles: 1,
        skippedFiles: 0,
        malformedRecords: 0,
        distinctSessions: 3,
        message: null,
      })),
      pricing: { status: "fresh", source: "test", fetchedAt: null, knownModels: 2 },
      scanDurationMs: 1,
    } satisfies UsageSummary),
  );

/** The page opened on Cost the last time it was used here. */
const costChosenBefore = () =>
  localStorage.setItem(
    "t3code:usage-page-preferences:v1",
    JSON.stringify({ metric: "cost", windowDays: 30 }),
  );

const AMOUNT = /[$€£]\s?\d|\d\s?[$€£]/;
const usagePage = () => page.getByRole("dialog", { name: "Usage", exact: true });
const usageMetric = (name: string) =>
  usagePage().getByRole("group", { name: "Usage metric" }).getByRole("button", { name });

it.each([
  ["the owner", account("acc_own", "Lab", "owner", "own"), false],
  ["a manager", account("acc_0", "Portfolio 01", "owner", "managed"), false],
  ["a Viewer", account("acc_view", "Viewed 1", "viewer", "viewer"), false],
  ["someone signed out", account("acc_own", "Lab", "owner", "own"), true],
])("the Usage page shows %s its costs, as they left it", async (_who, own, signedOut) => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole([own], own.accountId, { signedOut });
  using _usage = usageAnswer();
  costChosenBefore();
  await using _app = await openApp("/usage");
  await expectText(usagePage(), "$16.90");
  await expect.element(usageMetric("Cost")).toHaveAttribute("aria-pressed", "true");
  for (const text of ["Cost by type", "Cost by speed", "Cache savings"]) {
    await expect.element(usagePage().getByText(text, { exact: true })).toBeVisible();
  }
  await usageMetric("Tokens").click();
  await expectText(usagePage(), "50.0% of tokens · $12.34");
  await usagePage().getByRole("button", { name: "claude-opus-5-5" }).click();
  const model = page.getByRole("dialog", { name: "claude-opus-5-5" });
  await expect.element(model.getByText("Per 1M tokens")).toBeVisible();
  await expect.element(model.getByRole("button", { name: "Set price" })).toBeVisible();
});

it("the Usage page shows a team member tokens, shares and limits, and no amount anywhere", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole([account("acc_seat", "Seat team", "member", "member")], "acc_seat");
  using _usage = usageAnswer();
  costChosenBefore();
  await using _app = await openApp("/usage");
  await expect.element(usageMetric("Tokens")).toHaveAttribute("aria-pressed", "true");
  await expect.element(usagePage().getByText("2M", { exact: true }).first()).toBeVisible();
  await expect
    .element(usagePage().getByText("50.0% of tokens", { exact: true }).first())
    .toBeVisible();
  await expect.element(usagePage().getByText(/6 sessions/)).toBeVisible();
  const noAmount = (element: Element) => {
    expect(element.textContent).not.toMatch(AMOUNT);
    expect(element.textContent).not.toMatch(/cost|price|savings/i);
  };
  noAmount(usagePage().element());

  await usagePage().getByRole("button", { name: "Day", exact: true }).click();
  await expect
    .element(usagePage().getByRole("region", { name: "Usage breakdown by time" }))
    .toBeVisible();
  noAmount(usagePage().element());
  // The keyboard's way to Cost is closed too.
  await userEvent.keyboard("c");
  await expect.element(usageMetric("Tokens")).toHaveAttribute("aria-pressed", "true");
  noAmount(usagePage().element());

  await usagePage().getByRole("button", { name: "Model", exact: true }).click();
  await usagePage().getByRole("button", { name: "claude-opus-5-5" }).click();
  const model = page.getByRole("dialog", { name: "claude-opus-5-5" });
  await expect.element(model.getByText("Tokens by type")).toBeVisible();
  noAmount(model.element());
  await userEvent.keyboard("{Escape}");

  await usagePage().getByRole("button", { name: "All environments" }).click();
  await expect.element(page.getByRole("menu")).toBeVisible();
  noAmount(page.getByRole("menu").element());
  await userEvent.keyboard("{Escape}");

  await usageMetric("Limits").click();
  await expect.element(usagePage().getByText(/^Your limit: 25%/)).toBeVisible();
  noAmount(usagePage().element());
});

const TASK = "hof-c357b80b83";

/** A finished task of LibraOS Engine's: what it cost, and its cap. */
const taskAnswers = () => {
  const task: AgentdTask = {
    id: TASK,
    title: "Add a line to the README",
    goal: "Add a line to the README",
    state: "done",
    workerState: null,
    workerTool: "claude",
    runsOn: "local",
    accept: [],
    check: null,
    verdict: null,
    costUsd: 0.04,
    costEstimate: false,
    budget: "60m,$5",
    budgetState: null,
    branch: null,
    note: null,
    project: null,
    hasLog: false,
    started: null,
    created: null,
    queuedSince: null,
    startFolder: null,
    updated: null,
  };
  const stack = new DisposableStack();
  stack.use(answerRpc(WS_METHODS.agentdTask, () => Effect.succeed(task)));
  stack.use(answerRpc(WS_METHODS.agentdSubscribeTasks, () => Stream.succeed([])));
  return stack;
};

/** The task's card in an app that has just started: nothing is read yet. */
const taskCard = () =>
  render(
    <RegistryProvider>
      <AmountsKeeper />
      <ThreadTaskCard
        threadRef={{ environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("task-card-thread") }}
        offer={{ id: TASK, placement: "local" }}
        canOperate
      />
    </RegistryProvider>,
  );
const card = () => page.getByRole("region", { name: "Task handed to a worker" });

it.each([
  ["the owner", account("acc_own", "Lab", "owner", "own"), false, true],
  ["a Viewer", account("acc_view", "Viewed 1", "viewer", "viewer"), false, true],
  ["someone signed out", account("acc_own", "Lab", "owner", "own"), true, true],
  ["a team member", account("acc_seat", "Seat team", "member", "member"), false, false],
])("a task card and its cost for %s", async (_who, own, signedOut, amounts) => {
  localStorage.clear();
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole([own], own.accountId, { signedOut });
  using _task = taskAnswers();
  await using _card = await taskCard();
  if (amounts) {
    await expectText(card(), "cap 60m,$5");
    await expectText(card(), "US$0.04");
  } else {
    await expectText(card(), "cap 60mResult");
    expect(card().element().textContent).not.toMatch(AMOUNT);
  }
});

it("after a start, a member remembered sees no amount until LibraOS answers, and nobody else waits", async () => {
  localStorage.clear();
  using _environment = installFakeEnvironment([]);
  using _task = taskAnswers();
  {
    using _console = fakeConsole(
      [account("acc_seat", "Seat team", "member", "member")],
      "acc_seat",
    );
    await using _card = await taskCard();
    await expectText(card(), "cap 60mResult");
  }
  // The next start: the computer doesn't say who is signed in.
  using _silent = answerRpc(WS_METHODS.libraosGatewayStatus, () => Effect.never);
  {
    await using _card = await taskCard();
    await expectText(card(), "cap 60mResult");
    expect(card().element().textContent).not.toMatch(AMOUNT);
  }
  // It says who, but LibraOS can't be read: as last known.
  {
    using _console = fakeConsole(
      [account("acc_seat", "Seat team", "member", "member")],
      "acc_seat",
    );
    const failed = () => Effect.fail(new LibraosGatewayError({ message: "Try again later." }));
    using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, failed);
    using _accounts = answerRpc(WS_METHODS.libraosGatewayTeamAccounts, failed);
    await using _card = await taskCard();
    await expectText(card(), "cap 60mResult");
    expect(card().element().textContent).not.toMatch(AMOUNT);
  }
  // Never signed in here: the same silence hides nothing.
  localStorage.clear();
  await using _card = await taskCard();
  await expectText(card(), "US$0.04");
});

it("switching from an own account to a team as its member hides the amounts without a restart", async () => {
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole(
    [
      account("acc_own", "Lab", "owner", "own"),
      account("acc_seat", "Seat team", "member", "member"),
    ],
    "acc_own",
  );
  using _usage = usageAnswer();
  costChosenBefore();
  await using app = await openApp("/usage");
  await expectText(usagePage(), "$16.90");
  await app.router.navigate({ to: "/" });
  await button().click();
  await menuItem("Seat team Member").click();
  await expect.element(page.getByText("Now using Seat team")).toBeVisible();
  await app.router.navigate({ to: "/usage" });
  await expect.element(usageMetric("Tokens")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => usagePage().query()?.textContent ?? "$1").not.toMatch(AMOUNT);
  expect(usageMetric("Cost").query()).toBeNull();
});

const own = account("acc_own", "Lab", "owner", "own");
const memberSeat = account("acc_seat", "Seat team", "member", "member");
const OWN = "inv@example.com\nLab";
const SEAT = "inv@example.com\nSeat team";

/** What this browser keeps between starts: who was signed in, and which accounts were a member's. */
const KEPT = "libraos:team-member:v1";
const keep = (last: string, member: Readonly<Record<string, boolean>>) =>
  localStorage.setItem(KEPT, JSON.stringify({ last, member }));
const kept = (): { last?: string | null; member?: Record<string, boolean> } =>
  JSON.parse(localStorage.getItem(KEPT) ?? "{}");

const unanswered = () => Effect.never;
const refused = () => Effect.fail(new LibraosGatewayError({ message: "Try again later." }));

it.each([
  ["a team member", memberSeat, false],
  ["the owner", own, true],
])(
  "an account never seen here shows no amount until LibraOS says its role: %s",
  async (_who, account, amounts) => {
    localStorage.clear();
    using _environment = installFakeEnvironment([]);
    using _console = fakeConsole([account], account.accountId);
    using _task = taskAnswers();
    const asked = Promise.withResolvers<void>();
    const said = Promise.withResolvers<void>();
    using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, () => {
      asked.resolve();
      return Effect.promise(() => said.promise).pipe(Effect.as(amounts ? owner : seat));
    });
    using _accounts = answerRpc(WS_METHODS.libraosGatewayTeamAccounts, unanswered);
    await using _card = await taskCard();
    await asked.promise;
    await expectText(card(), "cap 60mResult");
    expect(card().element().textContent).not.toMatch(AMOUNT);
    said.resolve();
    if (amounts) await expectText(card(), "US$0.04");
    else expect(card().element().textContent).not.toMatch(AMOUNT);
  },
);

it("a member whose role can't be read is still who is signed in at the next start", async () => {
  localStorage.clear();
  keep(OWN, { [OWN]: false, [SEAT]: true });
  using _environment = installFakeEnvironment([]);
  using _task = taskAnswers();
  {
    using _console = fakeConsole([memberSeat], memberSeat.accountId);
    using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, refused);
    using _accounts = answerRpc(WS_METHODS.libraosGatewayTeamAccounts, refused);
    await using _card = await taskCard();
    await vi.waitFor(() => expect(kept().last).toBe(SEAT));
  }
  using _silent = answerRpc(WS_METHODS.libraosGatewayStatus, unanswered);
  await using _card = await taskCard();
  await expectText(card(), "cap 60mResult");
  expect(card().element().textContent).not.toMatch(AMOUNT);
});

it("a switch to a team as its member hides the amounts before the computer says who is signed in", async () => {
  localStorage.clear();
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole([own, memberSeat], own.accountId);
  using _usage = usageAnswer();
  costChosenBefore();
  await using app = await openApp("/usage");
  await expectText(usagePage(), "$16.90");
  await app.router.navigate({ to: "/" });
  await button().click();
  using _slow = answerRpc(WS_METHODS.libraosGatewayStatus, unanswered);
  await menuItem("Seat team Member").click();
  await expect.element(page.getByText("Now using Seat team")).toBeVisible();
  await app.router.navigate({ to: "/usage" });
  await expect.element(usagePage().getByText(/6 sessions/)).toBeVisible();
  expect(usagePage().element().textContent).not.toMatch(AMOUNT);
});

it.each([
  ["a team they view", account("acc_view", "Viewed 1", "viewer", "viewer")],
  ["their own account", own],
])(
  "another client's switch from %s to a team as its member reads the role again",
  async (_from, from) => {
    localStorage.clear();
    using _environment = installFakeEnvironment([]);
    using console = fakeConsole([from, memberSeat], from.accountId);
    using _usage = usageAnswer();
    costChosenBefore();
    await using _app = await openApp("/usage");
    await expectText(usagePage(), "$16.90");
    const switchElsewhere = (accountId: string) => {
      console.accounts = console.accounts.map((each) => ({
        ...each,
        current: each.accountId === accountId,
      }));
      // As when the server's agents have the other key: only the status is read again for it.
      appAtomRegistry.refresh(libraosGatewayQueries.status(ENVIRONMENT_ID));
    };
    switchElsewhere(memberSeat.accountId);
    await vi.waitFor(() => expect(kept().member?.[SEAT]).toBe(true));
    await expect.element(usageMetric("Tokens")).toHaveAttribute("aria-pressed", "true");
    expect(usagePage().element().textContent).not.toMatch(AMOUNT);

    switchElsewhere(from.accountId);
    await expectText(usagePage(), "$16.90");
    // Back as a member while LibraOS doesn't answer: the answers for the other account don't count.
    using _credits = answerRpc(WS_METHODS.libraosGatewayCredits, unanswered);
    using _accounts = answerRpc(WS_METHODS.libraosGatewayTeamAccounts, unanswered);
    switchElsewhere(memberSeat.accountId);
    await vi.waitFor(() => expect(kept().last).toBe(SEAT));
    expect(kept().member?.[SEAT]).toBe(true);
    expect(usagePage().element().textContent).not.toMatch(AMOUNT);
  },
);

it("Settings → Automations shows a team member a dollar cap only where they turn it on", async () => {
  localStorage.clear();
  using _environment = installFakeEnvironment([]);
  using _console = fakeConsole([memberSeat], memberSeat.accountId);
  const schedule = (name: string, enabled: boolean): AgentdSchedule => ({
    name,
    source: "engine",
    where: "local",
    state: enabled ? "enabled" : "disabled",
    enabled,
    cron: "0 9 * * 1-5",
    timezone: "UTC",
    nextDue: null,
    lastRun: null,
    clock: "local",
    owner: null,
    goal: "Review dependencies",
    repo: null,
    problem: enabled ? "this schedule's runs spent $4.10 of max_spend $5.00 in the last 30d" : null,
    digest: "3298b4d4aa70",
    definition: [
      { key: "budget", value: "30m,$2" },
      { key: "max_spend", value: "$5" },
      { key: "spend_window", value: "30d" },
    ],
  });
  using _schedules = answerRpc(WS_METHODS.agentdSchedules, () =>
    Effect.succeed({
      state: "listed",
      canDraft: true,
      schedules: [schedule("deps-on", true), schedule("deps-off", false)],
    }),
  );
  await using _app = await openApp("/settings/automations");
  await vi.waitFor(() => expect(kept().member?.[SEAT]).toBe(true));
  const on = page.getByRole("listitem", { name: "deps-on" });
  await expect.element(on.getByRole("button", { name: "Disable" })).toBeVisible();
  await expectText(on, "budget:30m");
  expect(on.element().textContent).not.toMatch(AMOUNT);
  const off = page.getByRole("listitem", { name: "deps-off" });
  await expect.element(off.getByRole("button", { name: "Enable" })).toBeVisible();
  await expectText(off, "budget:30m,$2max_spend:$5spend_window:30d");
});
