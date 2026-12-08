// @effect-diagnostics nodeBuiltinImport:off -- Effect's FileSystem removes a folder only with what it holds; an emptied one needs rmdir.
import * as NodeFSP from "node:fs/promises";

import type { LibraosGatewayModel, ProviderInstanceId } from "@t3tools/contracts";
import { CommandAvailability } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import type { ServerSettingsService } from "../serverSettings.ts";
import { isOnlyPiGatewayDefault, piGatewayFiles, type PiGatewayTarget } from "./gatewaySetup.ts";

// A gateway's Pi agent reads its models.json and settings.json from a directory the server owns,
// one per instance, so neither ~/.pi nor the user's own Pi instance is touched.

/** The agent directory of a gateway's Pi instance, below the server's state directory. */
export const piGatewayAgentDir = (path: Path.Path, stateDir: string, instanceId: string) =>
  path.join(stateDir, "pi-gateway", instanceId);

/** Writes the directory for `models`; settings Pi saved there stay. */
export const writePiGatewayAgentDir = Effect.fn("PiGatewayAgent.write")(function* (
  dir: string,
  target: PiGatewayTarget,
  models: ReadonlyArray<LibraosGatewayModel>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(dir, { recursive: true, mode: 0o700 });
  const settingsFile = path.join(dir, "settings.json");
  const current = yield* fs.readFileString(settingsFile).pipe(Effect.option);
  const files = piGatewayFiles(target, models, Option.getOrUndefined(current));
  // Renamed into place: a Pi starting meanwhile reads the old file or the new, never half of one.
  const replace = (file: string, text: string) =>
    fs
      .writeFileString(`${file}.tmp`, text, { mode: 0o600 })
      .pipe(Effect.andThen(fs.rename(`${file}.tmp`, file)));
  yield* replace(path.join(dir, "models.json"), files.models);
  yield* replace(settingsFile, files.settings);
});

export const removePiGatewayAgentDir = Effect.fn("PiGatewayAgent.remove")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.remove(dir, { recursive: true, force: true });
});

/**
 * Removes what the server wrote there: models.json and a settings.json holding only the gateway's
 * default. Pi takes the directory as its user's own, so its sessions (which the same instance
 * resumes after a sign-in again), skills, extensions, prompts and settings stay.
 */
export const clearPiGatewayAgentDir = Effect.fn("PiGatewayAgent.clear")(function* (
  dir: string,
  target: PiGatewayTarget,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // A link to a directory moved elsewhere is the user's storage: only the link goes, its files stay.
  const linked = yield* fs.lstat(dir).pipe(
    Effect.map((info) => info.type === "SymbolicLink"),
    Effect.orElseSucceed(() => false),
  );
  if (linked) return yield* removePiGatewayAgentDir(dir);
  if (!(yield* fs.exists(dir))) return;
  const owned = ["models.json", "models.json.tmp", "settings.json.tmp"];
  const settings = yield* fs.readFileString(path.join(dir, "settings.json")).pipe(Effect.option);
  if (Option.isSome(settings) && isOnlyPiGatewayDefault(target, settings.value)) {
    owned.push("settings.json");
  }
  for (const file of owned) yield* fs.remove(path.join(dir, file), { force: true });
  if ((yield* fs.readDirectory(dir)).length > 0) return;
  // rmdir, not a recursive remove: a session Pi writes after the listing makes it fail, and stays.
  yield* Effect.tryPromise({ try: () => NodeFSP.rmdir(dir), catch: () => "kept" as const }).pipe(
    Effect.ignore,
  );
});

/**
 * Whether a gateway has or had a Pi agent: removing the instance leaves its directory, which only
 * removing the gateway deletes, so a Pi agent the user removed is not given back.
 */
export const hadPiGatewayAgent = Effect.fn("PiGatewayAgent.had")(function* (
  instancePresent: boolean,
  dir: string,
) {
  if (instancePresent) return true;
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => true));
});

/**
 * Runs the backfill that gives gateways connected before they had a Pi agent theirs, once per
 * state directory; it returns false to be tried again at the next start. Once only, so a custom
 * gateway added later without Pi stays without it.
 */
export const backfillPiOnce = Effect.fn("PiGatewayAgent.backfillOnce")(function* <E, R>(
  stateDir: string,
  gateways: "libraos" | "custom",
  backfill: Effect.Effect<boolean, E, R>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const marker = path.join(stateDir, "pi-gateway", `.backfilled-${gateways}`);
  if (yield* fs.exists(marker)) return;
  if (!(yield* backfill)) return;
  yield* fs.makeDirectory(path.dirname(marker), { recursive: true, mode: 0o700 });
  yield* fs.writeFileString(marker, "");
});

/** The agents whose presence leaves the first-run default alone. */
const OTHER_AGENTS = ["claude", "codex", "opencode"] as const;

/**
 * On first run (no default model chosen yet) with no other agent on this host, a gateway's Pi
 * instance becomes the default. Pi's "default" model is the gateway's, from its settings.json.
 */
export const choosePiFirstRunDefault = Effect.fn("PiGatewayAgent.chooseFirstRunDefault")(function* (
  settings: ServerSettingsService["Service"],
  instanceId: ProviderInstanceId,
) {
  if ((yield* settings.getSettings).defaultModelSelection !== null) return false;
  const available = yield* CommandAvailability;
  for (const command of OTHER_AGENTS) {
    if (yield* available(command)) return false;
  }
  yield* settings.updateSettings({ defaultModelSelection: { instanceId, model: "default" } });
  return true;
});

/** A default left pointing at a removed Pi instance goes with it. */
export const clearPiDefault = Effect.fn("PiGatewayAgent.clearDefault")(function* (
  settings: ServerSettingsService["Service"],
  instanceId: ProviderInstanceId,
) {
  if ((yield* settings.getSettings).defaultModelSelection?.instanceId !== instanceId) return;
  yield* settings.updateSettings({ defaultModelSelection: null });
});
