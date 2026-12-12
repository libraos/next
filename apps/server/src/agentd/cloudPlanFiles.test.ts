import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { ChildProcessSpawner } from "effect/process";

import type * as ProcessRunner from "../processRunner.ts";
import { makeCloudPlanFiles } from "./cloudPlanFiles.ts";

const result = (code: number, stderr = ""): ProcessRunner.ProcessRunOutput => ({
  stdout: "",
  stderr,
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

it.effect("on Windows, takes the token file's inherited access away before the token goes in", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fs.makeTempDirectoryScoped();
    const token = `sk-ant-oat01-${"b".repeat(40)}`;
    const file = path.join(home, ".config", "libraos", "claude-setup-token");
    const icacls: Array<{ args: ReadonlyArray<string>; held: string }> = [];
    let code = 0;
    const files = makeCloudPlanFiles({
      fs,
      path,
      platform: "win32",
      home,
      env: {},
      username: "DESKTOP\\me",
      runProcess: (input) =>
        fs.readFileString(input.args[0]!).pipe(
          Effect.orDie,
          Effect.map((held) => {
            icacls.push({ args: [input.command, ...input.args], held });
            return result(code, code === 0 ? "" : "Access is denied.");
          }),
        ),
    });

    expect(yield* files.writeClaudeToken(token)).toBe(file);
    expect(icacls).toEqual([
      {
        args: ["icacls", `${file}.new`, "/inheritance:r", "/grant:r", "DESKTOP\\me:F"],
        held: "",
      },
    ]);
    expect(yield* fs.readFileString(file)).toBe(`${token}\n`);

    // An ACL that can't be set keeps the token out of the file, and the earlier one whole.
    code = 5;
    const failed = yield* Effect.flip(files.writeClaudeToken(`sk-ant-oat01-${"c".repeat(40)}`));
    expect(failed.message).toContain("Access is denied.");
    expect(failed.message).not.toContain("sk-ant");
    expect(yield* fs.exists(`${file}.new`)).toBe(false);
    expect(yield* fs.readFileString(file)).toBe(`${token}\n`);

    // No user to grant it to: nothing written.
    const nobody = makeCloudPlanFiles({
      fs,
      path,
      platform: "win32",
      home,
      env: {},
      username: null,
      runProcess: () => Effect.die("icacls without a user"),
    });
    yield* Effect.flip(nobody.writeClaudeToken(token));
    expect(yield* fs.exists(`${file}.new`)).toBe(false);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
