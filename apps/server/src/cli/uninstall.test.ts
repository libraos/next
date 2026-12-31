import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestConsole from "effect/testing/TestConsole";
import * as Command from "effect/cli/Command";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";

import packageJson from "../../package.json" with { type: "json" };
import * as BootService from "../cloud/bootService.ts";
import { findLaunchers, posixLauncherScript, setUpCommands } from "../cloud/pinnedRuntime.ts";
import * as ProcessRunner from "../processRunner.ts";
import { spawnWindowsRemoval, uninstallCommand } from "./uninstall.ts";

const layerTest = Layer.mergeAll(NodeServices.layer, NetService.layer, FetchHttpClient.layer);

const makeSystemdProcessRunner = () =>
  ProcessRunner.ProcessRunner.of({
    run: (input) =>
      Effect.succeed({
        stdout: "",
        stderr: "",
        code: ChildProcessSpawner.ExitCode(input.command === "busctl" ? 1 : 0),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      }),
  });

it.layer(layerTest)("t3 uninstall command", (it) => {
  it.effect("names another home's service it leaves installed", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-uninstall-cli-test-" });
      const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-uninstall-service-home-" });
      const unitPath = path.join(
        home,
        ".config",
        "systemd",
        "user",
        BootService.BOOT_SERVICE_UNIT_FILE,
      );
      yield* fs.makeDirectory(path.dirname(unitPath), { recursive: true });
      yield* fs.writeFileString(
        unitPath,
        BootService.renderBootServiceUnit({
          program: ["/home/me/.t3/runtime/versions/1.0.0/t3", "__service-launcher"],
          baseDir: "/home/me/.t3",
          logPath: "/home/me/.t3/userdata/logs/boot-service.log",
          unitPath,
        }),
      );
      const bootServiceLayer = BootService.layer({
        baseDir,
        logsDir: path.join(baseDir, "userdata", "logs"),
        cliVersion: packageJson.version,
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ProcessRunner.ProcessRunner, makeSystemdProcessRunner()),
            Layer.succeed(HostProcess.Platform, "linux"),
            Layer.succeed(HostProcess.UserId, 1000),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: home } })),
          ),
        ),
      );

      const output = yield* Command.runWith(uninstallCommand, { version: packageJson.version })([
        "--base-dir",
        baseDir,
        "--yes",
      ]).pipe(
        Effect.andThen(TestConsole.logLines),
        Effect.map((lines) => lines.join("\n")),
        Effect.provide(bootServiceLayer),
        Effect.provideService(HostProcess.Environment, {}),
        Effect.provideService(HostProcess.IsExecutable, false),
        Effect.provide(
          Layer.mergeAll(
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );
      assert.include(output, "--base-dir '/home/me/.t3'");
    }),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "removes libraos, its links and an old t3 when run through npx, and no other",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-uninstall-cli-test-" });
        const baseDir = path.join(home, ".t3");
        const entry = (version: string) => path.join(baseDir, "runtime/versions", version, "t3");
        const installed = entry("0.1.0");
        for (const executable of [installed, entry(packageJson.version)]) {
          yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
          yield* fs.writeFileString(executable, "", { mode: 0o755 });
        }
        const binDir = path.join(home, ".local/bin");
        const launcher = path.join(binDir, "t3");
        yield* fs.makeDirectory(binDir, { recursive: true });
        yield* fs.symlink(installed, launcher);
        // A second folder with the launcher and its links, one name of which is a person's own.
        const managedDir = path.join(home, "managed-bin");
        yield* fs.makeDirectory(managedDir);
        yield* fs.symlink(installed, path.join(managedDir, "lnext"));
        yield* setUpCommands({ baseDir, binDir: managedDir, executable: installed }).pipe(
          Effect.provideService(HostProcess.Platform, "linux"),
        );
        // A person's own names, whatever they run. A link named like ours beside no launcher of
        // this home is not ours either.
        const ownDir = path.join(home, "own-bin");
        yield* fs.makeDirectory(ownDir);
        yield* fs.symlink(launcher, path.join(ownDir, "t3"));
        yield* fs.symlink("libraos", path.join(ownDir, "lnext"));
        yield* fs.writeFileString(path.join(ownDir, "libraos"), "mine\n", { mode: 0o755 });
        yield* fs.writeFileString(
          path.join(ownDir, "libraos-next"),
          posixLauncherScript(installed),
          {
            mode: 0o755,
          },
        );
        const bootServiceLayer = BootService.layer({
          baseDir,
          logsDir: path.join(baseDir, "userdata", "logs"),
          cliVersion: packageJson.version,
        }).pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(ProcessRunner.ProcessRunner, makeSystemdProcessRunner()),
              Layer.succeed(HostProcess.Platform, "linux"),
              Layer.succeed(HostProcess.UserId, 1000),
              ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: home } })),
            ),
          ),
        );

        yield* Command.runWith(uninstallCommand, { version: packageJson.version })([
          "--base-dir",
          baseDir,
          "--yes",
        ]).pipe(
          Effect.provide(bootServiceLayer),
          Effect.provideService(HostProcess.Environment, {
            PATH: `${ownDir}:${binDir}`,
          }),
          Effect.provideService(HostProcess.HomeDirectory, home),
          Effect.provideService(HostProcess.IsExecutable, true),
          Effect.provideService(HostProcess.InvokedAs, entry(packageJson.version)),
          Effect.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
        );

        assert.isFalse(yield* fs.exists(path.join(baseDir, "runtime")));
        assert.isFalse(yield* fs.exists(path.join(baseDir, "userdata")));
        assert.deepStrictEqual(yield* fs.readDirectory(binDir), []);
        assert.deepStrictEqual(yield* fs.readDirectory(managedDir), ["lnext"]);
        assert.equal(yield* fs.readLink(path.join(managedDir, "lnext")), installed);
        assert.equal(yield* fs.readLink(path.join(ownDir, "t3")), launcher);
        assert.equal(yield* fs.readLink(path.join(ownDir, "lnext")), "libraos");
        assert.equal(yield* fs.readFileString(path.join(ownDir, "libraos")), "mine\n");
        assert.equal(
          yield* fs.readFileString(path.join(ownDir, "libraos-next")),
          posixLauncherScript(installed),
        );
      }),
  );
});

it.layer(NodeServices.layer)("t3 uninstall launcher", (it) => {
  it.effect.each([{ platform: "linux" as const }, { platform: "win32" as const }])(
    "claims only an unedited launcher that runs this home's versions on $platform",
    ({ platform }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        // macOS spells the temp folder /var but resolves it to /private/var.
        const root = yield* fs
          .makeTempDirectoryScoped({ prefix: "t3-uninstall-" })
          .pipe(Effect.flatMap(fs.realPath));
        const windows = platform === "win32";
        const home = path.join(root, "home");
        const alias = path.join(root, "alias");
        const exe = (base: string, version: string, name = "t3") =>
          path.join(base, "runtime/versions", version, windows ? `${name}.exe` : name);
        const script = (target: string) =>
          windows ? `@echo off\r\n"${target}" %*` : posixLauncherScript(target);
        for (const base of [home, path.join(root, "other")]) {
          yield* fs.makeDirectory(path.dirname(exe(base, "1.0.0")), { recursive: true });
          yield* fs.writeFileString(exe(base, "1.0.0"), "");
        }
        yield* fs.symlink(home, alias);
        const entry = Effect.fn(function* (name: string, contents: string, link = false) {
          const file = path.join(root, "bins", name, windows ? "t3.cmd" : "t3");
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* link ? fs.symlink(contents, file) : fs.writeFileString(file, contents);
          return file;
        });
        const ours = [
          yield* entry("script", script(exe(home, "1.0.0"))),
          yield* entry("through an alias", script(exe(alias, "1.0.0"))),
          // Dangling after a prune.
          yield* entry("pruned", script(exe(home, "0.9.0"))),
          ...(windows
            ? []
            : [
                yield* entry("link", exe(home, "1.0.0"), true),
                yield* entry("link through an alias", exe(alias, "1.0.0"), true),
                yield* entry("pruned link", exe(home, "0.9.0"), true),
              ]),
        ];
        const theirs = [
          yield* entry("other home", script(exe(path.join(root, "other"), "1.0.0"))),
          yield* entry("edited", `${script(exe(home, "1.0.0"))}\nrem mine\n`),
          yield* entry("sibling program", script(exe(home, "1.0.0", "node"))),
          yield* entry("copy", ""),
          yield* entry("link to a launcher", ours[0]!, true),
        ];
        yield* fs.writeFileString(
          path.join(home, "runtime/launchers"),
          [...ours, ...theirs, path.join(root, "missing/t3")].join("\n") + "\n",
        );
        for (const baseDir of [home, alias]) {
          assert.deepStrictEqual(yield* findLaunchers({ baseDir }), ours);
        }
      }).pipe(
        Effect.provideService(HostProcess.Platform, platform),
        Effect.provideService(HostProcess.Environment, {}),
      ),
  );
});

it.live.runIf(HostProcess.Platform.defaultValue() === "win32")(
  "t3 uninstall has cmd.exe remove the runtime directory with System32 tools, preserving spaces and literal environment-variable syntax",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-uninstall-" });
      const runtimeDir = path.join(root, "t3 home %COMSPEC% !COMSPEC! & data", "runtime");
      yield* fs.makeDirectory(path.join(runtimeDir, "versions", "1.0.0"), { recursive: true });
      yield* fs.writeFileString(path.join(runtimeDir, "versions", "1.0.0", "t3.exe"), "");

      // The directory `t3 uninstall` is run from holds its own `ping`, which must stay unused.
      const marker = path.join(root, "ping-ran.txt");
      yield* fs.writeFileString(path.join(root, "ping.cmd"), '@echo ran>"%~dp0ping-ran.txt"\r\n');
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const previous = process.cwd();
          process.chdir(root);
          return previous;
        }),
        (previous) => Effect.sync(() => process.chdir(previous)),
      );

      const child = spawnWindowsRemoval(yield* HostProcess.Environment, runtimeDir);
      yield* Effect.callback<void, Error>((resume) => {
        child.once("error", (error) => resume(Effect.fail(error)));
        child.once("exit", (code) =>
          resume(code === 0 ? Effect.void : Effect.die(`cmd.exe exited with ${code}`)),
        );
      });

      assert.isFalse(yield* fs.exists(runtimeDir));
      assert.isFalse(yield* fs.exists(marker));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
