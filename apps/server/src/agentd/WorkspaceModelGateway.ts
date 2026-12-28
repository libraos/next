// A cloud workspace on the person's own gateway (core#2138) takes its models from it by the key
// LibraOS Engine inside names for its workers (`~/.config/libraos/workspace-model-key`), which
// Engine replaces at a later open, wake or new: the server follows the file. It never leaves here.
import { isWorkspaceGatewayInstanceId } from "@t3tools/contracts/customGateway";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceConfigMap } from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { isModelSelectionProviderEnabled } from "@t3tools/shared/serverSettings";
import {
  isListedByWorkspaceGateway,
  workspaceDefaultModels,
  workspaceTextModels,
} from "@t3tools/shared/workspaceTextModels";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { CustomGateway } from "../gateway/CustomGateway.ts";
import { LibraosGateway } from "../gateway/LibraosGateway.ts";
import * as ProcessRunner from "../processRunner.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import { KEY_HINT_LENGTH, SET_KEY_FILE } from "./agentdWorkspaceMachine.ts";
import { gatewayOriginOf } from "./agentdWorkspaces.ts";

/** Present while this server is a workspace's on its own gateway; names the gateway when known. */
const workspaceModelGatewayFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "workspace-model-gateway");

/** The text model last chosen here, so the same choice is not made over one the person makes since. */
const workspaceTextModelFile = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "agentd", "workspace-text-model");

/** Engine's file for the workspace's key inside, under the home folder. */
const WORKSPACE_KEY_FILE = ".config/libraos/workspace-model-key";

export class WorkspaceModelGatewayError extends Schema.TaggedError<WorkspaceModelGatewayError>()(
  "WorkspaceModelGatewayError",
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

const Marker = Schema.Struct({ origin: Schema.NullOr(Schema.String) });
const decodeMarker = Schema.decodeUnknownOption(Schema.fromJsonString(Marker));
const encodeMarker = Schema.encodeSync(Schema.fromJsonString(Marker));

const TextModel = Schema.fromJsonString(ModelSelection);
const decodeTextModel = Schema.decodeUnknownOption(TextModel);
const encodeTextModel = Schema.encodeSync(TextModel);

const decodeTold = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      ...Marker.fields,
      givenKeyHints: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);

/**
 * Whose key was set for Engine's workers here: `given` by the connecting computer, `other` for any
 * it can't tell is its own (one the person set later is in the same file), or none.
 */
export type HeldWorkersKey = "given" | "other" | "none" | "unknown";

const heldWorkersKey = Effect.fn("WorkspaceModelGateway.heldWorkersKey")(function* (
  givenKeyHints: ReadonlyArray<string>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(yield* HostProcess.HomeDirectory, SET_KEY_FILE);
  return yield* Effect.gen(function* () {
    if (!(yield* fs.exists(file))) return "none" as const;
    const key = (yield* fs.readFileString(file)).trim();
    return givenKeyHints.some((hint) => hint.length >= KEY_HINT_LENGTH && key.startsWith(hint))
      ? ("given" as const)
      : ("other" as const);
  }).pipe(Effect.orElseSucceed(() => "unknown" as const));
});

/**
 * Keeps `{"origin": …}` (read from stdin): this server's models come from its own gateway. Says
 * whose key the workers here hold, by the `givenKeyHints` beside it; the key itself stays here.
 */
export const keepWorkspaceModelGateway = Effect.fn("WorkspaceModelGateway.keep")(function* (input: {
  readonly stateDir: string;
  readonly raw: string;
}) {
  const decoded = decodeTold(input.raw.trim());
  const origin = Option.isSome(decoded) ? decoded.value.origin : undefined;
  if (origin === undefined || (origin !== null && gatewayOriginOf(origin) !== origin))
    return yield* new WorkspaceModelGatewayError({
      message: "The gateway on stdin is unreadable.",
    });
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* Effect.gen(function* () {
    yield* fs.makeDirectory(path.join(input.stateDir, "agentd"), { recursive: true });
    yield* fs.writeFileString(
      workspaceModelGatewayFile(path, input.stateDir),
      encodeMarker({ origin }),
    );
  }).pipe(
    Effect.mapError(
      (cause) =>
        new WorkspaceModelGatewayError({ message: "Could not keep the gateway here.", cause }),
    ),
  );
  const hints = Option.isSome(decoded) ? decoded.value.givenKeyHints : undefined;
  return yield* heldWorkersKey(hints ?? []);
});

/** What Engine inside names for its Claude and Codex workers; null where a setting is unset. */
export interface EngineWorkerRoute {
  readonly claudeBaseUrl: string | null;
  readonly claudeKeyFile: string | null;
  readonly codexBaseUrl: string | null;
  readonly codexKeyFile: string | null;
}

/**
 * The gateway the workspace's own key reaches, by Engine's settings, and the key's file; null when
 * neither worker is named with it. A key file of the person's own is theirs: it is not taken.
 */
export function workspaceKeyRoute(
  route: EngineWorkerRoute,
  home: string,
): { readonly origin: string; readonly keyFile: string } | null {
  const keyFile = `${home.replace(/\/+$/, "")}/${WORKSPACE_KEY_FILE}`;
  const named = (file: string | null) =>
    file !== null && (file === keyFile || file === `~/${WORKSPACE_KEY_FILE}`);
  for (const [base, file] of [
    [route.claudeBaseUrl, route.claudeKeyFile],
    [route.codexBaseUrl?.replace(/\/v1\/?$/, "") ?? null, route.codexKeyFile],
  ] as const) {
    const origin = base === null ? null : gatewayOriginOf(base);
    if (named(file) && origin !== null) return { origin, keyFile };
  }
  return null;
}

/** Where a sync left the workspace's gateway; `off` on any server not told it is on one. */
export type WorkspaceModelGatewayState =
  | "off"
  | "ready"
  | "no_key"
  | "other_gateway"
  | "models_unavailable"
  | "unknown";

/**
 * New threads' default on the workspace's gateway, `workspaceDefaultModels`' first on an agent that
 * is on. Null when the default chosen is still there and on, or no agent lists one of these.
 */
export function workspaceDefaultModel(
  current: ProviderInstanceConfigMap,
  chosen: ModelSelection | null,
): ModelSelection | null {
  const isOn = ({ instanceId }: ModelSelection) =>
    Object.hasOwn(current, instanceId) && current[instanceId]?.enabled !== false;
  if (chosen !== null && isOn(chosen)) return null;
  return workspaceDefaultModels(current).find(isOn) ?? null;
}

/**
 * What writes titles and the like on the workspace's gateway (core#2263); null while the one chosen
 * works. Settings hold the built-in default and the same model picked by the person alike, so it
 * gives way only while no earlier choice made here (`made`) works, at first even to an agent that is off.
 */
export function workspaceTextModel(
  settings: ServerSettings,
  made: ModelSelection | null,
): ModelSelection | null {
  const { providerInstances: current, textGenerationModelSelection: chosen } = settings;
  const works = (selection: ModelSelection | null) =>
    selection !== null &&
    isModelSelectionProviderEnabled(settings, selection) &&
    isListedByWorkspaceGateway(current, selection);
  const builtIn = DEFAULT_SERVER_SETTINGS.textGenerationModelSelection;
  const isBuiltIn = chosen.instanceId === builtIn.instanceId && chosen.model === builtIn.model;
  if (works(chosen) && (!isBuiltIn || works(made))) return null;
  const models = workspaceTextModels(current, settings.defaultModelSelection) ?? [];
  return models.find(works) ?? (isBuiltIn && made === null ? models[0] : undefined) ?? null;
}

export class WorkspaceModelGateway extends Context.Service<
  WorkspaceModelGateway,
  {
    /** Brings the workspace's gateway to the key Engine names now; `off` outside such a workspace. */
    readonly sync: Effect.Effect<WorkspaceModelGatewayState>;
  }
>()("t3/agentd/WorkspaceModelGateway") {}

/** How often the key file is looked at; a full read runs only once it or the marker changed. */
const LOOK_EVERY = Duration.seconds(30);
/** Every this many looks, Engine's settings are read again whatever changed. */
const READ_AGAIN_EVERY = 20;

export const make = Effect.fn("WorkspaceModelGateway.make")(function* (
  readRoute: Effect.Effect<EngineWorkerRoute | null>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const home = yield* HostProcess.HomeDirectory;
  const libraos = yield* LibraosGateway;
  const custom = yield* CustomGateway;
  const settings = yield* ServerSettingsService;
  const lock = yield* Semaphore.make(1);
  const markerFile = workspaceModelGatewayFile(path, stateDir);

  const readMarker = fs.readFileString(markerFile).pipe(
    Effect.map((text) => {
      const read = decodeMarker(text.trim());
      return Option.isSome(read) ? read.value : null;
    }),
    Effect.orElseSucceed(() => null),
  );

  const chooseDefault = Effect.gen(function* () {
    const current = yield* settings.getSettings;
    const model = workspaceDefaultModel(current.providerInstances, current.defaultModelSelection);
    if (model !== null) yield* settings.updateSettings({ defaultModelSelection: model });
  }).pipe(Effect.ignore({ log: true }));

  const textModelFile = workspaceTextModelFile(path, stateDir);
  let madeTextModel: ModelSelection | null | undefined;
  const chooseTextModel = Effect.gen(function* () {
    madeTextModel ??= yield* fs.readFileString(textModelFile).pipe(
      Effect.map((text) => Option.getOrNull(decodeTextModel(text))),
      Effect.orElseSucceed(() => null),
    );
    const current = yield* settings.getSettings;
    const shown = current.textGenerationModelSelection;
    // Settings show a gateway model while the stored one's agent is off. Kept here, it stays when
    // that agent, such as the person's own Codex, is turned on again.
    const model =
      workspaceTextModel(current, madeTextModel) ??
      (madeTextModel === null && isWorkspaceGatewayInstanceId(shown.instanceId) ? shown : null);
    if (model === null) return;
    yield* settings.updateSettings({ textGenerationModelSelection: model });
    madeTextModel = model;
    yield* fs.writeFileString(textModelFile, encodeTextModel(model));
  }).pipe(Effect.ignore({ log: true }));

  const syncOnce = Effect.gen(function* () {
    const marker = yield* readMarker;
    if (marker === null) return "off" as const;
    // First, and whatever the gateway answers: a workspace from before this has its agents already.
    yield* chooseTextModel;
    // A LibraOS key an earlier build handed in would bill LibraOS for this gateway's work.
    yield* libraos.dropHandedKey.pipe(Effect.ignore({ log: true }));
    const route = yield* readRoute;
    if (route === null) return "unknown" as const;
    const found = workspaceKeyRoute(route, home);
    if (found === null) return "no_key" as const;
    if (marker.origin !== null && found.origin !== marker.origin) {
      yield* Effect.logWarning("Workspace gateway: LibraOS Engine names another gateway", {
        named: found.origin,
        opened: marker.origin,
      });
      return "other_gateway" as const;
    }
    const key = yield* fs.readFileString(found.keyFile).pipe(
      Effect.map((text) => text.split("\n")[0]?.trim() ?? ""),
      Effect.orElseSucceed(() => ""),
    );
    if (key === "") return "no_key" as const;
    const synced = yield* custom
      .syncWorkspace({ url: found.origin, key })
      .pipe(Effect.orElseSucceed(() => ({ kind: "modelsProblem", message: "" }) as const));
    if (synced.kind === "modelsProblem") {
      yield* Effect.logWarning("Workspace gateway: its models could not be read", {
        reason: synced.message,
      });
      return "models_unavailable" as const;
    }
    if (synced.kind !== "unchanged") {
      yield* chooseDefault;
      yield* chooseTextModel;
    }
    return "ready" as const;
  });

  const sync: WorkspaceModelGateway["Service"]["sync"] = lock
    .withPermits(1)(syncOnce)
    .pipe(Effect.withSpan("WorkspaceModelGateway.sync"));

  const stamp = (file: string) =>
    fs.stat(file).pipe(
      Effect.map(
        (info) =>
          `${Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() })}:${info.size}:${info.ino ?? ""}`,
      ),
      Effect.orElseSucceed(() => "none"),
    );
  const keyFile = path.join(home, WORKSPACE_KEY_FILE);

  // A rotated key, a save and wake (whose server may still run) and a restart all come here.
  const watch = Effect.gen(function* () {
    let last: string | null = null;
    let state: WorkspaceModelGatewayState = "off";
    let looks = 0;
    while (true) {
      const seen = `${yield* stamp(markerFile)}|${yield* stamp(keyFile)}`;
      // A key Engine puts in changes the file; a gateway or Engine that didn't answer is asked again.
      const due =
        seen !== last ||
        state === "models_unavailable" ||
        state === "unknown" ||
        looks >= READ_AGAIN_EVERY;
      if (due) {
        state = seen.startsWith("none|") ? "off" : yield* sync;
        last = seen;
        looks = 0;
      } else looks += 1;
      yield* Effect.sleep(LOOK_EVERY);
    }
  });

  yield* settings.ready.pipe(
    Effect.andThen(watch),
    Effect.catchCause((cause) =>
      Effect.logWarning("Workspace gateway: stopped looking at its key", { cause }),
    ),
    Effect.forkScoped,
  );

  return WorkspaceModelGateway.of({ sync });
});

/** One setting of Engine's, as `config get` prints it (a JSON string, or the bare value). */
function engineSetting(stdout: string): string | null {
  const text = stdout.trim();
  let value: unknown = text;
  try {
    value = JSON.parse(text);
  } catch {
    // A bare value.
  }
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

const ROUTE_KEYS = [
  "dispatch.claude_base_url",
  "dispatch.claude_key_file",
  "dispatch.codex_base_url",
  "dispatch.codex_key_file",
] as const;

/** Engine inside's settings for its workers; null when Engine can't be run or answer. */
const readEngineRoute = Effect.gen(function* () {
  const bridge = yield* AgentdBridge;
  const runner = yield* ProcessRunner.ProcessRunner;
  return Effect.gen(function* () {
    const binary = yield* bridge.binary;
    const values = yield* Effect.forEach(ROUTE_KEYS, (key) =>
      runner
        .run({ command: binary, args: ["config", "get", key], timeout: Duration.seconds(20) })
        .pipe(
          Effect.flatMap((output) =>
            output.code === 0 && !output.timedOut
              ? Effect.succeed(engineSetting(output.stdout))
              : Effect.fail("unanswered" as const),
          ),
        ),
    );
    const [claudeBaseUrl, claudeKeyFile, codexBaseUrl, codexKeyFile] = values;
    return {
      claudeBaseUrl: claudeBaseUrl ?? null,
      claudeKeyFile: claudeKeyFile ?? null,
      codexBaseUrl: codexBaseUrl ?? null,
      codexKeyFile: codexKeyFile ?? null,
    } satisfies EngineWorkerRoute;
  }).pipe(Effect.orElseSucceed(() => null));
});

export const layer = Layer.effect(
  WorkspaceModelGateway,
  readEngineRoute.pipe(Effect.flatMap(make)),
);
