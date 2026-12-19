import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const MAX_RETRIES = 3;
const MAX_WAIT_MS = 30_000;

export const retryConsoleRateLimit = Effect.fn("Console.retryRateLimit")(function* <
  A extends { readonly status: number; readonly retryAfter: string | undefined },
  E,
  R,
>(request: Effect.Effect<A, E, R>) {
  for (let attempt = 0; ; attempt++) {
    const answer = yield* request;
    if (answer.status !== 429 || attempt === MAX_RETRIES) return answer;
    const header = answer.retryAfter?.trim() ?? "";
    const wait = /^\d+$/.test(header)
      ? Number(header) * 1000
      : Option.getOrElse(Option.map(DateTime.make(header), DateTime.toEpochMillis), () => NaN) -
        (yield* Clock.currentTimeMillis);
    // Honor longer requests by giving up, rather than retrying sooner than Console asked.
    if (wait > MAX_WAIT_MS) return answer;
    const delay = Number.isNaN(wait) ? 1000 * 2 ** attempt : wait;
    if (delay > 0) yield* Effect.sleep(delay);
  }
});
