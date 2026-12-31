import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { ManagedUpdatesPolicy } from "@t3tools/contracts/managedPolicy";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as BootService from "../cloud/bootService.ts";
import { SERVICE_LAUNCHER_PROTOCOL } from "../cloud/serviceProtocol.ts";
import {
  pinnedRuntimePaths,
  posixLauncherScript,
  prunePinnedRuntimes,
  readPosixLauncherTarget,
  resolveLauncherPath,
} from "../cloud/pinnedRuntime.ts";
import packageJson from "../../package.json" with { type: "json" };
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ProcessRunner from "../processRunner.ts";
import { repointLauncher, resolveMirrorVersion, runUpdate } from "./update.ts";

// lsof listing one process, so prune sees a process list in which no runtime is running.
const unrelatedLsof = ProcessRunner.ProcessRunner.of({
  run: () =>
    Effect.succeed({
      stdout: "p1\nftxt\nn/usr/bin/true\n",
      stderr: "",
      code: ChildProcessSpawner.ExitCode(0),
      timedOut: false,
      stdoutTruncated: false,
      stderrTruncated: false,
      stdoutInvalidUtf8: false,
      stderrInvalidUtf8: false,
    }),
});

const emptyBootServiceLayer = (input: { readonly baseDir: string; readonly logsDir: string }) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const homeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-service-home-" });
      const runner = ProcessRunner.ProcessRunner.of({
        run: (command) =>
          command.command === "busctl"
            ? Effect.succeed({
                stdout: "",
                stderr: "",
                code: ChildProcessSpawner.ExitCode(1),
                timedOut: false,
                stdoutTruncated: false,
                stderrTruncated: false,
                stdoutInvalidUtf8: false,
                stderrInvalidUtf8: false,
              })
            : Effect.die(`unexpected boot service command: ${command.command}`),
      });
      return BootService.layer({
        baseDir: input.baseDir,
        logsDir: input.logsDir,
        cliVersion: "0.0.0",
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(ProcessRunner.ProcessRunner, runner),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("unexpected boot service http request")),
            ),
            Layer.succeed(HostProcess.Platform, "linux"),
            Layer.succeed(HostProcess.UserId, 1000),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: homeDir } })),
          ),
        ),
      );
    }),
  );

const unusedProcessRunnerLayer = Layer.succeed(
  ProcessRunner.ProcessRunner,
  ProcessRunner.ProcessRunner.of({
    run: () => Effect.die("unexpected process run"),
  }),
);

it.effect("reads the newest version from the update feed file a mirror publishes", () =>
  Effect.gen(function* () {
    const requested: string[] = [];
    const mirror = {
      organization: "Example Corp",
      feedUrl: "https://updates.example.com/t3code/?token=abc",
    };
    const resolve = (
      channel: "stable" | "nightly" | "preview",
      platform: NodeJS.Platform,
      arch: string,
      feed: string,
    ) =>
      resolveMirrorVersion(mirror, channel).pipe(
        Effect.map((version): string => version),
        Effect.catchTags({ CliUpdateError: (error) => Effect.succeed(`error: ${error.reason}`) }),
        Effect.provideService(HostProcess.Platform, platform),
        Effect.provideService(HostProcess.Architecture, arch),
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            requested.push(request.url);
            return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(feed)));
          }),
        ),
      );

    assert.equal(
      yield* resolve("stable", "darwin", "arm64", "version: 1.4.0\nfiles: []\n"),
      "1.4.0",
    );
    assert.equal(
      yield* resolve("nightly", "linux", "arm64", "version: '1.5.0-nightly.20261101.2'\n"),
      "1.5.0-nightly.20261101.2",
    );
    assert.equal(
      yield* resolve("stable", "win32", "x64", "'version': '1.4.0'\nfiles: []\n"),
      "1.4.0",
    );
    assert.deepStrictEqual(requested, [
      "https://updates.example.com/t3code/latest-mac.yml?token=abc",
      "https://updates.example.com/t3code/nightly-linux-arm64.yml?token=abc",
      "https://updates.example.com/t3code/latest.yml?token=abc",
    ]);
    // A feed for the wrong track is not trusted to mean the requested one.
    assert.include(
      yield* resolve("stable", "win32", "x64", "version: 1.5.0-nightly.20261101.2\n"),
      "Could not read latest.yml from Example Corp's update mirror.",
    );
    assert.include(yield* resolve("preview", "win32", "x64", ""), "has no preview builds");
  }),
);

it.layer(NodeServices.layer)("libraos update under a managed policy", (it) => {
  const runWithPolicy = (
    updates: ManagedUpdatesPolicy,
    input: { readonly channel?: "stable" | "nightly"; readonly requestedVersion?: string } = {},
    httpClient = HttpClient.make(() => Effect.die("unexpected release lookup")),
  ) =>
    runUpdate({
      baseDir: "/unused",
      logsDir: "/unused",
      databasePath: "/unused",
      serverRuntimeStatePath: "/unused",
      channel: input.channel,
      requestedVersion: input.requestedVersion,
      allowDowngrade: false,
      assumeYes: true,
    }).pipe(
      Effect.flip,
      Effect.provide(
        Layer.mergeAll(
          ManagedPolicy.layerTest({
            schemaVersion: 1,
            organization: "Example Corp",
            limits: { updates },
          }),
          // Refusals happen before the update touches the network, the service, or a process.
          emptyBootServiceLayer({ baseDir: "/unused", logsDir: "/unused" }),
          unusedProcessRunnerLayer,
          Layer.succeed(HttpClient.HttpClient, httpClient),
        ),
      ),
      Effect.provideService(HostProcess.Environment, {}),
    );

  it.effect("refuses to update when updates are off", () =>
    Effect.gen(function* () {
      const error = yield* runWithPolicy({ mode: "off" });
      assert.equal(error.message, "Example Corp manages LibraOS Next updates.");
    }),
  );

  it.effect("refuses nightly releases when the policy disallows them", () =>
    Effect.gen(function* () {
      const byChannel = yield* runWithPolicy(
        { mode: "auto", allowNightly: false },
        { channel: "nightly" },
      );
      const byVersion = yield* runWithPolicy(
        { mode: "auto", allowNightly: false },
        { channel: "stable", requestedVersion: "1.2.0-nightly.20261028.1" },
      );
      for (const error of [byChannel, byVersion]) {
        assert.equal(
          error.message,
          "Example Corp manages LibraOS Next updates. Only stable releases can be installed.",
        );
      }
    }),
  );

  it.effect("refuses without a network request when no release source is configured", () =>
    Effect.gen(function* () {
      const error = yield* runWithPolicy({ mode: "auto" }, { channel: "stable" });
      assert.equal(
        error.message,
        "Updates are not configured for this build. Set T3CODE_RELEASE_BASE_URL to a release mirror to enable them.",
      );
    }),
  );

  it.effect("looks for updates on the policy's mirror, never the public releases", () =>
    Effect.gen(function* () {
      const requested: string[] = [];
      const error = yield* runWithPolicy(
        { mode: "auto", feedUrl: "https://updates.example.com/t3code" },
        { channel: "stable" },
        HttpClient.make((request) => {
          requested.push(new URL(request.url).origin);
          return Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response("", { status: 404 })),
          );
        }),
      );
      assert.include(error.message, "from Example Corp's update mirror");
      assert.deepStrictEqual(requested, ["https://updates.example.com"]);
    }),
  );
});

it.layer(NodeServices.layer)("libraos update launcher", (it) => {
  it.effect.each([
    { via: "the physical T3 home", symlinked: false },
    { via: "a symlink to the T3 home", symlinked: true },
    { via: "an alias to the launcher", symlinked: false, throughAlias: true },
  ])("updates the version a legacy symlink runs using $via", ({ symlinked, throughAlias }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" }));
      const home = path.join(root, "home");
      const alias = path.join(root, "home-link");
      const baseDir = symlinked ? alias : home;
      const oldExe = path.join(home, "runtime/versions/1.0.0/t3");
      const newExe = path.join(baseDir, "runtime/versions/2.0.0/t3");
      const launcher = path.join(root, "bin/t3");
      yield* fs.makeDirectory(home);
      if (symlinked) yield* fs.symlink(home, alias);
      for (const file of [oldExe, newExe]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "");
      }
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.symlink(oldExe, launcher);
      const command = throughAlias ? path.join(root, "t3") : launcher;
      if (throughAlias) yield* fs.symlink("bin/t3", command);
      const script = path.join(root, "script-bin/t3");
      yield* fs.makeDirectory(path.dirname(script));
      yield* fs.writeFileString(script, posixLauncherScript(oldExe), { mode: 0o755 });
      yield* fs.writeFileString(path.join(home, "runtime/launchers"), `${script}\n`);

      const repointed = yield* repointLauncher({
        launchedAs: command,
        baseDir,
        targetEntryPath: newExe,
      });

      assert.equal(repointed[0]?.launcher, path.join(root, "bin/libraos"));
      if (throughAlias) assert.equal(yield* fs.readLink(command), "bin/t3");
      for (const file of [launcher, script]) {
        assert.equal(yield* fs.readLink(file), "libraos");
        assert.equal(yield* fs.readFileString(file), posixLauncherScript(newExe));
      }
      // Replaced, not written through.
      assert.equal(yield* fs.readFileString(oldExe), "");
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect.each([{ platform: "linux" as const }, { platform: "win32" as const }])(
    "gives an install with only t3 libraos and the links on $platform, then rewrites only libraos",
    ({ platform }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
        const windows = platform === "win32";
        const baseDir = path.join(root, "home");
        const entry = (version: string) =>
          path.join(baseDir, "runtime/versions", version, windows ? "t3.exe" : "t3");
        const script = (version: string) =>
          windows ? `@echo off\r\n"${entry(version)}" %*` : posixLauncherScript(entry(version));
        const file = (name: string) => path.join(root, "bin", windows ? `${name}.cmd` : name);
        for (const version of ["1.0.0", "2.0.0", "3.0.0"]) {
          yield* fs.makeDirectory(path.dirname(entry(version)), { recursive: true });
          yield* fs.writeFileString(entry(version), "", { mode: 0o755 });
        }
        yield* fs.makeDirectory(path.join(root, "bin"));
        yield* fs.writeFileString(file("t3"), script("1.0.0"), { mode: 0o755 });
        const update = (from: string, to: string) =>
          repointLauncher({ launchedAs: entry(from), baseDir, targetEntryPath: entry(to) }).pipe(
            Effect.provideService(HostProcess.Environment, { PATH: path.join(root, "bin") }),
            Effect.map((setups) => setups.flatMap(({ skipped }) => skipped)),
          );
        const linkText = (name: string) =>
          windows ? fs.readFileString(file(name)) : fs.readLink(file(name));
        const link = windows ? '@echo off\r\n"%~dp0libraos.cmd" %*' : "libraos";

        assert.deepStrictEqual(yield* update("1.0.0", "2.0.0"), []);
        assert.equal(yield* fs.readFileString(file("libraos")), script("2.0.0"));
        for (const name of ["lnext", "libraos-next", "t3"]) {
          assert.equal(yield* linkText(name), link);
        }

        // A person's own names stay, even one that runs this home.
        yield* fs.remove(file("lnext"));
        yield* fs.symlink(entry("2.0.0"), file("lnext"));
        yield* fs.remove(file("t3"));
        yield* fs.writeFileString(file("t3"), "mine\n", { mode: 0o755 });
        assert.deepStrictEqual(
          (yield* update("2.0.0", "3.0.0")).map(({ command }) => command),
          ["lnext", "t3"],
        );
        assert.equal(yield* fs.readLink(file("lnext")), entry("2.0.0"));
        assert.equal(yield* fs.readFileString(entry("2.0.0")), "");
        assert.equal(yield* fs.readFileString(file("t3")), "mine\n");
        assert.equal(yield* linkText("libraos-next"), link);
        assert.equal(yield* fs.readFileString(file("libraos")), script("3.0.0"));
      }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, platform)),
  );

  it.effect("repoints a recorded Windows launcher outside PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
      const baseDir = path.join(root, "home");
      const runtimeDir = path.join(baseDir, "runtime");
      const launcher = path.join(root, "custom bin", "t3.cmd");
      const launchedAs = path.join(runtimeDir, "versions", "1.0.0", "t3.exe");
      const targetEntryPath = path.join(runtimeDir, "versions", "2.0.0", "t3.exe");
      yield* fs.makeDirectory(runtimeDir, { recursive: true });
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(launcher, `@echo off\r\n"${launchedAs}" %*`);
      yield* fs.writeFileString(path.join(runtimeDir, "launchers"), `${launcher}\r\n`);
      // The shim on PATH runs the same runtime and moves with it.
      const onPath = path.join(root, "path bin", "t3.cmd");
      yield* fs.makeDirectory(path.dirname(onPath), { recursive: true });
      yield* fs.writeFileString(onPath, `@echo off\r\n"${launchedAs}" %*`);
      // An edited shim is the user's own wrapper.
      const wrapper = path.join(root, "wrapper bin", "t3.cmd");
      const wrapped = `@echo off\r\nset T3_FLAG=1\r\n"${launchedAs}" %*`;
      yield* fs.makeDirectory(path.dirname(wrapper), { recursive: true });
      yield* fs.writeFileString(wrapper, wrapped);

      const repointed = yield* repointLauncher({ launchedAs, baseDir, targetEntryPath }).pipe(
        Effect.provideService(HostProcess.Environment, {
          PATH: `${path.dirname(wrapper)};${path.dirname(onPath)}`,
        }),
      );

      const managed = (shim: string) => path.join(path.dirname(shim), "libraos.cmd");
      assert.equal(repointed[0]?.launcher, managed(onPath));
      for (const shim of [launcher, onPath]) {
        assert.equal(
          yield* fs.readFileString(managed(shim)),
          `@echo off\r\n"${targetEntryPath}" %*`,
        );
        assert.equal(yield* fs.readFileString(shim), '@echo off\r\n"%~dp0libraos.cmd" %*');
      }
      assert.equal(yield* fs.readFileString(wrapper), wrapped);
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "win32")),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "repoints a Windows launcher written through the physical path of a linked home",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
        const physicalHome = path.join(root, "physical");
        const linkedHome = path.join(root, "linked");
        const physicalVersions = path.join(physicalHome, "runtime", "versions");
        yield* fs.makeDirectory(physicalVersions, { recursive: true });
        yield* fs.symlink(physicalHome, linkedHome);
        const launchedAs = path.join(physicalVersions, "1.0.0", "t3.exe");
        const targetEntryPath = path.join(linkedHome, "runtime", "versions", "2.0.0", "t3.exe");
        const shim = path.join(root, "bin", "t3.cmd");
        yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
        yield* fs.writeFileString(shim, `@echo off\r\n"${launchedAs}" %*`);

        const repointed = yield* repointLauncher({
          launchedAs,
          baseDir: linkedHome,
          targetEntryPath,
        }).pipe(Effect.provideService(HostProcess.Environment, { PATH: path.dirname(shim) }));

        const managed = path.join(path.dirname(shim), "libraos.cmd");
        assert.equal(repointed[0]?.launcher, managed);
        assert.equal(yield* fs.readFileString(managed), `@echo off\r\n"${targetEntryPath}" %*`);
      }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "win32")),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "repoints a Windows launcher that names the home through a link",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
        const physicalHome = path.join(root, "physical");
        const linkedHome = path.join(root, "linked");
        const physicalVersions = path.join(physicalHome, "runtime", "versions");
        yield* fs.makeDirectory(path.join(physicalVersions, "1.0.0"), { recursive: true });
        yield* fs.writeFileString(path.join(physicalVersions, "1.0.0", "t3.exe"), "");
        yield* fs.symlink(physicalHome, linkedHome);
        const launchedAs = path.join(linkedHome, "runtime", "versions", "1.0.0", "t3.exe");
        const targetEntryPath = path.join(physicalVersions, "2.0.0", "t3.exe");
        const shim = path.join(root, "bin", "t3.cmd");
        yield* fs.makeDirectory(path.dirname(shim), { recursive: true });
        yield* fs.writeFileString(shim, `@echo off\r\n"${launchedAs}" %*`);

        const repointed = yield* repointLauncher({
          launchedAs,
          baseDir: physicalHome,
          targetEntryPath,
        }).pipe(Effect.provideService(HostProcess.Environment, { PATH: path.dirname(shim) }));

        const managed = path.join(path.dirname(shim), "libraos.cmd");
        assert.equal(repointed[0]?.launcher, managed);
        assert.equal(yield* fs.readFileString(managed), `@echo off\r\n"${targetEntryPath}" %*`);
      }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "win32")),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "finds the script that ran this executable and rewrites it, keeping aliases and arguments",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" }),
        );
        // A quote and a space in the home path exercise the script's quoting.
        const home = path.join(root, "it's home");
        const entry = (version: string) => path.join(home, "runtime/versions", version, "t3");
        for (const version of ["1.0.0", "2.0.0"]) {
          yield* fs.makeDirectory(path.dirname(entry(version)), { recursive: true });
          yield* fs.writeFileString(entry(version), '#!/bin/sh\nprintf \'[%s]\\n\' "$0" "$@"\n', {
            mode: 0o755,
          });
        }
        const launcher = path.join(root, "bin/t3");
        const alias = path.join(root, "alias/t3");
        yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
        yield* fs.makeDirectory(path.dirname(alias), { recursive: true });
        yield* fs.writeFileString(launcher, posixLauncherScript(entry("1.0.0")), { mode: 0o755 });
        yield* fs.symlink(launcher, alias);
        const managed = path.join(root, "bin/libraos");
        yield* fs.writeFileString(path.join(home, "runtime/launchers"), `${launcher}\n`);
        const repoint = (environment: Record<string, string>) =>
          repointLauncher({
            // The script execs by absolute path, so argv0 names the executable.
            launchedAs: entry("1.0.0"),
            baseDir: home,
            targetEntryPath: entry("2.0.0"),
          }).pipe(Effect.provideService(HostProcess.Environment, environment));

        assert.equal((yield* repoint({ PATH: path.dirname(alias) }))[0]?.launcher, managed);
        assert.equal(yield* fs.readLink(alias), launcher);
        const args = ["two words", "it's quoted", "", "*", "$HOME"];
        assert.equal(
          yield* spawner.string(ChildProcess.make(alias, args, { cwd: root })),
          [entry("2.0.0"), ...args].map((arg) => `[${arg}]\n`).join(""),
        );

        // Like the shell, a relative PATH entry resolves from the working directory, and a
        // script nobody can execute is passed over.
        const unrunnable = path.join(root, "unrunnable/t3");
        yield* fs.makeDirectory(path.dirname(unrunnable), { recursive: true });
        yield* fs.writeFileString(unrunnable, posixLauncherScript(entry("2.0.0")), { mode: 0o644 });
        yield* fs.writeFileString(managed, posixLauncherScript(entry("2.0.0")), { mode: 0o755 });
        const relative = yield* repointLauncher({
          launchedAs: entry("2.0.0"),
          baseDir: home,
          targetEntryPath: entry("1.0.0"),
        }).pipe(
          Effect.provideService(HostProcess.Environment, {
            PATH: `${path.dirname(unrunnable)}:bin`,
          }),
          Effect.provideService(HostProcess.WorkingDirectory, root),
        );
        assert.equal(relative[0]?.launcher, managed);
        assert.equal(yield* fs.readFileString(unrunnable), posixLauncherScript(entry("2.0.0")));

        // An edited script is the user's own wrapper now.
        const edited = `${posixLauncherScript(entry("1.0.0"))}# mine\n`;
        yield* fs.writeFileString(managed, edited);
        assert.deepStrictEqual(yield* repoint({ PATH: path.dirname(launcher) }), []);
        assert.equal(yield* fs.readFileString(managed), edited);

        const custom = path.join(root, "custom/bin/t3");
        yield* fs.makeDirectory(path.dirname(custom), { recursive: true });
        for (const command of [managed, custom]) {
          yield* fs.writeFileString(command, posixLauncherScript(entry("1.0.0")), { mode: 0o755 });
        }
        yield* fs.writeFileString(path.join(home, "runtime/launchers"), `${launcher}\n${custom}\n`);
        yield* repoint({ PATH: path.dirname(launcher) });
        assert.equal(yield* fs.readFileString(custom), posixLauncherScript(entry("2.0.0")));
      }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect.each([
    { name: "no launcher records", recorded: undefined },
    { name: "an empty launcher record", recorded: "" },
    { name: "whole launcher records", recorded: "/opt/t3\n" },
    { name: "Windows launcher records", recorded: "C:\\t3.cmd\r\n" },
    // An interrupted append cut this record short.
    { name: "an unterminated launcher record", recorded: "/opt/t" },
    // Another process's append is cut short after libraos update reads the records.
    { name: "a record cut short after the read", recorded: "/opt/t3\n", cut: "/opt/t" },
  ])("keeps the runtime a repointed launcher off PATH points at with $name", ({ recorded, cut }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" });
      yield* TestClock.setTime(Duration.toMillis(Duration.days(1)));
      for (const version of ["1.0.0", "2.0.0"]) {
        const directory = path.join(root, "runtime/versions", version);
        yield* fs.makeDirectory(directory, { recursive: true });
        yield* fs.writeFileString(path.join(directory, "t3"), "");
        yield* fs.writeFileString(path.join(directory, ".install-complete"), `${version}\n`);
        yield* fs.utimes(path.join(directory, ".install-complete"), 0, 0);
      }
      if (recorded !== undefined) {
        yield* fs.writeFileString(path.join(root, "runtime/launchers"), recorded);
      }
      // A launcher in the T3 home itself, which neither PATH nor the default bin dir reaches.
      const launcher = path.join(root, "t3");
      yield* fs.symlink(path.join(root, "runtime/versions/1.0.0/t3"), launcher);

      const launchersFile = path.join(root, "runtime/launchers");
      yield* repointLauncher({
        launchedAs: launcher,
        baseDir: root,
        targetEntryPath: path.join(root, "runtime/versions/2.0.0/t3"),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          readFileString: (file, encoding) =>
            fs
              .readFileString(file, encoding)
              .pipe(
                Effect.tap(() =>
                  cut === undefined || file !== launchersFile
                    ? Effect.void
                    : fs.writeFileString(file, cut, { flag: "a" }),
                ),
              ),
        }),
      );
      // A later server start prunes with no idea how this machine launches t3.
      const removed = yield* prunePinnedRuntimes({ baseDir: root, keep: [] }).pipe(
        Effect.provideService(ProcessRunner.ProcessRunner, unrelatedLsof),
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.Environment, {
          PATH: "",
          T3CODE_RELEASE_BASE_URL: "https://updates.example.com/t3code",
        }),
        Effect.provideService(HostProcess.HomeDirectory, root),
      );

      assert.deepStrictEqual(removed, ["1.0.0"]);
      assert.equal(
        yield* readPosixLauncherTarget(launcher),
        path.join(root, "runtime/versions/2.0.0/t3"),
      );
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("leaves a plain copy or a foreign symlink alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" });
      const newExe = path.join(root, "runtime/versions/2.0.0/t3");
      const copy = path.join(root, "copy/t3");
      const foreign = path.join(root, "foreign/t3");
      const elsewhere = path.join(root, "elsewhere/t3");
      const otherHome = path.join(root, "other/runtime/versions/1.0.0/t3");
      const otherLauncher = path.join(root, "other/bin/t3");
      for (const file of [newExe, copy, elsewhere, otherHome]) {
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* fs.writeFileString(file, "");
      }
      yield* fs.makeDirectory(path.dirname(foreign), { recursive: true });
      yield* fs.symlink(elsewhere, foreign);
      yield* fs.makeDirectory(path.dirname(otherLauncher), { recursive: true });
      yield* fs.symlink(otherHome, otherLauncher);

      for (const launchedAs of [copy, foreign, otherLauncher, undefined]) {
        const repointed = yield* repointLauncher({
          launchedAs,
          baseDir: root,
          targetEntryPath: newExe,
        });
        assert.deepStrictEqual(repointed, [], launchedAs ?? "undefined");
      }
      assert.equal(yield* fs.readLink(foreign), elsewhere);
      assert.equal(yield* fs.readLink(otherLauncher), otherHome);
    }).pipe(Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("finds the launcher a bare command name resolved to on PATH", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const delimiter = (yield* HostProcess.Platform) === "win32" ? ";" : ":";
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" });
      const launcher = path.join(root, "bin/t3");
      yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
      yield* fs.writeFileString(launcher, "", { mode: 0o755 });

      const bare = yield* resolveLauncherPath.pipe(
        Effect.provideService(HostProcess.InvokedAs, "t3"),
        Effect.provideService(HostProcess.Environment, {
          PATH: [path.join(root, "missing"), path.join(root, "bin")].join(delimiter),
        }),
        Effect.provideService(HostProcess.WorkingDirectory, root),
      );
      const relative = yield* resolveLauncherPath.pipe(
        Effect.provideService(HostProcess.InvokedAs, "./bin/t3"),
        Effect.provideService(HostProcess.Environment, {
          PATH: "",
          T3CODE_RELEASE_BASE_URL: "https://updates.example.com/t3code",
        }),
        Effect.provideService(HostProcess.WorkingDirectory, root),
      );
      const absent = yield* resolveLauncherPath.pipe(
        Effect.provideService(HostProcess.InvokedAs, "t3"),
        Effect.provideService(HostProcess.Environment, { PATH: path.join(root, "missing") }),
        Effect.provideService(HostProcess.WorkingDirectory, root),
      );

      assert.equal(bare, launcher);
      assert.equal(relative, launcher);
      assert.equal(absent, undefined);
    }),
  );
});

it.layer(NodeServices.layer)("libraos update checks the database before switching", (it) => {
  const preflightOutput = (stdout: string, code = 0) => ({
    stdout,
    stderr: code === 0 ? "" : "Unknown command: __service-preflight",
    code: ChildProcessSpawner.ExitCode(code),
    timedOut: false,
    stdoutTruncated: false,
    stderrTruncated: false,
    stdoutInvalidUtf8: false,
    stderrInvalidUtf8: false,
  });
  const blockedReason = "This database has migrations that t3@0.1.8 does not know: 79_example.";

  it.effect.each([
    {
      name: "installs an older target that accepts this database",
      targetVersion: "0.1.8",
      launcherProtocol: 3,
      preflight: preflightOutput(
        JSON.stringify({ status: "ready", version: "0.1.8", launcherProtocol: 3 }),
      ),
      failure: undefined,
    },
    {
      name: "refuses an older target the database is too new for",
      targetVersion: "0.1.8",
      launcherProtocol: 3,
      preflight: preflightOutput(
        JSON.stringify({ status: "blocked", version: "0.1.8", reason: blockedReason }),
      ),
      failure: blockedReason,
    },
    {
      name: "refuses an older target too old to check the database",
      targetVersion: "0.1.8",
      launcherProtocol: 3,
      preflight: preflightOutput("", 1),
      failure:
        "LibraOS Next 0.1.8 could not confirm it supports this database (its check exited with code 1), so libraos did not switch to it.",
    },
    {
      // Newer builds keep accepting the current launcher protocol, which may drop 3.
      name: "checks a newer target with the current launcher protocol",
      targetVersion: "99.0.0",
      launcherProtocol: SERVICE_LAUNCHER_PROTOCOL,
      preflight: preflightOutput(
        JSON.stringify({
          status: "ready",
          version: "99.0.0",
          launcherProtocol: SERVICE_LAUNCHER_PROTOCOL,
        }),
      ),
      failure: undefined,
    },
  ])("$name", ({ targetVersion, launcherProtocol, preflight, failure }) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" });
      const databasePath = path.join(baseDir, "userdata", "statev2.sqlite");
      const runtime = pinnedRuntimePaths(path, baseDir, targetVersion, "linux");
      yield* fs.makeDirectory(runtime.versionDir, { recursive: true });
      yield* fs.writeFileString(runtime.entryPath, "");
      yield* fs.writeFileString(runtime.sentinelPath, `${targetVersion}\n`);
      const service = emptyBootServiceLayer({ baseDir, logsDir: baseDir });
      const preflightArgs: Array<ReadonlyArray<string>> = [];
      const runner = ProcessRunner.ProcessRunner.of({
        run: (input) => {
          if (input.args?.includes("__service-preflight") === true) {
            preflightArgs.push(input.args);
            return Effect.succeed(preflight);
          }
          // A target's --version always answers, whatever its database support.
          return input.args?.includes("--version") === true
            ? Effect.succeed(preflightOutput(`t3 v${targetVersion}\n`))
            : unrelatedLsof.run(input);
        },
      });

      const exit = yield* runUpdate({
        baseDir,
        logsDir: baseDir,
        databasePath,
        serverRuntimeStatePath: path.join(baseDir, "server-runtime.json"),
        channel: undefined,
        requestedVersion: targetVersion,
        allowDowngrade: true,
        assumeYes: true,
      }).pipe(
        Effect.exit,
        Effect.provideService(HostProcess.Environment, {
          T3CODE_RELEASE_BASE_URL: "https://updates.example.com/t3code",
        }),
        Effect.provide(
          Layer.mergeAll(
            service,
            Layer.succeed(ProcessRunner.ProcessRunner, runner),
            ManagedPolicy.layerTest(),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("unexpected release lookup")),
            ),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );

      const error = Option.getOrUndefined(Exit.findErrorOption(exit));
      assert.equal(error?.message, failure);
      assert.equal(Exit.isSuccess(exit), failure === undefined);
      assert.deepEqual(preflightArgs, [
        [
          "__service-preflight",
          "--database-path",
          databasePath,
          "--launcher-protocol",
          String(launcherProtocol),
        ],
      ]);
    }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, {
        PATH: "",
        T3CODE_RELEASE_BASE_URL: "https://updates.example.com/t3code",
      }),
    ),
  );
});

it.layer(NodeServices.layer)("libraos update with a service whose home it cannot read", (it) => {
  it.effect("says the service's home could not be determined, not that it serves another", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-update-" });
      const targetVersion = "99.0.0";
      const runtime = pinnedRuntimePaths(path, baseDir, targetVersion, "linux");
      yield* fs.makeDirectory(runtime.versionDir, { recursive: true });
      yield* fs.writeFileString(runtime.entryPath, "");
      yield* fs.writeFileString(runtime.sentinelPath, `${targetVersion}\n`);
      const unitPath = path.join(baseDir, "agentd-desktop.service");
      // A unit that names no home LibraOS Next can read, such as a quoted Environment= line.
      const service = Layer.mock(BootService.BootService, {
        status: Effect.succeed<BootService.BootServiceStatus>({
          supported: true,
          installed: true,
          current: false,
          problems: [],
          unitPath,
          logPath: path.join(baseDir, "boot-service.log"),
        }),
      });
      const runner = ProcessRunner.ProcessRunner.of({
        run: (input) =>
          input.args?.includes("__service-preflight") === true
            ? unrelatedLsof.run(input).pipe(
                Effect.map((result) => ({
                  ...result,
                  stdout: JSON.stringify({
                    status: "ready",
                    version: targetVersion,
                    launcherProtocol: SERVICE_LAUNCHER_PROTOCOL,
                  }),
                })),
              )
            : unrelatedLsof.run(input),
      });

      const output = yield* runUpdate({
        baseDir,
        logsDir: baseDir,
        databasePath: path.join(baseDir, "statev2.sqlite"),
        serverRuntimeStatePath: path.join(baseDir, "server-runtime.json"),
        channel: undefined,
        requestedVersion: targetVersion,
        allowDowngrade: false,
        assumeYes: true,
      }).pipe(
        Effect.andThen(TestConsole.logLines),
        Effect.map((lines) => lines.join("\n")),
        Effect.provide(
          Layer.mergeAll(
            service,
            Layer.succeed(ProcessRunner.ProcessRunner, runner),
            ManagedPolicy.layerTest(),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("unexpected release lookup")),
            ),
            Layer.fresh(TestConsole.layer),
          ),
        ),
      );

      assert.notInclude(output, "The background service serves");
      assert.include(
        output,
        `A background service definition was found, but its LibraOS Next home could not be determined, so it was left unchanged. Check ${unitPath}.`,
      );
    }).pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.Environment, {
        PATH: "",
        T3CODE_RELEASE_BASE_URL: "https://updates.example.com/libraos",
      }),
    ),
  );
});

it.layer(NodeServices.layer)("libraos update names beside an existing command", (it) => {
  const current = packageJson.version;
  const newer = "99.0.0";
  const setup = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
    const baseDir = path.join(root, "home");
    const bin = path.join(root, "my bin");
    for (const version of [current, newer]) {
      const runtime = pinnedRuntimePaths(path, baseDir, version, "linux");
      yield* fs.makeDirectory(runtime.versionDir, { recursive: true });
      yield* fs.writeFileString(runtime.entryPath, "", { mode: 0o755 });
      yield* fs.writeFileString(runtime.sentinelPath, `${version}\n`);
    }
    const entry = (version: string) =>
      pinnedRuntimePaths(path, baseDir, version, "linux").entryPath;
    yield* fs.makeDirectory(bin);
    yield* fs.writeFileString(path.join(bin, "t3"), posixLauncherScript(entry(current)), {
      mode: 0o755,
    });
    return { root, baseDir, bin, entry };
  });

  const update = Effect.fn(function* (input: {
    readonly root: string;
    readonly baseDir: string;
    readonly launchedAs: string;
    readonly targetVersion: string;
    readonly searchPath: string;
  }) {
    const path = yield* Path.Path;
    const { root, baseDir } = input;
    return yield* runUpdate({
      baseDir,
      logsDir: baseDir,
      databasePath: path.join(baseDir, "statev2.sqlite"),
      serverRuntimeStatePath: path.join(baseDir, "server-runtime.json"),
      channel: undefined,
      requestedVersion: input.targetVersion,
      allowDowngrade: false,
      assumeYes: true,
    }).pipe(
      Effect.andThen(TestConsole.logLines),
      Effect.map((lines) => lines.join("\n")),
      Effect.provide(
        Layer.mergeAll(
          emptyBootServiceLayer({ baseDir, logsDir: baseDir }),
          Layer.succeed(
            ProcessRunner.ProcessRunner,
            ProcessRunner.ProcessRunner.of({
              run: (command) =>
                unrelatedLsof.run(command).pipe(
                  Effect.map((result) =>
                    command.args?.includes("__service-preflight") === true
                      ? {
                          ...result,
                          stdout: JSON.stringify({
                            status: "ready",
                            version: newer,
                            launcherProtocol: SERVICE_LAUNCHER_PROTOCOL,
                          }),
                        }
                      : result,
                  ),
                ),
            }),
          ),
          ManagedPolicy.layerTest(),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die("unexpected release lookup")),
          ),
          Layer.fresh(TestConsole.layer),
        ),
      ),
      Effect.provideService(HostProcess.IsExecutable, true),
      Effect.provideService(HostProcess.InvokedAs, input.launchedAs),
      Effect.provideService(HostProcess.HomeDirectory, root),
      Effect.provideService(HostProcess.Environment, {
        PATH: input.searchPath,
        T3CODE_RELEASE_BASE_URL: "https://updates.example.com/libraos",
      }),
    );
  });

  it.effect.each([
    { targetVersion: newer, owner: "a desktop app earlier on PATH" },
    { targetVersion: current, owner: "a desktop app earlier on PATH" },
    { targetVersion: newer, owner: "a person's own link" },
    { targetVersion: current, owner: "a person's own link" },
  ])("suggests only what runs this install at $targetVersion with $owner", (input) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, baseDir, bin, entry } = yield* setup;
      const desktop = input.owner.startsWith("a desktop");
      const desktopBin = path.join(root, "desktop");
      yield* fs.makeDirectory(desktopBin);
      if (desktop) {
        yield* fs.writeFileString(path.join(desktopBin, "libraos"), "#!/bin/sh\n", { mode: 0o755 });
      } else {
        yield* fs.symlink(entry(current), path.join(bin, "lnext"));
      }
      const output = yield* update({
        root,
        baseDir,
        launchedAs: entry(current),
        targetVersion: input.targetVersion,
        searchPath: `${desktopBin}:${bin}`,
      });

      // Named in full: it was only just created, or another libraos runs first.
      assert.include(output, `Run '${path.join(bin, "libraos")}' to get started.`);
      if (!desktop) {
        assert.include(output, "Skipped lnext");
        assert.equal(yield* fs.readLink(path.join(bin, "lnext")), entry(current));
        assert.equal(yield* fs.readFileString(entry(current)), "");
        assert.notInclude(
          yield* fs.readFileString(path.join(baseDir, "runtime/launchers")),
          path.join(bin, "lnext"),
        );
      }
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("keeps updating through t3 while libraos is taken, then moves to libraos", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, baseDir, bin, entry } = yield* setup;
      const [libraos, t3] = [path.join(bin, "libraos"), path.join(bin, "t3")];
      yield* fs.writeFileString(libraos, "mine\n", { mode: 0o755 });
      const output = yield* update({
        root,
        baseDir,
        launchedAs: entry(current),
        targetVersion: newer,
        searchPath: bin,
      });
      assert.include(
        output,
        `The libraos at ${libraos} belongs to something else, so this install's command stays t3, at ${t3}.`,
      );
      assert.include(output, "Run t3 to get started.");
      assert.equal(yield* fs.readFileString(libraos), "mine\n");
      assert.equal(yield* fs.readFileString(t3), posixLauncherScript(entry(newer)));
      assert.deepStrictEqual((yield* fs.readDirectory(bin)).toSorted(), ["libraos", "t3"]);
      assert.equal(yield* fs.readFileString(path.join(baseDir, "runtime/launchers")), `${t3}\n`);

      yield* fs.remove(libraos);
      const [moved] = yield* repointLauncher({
        launchedAs: entry(newer),
        baseDir,
        targetEntryPath: entry(newer),
      }).pipe(Effect.provideService(HostProcess.Environment, { PATH: bin }));
      assert.equal(moved?.launcher, libraos);
      assert.equal(yield* fs.readFileString(libraos), posixLauncherScript(entry(newer)));
      for (const name of ["lnext", "libraos-next", "t3"]) {
        assert.equal(yield* fs.readLink(path.join(bin, name)), "libraos");
      }
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );

  it.effect("names the home it updated in the hint to restart the service later", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, baseDir, bin, entry } = yield* setup;
      const service = Layer.mock(BootService.BootService, {
        status: Effect.succeed<BootService.BootServiceStatus>({
          supported: true,
          installed: true,
          current: true,
          installedVersion: current,
          installedBaseDir: baseDir,
          problems: [],
          unitPath: path.join(root, "agentd-desktop.service"),
          logPath: path.join(baseDir, "boot-service.log"),
        }),
      });
      const output = yield* runUpdate({
        baseDir,
        logsDir: baseDir,
        databasePath: path.join(baseDir, "statev2.sqlite"),
        serverRuntimeStatePath: path.join(baseDir, "server-runtime.json"),
        channel: undefined,
        requestedVersion: newer,
        allowDowngrade: false,
        assumeYes: false,
      }).pipe(
        Effect.andThen(TestConsole.logLines),
        Effect.map((lines) => lines.join("\n")),
        Effect.provide(
          Layer.mergeAll(
            service,
            Layer.succeed(
              ProcessRunner.ProcessRunner,
              ProcessRunner.ProcessRunner.of({
                run: (command) =>
                  unrelatedLsof.run(command).pipe(
                    Effect.map((result) =>
                      command.args?.includes("__service-preflight") === true
                        ? {
                            ...result,
                            stdout: JSON.stringify({
                              status: "ready",
                              version: newer,
                              launcherProtocol: SERVICE_LAUNCHER_PROTOCOL,
                            }),
                          }
                        : command.command === "loginctl"
                          ? { ...result, stdout: "yes\n" }
                          : result,
                    ),
                  ),
              }),
            ),
            ManagedPolicy.layerTest(),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make(() => Effect.die("unexpected release lookup")),
            ),
            ConfigProvider.layer(ConfigProvider.fromEnv({ env: { HOME: root } })),
            Layer.fresh(TestConsole.layer),
          ),
        ),
        Effect.provideService(HostProcess.UserId, 1000),
        Effect.provideService(HostProcess.IsExecutable, true),
        Effect.provideService(HostProcess.InvokedAs, entry(current)),
        Effect.provideService(HostProcess.HomeDirectory, root),
        Effect.provideService(HostProcess.Environment, {
          PATH: bin,
          T3CODE_RELEASE_BASE_URL: "https://updates.example.com/libraos",
        }),
      );
      assert.include(
        output,
        `Run \`'${path.join(bin, "libraos")}' service restart --base-dir ${baseDir}\` when`,
      );
    }).pipe(Effect.scoped, Effect.provideService(HostProcess.Platform, "linux")),
  );
});
