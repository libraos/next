// oxlint-disable effecttsgo/node-builtin-import -- reads the startup code as text: these lines have no effect a test can see without Electron.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "@effect/vitest";

const squeeze = (text: string) => text.replace(/\s+/g, "");
const read = (file: string) =>
  squeeze(NodeFS.readFileSync(NodePath.join(import.meta.dirname, file), "utf8"));

// The app compiles and starts without either line, so an upstream merge can drop them unnoticed.
describe("desktop startup keeps our profile handling", () => {
  it("copies an AgentD Next profile before Electron is told where the profile is", () => {
    expect(read("../app/DesktopClerk.ts")).toContain(
      squeeze(`yield* migrateLegacyUserData(environment);
  const userDataPath = yield* DesktopUserData.resolveUserDataPath(environment);`),
    );
  });

  it("imports nothing from the profile of upstream's app", () => {
    expect(read("../app/DesktopLegacyLocalStorage.ts")).toContain(
      squeeze("const V1_PROFILE_NAMES: ReadonlyArray<string> = [];"),
    );
  });
});
