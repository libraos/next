import { assert, it } from "@effect/vitest";
import type {
  AgentdWorkspace,
  AgentdWorkspaceActionResult,
  AgentdWorkspaces,
} from "@t3tools/contracts/agentd";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import { keepOpen, renewKeys } from "./companyWorkspaces.ts";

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

const COMPANY = "https://gateway.example.com";

it.effect(
  "a new company key gets each running workspace on its gateway a new key once (core#2209)",
  () =>
    Effect.gen(function* () {
      const keys = yield* Queue.unbounded<string>();
      const acts: Array<string> = [];
      const running = { state: "running" } as const;
      const { ownGateway: _none, ...onLibraosCloud } = workspace("libraos", running);
      // Engine's list is from before the key at first, and lists the person's own as unreachable.
      let stale = true;
      let listed = 0;
      yield* renewKeys(Queue.take(keys), {
        list: () =>
          Effect.sync(() => {
            listed += 1;
            return {
              state: "listed" as const,
              workspaces: [
                workspace("cloud", stale ? { state: "unreachable", unmanaged: "no_key" } : running),
                workspace("second", { ...running, ownGateway: { origin: COMPANY } }),
                workspace("saved"),
                workspace("gone", { ...running, unmanaged: "missing" }),
                workspace("elsewhere", { ...running, localKey: false }),
                workspace("personal", {
                  ...running,
                  ownGateway: { origin: "https://own.example" },
                }),
                onLibraosCloud,
              ],
            };
          }),
        act: ({ name, action }) =>
          Effect.sync((): AgentdWorkspaceActionResult => {
            acts.push(`${action} ${name}`);
            return name === "second"
              ? { kind: "error", error: { code: "busy", message: "Another command runs." } }
              : { kind: "key", renewed: true };
          }),
      }).pipe(Effect.forkScoped);
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual([listed, acts], [0, []]);
      yield* Queue.offer(keys, COMPANY);
      yield* TestClock.adjust("1 second");
      assert.deepStrictEqual(acts, ["renewKey second"]);
      stale = false;
      yield* TestClock.adjust("10 minutes");
      // One that refused isn't asked again: the next chat that waits for its models does.
      assert.deepStrictEqual(acts, ["renewKey second", "renewKey cloud"]);
      const looks = listed;
      yield* TestClock.adjust("1 hour");
      assert.strictEqual(listed, looks);
      // The next sign-in or switch of teams brings another.
      yield* Queue.offer(keys, COMPANY);
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(acts.slice(2).toSorted(), ["renewKey cloud", "renewKey second"]);
    }).pipe(Effect.scoped),
);

it.effect(
  "a newer company key takes the place of one LibraOS Engine never listed the workspaces for (core#2209)",
  () =>
    Effect.gen(function* () {
      const keys = yield* Queue.unbounded<string>();
      const acts: Array<string> = [];
      let list: AgentdWorkspaces = {
        state: "failed",
        error: { code: "failed", message: "Engine couldn't list." },
      };
      yield* renewKeys(Queue.take(keys), {
        list: () => Effect.sync(() => list),
        act: ({ name }) =>
          Effect.sync((): AgentdWorkspaceActionResult => {
            acts.push(name);
            return { kind: "error", error: { code: "engine_older", message: "Update." } };
          }),
      }).pipe(Effect.forkScoped);
      yield* Queue.offer(keys, "https://first.example");
      yield* TestClock.adjust("20 seconds");
      yield* Queue.offer(keys, COMPANY);
      yield* TestClock.adjust("1 second");
      list = {
        state: "listed",
        workspaces: [
          workspace("first", { state: "running", ownGateway: { origin: "https://first.example" } }),
          workspace("cloud", { state: "running", ownGateway: { origin: COMPANY } }),
        ],
      };
      yield* TestClock.adjust("10 minutes");
      assert.deepStrictEqual(acts, ["cloud"]);
    }).pipe(Effect.scoped),
);
