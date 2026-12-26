import { createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import * as Effect from "effect/Effect";
<<<<<<< HEAD
=======
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
>>>>>>> upstream/main
import * as Schema from "effect/Schema";
import { msg } from "gt-i18n";

import { connectionAtomRuntime } from "../../connection/runtime.ts";
import { m } from "../../i18n/messages.ts";

class UpdatesNotConfiguredError extends Schema.TaggedError<UpdatesNotConfiguredError>()(
  "UpdatesNotConfiguredError",
  {},
) {
  override get message() {
    return m(msg("Updates are not configured for this build."));
  }
}

// This build has no release source (no upstream feed, and no mirror the app knows of), so the
// check refuses without a request, as apps/mobile's findEnvironmentUpdate does.
const findEnvironmentUpdate = Effect.fn("NitroSettings.findEnvironmentUpdate")(function* (
  _currentVersion: string,
) {
  return yield* new UpdatesNotConfiguredError();
});

export const checkEnvironmentUpdate = createRuntimeCommand(connectionAtomRuntime, {
  label: "nitro:settings:check-environment-update",
  concurrency: { mode: "singleFlight", key: (version: string) => version },
  execute: (currentVersion: string) =>
    findEnvironmentUpdate(currentVersion).pipe(Effect.timeout("20 seconds")),
});
