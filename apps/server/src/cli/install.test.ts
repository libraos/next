import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Command from "effect/cli/Command";
import * as TestClock from "effect/testing/TestClock";
import * as TestConsole from "effect/testing/TestConsole";

import packageJson from "../../package.json" with { type: "json" };
import { posixLauncherScript } from "../cloud/pinnedRuntime.ts";
import { installCli, installCommand, offerCliInstall } from "./install.ts";

const VERSION = packageJson.version;

const skippedNames = (result: Effect.Success<ReturnType<typeof installCli>>) =>
  result.skipped.map(({ command }) => command);

/** A standalone runtime in a temp T3 home, started by the npm launcher from an npx cache. */
const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-install-" });
  const runtimeDir = path.join(root, ".t3/runtime");
  const executable = path.join(runtimeDir, "versions", VERSION, "t3");
  yield* fs.makeDirectory(path.dirname(executable), { recursive: true });
  yield* fs.writeFileString(executable, "");
  const npmPackage = path.join(root, ".npm/_npx/abc/node_modules/t3");
  yield* fs.makeDirectory(path.join(npmPackage, "bin"), { recursive: true });
  yield* fs.writeFileString(
    path.join(npmPackage, "package.json"),
    JSON.stringify({ name: "t3", version: VERSION }),
  );
  const binDir = path.join(root, "bin");
  const provide = <A, E, R>(effect: Effect.Effect<A, E, R>, env: NodeJS.ProcessEnv = {}) =>
    effect.pipe(
      Effect.provideService(HostProcess.Platform, "linux"),
      Effect.provideService(HostProcess.HomeDirectory, root),
      Effect.provideService(HostProcess.IsExecutable, true),
      Effect.provideService(HostProcess.ExecutablePath, executable),
      Effect.provideService(HostProcess.Environment, {
        PATH: "/usr/bin",
        SHELL: "/bin/zsh",
        T3CODE_INSTALL_BIN_DIR: binDir,
        T3CODE_NPM_LAUNCHER_PATH: path.join(npmPackage, "bin/t3.mjs"),
        ...env,
      }),
    );
  return { root, npmPackage, runtimeDir, executable, link: path.join(binDir, "t3"), provide };
});

it.layer(NodeServices.layer)("lnext install", (it) => {
  it.effect("adds every name beside an existing t3 and names the ones it skips", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { runtimeDir, executable, link, provide } = yield* setup;
      const binDir = path.dirname(link);
      const lnext = path.join(binDir, "lnext");
      const longName = path.join(binDir, "libraos-next");
      yield* fs.makeDirectory(binDir, { recursive: true });
      yield* fs.writeFileString(
        link,
        posixLauncherScript(path.join(runtimeDir, "versions/0.0.1/t3")),
      );
      const upgraded = yield* provide(installCli(), { PATH: binDir });
      assert.equal(upgraded.command, "lnext");
      assert.deepStrictEqual(upgraded.skipped, []);
      for (const launcher of [lnext, longName, link]) {
        assert.equal(yield* fs.readFileString(launcher), posixLauncherScript(executable));
      }

      yield* fs.writeFileString(lnext, "#!/bin/sh\necho mine\n");
      yield* fs.remove(longName);
      const output = yield* provide(
        Command.runWith(installCommand, { version: VERSION })([]).pipe(
          Effect.andThen(TestConsole.logLines),
          Effect.map((lines) => lines.join("\n")),
          Effect.provide(Layer.fresh(TestConsole.layer)),
        ),
        { PATH: binDir },
      );
      assert.include(output, `another lnext is already at ${lnext}`);
      assert.include(output, "Run `libraos-next` to get started.");
      assert.notInclude(output, "T3 Code");
      assert.equal(yield* fs.readFileString(lnext), "#!/bin/sh\necho mine\n");
      assert.equal(yield* fs.readFileString(longName), posixLauncherScript(executable));

      for (const launcher of [longName, link]) yield* fs.writeFileString(launcher, "mine\n");
      const error = yield* provide(installCli()).pipe(Effect.flip);
      assert.include(error.message, [lnext, longName, link].join(", "));
    }),
  );

  it.effect.each([{ platform: "linux" as const }, { platform: "win32" as const }])(
    "never writes through or replaces a person's own link or unrecorded command on $platform",
    ({ platform }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { runtimeDir, executable, link, provide } = yield* setup;
        const windows = platform === "win32";
        const older = path.join(runtimeDir, "versions/0.0.1", windows ? "t3.exe" : "t3");
        const generated = (target: string) =>
          windows ? `@echo off\r\n"${target}" %*` : posixLauncherScript(target);
        const file = (name: string) =>
          path.join(path.dirname(link), windows ? `${name}.cmd` : name);
        const elsewhere = path.join(path.dirname(link), "elsewhere");
        yield* fs.makeDirectory(path.dirname(link), { recursive: true });
        yield* fs.makeDirectory(path.dirname(older), { recursive: true });
        yield* fs.writeFileString(older, "runtime");
        yield* fs.writeFileString(elsewhere, generated(older));
        const linkTarget = windows ? elsewhere : older;
        yield* fs.symlink(linkTarget, file("lnext"));
        yield* fs.writeFileString(file("libraos-next"), generated(older));

        const result = yield* provide(
          installCli().pipe(Effect.provideService(HostProcess.Platform, platform)),
        );
        assert.deepStrictEqual(skippedNames(result), ["lnext", "libraos-next"]);
        assert.equal(yield* fs.readLink(file("lnext")), linkTarget);
        assert.equal(yield* fs.readFileString(elsewhere), generated(older));
        assert.equal(yield* fs.readFileString(older), "runtime");
        assert.equal(yield* fs.readFileString(file("libraos-next")), generated(older));
        assert.equal(yield* fs.readFileString(file("t3")), generated(executable));
      }).pipe(Effect.scoped),
  );

  it.effect("says what it set up when it stops partway, and writes no name it cannot record", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { runtimeDir, link, provide } = yield* setup;
      const file = (name: string) => path.join(path.dirname(link), name);
      const record = path.join(runtimeDir, "launchers");
      yield* fs.makeDirectory(record);
      const unrecorded = yield* provide(installCli()).pipe(Effect.flip);
      assert.include(unrecorded.message, "No command was changed.");
      assert.include(unrecorded.message, "run this again");
      for (const name of ["lnext", "libraos-next", "t3"]) {
        assert.isFalse(yield* fs.exists(file(name)), name);
      }

      yield* fs.remove(record);
      yield* fs.writeFileString(file("t3"), "mine\n");
      const partial = yield* provide(
        installCli().pipe(
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            link: (from, to) =>
              fs.link(to.endsWith("libraos-next") ? path.join(runtimeDir, "missing") : from, to),
          }),
        ),
      ).pipe(Effect.flip);
      assert.include(partial.message, `Could not write ${file("libraos-next")}`);
      assert.include(partial.message, `Set up: ${file("lnext")}.`);
      assert.include(partial.message, `Skipped, in use by another command: ${file("t3")}.`);
      const retried = yield* provide(installCli());
      assert.deepStrictEqual(skippedNames(retried), ["t3"]);
      assert.isTrue(yield* fs.exists(file("libraos-next")));
    }),
  );

  it.effect("installs the running runtime, records it, and never replaces another t3", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, runtimeDir, executable, link, provide } = yield* setup;

      const older = path.join(runtimeDir, "versions/0.0.1/t3");
      yield* fs.makeDirectory(path.dirname(link), { recursive: true });
      yield* fs.symlink(older, link);
      const installed = yield* provide(installCli());
      assert.equal(yield* fs.readFileString(link), posixLauncherScript(executable));
      assert.isFalse(installed.onPath);
      assert.include(installed.pathCommand, "$HOME/bin");

      // A link written through a symlinked T3 home is still ours.
      const alias = path.join(root, "alias");
      yield* fs.symlink(path.join(root, ".t3"), alias);
      yield* fs.remove(link);
      yield* fs.symlink(path.join(alias, "runtime/versions", VERSION, "t3"), link);
      const onPath = yield* provide(installCli(), { PATH: `/usr/bin:${path.join(root, "bin")}/` });
      assert.isTrue(onPath.onPath);
      // Another lnext earlier on PATH still runs first, so `lnext` would not run this one.
      const binDir = path.join(root, "bin");
      const otherBin = path.join(root, "other-bin");
      yield* fs.makeDirectory(otherBin);
      yield* fs.writeFileString(path.join(otherBin, "lnext"), "", { mode: 0o755 });
      const installIn = (cwd: string, PATH: string) =>
        provide(installCli().pipe(Effect.provideService(HostProcess.WorkingDirectory, cwd)), {
          PATH,
        });
      const assertShadowed = (result: Effect.Success<ReturnType<typeof installCli>>) => {
        assert.isFalse(result.onPath);
        assert.equal(result.shadowedBy, path.join(otherBin, "lnext"));
        assert.isUndefined(result.pathCommand);
      };
      assertShadowed(yield* provide(installCli(), { PATH: `${otherBin}:${binDir}` }));
      // Relative and empty entries resolve against the working directory.
      assertShadowed(yield* installIn(root, `other-bin:${binDir}`));
      assertShadowed(yield* installIn(otherBin, `:${binDir}`));
      // An empty PATH is not the working directory.
      const offPath = yield* installIn(otherBin, "");
      assert.isUndefined(offPath.shadowedBy);
      assert.isDefined(offPath.pathCommand);
      // A symlink to binDir, or a relative entry to it that wins first, is this install.
      yield* fs.remove(alias);
      yield* fs.symlink(binDir, alias);
      for (const pathEnv of [`${alias}:${otherBin}`, `bin:other-bin:${binDir}`]) {
        const installedOnPath = yield* installIn(root, pathEnv);
        assert.isTrue(installedOnPath.onPath);
        assert.isUndefined(installedOnPath.shadowedBy);
      }
      yield* fs.remove(alias);
      yield* fs.remove(path.join(otherBin, "lnext"));
      yield* fs.makeDirectory(path.join(otherBin, "lnext"));
      const directory = yield* provide(installCli(), {
        PATH: `${otherBin}:${path.join(root, "bin")}`,
      });
      assert.isTrue(directory.onPath);
      assert.isUndefined(directory.shadowedBy);
      const recorded = yield* fs.readFileString(path.join(runtimeDir, "launchers"));
      const realBin = yield* fs.realPath(path.join(root, "bin"));
      assert.equal(
        recorded,
        ["lnext", "libraos-next", "t3"].map((name) => `\n${realBin}/${name}\n`).join(""),
      );

      yield* fs.remove(link);
      yield* fs.writeFileString(link, "#!/bin/sh\n");
      assert.deepStrictEqual(skippedNames(yield* provide(installCli())), ["t3"]);
      assert.equal(yield* fs.readFileString(link), "#!/bin/sh\n");

      // Only `<version>/t3` is ours, not another program inside a version.
      yield* fs.remove(link);
      yield* fs.symlink(path.join(runtimeDir, "versions/0.0.1/node"), link);
      assert.deepStrictEqual(skippedNames(yield* provide(installCli())), ["t3"]);
      // This home's desktop launcher is replaced, as install.sh does.
      yield* fs.remove(link);
      yield* fs.symlink(path.join(root, ".t3/bin/t3"), link);
      yield* provide(installCli());
      assert.equal(yield* fs.readFileString(link), posixLauncherScript(executable));

      // A script an earlier install wrote is ours too.
      yield* fs.writeFileString(link, posixLauncherScript(older));
      yield* provide(installCli());
      assert.equal(yield* fs.readFileString(link), posixLauncherScript(executable));

      // install.sh can have written the script through a symlinked T3CODE_HOME.
      yield* fs.makeDirectory(path.dirname(older));
      yield* fs.writeFileString(older, "", { mode: 0o755 });
      yield* fs.symlink(path.join(root, ".t3"), alias);
      yield* fs.writeFileString(
        link,
        posixLauncherScript(path.join(alias, "runtime/versions/0.0.1/t3")),
      );
      yield* provide(installCli());
      assert.equal(yield* fs.readFileString(link), posixLauncherScript(executable));

      // An empty spot is created exclusively: a file that appears first is kept.
      yield* fs.remove(link);
      const racing = installCli().pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          link: (from, to) =>
            fs
              .writeFileString(to, "#!/bin/sh\necho raced\n")
              .pipe(Effect.andThen(fs.link(from, to))),
        }),
      );
      assert.include((yield* provide(racing).pipe(Effect.flip)).message, "Could not write");
      assert.equal(yield* fs.readFileString(link), "#!/bin/sh\necho raced\n");
      yield* fs.remove(link);

      // Windows writes a t3.cmd: only over its own, and only for paths cmd can run.
      const shim = path.join(root, "bin", "t3.cmd");
      const windows = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        provide(effect.pipe(Effect.provideService(HostProcess.Platform, "win32")));
      const desktopShim =
        '@echo off\r\nrem Written by T3 Code\r\n"C:\\T3 Code\\T3 Code.exe" "x" %*\r\n';
      yield* fs.writeFileString(shim, desktopShim);
      assert.deepStrictEqual(skippedNames(yield* windows(installCli())), ["t3"]);
      for (const name of ["lnext.cmd", "libraos-next.cmd"]) {
        assert.equal(
          yield* fs.readFileString(path.join(root, "bin", name)),
          `@echo off\r\n"${executable}" %*`,
        );
      }
      assert.equal(yield* fs.readFileString(shim), desktopShim);
      // A user's wrapper that also runs a managed t3.exe is still theirs.
      const wrapper = `@echo off\r\nset FOO=1\r\n"${path.join(runtimeDir, "versions/0.0.1/t3.exe")}" %*`;
      yield* fs.writeFileString(shim, wrapper);
      assert.deepStrictEqual(skippedNames(yield* windows(installCli())), ["t3"]);
      assert.equal(yield* fs.readFileString(shim), wrapper);
      // A dangling symlink is not free; writing through it would land outside the bin folder.
      const elsewhere = path.join(root, "elsewhere.cmd");
      yield* fs.remove(shim);
      yield* fs.symlink(elsewhere, shim);
      assert.deepStrictEqual(skippedNames(yield* windows(installCli())), ["t3"]);
      assert.isFalse(yield* fs.exists(elsewhere));
      yield* fs.remove(shim);
      yield* fs.writeFileString(
        shim,
        `@echo off\r\n"${path.join(runtimeDir, "versions/0.0.1/t3.exe")}" %*`,
      );
      const windowsInstalled = yield* windows(installCli());
      assert.equal(yield* fs.readFileString(shim), `@echo off\r\n"${executable}" %*`);
      // A PowerShell command for this window; the saved PATH is left to the user.
      assert.equal(windowsInstalled.pathCommand, `$env:Path += ';${path.join(root, "bin")}'`);
      // A shim written through a junctioned T3 home is still ours.
      const olderExe = path.join(runtimeDir, "versions/0.0.1/t3.exe");
      yield* fs.writeFileString(olderExe, "");
      const junction = path.join(root, "junction");
      yield* fs.symlink(path.join(root, ".t3"), junction);
      yield* fs.writeFileString(
        shim,
        `@echo off\r\n"${path.join(junction, "runtime/versions/0.0.1/t3.exe")}" %*`,
      );
      yield* windows(installCli());
      assert.equal(yield* fs.readFileString(shim), `@echo off\r\n"${executable}" %*`);
      // A junction to binDir on PATH is still this install; another t3 still shadows it.
      const binJunction = path.join(root, "bin-junction");
      yield* fs.symlink(path.join(root, "bin"), binJunction);
      const otherWinBin = path.join(root, "other-win-bin");
      yield* fs.makeDirectory(otherWinBin);
      yield* fs.writeFileString(path.join(otherWinBin, "lnext.exe"), "");
      const windowsOnPath = (PATH: string) =>
        provide(installCli().pipe(Effect.provideService(HostProcess.Platform, "win32")), { PATH });
      const viaJunction = yield* windowsOnPath(`${binJunction};${otherWinBin}`);
      assert.isTrue(viaJunction.onPath);
      assert.isUndefined(viaJunction.shadowedBy);
      const viaJunctionCased = yield* provide(
        installCli().pipe(
          Effect.provideService(HostProcess.Platform, "win32"),
          Effect.provideService(FileSystem.FileSystem, {
            ...fs,
            realPath: (target) =>
              target === path.join(binJunction, "lnext.cmd")
                ? fs.realPath(target).pipe(Effect.map((real) => real.toUpperCase()))
                : fs.realPath(target),
          }),
        ),
        { PATH: `${binJunction};${otherWinBin}` },
      );
      assert.isTrue(viaJunctionCased.onPath);
      assert.isUndefined(viaJunctionCased.shadowedBy);
      const shadowedWin = yield* windowsOnPath(`${otherWinBin};${binJunction}`);
      assert.isFalse(shadowedWin.onPath);
      assert.equal(shadowedWin.shadowedBy, path.join(otherWinBin, "lnext.exe"));
      // A higher-precedence lnext.exe in binDir (direct or junctioned) still shadows lnext.cmd.
      const directBinDir = path.join(root, "bin");
      const sameDirExe = path.join(directBinDir, "lnext.exe");
      yield* fs.writeFileString(sameDirExe, "");
      for (const candidateDir of [binJunction, directBinDir]) {
        const shadowedSameDir = yield* windowsOnPath(`${candidateDir};${otherWinBin}`);
        assert.isFalse(shadowedSameDir.onPath);
        assert.equal(shadowedSameDir.shadowedBy, path.join(candidateDir, "lnext.exe"));
        const cmdFirst = yield* provide(
          installCli().pipe(Effect.provideService(HostProcess.Platform, "win32")),
          { PATH: `${candidateDir};${otherWinBin}`, PATHEXT: ".CMD;.EXE" },
        );
        assert.isTrue(cmdFirst.onPath);
        assert.isUndefined(cmdFirst.shadowedBy);
      }
      yield* fs.remove(sameDirExe);
      const directNoExe = yield* windowsOnPath(`${directBinDir};${otherWinBin}`);
      assert.isTrue(directNoExe.onPath);
      assert.isUndefined(directNoExe.shadowedBy);
      const unrunnable = yield* windows(
        installCli().pipe(
          Effect.provideService(
            HostProcess.ExecutablePath,
            path.join(runtimeDir, "versions/100%/t3"),
          ),
        ),
      ).pipe(Effect.flip);
      assert.include(unrunnable.message, "has % or non-ASCII characters");
    }),
  );

  it.effect(
    "recognizes pruned and desktop launchers through a symlinked home, not traversals",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { root, runtimeDir, executable, link, provide } = yield* setup;
        const alias = path.join(root, "alias");
        const binDir = path.dirname(link);
        const pruned = path.join(alias, "runtime/versions/0.0.1/t3");
        const desktop = path.join(alias, "bin/t3");
        const outside = path.join(root, "outside");
        yield* fs.symlink(path.join(root, ".t3"), alias);
        yield* fs.makeDirectory(binDir, { recursive: true });
        yield* fs.makeDirectory(path.join(outside, "d0/d1/d2"), { recursive: true });
        yield* fs.makeDirectory(path.join(outside, "bin"));
        yield* fs.writeFileString(path.join(outside, "t3"), "", { mode: 0o755 });
        yield* fs.writeFileString(path.join(outside, "bin/t3"), "", { mode: 0o755 });
        yield* fs.symlink(path.join(outside, "d0/d1/d2"), path.join(runtimeDir, "versions/evil"));
        yield* fs.makeDirectory(path.join(runtimeDir, "versions/0.0.1\\tools"));
        yield* fs.writeFileString(path.join(runtimeDir, "versions/0.0.1\\tools/t3"), "", {
          mode: 0o755,
        });

        const replaced = <E>(write: Effect.Effect<void, E>) =>
          Effect.gen(function* () {
            yield* fs.remove(link, { force: true });
            yield* write;
            yield* provide(installCli());
            assert.equal(yield* fs.readFileString(link), posixLauncherScript(executable));
          });
        yield* replaced(fs.writeFileString(link, posixLauncherScript(pruned)));
        yield* replaced(fs.symlink(path.relative(binDir, pruned), link));
        yield* replaced(fs.symlink(desktop, link));
        // install.sh writes `/cwd/./home/...` for a relative T3CODE_HOME.
        yield* replaced(
          fs.writeFileString(
            link,
            posixLauncherScript(`${root}/./.t3/runtime/versions/${VERSION}/t3`),
          ),
        );
        yield* replaced(
          fs.writeFileString(
            link,
            posixLauncherScript(`${root}/bin/../.t3/runtime/versions/${VERSION}/t3`),
          ),
        );
        yield* replaced(fs.symlink(`../alias/runtime/./versions/${VERSION}/t3`, link));

        const rejected = [
          // `..` after a symlinked directory leaves it in the kernel's walk, not the lexical one.
          `${alias}/runtime/versions/evil/../0.0.1/t3`,
          `${alias}/runtime/versions/evil/../${VERSION}/t3`,
          `${alias}/runtime/versions/evil/../../../bin/t3`,
          `${alias}/runtime/versions/missing/../0.0.1/t3`,
          // On POSIX this is one literal filename in binDir, not a path up to the runtime.
          "..\\.t3\\runtime\\versions\\0.0.1\\t3",
          "../alias/runtime/versions/0.0.1\\t3",
          // A backslash inside the version directory, followed by a real separator.
          "../alias/runtime/versions/0.0.1\\tools/t3",
          path.join(outside, "t3"),
        ];
        for (const bad of rejected) {
          yield* fs.remove(link, { force: true });
          yield* fs.symlink(bad, link);
          assert.deepStrictEqual(skippedNames(yield* provide(installCli())), ["t3"], bad);
        }

        // A desktop launcher that is itself a link to a foreign binary is not ours.
        yield* fs.makeDirectory(path.join(root, ".t3/bin"));
        yield* fs.symlink(path.join(outside, "t3"), path.join(root, ".t3/bin/t3"));
        yield* fs.remove(link);
        yield* fs.symlink(desktop, link);
        assert.deepStrictEqual(skippedNames(yield* provide(installCli())), ["t3"]);
      }),
  );

  it.effect("asks npx users without a t3 command once per minor release and installs on yes", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, npmPackage, runtimeDir, executable, link, provide } = yield* setup;
      let asked = 0;
      const offer = (
        answer: boolean | undefined | Effect.Effect<boolean>,
        options: {
          readonly args?: ReadonlyArray<string>;
          readonly env?: NodeJS.ProcessEnv;
          readonly interactive?: boolean;
          readonly foreground?: boolean;
        } = {},
      ) =>
        provide(
          offerCliInstall({
            args: options.args ?? ["connect"],
            interactive: options.interactive ?? true,
            foreground: Effect.succeed(options.foreground ?? true),
            confirm: Effect.andThen(
              Effect.sync(() => (asked += 1)),
              Effect.isEffect(answer) ? answer : Effect.succeed(answer),
            ),
          }),
          options.env,
        );

      // Scripts, CI, sudo, dumb terminals, background jobs, and help never ask.
      yield* offer(false, { interactive: false });
      yield* offer(false, { env: { CI: "true" } });
      yield* offer(false, { env: { SUDO_USER: "theo" } });
      yield* offer(false, { env: { TERM: "dumb" } });
      yield* offer(false, { env: { npm_config_yes: "true" } });
      yield* offer(false, { args: ["--completions", "zsh"] });
      yield* offer(false, { foreground: false });
      yield* offer(false, { args: ["connect", "--help"] });
      yield* offer(false, { args: ["--log-level", "debug", "install"] });
      yield* offer(false, { args: ["status", "--json"] });
      yield* offer(false, { args: ["up", "--yes"] });
      yield* offer(false, { args: ["status", "--json=true"] });
      yield* offer(false, { args: ["auth", "session", "issue", "--token-only"] });
      const globalBin = path.join(root, "global-bin");
      yield* fs.makeDirectory(globalBin);
      yield* fs.writeFileString(path.join(globalBin, "t3"), "");
      yield* fs.chmod(path.join(globalBin, "t3"), 0o755);
      yield* offer(false, { env: { PATH: globalBin } });
      assert.equal(asked, 0);
      assert.isFalse(yield* fs.exists(link));

      // A directory or non-executable file named `t3` on PATH is not an installed t3.
      const dirBin = path.join(root, "dir-bin");
      yield* fs.makeDirectory(path.join(dirBin, "t3"), { recursive: true });
      const nonExecBin = path.join(root, "non-exec-bin");
      yield* fs.makeDirectory(nonExecBin);
      yield* fs.writeFileString(path.join(nonExecBin, "t3"), "");
      assert.isFalse(yield* offer(undefined, { env: { PATH: dirBin } }));
      assert.equal(asked, 1);
      assert.isFalse(yield* offer(undefined, { env: { PATH: nonExecBin } }));
      assert.equal(asked, 2);
      asked = 0;

      // A runner's own .bin on PATH, even found through a bare launcher record, is not an installed t3.
      const npxBin = path.join(npmPackage, "../.bin");
      const pnpmBin = path.join(root, ".cache/pnpm/dlx/abc/node_modules/.bin");
      for (const bin of [npxBin, pnpmBin]) {
        yield* fs.makeDirectory(bin, { recursive: true });
        yield* fs.writeFileString(path.join(bin, "t3"), "");
        yield* fs.chmod(path.join(bin, "t3"), 0o755);
      }
      yield* fs.writeFileString(path.join(runtimeDir, "launchers"), "t3\n");
      assert.isFalse(yield* offer(undefined, { env: { PATH: `${npxBin}:${pnpmBin}` } }));
      assert.equal(asked, 1);
      assert.isFalse(yield* fs.exists(path.join(runtimeDir, "install-prompt-declined")));
      asked = 0;

      // `service install` is not `t3 install`; it still leaves the command unlinked.
      yield* offer(false, { args: ["service", "install"] });
      assert.equal(asked, 1);
      yield* offer(false);
      assert.equal(asked, 1);
      assert.isFalse(yield* fs.exists(link));

      yield* fs.writeFileString(path.join(runtimeDir, "install-prompt-declined"), "0.0\n");
      yield* offer(true);
      assert.equal(asked, 2);
      assert.equal(yield* fs.readFileString(link), posixLauncherScript(executable));

      yield* fs.remove(path.join(runtimeDir, "install-prompt-declined"));
      yield* offer(true);
      assert.equal(asked, 2);

      // A yes that cannot install, and no answer at all, also wait for the next minor release.
      const declined = path.join(runtimeDir, "install-prompt-declined");
      yield* fs.remove(link);
      yield* fs.remove(path.join(runtimeDir, "launchers"));
      const all = ["lnext", "libraos-next", "t3"].map((name) =>
        path.join(path.dirname(link), name),
      );
      for (const launcher of all) yield* fs.writeFileString(launcher, "#!/bin/sh\necho mine\n");
      asked = 0;
      assert.isTrue(yield* offer(true));
      assert.equal(yield* fs.readFileString(link), "#!/bin/sh\necho mine\n");
      assert.equal(
        (yield* fs.readFileString(declined)).trim(),
        VERSION.split(".").slice(0, 2).join("."),
      );
      yield* offer(true);
      assert.equal(asked, 1);

      yield* fs.remove(declined);
      for (const launcher of all) yield* fs.remove(launcher);
      const waiting = yield* Deferred.make<void>();
      const unanswered = yield* offer(
        Effect.andThen(Deferred.succeed(waiting, undefined), Effect.never),
      ).pipe(Effect.forkChild);
      yield* Deferred.await(waiting);
      yield* TestClock.adjust("30 seconds");
      assert.isTrue(yield* Fiber.join(unanswered));
      assert.isTrue(yield* fs.exists(declined));
      assert.isFalse(yield* fs.exists(link));
    }),
  );
});
