// oxlint-disable-next-line effecttsgo/node-builtin-import -- runs the installed launcher like a terminal would.
import * as NodeChildProcess from "node:child_process";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Random from "effect/Random";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";
import * as DesktopWslEnvironment from "../wsl/DesktopWslEnvironment.ts";
import * as DesktopCliCommand from "./DesktopCliCommand.ts";
import * as DesktopCliShim from "./DesktopCliShim.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const environmentFor = (
  path: Path.Path,
  input: { home: string; baseDir: string; platform?: NodeJS.Platform; isPackaged?: boolean },
) =>
  DesktopEnvironment.DesktopEnvironment.of({
    path,
    platform: input.platform ?? "linux",
    isPackaged: input.isPackaged ?? true,
    homeDirectory: input.home,
    baseDir: input.baseDir,
    stateDir: path.join(input.baseDir, "userdata"),
    desktopSettingsPath: path.join(input.baseDir, "userdata", "desktop-settings.json"),
    serverRoot: "/opt/AgentD Next/resources/app.asar",
    appImagePath: Option.none(),
  } as unknown as DesktopEnvironment.DesktopEnvironment["Service"]);

const commandIn = (
  input: {
    home: string;
    baseDir?: string;
    platform?: NodeJS.Platform;
    isPackaged?: boolean;
    env?: NodeJS.ProcessEnv;
    /** Turns WSL-only mode on for this distro. */
    wslOnly?: string;
    localEnvironmentEnabled?: boolean;
  },
  spawner?: ChildProcessSpawner.ChildProcessSpawner["Service"],
  userPathStore?: DesktopCliCommand.WindowsUserPathStoreService,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const baseDir = input.baseDir ?? path.join(input.home, ".agentd-desktop");
    yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
    const make = DesktopCliCommand.make.pipe(
      Effect.provideService(
        DesktopEnvironment.DesktopEnvironment,
        environmentFor(path, { ...input, baseDir }),
      ),
      Effect.provideService(HostProcess.Environment, input.env ?? { PATH: "", SHELL: "/bin/zsh" }),
      Effect.provideService(DesktopCliCommand.WindowsUserPathStore, userPathStore),
      Effect.provide(
        Layer.mergeAll(
          DesktopAppSettings.layerTest({
            ...DesktopAppSettings.DEFAULT_DESKTOP_SETTINGS,
            ...(input.wslOnly === undefined
              ? {}
              : { wslOnly: true, wslBackendEnabled: true, wslDistro: input.wslOnly }),
            localEnvironmentEnabled: input.localEnvironmentEnabled ?? true,
          }),
          DesktopWslEnvironment.layerTest({ isAvailable: true }),
        ),
      ),
    );
    return yield* spawner
      ? make.pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
      : make;
  });

/** `inherited` stands in for the app's own environment, which `extendEnv` passes on. */
const fakePowerShell = (initial: string, inherited: Record<string, string> = {}) => {
  const registry = {
    path: initial,
    failReads: false,
    failAfterWrite: false,
    failWrites: false,
    writes: 0,
  };
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      const { options } = command as unknown as {
        readonly options: { readonly env?: Record<string, string>; readonly extendEnv?: boolean };
      };
      const env = { ...(options.extendEnv ? inherited : {}), ...options.env };
      let exitCode = 0;
      let stdout = "";
      if (env.T3_SET === "1" && registry.failWrites) {
        exitCode = 1;
        registry.failReads = true;
      } else if (env.T3_SET === "1") {
        registry.path = env.T3_PATH ?? "";
        registry.writes += 1;
        if (registry.failAfterWrite) exitCode = 1;
      } else if (registry.failReads) {
        exitCode = 1;
      } else {
        stdout = Buffer.from(registry.path, "utf8").toString("base64");
      }
      return ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(exitCode)),
        exitStatus: Effect.succeed({
          _tag: "Exited",
          code: ChildProcessSpawner.ExitCode(exitCode),
        }),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.make(new TextEncoder().encode(stdout)),
        stderr: Stream.empty,
        all: Stream.empty,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { registry, spawner };
};

const hasPosixShell = NodeChildProcess.spawnSync("sh", ["-c", "true"]).status === 0;

it.layer(NodeServices.layer)("DesktopCliCommand", (it) => {
  it.effect("links the launcher onto PATH and removes only that link", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = { PATH: "", SHELL: "/bin/zsh" };
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({ home, env });
      const link = path.join(home, ".local", "bin", "libraos-next");

      expect(yield* command.state).toEqual({
        supported: true,
        installedPath: null,
        onPath: false,
        launcherPath: null,
      });
      yield* command.installOnFirstLaunch;
      expect((yield* command.state).installedPath).toBe(link);
      const installed = yield* command.install;
      expect(installed.installedPath).toBe(link);
      expect(installed.launcherPath).toBe(
        path.join(home, ".agentd-desktop", "bin", "libraos-next"),
      );
      expect(installed.pathSetup).toEqual({ file: "~/.zshrc", added: false });
      expect(yield* fs.readLink(link)).toBe(
        path.join(home, ".agentd-desktop", "bin", "libraos-next"),
      );
      expect((yield* command.install).installedPath).toBe(link);
      // The `agentd-next` and `t3` aliases are the same launcher under the earlier names.
      const alias = path.join(home, ".local", "bin", "t3");
      const earlierAlias = path.join(home, ".local", "bin", "agentd-next");
      for (const each of [alias, earlierAlias]) {
        expect(yield* fs.readLink(each)).toBe(
          path.join(home, ".agentd-desktop", "bin", "libraos-next"),
        );
      }

      // Add to PATH appends one line, once, and keeps a final line with no newline intact.
      const zshrc = path.join(home, ".zshrc");
      yield* fs.writeFileString(zshrc, "# mine");
      // A folder already on PATH needs nothing.
      env.PATH = path.join(home, ".local", "bin");
      yield* command.addToPath;
      expect(yield* fs.readFileString(zshrc)).toBe("# mine");
      env.PATH = "";
      yield* Effect.all([command.addToPath, command.addToPath], { concurrency: "unbounded" });
      expect((yield* command.addToPath).pathSetup).toEqual({ file: "~/.zshrc", added: true });
      expect(yield* fs.readFileString(zshrc)).toBe(
        '# mine\n# Added by LibraOS Next\nexport PATH="$PATH:$HOME/.local/bin"\n',
      );

      expect((yield* command.uninstall).installedPath).toBeNull();
      expect(yield* fs.exists(link)).toBe(false);
      expect(yield* fs.exists(alias)).toBe(false);
      expect(yield* fs.exists(earlierAlias)).toBe(false);
      expect(yield* fs.exists(path.join(home, ".agentd-desktop", "bin", "libraos-next"))).toBe(
        true,
      );
      // Removed stays removed: first launch never installs again.
      yield* command.installOnFirstLaunch;
      expect(yield* fs.exists(link)).toBe(false);

      // Also when first launch was put off (no shell PATH yet) and the user removed it meanwhile.
      const laterHome = yield* fs.makeTempDirectoryScoped();
      const later = yield* commandIn({ home: laterHome, env });
      yield* later.install;
      yield* later.uninstall;
      yield* later.installOnFirstLaunch;
      expect(yield* fs.exists(path.join(laterHome, ".local", "bin", "libraos-next"))).toBe(false);

      // An app that ran before left its settings or launcher. Its user may have removed t3 or
      // chosen another, so first launch leaves it to Settings, where Install still works.
      for (const left of ["userdata/desktop-settings.json", "bin/libraos-next"]) {
        const upgradedHome = yield* fs.makeTempDirectoryScoped();
        const leftFile = path.join(upgradedHome, ".agentd-desktop", left);
        yield* fs.makeDirectory(path.dirname(leftFile), { recursive: true });
        yield* fs.writeFileString(leftFile, `#!/bin/sh\n# ${DesktopCliShim.MARKER}\n`);
        const upgraded = yield* commandIn({ home: upgradedHome, env });
        yield* upgraded.installOnFirstLaunch;
        const upgradedLink = path.join(upgradedHome, ".local", "bin", "libraos-next");
        expect(yield* fs.exists(upgradedLink)).toBe(false);
        expect((yield* upgraded.install).installedPath).toBe(upgradedLink);
      }
    }),
  );

  it.effect("keeps a legacy agentd-desktop command running this app until Remove", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const legacyLauncher = path.join(home, ".agentd-desktop", "bin", "agentd-desktop");
      const legacyLink = path.join(home, ".local", "bin", "agentd-desktop");
      yield* fs.makeDirectory(path.dirname(legacyLauncher), { recursive: true });
      yield* fs.makeDirectory(path.dirname(legacyLink), { recursive: true });
      yield* fs.writeFileString(legacyLauncher, "#!/bin/sh\n# Written by AgentD Desktop: runs\n");
      yield* fs.symlink(legacyLauncher, legacyLink);
      const command = yield* commandIn({ home });

      yield* command.install;
      expect(yield* fs.readFileString(legacyLauncher)).toContain(DesktopCliShim.MARKER);
      expect(yield* fs.readLink(legacyLink)).toBe(legacyLauncher);

      yield* command.uninstall;
      expect(yield* fs.exists(path.join(home, ".local", "bin", "libraos-next"))).toBe(false);
      expect(Option.isNone(yield* fs.readLink(legacyLink).pipe(Effect.option))).toBe(true);
    }),
  );

  it.effect("never replaces or removes a t3 it did not create", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = { PATH: "", SHELL: "/bin/zsh" };
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({ home, env });
      const theirs = path.join(home, ".local", "bin", "libraos-next");
      yield* fs.makeDirectory(path.dirname(theirs), { recursive: true });
      yield* fs.writeFileString(theirs, "npm's t3\n");
      yield* fs.makeDirectory(path.join(home, "bin"), { recursive: true });
      yield* fs.symlink(path.join(home, "gone"), path.join(home, "bin", "libraos-next"));

      yield* Effect.flip(command.install);
      yield* command.uninstall;
      expect(yield* fs.readFileString(theirs)).toBe("npm's t3\n");
      expect(yield* fs.readLink(path.join(home, "bin", "libraos-next"))).toBe(
        path.join(home, "gone"),
      );

      // A fresh install beside someone else's t3 (even off PATH or a dangling link) adds no second
      // t3 in ~/bin.
      for (const dangling of [false, true]) {
        const besideHome = yield* fs.makeTempDirectoryScoped();
        const other = path.join(besideHome, ".local", "bin", "libraos-next");
        yield* fs.makeDirectory(path.dirname(other), { recursive: true });
        yield* dangling
          ? fs.symlink(path.join(besideHome, "gone"), other)
          : fs.writeFileString(other, "npm's t3\n");
        yield* (yield* commandIn({ home: besideHome })).installOnFirstLaunch;
        expect(yield* fs.exists(path.join(besideHome, "bin", "libraos-next"))).toBe(false);
      }

      const launcher = path.join(home, ".agentd-desktop", "bin", "libraos-next");
      yield* fs.writeFileString(launcher, "npm's t3\n");
      env.PATH = path.dirname(launcher);
      expect(yield* command.state).toMatchObject({ onPath: false, shadowedBy: launcher });
      expect((yield* Effect.flip(command.install)).message).toContain("Could not set up");
      yield* command.uninstall;
      expect(yield* fs.readFileString(launcher)).toBe("npm's t3\n");
    }),
  );

  it.effect.each(["t3", "agentd-next"])(
    "leaves a %s it did not create when installing and removing",
    (name) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const theirs = path.join(home, ".local", "bin", name);
        const theirLink = path.join(home, "bin", name);
        yield* fs.makeDirectory(path.dirname(theirs), { recursive: true });
        yield* fs.makeDirectory(path.dirname(theirLink), { recursive: true });
        yield* fs.writeFileString(theirs, "npm's t3\n");
        yield* fs.symlink(theirs, theirLink);
        const command = yield* commandIn({ home });

        const installed = yield* command.install;
        expect(installed.installedPath).toBe(path.join(home, ".local", "bin", "libraos-next"));
        expect(yield* fs.readFileString(theirs)).toBe("npm's t3\n");
        yield* command.uninstall;
        expect(yield* fs.readFileString(theirs)).toBe("npm's t3\n");
        expect(yield* fs.readLink(theirLink)).toBe(theirs);
      }),
  );

  it.effect("keeps an earlier agentd-next command running this app and moves it on Install", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const baseDir = path.join(home, ".agentd-desktop");
      const earlierLauncher = path.join(baseDir, "bin", "agentd-next");
      const earlierLink = path.join(home, ".local", "bin", "agentd-next");
      const earlierT3 = path.join(home, ".local", "bin", "t3");
      yield* fs.makeDirectory(path.dirname(earlierLauncher), { recursive: true });
      yield* fs.makeDirectory(path.join(baseDir, "userdata"), { recursive: true });
      yield* fs.makeDirectory(path.dirname(earlierLink), { recursive: true });
      yield* fs.writeFileString(
        earlierLauncher,
        "#!/bin/sh\n# Written by AgentD Next: runs the desktop app's bundled agentd-next CLI.\n",
      );
      yield* fs.symlink(earlierLauncher, earlierLink);
      yield* fs.symlink(earlierLauncher, earlierT3);
      yield* fs.writeFileString(path.join(baseDir, "userdata", "desktop-settings.json"), "{}");
      const command = yield* commandIn({ home });

      // An app update adds no command behind the user's back; the earlier one keeps working.
      yield* command.installOnFirstLaunch;
      expect(yield* fs.exists(path.join(home, ".local", "bin", "libraos-next"))).toBe(false);
      expect(yield* fs.readLink(earlierLink)).toBe(earlierLauncher);

      const installed = yield* command.install;
      const launcher = path.join(baseDir, "bin", "libraos-next");
      expect(installed.installedPath).toBe(path.join(home, ".local", "bin", "libraos-next"));
      expect(yield* fs.readFileString(earlierLauncher)).toContain(DesktopCliShim.MARKER);
      // Every name runs the same launcher, with the same T3 home baked in.
      for (const name of ["libraos-next", "libraos", "lnext", "agentd-next", "t3"]) {
        const each = path.join(home, ".local", "bin", name);
        expect(yield* fs.readLink(each)).toBe(launcher);
        expect(yield* fs.realPath(each)).toBe(yield* fs.realPath(launcher));
      }
      expect(yield* fs.readFileString(launcher)).toContain(baseDir);

      yield* command.uninstall;
      for (const name of ["libraos-next", "libraos", "lnext", "agentd-next", "t3"]) {
        const each = path.join(home, ".local", "bin", name);
        expect(Option.isNone(yield* fs.readLink(each).pipe(Effect.option))).toBe(true);
      }
    }),
  );

  it.effect("names a command only when it runs this app", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = { PATH: "", SHELL: "/bin/zsh" };
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({ home, env });
      const local = path.join(home, ".local", "bin");
      const other = path.join(home, "other");
      yield* fs.makeDirectory(other);
      const theirs = path.join(other, "libraos");
      yield* fs.writeFileString(theirs, "#!/bin/sh\n", { mode: 0o755 });

      expect((yield* command.install).command).toBe("libraos");
      env.PATH = local;
      expect((yield* command.state).command).toBe("libraos");
      env.PATH = `${other}:${local}`;
      expect((yield* command.state).command).toBe("libraos-next");

      const next = path.join(other, "libraos-next");
      yield* fs.writeFileString(next, "#!/bin/sh\n", { mode: 0o755 });
      const hidden = yield* command.state;
      expect(hidden).toMatchObject({ onPath: false, shadowedBy: next });
      expect(hidden.command).toBeUndefined();
      const fresh = yield* commandIn({ home: yield* fs.makeTempDirectoryScoped(), env });
      expect((yield* Effect.flip(fresh.install)).message).toContain(`Another command at ${next}`);
    }),
  );

  it.effect("adds lnext on a later launch beside a command installed before it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const command = yield* commandIn({ home, env: { PATH: "", SHELL: "/bin/zsh" } });
      yield* command.installOnFirstLaunch;
      const short = path.join(home, ".local", "bin", "lnext");
      yield* fs.remove(short);

      yield* command.installOnFirstLaunch;
      expect(yield* fs.readLink(short)).toBe(
        path.join(home, ".agentd-desktop", "bin", "libraos-next"),
      );
    }),
  );

  it.effect("leaves the Windows PATH alone when it cannot be read", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const userPath = "C:\\Users\\Me\\npm;%USERPROFILE%\\tools";
      const { registry, spawner } = fakePowerShell(userPath);
      const command = yield* commandIn({ home, platform: "win32" }, spawner);

      registry.failReads = true;
      const error = yield* Effect.flip(command.install);
      expect(error.message).toContain("left unchanged");
      expect(registry).toMatchObject({ path: userPath, writes: 0 });

      registry.failReads = false;
      const launcherDir = DesktopCliShim.launcherPath(
        environmentFor(yield* Path.Path, {
          home,
          baseDir: `${home}/.agentd-desktop`,
          platform: "win32",
        }),
      ).replace(/[\\/]libraos-next\.cmd$/, "");
      yield* command.install;
      expect(registry.path).toBe(`${userPath};${launcherDir}`);
      const separator = launcherDir.includes("\\") ? "\\" : "/";
      const windowsAliases = ["libraos.cmd", "lnext.cmd", "t3.cmd", "agentd-next.cmd"].map(
        (name) => `${launcherDir}${separator}${name}`,
      );
      for (const windowsAlias of windowsAliases) {
        expect(yield* fs.readFileString(windowsAlias)).toContain(DesktopCliShim.MARKER);
      }
      yield* command.uninstall;
      expect(registry.path).toBe(userPath);
      for (const windowsAlias of windowsAliases) {
        expect(yield* fs.exists(windowsAlias)).toBe(false);
      }

      // A `;` in the folder would split it into two PATH entries, so nothing is written.
      const split = fakePowerShell(userPath);
      const semicolon = yield* commandIn(
        { home, baseDir: `${home}\\T3;Home`, platform: "win32" },
        split.spawner,
      );
      expect((yield* Effect.flip(semicolon.install)).message).toContain('has a ";"');
      expect(split.registry).toMatchObject({ path: userPath, writes: 0 });

      // An inherited T3_SET=1 never turns a read into a write of the whole PATH.
      const inherited = fakePowerShell(userPath, { T3_SET: "1", T3_PATH: "C:\\other" });
      const reader = yield* commandIn({ home, platform: "win32" }, inherited.spawner);
      yield* reader.install;
      expect(inherited.registry).toMatchObject({ path: `${userPath};${launcherDir}`, writes: 1 });
    }),
  );

  it.effect("on Windows leaves links, folders and other files at its command names alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const bin = path.join(home, ".agentd-desktop", "bin");
      const at = (name: string) => path.join(bin, `${name}.cmd`);
      const shimOf = (install: string) =>
        DesktopCliShim.renderCliShim({
          target: { kind: "windows", executable: `${install}\\Next.exe`, entry: "C:\\bin.mjs" },
          shimPath: `${install}\\100%\\libraos-next.cmd`,
          t3Home: install,
        });
      const other = path.join(home, "other.cmd");
      const gone = path.join(home, "gone.cmd");
      const extended = `${shimOf("C:\\Mine")}echo mine\r\n`;
      yield* fs.makeDirectory(at("agentd-next"), { recursive: true });
      yield* fs.writeFileString(other, shimOf("C:\\Other"));
      yield* fs.symlink(other, at("libraos"));
      yield* fs.symlink(gone, at("lnext"));
      yield* fs.writeFileString(at("t3"), extended);

      const { spawner } = fakePowerShell("C:\\Tools");
      const command = yield* commandIn({ home, platform: "win32" }, spawner);
      const expectUntouched = Effect.gen(function* () {
        expect(yield* fs.readLink(at("libraos"))).toBe(other);
        expect(yield* fs.readFileString(other)).toBe(shimOf("C:\\Other"));
        expect(yield* fs.readLink(at("lnext"))).toBe(gone);
        expect(yield* fs.exists(gone)).toBe(false);
        expect((yield* fs.stat(at("agentd-next"))).type).toBe("Directory");
        expect(yield* fs.readFileString(at("t3"))).toBe(extended);
        expect((yield* fs.readDirectory(bin)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
      });
      const installed = yield* command.install;
      yield* expectUntouched;
      expect(installed).toMatchObject({ onPath: true, shadowedBy: at("lnext") });
      yield* command.installOnFirstLaunch;
      yield* expectUntouched;
      yield* command.uninstall;
      yield* expectUntouched;

      // An earlier version's launcher is the app's own, so it is still brought up to date.
      yield* fs.remove(at("t3"));
      yield* fs.writeFileString(
        at("t3"),
        shimOf("C:\\Old")
          .replace(
            DesktopCliShim.MARKER,
            "Written by AgentD Desktop: runs the desktop app's bundled t3 CLI.",
          )
          .replace("LibraOS Next has moved", "AgentD Desktop has moved"),
      );
      yield* command.install;
      expect(yield* fs.readFileString(at("t3"))).toBe(yield* fs.readFileString(at("libraos-next")));

      // The main launcher follows the same rule, and no other name copies what it leads to.
      yield* fs.remove(at("t3"));
      for (const target of [other, gone]) {
        yield* fs.remove(at("libraos-next"));
        yield* fs.symlink(target, at("libraos-next"));
        expect((yield* Effect.flip(command.install)).message).toContain("Could not set up");
        yield* command.installOnFirstLaunch;
        expect(yield* fs.readLink(at("libraos-next"))).toBe(target);
        expect(yield* fs.exists(at("t3"))).toBe(false);
      }
      expect(yield* fs.readFileString(other)).toBe(shimOf("C:\\Other"));
      expect(yield* fs.exists(gone)).toBe(false);
    }),
  );

  it.effect("uses the native user PATH store and falls back to PowerShell when it fails", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const home = yield* fs.makeTempDirectoryScoped();
      const launcherDir = path.dirname(
        DesktopCliShim.launcherPath(
          environmentFor(path, { home, baseDir: `${home}/.agentd-desktop`, platform: "win32" }),
        ),
      );
      const native = { path: "C:\\Tools", fail: false };
      const store: DesktopCliCommand.WindowsUserPathStoreService = {
        read: async () => {
          if (native.fail) throw new Error("native read failed");
          return native.path;
        },
        write: async (value) => {
          if (native.fail) throw new Error("native write failed");
          native.path = value;
        },
      };
      const noSpawn = ChildProcessSpawner.make(() =>
        Effect.die("PowerShell should not be spawned when the native store works"),
      );
      const command = yield* commandIn({ home, platform: "win32" }, noSpawn, store);
      yield* command.install;
      expect(native.path).toBe(`C:\\Tools;${launcherDir}`);
      yield* command.uninstall;
      expect(native.path).toBe("C:\\Tools");

      native.fail = true;
      const { registry, spawner } = fakePowerShell("C:\\Tools");
      yield* (yield* commandIn({ home, platform: "win32" }, spawner, store)).install;
      expect(registry).toMatchObject({ path: `C:\\Tools;${launcherDir}`, writes: 1 });
    }),
  );

  it.effect("round-trips an unexpanded user PATH through the Win32 registry", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "win32") return;
      // A throwaway HKCU subkey, never the real HKCU\Environment.
      const subKey = `Software\\T3CodeCliPathTest_${yield* Random.nextIntBetween(0, 0xffffff)}`;
      const koffi = yield* Effect.promise(() => import("koffi"));
      const deleteKey = koffi
        .load("advapi32.dll")
        .func("__stdcall", "RegDeleteKeyW", "int32", ["intptr_t", "str16"]);
      yield* Effect.addFinalizer(() => Effect.sync(() => deleteKey(-0x7fffffff, subKey)));
      const store = DesktopCliCommand.makeWindowsUserPathStore(() => import("koffi"), subKey);
      expect(yield* Effect.promise(() => store.read())).toBe("");
      yield* Effect.promise(() => store.write("C:\\Alpha;%USERPROFILE%\\Beta"));
      expect(yield* Effect.promise(() => store.read())).toBe("C:\\Alpha;%USERPROFILE%\\Beta");
    }),
  );
  it.effect.skipIf(!hasPosixShell)(
    "in WSL-only mode installs t3 in the distro, where it follows the backend's runtime",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const linuxHome = yield* fs.makeTempDirectoryScoped();
        const aliasDir = `${linuxHome}/alias`;
        const distroPath = `${aliasDir}:${linuxHome}/.local/bin:/usr/bin:/bin`;
        const distroEnv = { HOME: linuxHome, PATH: distroPath, WSL_DISTRO_NAME: "Ubuntu" };
        for (const profile of [".profile", ".zprofile"]) {
          yield* fs.writeFileString(path.join(linuxHome, profile), "echo 'Welcome to Ubuntu'\n");
        }
        // Stands in for wsl.exe: the script runs in a real shell, and nothing else may be spawned.
        const real = yield* ChildProcessSpawner.ChildProcessSpawner;
        const wslArgs: Array<ReadonlyArray<unknown>> = [];
        const spawner = ChildProcessSpawner.make((command) => {
          const { command: file, args, options } = command as ChildProcess.StandardCommand;
          if (file !== "wsl.exe") return Effect.die(`spawned ${file}`);
          wslArgs.push(args);
          return real.spawn(
            ChildProcess.make("sh", ["-s"], { ...options, env: distroEnv, extendEnv: false }),
          );
        });
        const command = yield* commandIn({ home, platform: "win32", wslOnly: "Ubuntu" }, spawner);
        const installed = `${linuxHome}/.local/bin/libraos`;
        const earlierName = `${linuxHome}/.local/bin/lnext`;
        const runT3 = () =>
          NodeChildProcess.spawnSync(installed, ["--version"], {
            env: distroEnv,
            encoding: "utf8",
          });

        expect(yield* command.state).toEqual({
          supported: true,
          installedPath: null,
          onPath: false,
          launcherPath: null,
          wslDistro: "Ubuntu",
        });
        expect(yield* command.install).toMatchObject({ installedPath: installed, onPath: true });
        expect(wslArgs[0]).toEqual(["-d", "Ubuntu", "--exec", "sh", "-s"]);
        expect(runT3()).toMatchObject({ status: 127 });
        expect(yield* fs.readFileString(earlierName)).toBe(yield* fs.readFileString(installed));

        // A link to the launcher earlier on PATH is the launcher, not another t3.
        yield* fs.makeDirectory(aliasDir);
        yield* fs.symlink(installed, `${aliasDir}/libraos`);
        expect(yield* command.state).toMatchObject({ installedPath: installed, onPath: true });
        expect(yield* command.install).toMatchObject({ installedPath: installed, onPath: true });
        yield* fs.remove(aliasDir, { recursive: true });

        // Someone else's `libraos` stays, and the app names the command that runs its own.
        yield* fs.remove(earlierName);
        yield* fs.writeFileString(installed, "their libraos\n", { mode: 0o755 });
        expect(yield* command.install).toMatchObject({ installedPath: earlierName, onPath: true });
        expect(yield* fs.readFileString(installed)).toBe("their libraos\n");
        yield* command.uninstall;
        expect(yield* fs.readFileString(installed)).toBe("their libraos\n");
        yield* fs.writeFileString(earlierName, "their lnext\n", { mode: 0o755 });
        expect((yield* Effect.flip(command.install)).message).toContain(
          `Another command at ${installed}`,
        );
        yield* fs.remove(installed);
        yield* fs.remove(earlierName);
        yield* command.install;

        // Each app version stages a new runtime and prunes old ones; the backend moves `current`.
        const runtimes = path.join(linuxHome, ".agentd-desktop", "wsl-runtime");
        for (const id of ["sha256-old", "sha256-new"]) {
          yield* fs.makeDirectory(path.join(runtimes, id), { recursive: true });
          yield* fs.writeFileString(
            path.join(runtimes, id, "t3"),
            `#!/bin/sh\necho "$0 $* via $T3CODE_CLI_PATH"\n`,
            { mode: 0o755 },
          );
          yield* fs.remove(path.join(runtimes, "current")).pipe(Effect.ignore);
          yield* fs.symlink(id, path.join(runtimes, "current"));
        }
        yield* fs.remove(path.join(runtimes, "sha256-old"), { recursive: true });
        // Pruning spares a runtime only while a process names its real folder.
        expect(runT3().stdout).toBe(
          `${path.join(yield* fs.realPath(runtimes), "sha256-new", "t3")} --version via ${installed}\n`,
        );

        const theirs = path.join(linuxHome, "bin", "t3");
        yield* fs.makeDirectory(path.dirname(theirs), { recursive: true });
        yield* fs.writeFileString(theirs, "npm's t3\n");
        expect(yield* command.uninstall).toMatchObject({ installedPath: null, onPath: false });
        expect(yield* fs.exists(installed)).toBe(false);
        expect(yield* fs.exists(earlierName)).toBe(false);
        expect(yield* fs.readFileString(theirs)).toBe("npm's t3\n");
        // The launcher the Windows command uses is never written in WSL-only mode.
        expect(
          yield* fs.exists(path.join(home, ".agentd-desktop", "bin", "libraos-next.cmd")),
        ).toBe(false);
      }),
  );
  it.effect.skipIf(!hasPosixShell)(
    "in WSL-only mode keeps the Windows launcher when WSL is off or does not answer",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const home = yield* fs.makeTempDirectoryScoped();
        const launcher = path.join(home, ".agentd-desktop", "bin", "libraos-next.cmd");
        yield* fs.makeDirectory(path.dirname(launcher), { recursive: true });
        yield* fs.writeFileString(launcher, "");
        // A distro that fails to start prints nothing.
        const real = yield* ChildProcessSpawner.ChildProcessSpawner;
        const spawned: Array<string> = [];
        const spawner = ChildProcessSpawner.make((command) => {
          spawned.push((command as ChildProcess.StandardCommand).command);
          return real.spawn(ChildProcess.make("sh", ["-c", "exit 1"]));
        });

        const failing = yield* commandIn({ home, platform: "win32", wslOnly: "Ubuntu" }, spawner);
        expect(yield* failing.state).toEqual({
          supported: false,
          installedPath: null,
          onPath: false,
          launcherPath: launcher,
        });
        expect(spawned).toEqual(["wsl.exe"]);

        // With the local environment off the app runs remote-only and manages the Windows command.
        const remoteOnly = yield* commandIn(
          { home, platform: "win32", wslOnly: "Ubuntu", localEnvironmentEnabled: false },
          spawner,
        );
        expect(yield* remoteOnly.state).toMatchObject({ supported: true, launcherPath: launcher });
        expect(spawned).toEqual(["wsl.exe"]);
      }),
  );
});
