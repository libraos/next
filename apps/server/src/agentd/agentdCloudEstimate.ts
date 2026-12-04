import type {
  AgentdCloudEstimate,
  AgentdCloudEstimateInput,
  AgentdError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { agentdArgs } from "./agentdCommands.ts";

/** Below this many recent jobs Engine leaves the figures out, and the app shows none. */
const CLOUD_ESTIMATE_FLOOR = 20;

const estimateJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      n: Schema.Number,
      low_usd: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      median_usd: Schema.optionalKey(Schema.NullOr(Schema.Number)),
      high_usd: Schema.optionalKey(Schema.NullOr(Schema.Number)),
    }),
  ),
);

const amount = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

/** `agentd cloud estimate --json`; null without all three figures or below the floor. */
export function cloudEstimateOf(stdout: string): AgentdCloudEstimate | null {
  const parsed = estimateJson(stdout.trim());
  if (parsed._tag === "None") return null;
  const { n, low_usd: low, median_usd: median, high_usd: high } = parsed.value;
  if (!Number.isInteger(n) || n < CLOUD_ESTIMATE_FLOOR) return null;
  if (!amount(low) || !amount(median) || !amount(high) || low > median || median > high)
    return null;
  return { jobs: n, lowUsd: low, medianUsd: median, highUsd: high };
}

/**
 * What recent cloud jobs with a tool cost. Any miss is null, never an error: an Engine without
 * Cloud Workers or `cloud estimate`, one that fails or doesn't answer in time.
 */
export const makeCloudEstimate = ({
  command,
  run,
}: {
  /** The Engine to ask; null when it has no Cloud Workers. */
  readonly command: Effect.Effect<string | null, AgentdError>;
  readonly run: (
    argv: ReadonlyArray<string>,
    options: { readonly command: string },
  ) => Effect.Effect<string, AgentdError>;
}) =>
  Effect.fn("AgentdCloud.estimate")(function* ({ tool }: AgentdCloudEstimateInput) {
    return yield* command.pipe(
      Effect.flatMap((engine) =>
        engine === null
          ? Effect.succeed(null)
          : run(agentdArgs.cloudEstimate(tool), { command: engine }).pipe(
              Effect.map(cloudEstimateOf),
            ),
      ),
      Effect.timeout("20 seconds"),
      Effect.orElseSucceed(() => null),
    );
  });
