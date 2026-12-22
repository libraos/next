import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import type * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { resolveDesktopSshCliRunner } from "./DesktopSshEnvironment.ts";

const environment = (overrides: Record<string, unknown> = {}) =>
  ({
    isDevelopment: false,
    appVersion: "1.2.3",
    devRemoteT3ServerEntryPath: Option.none(),
    ...overrides,
  }) as unknown as DesktopEnvironment.DesktopEnvironment["Service"];

const SUMS = [
  `${"a".repeat(64)}  libraos-next-1.2.3-linux-x64.tar.gz`,
  `${"b".repeat(64)}  libraos-next-9.9.9-linux-arm64.tar.gz`,
].join("\n");

describe("resolveDesktopSshCliRunner", () => {
  it("uses the build's release source and its hashes for this version", () => {
    expect(
      resolveDesktopSshCliRunner(
        environment(),
        {},
        {
          releaseBaseUrl: "https://releases.example/download",
          cliArchiveSha256Sums: SUMS,
        },
      ),
    ).toEqual({
      archiveVersion: "1.2.3",
      releaseBaseUrl: "https://releases.example/download",
      archiveSha256: { "linux-x64": "a".repeat(64) },
    });
  });

  it("lets the environment name another source, still held to the build's hashes", () => {
    const runner = resolveDesktopSshCliRunner(
      environment(),
      { T3CODE_RELEASE_BASE_URL: " https://mirror.example/t3 " },
      { releaseBaseUrl: "https://releases.example/download", cliArchiveSha256Sums: SUMS },
    );
    expect(runner.releaseBaseUrl).toBe("https://mirror.example/t3");
    expect(runner.archiveSha256).toEqual({ "linux-x64": "a".repeat(64) });
  });

  it("names no source when neither the build nor the environment has one", () => {
    expect(
      resolveDesktopSshCliRunner(
        environment(),
        {},
        { releaseBaseUrl: "", cliArchiveSha256Sums: "" },
      ),
    ).toEqual({ archiveVersion: "1.2.3", archiveSha256: {} });
  });
});
