import { assert, it } from "@effect/vitest";
import type { AgentdWorkspace, AgentdWorkspaceActionResult } from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import { keepOpen } from "./companyWorkspaces.ts";

const workspace = (name: string, more: Partial<AgentdWorkspace> = {}): AgentdWorkspace => ({
  name,
  state: "saved",
  repo: null,
  problem: null,
  spentToday: null,
  spentMonth: null,
  limitPerDay: null,
  limitPerMonth: null,
  limitReached: null,
  pricePerHour: null,
  currency: "USD",
  localKey: true,
  ownGateway: { origin: null },
  ...more,
});

it.effect("only the workspaces the gateway closed are opened again, and a busy one once more", () =>
  Effect.gen(function* () {
    const closed = yield* Queue.unbounded<ReadonlyArray<string>>();
    const woken: Array<string> = [];
    const cloud = workspace("cloud");
    const { ownGateway: _none, ...onLibraosCloud } = workspace("libraos");
    let busy = true;
    yield* keepOpen(Queue.take(closed), {
      list: () =>
        Effect.succeed({
          state: "listed",
          workspaces: [
            cloud,
            workspace("idle"),
            workspace("running", { state: "running" }),
            workspace("elsewhere", { localKey: false }),
            onLibraosCloud,
          ],
        }),
      act: ({ name, action }) =>
        Effect.sync((): AgentdWorkspaceActionResult => {
          woken.push(`${action} ${name}`);
          return busy
            ? { kind: "error", error: { code: "busy", message: "It is being saved." } }
            : { kind: "workspace", workspace: { ...cloud, state: "running" } };
        }),
    }).pipe(Effect.forkScoped);
    yield* Queue.offer(closed, ["cloud", "running", "elsewhere", "libraos"]);
    yield* TestClock.adjust("1 second");
    assert.deepStrictEqual(woken, ["wake cloud"]);
    busy = false;
    yield* TestClock.adjust("5 minutes");
    assert.deepStrictEqual(woken, ["wake cloud", "wake cloud"]);
  }).pipe(Effect.scoped),
);

it.effect("one is woken only while Engine has the key it was closed for (core#2188)", () =>
  Effect.gen(function* () {
    const closed = yield* Queue.unbounded<ReadonlyArray<string>>();
    const woken: Array<string> = [];
    let now = workspace("cloud", { state: "running" });
    yield* keepOpen(Queue.take(closed), {
      list: () => Effect.sync(() => ({ state: "listed" as const, workspaces: [now] })),
      act: ({ name }) =>
        Effect.sync((): AgentdWorkspaceActionResult => {
          woken.push(name);
          return { kind: "workspace", workspace: workspace(name, { state: "running" }) };
        }),
    }).pipe(Effect.forkScoped);
    yield* Queue.offer(closed, ["cloud"]);
    yield* TestClock.adjust("30 seconds");
    // Signed out while Engine was busy with the key.
    now = workspace("cloud", { unmanaged: "no_key" });
    yield* TestClock.adjust("2 minutes");
    assert.deepStrictEqual(woken, []);
    now = workspace("cloud");
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(woken, ["cloud"]);
  }).pipe(Effect.scoped),
);

it.effect("one Engine still lists as running is opened once it lists it as saved (core#2165)", () =>
  Effect.gen(function* () {
    const closed = yield* Queue.unbounded<ReadonlyArray<string>>();
    const woken: Array<string> = [];
    const next = yield* Deferred.make<void>();
    let state: AgentdWorkspace["state"] = "running";
    yield* keepOpen(Queue.take(closed), {
      list: () =>
        Effect.succeed({
          state: "listed",
          workspaces: [workspace("late", { state }), workspace("next")],
        }),
      act: ({ name }) =>
        Effect.sync((): AgentdWorkspaceActionResult => {
          woken.push(name);
          if (name === "next") Deferred.doneUnsafe(next, Effect.void);
          return { kind: "workspace", workspace: workspace(name, { state: "running" }) };
        }),
    }).pipe(Effect.forkScoped);
    yield* Queue.offer(closed, ["late"]);
    // Another one the gateway names meanwhile doesn't wait for it.
    yield* Queue.offer(closed, ["next"]);
    yield* Deferred.await(next);
    assert.deepStrictEqual(woken, ["next"]);
    state = "saved";
    yield* TestClock.adjust("10 minutes");
    assert.deepStrictEqual(woken, ["next", "late"]);
  }).pipe(Effect.scoped),
);
