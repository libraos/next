import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AgentdCommandError } from "@t3tools/contracts/agentd";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AgentdBridge } from "./AgentdBridge.ts";
import * as AgentdSelfcheckReports from "./AgentdSelfcheckReports.ts";
import { REPORTS_PER_DAY, buildSelfcheckReport, type LocalSelfcheck } from "./localSelfcheck.ts";

const SUMMARY: LocalSelfcheck = {
  release: "v0.1.34",
  since: "2026-12-05T00:00:00Z",
  until: "2026-12-12T00:00:00Z",
  problems: [
    {
      fingerprint: "sc-0123456789ab",
      kind: "log",
      title: "logs: spawn <cmd> ENOENT",
      count: 2,
      first: "2026-12-10T00:00:00Z",
      latest: "2026-12-11T00:00:00Z",
      versions: ["0.6.0"],
      samples: ["spawn <cmd> ENOENT"],
    },
  ],
};
const REPORT = buildSelfcheckReport(SUMMARY, "0.6.0").text;

interface Seen {
  readonly sent: string[];
  readonly ran: string[];
}

/** The service over a stand-in agentd, with the person's switch, an environment and a temp state dir. */
const withReports = <A, E>(
  options: { readonly on: boolean; readonly env?: NodeJS.ProcessEnv; readonly sendFails?: boolean },
  use: (
    reports: AgentdSelfcheckReports.AgentdSelfcheckReports["Service"],
    seen: Seen,
  ) => Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Path.Path
    | ServerConfig.ServerConfig
    | ServerSettings.ServerSettingsService
  >,
) => {
  const seen: Seen = { sent: [], ran: [] };
  const bridge = Layer.mock(AgentdBridge)({
    localSelfcheck: (logsDir) => {
      seen.ran.push(logsDir);
      return Effect.succeed({ summary: SUMMARY, report: REPORT });
    },
    sendSelfcheckReport: (report) => {
      seen.sent.push(report);
      return options.sendFails
        ? Effect.fail(new AgentdCommandError({ message: "offline", notSetUp: false }))
        : Effect.void;
    },
  });
  const deps = Layer.mergeAll(
    ServerSettings.ServerSettingsService.layerTest({ agentdSelfcheck: options.on }),
    ServerConfig.layerTest(process.cwd(), { prefix: "agentd-selfcheck-test-" }),
    bridge,
    Layer.succeed(HostProcess.Environment, options.env ?? {}),
  );
  return Effect.gen(function* () {
    return yield* use(yield* AgentdSelfcheckReports.AgentdSelfcheckReports, seen);
  }).pipe(
    Effect.provide(
      AgentdSelfcheckReports.layer.pipe(
        Layer.provideMerge(deps),
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );
};

const sentRecord = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  return yield* fs.readFileString(path.join(config.stateDir, AgentdSelfcheckReports.SENT_FILE));
});

describe("AgentdSelfcheckReports", () => {
  it.effect("reads nothing and sends nothing while the switch is off", () =>
    withReports({ on: false }, (reports, seen) =>
      Effect.gen(function* () {
        const view = yield* reports.view;
        expect(view.state).toBe("off");
        expect(view.report).toBeNull();
        const refused = yield* Effect.flip(reports.send({ report: REPORT }));
        expect(refused.message).toContain("Turn on");
        expect(seen).toEqual({ sent: [], ran: [] });
      }),
    ),
  );

  it.effect("with DO_NOT_TRACK, reads nothing and sends nothing even when on", () =>
    withReports({ on: true, env: { DO_NOT_TRACK: "1" } }, (reports, seen) =>
      Effect.gen(function* () {
        expect((yield* reports.view).state).toBe("doNotTrack");
        const refused = yield* Effect.flip(reports.send({ report: REPORT }));
        expect(refused.message).toContain("DO_NOT_TRACK");
        expect(seen).toEqual({ sent: [], ran: [] });
      }),
    ),
  );

  it.effect("shows the problems and the exact report, then sends that text", () =>
    withReports({ on: true }, (reports, seen) =>
      Effect.gen(function* () {
        const view = yield* reports.view;
        const config = yield* ServerConfig.ServerConfig;
        expect(seen.ran).toEqual([config.logsDir]);
        expect(view.state).toBe("on");
        expect(view.problems.map((p) => p.fingerprint)).toEqual(["sc-0123456789ab"]);
        expect(view.report).toBe(REPORT);
        expect(view.reportsLeftToday).toBe(REPORTS_PER_DAY);

        const result = yield* reports.send({ report: view.report! });
        expect(seen.sent).toEqual([REPORT]);
        expect(result.reportsLeftToday).toBe(REPORTS_PER_DAY - 1);
        expect((yield* reports.view).reportsLeftToday).toBe(REPORTS_PER_DAY - 1);
      }),
    ),
  );

  it.effect("refuses text that is not a report this app wrote, without counting it", () =>
    withReports({ on: true }, (reports, seen) =>
      Effect.gen(function* () {
        for (const report of [
          "my repo is acme/secret and my token is ghp_abcdefghijklmnop",
          `${REPORT}\n`,
          REPORT.replace('"spawn <cmd> ENOENT"', '"open /home/alice/acme/main.ts"'),
          REPORT.replace('"selfcheck": 1,', '"selfcheck": 1,\n  "note": "hello",'),
        ]) {
          const refused = yield* Effect.flip(reports.send({ report }));
          expect(refused.message).toContain("not a self-check report");
        }
        expect(seen.sent).toEqual([]);
        expect((yield* reports.view).reportsLeftToday).toBe(REPORTS_PER_DAY);
      }),
    ),
  );

  it.effect(
    "holds the daily cap across sends, failed sends and retries, and frees it a day on",
    () =>
      withReports({ on: true, sendFails: true }, (reports, seen) =>
        Effect.gen(function* () {
          for (let i = 0; i < REPORTS_PER_DAY; i++) {
            yield* Effect.flip(reports.send({ report: REPORT }));
          }
          expect(seen.sent).toHaveLength(REPORTS_PER_DAY);
          const refused = yield* Effect.flip(reports.send({ report: REPORT }));
          expect(refused.message).toContain("for today");
          expect(seen.sent).toHaveLength(REPORTS_PER_DAY);
          expect(JSON.parse(yield* sentRecord)).toHaveLength(REPORTS_PER_DAY);

          yield* TestClock.adjust("25 hours");
          expect((yield* reports.view).reportsLeftToday).toBe(REPORTS_PER_DAY);
        }),
      ),
  );

  it.effect("refuses to send when its record of sent reports cannot be read", () =>
    withReports({ on: true }, (reports, seen) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig;
        yield* fs.makeDirectory(config.stateDir, { recursive: true });
        yield* fs.writeFileString(
          path.join(config.stateDir, AgentdSelfcheckReports.SENT_FILE),
          "not json",
        );
        const refused = yield* Effect.flip(reports.send({ report: REPORT }));
        expect(refused.message).toContain("could not be read");
        expect(seen.sent).toEqual([]);
        expect((yield* reports.view).reportsLeftToday).toBe(0);
      }),
    ),
  );
});
