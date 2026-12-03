import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import { whenUnknownRequest } from "./agentd.ts";

const outdated = whenUnknownRequest("agentd.cloudRepos", { state: "server_outdated" } as const);

it.effect("reads a server that predates a request as its fallback, and keeps other failures", () =>
  Effect.gen(function* () {
    expect(yield* Effect.die("Unknown request tag: agentd.cloudRepos").pipe(outdated)).toEqual({
      state: "server_outdated",
    });
    expect(yield* Effect.succeed({ state: "listed" }).pipe(outdated)).toEqual({
      state: "listed",
    });
    for (const failing of [
      Effect.die("Unknown request tag: agentd.cloudSetup"),
      Effect.die(new Error("socket closed")),
      Effect.fail("agentd failed"),
    ]) {
      expect(Exit.isFailure(yield* Effect.exit(failing.pipe(outdated)))).toBe(true);
    }
  }),
);
