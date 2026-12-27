import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { readAgentdScheduleDraft } from "@t3tools/shared/agentdScheduleDraft";
import { ENGINE_SCHEDULE_DRAFT } from "@t3tools/shared/testing/agentdSchedules";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, list, engine, presses, sent, answer, drafts, dialogConfirm } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => <>{children}</>,
  list: { current: { data: null as unknown, failure: null, refresh: vi.fn() } },
  // What Engine lists when read again; null keeps what the card was rendered with.
  engine: { current: null as unknown },
  presses: new Map<string, () => void>(),
  sent: [] as Array<unknown>,
  answer: { current: { kind: "done", nextDue: null } as unknown },
  drafts: new Map<string, string>(),
  dialogConfirm: vi.fn(),
}));

vi.mock("react-native", () => ({ View: Children }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../../i18n/formattingLocale", () => ({ useFormattingLocale: () => "en-US" }));
vi.mock("../../state/agentd", () => ({
  agentdEnvironment: { schedules: () => "schedules", scheduleAction: { permissionAtom: () => 1 } },
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => list.current }));
vi.mock("../../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return {
    appAtomRegistry: Object.assign(AtomRegistry.make(), {
      refresh: () => {
        if (engine.current !== null) list.current = engine.current as typeof list.current;
      },
      get: () => AsyncResult.success(list.current.data),
    }),
  };
});
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (value: unknown) => {
    sent.push(value);
    return { _tag: "Success", value: answer.current };
  },
}));
vi.mock("../../state/use-composer-drafts", () => ({
  getComposerDraftSnapshot: (key: string) => ({ text: drafts.get(key) ?? "" }),
  setComposerDraftText: (key: string, text: string) => drafts.set(key, text),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Dialog", () => ({ confirm: dialogConfirm }));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => {
    presses.set(label, onPress);
    return <button>{label}</button>;
  },
}));

import { ScheduleDraftCard } from "./ScheduleDraftCard";

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const draft = readAgentdScheduleDraft(ENGINE_SCHEDULE_DRAFT)!;

const listed = (extra: Record<string, unknown> = {}) => ({
  data: {
    state: "listed",
    canDraft: true,
    schedules: [
      {
        name: "weekday-deps",
        source: "engine",
        enabled: false,
        digest: "3298b4d4aa70",
        clock: "local",
        where: "local",
        goal: draft.goal,
        cron: draft.cron,
        timezone: draft.timezone,
        definition: [
          { key: "check", value: draft.check },
          { key: "worker", value: draft.worker },
          { key: "budget", value: draft.budget },
          { key: "max_spend", value: draft.maxSpend },
          ...(draft.more ?? []),
        ],
        ...extra,
      },
    ],
  },
  failure: null,
  refresh: vi.fn(),
});

const render = (value = draft) =>
  renderToStaticMarkup(
    <ScheduleDraftCard environmentId={environmentId} threadId={threadId} draft={value} />,
  );

describe("ScheduleDraftCard on the phone", () => {
  beforeEach(() => {
    presses.clear();
    sent.length = 0;
    drafts.clear();
    dialogConfirm.mockClear();
    answer.current = { kind: "done", nextDue: null };
    list.current = listed();
    engine.current = null;
  });

  it("shows Engine's own draft whole, with its next three times and its three actions", () => {
    // The card shows each time in the viewer's zone; Tokyo is 9 hours ahead of Engine's UTC.
    const previousZone = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    let html: string;
    try {
      html = render();
    } finally {
      if (previousZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousZone;
    }
    expect(html).toContain("Update the dependencies and open a pull request");
    expect(html).toContain("claude · check: go test ./...");
    expect(html).toContain("Every weekday at 9:00");
    expect(html).toContain("Europe/Berlin");
    expect(html.replace(/\s/g, " ")).toContain(
      "Next: Thu, Dec 17, 5:00 PM · Fri, Dec 18, 5:00 PM · Mon, Dec 21, 5:00 PM<",
    );
    expect(html).toContain("Runs only while this computer is on");
    expect(html).toContain("Each run: up to 30m · Spending cap: $5");
    expect(html).toContain("rev: rev-56d5203a1f");
    for (const label of ["Enable", "Edit in chat", "Discard"])
      expect(html).toContain(`<button>${label}</button>`);
  });

  it("enables with the key and digest shown; Edit in chat only fills the composer", async () => {
    render();
    presses.get("Edit in chat")?.();
    expect(sent).toEqual([]);
    expect(drafts.get(`${environmentId}:${threadId}`)).toBe("Change the automation weekday-deps: ");
    presses.get("Enable")?.();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      environmentId,
      input: { name: "weekday-deps", action: "enable", source: "engine", digest: "3298b4d4aa70" },
    });
  });

  it("Edit in chat keeps what the person typed and adds the request once", () => {
    const key = `${environmentId}:${threadId}`;
    drafts.set(key, "Also check the lockfile");
    render();
    presses.get("Edit in chat")?.();
    presses.get("Edit in chat")?.();
    expect(drafts.get(key)).toBe("Also check the lockfile\nChange the automation weekday-deps: ");
  });

  it.each([
    "Why does it say “Change the automation weekday-deps: ”?",
    "Change the automation weekday-deps: is what it said",
  ])("Edit in chat adds the request once to text that only has it: %s", (quoted) => {
    const key = `${environmentId}:${threadId}`;
    drafts.set(key, quoted);
    render();
    presses.get("Edit in chat")?.();
    presses.get("Edit in chat")?.();
    expect(drafts.get(key)).toBe(`${quoted}\nChange the automation weekday-deps: `);
  });

  it("offers no Discard once the automation is on: it is deleted under Automations", () => {
    list.current = listed({ enabled: true });
    const html = render();
    expect(html).toContain("On. It runs on schedule.");
    expect(html).not.toContain("<button>Discard</button>");
    expect(presses.has("Discard")).toBe(false);
  });

  it("discards with the digest only after the person confirms", async () => {
    render();
    presses.get("Discard")?.();
    expect(sent).toEqual([]);
    dialogConfirm.mock.calls[0]?.[0].onConfirm();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      environmentId,
      input: { name: "weekday-deps", action: "remove", source: "engine", digest: "3298b4d4aa70" },
    });
  });

  it("deletes nothing when the automation was turned on while the question was open", async () => {
    render();
    presses.get("Discard")?.();
    list.current = listed({ enabled: true });
    dialogConfirm.mock.calls[0]?.[0].onConfirm();
    await Promise.resolve();
    expect(sent).toEqual([]);
  });

  it("reads Engine again before discarding: one turned on elsewhere is kept", async () => {
    render();
    presses.get("Discard")?.();
    // The phone's cached list still says off; Engine's says on, under the same digest.
    engine.current = listed({ enabled: true });
    await dialogConfirm.mock.calls[0]?.[0].onConfirm();
    expect(sent).toEqual([]);
  });

  it("reloads on a stale digest", async () => {
    answer.current = { kind: "stale", message: "conflict" };
    render();
    presses.get("Enable")?.();
    await vi.waitFor(() => expect(list.current.refresh).toHaveBeenCalledTimes(1));
  });

  it("offers no Enable for a newer draft of the name, a cloud draft or an unknown field", () => {
    list.current = listed({ digest: "9a1b2c3d4e5f" });
    expect(render()).not.toContain("<button>Enable</button>");
    list.current = listed({ where: "cloud" });
    expect(render({ ...draft, where: "cloud" })).toContain(
      "Cloud automations aren’t available yet",
    );
    expect(render({ ...draft, where: "cloud" })).not.toContain("<button>Enable</button>");
    const unknown = readAgentdScheduleDraft({
      ...ENGINE_SCHEDULE_DRAFT,
      definition: { ...ENGINE_SCHEDULE_DRAFT.definition, env: "TOKEN=1" },
    })!;
    expect(render(unknown)).not.toContain("<button>Enable</button>");
  });

  it("offers no action when the card says other than Engine keeps under its digest", () => {
    for (const html of [
      render({ ...draft, goal: "Read the logs" }),
      ((list.current = listed({ goal: "Delete the old branches" })), render()),
      ((list.current = listed({ enabled: true, where: "cloud" })), render()),
    ]) {
      expect(html).toContain("doesn’t match the automation LibraOS Engine keeps");
      expect(html).not.toContain("<button>Enable</button>");
      expect(html).not.toContain("<button>Discard</button>");
    }
    list.current = listed({ definition: null });
    expect(render()).toContain("Part of this automation can’t be shown here");
    expect(render()).not.toContain("<button>Enable</button>");
  });

  it("says why when Engine's list can't be read, and offers only to read it again", () => {
    const unread = (data: unknown, error: string | null) => ({ ...listed(), data, error }) as never;
    for (const state of [
      unread({ state: "failed", message: "database is locked" }, null),
      unread(null, "database is locked"),
    ]) {
      list.current = state;
      const html = render();
      expect(html).toContain("Couldn’t read LibraOS Engine");
      expect(html).toContain("database is locked");
      expect(html).not.toContain("<button>Enable</button>");
      expect(html).not.toContain("<button>Discard</button>");
      presses.get("Try again")?.();
      expect(list.current.refresh).toHaveBeenCalledTimes(1);
    }
    list.current = unread({ state: "engine-too-old" }, null);
    expect(render()).toContain("needs a newer LibraOS Engine");
  });

  it("says a newer Engine is needed without schedule add", () => {
    list.current = { ...listed(), data: { ...listed().data, canDraft: false } };
    expect(render()).toContain("needs a newer LibraOS Engine");
    expect(render()).not.toContain("<button>Enable</button>");
    expect(render()).not.toContain("<button>Discard</button>");
  });
});
