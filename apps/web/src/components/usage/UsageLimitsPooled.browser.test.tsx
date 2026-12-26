<<<<<<< HEAD
import {
  type AgentdCloudPlanUsage,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { libraosLimitAccount } from "@t3tools/shared/usageLimits";
import { libraosCopy } from "@t3tools/shared/usageLimitsCopy";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

it("shows allowance windows, worker minutes, or both as reported by LibraOS", async () => {
  const now = Date.parse(checkedAt);
  const monthEndsAt = "2026-11-01T00:00:00Z";
  const minutes = {
    name: null,
    includedMinutes: 300,
    usedMinutes: null,
    reservedMinutes: null,
    leftMinutes: 240,
    monthEndsAt,
  };
  const percentages = {
    reservedPercent: 3,
    windows: [
      { name: "5h", usedPercent: 60, resetsAt: "2026-10-25T20:00:00Z" },
      { name: "7d", usedPercent: 0, resetsAt: null },
      { name: "month", usedPercent: 12.5, resetsAt: monthEndsAt },
    ],
  } as const;
  const limits = (plan: AgentdCloudPlanUsage) => {
    const account = libraosLimitAccount(
      { checkedAt: now, balanceUsd: 8.5, plan },
      { environmentId: EnvironmentId.make("desk"), label: "Desk" },
      libraosCopy(),
    );
    return <UsageLimitsPooled presentations={new Map()} extraAccounts={[account!]} now={now} />;
  };

  await using screen = await render(
    limits({ ...minutes, ...percentages, includedMinutes: null, leftMinutes: null }),
  );
  const allowance = screen.getByRole("region", { name: "Plan allowance" });
  await expect
    .element(allowance.getByText("Shared by model use and Cloud Worker time."))
    .toBeVisible();
  await expect.element(allowance.getByText("5-hour", { exact: true })).toBeVisible();
  await expect.element(allowance.getByText("Weekly", { exact: true })).toBeVisible();
  await expect.element(allowance.getByText("Monthly", { exact: true })).toBeVisible();
  await expect.element(allowance.getByText("60% used")).toBeVisible();
  await expect.element(allowance.getByText("0% used", { exact: true })).toBeVisible();
  await expect.element(allowance.getByText("12.5% used")).toBeVisible();
  expect(
    allowance
      .getByText(/^Resets /)
      .all()
      .map((time) => time.element().getAttribute("datetime")),
  ).toEqual(["2026-10-25T20:00:00Z", monthEndsAt]);
  await expect.element(allowance.getByText("3% reserved by open jobs")).toBeVisible();
  await expect.element(screen.getByText("$8.50 credit")).toBeVisible();
  await expect.element(allowance.getByText(/\$/)).not.toBeInTheDocument();
  await expect.element(screen.getByText("Worker minutes", { exact: true })).not.toBeInTheDocument();

  await screen.rerender(limits({ ...minutes, ...percentages }));
  await expect.element(allowance.getByText("For model use.")).toBeVisible();
  await expect.element(allowance.getByText("3% reserved by open jobs")).toBeVisible();
  await expect.element(screen.getByText("240 of 300 min left")).toBeVisible();

  await screen.rerender(limits(minutes));
  await expect.element(allowance).not.toBeInTheDocument();
  await expect.element(screen.getByText("240 of 300 min left")).toBeVisible();
});

it("says a signed-in agent's limits are unavailable instead of leaving it out", async () => {
  const pi = {
    instanceId: ProviderInstanceId.make("pi"),
    driver: ProviderDriverKind.make("pi"),
    displayName: "Pi",
=======
import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  deriveProviderInstanceEntries,
  resolveProviderInstanceInitials,
} from "~/providerInstances";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-01-01T00:00:00.000Z");

function claude(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("claudeAgent"),
    displayName: "Claude",
>>>>>>> upstream/main
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
<<<<<<< HEAD
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
  } satisfies ServerProvider;
  const presentations = new Map([
    [
      EnvironmentId.make("desk"),
      { entry: { target: { label: "Desk" } }, serverConfig: { providers: [pi] } },
    ],
  ]);
  await using screen = await render(
    <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
  );
  await expect
    .element(screen.getByText("Pi: Usage limits unavailable. This agent does not report them."))
    .toBeVisible();
  await expect
    .element(
      screen.getByText("No provider on the selected environments reports subscription limits."),
    )
    .not.toBeInTheDocument();
=======
    auth: { status: "authenticated", email: `${instanceId}@example.com` },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: "2026-01-01T00:00:00.000Z",
      windows: [
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent,
          resetsAt,
          windowDurationMins: 7 * 24 * 60,
        },
      ],
    },
  };
}

it.each([
  ["default account resets first", "2026-01-03T00:00:00.000Z", "2026-01-07T00:00:00.000Z"],
  ["second account resets first", "2026-01-07T00:00:00.000Z", "2026-01-03T00:00:00.000Z"],
])("popover badges match the model picker when the %s", async (_, defaultReset, secondReset) => {
  const providers = [
    claude("claudeAgent", 88, defaultReset),
    claude("claudeAgent_2", 0, secondReset),
  ];
  const entries = deriveProviderInstanceEntries(providers);
  const [defaultBadge, secondBadge] = entries.map((entry) =>
    resolveProviderInstanceInitials(entry, entries),
  );
  expect(defaultBadge).not.toBe(secondBadge);

  await using screen = await render(
    <RegistryContext.Provider value={appAtomRegistry}>
      <UsageLimitsPooled
        now={now}
        presentations={
          new Map([
            [
              EnvironmentId.make("primary"),
              { entry: { target: { label: "Local" } }, serverConfig: { providers } },
            ],
          ])
        }
      />
    </RegistryContext.Provider>,
  );

  const popoverBadge = async (segment: RegExp, left: string) => {
    await screen.getByRole("button", { name: segment }).first().hover();
    // The outgoing segment's panel stays mounted while the shared popover moves.
    const panel = () => page.getByRole("dialog").query()?.querySelector("[data-current]");
    await expect.poll(() => panel()?.textContent).toContain(left);
    return panel()?.querySelector("[aria-hidden]:not(svg)")?.textContent;
  };
  expect({
    default: await popoverBadge(/12% left/, "12%"),
    second: await popoverBadge(/100% left/, "100%"),
  }).toEqual({ default: defaultBadge, second: secondBadge });
>>>>>>> upstream/main
});
