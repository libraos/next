import { assert, describe, it } from "@effect/vitest";
import {
  AgentdCommandError,
  type AgentdCloudGitHubCheck,
  type AgentdCloudSetup,
} from "@t3tools/contracts/agentd";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { LibraosGatewayError, type LibraosGatewayCredits } from "@t3tools/contracts/libraosGateway";
import { parallelWorkNote } from "@t3tools/provider-core/server/orchestrationInstructions";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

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
  githubReady: true as boolean | null,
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

  it("stays local when the signed-in key may not read its setting (missing_scope)", () => {
    assert.equal(handoffRuleMode({ ...routed, signedInSetting: "missing_scope" }), "local");
  });

  it("stays local without a GitHub origin or an Engine that places tasks", () => {
    assert.equal(handoffRuleMode({ ...routed, githubOrigin: false }), "local");
    assert.equal(handoffRuleMode({ ...routed, routing: false }), "local");
  });

  it("stays local when Cloud Workers can't reach the repository, not when that is unknown", () => {
    assert.equal(handoffRuleMode({ ...routed, githubReady: false }), "local");
    assert.equal(handoffRuleMode({ ...routed, githubReady: null }), "cloud");
  });

  it("reads the origin from Engine's setup, unknown checkouts as none", () => {
    const setup = { routing: true, routeSetting: "auto" as const, project: "acme/app" };
    assert.isTrue(handoffRuleInput(setup, null, null).githubOrigin);
    assert.isFalse(handoffRuleInput({ ...setup, project: null }, null, null).githubOrigin);
    assert.isFalse(handoffRuleInput({ ...setup, checkoutUnknown: true }, null, null).githubOrigin);
    assert.isFalse(handoffRuleInput(null, null, null).routing);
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
  signedIn: "auto" as "auto" | "local" | "missing_scope" | "failed" | "signed_out",
  keyRevision: 0,
  setupReads: 0,
  setupFails: false,
  github: "ready" as AgentdCloudGitHubCheck["state"],
};

const layerFor = () =>
  layerCloudHandoffRule.pipe(
    Layer.provide(
      Layer.mock(AgentdBridge)({
        cloudSetup: () =>
          Effect.suspend(() => {
            world.setupReads += 1;
            return world.setupFails
              ? Effect.fail(new AgentdCommandError({ message: "no answer", notSetUp: false }))
              : Effect.succeed(world.setup);
          }),
        cloudGitHubCheck: () =>
          Effect.sync(() => ({ state: world.github }) as AgentdCloudGitHubCheck),
        defaultWorker: Effect.succeed("codex"),
      }),
    ),
    Layer.provide(
      Layer.mock(LibraosGateway.LibraosGateway)({
        credits: Effect.suspend(() =>
          world.signedIn === "missing_scope"
            ? Effect.fail(
                new LibraosGatewayError({ message: "no budget scope", reason: "missing_scope" }),
              )
            : world.signedIn === "failed"
              ? Effect.fail(new LibraosGatewayError({ message: "LibraOS could not read" }))
              : world.signedIn === "signed_out"
                ? Effect.succeed(null)
                : Effect.succeed({
                    route: { setting: world.signedIn },
                  } as unknown as LibraosGatewayCredits),
        ),
        keyRevision: Effect.sync(() => world.keyRevision),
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

it.effect("sends nothing to the cloud from a checkout GitHub isn't connected for", () =>
  Effect.gen(function* () {
    world.setup = { ...world.setup, githubAvailable: true };
    world.github = "not_connected";
    const rule = yield* CloudHandoffRule;
    const text = yield* rule.forTurn({ threadId, cwd: "/home/user/unconnected" });
    world.github = "ready";
    assert.notInclude(text ?? "", "handoff_offer");
    assert.include(yield* rule.forTurn({ threadId, cwd: "/home/user/connected" }), "handoff_offer");
  }).pipe(Effect.provide(layerFor())),
);

it.effect(
  "says once that This machine applies again, then only how to answer a request for parallel work",
  () =>
    Effect.gen(function* () {
      world.signedIn = "auto";
      const rule = yield* CloudHandoffRule;
      assert.isDefined(yield* rule.forTurn({ threadId, cwd: "/home/user/app" }));
      world.setup = { ...world.setup, routeSetting: "local" };
      // The account read is cached for a short while, so a new checkout path reads it fresh here.
      const again = yield* rule.forTurn({ threadId, cwd: "/home/user/app/." });
      assert.include(again, "This machine");
      assert.include(again, parallelWorkNote("45m,$3"));
      assert.notInclude(again, "handoff_offer");
      assert.equal(
        yield* rule.forTurn({ threadId, cwd: "/home/user/app/." }),
        parallelWorkNote("45m,$3"),
      );
      world.setup = { ...world.setup, routeSetting: "auto" };
    }).pipe(Effect.provide(layerFor())),
);

it.effect("adds nothing for a thread with no checkout", () =>
  Effect.gen(function* () {
    const rule = yield* CloudHandoffRule;
    assert.isUndefined(yield* rule.forTurn({ threadId: ThreadId.make("thread:chat"), cwd: null }));
  }).pipe(Effect.provide(layerFor())),
);

it.effect("keeps a resumed thread local when the key no longer has the budget scope", () =>
  Effect.gen(function* () {
    const turn = { threadId: ThreadId.make("thread:s1"), cwd: "/a" };
    const forTurn = Effect.gen(function* () {
      const rule = yield* CloudHandoffRule;
      return yield* rule.forTurn(turn);
    });
    world.signedIn = "auto";
    assert.include(yield* forTurn.pipe(Effect.provide(layerFor())), "where=auto");
    // The provider still has the earlier turn after Next restarted and lost its in-memory state.
    world.signedIn = "missing_scope";
    const resumed = yield* forTurn.pipe(Effect.provide(layerFor()));
    world.signedIn = "auto";
    assert.include(resumed, "earlier hand-off notes no longer apply");
    assert.notInclude(resumed, "where=auto");
  }),
);

it.effect("tells a thread from before a restart once that tasks run on this machine now", () =>
  Effect.gen(function* () {
    world.signedIn = "auto";
    world.setup = { ...world.setup, routeSetting: "local" };
    const rule = yield* CloudHandoffRule;
    const old = { threadId: ThreadId.make("thread:r1"), cwd: "/r", continued: true };
    assert.include(yield* rule.forTurn(old), "earlier hand-off notes no longer apply");
    assert.equal(yield* rule.forTurn(old), parallelWorkNote("45m,$3"));
    assert.equal(
      yield* rule.forTurn({ threadId: ThreadId.make("thread:r2"), cwd: "/r" }),
      parallelWorkNote("45m,$3"),
    );
    world.setup = { ...world.setup, routeSetting: "auto" };
  }).pipe(Effect.provide(layerFor())),
);

it.effect("still tells a thread from before a restart after a first read that failed", () =>
  Effect.gen(function* () {
    world.signedIn = "auto";
    world.setup = { ...world.setup, routeSetting: "local" };
    const rule = yield* CloudHandoffRule;
    const old = { threadId: ThreadId.make("thread:r3"), cwd: "/r3", continued: true };
    world.setupFails = true;
    const unread = yield* rule.forTurn(old);
    world.setupFails = false;
    assert.isUndefined(unread);
    yield* TestClock.adjust("30 seconds");
    assert.include(yield* rule.forTurn(old), "earlier hand-off notes no longer apply");
    assert.equal(yield* rule.forTurn(old), parallelWorkNote("45m,$3"));
    world.setup = { ...world.setup, routeSetting: "auto" };
  }).pipe(Effect.provide(layerFor())),
);

it.effect("still hands off when the signed-in read fails for another reason", () =>
  Effect.gen(function* () {
    const rule = yield* CloudHandoffRule;
    world.signedIn = "failed";
    assert.include(
      yield* rule.forTurn({ threadId: ThreadId.make("thread:s2"), cwd: "/b" }),
      "where=auto",
    );
    world.signedIn = "auto";
  }).pipe(Effect.provide(layerFor())),
);

it.effect("reads the signed-in setting again at once after the key changes or is signed out", () =>
  Effect.gen(function* () {
    const rule = yield* CloudHandoffRule;
    world.signedIn = "auto";
    const turn = { threadId: ThreadId.make("thread:k"), cwd: "/k" };
    assert.include(yield* rule.forTurn(turn), "where=auto");
    // Replaced with a key without the budget scope, inside the cache window.
    world.signedIn = "missing_scope";
    world.keyRevision += 1;
    const local = yield* rule.forTurn(turn);
    assert.include(local, "This machine");
    assert.notInclude(local, "where=auto");
    // Signed out: no key, so the rule is as before any sign-in.
    world.signedIn = "signed_out";
    world.keyRevision += 1;
    assert.include(yield* rule.forTurn(turn), "where=auto");
    world.signedIn = "auto";
  }).pipe(Effect.provide(layerFor())),
);

it.effect("keeps the same key's setting for the cache window", () =>
  Effect.gen(function* () {
    const rule = yield* CloudHandoffRule;
    world.signedIn = "auto";
    assert.include(
      yield* rule.forTurn({ threadId: ThreadId.make("thread:t1"), cwd: "/t" }),
      "where=auto",
    );
    world.signedIn = "missing_scope";
    yield* TestClock.adjust("29 seconds");
    assert.include(
      yield* rule.forTurn({ threadId: ThreadId.make("thread:t2"), cwd: "/t" }),
      "where=auto",
    );
    yield* TestClock.adjust("1 second");
    const local = yield* rule.forTurn({ threadId: ThreadId.make("thread:t3"), cwd: "/t" });
    world.signedIn = "auto";
    assert.include(local, "This machine");
    assert.notInclude(local, "where=auto");
  }).pipe(Effect.provide(layerFor())),
);
