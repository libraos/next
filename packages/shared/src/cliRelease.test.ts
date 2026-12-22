import { describe, expect, it } from "vite-plus/test";

import {
  cliArchiveChecksumsFor,
  cliArchiveTarCommand,
  newestCliReleaseVersion,
  parseChecksums,
} from "./cliRelease.ts";

describe("cliRelease", () => {
  it("pins only this version's SSH host archives", () => {
    const text = [
      `${"a".repeat(64)}  libraos-next-1.2.3-linux-x64.tar.gz`,
      `${"b".repeat(64)}  libraos-next-1.2.3-darwin-arm64.tar.gz`,
      `${"c".repeat(64)}  libraos-next-1.2.4-linux-arm64.tar.gz`,
      `${"d".repeat(64)}  libraos-next-1.2.3-win32-x64.zip`,
      `${"e".repeat(64)}  LibraOS-1.2.3-arm64.dmg`,
    ].join("\n");
    expect(cliArchiveChecksumsFor("1.2.3", text)).toEqual({
      "linux-x64": "a".repeat(64),
      "darwin-arm64": "b".repeat(64),
    });
    expect(cliArchiveChecksumsFor("1.2.3", "")).toEqual({});
    expect(cliArchiveChecksumsFor("1.2.3", undefined)).toEqual({});
  });

  it("parses sha256sum output including binary-mode markers", () => {
    const checksums = parseChecksums(
      [
        `${"a".repeat(64)}  libraos-next-1.2.3-linux-x64.tar.gz`,
        `${"B".repeat(64)} *libraos-next-1.2.3-win32-x64.zip`,
        "not a checksum line",
        "",
      ].join("\n"),
    );
    expect(checksums.get("libraos-next-1.2.3-linux-x64.tar.gz")).toBe("a".repeat(64));
    expect(checksums.get("libraos-next-1.2.3-win32-x64.zip")).toBe("b".repeat(64));
    expect(checksums.size).toBe(2);
  });

  it("extracts with the System32 bsdtar on Windows and plain tar elsewhere", () => {
    expect(cliArchiveTarCommand("linux", {})).toBe("tar");
    expect(cliArchiveTarCommand("win32", { SystemRoot: "D:\\Win" })).toBe(
      "D:\\Win\\System32\\tar.exe",
    );
    expect(cliArchiveTarCommand("win32", {})).toBe("C:\\Windows\\System32\\tar.exe");
  });

  it("picks the newest non-draft release on the requested channel", () => {
    const releases = [
      { tag_name: "v1.2.4-preview.20260912.9", draft: true },
      { tag_name: "v1.2.4-preview.20260912.8" },
      { tag_name: "v1.2.4-nightly.20260912.7" },
      { tag_name: "desktop-preview" },
      { tag_name: "v1.2.3" },
      { tag_name: "v1.2.3-nightly.20260911.2" },
    ];
    expect(newestCliReleaseVersion(releases, "preview")).toBe("1.2.4-preview.20260912.8");
    expect(newestCliReleaseVersion(releases, "preview", { includeDrafts: true })).toBe(
      "1.2.4-preview.20260912.9",
    );
    expect(newestCliReleaseVersion(releases, "nightly")).toBe("1.2.4-nightly.20260912.7");
    expect(newestCliReleaseVersion(releases, "stable")).toBe("1.2.3");
    expect(newestCliReleaseVersion([{ tag_name: "v1.2.3" }], "preview")).toBeUndefined();
  });
});
