import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ProcessRunner from "../processRunner.ts";
import { makeCheckProgram, workerPath } from "./checkProgram.ts";

it.effect("answers before a Start what Engine's dispatch would refuse of a check", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = yield* fs.makeTempDirectoryScoped();
    const bin = path.join(dir, "bin");
    yield* fs.makeDirectory(bin);
    yield* fs.writeFileString(path.join(bin, "vp"), "#!/bin/sh\n");
    yield* fs.chmod(path.join(bin, "vp"), 0o755);
    yield* fs.writeFileString(path.join(dir, "ci.sh"), "#!/bin/sh\n");
    const runner = yield* ProcessRunner.make();
    const probe = (PATH: string, roots: ReadonlyArray<string> = [dir]) => {
      const run = makeCheckProgram({
        run: runner.run,
        env: { PATH },
        home: "/nonexistent",
        platform: "linux",
      });
      return (input: { cwd: string; check: string }) => run(input, roots);
    };

    const missing = yield* probe("/usr/bin:/bin")({ cwd: dir, check: "cd app && vp run check" });
    expect(missing).toEqual({
      command: "vp",
      kind: "on-path",
      message: expect.stringContaining('"vp" is not a command on PATH, which the worker inherits'),
    });
    expect(missing?.message).toContain("/nonexistent/.local/bin");
    const available = { command: "vp", kind: "available", message: "" };
    expect(yield* probe(`${bin}:/usr/bin:/bin`)({ cwd: dir, check: "vp run check" })).toEqual(
      available,
    );
    // A relative PATH entry is the task folder's, not the server's.
    expect(yield* probe("bin:/usr/bin:/bin")({ cwd: dir, check: "vp run check" })).toEqual(
      available,
    );
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "sh -c true" })).toMatchObject({
      kind: "available",
    });
    // The shell expands these first, or they are shell syntax: nothing to look up.
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "$TOOL run" })).toBeNull();
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "! true" })).toBeNull();
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "./ci.sh" })).toMatchObject({
      command: "./ci.sh",
      kind: "file",
    });
    if (process.getuid?.() !== 0) {
      // Executable by another account only: not by the one the worker runs as.
      yield* fs.chmod(path.join(dir, "ci.sh"), 0o001);
      expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "./ci.sh" })).toMatchObject({
        kind: "file",
      });
    }
    yield* fs.chmod(path.join(dir, "ci.sh"), 0o755);
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "./ci.sh" })).toMatchObject({
      kind: "available",
    });
    // Nothing is said of a folder the app has no project in, nor of a path out of the folder.
    expect(
      yield* probe("/usr/bin:/bin", ["/nonexistent-root"])({ cwd: dir, check: "./ci.sh" }),
    ).toBeNull();
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "/bin/sh -c true" })).toBeNull();
    expect(yield* probe("/usr/bin:/bin")({ cwd: dir, check: "../outside/x" })).toBeNull();
    expect(yield* probe("/usr/bin:/bin")({ cwd: "relative", check: "vp" })).toBeNull();
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it("adds Engine's service PATH the worker inherits, once", () => {
  expect(workerPath("/usr/bin:/opt/x", "/home/me")).toBe(
    "/usr/bin:/opt/x:/home/me/.local/bin:/usr/local/bin:/bin",
  );
});
