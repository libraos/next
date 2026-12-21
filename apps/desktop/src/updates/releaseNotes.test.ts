import { describe, expect, it } from "vite-plus/test";

import { normalizeDesktopUpdateReleaseNotes } from "./releaseNotes.ts";

describe("normalizeDesktopUpdateReleaseNotes", () => {
  it("preserves version and threshold comparisons mixed with HTML", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      "- Warn on Node < 24\n- Allow files > 1 MB\n- <b>Fix</b> flags",
      "1.2.3",
      "latest",
    );
    expect(result.releaseNotes).toEqual([
      {
        version: "1.2.3",
        items: ["Fix flags", "Allow files > 1 MB", "Warn on Node < 24"],
        totalItems: 3,
      },
    ]);
  });

  it("shows the newest changes and counts all real changes", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      [
        "- feat: first change",
        "- fix: second change",
        "- fix: third change",
        "- fix: fourth change",
        "- fix: fifth change",
        "- fix: sixth change",
        "- fix: seventh change",
        "- fix: eighth change",
        "- fix(web): keep long task drawers usable on small screens by @human in #8313",
        "- fix(opencode): handle child approvals, stops, and model catalogs by @human in #8480",
        "## New Contributors",
        "- @human made their first contribution in #8435",
        "**Full Changelog**: https://github.com/pingdotgg/t3code/compare/old...new",
      ].join("\n"),
      "0.0.36-nightly.20260828.1213",
      "nightly",
    );

    expect(result).toEqual({
      releaseNotes: [
        {
          version: "0.0.36-nightly.20260828.1213",
          releasedAt: "2026-08-28",
          items: [
            "fix(opencode): handle child approvals, stops, and model catalogs by @human in #8480",
            "fix(web): keep long task drawers usable on small screens by @human in #8313",
            "fix: eighth change",
            "fix: seventh change",
            "fix: sixth change",
            "fix: fifth change",
            "fix: fourth change",
            "fix: third change",
          ],
          totalItems: 10,
        },
      ],
      omittedReleaseCount: 0,
    });
  });

  it("excludes a GitHub HTML contributor section", () => {
    const result = normalizeDesktopUpdateReleaseNotes(
      "<h2>What's Changed</h2><ul><li>Older fix</li><li>Newer fix</li></ul>" +
        "<h2>New Contributors</h2><ul><li>@human made their first contribution</li></ul>" +
        "<h2>Full Changelog</h2>",
      "1.2.3",
      "latest",
    );

    expect(result).toEqual({
      releaseNotes: [{ version: "1.2.3", items: ["Newer fix", "Older fix"], totalItems: 2 }],
      omittedReleaseCount: 0,
    });
  });

  it("reads a generated summary as a note and skips the folded full list", () => {
    const fixes = Array.from({ length: 9 }, (_, index) => `- Fix ${index + 1} (#${index + 1})`);
    const result = normalizeDesktopUpdateReleaseNotes(
      [
        "**v1.2.4** · 12 changes from 3 contributors",
        "## Highlights",
        "Link machines (beta).",
        "## Fixes",
        ...fixes,
        "<details>",
        "<summary>Full changelog</summary>",
        "* fix: raw entry by @human in https://github.com/pingdotgg/t3code/pull/1",
        "</details>",
      ].join("\n"),
      "1.2.4",
      "latest",
      "2026-10-29T10:00:00.000Z",
    );

    expect(result.releaseNotes).toEqual([
      {
        version: "1.2.4",
        releasedAt: "2026-10-29T10:00:00.000Z",
        stats: "12 changes from 3 contributors",
        intro: "Link machines (beta).",
        items: fixes.map((_, index) => `Fix ${index + 1}`),
        totalItems: 10,
      },
    ]);
  });

  // The layout agentd/scripts/release-notes.sh writes: the list, then download and update help.
  const libraosNotes = {
    markdown: [
      "LibraOS Next 0.4.1, with LibraOS Engine v0.1.24 and its Skills inside.",
      "",
      "**What's new in 0.4.1**",
      "",
      "- **Plugin links.** Paste a link to its `catalog.json`.",
      "- **Sign in with GitHub** is on by default.",
      "- **LibraOS Engine v0.1.24**",
      "",
      "**Which file to download**",
      "",
      "- Windows: `LibraOS-Next-0.4.1-x64.exe`",
      "",
      "Still on the app's earlier version under its old name? Its update installs LibraOS Next.",
      "",
      "Check a download against `SHA256SUMS`.",
    ].join("\n"),
    html:
      "<p>LibraOS Next 0.4.1, with LibraOS Engine v0.1.24 and its Skills inside.</p>\n" +
      "<p><strong>What&#39;s new in 0.4.1</strong></p>\n<ul>\n" +
      "<li><strong>Plugin links.</strong> Paste a link to its <code>catalog.json</code>.</li>\n" +
      "<li><strong>Sign in with GitHub</strong> is on by default.</li>\n" +
      "<li><strong>LibraOS Engine v0.1.24</strong></li>\n</ul>\n" +
      "<p><strong>Which file to download</strong></p>\n<ul>\n" +
      "<li>Windows: <code>LibraOS-Next-0.4.1-x64.exe</code></li>\n</ul>\n" +
      "<p>Still on the app&#39;s earlier version under its old name? Its update installs LibraOS Next.</p>\n" +
      "<p>Check a download against <code>SHA256SUMS</code>.</p>",
  };

  it.each(Object.entries(libraosNotes))(
    "shows only the What's new list of LibraOS Next notes, in order (%s)",
    (_, note) => {
      expect(normalizeDesktopUpdateReleaseNotes(note, "0.4.1", "latest").releaseNotes).toEqual([
        {
          version: "0.4.1",
          items: [
            "**Plugin links.** Paste a link to its catalog.json.",
            "**Sign in with GitHub** is on by default.",
            "LibraOS Engine v0.1.24",
          ],
          totalItems: 3,
        },
      ]);
    },
  );

  it("caps a long What's new list and counts the rest", () => {
    const changes = Array.from({ length: 10 }, (_, index) => `Change ${index + 1}`);
    const note = ["**What’s new in 0.5.0**", ...changes.map((c) => `- ${c}`), "", "**Signing**"];
    expect(normalizeDesktopUpdateReleaseNotes(note.join("\n"), "0.5.0", "latest")).toEqual({
      releaseNotes: [{ version: "0.5.0", items: changes.slice(0, 8), totalItems: 10 }],
      omittedReleaseCount: 0,
    });
  });
});
