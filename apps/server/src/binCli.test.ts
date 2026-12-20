import * as NodeURL from "node:url";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NetService from "@t3tools/shared/Net";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import packageJson from "../package.json" with { type: "json" };
import { cli } from "./binCli.ts";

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

const helpText = (args: ReadonlyArray<string>) =>
  Command.runWith(cli, { version: "0.0.0" })(args).pipe(
    Effect.exit,
    Effect.andThen(TestConsole.logLines),
    Effect.map((lines) => lines.map(String).join("\n")),
    Effect.provide(
      Layer.mergeAll(
        NodeServices.layer,
        NodeCrypto.layer,
        NetService.layer,
        Layer.fresh(TestConsole.layer),
      ),
    ),
  );

// LibraOS Next: the hosted relay is off, so neither help offers T3 Connect.
it.effect("help offers no hosted relay command, flag or example", () =>
  Effect.gen(function* () {
    const root = yield* helpText(["--help"]);
    assert.notMatch(root, /^\s+connect\s/mu);
    const up = yield* helpText(["up", "--help"]);
    assert.include(up, "--lan");
    assert.notInclude(up, "--connect");
    assert.notInclude(up, "hosted relay");
    // `connect --for` (host enrollment) and `connect request` stop before doing anything.
    for (const args of [
      ["connect", "--for", "you@example.com"],
      ["connect", "request", "status"],
    ]) {
      assert.include(yield* helpText(args), "The hosted relay is unavailable");
    }
  }),
);

it.live("--version names the command, as the full CLI does", () =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const binEntry = NodeURL.fileURLToPath(new URL("./bin.ts", import.meta.url));
    const child = yield* spawner.spawn(
      ChildProcess.make(process.execPath, [binEntry, "--version"], { env: { NO_COLOR: "1" } }),
    );
    const stdout = yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString);
    assert.strictEqual(stdout, `lnext v${packageJson.version}\n`);
    assert.strictEqual(yield* helpText(["--version"]), "lnext v0.0.0");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.effect("help names the LibraOS Next environment variables", () =>
  Effect.gen(function* () {
    const root = yield* helpText(["--help"]);
    assert.include(root, "(equivalent to LIBRAOS_NEXT_HOME)");
    assert.include(root, "(equivalent to LIBRAOS_NEXT_LAN)");
    assert.notMatch(root, /equivalent to T3CODE_/u);
  }),
);
