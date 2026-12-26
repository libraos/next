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
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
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
});
