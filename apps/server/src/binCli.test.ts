import * as NodeURL from "node:url";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import packageJson from "../package.json" with { type: "json" };

it.live("every name of the command reads LIBRAOS_NEXT_HOME before T3CODE_HOME", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cli-home-" });
    const elsewhere = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cli-elsewhere-" });
    const binEntry = NodeURL.fileURLToPath(new URL("./bin.ts", import.meta.url));

    for (const name of Object.keys(packageJson.bin)) {
      const link = path.join(root, name);
      yield* fs.symlink(binEntry, link);
      const child = yield* spawner.spawn(
        ChildProcess.make(process.execPath, [link, "theme", "show"], {
          env: { LIBRAOS_NEXT_HOME: root, T3CODE_HOME: elsewhere },
        }),
      );
      const { stdout, stderr, exitCode } = yield* Effect.all(
        {
          stdout: child.stdout.pipe(Stream.decodeText(), Stream.mkString),
          stderr: child.stderr.pipe(Stream.decodeText(), Stream.mkString),
          exitCode: child.exitCode,
        },
        { concurrency: "unbounded" },
      );
      assert.strictEqual(Number(exitCode), 0, `${name}: ${stderr}`);
      assert.include(
        stdout,
        `publish into ${path.join(root, "userdata", "themes")}`,
        `${name} read another home`,
      );
    }
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
