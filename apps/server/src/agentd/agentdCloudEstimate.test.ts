import { describe, expect, it } from "@effect/vitest";
import {
  AgentdCommandError,
  AgentdNotFoundError,
  type AgentdError,
} from "@t3tools/contracts/agentd";
import * as Effect from "effect/Effect";

import { cloudEstimateOf, makeCloudEstimate } from "./agentdCloudEstimate.ts";

// Engine prints the Job API's figures as it sends them: dollars as decimal strings.
const FULL = JSON.stringify({
  n: 42,
  source: "cloud",
  window_days: 30,
  tool: "claude",
  low_usd: "0.40",
  median_usd: "1.25",
  high_usd: "3.00",
});

describe("cloudEstimateOf", () => {
  it("reads Engine's figures and the number of jobs behind them", () => {
    expect(cloudEstimateOf(`${FULL}\n`)).toEqual({
      jobs: 42,
      lowUsd: 0.4,
      medianUsd: 1.25,
      highUsd: 3,
    });
    expect(
      cloudEstimateOf(
        JSON.stringify({ n: 214, low_usd: "0.38", median_usd: "0.91", high_usd: "2.40" }),
      ),
    ).toEqual({ jobs: 214, lowUsd: 0.38, medianUsd: 0.91, highUsd: 2.4 });
    // Figures as JSON numbers read the same.
    expect(
      cloudEstimateOf(JSON.stringify({ n: 42, low_usd: 0.4, median_usd: 1.25, high_usd: 3 })),
    ).toEqual({ jobs: 42, lowUsd: 0.4, medianUsd: 1.25, highUsd: 3 });
  });

  it("has no estimate below 20 jobs, with or without figures", () => {
    // Engine leaves the figures out below its floor.
    expect(cloudEstimateOf(JSON.stringify({ window_days: 30, tool: "codex", n: 7 }))).toBeNull();
    expect(
      cloudEstimateOf(JSON.stringify({ n: 19, low_usd: 0.4, median_usd: 1, high_usd: 2 })),
    ).toBeNull();
    expect(
      cloudEstimateOf(JSON.stringify({ n: 20, low_usd: 0.4, median_usd: 1, high_usd: 2 })),
    ).toEqual({ jobs: 20, lowUsd: 0.4, medianUsd: 1, highUsd: 2 });
  });

  it("has no estimate from output that isn't one", () => {
    for (const stdout of [
      "",
      "estimate: not enough jobs",
      JSON.stringify({ n: 30, low_usd: 1, high_usd: 2 }),
      JSON.stringify({ n: 30, low_usd: 3, median_usd: 2, high_usd: 1 }),
      JSON.stringify({ n: 30, low_usd: -1, median_usd: 2, high_usd: 3 }),
      JSON.stringify({ n: "30", low_usd: 1, median_usd: 2, high_usd: 3 }),
      JSON.stringify({ n: 30.5, low_usd: 1, median_usd: 2, high_usd: 3 }),
      JSON.stringify({ n: 30, low_usd: "1.00", median_usd: "two", high_usd: "3.00" }),
      JSON.stringify({ n: 30, low_usd: "", median_usd: "2.00", high_usd: "3.00" }),
      JSON.stringify({ n: 30, low_usd: "-1.00", median_usd: "2.00", high_usd: "3.00" }),
      JSON.stringify({ n: 30, low_usd: "1e2", median_usd: "2e2", high_usd: "3e2" }),
    ]) {
      expect(cloudEstimateOf(stdout)).toBeNull();
    }
  });
});

describe("makeCloudEstimate", () => {
  const engine = (answer: (argv: ReadonlyArray<string>) => Effect.Effect<string, AgentdError>) => {
    const calls: Array<{ argv: ReadonlyArray<string>; command: string }> = [];
    const estimate = makeCloudEstimate({
      command: Effect.succeed("/opt/libraos/bin/libraos-core"),
      run: (argv, { command }) => {
        calls.push({ argv, command });
        return answer(argv);
      },
    });
    return { calls, estimate };
  };

  it.effect("runs `cloud estimate --tool T --json` on the Cloud Workers Engine", () =>
    Effect.gen(function* () {
      const { calls, estimate } = engine(() => Effect.succeed(FULL));
      expect(yield* estimate({ tool: "codex" })).toEqual({
        jobs: 42,
        lowUsd: 0.4,
        medianUsd: 1.25,
        highUsd: 3,
      });
      expect(calls).toEqual([
        {
          argv: ["cloud", "estimate", "--tool", "codex", "--json"],
          command: "/opt/libraos/bin/libraos-core",
        },
      ]);
    }),
  );

  it.effect("has no estimate from an Engine without the command, one that fails or none", () =>
    Effect.gen(function* () {
      const failures: ReadonlyArray<AgentdError> = [
        new AgentdCommandError({
          message: "error: unknown cloud subcommand estimate",
          notSetUp: false,
        }),
        new AgentdCommandError({
          message: "LibraOS Engine did not answer in time.",
          notSetUp: false,
        }),
        new AgentdCommandError({ message: "LibraOS Engine is not set up yet.", notSetUp: true }),
        new AgentdNotFoundError({ message: "LibraOS Engine could not be started." }),
      ];
      for (const failure of failures) {
        const { estimate } = engine(() => Effect.fail(failure));
        expect(yield* estimate({ tool: "claude" })).toBeNull();
      }

      const calls: string[] = [];
      const noCloud = makeCloudEstimate({
        command: Effect.succeed(null),
        run: (argv) => {
          calls.push(argv.join(" "));
          return Effect.succeed(FULL);
        },
      });
      expect(yield* noCloud({ tool: "claude" })).toBeNull();
      expect(calls).toEqual([]);

      const unanswered = makeCloudEstimate({
        command: Effect.fail(
          new AgentdCommandError({
            message: "LibraOS Engine did not answer the Cloud Workers probe.",
            notSetUp: false,
          }),
        ),
        run: () => Effect.succeed(FULL),
      });
      expect(yield* unanswered({ tool: "claude" })).toBeNull();
    }),
  );
});
