import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as HostProcess from "./HostProcess.ts";
import { NodeChildExecutablePath, macHelperExecutablePath } from "./nodeChildExecutable.ts";

const MAIN = "/Applications/LibraOS Next.app/Contents/MacOS/LibraOS Next";
const HELPER =
  "/Applications/LibraOS Next.app/Contents/Frameworks/LibraOS Next Helper.app/Contents/MacOS/LibraOS Next Helper";

describe("macHelperExecutablePath", () => {
  it("names the Helper of a macOS app", () => {
    expect(macHelperExecutablePath(MAIN, "darwin")).toBe(HELPER);
  });

  it("uses the executable's name, not the bundle's", () => {
    expect(
      macHelperExecutablePath("/Users/me/Next copy.app/Contents/MacOS/LibraOS Next", "darwin"),
    ).toBe(
      "/Users/me/Next copy.app/Contents/Frameworks/LibraOS Next Helper.app/Contents/MacOS/LibraOS Next Helper",
    );
  });

  it("has none for a plain Node outside an app bundle", () => {
    expect(macHelperExecutablePath("/opt/homebrew/bin/node", "darwin")).toBeUndefined();
    expect(macHelperExecutablePath("/usr/local/bin/libraos-next", "darwin")).toBeUndefined();
  });

  it("has none off macOS", () => {
    expect(macHelperExecutablePath(MAIN, "linux")).toBeUndefined();
    expect(
      macHelperExecutablePath("C:\\Program Files\\LibraOS Next\\LibraOS Next.exe", "win32"),
    ).toBeUndefined();
  });
});

describe("NodeChildExecutablePath", () => {
  it.effect("runs children of a macOS app on its Helper once the Helper is there", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      // macOS separators, so the mapping also runs where the tests run on Windows.
      const app = `${yield* fs.makeTempDirectoryScoped()}/LibraOS Next.app/Contents`;
      const main = `${app}/MacOS/LibraOS Next`;
      const helperDir = `${app}/Frameworks/LibraOS Next Helper.app/Contents/MacOS`;
      const helper = `${helperDir}/LibraOS Next Helper`;
      const resolve = (platform: NodeJS.Platform) =>
        NodeChildExecutablePath.pipe(
          Effect.provideService(HostProcess.ExecutablePath, main),
          Effect.provideService(HostProcess.Platform, platform),
        );
      expect(yield* resolve("darwin")).toBe(main);
      yield* fs.makeDirectory(helperDir, { recursive: true });
      yield* fs.writeFileString(helper, "");
      expect(yield* resolve("darwin")).toBe(helper);
      expect(yield* resolve("linux")).toBe(main);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a plain Node as it is", () =>
    Effect.gen(function* () {
      expect(yield* NodeChildExecutablePath).toBe("/opt/homebrew/bin/node");
    }).pipe(
      Effect.provideService(HostProcess.ExecutablePath, "/opt/homebrew/bin/node"),
      Effect.provideService(HostProcess.Platform, "darwin"),
      Effect.provide(NodeServices.layer),
    ),
  );
});
