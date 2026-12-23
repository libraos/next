import { assert, it } from "@effect/vitest";
import type { AgentdWorkspace, AgentdWorkspaceActionResult } from "@t3tools/contracts";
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
