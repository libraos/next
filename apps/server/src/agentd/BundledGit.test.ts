// oxlint-disable effecttsgo/node-builtin-import -- builds the digest the release pin has.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { CommandResolutionCache, resolveCommandPath } from "@t3tools/shared/shell";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeCrypto from "node:crypto";

import { BundledGitArchive, prepareBundledGit } from "./BundledGit.ts";

// Stands in for PortableGit's self-extracting archive: takes `-y -o<folder>` and fills the folder.
const EXTRACTOR = `#!/bin/sh
for arg in "$@"; do case "$arg" in -o*) out="\${arg#-o}" ;; esac; done
mkdir -p "$out/bin" "$out/etc" && echo "[core]" > "$out/etc/gitconfig" && echo git > "$out/bin/git.exe" && echo bash > "$out/bin/bash.exe"
chmod 755 "$out/bin/git.exe" "$out/bin/bash.exe"
`;

const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

const scenario = Effect.fnUntraced(function* (input: {
  readonly ownGit?: boolean;
  readonly pinned?: string;
  readonly platform?: NodeJS.Platform;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "bundled-git-" });
  const own = path.join(root, "own");
  yield* fs.makeDirectory(own);
  if (input.ownGit) yield* fs.writeFileString(path.join(own, "git.exe"), "own", { mode: 0o755 });
  const archive = path.join(root, "portable-git.7z");
  yield* fs.writeFileString(archive, EXTRACTOR);
  const env: NodeJS.ProcessEnv = { Path: own, PATHEXT: ".EXE", USERNAME: '王 "W"' };
  const baseDir = path.join(root, "home");
  const release = { version: "1.0", sha256: sha256(input.pinned ?? EXTRACTOR) };
  const host = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.provideService(BundledGitArchive, archive),
      Effect.provideService(HostProcess.Platform, input.platform ?? "win32"),
      Effect.provideService(HostProcess.Environment, env),
      Effect.provideService(CommandResolutionCache, cache),
    );
  const cache = new Map();
  const git = yield* host(prepareBundledGit({ baseDir, release }));
  // As a probe does while the archive unpacks: the miss must not outlive it.
  yield* host(resolveCommandPath("git", { env }));
  yield* git.settled;
  return {
    env,
    own,
    installed: path.join(baseDir, "tools", "git", "1.0", "bin"),
    tools: yield* fs
      .readDirectory(path.join(baseDir, "tools", "git"))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])),
    git: yield* host(resolveCommandPath("git", { env })),
    bash: yield* host(resolveCommandPath("bash", { env })),
  };
});

it.layer(NodeServices.layer)("BundledGit", (it) => {
  it.effect("gives a Windows machine without Git the shipped git and bash", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { env, own, installed, tools, git, bash } = yield* scenario({});
      expect(git).toBe(path.join(installed, "git.exe"));
      expect(bash).toBe(path.join(installed, "bash.exe"));
      expect(env.PATH).toBe(`${own};${installed}`);
      expect(env.Path).toBeUndefined();
      expect(tools).toEqual(["1.0"]);
    }),
  );

  it.effect("can commit for a person who never told Git their name", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { installed } = yield* scenario({});
      const config = yield* fs.readFileString(path.join(installed, "..", "etc", "gitconfig"));
      expect(config).toBe('[core]\n[user]\n\tname = "王 \\"W\\""\n\temail = user@localhost\n');
    }),
  );

  it.effect("leaves a machine with its own Git alone", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { env, own, tools, git } = yield* scenario({ ownGit: true });
      expect(git).toBe(path.join(own, "git.exe"));
      expect(env.Path).toBe(own);
      expect(tools).toEqual([]);
    }),
  );

  it.effect("installs nothing from an altered archive", () =>
    Effect.gen(function* () {
      const { tools, git } = yield* scenario({ pinned: "another file" });
      expect(git).toBeNull();
      expect(tools).toEqual([]);
    }),
  );
});
