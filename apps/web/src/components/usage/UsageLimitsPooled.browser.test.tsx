import {
  type AgentdCloudPlanUsage,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { CHATGPT_USAGE_URL, libraosLimitAccount } from "@t3tools/shared/usageLimits";
import { libraosCopy } from "@t3tools/shared/usageLimitsCopy";
import { describe, expect, it } from "vite-plus/test";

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
      {
        checkedAt: now,
        balanceUsd: 8.5,
        plan,
      },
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

function managedChatGpt(instanceId: string, displayName: string): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    displayName,
    enabled: true,
    installed: true,
    version: "0.164.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [],
      unavailable: { reason: "unsupported", message: "Track usage in ChatGPT." },
      externalUsage: { label: "ChatGPT usage", url: CHATGPT_USAGE_URL },
    },
  };
}

describe("UsageLimitsPooled ChatGPT usage card", () => {
  it("names the managed connections it covers", async () => {
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              managedChatGpt("chatgpt_work", "ChatGPT Work"),
              managedChatGpt("chatgpt_personal", "ChatGPT Personal"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
    );

    await expect
      .element(screen.getByText("ChatGPT Work on Desk, ChatGPT Personal on Desk"))
      .toBeVisible();
    await expect
      .element(screen.getByText("View usage in ChatGPT with your connected account."))
      .toBeVisible();
  });
});

describe("UsageLimitsPooled next refill", () => {
  it("skips elapsed resets while waiting for refreshed account data", async () => {
    function account(instanceId: string, usedPercent: number, resetsAt: string): ServerProvider {
      return {
        ...managedChatGpt(instanceId, instanceId),
        usageLimits: {
          checkedAt,
          windows: [{ id: "weekly", label: "Weekly", kind: "weekly", usedPercent, resetsAt }],
        },
      };
    }
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: {
            providers: [
              account("Work", 20, "2026-10-25T17:00:00.000Z"),
              account("Personal", 60, "2026-10-25T18:00:00.000Z"),
            ],
          },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T17:30:00Z")} />,
    );
    await expect.element(screen.getByText("↻ +30%", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("↻ +30% in 30m")).toBeVisible();

    await screen.rerender(
      <UsageLimitsPooled presentations={presentations} now={Date.parse("2026-10-25T18:00:00Z")} />,
    );
    await expect.element(screen.getByText(/^↻ \+\d+%$/)).not.toBeInTheDocument();
  });
});
