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
import {
  generatedWindowsShimTarget,
  posixLauncherScript,
  windowsLauncherScript,
} from "../cloud/pinnedRuntime.ts";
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

const LINK_NAMES = ["lnext", "libraos-next", "t3"];
const WINDOWS_LINK = '@echo off\r\n"%~dp0libraos.cmd" %*';

/** What the install writes on `platform`, as a test expects it. */
const expected = (platform: "linux" | "win32", runtimeDir: string, binDir: string) => {
  const windows = platform === "win32";
  return {
    older: `${runtimeDir}/versions/0.0.1/${windows ? "t3.exe" : "t3"}`,
    script: (target: string) =>
      windows ? `@echo off\r\n"${target}" %*` : posixLauncherScript(target),
    file: (name: string) => `${binDir}/${name}${windows ? ".cmd" : ""}`,
    /** The text of the entry itself, never of what it leads to. */
    linkText: Effect.fn(function* (file: string) {
      const fs = yield* FileSystem.FileSystem;
      return yield* windows ? fs.readFileString(file) : fs.readLink(file);
    }),
    link: windows ? WINDOWS_LINK : "libraos",
  };
};
const platforms = [{ platform: "linux" as const }, { platform: "win32" as const }];

it.layer(NodeServices.layer)("libraos install", (it) => {
  it.effect.each(
    platforms.flatMap(({ platform }) =>
      ["nothing", "a managed t3"].map((before) => ({ platform, before })),
    ),
  )("leaves one launcher and three links to it after $before on $platform", (input) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { runtimeDir, executable, link, provide } = yield* setup;
      const binDir = path.dirname(link);
      const on = expected(input.platform, runtimeDir, binDir);
      yield* fs.makeDirectory(binDir, { recursive: true });
      if (input.before === "a managed t3") {
        yield* fs.writeFileString(on.file("t3"), on.script(on.older));
      }
      const report = provide(
        Command.runWith(installCommand, { version: VERSION })([]).pipe(
          Effect.andThen(TestConsole.logLines),
          Effect.map((lines) => lines.join("\n")),
          Effect.provide(Layer.fresh(TestConsole.layer)),
          Effect.provideService(HostProcess.Platform, input.platform),
        ),
        { PATH: binDir },
      );
      const output = yield* report;
      assert.deepStrictEqual(
        (yield* fs.readDirectory(binDir)).toSorted(),
        ["libraos", ...LINK_NAMES].map((name) => path.basename(on.file(name))).toSorted(),
      );
      assert.equal(yield* fs.readFileString(on.file("libraos")), on.script(executable));
      for (const name of LINK_NAMES) assert.equal(yield* on.linkText(on.file(name)), on.link);
      // The calling shell may remember another libraos, so a new one is named in full.
      assert.include(output, `Run ${on.file("libraos")} to get started`);
      assert.notInclude(output, "Skipped");
      assert.notInclude(output, "T3 Code");
      assert.include(yield* report, "Run `libraos` to get started.");
    }),
  );

  it.effect.each(platforms)(
    "leaves a person's own names alone on $platform, whatever they run",
    ({ platform }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { root, runtimeDir, executable, link, provide } = yield* setup;
        const on = expected(platform, runtimeDir, path.dirname(link));
        yield* fs.makeDirectory(path.dirname(link), { recursive: true });
        const wrapper = path.join(root, "wrapper");
        yield* fs.writeFileString(wrapper, on.script(on.older));
        yield* fs.symlink(on.older, on.file("lnext"));
        yield* fs.writeFileString(on.file("libraos-next"), on.script(on.older));
        yield* fs.symlink(wrapper, on.file("t3"));

        const result = yield* provide(
          installCli().pipe(Effect.provideService(HostProcess.Platform, platform)),
        );
        assert.deepStrictEqual(skippedNames(result), LINK_NAMES);
        assert.equal(yield* fs.readLink(on.file("lnext")), on.older);
        assert.equal(yield* fs.readFileString(on.file("libraos-next")), on.script(on.older));
        assert.equal(yield* fs.readLink(on.file("t3")), wrapper);
        assert.equal(yield* fs.readFileString(wrapper), on.script(on.older));
        assert.isFalse(yield* fs.exists(on.older));
        assert.equal(yield* fs.readFileString(on.file("libraos")), on.script(executable));
      }),
  );

  it.effect.each(platforms)(
    "changes nothing on $platform when libraos is taken or cannot be recorded",
    ({ platform }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { root, runtimeDir, executable, link, provide } = yield* setup;
        const binDir = path.dirname(link);
        const on = expected(platform, runtimeDir, binDir);
        const libraos = on.file("libraos");
        yield* fs.makeDirectory(binDir, { recursive: true });
        // The desktop app's own t3 is no earlier standalone install.
        const desktop = on.script(path.join(root, ".t3", "bin", path.basename(on.file("t3"))));
        yield* fs.writeFileString(on.file("t3"), desktop);
        const refused = provide(
          installCli().pipe(Effect.provideService(HostProcess.Platform, platform)),
        ).pipe(
          Effect.flip,
          Effect.map((error) => error.message),
        );
        for (const contents of ["mine\n", `${on.script(on.older)}\nrem mine\n`]) {
          yield* fs.writeFileString(libraos, contents);
          const message = yield* refused;
          assert.include(message, `Another libraos is already at ${libraos}`);
          assert.include(message, "T3CODE_INSTALL_BIN_DIR");
          assert.include(message, executable);
          assert.notMatch(message, /remove/i);
          assert.equal(yield* fs.readFileString(libraos), contents);
        }
        // The install never writes libraos as a link, so even one into this home is a person's own.
        yield* fs.remove(libraos);
        yield* fs.symlink(on.older, libraos);
        assert.include(yield* refused, `Another libraos is already at ${libraos}`);
        assert.equal(yield* fs.readLink(libraos), on.older);

        yield* fs.remove(libraos);
        yield* fs.makeDirectory(path.join(runtimeDir, "launchers"));
        assert.include(yield* refused, "no command was changed");
        assert.deepStrictEqual(yield* fs.readDirectory(binDir), [path.basename(on.file("t3"))]);
        assert.equal(yield* fs.readFileString(on.file("t3")), desktop);
      }),
  );

  it.effect.each(platforms)(
    "keeps a managed t3 on $platform while libraos is taken, then moves to libraos",
    ({ platform }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { runtimeDir, executable, link, provide } = yield* setup;
        const binDir = path.dirname(link);
        const on = expected(platform, runtimeDir, binDir);
        const [libraos, t3] = [on.file("libraos"), on.file("t3")];
        yield* fs.makeDirectory(binDir, { recursive: true });
        yield* fs.writeFileString(t3, on.script(on.older));
        yield* fs.writeFileString(libraos, "mine\n", { mode: 0o755 });
        const report = provide(
          Command.runWith(installCommand, { version: VERSION })([]).pipe(
            Effect.andThen(TestConsole.logLines),
            Effect.map((lines) => lines.join("\n")),
            Effect.provide(Layer.fresh(TestConsole.layer)),
            Effect.provideService(HostProcess.Platform, platform),
          ),
          { PATH: binDir },
        );
        const output = yield* report;
        assert.include(
          output,
          `The libraos at ${libraos} belongs to something else, so this install's command stays t3, at ${t3}.`,
        );
        assert.include(output, "Run `t3` to get started.");
        assert.equal(yield* fs.readFileString(libraos), "mine\n");
        assert.equal(yield* fs.readFileString(t3), on.script(executable));
        assert.lengthOf(yield* fs.readDirectory(binDir), 2);

        yield* fs.remove(libraos);
        assert.notInclude(yield* report, "belongs to something else");
        assert.equal(yield* fs.readFileString(libraos), on.script(executable));
        for (const name of LINK_NAMES) assert.equal(yield* on.linkText(on.file(name)), on.link);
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
      // Another libraos earlier on PATH still runs first, so `libraos` would not run this one.
      const binDir = path.join(root, "bin");
      const otherBin = path.join(root, "other-bin");
      yield* fs.makeDirectory(otherBin);
      yield* fs.writeFileString(path.join(otherBin, "libraos"), "", { mode: 0o755 });
      const installIn = (cwd: string, PATH: string) =>
        provide(installCli().pipe(Effect.provideService(HostProcess.WorkingDirectory, cwd)), {
          PATH,
        });
      const assertShadowed = (result: Effect.Success<ReturnType<typeof installCli>>) => {
        assert.isFalse(result.onPath);
        assert.equal(result.shadowedBy, path.join(otherBin, "libraos"));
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
      yield* fs.remove(path.join(otherBin, "libraos"));
      yield* fs.makeDirectory(path.join(otherBin, "libraos"));
      const directory = yield* provide(installCli(), {
        PATH: `${otherBin}:${path.join(root, "bin")}`,
      });
      assert.isTrue(directory.onPath);
      assert.isUndefined(directory.shadowedBy);
      const recorded = yield* fs.readFileString(path.join(runtimeDir, "launchers"));
      const realBin = yield* fs.realPath(path.join(root, "bin"));
      assert.equal(recorded, `${realBin}/libraos\n`);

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
      const launcher = path.join(binDir, "libraos");
      const raced = "#!/bin/sh\necho raced\n";
      const race = (to: string) => fs.writeFileString(to, raced);
      const racing = installCli().pipe(
        Effect.provideService(FileSystem.FileSystem, {
          ...fs,
          link: (from, to) => race(to).pipe(Effect.andThen(fs.link(from, to))),
          symlink: (from, to) => race(to).pipe(Effect.andThen(fs.symlink(from, to))),
        }),
      );
      yield* fs.remove(link);
      assert.deepStrictEqual(skippedNames(yield* provide(racing)), ["t3"]);
      assert.equal(yield* fs.readFileString(link), raced);
      yield* fs.remove(launcher);
      assert.include((yield* provide(racing).pipe(Effect.flip)).message, "Could not write");
      assert.equal(yield* fs.readFileString(launcher), raced);
      yield* fs.remove(launcher);
      yield* fs.remove(link);

      // Windows writes a libraos.cmd: only over its own, and only for paths cmd can run.
      const shim = path.join(root, "bin", "t3.cmd");
      const windows = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        provide(effect.pipe(Effect.provideService(HostProcess.Platform, "win32")));
      const desktopShim =
        '@echo off\r\nrem Written by T3 Code\r\n"C:\\T3 Code\\T3 Code.exe" "x" %*\r\n';
      yield* fs.writeFileString(shim, desktopShim);
      assert.deepStrictEqual(skippedNames(yield* windows(installCli())), ["t3"]);
      const managed = path.join(root, "bin", "libraos.cmd");
      assert.equal(yield* fs.readFileString(managed), `@echo off\r\n"${executable}" %*`);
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
      assert.equal(yield* fs.readFileString(shim), WINDOWS_LINK);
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
      assert.equal(yield* fs.readFileString(shim), WINDOWS_LINK);
      // A junction to binDir on PATH is still this install; another t3 still shadows it.
      const binJunction = path.join(root, "bin-junction");
      yield* fs.symlink(path.join(root, "bin"), binJunction);
      const otherWinBin = path.join(root, "other-win-bin");
      yield* fs.makeDirectory(otherWinBin);
      yield* fs.writeFileString(path.join(otherWinBin, "libraos.exe"), "");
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
              target === path.join(binJunction, "libraos.cmd")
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
      assert.equal(shadowedWin.shadowedBy, path.join(otherWinBin, "libraos.exe"));
      // A higher-precedence libraos.exe in binDir (direct or junctioned) still shadows libraos.cmd.
      const directBinDir = path.join(root, "bin");
      const sameDirExe = path.join(directBinDir, "libraos.exe");
      yield* fs.writeFileString(sameDirExe, "");
      for (const candidateDir of [binJunction, directBinDir]) {
        const shadowedSameDir = yield* windowsOnPath(`${candidateDir};${otherWinBin}`);
        assert.isFalse(shadowedSameDir.onPath);
        assert.equal(shadowedSameDir.shadowedBy, path.join(candidateDir, "libraos.exe"));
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
      // regression: #748 cmd.exe expands `%` and reads the file in the console's code page. Each
      // install must also know the text of the one before it as its own.
      yield* fs.remove(shim);
      for (const version of ["100%", "é中 50%", "0.0.1"]) {
        const versionExecutable = path.join(runtimeDir, "versions", version, "t3");
        const installed = yield* windows(
          installCli().pipe(Effect.provideService(HostProcess.ExecutablePath, versionExecutable)),
        );
        assert.deepStrictEqual(installed.skipped, []);
        const written = yield* fs.readFileString(managed);
        assert.equal(written, windowsLauncherScript(versionExecutable));
        assert.equal(generatedWindowsShimTarget(written), versionExecutable);
        assert.include(written, `${versionExecutable.replaceAll("%", "%%")}"`);
        // Only a path outside ASCII pays for the code page switch.
        assert.equal(written.includes("65001"), version.startsWith("é"));
      }
      // An edited one is a person's own.
      const editedShim = `${windowsLauncherScript(path.join(runtimeDir, "versions/é/t3.exe"))} --flag`;
      yield* fs.writeFileString(managed, editedShim);
      assert.include(
        (yield* windows(installCli()).pipe(Effect.flip)).message,
        "no command was changed",
      );
      assert.equal(yield* fs.readFileString(managed), editedShim);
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
      const all = ["libraos", ...LINK_NAMES].map((name) => path.join(path.dirname(link), name));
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
