import { assert, describe, it } from "@effect/vitest";

import { makeThreadPlans, type PlanInThread } from "./threadPlans.ts";

const plan = (change: Partial<PlanInThread<string>> = {}): PlanInThread<string> => ({
  tasks: new Set(["a", "b"]),
  whole: true,
  held: [],
  told: new Set(["a", "b"]),
  reported: new Set(["a", "b"]),
  ...change,
});

describe("makeThreadPlans", () => {
  const world = (...ids: ReadonlyArray<string>) => {
    const open = new Set(ids);
    return { open, threads: makeThreadPlans<string>(() => open) };
  };

  it("forgets a reported plan and its thread with the last user", () => {
    const { threads } = world("another plan's task");
    const first = threads.use("t");
    first.plans.set("p", plan());
    // Its end is marked and still to be told: the plan must know it was in the report.
    assert.strictEqual(threads.use("t"), first);
    threads.letGo("t");
    assert.isTrue(first.plans.has("p"));
    threads.letGo("t");
    assert.deepEqual(threads.ids(), []);
  });

  it("keeps a plan while an end is held or a task is open", () => {
    const { open, threads } = world("b");
    threads.use("t").plans.set("p", plan({ told: new Set(["a"]) }));
    threads.letGo("t");
    assert.deepEqual(threads.ids(), ["t"]);

    open.clear();
    threads.use("t").plans.set("p", plan({ held: ["a"] }));
    threads.letGo("t");
    assert.deepEqual(threads.ids(), ["t"]);

    // Told since, or its links were pruned.
    threads.use("t").plans.set("p", plan());
    threads.letGo("t");
    assert.deepEqual(threads.ids(), []);
  });

  it("keeps a plan not seen in full while the thread has any open task", () => {
    const { open, threads } = world("c");
    threads.use("t").plans.set("p", plan({ whole: false }));
    threads.letGo("t");
    assert.deepEqual(threads.ids(), ["t"]);
    open.clear();
    threads.use("t");
    threads.letGo("t");
    assert.deepEqual(threads.ids(), []);
  });

  it("forgets a deleted thread, its semaphore only once nobody waits for it", () => {
    const { threads } = world("a");
    const used = threads.use("t");
    used.plans.set("p", plan({ held: ["a"] }));
    threads.forget("t");
    assert.equal(used.plans.size, 0);
    assert.strictEqual(threads.use("t").telling, used.telling);
    threads.letGo("t");
    threads.letGo("t");
    assert.deepEqual(threads.ids(), []);

    threads.use("t").plans.set("p", plan({ held: ["a"] }));
    threads.letGo("t");
    threads.forget("t");
    assert.deepEqual(threads.ids(), []);
  });
});
