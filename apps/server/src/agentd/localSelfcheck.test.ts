import { describe, expect, it } from "@effect/vitest";

import { agentdArgs } from "./agentdCommands.ts";
import {
  REPORT_MAX_BYTES,
  REPORT_MAX_PROBLEMS,
  REPORT_MAX_SAMPLE_CHARS,
  REPORTS_PER_DAY,
  buildSelfcheckReport,
  readLocalSelfcheck,
  readSelfcheckReport,
  reportsLeftToday,
  scrubSample,
  selfcheckAllowed,
  selfcheckLogPaths,
  type LocalSelfcheck,
} from "./localSelfcheck.ts";

// The shape of `libraos-engine selfcheck --local --json` (SelfcheckLocalResult), trimmed.
const OUTPUT = JSON.stringify({
  local: true,
  release: "v0.1.30",
  since: "2026-11-26T00:00:00Z",
  until: "2026-12-03T00:00:00Z",
  found: 3,
  problems: [
    {
      fingerprint: "sc-0123456789ab",
      kind: "log",
      title: "logs: spawn <cmd> ENOENT",
      count: 2,
      first: "2026-12-01T00:00:00Z",
      latest: "2026-12-02T00:00:00Z",
      versions: ["0.6.0"],
      sources: ["log 1"],
      samples: ["spawn <cmd> ENOENT"],
    },
    {
      fingerprint: "sc-ba9876543210",
      kind: "handoff",
      title: "handoff failed: infrastructure",
      count: 5,
      first: "2026-11-30T00:00:00Z",
      latest: "2026-12-02T00:00:00Z",
      versions: null,
      sources: ["ledger"],
      samples: null,
    },
    {
      fingerprint: "not a fingerprint",
      kind: "log",
      title: "x",
      count: 1,
      first: "",
      latest: "",
      versions: [],
      sources: [],
      samples: [],
    },
  ],
  sources: [{ source: "ledger", status: "read" }],
});

describe("selfcheckAllowed", () => {
  it("is off until the person turns it on, and off with DO_NOT_TRACK", () => {
    expect(selfcheckAllowed(false, {})).toBe(false);
    expect(selfcheckAllowed(true, {})).toBe(true);
    expect(selfcheckAllowed(true, { DO_NOT_TRACK: "1" })).toBe(false);
    expect(selfcheckAllowed(true, { DO_NOT_TRACK: "true" })).toBe(false);
    expect(selfcheckAllowed(true, { DO_NOT_TRACK: "0" })).toBe(true);
  });
});

describe("selfcheckLogPaths", () => {
  it("names only the app's own logs", () => {
    expect(selfcheckLogPaths("/state/logs", (dir, file) => `${dir}/${file}`)).toEqual([
      "/state/logs/server-child.log",
      "/state/logs/desktop.trace.ndjson",
      "/state/logs/server.trace.ndjson",
    ]);
  });
});

describe("agentdArgs.selfcheckLocal", () => {
  it("runs the read-only local summary over absolute log paths", () => {
    expect(agentdArgs.selfcheckLocal("7d", ["/state/logs/server-child.log"])).toEqual([
      "selfcheck",
      "--local",
      "--json",
      "--since",
      "7d",
      "--log",
      "/state/logs/server-child.log",
    ]);
    expect(agentdArgs.selfcheckLocal("--yes", [])).toContain("7d");
    expect(() => agentdArgs.selfcheckLocal("7d", ["logs/server-child.log"])).toThrow();
    expect(() => agentdArgs.selfcheckLocal("7d", ["-o"])).toThrow();
  });
});

describe("readLocalSelfcheck", () => {
  it("reads the problems, most frequent first, and drops what is not a fingerprint", () => {
    const summary = readLocalSelfcheck(OUTPUT);
    expect(summary?.release).toBe("v0.1.30");
    expect(summary?.problems.map((p) => [p.fingerprint, p.count])).toEqual([
      ["sc-ba9876543210", 5],
      ["sc-0123456789ab", 2],
    ]);
    expect(summary?.problems[0]?.samples).toEqual([]);
  });

  it("is null for anything but the local self-check's output", () => {
    expect(readLocalSelfcheck("")).toBeNull();
    expect(readLocalSelfcheck("unknown argument")).toBeNull();
    expect(readLocalSelfcheck(JSON.stringify({ ...JSON.parse(OUTPUT), local: false }))).toBeNull();
  });
});

describe("scrubSample", () => {
  it("cuts what agentd's redaction missed: emails, paths, URLs and tokens", () => {
    const line =
      "open /home/alice/src/acme-app/main.ts failed for alice@example.com at C:\\Users\\alice\\x.log " +
      "via https://github.com/acme/acme-app.git with ghp_abcdefghijklmnop1234 and Bearer abc.def";
    const out = scrubSample(line);
    for (const leak of ["alice", "acme", "example.com", "ghp_", "abc.def", "Users", "github"]) {
      expect(out).not.toContain(leak);
    }
    expect(out).toContain("<path>");
    expect(out).toContain("<email>");
    expect(out).toContain("<url>");
    expect(out).toContain("<token>");
  });

  it("keeps a sample on one line within the cap", () => {
    const out = scrubSample(`a\nb ${"x ".repeat(400)}`);
    expect(out).not.toContain("\n");
    expect(out.length).toBeLessThanOrEqual(REPORT_MAX_SAMPLE_CHARS);
  });
});

describe("buildSelfcheckReport", () => {
  it("carries fingerprints, counts, versions and samples only, and shows what it sends", () => {
    const summary = readLocalSelfcheck(OUTPUT)!;
    const { report, text } = buildSelfcheckReport(summary, "0.6.0");
    expect(report.problems).toEqual([
      { fingerprint: "sc-ba9876543210", kind: "handoff", count: 5, versions: [], samples: [] },
      {
        fingerprint: "sc-0123456789ab",
        kind: "log",
        count: 2,
        versions: ["0.6.0"],
        samples: ["spawn <cmd> ENOENT"],
      },
    ]);
    // No trailing newline: agentd trims feedback text, and the shown text must be the sent one.
    expect(text).toBe(JSON.stringify(report, null, 2));
    expect(text).not.toContain("title");
    expect(text).not.toContain("ledger");
    expect(text).not.toContain("2026-12-01T00:00:00Z");
  });

  it("refuses a version that is not one and scrubs a sample again", () => {
    const summary: LocalSelfcheck = {
      release: "/home/alice/agentd",
      since: "s",
      until: "u",
      problems: [
        {
          fingerprint: "sc-0123456789ab",
          kind: "Log Of /home/alice",
          title: "t",
          count: 1,
          first: "",
          latest: "",
          versions: ["0.6.0", "alice@example.com"],
          samples: ["failed in /home/alice/repo/x.ts"],
        },
      ],
    };
    const { report, text } = buildSelfcheckReport(summary, "dev build");
    expect(report.release).toBe("unknown");
    expect(report.since).toBe("unknown");
    expect(report.until).toBe("unknown");
    expect(report.app).toBe("unknown");
    expect(report.problems[0]?.kind).toBe("other");
    expect(report.problems[0]?.versions).toEqual(["0.6.0", "unknown"]);
    expect(text).not.toContain("alice");
  });

  it("holds a report to its caps and counts what it left out", () => {
    const problems = Array.from({ length: REPORT_MAX_PROBLEMS + 5 }, (_, i) => ({
      fingerprint: `sc-${i.toString(16).padStart(12, "0")}`,
      kind: "log",
      title: "t",
      count: 100 - i,
      first: "",
      latest: "",
      versions: [],
      samples: ["x ".repeat(200), "y ".repeat(200), "z ".repeat(200), "w"],
    }));
    const { report, text } = buildSelfcheckReport(
      { release: "v0.1.30", since: "s", until: "u", problems },
      "0.6.0",
    );
    expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(REPORT_MAX_BYTES);
    expect(report.problems.length).toBeLessThanOrEqual(REPORT_MAX_PROBLEMS);
    expect(report.problems.every((p) => p.samples.length <= 3)).toBe(true);
    expect(report.problems.length + report.omitted).toBe(problems.length);
    expect(report.problems[0]?.count).toBe(100);
  });
});

describe("agentdArgs.selfcheckSend", () => {
  it("sends the report as feedback text, never as a flag", () => {
    expect(agentdArgs.selfcheckSend('{"selfcheck": 1}')).toEqual([
      "feedback",
      "--category",
      "bug",
      '{"selfcheck": 1}',
    ]);
    expect(() => agentdArgs.selfcheckSend("--with-doctor")).toThrow();
  });
});

describe("readSelfcheckReport", () => {
  const { report, text } = buildSelfcheckReport(readLocalSelfcheck(OUTPUT)!, "0.6.0");
  const first = report.problems[0]!;
  const edited = (change: Record<string, unknown>) =>
    JSON.stringify({ ...report, ...change }, null, 2);
  const withProblem = (change: Record<string, unknown>) =>
    edited({ problems: [{ ...first, ...change }] });

  it("reads back the text buildSelfcheckReport wrote", () => {
    expect(readSelfcheckReport(text)).toEqual(report);
  });

  it("refuses text a report may not carry", () => {
    for (const bad of [
      "",
      "free text with alice@example.com",
      `${text}\n`,
      JSON.stringify(report),
      edited({ note: "hi" }),
      edited({ release: "/home/alice" }),
      edited({ since: "last week in acme" }),
      edited({ omitted: -1 }),
      edited({ problems: [first, first] }),
      edited({
        problems: Array.from({ length: REPORT_MAX_PROBLEMS + 1 }, (_, i) => ({
          ...first,
          fingerprint: `sc-${i.toString(16).padStart(12, "0")}`,
        })),
      }),
      withProblem({ title: "x" }),
      withProblem({ fingerprint: "acme-app" }),
      withProblem({ kind: "Repo Acme" }),
      withProblem({ count: 0 }),
      withProblem({ versions: ["alice"] }),
      withProblem({ samples: ["see /home/alice/acme/x.ts"] }),
      withProblem({ samples: ["a", "b", "c", "d"] }),
      withProblem({ samples: ["x".repeat(6000)] }),
    ]) {
      expect(readSelfcheckReport(bad)).toBeNull();
    }
  });
});

describe("reportsLeftToday", () => {
  it("allows a few reports a day", () => {
    const now = Date.UTC(2026, 11, 3);
    const hour = 60 * 60 * 1000;
    expect(reportsLeftToday([], now)).toBe(REPORTS_PER_DAY);
    expect(reportsLeftToday([now - hour, now - 2 * hour], now)).toBe(REPORTS_PER_DAY - 2);
    expect(reportsLeftToday([now - 25 * hour], now)).toBe(REPORTS_PER_DAY);
    expect(
      reportsLeftToday(
        Array.from({ length: 9 }, () => now - hour),
        now,
      ),
    ).toBe(0);
  });

  it("counts a send up to a day ahead, so turning the clock back does not free the cap", () => {
    const now = Date.UTC(2026, 11, 3);
    const hour = 60 * 60 * 1000;
    expect(reportsLeftToday([now + hour], now)).toBe(REPORTS_PER_DAY - 1);
    expect(reportsLeftToday([now + 400 * 24 * hour, Number.NaN], now)).toBe(REPORTS_PER_DAY);
  });
});
