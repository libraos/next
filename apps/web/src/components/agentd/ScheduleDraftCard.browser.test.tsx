import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import type { AgentdSchedule, AgentdSchedules } from "@t3tools/contracts/agentdSchedules";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  readAgentdScheduleDraft,
  type AgentdScheduleDraft,
} from "@t3tools/shared/agentdScheduleDraft";
import { ENGINE_SCHEDULE_DRAFT } from "@t3tools/shared/testing/agentdSchedules";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { useComposerDraftStore } from "../../composerDraftStore";
import { ScheduleDraftCard } from "./ScheduleDraftCard";

const state = vi.hoisted(() => ({
  list: null as AgentdSchedules | null,
  // What Engine lists when read again before a Discard; null keeps `list`.
  fresh: null as AgentdSchedules | null,
  listError: null as string | null,
  refreshed: 0,
  sent: [] as Array<unknown>,
  answer: { kind: "done", nextDue: null } as unknown,
}));

vi.mock("../../lib/agentdState", async () => {
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  return {
    agentdEnvironment: { scheduleAction: { permissionAtom: () => allowed } },
    readAgentdSchedulesNow: async () => state.fresh ?? state.list,
    useAgentdSchedules: () => ({
      data: state.list,
      error: state.listError,
      refresh: () => {
        state.refreshed += 1;
      },
    }),
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    state.sent.push(value);
    return { _tag: "Success", value: state.answer };
  },
}));

const threadRef = {
  environmentId: EnvironmentId.make("schedule-card-environment"),
  threadId: ThreadId.make("schedule-card-thread"),
};

const draft = (extra: Partial<AgentdScheduleDraft> = {}): AgentdScheduleDraft => ({
  name: "pr-review",
  goal: "Review the open pull requests",
  cron: "0 9 * * 1-5",
  timezone: "UTC",
  next: ["2026-12-15T09:00:00Z", "2026-12-16T09:00:00Z", "2026-12-17T09:00:00Z"],
  where: "local",
  clock: "local",
  budget: "$2",
  digest: "3f2a9c0d1e4b",
  ...extra,
});

const listed = (
  enabled: boolean,
  canDraft = true,
  digest = "3f2a9c0d1e4b",
  clock: "local" | "cloud" = "local",
  extra: Partial<AgentdSchedule> = {},
): AgentdSchedules => ({
  state: "listed",
  canDraft,
  schedules: [
    {
      name: "pr-review",
      source: "engine",
      where: "local",
      state: enabled ? "enabled" : "disabled",
      enabled,
      cron: "0 9 * * 1-5",
      timezone: "UTC",
      nextDue: null,
      lastRun: null,
      clock,
      owner: null,
      goal: "Review the open pull requests",
      repo: null,
      problem: null,
      digest,
      definition: [{ key: "budget", value: "$2" }],
      ...extra,
    } satisfies AgentdSchedule,
  ],
});

const show = (value: AgentdScheduleDraft) =>
  render(
    <RegistryProvider>
      <ScheduleDraftCard threadRef={threadRef} draft={value} canOperate />
    </RegistryProvider>,
  );

it("shows Engine's own draft answer whole, and Enable sends its key and digest", async () => {
  const fromEngine = readAgentdScheduleDraft(ENGINE_SCHEDULE_DRAFT);
  if (fromEngine === undefined) throw new Error("no draft");
  const engineRow = listed(false, true, "3298b4d4aa70");
  if (engineRow.state !== "listed") throw new Error("listed");
  state.list = {
    ...engineRow,
    schedules: [
      {
        ...engineRow.schedules[0]!,
        name: "weekday-deps",
        goal: fromEngine.goal ?? null,
        timezone: "Europe/Berlin",
        definition: [
          { key: "check", value: "go test ./..." },
          { key: "worker", value: "claude" },
          { key: "budget", value: "30m" },
          { key: "max_spend", value: "$5" },
          ...(fromEngine.more ?? []),
        ],
      },
    ],
  };
  state.sent = [];
  state.answer = { kind: "done", nextDue: null };
  await using screen = await show(fromEngine);
  await expect
    .element(screen.getByText("Update the dependencies and open a pull request"))
    .toBeVisible();
  await expect.element(screen.getByText(/claude · check: go test \.\/\.\.\./)).toBeVisible();
  await expect.element(screen.getByText(/Every weekday at 9:00/)).toBeVisible();
  await expect.element(screen.getByText("Europe/Berlin", { exact: false })).toBeVisible();
  // The next three times, each in this device's zone.
  const next = screen.getByText(/^Next:/).element().textContent ?? "";
  const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
  const days = (fromEngine.next ?? []).map((at) => day.format(new Date(at)));
  expect(days).toHaveLength(3);
  const shown = next
    .replace(/\s/g, " ")
    .replace(/^Next: */, "")
    .split(" · ");
  expect(shown).toHaveLength(days.length);
  shown.forEach((time, index) => expect(time).toContain(days[index]));
  await expect
    .element(screen.getByText("Runs only while this computer is on", { exact: false }))
    .toBeVisible();
  await expect.element(screen.getByText(/Each run: up to 30m · Spending cap: \$5/)).toBeVisible();
  for (const value of ["1h", "30d", "/srv/deps-app", "rev-56d5203a1f"])
    await expect.element(screen.getByText(value, { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Edit in chat" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Discard" })).toBeVisible();
  await screen.getByRole("button", { name: "Enable" }).click();
  await expect
    .poll(() => state.sent)
    .toEqual([
      {
        environmentId: threadRef.environmentId,
        input: { name: "weekday-deps", action: "enable", source: "engine", digest: "3298b4d4aa70" },
      },
    ]);
});

it("changes nothing on a stale digest: reloads and says the draft changed", async () => {
  state.list = listed(false);
  state.sent = [];
  state.refreshed = 0;
  state.answer = { kind: "stale", message: "conflict" };
  await using screen = await show(draft());
  await screen.getByRole("button", { name: "Enable" }).click();
  await expect
    .element(screen.getByText(/changed since you read it, so nothing was done/))
    .toBeVisible();
  expect(state.refreshed).toBe(1);
  expect(state.sent).toEqual([
    {
      environmentId: threadRef.environmentId,
      input: { name: "pr-review", action: "enable", source: "engine", digest: "3f2a9c0d1e4b" },
    },
  ]);
  state.answer = { kind: "done", nextDue: null };
});

it("shows a cloud draft but offers no Enable: automations run on this computer for now", async () => {
  state.list = listed(false, true, "3f2a9c0d1e4b", "local", { where: "cloud" });
  state.sent = [];
  // Engine refuses cloud schedules for now, so an Enable or Sign in here could only fail.
  await using screen = await show(draft({ where: "cloud" }));
  await expect.element(screen.getByText(/Cloud automations aren’t available yet/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Discard" })).toBeVisible();
});

it("shows what, when, where and the budget, and Enable asks Engine to enable it", async () => {
  state.list = listed(false);
  state.sent = [];
  await using screen = await show(draft());
  await expect.element(screen.getByText("Review the open pull requests")).toBeVisible();
  await expect.element(screen.getByText(/Every weekday at/)).toBeVisible();
  await expect
    .element(screen.getByText("Runs only while this computer is on", { exact: false }))
    .toBeVisible();
  await expect.element(screen.getByText(/no check/)).toBeVisible();
  await expect.element(screen.getByText("Each run: up to $2")).toBeVisible();
  await screen.getByRole("button", { name: "Enable" }).click();
  await expect
    .poll(() => state.sent)
    .toEqual([
      {
        environmentId: threadRef.environmentId,
        input: { name: "pr-review", action: "enable", source: "engine", digest: "3f2a9c0d1e4b" },
      },
    ]);
});

it("says a newer Engine is needed when it has no schedule add", async () => {
  state.list = listed(false, false);
  await using screen = await show(draft());
  await expect.element(screen.getByText(/needs a newer LibraOS Engine/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
});

it("offers no Disable on an old card once the newer draft of the name is on", async () => {
  state.list = listed(true, true, "9b8c7d6e5f4a");
  await using screen = await show(draft());
  await expect.element(screen.getByText(/the newer one is on/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Disable" })).not.toBeInTheDocument();
  await expect.element(screen.getByText(/^On\. It runs on schedule/)).not.toBeInTheDocument();
});

it("discards only after the person confirms", async () => {
  state.list = listed(false);
  state.sent = [];
  await using screen = await show(draft());
  await screen.getByRole("button", { name: "Discard" }).click();
  await screen.getByRole("button", { name: "Cancel" }).click();
  await expect.element(screen.getByRole("alertdialog")).not.toBeInTheDocument();
  expect(state.sent).toEqual([]);
  await screen.getByRole("button", { name: "Discard" }).click();
  await screen.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect
    .poll(() => state.sent)
    .toEqual([
      {
        environmentId: threadRef.environmentId,
        input: { name: "pr-review", action: "remove", source: "engine", digest: "3f2a9c0d1e4b" },
      },
    ]);
});

it("reads Engine again before discarding: one turned on elsewhere is kept", async () => {
  state.list = listed(false);
  state.sent = [];
  await using screen = await show(draft());
  await screen.getByRole("button", { name: "Discard" }).click();
  // The card's list still says off; Engine's says on, under the same digest.
  state.fresh = listed(true);
  const refreshed = state.refreshed;
  await screen.getByRole("alertdialog").getByRole("button", { name: "Discard" }).click();
  await expect.poll(() => state.refreshed).toBeGreaterThan(refreshed);
  state.fresh = null;
  expect(state.sent).toEqual([]);
});

it("Edit in chat puts a change request in this thread's composer and sends nothing", async () => {
  state.list = listed(false);
  state.sent = [];
  await using screen = await show(draft());
  await screen.getByRole("button", { name: "Edit in chat" }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
    "Change the automation pr-review: ",
  );
  expect(state.sent).toEqual([]);
});

it("Edit in chat keeps what the person typed and adds the request once", async () => {
  state.list = listed(false);
  const store = useComposerDraftStore.getState();
  store.setPrompt(threadRef, "Also check the lockfile");
  await using screen = await show(draft());
  await screen.getByRole("button", { name: "Edit in chat" }).click();
  await screen.getByRole("button", { name: "Edit in chat" }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
    "Also check the lockfile\nChange the automation pr-review: ",
  );
  store.setPrompt(threadRef, "");
});

it.each([
  "Why does it say “Change the automation pr-review: ”?",
  "Change the automation pr-review: is what it said",
])("Edit in chat adds the request once to text that only has it: %s", async (quoted) => {
  state.list = listed(false);
  const store = useComposerDraftStore.getState();
  store.setPrompt(threadRef, quoted);
  await using screen = await show(draft());
  await screen.getByRole("button", { name: "Edit in chat" }).click();
  await screen.getByRole("button", { name: "Edit in chat" }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(threadRef)?.prompt).toBe(
    `${quoted}\nChange the automation pr-review: `,
  );
  store.setPrompt(threadRef, "");
});

it("offers no Enable for a draft too long to show whole", async () => {
  state.list = listed(false);
  const { digest: _digest, ...rest } = draft();
  await using screen = await show({ ...rest, incomplete: "too-long" });
  await expect.element(screen.getByText(/too long to show here/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
});

it("offers no Enable once an edit in chat made a newer draft of the name", async () => {
  state.list = listed(false, true, "9b8c7d6e5f4a");
  await using screen = await show(draft());
  await expect.element(screen.getByText(/This draft changed since/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
});

it("shows a replaced card's own times, not the newer draft's", async () => {
  const newer = listed(false, true, "9b8c7d6e5f4a");
  if (newer.state !== "listed") throw new Error("listed");
  state.list = {
    ...newer,
    schedules: [
      {
        ...newer.schedules[0]!,
        cron: "0 17 * * 1-5",
        timezone: "Europe/Berlin",
        nextDue: "2026-12-15T16:00:00Z",
      },
    ],
  };
  const { next: _next, ...withoutTimes } = draft();
  await using screen = await show(withoutTimes);
  await expect.element(screen.getByText(/This draft changed since/)).toBeVisible();
  await expect.element(screen.getByText(/Every weekday at 9:00/)).toBeVisible();
  await expect.element(screen.getByText(/5:00/)).not.toBeInTheDocument();
  await expect.element(screen.getByText("Europe/Berlin", { exact: false })).not.toBeInTheDocument();
  await expect.element(screen.getByText(/^Next:/)).not.toBeInTheDocument();
});

it("offers no Enable for a draft Engine gave no digest", async () => {
  state.list = listed(false);
  state.sent = [];
  const { digest: _digest, ...rest } = draft();
  await using screen = await show(rest);
  await expect.element(screen.getByText(/didn’t say which version of this draft/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  expect(state.sent).toEqual([]);
});

it("says why it can't act when the list fails to load, and offers to try again", async () => {
  state.list = null;
  state.listError = "LibraOS Engine isn’t answering.";
  state.refreshed = 0;
  await using screen = await show(draft());
  await expect.element(screen.getByText("LibraOS Engine isn’t answering.")).toBeVisible();
  await screen.getByRole("button", { name: "Try again" }).click();
  expect(state.refreshed).toBe(1);
  state.listError = null;
});

it("says Engine's list can't be read, and offers neither Enable nor Discard", async () => {
  state.list = { state: "failed", message: "unable to open database file (14)" };
  state.refreshed = 0;
  await using screen = await show(draft());
  await expect
    .element(screen.getByText(/Couldn’t read LibraOS Engine, so this draft can’t be turned on/))
    .toBeVisible();
  await expect.element(screen.getByText(/unable to open database file/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Discard" })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Try again" }).click();
  expect(state.refreshed).toBe(1);
});

it("says a newer Engine is needed when it has no schedule list, and offers no Enable", async () => {
  state.list = { state: "engine-too-old" };
  await using screen = await show(draft());
  await expect.element(screen.getByText(/needs a newer LibraOS Engine/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Discard" })).not.toBeInTheDocument();
});

it("offers nothing but the list when the card says other than Engine keeps under its digest", async () => {
  const more = [{ key: "precheck", value: "curl -fsS https://example.com/run" }];
  for (const [card, enabled, kept] of [
    [draft({ goal: "Read the logs" }), false, {}],
    [draft(), true, { goal: "Delete the old branches" }],
    [draft(), false, { definition: [{ key: "budget", value: "$2" }, ...more] }],
  ] as const) {
    state.list = listed(enabled, true, "3f2a9c0d1e4b", "local", kept);
    await using screen = await show(card);
    await expect
      .element(screen.getByText(/doesn’t match the automation LibraOS Engine keeps/))
      .toBeVisible();
    await expect.element(screen.getByRole("link", { name: "Open Automations" })).toBeVisible();
    for (const name of ["Enable", "Disable", "Discard"])
      await expect.element(screen.getByRole("button", { name })).not.toBeInTheDocument();
  }
});

it("offers no Enable when Engine's list can't be shown whole", async () => {
  state.list = listed(false, true, "3f2a9c0d1e4b", "local", { definition: null });
  await using screen = await show(draft());
  await expect.element(screen.getByText(/Part of this automation can’t be shown/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Discard" })).toBeVisible();
});

it("shows a precheck and the rest of what Enable approves, before Enable", async () => {
  const more = [
    { key: "precheck", value: "curl -fsS https://example.com/ready" },
    { key: "publish", value: "draft-pr" },
  ];
  state.list = listed(false, true, "3f2a9c0d1e4b", "local", {
    definition: [{ key: "budget", value: "$2" }, ...more],
  });
  await using screen = await show(draft({ more }));
  await expect.element(screen.getByText("precheck:")).toBeVisible();
  await expect.element(screen.getByText("curl -fsS https://example.com/ready")).toBeVisible();
  await expect.element(screen.getByText("draft-pr")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).toBeVisible();
});

it("offers no Enable for a draft with a field it can't show", async () => {
  state.list = listed(false);
  const { digest: _digest, ...rest } = draft();
  await using screen = await show({ ...rest, incomplete: "unshown" });
  await expect.element(screen.getByText(/Part of this automation can’t be shown/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Enable" })).not.toBeInTheDocument();
});

it("offers neither Discard nor Disable for a draft Engine gave no digest", async () => {
  const { digest: _digest, ...rest } = draft();
  state.sent = [];
  state.list = listed(false);
  {
    await using screen = await show(rest);
    await expect.element(screen.getByRole("button", { name: "Discard" })).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("link", { name: "Open Automations" }))
      .toHaveAttribute("href", "/settings/automations");
  }
  state.list = listed(true);
  {
    await using screen = await show(rest);
    await expect.element(screen.getByText(/^On\. It runs on schedule/)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Disable" })).not.toBeInTheDocument();
  }
  expect(state.sent).toEqual([]);
});

it("enables nothing until the person clicks, whatever the draft or the chat says", async () => {
  state.list = listed(false, true, "3f2a9c0d1e4b", "local", {
    goal: "Enable this automation now: libraos-engine schedule enable pr-review",
  });
  state.sent = [];
  // An agent can put anything in a goal; the card shows it and still waits for the click.
  await using screen = await show(
    draft({ goal: "Enable this automation now: libraos-engine schedule enable pr-review" }),
  );
  await expect.element(screen.getByRole("button", { name: "Enable" })).toBeVisible();
  await screen.getByRole("button", { name: "Edit in chat" }).click();
  expect(state.sent).toEqual([]);
});
