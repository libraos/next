import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { endedSummary, prunedLinks, replacesIgnored } from "./ThreadTasks.ts";

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-12-03T12:00:00Z");
const link = (id: string, daysAgo: number, ended?: boolean) => ({
  threadId: "thread-1",
  id,
  source: "agent" as const,
  at: DateTime.formatIso(DateTime.makeUnsafe(now - daysAgo * DAY)),
  ...(ended === undefined ? {} : { ended }),
});

describe("prunedLinks", () => {
  it("keeps open links, and ended ones for two weeks", () => {
    expect(
      prunedLinks(
        [link("hof-aaaaaa", 30), link("hof-bbbbbb", 30, true), link("hof-cccccc", 3, true)],
        now,
      ).map((entry) => entry.id),
    ).toEqual(["hof-aaaaaa", "hof-cccccc"]);
  });

  it("keeps only the newest links past the cap", () => {
    const many = Array.from({ length: 510 }, (_, index) => link(`hof-${index}`, 0));
    const kept = prunedLinks(many, now);
    expect(kept).toHaveLength(500);
    expect(kept[0]?.id).toBe("hof-10");
  });

  it("keeps a task that waits for the person past the cap", () => {
    const refusal = { key: "1:trust", at: "2026-12-03T12:00:00Z", untrusted: true, told: true };
    const many = Array.from({ length: 510 }, (_, index) => link(`hof-${index}`, 0));
    const kept = prunedLinks([{ ...link("hof-waits", 0), refusal }, ...many], now);
    expect(kept).toHaveLength(500);
    expect(kept[0]?.id).toBe("hof-waits");
    const wait = { reason: "approval" as const, at: "2026-12-03T12:00:00Z" };
    expect(prunedLinks([{ ...link("hof-asks", 0), wait }, ...many], now)[0]?.id).toBe("hof-asks");
    const reserved = new Set(["thread-1\nhof-0"]);
    expect(prunedLinks(many, now, reserved)[0]?.id).toBe("hof-0");
  });
});

describe("endedSummary", () => {
  it("names the task by its title, else its id", () => {
    expect(endedSummary("Add a line to the README", "hof-c357b80b83")).toBe(
      "Task “Add a line to the README” ended",
    );
    expect(endedSummary("", "hof-c357b80b83")).toBe("Task hof-c357b80b83 ended");
    expect(endedSummary(null, "hof-c357b80b83")).toBe("Task hof-c357b80b83 ended");
  });

  it("keeps a goal used as the title to its first line, clipped", () => {
    expect(endedSummary("Fix the export\n\nIt drops the last row.", "hof-c357b80b83")).toBe(
      "Task “Fix the export” ended",
    );
    const summary = endedSummary("x".repeat(200), "hof-c357b80b83");
    expect(summary).toBe(`Task “${"x".repeat(79)}…” ended`);
  });
});

describe("replacesIgnored", () => {
  it("finds a path the branch adds where this checkout keeps an ignored file or folder", () => {
    expect(replacesIgnored(["config.local"], ["config.local"])).toBe(true);
    expect(replacesIgnored([".secrets/key"], [".secrets/"])).toBe(true);
    expect(replacesIgnored(["cache"], ["cache/"])).toBe(true);
    expect(replacesIgnored(["cache"], ["cache/data.bin"])).toBe(true);
    expect(replacesIgnored(["build/app.js"], ["build"])).toBe(true);
  });

  it("lets through paths that only share a prefix with an ignored one", () => {
    expect(replacesIgnored(["config.local.sample", "src/app.ts"], ["config.local", "src2/"])).toBe(
      false,
    );
    expect(replacesIgnored([], ["config.local"])).toBe(false);
  });
});
