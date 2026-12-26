import * as Schema from "effect/Schema";
import { type M, msg } from "gt-i18n";

import { relayRequestFailureDetail } from "./errorPresentation.ts";
import * as ManagedRelay from "./managedRelay.ts";

const isRequestFailed = Schema.is(ManagedRelay.ManagedRelayRequestFailedError);
const isRequestTimeout = Schema.is(ManagedRelay.ManagedRelayRequestTimeoutError);

/** One short line for an error toast saying why a hosted relay request failed. */
export function relayFailureReason(cause: unknown, m: M): string | null {
  for (let current = cause, depth = 0; current instanceof Error && depth < 4; depth += 1) {
    if (isRequestTimeout(current)) return m(msg("Hosted relay timed out. Try again."));
    if (isRequestFailed(current)) {
      if (current.transportFailed)
        return m(msg("Could not reach the hosted relay. Check your network."));
      if (current.relayError) {
        return current.relayError._tag === "RelayInternalError"
<<<<<<< HEAD:apps/web/src/cloud/relayFailureReason.ts
          ? m(msg("The hosted relay is unavailable. Try again."))
          : relayRequestFailureDetail(current);
      }
      if (current.status === 504) return m(msg("Hosted relay timed out. Try again."));
      if ((current.status ?? 0) >= 500)
        return m(msg("The hosted relay is unavailable. Try again."));
      return relayRequestFailureDetail(current);
=======
          ? m(msg("T3 Connect is unavailable. Try again."))
          : relayRequestFailureDetail(current, m);
      }
      if (current.status === 504) return m(msg("T3 Connect timed out. Try again."));
      if ((current.status ?? 0) >= 500) return m(msg("T3 Connect is unavailable. Try again."));
      return relayRequestFailureDetail(current, m);
>>>>>>> upstream/main:packages/client-runtime/src/relay/failureReason.ts
    }
    current = current.cause;
  }
  return null;
}
