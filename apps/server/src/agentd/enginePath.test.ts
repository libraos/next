import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { findEngine } from "./enginePath.ts";

/** A server archive's layout: t3, and engine/libraos-engine beside it; plus a PATH engine. */
const archiveLayout = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "engine-path-" });
  const executable = path.join(root, "runtime", "t3");
  const engine = path.join(root, "runtime", "engine", "libraos-engine");
  const onPath = path.join(root, "bin", "libraos-engine");
  for (const file of [executable, engine, onPath]) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, "#!/bin/sh\n");
    yield* fs.chmod(file, 0o755);
  }
  return { root, executable, engine, onPath, pathEnv: path.join(root, "bin") };
});

describe.skipIf(HostProcess.Platform.defaultValue() === "win32")("findEngine", () => {
  it.effect("finds the engine an archive carries beside its single executable", () =>
    Effect.gen(function* () {
      const layout = yield* archiveLayout;
      const found = yield* findEngine({ PATH: layout.pathEnv }).pipe(
        Effect.provideService(HostProcess.IsExecutable, true),
        Effect.provideService(HostProcess.ExecutablePath, layout.executable),
      );
      assert.equal(found, layout.engine);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps AGENTD_BIN first, and looks beside only a single executable", () =>
    Effect.gen(function* () {
      const layout = yield* archiveLayout;
      const configured = yield* findEngine({ PATH: "", AGENTD_BIN: layout.onPath }).pipe(
        Effect.provideService(HostProcess.IsExecutable, true),
        Effect.provideService(HostProcess.ExecutablePath, layout.executable),
      );
      assert.equal(configured, layout.onPath);
      // A server run by node or Electron: the directory of that runtime is not an archive.
      const notArchive = yield* findEngine({ PATH: layout.pathEnv }).pipe(
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provideService(HostProcess.ExecutablePath, layout.executable),
      );
      assert.equal(notArchive, layout.onPath);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
