import "~/index.css";

import type { AgentdSchedule, AgentdSchedules } from "@t3tools/contracts/agentdSchedules";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { ScheduledRunsNote } from "./ScheduledRunsNote";

const state = vi.hoisted(() => ({ list: null as AgentdSchedules | null }));

vi.mock("../../lib/agentdState", () => ({
  useAgentdSchedules: () => ({ data: state.list, error: null, refresh: () => {} }),
}));

const cloud = (name: string, clock: "local" | "cloud"): AgentdSchedule => ({
  name,
  source: "engine",
  where: "cloud",
  state: "enabled",
  enabled: true,
  cron: "0 9 * * *",
  timezone: "UTC",
  nextDue: null,
  lastRun: null,
  clock,
  owner: null,
  goal: null,
  repo: null,
  problem: null,
  digest: null,
  definition: null,
});

it.each([
  ["started here first", [cloud("a", "local"), cloud("b", "cloud")]],
  ["cloud clock first", [cloud("b", "cloud"), cloud("a", "local")]],
])("tells both clocks apart in a mixed list (%s)", async (_order, schedules) => {
  state.list = { state: "listed", canDraft: true, schedules };
  await using screen = await render(<ScheduledRunsNote />);
  await expect
    .element(screen.getByText(/on the cloud clock run while this computer is off; the others/))
    .toBeVisible();
  await expect.element(screen.getByText(/Those this computer starts wait/)).toBeVisible();
  await expect.element(screen.getByText(/They start only while it is on/)).not.toBeInTheDocument();
});

it("says a cloud automation started here needs the computer on", async () => {
  state.list = { state: "listed", canDraft: true, schedules: [cloud("a", "local")] };
  await using screen = await render(<ScheduledRunsNote />);
  await expect
    .element(screen.getByText(/start when this computer is on, then run in the cloud/))
    .toBeVisible();
  await expect.element(screen.getByText(/automations\s+run while/)).not.toBeInTheDocument();
});
