// oxlint-disable effecttsgo/node-builtin-import -- Drives the real shell installer against a local release fixture.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { windowsLauncherScript } from "../apps/server/src/cloud/pinnedRuntime.ts";

/** The launcher install.sh, `libraos install`, and `libraos update` write; exec by absolute path. */
const launcherScript = (executable: string) =>
  `#!/bin/sh\nexec '${executable.replaceAll("'", "'\\''")}' "$@"\n`;

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("installer release source", () => {
  it.each([
    [
      { T3CODE_RELEASE_BASE_URL: "" },
      "this build has no release source; set T3CODE_RELEASE_BASE_URL to a release mirror",
    ],
    [{ T3CODE_VERSION: "" }, "set T3CODE_VERSION to the exact version to install"],
  ])("refuses without a mirror and an exact version: %o", async (env, message) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-install-source-"));
    try {
      const home = NodePath.join(root, "home");
      const binDir = NodePath.join(root, "bin");
      const result = await installOver({ script: "install.sh", home, binDir, env });
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(message);
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});

/** Runs an installer for a version that is already unpacked, so only the command step runs. */
async function installOver(input: {
  readonly script: "install.sh" | "install.ps1";
  readonly home: string;
  readonly binDir: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
}) {
  const target = NodePath.join(input.home, "runtime", "versions", "1.2.3");
  await NodeFSP.mkdir(target, { recursive: true });
  await NodeFSP.writeFile(NodePath.join(target, ".install-complete"), "1.2.3\n");
  const binary = input.script === "install.sh" ? "t3" : "t3.exe";
  await NodeFSP.writeFile(
    NodePath.join(target, binary),
    input.script === "install.sh" ? '#!/bin/sh\necho "runtime 1.2.3 $*"\n' : "",
    { mode: 0o755 },
  );
  const installer = NodePath.resolve(import.meta.dirname, input.script);
  const [command, args] =
    input.script === "install.sh"
      ? ["sh", [installer]]
      : ["powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", installer]];
  const result = NodeChildProcess.spawnSync(command, args, {
    encoding: "utf8",
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    env: {
      ...process.env,
      T3CODE_CHANNEL: "",
      T3CODE_VERSION: "1.2.3",
      T3CODE_HOME: input.home,
      T3CODE_INSTALL_BIN_DIR: input.binDir,
      T3CODE_RELEASE_BASE_URL: "http://127.0.0.1:9",
      ...input.env,
    },
  });
  return { code: result.status, output: `${result.stdout}${result.stderr}`, target };
}

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("install.sh commands", () => {
  const linkNames = ["lnext", "libraos-next", "t3"];
  const withRoot = async (run: (root: string, home: string, binDir: string) => Promise<void>) => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "libraos-install-"));
    try {
      const binDir = NodePath.join(root, "bin");
      await NodeFSP.mkdir(binDir);
      await run(root, NodePath.join(root, "home"), binDir);
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  };
  const expectManaged = async (binDir: string, target: string) => {
    const launcher = NodePath.join(binDir, "libraos");
    expect((await NodeFSP.lstat(launcher)).isFile()).toBe(true);
    expect(await NodeFSP.readFile(launcher, "utf8")).toBe(
      launcherScript(NodePath.join(target, "t3")),
    );
  };

  it.each([
    "a fresh install",
    "an install that only had a managed t3",
    "an install that only had a t3 link",
  ])("%s ends with one managed launcher and three links to it", (kind) =>
    withRoot(async (root, home, binDir) => {
      const t3 = NodePath.join(binDir, "t3");
      const older = NodePath.join(home, "runtime/versions/1.0.0/t3");
      if (kind.endsWith("managed t3")) {
        await NodeFSP.writeFile(t3, launcherScript(older), { mode: 0o755 });
      } else if (kind.endsWith("t3 link")) await NodeFSP.symlink(older, t3);
      const env = { HOME: root, PATH: `${binDir}:/usr/bin:/bin` };
      const result = await installOver({ script: "install.sh", home, binDir, env });
      expect(result.code, result.output).toBe(0);
      expect((await NodeFSP.readdir(binDir)).toSorted()).toEqual(
        ["libraos", ...linkNames].toSorted(),
      );
      await expectManaged(binDir, result.target);
      for (const name of linkNames) {
        expect(await NodeFSP.readlink(NodePath.join(binDir, name))).toBe("libraos");
      }
      for (const name of ["libraos", ...linkNames]) {
        expect(
          NodeChildProcess.execFileSync(NodePath.join(binDir, name), ["two words"], {
            encoding: "utf8",
          }).trim(),
        ).toBe("runtime 1.2.3 two words");
      }
      expect(await NodeFSP.readFile(NodePath.join(home, "runtime/launchers"), "utf8")).toBe(
        `${NodePath.join(binDir, "libraos")}\n`,
      );
      expect(result.output).toContain("Installed LibraOS Next 1.2.3");
      // The calling shell may have cached another libraos, so a new one is named in full.
      expect(result.output).toContain(`Run '${NodePath.join(binDir, "libraos")}' to use`);
      expect(result.output).not.toContain("T3 Code");
      expect(result.output).not.toContain("Skipped");

      const again = await installOver({ script: "install.sh", home, binDir, env });
      expect(again.code, again.output).toBe(0);
      expect(again.output).toContain("Run libraos to use LibraOS Next here, or libraos up");
      expect(again.output).not.toContain("Skipped");
      expect((await NodeFSP.readdir(binDir)).length).toBe(4);
    }),
  );

  it("leaves a person's own names alone, whatever they run, and names them", () =>
    withRoot(async (root, home, binDir) => {
      const env = { HOME: root, PATH: `${binDir}:/usr/bin:/bin` };
      const file = (name: string) => NodePath.join(binDir, name);
      const older = NodePath.join(home, "runtime/versions/1.0.0/t3");
      const wrapper = NodePath.join(root, "my-next");
      await NodeFSP.writeFile(wrapper, launcherScript(older), { mode: 0o755 });
      await NodeFSP.symlink(older, file("lnext"));
      await NodeFSP.writeFile(file("libraos-next"), launcherScript(older), { mode: 0o755 });
      await NodeFSP.symlink(wrapper, file("t3"));
      const result = await installOver({ script: "install.sh", home, binDir, env });
      expect(result.code, result.output).toBe(0);
      for (const name of linkNames) {
        expect(result.output).toContain(`Skipped ${name}: another ${name} is already at`);
      }
      expect(await NodeFSP.readlink(file("lnext"))).toBe(older);
      expect(await NodeFSP.readFile(file("libraos-next"), "utf8")).toBe(launcherScript(older));
      expect(await NodeFSP.readlink(file("t3"))).toBe(wrapper);
      expect(await NodeFSP.readFile(wrapper, "utf8")).toBe(launcherScript(older));
      await expectManaged(binDir, result.target);
    }));

  const takenBy = ["a program", "a link into this home", "an edited launcher"];
  const takeLibraos = async (kind: string, home: string, binDir: string) => {
    const launcher = NodePath.join(binDir, "libraos");
    const older = NodePath.join(home, "runtime/versions/1.0.0/t3");
    const contents = kind === "a program" ? "mine\n" : `${launcherScript(older)}# mine\n`;
    if (kind === "a link into this home") await NodeFSP.symlink(older, launcher);
    else await NodeFSP.writeFile(launcher, contents);
    const expectUntouched = async () => {
      if (kind === "a link into this home") {
        expect(await NodeFSP.readlink(launcher)).toBe(older);
      } else expect(await NodeFSP.readFile(launcher, "utf8")).toBe(contents);
    };
    return { launcher, older, expectUntouched };
  };

  it.each(takenBy)("stops a fresh install when libraos is already %s", (kind) =>
    withRoot(async (_root, home, binDir) => {
      const { launcher, expectUntouched } = await takeLibraos(kind, home, binDir);
      // The desktop app's own t3 is no earlier standalone install.
      const t3 = NodePath.join(binDir, "t3");
      const desktop = NodePath.join(home, "bin/t3");
      await NodeFSP.symlink(desktop, t3);
      const result = await installOver({ script: "install.sh", home, binDir });
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(`another libraos is already at ${launcher}`);
      expect(result.output).toContain("T3CODE_INSTALL_BIN_DIR");
      expect(result.output).toContain(NodePath.join(result.target, "t3"));
      expect(result.output).not.toMatch(/remove/i);
      expect(result.output).not.toContain("Installed");
      await expectUntouched();
      expect(await NodeFSP.readlink(t3)).toBe(desktop);
      expect((await NodeFSP.readdir(binDir)).toSorted()).toEqual(["libraos", "t3"]);
    }),
  );

  it.each(takenBy.flatMap((kind) => ["script", "link"].map((layout) => ({ kind, layout }))))(
    "keeps updating a managed t3 $layout while libraos is $kind, then moves to libraos",
    ({ kind, layout }) =>
      withRoot(async (root, home, binDir) => {
        const { launcher, older, expectUntouched } = await takeLibraos(kind, home, binDir);
        const t3 = NodePath.join(binDir, "t3");
        if (layout === "link") await NodeFSP.symlink(older, t3);
        else await NodeFSP.writeFile(t3, launcherScript(older), { mode: 0o755 });
        const env = { HOME: root, PATH: `${binDir}:/usr/bin:/bin` };
        const result = await installOver({ script: "install.sh", home, binDir, env });
        expect(result.code, result.output).toBe(0);
        expect(result.output).toContain(
          `The libraos at ${launcher} belongs to something else, so this install's command stays t3, at ${t3}.\n`,
        );
        expect(result.output).toContain("Run t3 to use LibraOS Next here, or t3 up");
        expect(result.output).not.toContain("Skipped");
        await expectUntouched();
        expect((await NodeFSP.lstat(t3)).isFile()).toBe(true);
        expect(await NodeFSP.readFile(t3, "utf8")).toBe(
          launcherScript(NodePath.join(result.target, "t3")),
        );
        expect((await NodeFSP.readdir(binDir)).toSorted()).toEqual(["libraos", "t3"]);
        expect(await NodeFSP.readFile(NodePath.join(home, "runtime/launchers"), "utf8")).toBe(
          `${t3}\n`,
        );

        await NodeFSP.rm(launcher);
        const freed = await installOver({ script: "install.sh", home, binDir, env });
        expect(freed.code, freed.output).toBe(0);
        await expectManaged(binDir, freed.target);
        for (const name of linkNames) {
          expect(await NodeFSP.readlink(NodePath.join(binDir, name))).toBe("libraos");
        }
      }),
  );

  it("starts a new record line after a cut-short one, and changes nothing it cannot record", () =>
    withRoot(async (_root, home, binDir) => {
      const record = NodePath.join(home, "runtime/launchers");
      await NodeFSP.mkdir(record, { recursive: true });
      const unrecorded = await installOver({ script: "install.sh", home, binDir });
      expect(unrecorded.code).not.toBe(0);
      expect(unrecorded.output).toContain("no command was changed");
      expect(await NodeFSP.readdir(binDir)).toEqual([]);

      await NodeFSP.rmdir(record);
      await NodeFSP.writeFile(record, "/opt/cut-sho");
      const result = await installOver({ script: "install.sh", home, binDir });
      expect(result.code, result.output).toBe(0);
      const launcher = NodePath.join(binDir, "libraos");
      expect(await NodeFSP.readFile(record, "utf8")).toBe(`/opt/cut-sho\n${launcher}\n`);

      for (const before of ["", "/opt/t3\n"]) {
        await NodeFSP.writeFile(record, before);
        const appended = await installOver({ script: "install.sh", home, binDir });
        expect(appended.code, appended.output).toBe(0);
        expect(await NodeFSP.readFile(record, "utf8")).toBe(`${before}${launcher}\n`);
      }
    }));

  it("says LibraOS Next, never T3 Code, in a terminal", () =>
    withRoot(async (root, home, binDir) => {
      const { target } = await installOver({ script: "install.sh", home, binDir });
      expect(target).toContain(home);
      const installer = NodePath.resolve(import.meta.dirname, "install.sh");
      const { stdout, status } = NodeChildProcess.spawnSync(
        "script",
        ["-qec", `sh '${installer}'`, "/dev/null"],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            TERM: "xterm",
            NO_COLOR: "1",
            HOME: root,
            PATH: "/usr/bin:/bin",
            SHELL: "/bin/bash",
            T3CODE_VERSION: "1.2.3",
            T3CODE_HOME: home,
            T3CODE_INSTALL_BIN_DIR: binDir,
            T3CODE_RELEASE_BASE_URL: "http://127.0.0.1:9",
          },
        },
      );
      expect(status, stdout).toBe(0);
      expect(stdout).toContain("CLI installer");
      expect(stdout).toContain("Installed LibraOS Next 1.2.3");
      expect(stdout).toContain("open a new terminal and run libraos");
      expect(stdout).not.toContain("T3 Code");
    }));

  it("turns only this home's own t3 into a link and prints a PATH command", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-install-link-"));
    try {
      const home = NodePath.join(root, "home");
      const binDir = NodePath.join(root, "bin");
      const link = NodePath.join(binDir, "t3");
      const launcher = NodePath.join(binDir, "libraos");
      await NodeFSP.mkdir(binDir, { recursive: true });

      await NodeFSP.writeFile(link, "#!/bin/sh\necho mine\n");
      const foreign = await installOver({ script: "install.sh", home, binDir });
      expect(foreign.output).toContain(`another t3 is already at ${link}`);
      expect(await NodeFSP.readFile(link, "utf8")).toBe("#!/bin/sh\necho mine\n");
      // Not even from inside the versions folder, where `.` would resolve into it.
      const fromVersions = await installOver({
        script: "install.sh",
        home,
        binDir,
        cwd: foreign.target,
      });
      expect(fromVersions.output).toContain("Skipped t3");
      expect(await NodeFSP.readFile(link, "utf8")).toBe("#!/bin/sh\necho mine\n");

      // A link that only looks like it points into versions (join() would normalize the ..).
      await NodeFSP.rm(link);
      await NodeFSP.mkdir(NodePath.join(home, "other"), { recursive: true });
      await NodeFSP.writeFile(NodePath.join(home, "other/t3"), "#!/bin/sh\n");
      await NodeFSP.symlink(`${home}/runtime/versions/../../other/t3`, link);
      const climbing = await installOver({ script: "install.sh", home, binDir });
      expect(climbing.output).toContain("Skipped t3");
      expect(await NodeFSP.readlink(link)).toBe(`${home}/runtime/versions/../../other/t3`);

      // Only `<version>/t3` counts, not another program inside a version.
      await NodeFSP.rm(link);
      await NodeFSP.symlink(NodePath.join(home, "runtime/versions/1.0.0/helper"), link);
      const sibling = await installOver({ script: "install.sh", home, binDir });
      expect(sibling.output).toContain("Skipped t3");
      expect(await NodeFSP.readlink(link)).toBe(
        NodePath.join(home, "runtime/versions/1.0.0/helper"),
      );

      // An upgrade over an older version's link, written through a symlinked T3 home.
      await NodeFSP.rm(link);
      await NodeFSP.symlink(NodePath.join(home, "runtime/versions/1.0.0/t3"), link);
      await NodeFSP.symlink(home, NodePath.join(root, "alias"));
      const upgrade = await installOver({
        script: "install.sh",
        home: NodePath.join(root, "alias"),
        binDir,
        env: { HOME: root, SHELL: "/bin/zsh", PATH: "/usr/bin:/bin" },
      });
      expect(upgrade.code, upgrade.output).toBe(0);
      expect(await NodeFSP.readlink(link)).toBe("libraos");
      expect(await NodeFSP.readFile(launcher, "utf8")).toBe(
        launcherScript(NodePath.join(root, "alias/runtime/versions/1.2.3/t3")),
      );
      expect(upgrade.output).toContain(
        `printf '\\n%s\\n' 'export PATH="$PATH:$HOME/bin"' >> ~/.zshrc`,
      );

      // Containers and CI often have no SHELL; `set -u` must not stop the installer there.
      const noShell = await installOver({
        script: "install.sh",
        home,
        binDir,
        env: { HOME: root, SHELL: undefined, PATH: "/usr/bin:/bin" },
      });
      expect(noShell.code, noShell.output).toBe(0);
      expect(noShell.output).toContain(`Add ${binDir} to your PATH`);

      // Its folder on PATH with a trailing slash is still this install, not another one.
      const slashed = await installOver({
        script: "install.sh",
        home,
        binDir,
        env: { HOME: root, PATH: `${binDir}/:/usr/bin:/bin` },
      });
      expect(slashed.code, slashed.output).toBe(0);
      expect(slashed.output).toContain("Run libraos to use LibraOS Next here");

      // A relative folder is made absolute, so the PATH command never follows the working directory.
      const relative = await installOver({
        script: "install.sh",
        home,
        binDir: "bin",
        cwd: root,
        env: { HOME: root, SHELL: "/bin/zsh", PATH: "/usr/bin:/bin" },
      });
      expect(relative.code, relative.output).toBe(0);
      expect(relative.output).toContain(`'export PATH="$PATH:$HOME/bin"'`);

      // A launcher script someone edited is theirs now.
      await NodeFSP.rm(link);
      const edited = `${launcherScript(NodePath.join(home, "runtime/versions/1.2.3/t3"))}# mine\n`;
      await NodeFSP.writeFile(link, edited);
      const overEdited = await installOver({ script: "install.sh", home, binDir });
      expect(overEdited.output).toContain("Skipped t3");
      expect(await NodeFSP.readFile(link, "utf8")).toBe(edited);

      await NodeFSP.rm(link);
      await NodeFSP.symlink(NodePath.join(home, "bin/t3"), link);
      const overDesktop = await installOver({
        script: "install.sh",
        home: `${home}//`,
        binDir: `${binDir}/`,
      });
      expect(overDesktop.code, overDesktop.output).toBe(0);
      expect(await NodeFSP.readlink(link)).toBe("libraos");
      expect(await NodeFSP.readFile(launcher, "utf8")).toBe(
        launcherScript(NodePath.join(home, "runtime/versions/1.2.3/t3")),
      );
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});

describe.skipIf(HostProcess.Platform.defaultValue() !== "win32")("install.ps1 commands", () => {
  const linkShim = '@echo off\r\n"%~dp0libraos.cmd" %*';

  it("leaves a person's own names alone and changes nothing it cannot record", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "libraos-install-ps1-"));
    try {
      const home = NodePath.join(root, "home");
      const binDir = NodePath.join(root, "bin");
      const record = NodePath.join(home, "runtime", "launchers");
      await NodeFSP.mkdir(binDir);
      await NodeFSP.mkdir(record, { recursive: true });
      const unrecorded = await installOver({ script: "install.ps1", home, binDir });
      expect(unrecorded.code).not.toBe(0);
      expect(unrecorded.output).toContain("no command was changed");
      expect(await NodeFSP.readdir(binDir)).toEqual([]);

      await NodeFSP.rmdir(record);
      await NodeFSP.writeFile(record, "C:\\cut-sho");
      const own = `@echo off\r\n"${NodePath.join(home, "runtime", "versions", "1.0.0", "t3.exe")}" %*`;
      const target = NodePath.join(root, "own.cmd");
      await NodeFSP.writeFile(target, own);
      await NodeFSP.symlink(target, NodePath.join(binDir, "lnext.cmd"), "file");
      await NodeFSP.writeFile(NodePath.join(binDir, "libraos-next.cmd"), own);
      const result = await installOver({ script: "install.ps1", home, binDir });
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain("Skipped lnext");
      expect(result.output).toContain("Skipped libraos-next");
      expect(await NodeFSP.readFile(target, "utf8")).toBe(own);
      expect(await NodeFSP.readFile(NodePath.join(binDir, "libraos-next.cmd"), "utf8")).toBe(own);
      expect(await NodeFSP.readFile(NodePath.join(binDir, "t3.cmd"), "utf8")).toBe(linkShim);
      const launcher = NodePath.join(binDir, "libraos.cmd");
      expect(await NodeFSP.readFile(record, "utf8")).toBe(`C:\\cut-sho\r\n${launcher}\r\n`);
      await NodeFSP.rm(record);
      await installOver({ script: "install.ps1", home, binDir });
      expect(await NodeFSP.readFile(record, "utf8")).toBe(`${launcher}\r\n`);

      await NodeFSP.writeFile(launcher, "mine");
      for (const t3 of ["missing", "a link to libraos"]) {
        if (t3 === "missing") await NodeFSP.rm(NodePath.join(binDir, "t3.cmd"));
        else await NodeFSP.writeFile(NodePath.join(binDir, "t3.cmd"), linkShim);
        const taken = await installOver({ script: "install.ps1", home, binDir });
        expect(taken.code).not.toBe(0);
        expect(taken.output).toContain("another libraos is already at");
        // PowerShell wraps an error to the console's width, also inside a word.
        const words = taken.output.replaceAll(/\s/g, "");
        expect(words).toContain("T3CODE_INSTALL_BIN_DIR");
        expect(words).not.toContain("Removeit");
        expect(await NodeFSP.readFile(launcher, "utf8")).toBe("mine");
      }

      // An install from before libraos keeps its t3 until libraos is free.
      const t3 = NodePath.join(binDir, "t3.cmd");
      await NodeFSP.writeFile(t3, own);
      const kept = await installOver({ script: "install.ps1", home, binDir });
      expect(kept.code, kept.output).toBe(0);
      expect(kept.output).toContain(
        `The libraos at ${launcher} belongs to something else, so this install's command stays t3, at ${t3}.`,
      );
      expect(await NodeFSP.readFile(launcher, "utf8")).toBe("mine");
      const managed = `@echo off\r\n"${NodePath.join(kept.target, "t3.exe")}" %*`;
      expect(await NodeFSP.readFile(t3, "utf8")).toBe(managed);
      await NodeFSP.rm(launcher);
      const freed = await installOver({ script: "install.ps1", home, binDir });
      expect(freed.code, freed.output).toBe(0);
      expect(await NodeFSP.readFile(launcher, "utf8")).toBe(managed);
      expect(await NodeFSP.readFile(t3, "utf8")).toBe(linkShim);
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });

  it("replaces only its own t3.cmd, also in non-ASCII and bracketed paths", async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-install-ps1-"));
    try {
      // Windows PowerShell 5.1 reads files as ANSI by default and expands wildcards in paths.
      const home = NodePath.join(root, "José", ".t3");
      const binDir = NodePath.join(root, "bin[t3]");
      const shim = NodePath.join(binDir, "t3.cmd");
      await NodeFSP.mkdir(binDir, { recursive: true });

      const desktopShim = '@echo off\r\n"C:\\Program Files\\T3 Code\\T3 Code.exe" "x" %*\r\n';
      await NodeFSP.writeFile(shim, desktopShim);
      const foreign = await installOver({ script: "install.ps1", home, binDir });
      expect(foreign.output).toContain("Skipped t3");
      const launcher = NodePath.join(binDir, "libraos.cmd");
      const managed = windowsLauncherScript(NodePath.join(foreign.target, "t3.exe"));
      expect(await NodeFSP.readFile(launcher, "utf8")).toBe(managed);
      for (const name of ["lnext.cmd", "libraos-next.cmd"]) {
        expect(await NodeFSP.readFile(NodePath.join(binDir, name), "utf8")).toBe(linkShim);
      }
      expect(await NodeFSP.readFile(shim, "utf8")).toBe(desktopShim);

      // A hand-edited wrapper may set its own environment; replacing it would drop that.
      const edited = `@echo off\r\nset "T3CODE_HOME=D:\\other"\r\n"${NodePath.join(home, "runtime", "versions", "1.0.0", "t3.exe")}" %*`;
      await NodeFSP.writeFile(shim, edited, "utf8");
      const wrapper = await installOver({ script: "install.ps1", home, binDir });
      expect(wrapper.output).toContain("Skipped t3");
      expect(await NodeFSP.readFile(shim, "utf8")).toBe(edited);

      const climbing = `@echo off\r\n"${NodePath.join(home, "runtime", "versions")}\\..\\other\\t3.exe" %*`;
      await NodeFSP.writeFile(shim, climbing, "utf8");
      const outside = await installOver({ script: "install.ps1", home, binDir });
      expect(outside.output).toContain("Skipped t3");
      expect(await NodeFSP.readFile(shim, "utf8")).toBe(climbing);

      const older = NodePath.join(home, "runtime", "versions", "1.0.0", "t3.exe");
      await NodeFSP.writeFile(shim, `@echo off\r\n"${older}" %*`, "utf8");
      const upgrade = await installOver({ script: "install.ps1", home, binDir });
      expect(upgrade.code, upgrade.output).toBe(0);
      expect(await NodeFSP.readFile(shim, "utf8")).toBe(linkShim);
      expect(await NodeFSP.readFile(launcher, "utf8")).toBe(managed);

      const again = await installOver({ script: "install.ps1", home, binDir });
      expect(again.code, again.output).toBe(0);

      // Another libraos first on PATH still runs, so the installer names this one in full.
      const otherBin = NodePath.join(root, "other");
      await NodeFSP.mkdir(otherBin);
      await NodeFSP.writeFile(NodePath.join(otherBin, "libraos.cmd"), "@echo off\r\n");
      // Windows spells it Path; a second PATH key would be ambiguous.
      const pathKey =
        Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
      const shadowed = await installOver({
        script: "install.ps1",
        home,
        binDir,
        env: { [pathKey]: `${otherBin};${process.env[pathKey] ?? ""}` },
      });
      expect(shadowed.code, shadowed.output).toBe(0);
      expect(shadowed.output).toContain(
        `Another libraos at ${NodePath.join(otherBin, "libraos.cmd")} runs first`,
      );

      // Its own folder on PATH with a trailing separator is already on PATH.
      const slashed = await installOver({
        script: "install.ps1",
        home,
        binDir,
        env: { [pathKey]: `${binDir}\\;${process.env[pathKey] ?? ""}` },
      });
      expect(slashed.code, slashed.output).toBe(0);
      expect(slashed.output).toContain("to use LibraOS Next here");
      // The same when the install folder itself is given with a trailing separator.
      const bothSlashed = await installOver({
        script: "install.ps1",
        home,
        binDir: `${binDir}\\`,
        env: { [pathKey]: `${binDir}\\;${process.env[pathKey] ?? ""}` },
      });
      expect(bothSlashed.code, bothSlashed.output).toBe(0);
      expect(bothSlashed.output).toContain("to use LibraOS Next here");
    } finally {
      await NodeFSP.rm(root, { recursive: true, force: true });
    }
  });
});

// regression: #748 cmd.exe reads a .cmd in the console's code page and expands % in it
describe.skipIf(HostProcess.Platform.defaultValue() !== "win32")("install.ps1 launcher", () => {
  it.each(["plain", "100% %PATH% a&b !x! (y)^z", "h-é中", "é%TEMP%中 &b!x!^"])(
    "runs from a home named %j under every code page",
    async (name) => {
      const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "libraos-launcher-"));
      try {
        const home = NodePath.join(root, name, ".t3");
        const binDir = NodePath.join(root, name, "bin");
        const probe = NodePath.join(root, "probe.cjs");
        await NodeFSP.writeFile(
          probe,
          `const leaked = Object.keys(process.env).filter((key) => /^libraos_(exe|codepage)$/i.test(key));
console.log(JSON.stringify([process.execPath, process.argv.slice(2), leaked]));
process.exit(7);`,
        );
        // The second install must know the first one's launcher as its own.
        for (const attempt of ["first", "again"]) {
          const installed = await installOver({ script: "install.ps1", home, binDir });
          expect(installed.code, `${attempt}: ${installed.output}`).toBe(0);
          expect(installed.output).not.toContain("Skipped");
        }
        const executable = NodePath.join(home, "runtime", "versions", "1.2.3", "t3.exe");
        expect(await NodeFSP.readFile(NodePath.join(binDir, "libraos.cmd"), "utf8")).toBe(
          windowsLauncherScript(executable),
        );
        await NodeFSP.copyFile(process.execPath, executable);
        for (const codePage of [437, 850, 936, 65001]) {
          // The links hold one fixed text, so one code page covers them.
          const links = codePage === 437 ? ["lnext", "libraos-next", "t3"] : [];
          for (const command of ["libraos", ...links]) {
            const line = `chcp ${codePage} >nul & call ${command}.cmd "${probe}" "a & b" 50% é中 & call echo %^errorlevel% & chcp`;
            const run = NodeChildProcess.spawnSync("cmd.exe", ["/d", "/s", "/c", `"${line}"`], {
              cwd: binDir,
              encoding: "utf8",
              windowsHide: true,
              windowsVerbatimArguments: true,
            });
            const [ran, status, after] = run.stdout.split(/\r?\n/);
            const context = `${command} under ${codePage}: ${run.stdout}${run.stderr}`;
            expect(ran, context).toBe(JSON.stringify([executable, ["a & b", "50%", "é中"], []]));
            expect(status?.trim(), context).toBe("7");
            expect(after, context).toContain(String(codePage));
          }
        }
      } finally {
        await NodeFSP.rm(root, { recursive: true, force: true });
      }
    },
  );
});

describe.skipIf(HostProcess.Platform.defaultValue() !== "linux")("installer archive", () => {
  it.each([
    ...["home\\data", "home\ndata"].flatMap((homeName) =>
      [true, false].map((validChecksum) => ({ homeName, validChecksum, cache: "empty" })),
    ),
    { homeName: "home", validChecksum: true, cache: "missing binary" },
    { homeName: "home", validChecksum: true, cache: "non-executable binary" },
  ])(
    "installs with $cache in $homeName and valid checksum $validChecksum",
    async ({ homeName, validChecksum, cache }) => {
      const availableTools = ["sha256sum", "shasum"].filter(
        (tool) =>
          NodeChildProcess.spawnSync("sh", ["-c", 'command -v "$1"', "sh", tool]).status === 0,
      );
      expect(availableTools.length).toBeGreaterThan(0);
      for (const checksumTool of availableTools) {
        const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-install-checksum-"));
        const home = NodePath.join(root, homeName);
        const version = "1.2.3";
        const stem = `libraos-next-${version}-linux-${HostProcess.Architecture.defaultValue()}`;
        const archiveName = `${stem}.tar.gz`;
        const server = NodeHttp.createServer();
        try {
          const tools = NodePath.join(root, "tools");
          await NodeFSP.mkdir(tools);
          for (const command of [
            "sh",
            "uname",
            "tar",
            "gzip",
            "cut",
            "cat",
            "curl",
            "grep",
            "mkdir",
            "mktemp",
            "rm",
            "mv",
            "ln",
            "chmod",
            "sed",
            checksumTool,
          ]) {
            const executable = NodeChildProcess.execFileSync(
              "sh",
              ["-c", 'command -v "$1"', "sh", command],
              { encoding: "utf8" },
            ).trim();
            await NodeFSP.symlink(executable, NodePath.join(tools, command));
          }
          await NodeFSP.mkdir(NodePath.join(root, stem));
          await NodeFSP.writeFile(
            NodePath.join(root, stem, "t3"),
            "#!/bin/sh\necho 't3 v1.2.3'\n",
            { mode: 0o755 },
          );
          if (cache !== "empty") {
            const cached = NodePath.join(home, "runtime", "versions", version);
            await NodeFSP.mkdir(cached, { recursive: true });
            await NodeFSP.writeFile(NodePath.join(cached, ".install-complete"), `${version}\n`);
            if (cache === "non-executable binary")
              await NodeFSP.writeFile(NodePath.join(cached, "t3"), "#!/bin/sh\n", {
                mode: 0o644,
              });
          }
          const archivePath = NodePath.join(root, archiveName);
          NodeChildProcess.execFileSync("tar", ["-czf", archivePath, "-C", root, stem]);
          const archive = await NodeFSP.readFile(archivePath);
          const digest = NodeCrypto.createHash("sha256").update(archive).digest("hex");
          server.on("request", (request, response) => {
            response.end(
              request.url?.endsWith("/SHA256SUMS")
                ? `${validChecksum ? digest : "0".repeat(64)}  ${archiveName}\n`
                : archive,
            );
          });
          await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
          const address = server.address();
          if (!address || typeof address === "string") throw new Error("Expected a TCP listener");
          const { code, output } = await new Promise<{ code: number | null; output: string }>(
            (resolve, reject) => {
              const child = NodeChildProcess.spawn(
                "sh",
                [NodePath.resolve(import.meta.dirname, "install.sh")],
                {
                  env: {
                    ...process.env,
                    PATH: tools,
                    T3CODE_VERSION: version,
                    T3CODE_HOME: home,
                    T3CODE_INSTALL_BIN_DIR: NodePath.join(root, "bin"),
                    T3CODE_RELEASE_BASE_URL: `http://127.0.0.1:${address.port}`,
                  },
                  stdio: ["ignore", "pipe", "pipe"],
                },
              );
              let output = "";
              child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
              child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
              child.on("error", reject);
              child.on("close", (code) => resolve({ code, output }));
            },
          );
          const versions = NodePath.join(home, "runtime/versions");
          if (validChecksum) {
            expect(code, `${checksumTool}: ${output}`).toBe(0);
            expect(
              await NodeFSP.readFile(NodePath.join(versions, version, ".install-complete"), "utf8"),
            ).toBe("1.2.3\n");
            for (const name of ["libraos", "lnext", "libraos-next", "t3"]) {
              expect(
                NodeChildProcess.execFileSync(NodePath.join(root, "bin", name), ["--version"], {
                  encoding: "utf8",
                }).trim(),
              ).toBe("t3 v1.2.3");
            }
            expect(output).toContain("Installing LibraOS Next 1.2.3");
            expect(output).not.toContain("T3 Code");
          } else {
            expect(code).not.toBe(0);
            expect(output).toContain("checksum mismatch");
            expect(output).not.toContain("Installed LibraOS Next");
            expect(await NodeFSP.readdir(versions)).toEqual([]);
          }
        } finally {
          server.closeAllConnections();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          await NodeFSP.rm(root, { recursive: true, force: true });
        }
      }
    },
  );
});
