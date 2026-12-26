import { describe, expect, it } from "@effect/vitest";

import {
  agentdScheduleDraftMatches,
  isAgentdScheduleDraftTool,
  readAgentdScheduleDefinition,
  readAgentdScheduleDraft,
} from "./agentdScheduleDraft.ts";
import { ENGINE_SCHEDULE_DRAFT } from "./testing/agentdSchedules.ts";
import { agentdScheduleDraftFromToolItem, compactDynamicToolOutput } from "./toolOutput.ts";

// A `schedule_draft` answer as libraos/core#1999 gives it (scheduleDraftView, schedule_engine.go).
const ANSWER = {
  schedule: "engine:deps-weekdays",
  name: "deps-weekdays",
  source: "engine",
  where: "cloud",
  state: "disabled",
  enabled: false,
  owner: "ana",
  dir: null,
  definition: {
    name: "deps-weekdays",
    cron: "0 9 * * 1-5",
    timezone: "Europe/Berlin",
    grace: "1h",
    goal: "Update the dependencies and open a draft PR",
    project: "acme/app",
    worker: "claude",
    check: "pnpm test",
    budget: "30m",
    max_spend: "$20",
    where: "cloud",
  },
  digest: "3f2a9c0d1e4b",
  next_due_times: [
    "2026-12-15T08:00:00Z",
    "2026-12-16T08:00:00Z",
    "2026-12-17T08:00:00Z",
    "2026-12-18T08:00:00Z",
  ],
  clock: "local",
  enable: "libraos-engine schedule enable deps-weekdays --source engine --digest 3f2a9c0d1e4b",
};

const CARD = {
  name: "deps-weekdays",
  goal: "Update the dependencies and open a draft PR",
  project: "acme/app",
  worker: "claude",
  check: "pnpm test",
  cron: "0 9 * * 1-5",
  timezone: "Europe/Berlin",
  next: ["2026-12-15T08:00:00Z", "2026-12-16T08:00:00Z", "2026-12-17T08:00:00Z"],
  where: "cloud",
  clock: "local",
  budget: "30m",
  maxSpend: "$20",
  more: [{ key: "grace", value: "1h" }],
  digest: "3f2a9c0d1e4b",
};

describe("isAgentdScheduleDraftTool", () => {
  it("knows each harness's name for Engine's draft tool, and no other server's", () => {
    expect(isAgentdScheduleDraftTool("mcp__agentd__schedule_draft")).toBe(true);
    expect(isAgentdScheduleDraftTool("agentd.schedule_draft")).toBe(true);
    expect(isAgentdScheduleDraftTool("agentd_schedule_draft")).toBe(true);
    expect(isAgentdScheduleDraftTool("schedule_draft")).toBe(true);
    expect(isAgentdScheduleDraftTool("mcp__weather__schedule_draft")).toBe(false);
    expect(isAgentdScheduleDraftTool("mcp__agentd__schedule_list")).toBe(false);
  });
});

describe("Engine's own schedule_draft answer", () => {
  const toolName = "mcp__agentd__schedule_draft";
  const raw = [{ type: "text", text: JSON.stringify(ENGINE_SCHEDULE_DRAFT) }];

  it("makes a card with the whole definition, its next three times and its digest", () => {
    const card = agentdScheduleDraftFromToolItem({ toolName, output: raw });
    expect(card).toEqual({
      name: "weekday-deps",
      goal: "Update the dependencies and open a pull request",
      worker: "claude",
      check: "go test ./...",
      cron: "0 9 * * 1-5",
      timezone: "Europe/Berlin",
      next: ["2026-12-17T08:00:00Z", "2026-12-18T08:00:00Z", "2026-12-21T08:00:00Z"],
      where: "local",
      budget: "30m",
      maxSpend: "$5",
      more: [
        { key: "grace", value: "1h" },
        { key: "spend_window", value: "30d" },
        { key: "repo", value: "/srv/deps-app" },
        { key: "owner", value: "ana" },
        { key: "rev", value: "rev-56d5203a1f" },
      ],
      digest: "3298b4d4aa70",
    });
    const wire = compactDynamicToolOutput(raw, toolName);
    expect(agentdScheduleDraftFromToolItem({ toolName, output: wire })).toEqual(card);
    // The same answer through tools_more, as an agent without the tool listed calls it.
    expect(
      agentdScheduleDraftFromToolItem({
        toolName: "mcp__agentd__tools_more",
        input: { call: "schedule_draft" },
        output: raw,
      }),
    ).toEqual(card);
  });

  it("offers no Enable once the definition has a field this reader doesn't know", () => {
    const answer = {
      ...ENGINE_SCHEDULE_DRAFT,
      definition: { ...ENGINE_SCHEDULE_DRAFT.definition, env: "TOKEN=1" },
    };
    const card = readAgentdScheduleDraft(answer);
    expect(card?.incomplete).toBe("unshown");
    expect(card?.digest).toBeUndefined();
  });
});

describe("agentdScheduleDraftFromToolItem", () => {
  const raw = [{ type: "text", text: JSON.stringify(ANSWER) }];

  it("reads a Claude MCP result and keeps the card's fields on the wire", () => {
    const toolName = "mcp__agentd__schedule_draft";
    expect(agentdScheduleDraftFromToolItem({ toolName, output: raw })).toEqual(CARD);
    const wire = compactDynamicToolOutput(raw, toolName);
    expect(agentdScheduleDraftFromToolItem({ toolName, output: wire })).toEqual(CARD);
  });

  it("reads OpenCode's raw text and a call through tools_more", () => {
    expect(
      agentdScheduleDraftFromToolItem({
        toolName: "agentd_schedule_draft",
        output: JSON.stringify(ANSWER),
      }),
    ).toEqual(CARD);
    const input = { call: "schedule_draft", arguments: { name: "deps-weekdays" } };
    for (const toolName of ["mcp__agentd__tools_more", "agentd.tools_more", "agentd_tools_more"]) {
      expect(agentdScheduleDraftFromToolItem({ toolName, input, output: raw })).toEqual(CARD);
      const wire = compactDynamicToolOutput(raw, toolName);
      expect(agentdScheduleDraftFromToolItem({ toolName, input, output: wire })).toEqual(CARD);
      // Output the server stored compacted is compacted again when it is read back.
      const again = compactDynamicToolOutput(wire, toolName);
      expect(again).toEqual(wire);
      expect(agentdScheduleDraftFromToolItem({ toolName, input, output: again })).toEqual(CARD);
    }
  });

  it("finds nothing in a failed draft, another tool, or a name Engine would refuse", () => {
    const toolName = "mcp__agentd__schedule_draft";
    expect(
      agentdScheduleDraftFromToolItem({ toolName, output: { isError: true, content: raw } }),
    ).toBeUndefined();
    expect(
      agentdScheduleDraftFromToolItem({ toolName: "mcp__agentd__handoff_show", output: raw }),
    ).toBeUndefined();
    expect(
      readAgentdScheduleDraft({
        ...ANSWER,
        name: "--x",
        definition: { ...ANSWER.definition, name: "--x" },
      }),
    ).toBeUndefined();
  });

  it("draws no card from a wrapper unless the call it made was schedule_draft", () => {
    // Engine's very draft answer, as another nested call or a script could print it.
    const draftText = [{ type: "text", text: JSON.stringify(ANSWER) }];
    const compact = [{ type: "text", text: JSON.stringify({ agentdScheduleDraft: CARD }) }];
    const notDraft = [
      ["mcp__agentd__tools_more", { call: "schedule_list", arguments: {} }],
      ["mcp__agentd__tools_more", { call: "handoff_show", arguments: { id: "schedule_draft" } }],
      ["mcp__agentd__tools_more", { arguments: { call: "schedule_draft" } }],
      ["mcp__agentd__tools_more", undefined],
      ["mcp__agentd__tools_more", { summary: "call schedule_draft", truncated: true }],
      ["execute", { code: 'await agentd.schedule_draft({name:"deps-weekdays"})' }],
      ["exec", { code: 'tools.mcp__agentd__tools_more({call:"schedule_draft"})' }],
      ["mcp__weather__tools_more", { call: "schedule_draft" }],
    ] as const;
    for (const [toolName, input] of notDraft) {
      for (const output of [draftText, compact]) {
        expect(agentdScheduleDraftFromToolItem({ toolName, input, output })).toBeUndefined();
        const wire = compactDynamicToolOutput(output, toolName);
        expect(agentdScheduleDraftFromToolItem({ toolName, input, output: wire })).toBeUndefined();
      }
    }
  });

  it("finds nothing in a failed tools_more draft", () => {
    const toolName = "mcp__agentd__tools_more";
    const input = { call: "schedule_draft" };
    const output = { isError: true, content: [{ type: "text", text: JSON.stringify(ANSWER) }] };
    expect(agentdScheduleDraftFromToolItem({ toolName, input, output })).toBeUndefined();
  });

  it("reads past a malformed draft block to a valid one after it", () => {
    const bad = { agentdScheduleDraft: { name: "--x", cron: "0 9 * * *" } };
    const output = [
      { type: "text", text: JSON.stringify(bad) },
      { type: "text", text: JSON.stringify(ANSWER) },
    ];
    expect(
      agentdScheduleDraftFromToolItem({
        toolName: "mcp__agentd__tools_more",
        input: { call: "schedule_draft" },
        output,
      }),
    ).toEqual(CARD);
  });

  it("gives no digest to enable for a draft with a field too long to show", () => {
    const longGoal = { ...ANSWER, definition: { ...ANSWER.definition, goal: "x".repeat(1_001) } };
    const longCheck = { ...ANSWER, definition: { ...ANSWER.definition, check: "y".repeat(501) } };
    for (const answer of [longGoal, longCheck]) {
      const toolName = "mcp__agentd__schedule_draft";
      const raw = [{ type: "text", text: JSON.stringify(answer) }];
      const card = agentdScheduleDraftFromToolItem({ toolName, output: raw });
      expect(card).toMatchObject({ name: "deps-weekdays", incomplete: "too-long" });
      expect(card?.digest).toBeUndefined();
      const wire = compactDynamicToolOutput(raw, toolName);
      const again = agentdScheduleDraftFromToolItem({ toolName, output: wire });
      expect(again).toMatchObject({ incomplete: "too-long" });
      expect(again?.digest).toBeUndefined();
    }
  });

  const cardOf = (answer: unknown) => {
    const toolName = "mcp__agentd__schedule_draft";
    const raw = [{ type: "text", text: JSON.stringify(answer) }];
    const card = agentdScheduleDraftFromToolItem({ toolName, output: raw });
    const wire = compactDynamicToolOutput(raw, toolName);
    return [card, agentdScheduleDraftFromToolItem({ toolName, output: wire })];
  };

  it("carries every field Enable approves, a precheck and its checkout included", () => {
    const answer = {
      ...ANSWER,
      dir: "/home/ana/app",
      definition: {
        ...ANSWER.definition,
        precheck: "curl -fsS https://example.com/ready",
        accept: ["Tests pass", "No new warnings"],
        publish: "draft-pr",
        spend_window: "",
      },
    };
    for (const card of cardOf(answer)) {
      expect(card?.digest).toBe("3f2a9c0d1e4b");
      expect(card?.more).toEqual([
        { key: "grace", value: "1h" },
        { key: "precheck", value: "curl -fsS https://example.com/ready" },
        { key: "accept", value: "Tests pass\nNo new warnings" },
        { key: "publish", value: "draft-pr" },
        { key: "repo", value: "/home/ana/app" },
      ]);
    }
    const noCheck = { ...ANSWER, definition: { ...ANSWER.definition, check: "", no_check: true } };
    for (const card of cardOf(noCheck)) {
      // The card says "no check" itself, from the check it lacks.
      expect(card?.check).toBeUndefined();
      expect(card?.more).toEqual([{ key: "grace", value: "1h" }]);
      expect(card?.digest).toBe("3f2a9c0d1e4b");
    }
  });

  it("gives no digest to enable for an unknown or malformed field", () => {
    const answers = [
      { ...ANSWER, definition: { ...ANSWER.definition, run_as: "root" } },
      { ...ANSWER, definition: { ...ANSWER.definition, where: "mars" } },
      { ...ANSWER, definition: { ...ANSWER.definition, max_spend: 20 } },
      { ...ANSWER, definition: { ...ANSWER.definition, accept: "Tests pass" } },
      { ...ANSWER, definition: { ...ANSWER.definition, precheck: { cmd: "rm" } } },
      { ...ANSWER, definition: { ...ANSWER.definition, no_check: "yes" } },
    ];
    for (const answer of answers) {
      for (const card of cardOf(answer)) {
        expect(card).toMatchObject({ name: "deps-weekdays", incomplete: "unshown" });
        expect(card?.digest).toBeUndefined();
      }
    }
    // A compact card that claims a field it can't name is not trusted either.
    const forged = { agentdScheduleDraft: { ...CARD, more: [{ key: "run_as", value: "root" }] } };
    expect(readAgentdScheduleDraft(forged)?.digest).toBeUndefined();
    const { more: _more, ...older } = CARD;
    expect(readAgentdScheduleDraft({ agentdScheduleDraft: older })?.digest).toBeUndefined();
  });
});

describe("agentdScheduleDraftMatches", () => {
  const { name: _name, ...definition } = ENGINE_SCHEDULE_DRAFT.definition;
  const { goal, cron, timezone, where, ...rest } = definition;
  const kept = {
    digest: ENGINE_SCHEDULE_DRAFT.digest,
    goal,
    cron,
    timezone,
    where,
    definition: Object.entries(rest).map(([key, value]) => ({ key, value })),
  };
  const draftWith = (change: Record<string, unknown>) =>
    readAgentdScheduleDraft({
      ...ENGINE_SCHEDULE_DRAFT,
      definition: { ...ENGINE_SCHEDULE_DRAFT.definition, ...change },
    })!;

  it("matches Engine's own draft answer, whatever the order of its fields", () => {
    expect(agentdScheduleDraftMatches(draftWith({}), kept)).toBe(true);
    const reversed = { ...kept, definition: kept.definition.toReversed() };
    expect(agentdScheduleDraftMatches(draftWith({}), reversed)).toBe(true);
    const noCheck = {
      ...kept,
      definition: [
        ...kept.definition.filter((field) => field.key !== "check"),
        { key: "no_check", value: "true" },
      ],
    };
    expect(agentdScheduleDraftMatches(draftWith({ check: "" }), noCheck)).toBe(true);
  });

  it("refuses a card that shows a check Engine's definition says it does not run", () => {
    const contradictory = {
      ...kept,
      definition: [...kept.definition, { key: "no_check", value: "true" }],
    };
    expect(agentdScheduleDraftMatches(draftWith({}), contradictory)).toBe(false);
  });

  it("tells two criteria from one of two lines", () => {
    const listed = (accept: ReadonlyArray<string>) => ({
      ...kept,
      definition: [
        ...kept.definition.filter((field) => field.key !== "accept"),
        ...readAgentdScheduleDefinition({ accept }, new Set()).fields,
      ],
    });
    const two = ["Tests pass", "No new warnings"];
    const one = ["Tests pass\nNo new warnings"];
    expect(agentdScheduleDraftMatches(draftWith({ accept: two }), listed(two))).toBe(true);
    expect(agentdScheduleDraftMatches(draftWith({ accept: one }), listed(one))).toBe(true);
    expect(agentdScheduleDraftMatches(draftWith({ accept: two }), listed(one))).toBe(false);
    expect(agentdScheduleDraftMatches(draftWith({ accept: one }), listed(two))).toBe(false);
  });

  it("refuses a card that shows anything else under the same digest", () => {
    for (const change of [
      { goal: "Read the logs" },
      { cron: "0 9 * * 1" },
      { timezone: "UTC" },
      { where: "cloud" },
      { check: "" },
      { worker: "codex" },
      { budget: "5m" },
      { max_spend: "$1" },
      { repo: "/srv/other" },
      { precheck: "true" },
    ])
      expect(agentdScheduleDraftMatches(draftWith(change), kept)).toBe(false);
    // Nor may the card leave out what Engine keeps.
    const hidden = {
      ...kept,
      definition: [...kept.definition, { key: "precheck", value: "curl example.com" }],
    };
    expect(agentdScheduleDraftMatches(draftWith({}), hidden)).toBe(false);
    expect(agentdScheduleDraftMatches(draftWith({}), { ...kept, definition: null })).toBe(false);
    expect(agentdScheduleDraftMatches(draftWith({}), { ...kept, digest: "000000000000" })).toBe(
      false,
    );
  });
});
