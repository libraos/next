import type { LibraosGatewayCredits, LibraosTeamUsage } from "@t3tools/contracts/libraosGateway";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  connected: true,
  credits: null as LibraosGatewayCredits | null,
  team: undefined as LibraosTeamUsage | null | undefined,
  missingScope: false,
}));

vi.mock("../../lib/libraosGatewayState", () => ({
  useGatewayEnvironment: () => "env-1",
  useLibraosCredits: () => ({
    connected: state.connected,
    data: state.credits,
    missingScope: false,
  }),
  useLibraosTeamUsage: () =>
    state.missingScope
      ? { data: null, error: "refused", missingScope: true }
      : { data: state.team, error: null, missingScope: false },
}));
// A Console without Teams: Settings → Teams shows each person's use as before them.
vi.mock("../../lib/libraosTeamsState", () => ({
  useLibraosTeamAccounts: () => ({ accounts: null, current: null, isPending: false }),
  useLibraosTeamsSummary: () => ({ data: null }),
}));
vi.mock("./LibraosSignIn", () => ({
  LibraosAccountNeeded: () => <p>This needs a LibraOS account</p>,
}));

import { TeamSettings } from "./TeamSettings";

const owner: LibraosGatewayCredits = {
  availableUsd: 1,
  heldUsd: 0,
  enforced: true,
  amountsUsd: [],
  creditsUrl: "https://console.libraos.com/credits",
  plan: { name: "Team", overage: false },
};

it("shows the owner each person's use under their name, and a member only where their own is", async () => {
  state.credits = owner;
  state.team = {
    resetsAt: "2027-01-01T00:00:00Z",
    members: [
      {
        email: "owner@example.com",
        owner: true,
        usedPercent: 5,
        reservedPercent: null,
        limitPercent: null,
        limitUsedPercent: null,
        limitDefault: false,
      },
      {
        email: "ann@example.com",
        owner: false,
        usedPercent: 10,
        reservedPercent: 2,
        limitPercent: 20,
        limitUsedPercent: 60,
        limitDefault: false,
      },
    ],
  };
  {
    await using _screen = await render(<TeamSettings />);
    const ann = page.getByRole("listitem").filter({ hasText: "ann@example.com" });
    await expect.element(ann.getByText("Used 10% of the team allowance")).toBeVisible();
    await expect
      .element(
        ann.getByText(
          "Limit: 20% of the allowance (60% of it used) · 2% reserved by running jobs",
          { exact: true },
        ),
      )
      .toBeVisible();
    const self = page.getByRole("listitem").filter({ hasText: "owner@example.com" });
    await expect.element(self.getByText("Used 5% of the team allowance")).toBeVisible();
    await expect.element(self.getByText("No limit")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Change limits in Console" }))
      .toHaveAttribute("href", "https://console.libraos.com/team");
  }
  state.credits = {
    member: true,
    admin: { name: null, email: "owner@example.com" },
    plan: { name: "Team", memberLimit: null },
  };
  state.team = null;
  {
    await using _screen = await render(<TeamSettings />);
    await expect
      .element(page.getByText(/Only your team’s owner sees each person’s use/))
      .toBeVisible();
    expect(page.getByText("ann@example.com").all()).toHaveLength(0);
  }
  state.connected = false;
  await using _screen = await render(<TeamSettings />);
  await expect.element(page.getByText("This needs a LibraOS account")).toBeVisible();
});

it("says a key without the budget scope can't read usage, not that only the owner sees it", async () => {
  state.connected = true;
  state.credits = null;
  state.missingScope = true;
  await using _screen = await render(<TeamSettings />);
  await expect.element(page.getByText(/This LibraOS key can't read usage/)).toBeVisible();
  expect(page.getByText(/Only your team’s owner/).all()).toHaveLength(0);
  state.missingScope = false;
});
