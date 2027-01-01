// oxlint-disable effecttsgo/global-date -- The sections follow the local calendar under test.
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  groupThreadListSections,
  nextLocalDayStart,
  orderMachines,
  planSidebarGroupingSync,
  resolveSidebarGrouping,
  sidebarGroupingChosenAt,
} from "./threadListGrouping.ts";

const laptop = EnvironmentId.make("laptop");
const studio = EnvironmentId.make("studio");
const now = new Date(2026, 2, 10, 9, 30).getTime();

function thread(id: string, at: number, extra: object = {}): EnvironmentThreadShell {
  const time = new Date(at).toISOString();
  return {
    id,
    environmentId: laptop,
    createdAt: time,
    updatedAt: time,
    latestUserMessageAt: time,
    runtime: null,
    latestRun: null,
    ...extra,
  } as never;
}

function sections(
  threads: EnvironmentThreadShell[],
  grouping: "machine" | "status" | "date",
  at = now,
) {
  return groupThreadListSections(threads, {
    grouping,
    machineIds: [laptop, studio],
    sortOrder: "updated_at",
    now: at,
  }).map((section) => [section.key, section.threads.map(({ id }) => String(id))]);
}

describe("resolveSidebarGrouping", () => {
  it.each([
    ["", 1, "project"],
    ["", 2, "machine"],
    ["from-a-newer-client", 2, "machine"],
    ["project", 2, "project"],
    ["date", 1, "date"],
  ] as const)("resolves %j with %i machines to %s", (stored, machines, expected) => {
    expect(resolveSidebarGrouping(stored, machines)).toBe(expected);
  });
});

it("lists this computer first, then the others by name", () => {
  const machine = (id: string, label: string) => ({ environmentId: EnvironmentId.make(id), label });
  const machines = [machine("c", "Workshop"), machine("b", "Attic"), machine("a", "Laptop")];
  expect(orderMachines(machines, EnvironmentId.make("c")).map(({ label }) => label)).toEqual([
    "Workshop",
    "Attic",
    "Laptop",
  ]);
});

describe("groupThreadListSections", () => {
  it("keeps the list's order under each machine and hides a machine without threads", () => {
    const list = [thread("old", now - 5_000), thread("new", now)];
    expect(sections(list, "machine")).toEqual([["machine:laptop", ["old", "new"]]]);
    expect(sections([thread("s", now, { environmentId: studio }), ...list], "machine")).toEqual([
      ["machine:laptop", ["old", "new"]],
      ["machine:studio", ["s"]],
    ]);
  });

  it("uses the Inbox's sections in its order", () => {
    expect(
      sections(
        [
          thread("idle", now),
          thread("asks", now, { hasPendingUserInput: true }),
          thread("approval", now - 1_000, { hasPendingApprovals: true }),
        ],
        "status",
      ),
    ).toEqual([
      ["status:attention", ["asks", "approval"]],
      ["status:active", ["idle"]],
    ]);
  });

  it("moves a thread to the next date section at local midnight", () => {
    const day = (date: number, hour = 0, minute = 0) =>
      new Date(2026, 2, date, hour, minute).getTime();
    const list = [
      thread("midnight", day(10)),
      thread("late", day(9, 23, 59)),
      thread("week", day(3)),
      thread("month", day(2, 23, 59)),
      thread("older", new Date(2026, 1, 7, 23, 59).getTime()),
    ];
    expect(sections(list, "date")).toEqual([
      ["date:today", ["midnight"]],
      ["date:yesterday", ["late"]],
      ["date:week", ["week"]],
      ["date:month", ["month"]],
      ["date:older", ["older"]],
    ]);
    expect(nextLocalDayStart(now)).toBe(day(11));
    expect(sections(list.slice(0, 2), "date", nextLocalDayStart(now))).toEqual([
      ["date:yesterday", ["midnight"]],
      ["date:week", ["late"]],
    ]);
  });
});

describe("sharing the choice between devices", () => {
  const server = (value: string, setAt: string) => ({
    settings: { sharedSidebarGroupBy: value, sharedSidebarGroupBySetAt: setAt },
  });
  const early = "2026-03-01T00:00:00.000Z";
  const late = "2026-03-02T00:00:00.000Z";

  it("adopts the newest choice and sends its own to servers that are behind", () => {
    expect(
      planSidebarGroupingSync({ value: "date", setAt: early }, [
        [laptop, server("status", late)],
        [studio, server("", "")],
      ]),
    ).toEqual({ adopt: { value: "status", setAt: late }, push: [] });
    expect(
      planSidebarGroupingSync({ value: "date", setAt: late }, [
        [laptop, server("status", early)],
        [studio, server("date", late)],
      ]),
    ).toEqual({ adopt: null, push: [laptop] });
  });

  it("makes a new choice newer than one from a clock that runs ahead", () => {
    expect(sidebarGroupingChosenAt(late, Date.parse(early)) > late).toBe(true);
  });
});
