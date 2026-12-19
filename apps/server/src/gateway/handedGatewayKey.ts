import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { enterpriseMarkerFile } from "./gatewayKeyModels.ts";
import { GATEWAY_KEY_SECRET, readGatewayKey } from "./gatewaySetup.ts";

// A Cloud workspace's server is handed a Gateway key of its own by the computer that connects it
// (core#2069), on stdin. It is kept as a signed-in key waiting for its models is: the server adds
// the Gateway agents at its next start, which that computer brings about. A marker tells a handed
// key from one the person connected in the workspace, which is never replaced.

/** Present while a connected key waits for the Gateway to name its models, across restarts too. */
export const gatewayAgentsPendingFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "libraos-gateway-agents-pending");

/** Present while the connected key is one the connecting computer handed in. */
export const handedGatewayKeyFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "libraos-gateway-handed");

/** Whether the server has a Gateway key, and whose: `own` is the person's, never replaced. */
export type InsideGateway = "none" | "handed" | "own";

export const insideGateway = Effect.fn("HandedGatewayKey.inside")(function* (stateDir: string) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const key = yield* secrets.get(GATEWAY_KEY_SECRET);
  if (Option.isNone(key) || new TextDecoder().decode(key.value).trim() === "") return "none";
  return (yield* fs.exists(handedGatewayKeyFile(path, stateDir))) ? "handed" : "own";
});

export class HandedGatewayKeyError extends Schema.TaggedError<HandedGatewayKeyError>()(
  "HandedGatewayKeyError",
  { message: Schema.String },
) {}

const decodeHanded = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ key: Schema.String })),
);

/**
 * Keeps the key given as `{"key": …}` (read from stdin): `stored`, or `kept` when the person's own
 * key is connected here. Its messages never quote the key.
 */
export const keepHandedGatewayKey = Effect.fn("HandedGatewayKey.keep")(function* (input: {
  readonly stateDir: string;
  readonly raw: string;
}) {
  const decoded = decodeHanded(input.raw.trim());
  if (Option.isNone(decoded))
    return yield* new HandedGatewayKeyError({ message: "The Gateway key on stdin is unreadable." });
  const read = readGatewayKey(decoded.value.key);
  if ("problem" in read) return yield* new HandedGatewayKeyError({ message: read.problem });
  const failed = () =>
    new HandedGatewayKeyError({ message: "Could not keep the LibraOS Gateway key here." });
  if ((yield* insideGateway(input.stateDir).pipe(Effect.mapError(failed))) === "own")
    return "kept" as const;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Markers first: a key kept without them would read as the person's own, or never get agents.
  yield* Effect.gen(function* () {
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const previous = yield* secrets.get(GATEWAY_KEY_SECRET);
    // Another key can be another account's: its plan is Console's to say, as at a sign-in.
    if (Option.isNone(previous) || new TextDecoder().decode(previous.value).trim() !== read.key) {
      yield* fs.remove(enterpriseMarkerFile(path, input.stateDir), { force: true });
    }
    yield* fs.makeDirectory(path.join(input.stateDir, "agentd"), { recursive: true });
    yield* fs.writeFileString(handedGatewayKeyFile(path, input.stateDir), "");
    yield* fs.writeFileString(gatewayAgentsPendingFile(path, input.stateDir), "");
    yield* secrets.set(GATEWAY_KEY_SECRET, new TextEncoder().encode(read.key));
  }).pipe(Effect.mapError(failed));
  return "stored" as const;
});
