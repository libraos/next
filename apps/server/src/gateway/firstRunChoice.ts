import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

// Which default agent the app itself chose on first run. Kept on disk, so Codex still takes over
// from Pi when the app quits while unpacking it; a default the person chose is never recorded.

/** Pi's own name for the model in its settings.json. */
export const PI_DEFAULT_MODEL = "default";

const FirstRunChoice = Schema.Struct({
  /** "pi" waits for the gateway's Codex; "codex" is the final choice. */
  by: Schema.Literals(["pi", "codex"]),
  instanceId: ProviderInstanceId,
});
type FirstRunChoice = typeof FirstRunChoice.Type;
const Json = Schema.fromJsonString(FirstRunChoice);
const decode = Schema.decodeUnknownEffect(Json);
const encode = Schema.encodeEffect(Json);

const choiceFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "pi-gateway", ".first-run-default");

export const readFirstRunChoice = Effect.fn("FirstRunChoice.read")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs
    .readFileString(choiceFile(yield* Path.Path, stateDir))
    .pipe(Effect.flatMap(decode), Effect.option, Effect.map(Option.getOrNull));
});

export const writeFirstRunChoice = Effect.fn("FirstRunChoice.write")(function* (
  stateDir: string,
  choice: FirstRunChoice,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = choiceFile(path, stateDir);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 });
  yield* fs.writeFileString(file, yield* encode(choice));
});

export const clearFirstRunChoice = Effect.fn("FirstRunChoice.clear")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(choiceFile(yield* Path.Path, stateDir), { force: true });
});
