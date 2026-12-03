import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";

import { prunedLinks } from "./ThreadTasks.ts";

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
});
