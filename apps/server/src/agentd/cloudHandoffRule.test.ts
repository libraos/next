import { assert, describe, it } from "@effect/vitest";
import { ThreadId, type AgentdCloudSetup, type LibraosGatewayCredits } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as LibraosGateway from "../gateway/LibraosGateway.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import {
  CloudHandoffRule,
  handoffRuleInput,
  handoffRuleMode,
  layer as layerCloudHandoffRule,
} from "./cloudHandoffRule.ts";

const routed = {
  routing: true,
  engineSetting: "auto" as const,
  signedInSetting: "auto" as const,
  githubOrigin: true,
};

describe("handoffRuleMode", () => {
  it("hands off under Cloud Workers first in a GitHub checkout", () => {
    assert.equal(handoffRuleMode(routed), "cloud");
    assert.equal(handoffRuleMode({ ...routed, signedInSetting: null }), "cloud");
  });

  it("keeps today's text when either account says This machine", () => {
    assert.equal(handoffRuleMode({ ...routed, engineSetting: "local" }), "local");
    assert.equal(handoffRuleMode({ ...routed, signedInSetting: "local" }), "local");
    assert.equal(handoffRuleMode({ ...routed, engineSetting: null }), "local");
  });

  it("stays local without a GitHub origin or an Engine that places tasks", () => {
    assert.equal(handoffRuleMode({ ...routed, githubOrigin: false }), "local");
    assert.equal(handoffRuleMode({ ...routed, routing: false }), "local");
  });

  it("reads the origin from Engine's setup, unknown checkouts as none", () => {
    const setup = { routing: true, routeSetting: "auto" as const, project: "acme/app" };
    assert.isTrue(handoffRuleInput(setup, null).githubOrigin);
    assert.isFalse(handoffRuleInput({ ...setup, project: null }, null).githubOrigin);
    assert.isFalse(handoffRuleInput({ ...setup, checkoutUnknown: true }, null).githubOrigin);
    assert.isFalse(handoffRuleInput(null, null).routing);
  });
});

const threadId = ThreadId.make("thread:rule");
const world = {
  setup: {
    supported: true,
    routing: true,
    routeSetting: "auto",
    project: "acme/app",
  } as unknown as AgentdCloudSetup,
  signedIn: "auto" as "auto" | "local",
  setupReads: 0,
};

const layerFor = () =>
  layerCloudHandoffRule.pipe(
    Layer.provide(
      Layer.mock(AgentdBridge)({
        cloudSetup: () =>
          Effect.sync(() => {
            world.setupReads += 1;
            return world.setup;
          }),
        defaultWorker: Effect.succeed("codex"),
      }),
    ),
    Layer.provide(
      Layer.mock(LibraosGateway.LibraosGateway)({
        credits: Effect.sync(
          () =>
            ({
              route: { setting: world.signedIn },
            }) as unknown as LibraosGatewayCredits,
        ),
      }),
    ),
    Layer.provide(ServerSettings.layerTest({ agentdDefaultBudget: "45m,$3" })),
  );

it.effect("tells a turn to hand code changes off, with the default budget and worker", () =>
  Effect.gen(function* () {
    world.setupReads = 0;
    const rule = yield* CloudHandoffRule;
    const text = yield* rule.forTurn({ threadId, cwd: "/home/user/app" });
    assert.include(text, "where=auto");
    assert.include(text, "budget=45m,$3");
    assert.include(text, "worker=codex");
    assert.include(text, "cwd=`/home/user/app`");
    // A second turn within the cache reads no account again.
    yield* rule.forTurn({ threadId, cwd: "/home/user/app" });
    assert.equal(world.setupReads, 1);
  }).pipe(Effect.provide(layerFor())),
);

it.effect("says once that This machine applies again, then keeps today's text", () =>
  Effect.gen(function* () {
    world.signedIn = "auto";
    const rule = yield* CloudHandoffRule;
    assert.isDefined(yield* rule.forTurn({ threadId, cwd: "/home/user/app" }));
    world.setup = { ...world.setup, routeSetting: "local" };
    // The account read is cached for a short while, so a new checkout path reads it fresh here.
    const again = yield* rule.forTurn({ threadId, cwd: "/home/user/app/." });
    assert.include(again, "This machine");
    assert.notInclude(again, "handoff_offer");
    assert.isUndefined(yield* rule.forTurn({ threadId, cwd: "/home/user/app/." }));
    world.setup = { ...world.setup, routeSetting: "auto" };
  }).pipe(Effect.provide(layerFor())),
);

it.effect("keeps today's text for a thread with no checkout", () =>
  Effect.gen(function* () {
    const rule = yield* CloudHandoffRule;
    assert.isUndefined(yield* rule.forTurn({ threadId: ThreadId.make("thread:chat"), cwd: null }));
  }).pipe(Effect.provide(layerFor())),
);
