import type {
  AgentdCloudEstimate,
  AgentdCloudEstimateInput,
  AgentdError,
} from "@t3tools/contracts/agentd";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { agentdArgs } from "./agentdCommands.ts";

/** Below this many recent jobs Engine leaves the figures out, and the app shows none. */
const CLOUD_ESTIMATE_FLOOR = 20;

// Engine prints the Job API's figures as it sends them, dollars as decimal strings ("0.38").
const figure = Schema.optionalKey(Schema.NullOr(Schema.Union([Schema.String, Schema.Number])));
const estimateJson = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ n: Schema.Number, low_usd: figure, median_usd: figure, high_usd: figure }),
  ),
);

function amount(value: string | number | null | undefined): number | null {
  const usd = typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value;
  return typeof usd === "number" && Number.isFinite(usd) && usd >= 0 ? usd : null;
}

/** `agentd cloud estimate --json`; null without all three figures or below the floor. */
export function cloudEstimateOf(stdout: string): AgentdCloudEstimate | null {
  const parsed = estimateJson(stdout.trim());
  if (parsed._tag === "None") return null;
  const { n } = parsed.value;
  if (!Number.isInteger(n) || n < CLOUD_ESTIMATE_FLOOR) return null;
  const low = amount(parsed.value.low_usd);
  const median = amount(parsed.value.median_usd);
  const high = amount(parsed.value.high_usd);
  if (low === null || median === null || high === null || low > median || median > high)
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
